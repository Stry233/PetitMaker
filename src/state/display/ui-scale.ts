/**
 * The UI scale's model: which profile is in force, its stops through each profile's default up to
 * the window's reach (`ui-zoom-reach.ts`), a step along them and the value the preference stores.
 * The range, the defaults and the keys are the preferences' (`platform/storage/prefs.ts`).
 */
import { UI_ZOOM_DEFAULTS, UI_ZOOM_MAX, UI_ZOOM_MIN, type ScaleProfile } from '../../platform/storage/setting-values';
import type { InputMode } from '../../platform/device/input-mode';
import type { LayoutShape } from '../../platform/device/layout-shape';

/** The scale profile for an input mode and arrangement. */
export function scaleProfileOf(mode: InputMode, shape: LayoutShape): ScaleProfile {
  return mode === 'pc' ? 'pc' : shape === 'portrait' ? 'touch' : 'touchWide';
}

/** One step of the UI scale, for the Settings slider and the scale shortcuts alike. */
export const UI_SCALE_STEP = 0.05;

/** The UI scale's stops for a scale whose default is `anchor`: the default plus or minus whole steps,
 *  from the lowest at or above `UI_ZOOM_MIN` to the highest at or below `reach`, never short of the
 *  default, so every default sits on its own track. */
export function scaleLattice(anchor: number, reach: number): { lo: number; hi: number; snap: (z: number) => number } {
  const at = (k: number) => +(anchor + k * UI_SCALE_STEP).toFixed(2);
  const lo = at(-Math.floor((anchor - UI_ZOOM_MIN) / UI_SCALE_STEP + 1e-6));
  const hi = Math.max(at(Math.max(0, Math.floor((reach - anchor) / UI_SCALE_STEP + 1e-6))), +(lo + UI_SCALE_STEP).toFixed(2));
  const snap = (z: number) => Math.min(hi, Math.max(lo, at(Math.round((z - anchor) / UI_SCALE_STEP))));
  return { lo, hi, snap };
}

/**
 * The stored UI scale `steps` stops from the stored one, as the Settings slider's arrows and the scale
 * shortcuts step: on the stops of the scale in force (each through its own default) up to `reach`,
 * the window's reach, past which a step changes nothing; null where the step would not move the scale
 * its way, so a preference saved past the reach steps down from the reach and never up toward it.
 */
export function uiZoomStep(s: { uiZoom: number; inputMode: InputMode; layoutShape: LayoutShape }, reach: number, steps: number): number | null {
  const { snap } = scaleLattice(UI_ZOOM_DEFAULTS[scaleProfileOf(s.inputMode, s.layoutShape)], reach);
  const next = snap(snap(s.uiZoom) + steps * UI_SCALE_STEP);
  return (steps > 0 ? next > s.uiZoom : next < s.uiZoom) ? next : null;
}

/** A UI scale clamped to its range and rounded to two decimals, as the preference stores it. */
export function clampUiZoom(z: number): number {
  return Math.max(UI_ZOOM_MIN, Math.min(UI_ZOOM_MAX, +z.toFixed(2)));
}
