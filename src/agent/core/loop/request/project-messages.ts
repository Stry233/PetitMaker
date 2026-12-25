import {
  compactionSummary, continuation, earlierMapContext, earlierRead, olderResult, gateWords, meterLine, noResultRecorded, orderMessage,
  lookWithheld, orderPictures, picturesWithheld, planDeclined, playbookStillLoaded, skippedCallResult, type PictureStanding, type TakenBack,
} from './nudges';
import { languageCue } from './language-cue';
import type { SessionLog } from '../../log';
import { eventsOf } from '../../log';
import { DROPPED_STOPS, estimateTokens } from '../../types';
import type { GateAnswer, HoldReason, SessionEvent } from '../../types';
import { OccurrenceScan, occurrenceKey } from '../job/occurrence';
import { newPhaseFold, phaseStep } from '../../phase/phase-fold';
import { rewindSpans, unsentSeqs } from '../job/job-reads';
import { fnv1a } from '../../../../core/base/hash';
import type { ProviderMessage } from '../../adapter';

interface ProjectOptions {
  budgetTokens: number;
  estimate?: (text: string) => number;
  /** Loop-authored note appended after budget trimming so it always reaches the next request. */
  appendSystemNote?: string;
  /** Projects only the events before this seq (compaction events always count), the prefix a
   *  compaction evicts, without its pictures: it is read once for a summary in words. */
  beforeSeq?: number;
  /** The job's turn limit; when given, each turn of the latest order ends its results with the meter line. */
  maxTurns?: number;
  /** What the latest order's map context ends with in this request, read as the request is made and kept in no
   *  event: an earlier order replays without it, as it replays without its map context. */
  latestContextEnd?: string;
  /** False where the model at the job takes no pictures: an order's pictures stay out and are said in words. */
  readsPictures?: boolean;
}


type ToolCall = { callId: string; name: string; args: Record<string, unknown> };
type ToolResultEntry = { callId: string; name: string; content: string; isError: boolean; image?: string };

/** The user's words end with a cue naming their language, the last thing the model reads before it thinks. */
function withLanguageCue(message: string, userWords: string): string {
  const cue = languageCue(userWords);
  return cue === '' ? message : `${message}\n${cue}`;
}

/** An earlier order's map context or read longer than this many characters replays as a one-line stand-in. */
const EARLIER_READ_KEPT_CHARS = 400;
/** The job's latest results longer than the head replay whole; older ones shorten this many at a time. */
const RESULTS_KEPT = 12;
const RESULT_BATCH = 8;
const RESULT_HEAD_CHARS = 300;

/** Why the job each continuation took on was held and what a rewind took back of it during that
 *  hold, by the continuation's seq. */
function holdsReopened(events: readonly SessionEvent[]): Map<number, { why: HoldReason; takenBack?: TakenBack; memoryLost?: true }> {
  const fold = newPhaseFold();
  const reopened = new Map<number, { why: HoldReason; takenBack?: TakenBack; memoryLost?: true }>();
  const spans = rewindSpans(events);
  let stages: readonly { label: string }[] = [];
  let heldSince = 0;
  for (const e of events) {
    if (e.kind === 'order') stages = [];
    else if (e.kind === 'plan') stages = e.stages;
    if (e.kind === 'resumed' && fold.hold) {
      const during = spans.filter((span) => span.to > heldSince && span.to < e.seq);
      const reached = during.flatMap((span) => (span.stageIndex !== undefined ? [span.stageIndex] : []));
      const stage = reached.length > 0 ? Math.min(...reached) : undefined;
      const label = stage !== undefined ? stages[stage]?.label : undefined;
      reopened.set(e.seq, {
        why: fold.hold.why,
        ...(during.length > 0 ? { takenBack: stage !== undefined && label !== undefined ? { stage: { number: stage + 1, label } } : {} } : {}),
        ...(e.memoryLost ? { memoryLost: true as const } : {}),
      });
    }
    const wasHeld = fold.hold !== undefined;
    phaseStep(fold, e);
    if (!wasHeld && fold.hold !== undefined) heldSince = e.seq;
  }
  return reopened;
}

