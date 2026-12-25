/**
 * The views of the 3D map. The free view is the editor's own camera; the other three look at the
 * map as a player would: through a camera held at eye height (photo), from behind a character
 * (play) and from far above the land (build). The photo and play views walk a character over the
 * map and edit nothing.
 */

import { standInShown, type MapStandIn } from '../map/map-stand-in';
import type { GridState } from '../../core/model/types';

/** The views in the order one press after another goes through them. */
export const SCENE_VIEW_ORDER = ['free', 'photo', 'play', 'build'] as const;
export type SceneView = (typeof SCENE_VIEW_ORDER)[number];

/** The view a press of the view button goes to from `view`. */
export function nextSceneView(view: SceneView): SceneView {
  return SCENE_VIEW_ORDER[(SCENE_VIEW_ORDER.indexOf(view) + 1) % SCENE_VIEW_ORDER.length]!;
}

/** Whether `view` walks a character over the map, which takes every press and drag on it. */
export function walksMap(view: SceneView): boolean {
  return view === 'photo' || view === 'play';
}

/** Whether the map is only looked at now: a stand-in is drawn in its place, a walking view of the
 *  3D map is on, or a repair's plan is landing on it a slice at a time (`RepairSession.landing`).
 *  A press on it then moves the camera alone (`PressFacts.lookOnly`), and no command changes the
 *  map, its history or its selection (`keymap/registry.ts:MAP_EDIT_COMMANDS`). */
export function mapLookOnly(s: {
  gridState: GridState | null; mapStandIn: MapStandIn | null; sceneView: SceneView; repairSession?: { readonly landing?: object } | null;
}): boolean {
  return standInShown(s) || walksMap(s.sceneView) || !!s.repairSession?.landing;
}

/** The walking views' lens: the zoom steps its buttons take, and the range between them a wheel or a pinch moves in. */
const LENS_STEPS = [0.5, 1, 2] as const;
export const LENS_RANGE = { least: LENS_STEPS[0], most: LENS_STEPS[LENS_STEPS.length - 1]! } as const;

/** The lens as it is written: to one decimal. */
export const lensText = (lens: number): string => lens.toFixed(1);

/** The lens step a zoom button goes to from `lens`: the next one in (`dir` 1) or out (-1), or `lens` at an end. */
export function lensStep(lens: number, dir: 1 | -1): number {
  const next = dir > 0 ? LENS_STEPS.find((s) => s > lens + 1e-3) : [...LENS_STEPS].reverse().find((s) => s < lens - 1e-3);
  return next ?? lens;
}
