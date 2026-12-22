/* The map's fish overlay: a switch per water tag under a master (`overlay-switches.ts`). */
import { overlaySwitches, type Overlay } from './overlay-switches';

export const FISH_TAGS = ['river', 'waterfall', 'lake-low', 'lake-high'] as const;
export type FishTag = (typeof FISH_TAGS)[number];
export type FishOverlay = Overlay<FishTag>;

export const {
  initial: DEFAULT_FISH_OVERLAY, withMaster, withTag, parse: parseFishOverlay,
} = overlaySwitches(FISH_TAGS);
