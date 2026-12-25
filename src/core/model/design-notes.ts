/** A map's design notes: for each assistant job, what was asked and the assistant's closing words,
 *  newest first. One record shared by the save file, the share code and every reader of either. */

export interface DesignNote {
  /** The order as its author typed it. */
  order: string;
  /** The words the assistant closed that job with. */
  summary: string;
}

export interface DesignNotes { jobs: readonly DesignNote[] }

/** The notes' bounds, in UTF-8 bytes of their texts: all of them, one job's share, and the share of
 *  a job its order may take, which leaves the closing words the rest; and the most jobs kept. */
export const DESIGN_NOTES_LIMITS = { bytes: 2048, job: 1024, order: 384, jobs: 16 } as const;

/** The least room a further job is given; with less left the notes end. */
const JOB_FLOOR = 48;
/** What a text cut to its room ends with. */
const CUT_MARK = '…';

const encoder = new TextEncoder();
const bytesOf = (text: string): number => encoder.encode(text).length;

/** What no reader sees and the text check sets aside before it reads (`pipelines/moderation/text/policy.ts:normalizeText`):
 *  format characters (the tag block, direction overrides, zero-width marks), the grapheme joiner and the variation
 *  selectors. A text that kept them would be shown and sent with words the check never read. */
const UNSEEN = /[\p{Cf}\u034f\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;

/** `value` as the notes carry a text: only what a reader sees, line ends as `\n`, no other control
 *  character, no blank ends. */
function clean(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(UNSEEN, '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029]/g, ' ').trim();
}

/** `text` within `room` bytes, cut between characters and marked where it was cut. */
function within(text: string, room: number): string {
  if (bytesOf(text) <= room) return text;
  const mark = bytesOf(CUT_MARK);
  let out = '';
  let used = 0;
  for (const char of text) {
    const size = bytesOf(char);
    if (used + size > room - mark) break;
    out += char;
    used += size;
  }
  return room >= mark ? `${out.trimEnd()}${CUT_MARK}` : '';
}

/** The UTF-8 bytes the texts of `notes` hold. */
export function designNotesBytes(notes: DesignNotes | undefined): number {
  return notes ? notes.jobs.reduce((sum, job) => sum + bytesOf(job.order) + bytesOf(job.summary), 0) : 0;
}

/** Untrusted notes (a save, a code, a record's jobs) reduced to the record the formats carry: jobs in
 *  the order given, each within its share, until the bound is reached; undefined when none is left.
 *  Notes that passed it pass it again unchanged. */
export function clampDesignNotes(raw: unknown): DesignNotes | undefined {
  const list = Array.isArray(raw) ? raw : (raw as { jobs?: unknown } | null)?.jobs;
  if (!Array.isArray(list)) return undefined;
  const jobs: DesignNote[] = [];
  let room: number = DESIGN_NOTES_LIMITS.bytes;
  for (const entry of list) {
    if (jobs.length >= DESIGN_NOTES_LIMITS.jobs || room < JOB_FLOOR) break;
    if (!entry || typeof entry !== 'object') continue;
    const share = Math.min(room, DESIGN_NOTES_LIMITS.job);
    const order = within(clean((entry as { order?: unknown }).order), Math.min(share, DESIGN_NOTES_LIMITS.order));
    const summary = within(clean((entry as { summary?: unknown }).summary), share - bytesOf(order));
    if (order === '' && summary === '') continue;
    jobs.push({ order, summary });
    room -= bytesOf(order) + bytesOf(summary);
  }
  return jobs.length > 0 ? { jobs } : undefined;
}

/** Every text of `notes`, in order: what a text check reads. */
export function designNotesTexts(notes: DesignNotes | undefined): string[] {
  return notes ? notes.jobs.flatMap((job) => [job.order, job.summary]).filter((text) => text !== '') : [];
}