/** Provider message plus whether it starts an exchange group kept atomically during trimming. */
interface Tagged {
  message: ProviderMessage; opensGroup: boolean;
  /** For an assistant turn, the context its own request carried as the provider counted it. */
  context?: number;
}

/** Projects the log into a replay-safe, compacted and budgeted provider message sequence. */
export function deriveMessages(log: SessionLog, opts: ProjectOptions): ProviderMessage[] {
  return projectRequest(log, opts).messages;
}

/** `deriveMessages` with what it weighed: `total` is the estimated cost of the whole replay before
 *  the budget trims it, which is what compaction is decided on. */
export function projectRequest(log: SessionLog, opts: ProjectOptions): { messages: ProviderMessage[]; total: number } {
  const { beforeSeq } = opts;
  const events = beforeSeq === undefined ? eventsOf(log) : eventsOf(log).filter((e) => e.kind === 'compaction' || e.seq < beforeSeq);
  const tagged = buildTagged(events, opts.maxTurns, opts.readsPictures !== false, opts.latestContextEnd);
  const groups = groupBy(tagged);
  const { windowed, total } = applyBudget(groups, opts, measuredTotal(log, tagged, opts));
  const messages = keepRecentPictures(windowed, beforeSeq === undefined ? pictureCaps.get(log) : 0);
  return {
    messages: opts.appendSystemNote === undefined ? messages : [...messages, { role: 'user', text: opts.appendSystemNote }],
    total,
  };
}

/** True when every retained raw provider block identifies the requested model as its producer. */
export function rawIsAllFrom(log: SessionLog, model: string): boolean {
  return eventsOf(log).every((e) => e.kind !== 'assistant' || e.raw === undefined || e.rawModel === model);
}

type OrderEvent = Extract<SessionEvent, { kind: 'order' }>;

/** What `order` says of its pictures in a request, and the pictures that request carries with it:
 *  the latest order's alone, since an earlier one's reference is done with and the prefix already
 *  changes there, and none once the loop has noted that they are no longer sent (`unsent`). Nothing
 *  for an order given none. */
function orderPictureWords(order: OrderEvent, earlier: boolean, readsPictures: boolean, unsent?: 'shed' | 'blocked'): { words: string; images: string[] } {
  const pictures = order.pictures ?? [];
  if (pictures.length === 0) return { words: '', images: [] };
  const held = pictures.flatMap((picture) => (picture.image !== undefined ? [picture.image] : []));
  const standing: PictureStanding = earlier ? 'earlier' : unsent ?? (held.length < pictures.length ? 'gone' : readsPictures ? 'sent' : 'unread');
  const views = pictures.filter((picture) => picture.from === 'view').length;
  return { words: orderPictures(pictures.length - views, views, standing), images: standing === 'sent' ? held : [] };
}

/** Why the job of the order at `orderSeq` no longer sends its pictures, where the loop noted so. */
function picturesUnsent(events: readonly SessionEvent[], orderSeq: number): 'shed' | 'blocked' | undefined {
  for (const e of events) {
    if (e.seq <= orderSeq || e.kind !== 'systemNote') continue;
    if (e.note === 'picture-shed') return 'shed';
    if (e.note === 'picture-blocked') return 'blocked';
  }
  return undefined;
}

