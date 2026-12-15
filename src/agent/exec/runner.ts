/**
 * The runner: live app state assembled into `LoopDeps` per job, and the one place `send`, `stop`
 * and `resume` reach the log. `makeToolDeps()` is called fresh at every launch, so a `GridState`
 * captured at mount time never reaches a later job.
 *
 * One job runs at a time. `composerRoute` turns a mid-job `send` into a steer once the phase shows
 * the job, and the `inflight` promise guards the gap between reading the phase and appending: a
 * `send` that would start a second `runJob` queues a steer instead. `active()` reads that promise,
 * so it always matches whether a job is running.
 */
import type { RuleDispatcher } from '../../core/model/rule-dispatcher';
import { append, type SessionLog } from '../core/log';
import type { Adapter } from '../core/adapter';
import type { Oversight } from '../core/loop/gates';
import { runJob, type LoopDeps } from '../core/loop/loop';
import { hasJobCheckpoint, isJobActive, jobRegion, jobUndoFloor } from '../core/loop/job-reads';
import { putAwayWhileBuilding } from './annotations-layer';
import { ordersRefused, type KeyStanding } from '../core/view/repair-policy';
import { derivePhase, deriveView } from '../core/view/project-view';
import { deriveHold } from '../core/view/view-phase';
import { createSkippableSleeper } from '../core/loop/skippable-sleep';
import { requestReplySuggestion } from '../core/loop/reply-suggestion';
import { orderRegion } from '../core/order-region';
import { MAP_LEFT, type JobOutcome, type JobStopCause, type OrderPicture } from '../core/types';
import { connectionStamp } from '../connection/connection-store';
import { queueSteer, returnSteers } from '../core/loop/steering';
import { buildAdapter } from '../providers/connect';
import type { ProviderId, ProviderRegion } from '../providers/defaults';
import { customModelFor, modelCapabilities } from '../providers/model-catalog';
import { lightestEffort, thinkingChoices, thinkingChoiceKey } from '../providers/reasoning';
import { redactSecrets } from '../../platform/remote/redact';
import { composerRoute, submitComposer } from '../core/loop/composer-routing';
import { buildSystemPrompt } from '../prompts';
import { buildMapContext, type AgentToolDeps } from '../tools';
import type { ScriptSession } from '../tools/deps';
import { drawShortlist, type JobShortlist } from '../tools/reading/shortlist';
import { scriptSession } from './executor';
import { jobLoopDeps } from './job-deps';
import { screenText } from './content-check';
import type { SessionPort } from './session-port';

export interface RunnerConfig {
  providerId: ProviderId; apiKey: string; model: string; customBaseUrl?: string;
  /** Ignored by every provider that is not region-split. */
  region?: ProviderRegion;
  /** The armed key's stamp (`connection/connection-store.ts:AgentConnectionState.keyStamp`). */
  keyStamp?: number;
  /** The custom endpoint's answer stamp (`connection/connection-store.ts:AgentConnectionState.endpointAnswered`). */
  endpointAnswered?: number;
  oversight: Oversight;
  effort?: string;
  /** User-set token limits for the armed model: the context window the loop budgets against and the
   *  reply cap each request asks for. Absent means the model's own. */
  context?: number;
  maxInput?: number;
  maxOutput?: number;
  /** The editor's display language, as the system prompt's `{uiLanguage}` fallback: the language to
   *  open in when the user has not typed anything readable yet (a first message, bare coordinates).
   *  Absent reads as English, which is the prompt's own default. Read per job, like everything else
   *  here, so changing the editor's language reaches the next one. */
  uiLocale?: string;
  makeToolDeps: () => AgentToolDeps;
  registry: RuleDispatcher;
  /** The session the runner reads its log from and publishes live parts to. */
  session: SessionPort;
  /** How the armed connection stands as words arrive; a caller with none to report holds a pasted key. */
  keyStanding?: () => KeyStanding;
}

const KEY_HELD: KeyStanding = { connected: true };

/**
 * The connection a running job is bound to, as its launch froze it. Every turn of a job reaches the
 * same host and model whatever the settings do meanwhile, since the Anthropic dialect must not feed
 * one model's signed thinking to another. Settings read this to mark the row the job is using.
 */
export interface LiveConnection {
  providerId: ProviderId;
  model: string;
  customBaseUrl?: string;
  region?: ProviderRegion;
}

/**
 * When the latest job ended on a question with no suggestion of its own, asks the model for a reply
 * the user may send, and files it while that job is still the latest settled one on the session's
 * log. Returns the request's cancel.
 */
