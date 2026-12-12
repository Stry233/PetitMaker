/* Elapsed-time readings shared by the status card, the stage and the folded chip. */
import { timeWorked, type JobView, type PanelView } from '../../../agent/panel';
import { PHASE } from './phase';
import type { I18nKey } from '../../../i18n/keys';

/** `M:SS` from a second count, or null where there is nothing to show. */
export function fmtClock(secs: number | null): string | null {
  if (secs === null || secs < 0) return null;
  const whole = Math.floor(secs);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** What the folded chip says, or null where there is nothing for it to say. */
interface FoldedChipFace { wordKey: I18nKey; clock: string }

/** Whether the folded chip has a job to time: one is actively progressing. */
export function foldedChipTimes(view: PanelView): view is PanelView & { current: JobView } {
  return PHASE[view.phase].running && view.current !== undefined;
}

/** Folded-character status, only while a job is actively progressing. */
export function foldedChipFace(view: PanelView, now: number): FoldedChipFace | null {
  if (!foldedChipTimes(view)) return null;
  const clock = fmtClock(timeWorked(view.current, now) / 1000);
  if (clock === null) return null;
  return { wordKey: PHASE[view.phase].word, clock };
}

/** The whole seconds left before a request that waits to be tried again is. */
export function retrySeconds(retry: { since: number; delayMs: number }, now: number): number {
  return Math.ceil(Math.max(0, retry.since + retry.delayMs - now) / 1000);
}
