/**
 * The staged arrival of work that lands on the map at once (`core/commands/events.ts:STAGED_CAUSE`): a view shows its changes
 * one after another, in the order they were made, on `animConfig.stagedArrival`'s clock. Only the screen is late: the map
 * holds every change already, so whatever needs the view to match it (a capture, a change of any other cause, a new map)
 * lands what waits first. Under reduced motion nothing waits.
 */
import { STAGED_CAUSE, type KernelEvents } from '../../../core/commands/events';
import { isMotionReduced } from '../../../platform/channels/motion-state';
import { animConfig } from './anim-config';

type ObjectsChange = KernelEvents['objects-changed'];

/** A change of objects as the steps it arrives in: a staged one that adds many, as its removals and then the added objects
 *  in a few groups, in the order they were added; any other, whole. */
export function arrivalSteps(change: ObjectsChange): ObjectsChange[] {
  const added = change.added ?? [];
  if (change.cause !== STAGED_CAUSE || added.length < 2) return [change];
  const size = Math.ceil(added.length / animConfig.stagedArrival.partsPerChange);
  const steps: ObjectsChange[] = change.removed?.length ? [{ removed: change.removed, cause: change.cause }] : [];
  for (let i = 0; i < added.length; i += size) steps.push({ added: added.slice(i, i + size), cause: change.cause });
  return steps;
}

/** Whether a change of terrain takes no turn in the arrival: a staged one that moved no terrain cell shows nothing. */
export function stagedWithoutTerrain(cause: string | undefined, terrainCells: readonly unknown[]): boolean {
  return cause === STAGED_CAUSE && terrainCells.length === 0;
}

export class StagedArrival {
  private waiting: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** Milliseconds between two steps of the burst on screen; it only shortens until the burst is whole. */
  private pace = animConfig.stagedArrival.gapMs;
  private shownAt = 0;

  /** Shows a change of the map: one of `cause` STAGED_CAUSE in its turn, `staged` true, and any other at once, after what waits. */
  show(cause: string | undefined, step: (staged: boolean) => void): void {
    if (cause !== STAGED_CAUSE) { this.land(); step(false); return; }
    if (isMotionReduced()) { this.land(); step(true); return; }
    // The first step of a burst is shown at once; the rest follow it.
    if (this.timer === null) {
      step(true);
      this.shownAt = performance.now();
      this.timer = setTimeout(this.tick, this.pace);
      return;
    }
    this.waiting.push(() => step(true));
    const { gapMs, capMs } = animConfig.stagedArrival;
    this.pace = Math.min(this.pace, gapMs, capMs / this.waiting.length);
  }

  /** Shows everything that waits, in order, now. */
  land(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.pace = animConfig.stagedArrival.gapMs;
    const steps = this.waiting;
    this.waiting = [];
    for (const step of steps) step();
  }

  /** Forgets what waits: the view is about to draw the whole map anew, or is gone. */
  drop(): void {
    this.waiting = [];
    this.land();
  }

  private tick = (): void => {
    // A timer owes every step whose turn has passed, and the time past the last of them counts toward the next, so neither a
    // slow frame nor a pace finer than a timer stretches the burst.
    const owed = Math.max(1, Math.floor((performance.now() - this.shownAt) / this.pace));
    for (const step of this.waiting.splice(0, owed)) step();
    this.shownAt += owed * this.pace;
    if (this.waiting.length > 0) this.timer = setTimeout(this.tick, this.pace);
    else { this.timer = null; this.pace = animConfig.stagedArrival.gapMs; }
  };
}