function buildTagged(events: readonly SessionEvent[], maxTurns: number | undefined, readsPictures: boolean, latestContextEnd?: string): Tagged[] {
  const compaction = latestCompaction(events);
  const retainedFromSeq = compaction?.retainedFromSeq ?? 0;
  const kept = events.filter((e) => e.seq >= retainedFromSeq && e.kind !== 'compaction');

  const scan = new OccurrenceScan();
  const resultsByOccurrence = new Map<string, Extract<SessionEvent, { kind: 'toolResult' }>>();
  // Steering text and recall state precede delivery and may sit before the compaction boundary.
  const steerTextBySeq = new Map<number, string>();
  const recalledSteerSeqs = new Set<number>();
  for (const e of events) {
    if (e.kind === 'steer') steerTextBySeq.set(e.seq, e.text);
    else if (e.kind === 'steerRecalled') recalledSteerSeqs.add(e.steerSeq);
  }
  const gateIdByOccurrence = new Map<string, string>();
  const planGateIds = new Set<string>();
  const answerByGateId = new Map<string, { answer: GateAnswer; words?: string }>();
  for (const e of kept) {
    if (e.kind === 'assistant') scan.see(e);
    else if (e.kind === 'toolResult') resultsByOccurrence.set(scan.keyOf(e.callId, e.seq), e);
    // A call that put questions carries their answers in its own result.
    else if (e.kind === 'gateAsked' && e.callId !== undefined && e.scope !== 'ask') {
      gateIdByOccurrence.set(scan.keyOf(e.callId, e.seq), e.gateId);
      if (e.scope === 'plan') planGateIds.add(e.gateId);
    } else if (e.kind === 'gateAnswered') answerByGateId.set(e.gateId, { answer: e.answer, words: e.words });
    // A typed answer the content check refused reaches the model as a skip.
    else if (e.kind === 'noteRefused' && e.gateId !== undefined) answerByGateId.set(e.gateId, { answer: 'skip' });
  }

  // The latest order of the whole log is the job's own, whether or not a compaction took it out of the replay.
  const jobOrder = events.reduce<OrderEvent | undefined>((found, e) => (e.kind === 'order' ? e : found), undefined);
  const unsentPictures = jobOrder ? picturesUnsent(events, jobOrder.seq) : undefined;

  const tagged: Tagged[] = [];
  if (compaction) {
    // An order the summary stands in for keeps its pictures: they ride the summary's message with the words about them.
    const evicted = jobOrder && jobOrder.seq < retainedFromSeq ? orderPictureWords(jobOrder, false, readsPictures, unsentPictures) : { words: '', images: [] };
    const summary = compactionSummary(compaction.summary) + (evicted.words === '' ? '' : `\n${evicted.words}`);
    tagged.push({ message: evicted.images.length > 0 ? { role: 'user', text: summary, images: evicted.images } : { role: 'user', text: summary }, opensGroup: true });
    // Reissue the newest evicted body for each skill unless the retained window loads it again.
    const newestBySkill = new Map<string, Extract<SessionEvent, { kind: 'toolResult' }>>();
    const reloaded = new Set<string>();
    for (const e of events) {
      if (e.kind !== 'toolResult' || e.isError || !e.detail?.skill) continue;
      if (e.seq < retainedFromSeq) newestBySkill.set(e.detail.skill.name, e);
      else reloaded.add(e.detail.skill.name);
    }
    for (const [name, r] of newestBySkill) {
      if (reloaded.has(name)) continue;
      const title = r.detail?.skill?.title ?? '';
      tagged.push({ message: { role: 'user', text: playbookStillLoaded(title, r.content) }, opensGroup: false });
    }
  }

  // Orders before the latest replay without the map they described: what the model read then is
  // re-sent on every later call and no longer describes the map. Their words, replies, edits and
  // loaded skills stay. The stand-ins change the prefix once per order, never within a job.
  const latestOrderSeq = kept.reduce((seq, e) => (e.kind === 'order' ? e.seq : seq), 0);
  const earlier = (seq: number): boolean => seq < latestOrderSeq;
  // Within the job, results beyond the latest few keep only their head: what landed or what a read
  // found was acted on by the calls after it. They shorten a batch at a time, so the replayed
  // prefix changes once every batch rather than on every call. Skills and failures stay whole.
  const long = (r: Extract<SessionEvent, { kind: 'toolResult' }>): boolean => !earlier(r.seq) && !r.isError && r.detail?.skill === undefined && r.content.length > RESULT_HEAD_CHARS;
  const longSeqs = kept.filter((e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult' && long(e)).map((e) => e.seq);
  const shortened = new Set(longSeqs.slice(0, Math.floor(Math.max(0, longSeqs.length - RESULTS_KEPT) / RESULT_BATCH) * RESULT_BATCH));
  const replayed = (r: Extract<SessionEvent, { kind: 'toolResult' }>): string => (
    earlier(r.seq) && r.write !== true && !r.isError && r.detail?.skill === undefined && r.content.length > EARLIER_READ_KEPT_CHARS
      ? earlierRead() : shortened.has(r.seq) ? olderResult(r.content.slice(0, RESULT_HEAD_CHARS)) : r.content);

  const meter = { turn: 0, input: 0, cached: 0, output: 0 };
  const reopened = holdsReopened(events);
  // The meter counts the latest order's every turn, the ones a compaction took out of the replay
  // included, so the turn the model reads is the turn the loop's allowance counts (`job-reads.ts:turnsSpent`).
  const jobOrderSeq = events.reduce((seq, e) => (e.kind === 'order' ? e.seq : seq), 0);
  const count = (e: SessionEvent): void => {
    if (e.seq < jobOrderSeq) return;
    if (e.kind === 'resumed' && reopened.get(e.seq)?.why === 'allowance') meter.turn = 0;
    else if (e.kind === 'assistant') {
      meter.turn++;
      meter.input += e.usage?.input ?? 0;
      meter.cached += e.usage?.cacheRead ?? 0;
      meter.output += e.usage?.output ?? 0;
    }
  };
  // An order the text check refused stays in the record for the panel and leaves in no request.
  const unsent = unsentSeqs(events);
  for (const e of events) if (e.seq < retainedFromSeq) count(e);
  for (const e of kept) {
    if (unsent.has(e.seq)) continue;
    count(e);
    if (e.kind === 'resumed') {
      const held = reopened.get(e.seq);
      // The latest order's job alone: an earlier job's stops are done with, and its prefix stays as it replayed.
      if (held !== undefined && !earlier(e.seq)) {
        tagged.push({ message: { role: 'user', text: continuation(held.why, held.takenBack, held.memoryLost) }, opensGroup: true });
      }
      continue;
    }
    if (e.kind === 'order') {
      const stored = earlier(e.seq) && e.mapContext.length > EARLIER_READ_KEPT_CHARS ? earlierMapContext() : e.mapContext;
      const context = e.seq === latestOrderSeq && latestContextEnd ? `${stored}\n${latestContextEnd}` : stored;
      const pictures = orderPictureWords(e, earlier(e.seq), readsPictures, unsentPictures);
      const text = withLanguageCue(orderMessage(context, e.text) + (pictures.words === '' ? '' : `\n${pictures.words}`), e.text);
      tagged.push({ message: pictures.images.length > 0 ? { role: 'user', text, images: pictures.images } : { role: 'user', text }, opensGroup: true });
    } else if (e.kind === 'steerDelivered') {
      if (recalledSteerSeqs.has(e.steerSeq)) continue;
      const text = steerTextBySeq.get(e.steerSeq);
      if (text === undefined) continue;
      tagged.push({ message: { role: 'user', text: withLanguageCue(text, text) }, opensGroup: true });
    } else if (e.kind === 'systemNote') {
      // Loop-authored notes replay in their original event position.
      tagged.push({ message: { role: 'user', text: e.text }, opensGroup: true });
    } else if (e.kind === 'assistant') {
      // Drop interrupted turns and their results rather than replaying partial output as complete.
      if (DROPPED_STOPS.has(e.stop)) continue;
      const text = e.parts.filter((p) => p.kind === 'text').map((p) => p.text).join('');
      // Parsed calls replay so their reissue results retain a matching assistant call.
      const toolCalls: ToolCall[] = e.parts
        .filter((p): p is Extract<typeof p, { kind: 'tool' }> => p.kind === 'tool' && p.argsDone)
        .map((p) => ({ callId: p.callId, name: p.name, args: p.input }));
      // An earlier order's reasoning goes: thinking providers want it back only within the tool
      // chain of the request it answered, and the replayed prefix already changes at the order.
      const assistantMessage: ProviderMessage = e.raw === undefined || earlier(e.seq)
        ? { role: 'assistant', text, toolCalls }
        : { role: 'assistant', text, toolCalls, raw: e.raw };
      tagged.push({ message: assistantMessage, opensGroup: false, ...(e.usage?.context !== undefined ? { context: e.usage.context } : {}) });

      if (toolCalls.length > 0) {
        const results: ToolResultEntry[] = toolCalls.map((call) => {
          const r = resultsByOccurrence.get(occurrenceKey(call.callId, e.seq));
          if (r === undefined) {
            // A skipped or typed-answer gate is a user choice; other missing results are errors.
            const gateId = gateIdByOccurrence.get(occurrenceKey(call.callId, e.seq));
            const answer = gateId !== undefined ? answerByGateId.get(gateId) : undefined;
            if (answer?.answer === 'skip' || answer?.answer === 'words') {
              const content = gateId !== undefined && planGateIds.has(gateId) ? planDeclined() : skippedCallResult();
              return { callId: call.callId, name: call.name, content, isError: false };
            }
            return { callId: call.callId, name: call.name, content: noResultRecorded(), isError: true };
          }
          if (r.image === undefined) return { callId: r.callId, name: r.name, content: replayed(r), isError: r.isError };
          // An earlier order's picture no longer shows the map, and the prefix already changes there.
          if (earlier(r.seq)) {
            const content = replayed(r);
            return { callId: r.callId, name: r.name, content: content === r.content ? lookWithheld(content) : content, isError: r.isError };
          }
          return { callId: r.callId, name: r.name, content: replayed(r), isError: r.isError, image: r.image };
        });
        const last = results[results.length - 1];
        if (maxTurns !== undefined && !earlier(e.seq) && e.usage !== undefined && last !== undefined) {
          last.content += `\n${meterLine({ ...meter, maxTurns, context: e.usage.context ?? e.usage.input })}`;
        }
        tagged.push({ message: { role: 'tool', results }, opensGroup: false });

        // Typed gate answers replay as user context immediately after the call result.
        for (const call of toolCalls) {
          const gateId = gateIdByOccurrence.get(occurrenceKey(call.callId, e.seq));
          const answer = gateId !== undefined ? answerByGateId.get(gateId) : undefined;
          if (answer?.answer === 'words' && answer.words !== undefined) {
            tagged.push({ message: { role: 'user', text: gateWords(answer.words) }, opensGroup: false });
          }
        }
      }
    }
    // Remaining event kinds contribute through lookups or remain local-only.
  }
  return tagged;
}

export function latestCompaction(events: readonly SessionEvent[]): Extract<SessionEvent, { kind: 'compaction' }> | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e?.kind === 'compaction') return e;
  }
  return undefined;
}

