/**
 * The values the editor's settings take: each choice's members in the order Settings offers them,
 * the UI scale's range and defaults, and how the motion choice resolves. No key and no storage;
 * `prefs.ts` declares where each is kept.
 */
import type { PlanetStart } from '../../core/model/planet/template';
import { PLACEMENT_GRID, TERRAIN_GRID } from '../../core/game/profile';

export const HINT_LEVELS = ['full', 'concise', 'off'] as const;
export type HintLevel = typeof HINT_LEVELS[number];
/** The 3D scene's quality choice: 'auto' follows the GL probe (device-quality), the others pin it. */
export const QUALITIES_3D = ['auto', 'full', 'lite'] as const;
export type Quality3d = typeof QUALITIES_3D[number];
export const VIEW_MODES = ['2d', '3d'] as const;
export type ViewMode = typeof VIEW_MODES[number];
/** Animation preference: 'system' follows the OS prefers-reduced-motion, the others override it. */
export const MOTION_PREFS = ['system', 'reduced', 'full'] as const;
export type MotionPref = typeof MOTION_PREFS[number];
/** How a new map starts on a planet with terrain of its own, in Settings' order. */
export const NEW_MAP_STARTS = ['original', 'flat'] as const satisfies readonly PlanetStart[];
/** Whether motion is reduced under `pref` on a device whose own setting asks for it (`os`) or not:
 *  the one resolution every reduced-motion gate is published from. */
export function resolveReducedMotion(pref: MotionPref, os: boolean): boolean {
  return pref === 'reduced' || (pref === 'system' && os);
}
/** Which grid the map draws: the one the active tool works on (`auto`), the placement or terrain
 *  grid always, or none, in the order the Settings grid tile cycles through them. The half grid
 *  only places notes and is never drawn. */
export const GRID_MODES = ['auto', PLACEMENT_GRID, TERRAIN_GRID, 'off'] as const;
export type GridMode = typeof GRID_MODES[number];
/** Which end of the window the assistant's panel docks at. */
export const DOCK_SIDES = ['left', 'right'] as const;
export type DockSide = typeof DOCK_SIDES[number];

/** The UI scale preference's range. */
export const UI_ZOOM_MIN = 0.6;
export const UI_ZOOM_MAX = 1.8;
export const UI_ZOOM_DEFAULT = 1;
/** Touch mode's default UI scale on an upright screen: a fingertip reads and reaches a larger interface. */
export const TOUCH_UI_ZOOM_DEFAULT = 1.1;
/** Touch mode's default UI scale on a wide screen, whose short height crowds the upright size. */
export const TOUCH_WIDE_UI_ZOOM_DEFAULT = 1.05;

/** Which UI scale is in force: PC mode's, or touch mode's on an upright or on a wide screen
 *  (`state/display/ui-scale.ts:scaleProfileOf`). */
export type ScaleProfile = 'pc' | 'touch' | 'touchWide';

/** Each profile keeps its own UI scale; the one in force is the current mode's and arrangement's. */
export const UI_ZOOM_PREFS = { pc: 'uiZoom', touch: 'touchUiZoom', touchWide: 'touchWideUiZoom' } as const satisfies Record<ScaleProfile, string>;
export const UI_ZOOM_DEFAULTS: Readonly<Record<ScaleProfile, number>> = {
  pc: UI_ZOOM_DEFAULT, touch: TOUCH_UI_ZOOM_DEFAULT, touchWide: TOUCH_WIDE_UI_ZOOM_DEFAULT,
};
