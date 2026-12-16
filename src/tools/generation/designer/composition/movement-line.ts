/**
 * Plans a primary walk from the plaza market to a high-ground lookout before terrain is shaped.
 * Seeded intermediate roles guide street width, terrace crossings, nearby water, district themes,
 * and set-piece scale. The result is pure and deterministic for its seed, template, composition,
 * and richness.
 */
import { flatIndex } from '../../../../core/grid/rect';
import { makeRng, mix, hash01 } from '../../../../core/base/rng';
import { clamp01 } from '../../../../core/base/math';
import type { MacroCoord } from '../../../../core/model/types';
import type { Rect } from '../../../../core/grid/rect';
import { hubRect, type PlanetReading } from '../planet';
import type { CompositionPlan } from './composition';
import type { DesignInput, SeedInfo } from '../types';
import type { StopRole, ThemeFamily, ThemeId } from '../themes';
import { walkPlates } from './plate-route';
import { assignRoles } from './stop-roles';
import { wantWater } from './water-wants';

// --- what a movement line is ---------------------------------------------------------------------

/** One stop: a district the walk passes through, with the theme it is met as. */
export interface MovementStop {
  /** Position along the walk, 0 at the plaza. */
  index: number;
  at: MacroCoord;
  tier: number;
  plate: number;
  role: StopRole;
  themeId: ThemeId;
  family: ThemeFamily;
  /** A stop drawn at district scale rather than at place scale: the big blocks the walk's rhythm
   *  wants beside the small ones. */
  setPiece: boolean;
}

/** One straight stretch of the line, in the same vocabulary a street is written in: `axis` is the
 *  direction it runs along, `line` the fixed coordinate across it. */
export interface MovementSegment {
  axis: 'x' | 'y';
  line: number;
  from: number;
  to: number;
}

/** Water the line asks for, in relation to the walk. The sculptor honours what the ground allows. */
export interface WaterWant {
  /** `lake` is the body a waterside stop's walk skirts; `cascade` the fall beside a climb. */
  kind: 'lake' | 'cascade';
  rect: Rect;
  tier: number;
  /** The stop this water belongs to. */
  stop: number;
}

export interface MovementLine {
  seedInfo: SeedInfo;
  segments: MovementSegment[];
  stops: MovementStop[];
  /** Every cell the centreline passes through, in walk order: the trace a diagnostic sheet draws. */
  trace: MacroCoord[];
  waterWants: WaterWant[];
  /** Where the walk ends: the look-out the banner faces. */
  terminus: MacroCoord;
}

// --- tunables ------------------------------------------------------------------------------------

/** How wide the line's own street is. An approach to the plaza reads 4 to 6 cells against a 3-wide
 *  trunk, so the primary walk is the widest pavement on the map. */
export const LINE_W = 4;

// --- entry point ---------------------------------------------------------------------------------

/** The walk one map is built around: where it goes, what is met along it, and what water it asks
 *  for. A planet with no plate to walk to comes back with an empty line, and every stage that reads
 *  one carries on exactly as it did before there was one. */
export function planMovementLine(
  { seed, template, composition, richness, planet }: DesignInput & { composition: CompositionPlan; planet: PlanetReading },
): MovementLine {
  const r = clamp01(richness);
  const rng = makeRng(mix(seed, 0x6d0e5f11));
  const W = template.width, H = template.height;
  const seedInfo: SeedInfo = { seed, richness: r, templateId: template.id };
  const empty: MovementLine = {
    seedInfo, segments: [], stops: [], trace: [], waterWants: [], terminus: { x: 0, y: 0 },
  };
  if (composition.plates.length === 0) return empty;

  const { tiers, land, level } = planet;
  const hubArea = hubRect(template);

  // Where the walk can stand is decided before where it goes: a plate offering no cell a street
  // could be laid on is a plate no stop may be put on, and the destination is a stop like any other.
  // Reading it afterwards instead dropped the mass out of the walk silently — the chain ended at the
  // summit and the stop list ended one plate short of it.
  const anchorOf = plateAnchors(composition, level, W);
  const chain = walkPlates(composition, rng, r, { W, H }, anchorOf);
  const anchors = chain.filter((plate) => anchorOf.has(plate))
    .map((plate) => ({ plate, at: anchorOf.get(plate)! }));
  if (anchors.length === 0) return empty;

  // The walk leaves the plaza, not the plaza's middle: the first leg starts on the ring, which is
  // where a trunk can actually be laid.
  const start = hubGate(hubArea, anchors[0]!.at);
  const waypoints = [start, ...anchors.map((a) => a.at)];
  const segments = legs(waypoints, level, W, seed);
  if (segments.length === 0) return empty;

  const stops = assignRoles(anchors, tiers, composition, W, rng);
  const trace = traceOf(segments);
  return {
    seedInfo, segments, stops, trace,
    waterWants: wantWater(stops, segments, { tiers, land, W, H }),
    // The last stop, not the last cell of the trace: a stretch is traced from its low coordinate to
    // its high one whichever way the walk runs along it, so a final leg heading west or north ends
    // the trace at the far end of itself.
    terminus: anchors[anchors.length - 1]!.at,
  };
}

