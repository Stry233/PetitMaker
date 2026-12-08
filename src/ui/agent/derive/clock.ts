/* Elapsed-time readings shared by the desk card, the tickets and the folded hero chip. */
import type { JobView, PanelView } from '../../../agent/panel';
import { PHASE } from './phase';
import type { I18nKey } from '../../../i18n/keys';

/** `M:SS` from a second count, or null where there is nothing to show. */
export function fmtClock(secs: number | null): string | null {
  if (secs === null || secs < 0) return null;
  const whole = Math.floor(secs);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** What the hero chip says, or null where there is nothing for it to say. */
interface HeroChipFace { wordKey: I18nKey; clock: string }

/** Whether the folded hero chip has a job to time: one is actively progressing. */
export function heroChipTimes(view: PanelView): view is PanelView & { current: JobView } {
  return PHASE[view.phase].running && view.current !== undefined;
}

/** Folded-character status, only while a job is actively progressing. */
export function heroChipFace(view: PanelView, now: number): HeroChipFace | null {
  if (!heroChipTimes(view)) return null;
  const clock = fmtClock((now - view.current.orderAt) / 1000);
  if (clock === null) return null;
  return { wordKey: PHASE[view.phase].word, clock };
}

/** Duration from the job's order to the session's final recorded event. */
export function clockOf(view: PanelView, job: JobView): string | null {
  return fmtClock((view.lastEventAt - job.orderAt) / 1000);
}