function suggestReply(
  session: SessionPort,
  log: SessionLog,
  adapter: Adapter,
  connection: Parameters<typeof requestReplySuggestion>[1],
): () => void {
  const view = deriveView(log);
  const job = view.jobs[view.jobs.length - 1];
  const current = () => {
    if (!job || session.log() !== log || isJobActive(log)) return false;
    const jobs = deriveView(log).jobs;
    return jobs[jobs.length - 1]?.orderSeq === job.orderSeq;
  };
  if (!job?.question || !job.summary || view.suggestion || !current()) return () => {};
  const controller = new AbortController();
  const unwatch = session.watch(() => { if (!current()) controller.abort(); });
  void requestReplySuggestion(adapter, connection, { request: job.orderText, question: job.summary }, controller.signal)
    .then((result) => {
      if (result && !controller.signal.aborted && current()) {
        append(log, { kind: 'replySuggested', orderSeq: job.orderSeq, ...result });
      }
    }).finally(unwatch);
  return () => { controller.abort(); unwatch(); };
}

export function createRunner(cfg: RunnerConfig): {
  /** Takes typed text by the phase: an order, a note for the running job, a gate's answer, or a
   *  note that continues the held job. Nothing while the repair policy refuses words
   *  (`core/view/repair-policy.ts:ordersRefused`). `images` (data URLs) go with a new order only. */
  send(text: string, images?: readonly OrderPicture[]): void;
  /**
   * Stops the running job: it is cut at once and held where it stands, no request or edit follows,
   * and the edits made stay. `by` names a cause other than the user. Nothing where no job runs.
   */
  stop(by?: JobStopCause): void;
  /** Ends the held job: it cannot be continued after. Nothing where no job is held. */
  end(): void;
  /**
   * Continues the held job as the same job, with no note (`send` carries one): from a stop where
   * it stopped, from a spent turn allowance with a new one, from an error at the turn that failed.
   * Nothing where no job is held, while one runs, or while the policy refuses words. A held job
   * whose map is no longer the open one is settled instead (`mapChanged`).
   */
  resume(): void;
  /** Settles the held job where the open map is not the one it was ordered on: it goes on nowhere
   *  else. A running job watches its own map. */
  mapChanged(): void;
  active(): boolean;
  /** Ends a standing retry backoff early (the request cell's retry press); a no-op when none is
   *  pending. Never touches `withIdleTimeout`'s stream-idle bound or the summary idle bound: this
   *  is the retry ladder's own wait, and skipping it changes timing and nothing else. */
  retryNow(): void;
  /** The connection the job in flight is bound to, or undefined where none is running. */
  connection(): LiveConnection | undefined;
} {
  let inflight: Promise<JobOutcome | 'paused'> | undefined;
  let abortController: AbortController | undefined;
  // Set beside `inflight` and cleared with it, so the two can never disagree about whether there is
  // a job whose connection this describes.
  let launched: LiveConnection | undefined;
  // What the job on `log` works from across its launches: the materials drawn at its order and what
  // its scripts keep. It lives in this page alone, so a job a reload held continues with neither.
  let memory: { log: SessionLog; shortlist?: JobShortlist; script: ScriptSession } | undefined;
  // One sleeper per runner: a retryNow() press has no view of job boundaries, and skip() resolves
  // only a sleep pending at that moment.
  const sleeper = createSkippableSleeper();
  let cancelReply = () => {};
  let unwatchHeld = () => {};
  const { session } = cfg;

  /** Hands the notes queued on `log` back to the user once no loop is there to read them, so none
   *  waits for another job. A log the session has replaced keeps its own. */
  function handBackNotes(log: SessionLog): void {
    if (session.log() === log) session.returnNotes(returnSteers(log));
  }

  /** Ends the job held on `log` because another map took its map's place. */
  function endOffMap(log: SessionLog): void {
    // The undo depth of another map says nothing of this job's edits, so the end records none.
    append(log, { kind: 'jobEnd', outcome: 'aborted', stoppedBy: MAP_LEFT });
  }

  /** Keeps watching the map of a job that rests held, since no loop is left to see another map
   *  take its place. */
  function watchHeld(log: SessionLog, toolDeps: AgentToolDeps): void {
    if (session.log() !== log || !deriveHold(log)) return;
    unwatchHeld = toolDeps.onMapLeft?.(() => {
      if (!inflight && session.log() === log && deriveHold(log)) endOffMap(log);
    }) ?? (() => {});
  }

  /** Whether this page still holds what the job on `log` works from. */
  function remembers(log: SessionLog): boolean {
    return memory?.log === log;
  }

  function launch(toolDeps: AgentToolDeps): void {
    cancelReply();
    unwatchHeld();
    unwatchHeld = () => {};
    const log = session.log();
    // Every launch of a job works in the region its order records, whatever the page holds since.
    const own = jobRegion(log);
    if (own) toolDeps.getRegion = () => own;
    // A continuation that found nothing kept starts the job's memory again, without a draw.
    const kept = memory?.log === log ? memory : memory = { log, script: scriptSession('lead') };
    if (kept.shortlist) toolDeps.shortlist = kept.shortlist;
    // No script outlives the launch it ran in.
    kept.script.running = false;
    const controller = new AbortController();
    abortController = controller;
    // A job owns the log it launched with. Replacing that log aborts the job before it can edit the
    // map behind a fresh session; completion stays on the old log and new-log steers wait there.
    const unwatchLog = session.watch(() => {
      if (session.log() !== log) controller.abort();
    });
    // A job owns the map it launched on too: another map taking its place stops it, as Stop does.
    const unwatchMap = toolDeps.onMapLeft?.(() => controller.abort(MAP_LEFT)) ?? (() => {});
    // The annotations go away once the job has an edit of its own on the map's history.
    const layer = toolDeps.annotationsLayer;
    const unwatchBuilt = layer
      ? putAwayWhileBuilding(log, layer, () => hasJobCheckpoint(log) && toolDeps.getExecutor().historyDepth() > jobUndoFloor(log))
      : () => {};
    const adapter = buildAdapter(cfg);
    const listed = modelCapabilities(cfg.providerId, cfg.model, cfg.customBaseUrl);
    const thinking = thinkingChoices(listed, cfg.providerId).find((choice) => thinkingChoiceKey(choice) === cfg.effort);
    // Keep the total window separate from a smaller input budget. Empty overrides leave discovery intact.
    const capabilities = cfg.context === undefined && cfg.maxInput === undefined ? listed : {
      ...listed,
      ...(cfg.context !== undefined ? { context: cfg.context } : {}),
      ...(cfg.maxInput !== undefined ? { maxInput: cfg.maxInput } : {}),
    };
    // A model the user listed for a custom endpoint asks for the reply cap its row names.
    const maxOutput = cfg.maxOutput ?? customModelFor(cfg.providerId, cfg.model, cfg.customBaseUrl)?.maxOutput;
    const replyEffort = lightestEffort(capabilities);
    const replyConnection = { model: cfg.model, capabilities, thinking: replyEffort ? { effort: replyEffort } : undefined };
    launched = {
      providerId: cfg.providerId,
      model: cfg.model,
      ...(cfg.customBaseUrl !== undefined ? { customBaseUrl: cfg.customBaseUrl } : {}),
      ...(cfg.region !== undefined ? { region: cfg.region } : {}),
    };
    const promptOpts = cfg.uiLocale !== undefined ? { uiLocale: cfg.uiLocale } : {};
    const system = buildSystemPrompt(cfg.registry, promptOpts);
    // `runner-host.ts` mutates this config in place, so a changed oversight tier applies to the next
    // write of the running job.
    const loopDeps: LoopDeps = Object.assign(jobLoopDeps({
      toolDeps, adapter, model: cfg.model, capabilities, thinking, system,
      ...(maxOutput !== undefined ? { maxOutputTokens: maxOutput } : {}),
      oversight: () => cfg.oversight, signal: controller.signal, log, script: kept.script,
      onChildProgress: (callId, p) => {
        if (session.log() === log) session.setChildLive(callId, p);
      },
    }), {
      // The user's words meet the export content check before any provider does.
      screen: (text: string) => screenText(text, cfg.uiLocale),
      sleep: sleeper.sleep,
      failedOn: connectionStamp(cfg),
      // The turn as it arrives. Everything the panel shows while a turn is in flight comes through
      // here: the loop appends nothing until the turn closes, so without this the phase never
      // leaves `thinking`, the assistant's sentence appears only once it is finished, and a tool
      // call shows no row until its result lands. The loop nulls it at every exit of its own.
      onLive: (parts: Parameters<NonNullable<LoopDeps['onLive']>>[0]) => {
        if (session.log() === log) session.setLive(parts);
      },
    });
    inflight = runJob(log, loopDeps)
      .then((outcome) => {
        if (outcome === 'done') cancelReply = suggestReply(session, log, adapter, replyConnection);
        return outcome;
      })
      .catch((err): JobOutcome => {
        // Convert an unexpected rejection into a terminal incident so the job always settles.
        const message = err instanceof Error ? err.message : String(err);
        append(log, { kind: 'incident', error: { cls: 'unknown', detail: redactSecrets(message) } });
        return 'incident';
      })
      .finally(() => {
        inflight = undefined;
        launched = undefined;
        if (abortController === controller) abortController = undefined;
        unwatchLog();
        unwatchMap();
        unwatchBuilt();
        watchHeld(log, toolDeps);
        handBackNotes(log);
        // The loop clears the live parts on every path it takes itself; this covers the one it
        // does not, the stray throw caught above, which would otherwise leave a half-streamed turn
        // standing in the panel for the rest of the session.
        if (session.log() === log) { session.setLive(null); session.setChildLive(null, null); }
      });
  }

  /** Settles the job held on `log` where the open map is not the one its order names, and says
   *  whether it did. This is all a session read from storage can tell; a job this page ran is
   *  watched by `watchHeld`. */
  function settleOffMap(log: SessionLog): boolean {
    const view = deriveView(log);
    const held = view.held ? view.current ?? view.jobs[view.jobs.length - 1] : undefined;
    if (!held) return false;
    const open = cfg.makeToolDeps().getState().template.id || undefined;
    // A job whose order names no map cannot be told from this one.
    if (held.mapId === undefined || held.mapId === open) return false;
    endOffMap(log);
    return true;
  }

  /** Whether the policy refuses typed words on `log` now. */
  function refuses(log: SessionLog): boolean {
    return ordersRefused(deriveView(log), cfg.keyStanding?.() ?? KEY_HELD);
  }

  /** Routes `trimmed` by the phase: an order, a steer, a gate's answer or a note that continues the held job. */
  function file(trimmed: string, images?: readonly OrderPicture[]): void {
    const log = session.log();
    const phase = derivePhase(log);
    const route = composerRoute(phase);

    if (inflight && (route === 'order' || route === 'resume-note')) {
      queueSteer(log, trimmed); // reentry: a live job already owns this log
      return;
    }

    if (route === 'order') {
      const toolDeps = cfg.makeToolDeps();
      // Drawn once when the order is filed: the order reads it and the job's scripts and helpers build from the same draw.
      memory = { log, shortlist: drawShortlist(), script: scriptSession('lead') };
      toolDeps.shortlist = memory.shortlist;
      const mapContext = buildMapContext(toolDeps.getState(), toolDeps.getRegion(), toolDeps);
      const region = orderRegion(toolDeps.getRegion());
      // The map the order is filed against, stamped at submission for the panel's rollback guard.
      const mapId = toolDeps.getState().template.id;
      const result = submitComposer(log, phase, trimmed, {
        mapContext, ...(region ? { region } : {}), ...(mapId ? { mapId } : {}),
        ...(images?.length ? { images: images.map((p) => p.src), thumbs: images.map((p) => p.thumb) } : {}),
      });
      if (result.startsJob) launch(toolDeps);
      return;
    }

    // Words typed to a job another map has replaced start an order on the open map.
    if (route === 'resume-note' && settleOffMap(log)) { file(trimmed, images); return; }

    const result = submitComposer(log, phase, trimmed, remembers(log) ? undefined : { memoryLost: true });
    if (result.route === 'resume-note') launch(cfg.makeToolDeps());
    // A phase that reads as working with no loop behind it has nothing to read a note.
    else if (!inflight) handBackNotes(log);
  }

  const runner: ReturnType<typeof createRunner> = {
    send(text: string, images?: readonly OrderPicture[]): void {
      const trimmed = text.trim();
      if (trimmed === '' || refuses(session.log())) return;
      file(trimmed, images);
    },
    stop(by?: JobStopCause): void {
      cancelReply();
      if (inflight) { abortController?.abort(by); return; }
      // An order no loop took up is held like any other stop, written here.
      const log = session.log();
      if (isJobActive(log)) append(log, { kind: 'paused', ...(by ? { by } : {}) });
    },
    end(): void {
      if (inflight) return;
      const log = session.log();
      const hold = deriveHold(log);
      if (!hold || settleOffMap(log)) return;
      cancelReply();
      unwatchHeld();
      unwatchHeld = () => {};
      append(log, {
        kind: 'jobEnd', outcome: 'aborted',
        undoIndex: cfg.makeToolDeps().getExecutor().historyDepth(),
        // A job a reload or a removed key stopped keeps that cause on its record.
        ...(hold.by ? { stoppedBy: hold.by } : {}),
      });
    },
    resume(): void {
      if (inflight) return;
      const log = session.log();
      if (!deriveHold(log) || refuses(log) || settleOffMap(log)) return;
      append(log, { kind: 'resumed', ...(remembers(log) ? {} : { memoryLost: true as const }) });
      launch(cfg.makeToolDeps());
    },
    mapChanged(): void {
      if (!inflight) settleOffMap(session.log());
    },
    active(): boolean {
      return inflight !== undefined;
    },
    retryNow(): void {
      sleeper.skip();
    },
    connection(): LiveConnection | undefined {
      return inflight === undefined ? undefined : launched;
    },
  };
  return runner;
}
