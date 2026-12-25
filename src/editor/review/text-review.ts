// The text check behind one surface that names or describes something: one worker lease, checks run
// one after another, and the last completed result kept for its exact text (a few where the surface
// checks several sets of words). `text-session.ts` keeps
// the timer that waits for typing to settle and the composition gating.
import {
  REVIEW_TIME_LIMIT_MS, reviewText, ReviewTooLong, ReviewWorkerLease, type ReviewProgress, type ReviewResult, type TextPart,
} from '../../pipelines/moderation/text-check';
import type { TextField } from '../../pipelines/moderation/facts';
import { recordTextVerdict } from '../../state/text-check/text-verdicts';
import { automaticTextReview } from './edition-review';
import { reviewedTextParts } from './text-parts';

export type { ReviewProgress, ReviewResult, TextPart };

/** Why a text cannot go out: a refusal, a check that could not run, or text past the check's budget. */
export type ReviewIssue = Exclude<ReviewResult, { allowed: true }> | 'unavailable' | 'too-long';

/** What a running check reports while it is the current one. */
interface TextReviewListener {
  progress(progress: ReviewProgress): void;
  settled(result: ReviewResult): void;
  failed(issue: 'unavailable' | 'too-long'): void;
}

/** The key a check's approval belongs to: the exact resolved text, never the draft's identity. */
export const textReviewKey = (parts: readonly TextPart[]): string => JSON.stringify(parts);

/** The fields whose text a surface shows by the verdict kept on that exact text. */
const SHOWN_BY_VERDICT: ReadonlySet<TextField> = new Set(['planet', 'title']);

/** The keys of the texts a check approved on this page, held in memory only, so a name its field's
 *  check approved is not checked again as it is given on (a host's own check is rate-limited). */
const approvedKeys = new Set<string>();

/**
 * Records that the check approved `parts` on this page, for a field's check and a name given without
 * one alike: their key, so the text is not checked again as it is given on, and the verdict on each
 * planet name and each map title among them (`state/text-check/text-verdicts.ts`), by which a planet
 * no library entry carries shows its name wherever it goes and a map shows its title wherever it is
 * named (`shownMapTitle`, which reads a title's verdict by its trimmed text).
 */
function recordApproved(parts: readonly TextPart[], key: string): void {
  approvedKeys.add(key);
  for (const part of parts) if (SHOWN_BY_VERDICT.has(part.field)) recordTextVerdict(part.text.trim(), true);
}

/** Why a name given without a field to type it in cannot be taken. */
type GivenNameIssue = 'refused' | 'unavailable' | 'too-long';

/**
 * The check of `text` as the name of something in `field` that carries `known`, for a caller with no
 * field to type it in: what a field's commit runs, answered once. Null at once where the text is the
 * known one, was approved on this page, or the edition checks no typed text, so a name its field
 * already checked is written within the press that gives it; else the check's answer.
 */
export function givenNameIssue(text: string, known: string, field: TextField): null | Promise<GivenNameIssue | null> {
  const parts = reviewedTextParts(text, known, field);
  const key = textReviewKey(parts);
  if (!automaticTextReview || parts.length === 0 || approvedKeys.has(key)) return null;
  return reviewText(parts, new AbortController().signal, () => {}).then((result) => {
    if (!result.allowed) return 'refused';
    recordApproved(parts, key);
    return null;
  }, (error: unknown) => (error instanceof ReviewTooLong ? 'too-long' : 'unavailable'));
}

interface Run { key: string; parts: readonly TextPart[]; controller: AbortController; turn: Turn; promise: Promise<ReviewResult> }

/** How many completed results a surface that checks several sets of words keeps: its own and the few checked beside them. */
export const SEVERAL_WORDS_KEPT = 4;

/** A run's hold on the checks behind it: `free` resolves once it ends, or once it has run the check's
 *  time limit since it began. */
interface Turn { free: Promise<void>; begin(): void; end(): void }

function turn(): Turn {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let release = (): void => {};
  const free = new Promise<void>((resolve) => { release = resolve; });
  return {
    free,
    begin: () => { timer = setTimeout(release, REVIEW_TIME_LIMIT_MS); },
    end: () => { clearTimeout(timer); release(); },
  };
}

