/* The map's bug overlay: a switch per kind of spot under a master (`overlay-switches.ts`). */
import { overlaySwitches, type Overlay } from './overlay-switches';

export const BUG_TAGS = ['trees', 'shrubs', 'flowers', 'crops', 'open'] as const;
export type BugTag = (typeof BUG_TAGS)[number];
export type BugOverlay = Overlay<BugTag>;

export const bugSwitches = overlaySwitches(BUG_TAGS);