/** Partitions the tagged stream into exchange groups. Each group is atomic for budget purposes:
 *  it is kept or dropped whole, so a call is never split from its result. */
function groupBy(tagged: Tagged[]): ProviderMessage[][] {
  const groups: ProviderMessage[][] = [];
  for (const t of tagged) {
    if (t.opensGroup || groups.length === 0) groups.push([]);
    groups[groups.length - 1]?.push(t.message);
  }
  return groups;
}

/** What one replayed map picture (1024 px on its long side) costs a request, at the dearest of the
 *  providers' image tokenizers; the text estimate cannot see it. */
const PICTURE_TOKENS = 1600;

/** A look's pictures in a message, which a replay sheds oldest first. */
const lookCount = (m: ProviderMessage): number => (m.role === 'tool' ? m.results.filter((r) => r.image !== undefined).length : 0);
/** The pictures the user gave with an order, in the message that carries them. */
const givenCount = (m: ProviderMessage): number => (m.role === 'user' ? m.images?.length ?? 0 : 0);
/** Every picture in a message: a look's, and the ones the user gave with an order. */
const pictureCount = (m: ProviderMessage): number => lookCount(m) + givenCount(m);

/** How many pictures given with an order `messages` carry. */
export function givenPicturesIn(messages: readonly ProviderMessage[]): number {
  return messages.reduce((n, m) => n + givenCount(m), 0);
}