/** Resolves once every check `ahead` has let go of its turn, or `signal` aborts. */
function waitBehind(ahead: readonly Promise<void>[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    signal.addEventListener('abort', done, { once: true });
    void Promise.all(ahead).then(done);
    function done(): void {
      signal.removeEventListener('abort', done);
      resolve();
    }
  });
}

/** Whether `newer` holds a field `older` holds with other text, which makes the older check outdated. */
const supersedes = (newer: readonly TextPart[], older: readonly TextPart[]): boolean =>
  newer.some((part) => older.some((old) => old.field === part.field && old.text !== part.text));

export class TextReviewer {
  /** `kept` is how many completed results stay: one where the surface checks one set of words. */
  constructor(private readonly kept = 1) {}

  private readonly lease = new ReviewWorkerLease();
  private completed: { key: string; result: ReviewResult }[] = [];
  /** The checks on their way, the running one first and the waiting ones after it in order. */
  private runs: Run[] = [];

  /** The completed result for `key`, if a recent finished check was of it. */
  resultFor(key: string): ReviewResult | undefined {
    return this.completed.find((entry) => entry.key === key)?.result;
  }

  /** Whether a check of `parts` would start a new run rather than reuse a result or a run on its way. */
  wouldStart(parts: readonly TextPart[]): boolean {
    const key = textReviewKey(parts);
    return parts.length > 0 && !this.resultFor(key) && !this.runs.some((run) => run.key === key);
  }

  /** Checks `parts`, reusing the result or the run for the same text. A check on its way for other
   *  text of a field `parts` holds is stopped; any other runs first, and this one after it or once it
   *  has run the check's time limit since it began. `listener`
   *  hears only while this run is on its way. */
  check(parts: TextPart[], listener: TextReviewListener): Promise<ReviewResult> {
    const key = textReviewKey(parts);
    if (!parts.length) return Promise.resolve({ allowed: true });
    const done = this.resultFor(key);
    if (done) return Promise.resolve(done);
    const same = this.runs.find((run) => run.key === key);
    if (same) return same.promise;
    for (const run of [...this.runs]) if (supersedes(parts, run.parts)) this.stop(run);
    const controller = new AbortController();
    const run: Run = { key, parts, controller, turn: turn(), promise: Promise.resolve({ allowed: true }) };
    const ahead = this.runs.map((other) => other.turn.free);
    this.runs.push(run);
    const current = (): boolean => this.runs.includes(run);
    listener.progress({ phase: 'checking' });
    const start = (): Promise<ReviewResult> => {
      if (controller.signal.aborted) return Promise.reject(controller.signal.reason);
      run.turn.begin();
      return reviewText(parts, controller.signal, (progress) => { if (current()) listener.progress(progress); }, this.lease);
    };
    run.promise = (ahead.length ? waitBehind(ahead, controller.signal).then(start) : start()).then((result) => {
      if (result.allowed) recordApproved(parts, key);
      if (current()) {
        this.completed = [{ key, result }, ...this.completed.filter((entry) => entry.key !== key)].slice(0, this.kept);
        listener.settled(result);
      }
      return result;
    }, (error: unknown) => {
      if (current()) listener.failed(error instanceof ReviewTooLong ? 'too-long' : 'unavailable');
      throw error;
    }).finally(() => {
      run.turn.end();
      this.runs = this.runs.filter((other) => other !== run);
    });
    return run.promise;
  }

  private stop(run: Run): void {
    this.runs = this.runs.filter((other) => other !== run);
    run.controller.abort();
  }

  /** Stops every check on its way; the key of the one running, if any. */
  cancel(): string | undefined {
    const key = this.runs[0]?.key;
    for (const run of [...this.runs]) this.stop(run);
    return key;
  }

  /** Forgets the completed result, as a closed window does. */
  forget(): void {
    this.completed = [];
  }

  /** Releases the check's worker. */
  dispose(): void {
    this.lease.dispose();
  }
}
