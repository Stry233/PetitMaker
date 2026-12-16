/**
 * A lot turned into the region plan a place is built from: an anchor's, a theme's or a quiet one's,
 * with the backing behind it and the theme a stop or a block takes.
 */
import { OPPOSITE_DIR } from '../../../../core/grid/directions';
import { fnv1a32 } from '../../../../core/base/hash';
import type { Rng } from '../../../../core/base/rng';
import type { Rect } from '../../../../core/grid/rect';
import type { MovementStop } from '../composition/movement-line';
import { FALLBACK_THEME, QUIET_THEME, themeRef } from '../themes';
import type { AnchorRegionSpec, Direction, RegionPlan, ThemeRegionSpec } from '../types';
import { SET_PIECE_SIDE } from './place-cut';

/** Depth of the strip at a place's far end that the sculptor may back with height. */
const BACKING_DEPTH = 3;

export function anchorRegion(spec: AnchorRegionSpec, lot: Rect, entry: Direction): RegionPlan {
  return {
    ...spec,
    lot: [lot],
    entrySide: entry,
    orientation: entry,
    ...(backingOf(lot, entry) ? { backing: backingOf(lot, entry)! } : {}),
  };
}

export function themeRegion(id: string, spec: ThemeRegionSpec, lot: Rect, entry: Direction): RegionPlan {
  return {
    id,
    kind: 'theme',
    ...themeRef(spec.themeId),
    anchors: [],
    size: { w: lot.w, h: lot.h },
    tags: spec.tags,
    lot: [lot],
    entrySide: entry,
    orientation: entry,
    ...(backingOf(lot, entry) ? { backing: backingOf(lot, entry)! } : {}),
  };
}

/** The quiet treatment: a place with no theme behind it, planted sparsely and edged, which is what a
 *  block gets where nothing else claimed it. */
export function quietRegion(id: string, lot: Rect, entry: Direction): RegionPlan {
  return {
    id,
    kind: 'theme',
    ...themeRef(QUIET_THEME),
    anchors: [],
    size: { w: lot.w, h: lot.h },
    tags: [],
    lot: [lot],
    entrySide: entry,
    orientation: entry,
    quiet: true,
  };
}

/** The theme a stop on the walk is met as, as a spec the rest of this stage reads like any other.
 *  The movement line drew it against the stop's place in the sequence; nothing here second-guesses
 *  that, since the sequence is the story. */
export function stopSpec(stop: MovementStop): ThemeRegionSpec {
  return {
    id: `stop-${stop.index}`,
    kind: 'theme',
    ...themeRef(stop.themeId),
    anchors: [],
    size: { w: SET_PIECE_SIDE.max, h: SET_PIECE_SIDE.max },
    tags: [],
  };
}

/** The next theme in the cycle, skipping the landmark: it holds the biggest block already, and a
 *  second block drawing it would write the phrase twice. */
export function nextTheme(
  themes: readonly ThemeRegionSpec[], at: number, landmark: ThemeRegionSpec | undefined,
): ThemeRegionSpec | null {
  const pool = landmark ? themes.filter((t) => t !== landmark) : themes;
  return pool.length ? pool[at % pool.length]! : null;
}

/** A theme for one place of an anchor district: the specs are cycled by the anchor's own id, so two
 *  residential blocks are not dressed identically. */
export function themeFor(themes: readonly ThemeRegionSpec[], rng: Rng, anchorId: string, k: number): ThemeRegionSpec {
  if (themes.length === 0) {
    return { id: anchorId, kind: 'theme', ...themeRef(FALLBACK_THEME), anchors: [], size: { w: 8, h: 8 }, tags: [] };
  }
  return themes[(fnv1a32(anchorId) + k + rng.int(2)) % themes.length]!;
}

function backingOf(lot: Rect, entry: Direction): Rect | null {
  const back = OPPOSITE_DIR[entry];
  const depth = Math.min(BACKING_DEPTH, Math.floor((back === 'north' || back === 'south' ? lot.h : lot.w) / 2));
  if (depth < 1) return null;
  switch (back) {
    case 'north': return { x: lot.x, y: lot.y, w: lot.w, h: depth };
    case 'south': return { x: lot.x, y: lot.y + lot.h - depth, w: lot.w, h: depth };
    case 'west': return { x: lot.x, y: lot.y, w: depth, h: lot.h };
    default: return { x: lot.x + lot.w - depth, y: lot.y, w: depth, h: lot.h };
  }
}