function messageText(m: ProviderMessage): string {
  if (m.role === 'user') return m.text;
  if (m.role === 'assistant') return m.text + m.toolCalls.map((c) => JSON.stringify(c.args)).join('');
  return m.results.map((r) => r.content).join('');
}

const messageCost = (m: ProviderMessage, estimate: (text: string) => number): number => estimate(messageText(m)) + pictureCount(m) * PICTURE_TOKENS;

/** The digest of the messages each log's latest request carried, before the loop's note. */
const sentDigests = new WeakMap<SessionLog, string>();
const digestOf = (messages: readonly ProviderMessage[]): string => fnv1a(JSON.stringify(messages));

/** Records what a request of `log` carried, so the next projection can trust the provider's count. */
export function noteSentRequest(log: SessionLog, messages: readonly ProviderMessage[]): void {
  sentDigests.set(log, digestOf(messages));
}

/** The replay's size from the provider's own count: the context the latest assistant turn's request
 *  carried, which holds the system prompt, tools, reasoning and pictures the text estimate misses,
 *  plus the estimate of what came after it. Undefined, and the estimate decides, when that request
 *  is not the replay's prefix now (a shortened result, a dropped picture, a trim or a compaction). */
function measuredTotal(log: SessionLog, tagged: readonly Tagged[], opts: ProjectOptions): number | undefined {
  if (opts.beforeSeq !== undefined) return undefined;
  const sent = sentDigests.get(log);
  if (sent === undefined) return undefined;
  let anchor = tagged.length - 1;
  while (anchor >= 0 && tagged[anchor]!.context === undefined) anchor--;
  if (anchor < 0) return undefined;
  const full = keepRecentPictures(tagged.map((t) => t.message), pictureCaps.get(log));
  if (digestOf(full.slice(0, anchor)) !== sent) return undefined;
  const estimate = opts.estimate ?? estimateTokens;
  return tagged[anchor]!.context! + full.slice(anchor).reduce((sum, m) => sum + messageCost(m, estimate), 0);
}