// --- the plate chain -----------------------------------------------------------------------------

/** Where the walk meets each plate: the cell nearest the plate's own middle that a street could stand
 *  on (its dual-grid window level and on the planet). A plate offering none is absent from the map,
 *  which is what keeps it out of both the destination and the stop list. */
function plateAnchors(composition: CompositionPlan, level: Uint8Array, W: number): Map<number, MacroCoord> {
  const out = new Map<number, MacroCoord>();
  for (const p of composition.plates) {
    const cx = p.rect.x + p.rect.w / 2, cy = p.rect.y + p.rect.h / 2;
    let best: MacroCoord | null = null, bestD = Infinity;
    for (const i of p.cells) {
      const x = i % W, y = (i / W) | 0;
      if (!level[i]) continue;
      const d = Math.abs(x - cx) + Math.abs(y - cy);
      if (d < bestD) { bestD = d; best = { x, y }; }
    }
    if (best) out.set(p.id, best);
  }
  return out;
}

/** The point on the plaza's ring the walk sets off from: the middle of whichever side faces the
 *  first stop. */
function hubGate(hubArea: Rect, toward: MacroCoord): MacroCoord {
  const cx = hubArea.x + hubArea.w / 2, cy = hubArea.y + hubArea.h / 2;
  const dx = toward.x - cx, dy = toward.y - cy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return { x: Math.round(dx >= 0 ? hubArea.x + hubArea.w : hubArea.x - 1), y: Math.round(cy) };
  }
  return { x: Math.round(cx), y: Math.round(dy >= 0 ? hubArea.y + hubArea.h : hubArea.y - 1) };
}

// --- the polyline --------------------------------------------------------------------------------

/**
 * The waypoints joined into axis-aligned stretches: each leg is an L, and the elbow is put on
 * whichever of the two ways round runs over more ground a street can be laid on.
 *
 * An L rather than a diagonal because a street here is a line at one coordinate — that is what makes
 * a block's frontage straight — and a walk that turns at its stops reads as a route through places
 * rather than as a ruled line across the planet.
 */
function legs(
  waypoints: readonly MacroCoord[], level: Uint8Array, W: number, seed: number,
): MovementSegment[] {
  const out: MovementSegment[] = [];
  for (let k = 0; k + 1 < waypoints.length; k++) {
    const a = waypoints[k]!, b = waypoints[k + 1]!;
    const viaX: MovementSegment[] = [
      { axis: 'x', line: a.y, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) },
      { axis: 'y', line: b.x, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) },
    ];
    const viaY: MovementSegment[] = [
      { axis: 'y', line: a.x, from: Math.min(a.y, b.y), to: Math.max(a.y, b.y) },
      { axis: 'x', line: b.y, from: Math.min(a.x, b.x), to: Math.max(a.x, b.x) },
    ];
    const scoreX = legScore(viaX, level, W);
    const scoreY = legScore(viaY, level, W);
    const pick = scoreX > scoreY || (scoreX === scoreY && hash01(seed ^ 0x1e6, k) < 0.5) ? viaX : viaY;
    for (const seg of pick) if (seg.to > seg.from) out.push(seg);
  }
  return merge(out);
}

/** How much of a leg stands on ground a street could be laid on. */
function legScore(segments: readonly MovementSegment[], level: Uint8Array, W: number): number {
  let n = 0;
  for (const seg of segments) {
    for (let t = seg.from; t <= seg.to; t++) {
      const x = seg.axis === 'y' ? seg.line : t;
      const y = seg.axis === 'y' ? t : seg.line;
      if (x >= 0 && y >= 0 && x < W && level[flatIndex(x, y, W)]) n++;
    }
  }
  return n;
}

/** Consecutive stretches on one line folded into one, so the trunk the streets lay is as long and as
 *  unbroken as the ground allows. */
function merge(segments: readonly MovementSegment[]): MovementSegment[] {
  const out: MovementSegment[] = [];
  for (const seg of segments) {
    const last = out[out.length - 1];
    if (last && last.axis === seg.axis && last.line === seg.line
      && seg.from <= last.to + 1 && seg.to >= last.from - 1) {
      last.from = Math.min(last.from, seg.from);
      last.to = Math.max(last.to, seg.to);
      continue;
    }
    out.push({ ...seg });
  }
  return out;
}

/** Every cell the centreline covers, in walk order. */
function traceOf(segments: readonly MovementSegment[]): MacroCoord[] {
  const out: MacroCoord[] = [];
  for (const seg of segments) {
    for (let t = seg.from; t <= seg.to; t++) {
      out.push(seg.axis === 'y' ? { x: seg.line, y: t } : { x: t, y: seg.line });
    }
  }
  return out;
}
