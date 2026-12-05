/*
 * The tour's reels: which set a card plays (the one for the live input mode and layout shape, which
 * every locale shares), which encoding the engine plays, and each reel's segments. The set's
 * format is `assets/tour/reel-set.ts`'s.
 *
 * Lite's table is empty (`reel-files.ts`), so its cards find no reel; `SUPPORTS_TOUR_REELS` also
 * drops the fetches from its bundle, whose container has none.
 */
import {
  reelPaths, reelTimingIn, type ReelForm, type ReelTiming,
} from '../../../assets/tour/reel-set';
import { readJsonOnce } from '../../../platform/async/json-read';
import type { InputMode } from '../../../platform/device/input-mode';
import type { LayoutShape } from '../../../platform/device/layout-shape';
import { SUPPORTS_TOUR_REELS } from '../../../platform/build/edition';
import type { I18nKey } from '../../../i18n/keys';
import { REEL_FILES } from './reel-files';
import type { TourKind } from './deck';

/** The form recorded for an input mode and a screen shape. */
export function reelForm(inputMode: InputMode, shape: LayoutShape): ReelForm {
  return `${inputMode === 'touch' ? 'touch' : 'mouse'}-${shape === 'portrait' ? 'tall' : 'land'}`;
}

export interface ReelFiles {
  mp4: string | null;
  poster: string | null;
  /** The set's timing table. */
  timing: string | null;
  kind: TourKind;
}

const fileOf = (path: string): string | null => REEL_FILES[path] ?? null;

/** The reel `kind` plays in `form`; null where its set lacks it. */
export function reelFiles(form: ReelForm, kind: TourKind): ReelFiles | null {
  const paths = reelPaths(form, kind);
  const mp4 = fileOf(paths.mp4);
  return mp4 ? { mp4, poster: fileOf(paths.poster), timing: fileOf(paths.timing), kind } : null;
}

/** The file the reel's `<video>` plays: its H.264 encoding. */
export function playedReel(files: ReelFiles): string | null {
  return files.mp4;
}

/** The reel's segments from its set's timing table; a table that does not arrive reads as none, and
 *  the reel plays without segments until a card asks again. */
export function reelTiming(files: ReelFiles): Promise<ReelTiming | null> {
  const url = files.timing;
  if (!SUPPORTS_TOUR_REELS || !url) return Promise.resolve(null);
  return readJsonOnce(url).then((table) => reelTimingIn(table, files.kind));
}

/** The caption each segment shows under its reel, by kind and segment id. A segment with no caption
 *  here shows none. Mouse wording; touch readings are in `i18n/terms/device-readings.ts`. */
export const REEL_CAPTIONS: Readonly<Record<TourKind, Readonly<Record<string, I18nKey>>>> = {
  welcome: {
    pick: 'tour.reel.welcome.pick', size: 'tour.reel.welcome.size', spray: 'tour.reel.welcome.spray',
    'river-pick': 'tour.reel.welcome.river_pick', river: 'tour.reel.welcome.river',
    'wood-pick': 'tour.reel.welcome.wood_pick', wood: 'tour.reel.welcome.wood', see: 'tour.reel.welcome.see',
  },
  move: {
    drag: 'tour.reel.move.drag', zoom: 'tour.reel.move.zoom', space: 'tour.reel.move.space', turn: 'tour.reel.move.turn',
    fit: 'tour.reel.move.fit',
    pinch: 'tour.reel.move.pinch', tool: 'tour.reel.move.tool', two: 'tour.reel.move.two',
  },
  shape: {
    pick: 'tour.reel.shape.pick', tier1: 'tour.reel.shape.tier1', tier2: 'tour.reel.shape.tier2',
    tier3: 'tour.reel.shape.tier3', carve: 'tour.reel.shape.carve', see: 'tour.reel.shape.see',
  },
  objects: {
    open: 'tour.reel.objects.open', carry: 'tour.reel.objects.carry', hold: 'tour.reel.objects.hold',
    drag: 'tour.reel.objects.drag', pick: 'tour.reel.objects.pick', plant: 'tour.reel.objects.plant',
  },
  blueprint: {
    pick: 'tour.reel.blueprint.pick', place: 'tour.reel.blueprint.place', turn: 'tour.reel.blueprint.turn',
    move: 'tour.reel.blueprint.move', frame: 'tour.reel.blueprint.frame', save: 'tour.reel.blueprint.save',
    library: 'tour.reel.blueprint.library',
  },
  view3d: {
    stand: 'tour.reel.view3d.stand', turn: 'tour.reel.view3d.turn', tilt: 'tour.reel.view3d.tilt',
    zoom: 'tour.reel.view3d.zoom', move: 'tour.reel.view3d.move', flat: 'tour.reel.view3d.flat',
  },
  generate: {
    open: 'tour.reel.generate.open', build: 'tour.reel.generate.build', area: 'tour.reel.generate.area',
    paint: 'tour.reel.generate.paint', maze: 'tour.reel.generate.maze', island: 'tour.reel.generate.island',
  },
  assistant: {
    open: 'tour.reel.assistant.open', connect: 'tour.reel.assistant.connect', model: 'tour.reel.assistant.model',
    order: 'tour.reel.assistant.order', plan: 'tour.reel.assistant.plan', build: 'tour.reel.assistant.build',
    done: 'tour.reel.assistant.done',
  },
  share: { open: 'tour.reel.share.open', keep: 'tour.reel.share.keep', friend: 'tour.reel.share.friend' },
};
