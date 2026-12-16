/**
 * The water a movement line asks for: a lake beside a stop and a cascade beside a climb, each where
 * it fits on land at the line's own level.
 */
import { flatIndex } from '../../../../core/grid/rect';
import type { MacroCoord } from '../../../../core/model/types';
import type { Rect } from '../../../../core/grid/rect';
import type { MovementSegment, MovementStop, WaterWant } from './movement-line';

/** How far off the line a lake is set, and how big it is asked to be. The walk skirts the water: a
 *  body on the line would be a channel the street cannot cross without a deck. */
const LAKE_OFFSET = 4;
const LAKE_SIZE = { w: 15, h: 9 } as const;
/** How far off the line a cascade band is set, so the falls stand beside the climb rather than under
 *  the flight's own corridor. */
const CASCADE_OFFSET = 5;
const CASCADE_LONG = 14;
const CASCADE_DEEP = 3;

/** The planet's ground as the water wants read it: each cell's tier, whether it is land, and the map size. */
interface Ground { tiers: Int8Array; land: Uint8Array; W: number; H: number }

/**
 * Where the walk wants water: a lake beside every waterside stop, and a cascade beside every stretch
 * that climbs a tier.
 *
 * Both are asked for beside the line rather than on it. A body on the line is a channel the street
 * cannot cross without a deck, and the one place the walk does step over water is chosen later by
 * `streets.ts`, on the pavement it actually laid.
 */
export function wantWater(stops: readonly MovementStop[], segments: readonly MovementSegment[], ground: Ground): WaterWant[] {
  const out: WaterWant[] = [];
  for (const stop of stops) {
    const seg = nearestSegment(segments, stop.at);
    if (!seg) continue;
    if (stop.role === 'waterside') {
      const rect = besideLine(seg, stop.at, LAKE_OFFSET, LAKE_SIZE.w, LAKE_SIZE.h);
      if (fitsOnLand(rect, ground, stop.tier)) {
        out.push({ kind: 'lake', rect, tier: stop.tier, stop: stop.index });
      }
    }
    if (stop.role === 'climb' || (stop.index > 0 && stop.tier > (stops[stop.index - 1]?.tier ?? 0))) {
      const rect = besideLine(seg, stop.at, CASCADE_OFFSET, CASCADE_LONG, CASCADE_DEEP);
      out.push({ kind: 'cascade', rect, tier: stop.tier, stop: stop.index });
    }
  }
  return out;
}

/** The stretch of the line nearest a stop: the one the water is set beside. */
function nearestSegment(segments: readonly MovementSegment[], at: MacroCoord): MovementSegment | null {
  let best: MovementSegment | null = null, bestD = Infinity;
  for (const seg of segments) {
    const along = seg.axis === 'y' ? at.y : at.x;
    const clamped = Math.max(seg.from, Math.min(seg.to, along));
    const across = seg.axis === 'y' ? at.x : at.y;
    const d = Math.abs(across - seg.line) + Math.abs(along - clamped);
    if (d < bestD) { bestD = d; best = seg; }
  }
  return best;
}

/** A rect set `offset` cells to one side of the line at the stop, `long` along it and `deep` across.
 *  The side is the one the stop's own coordinate leans to, so two stops on one stretch do not stack
 *  their water on top of each other. */
function besideLine(
  seg: MovementSegment, at: MacroCoord, offset: number, long: number, deep: number,
): Rect {
  const along = seg.axis === 'y' ? at.y : at.x;
  const across = seg.axis === 'y' ? at.x : at.y;
  const side = across >= seg.line ? 1 : -1;
  const lo = Math.round(along - long / 2);
  const start = seg.line + side * offset - (side < 0 ? deep : 0);
  return seg.axis === 'y'
    ? { x: start, y: lo, w: deep, h: long }
    : { x: lo, y: start, w: long, h: deep };
}

/** Whether a wanted body stands wholly on planet ground at one tier. A want that does not is dropped
 *  here rather than handed to the sculptor to refuse. */
function fitsOnLand(rect: Rect, ground: Ground, tier: number): boolean {
  const { tiers, land, W, H } = ground;
  if (rect.w < 2 || rect.h < 2) return false;
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) {
      if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return false;
      const i = flatIndex(x, y, W);
      if (!land[i] || tiers[i] !== tier) return false;
    }
  }
  return true;
}