function applyBudget(groups: ProviderMessage[][], opts: ProjectOptions, measured?: number): { windowed: ProviderMessage[]; total: number } {
  const estimate = opts.estimate ?? estimateTokens;
  const groupCost = (g: ProviderMessage[]): number => g.reduce((sum, m) => sum + messageCost(m, estimate), 0);

  const costs = groups.map(groupCost);
  const total = measured ?? costs.reduce((sum, cost) => sum + cost, 0);
  let kept = total;
  let first = 0;
  // Keep the newest exchange intact; provider overflow handling owns a single oversized group.
  while (first < groups.length - 1 && kept > opts.budgetTokens) {
    kept -= costs[first]!;
    first++;
  }
  return { windowed: groups.slice(first).flat(), total };
}

/** Pictures a replay keeps beyond the ones a batch drop leaves, and how many go at once. */
const PICTURES_KEPT = 8;
const PICTURE_BATCH = 4;

/** The pictures a log's requests may carry on this page once a provider refused one for its size. */
const pictureCaps = new WeakMap<SessionLog, number>();

/** How many pictures `messages` carry. */
export function picturesIn(messages: readonly ProviderMessage[]): number {
  return messages.reduce((n, m) => n + pictureCount(m), 0);
}

/** Holds every later request of `log` to its `kept` newest pictures, and returns `messages` held to them. */
export function capPictures(log: SessionLog, messages: ProviderMessage[], kept: number): ProviderMessage[] {
  pictureCaps.set(log, kept);
  return keepRecentPictures(messages, kept);
}

/** Drops the oldest looks four at a time once more than eight stand, so the replayed prefix,
 *  which provider caches key on, changes at most once every four pictures rather than on each, and
 *  a look that loses its picture says so where it said one came; an
 *  order's own pictures stay through its job. Under a `cap`, every picture past the cap's newest goes,
 *  and an order that would lose one of its pictures loses them all, as its words then say. */
function keepRecentPictures(messages: ProviderMessage[], cap?: number): ProviderMessage[] {
  const looks = messages.reduce((n, m) => n + lookCount(m), 0);
  let drop = cap !== undefined ? Math.max(0, picturesIn(messages) - cap) : Math.floor(Math.max(0, looks - PICTURES_KEPT) / PICTURE_BATCH) * PICTURE_BATCH;
  if (drop === 0) return messages;
  return messages.map((m) => {
    if (m.role === 'user' && cap !== undefined && drop > 0 && m.images !== undefined && m.images.length > 0) {
      drop = Math.max(0, drop - m.images.length);
      // A message that loses its pictures no longer says that they come with it.
      return { role: 'user', text: picturesWithheld(m.text) };
    }
    if (m.role !== 'tool' || drop === 0 || !m.results.some((r) => r.image !== undefined)) return m;
    return {
      role: 'tool',
      results: m.results.map((r) => {
        if (r.image === undefined || drop === 0) return r;
        drop--;
        const { image: _image, ...rest } = r;
        return { ...rest, content: lookWithheld(rest.content) };
      }),
    };
  });
}
