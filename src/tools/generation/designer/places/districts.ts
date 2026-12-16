/**
 * Stage C of the designer pipeline: districts take a treatment, and each subdivides into the
 * composed places the kits fill. Every block gets an anchor region with its buildings, one theme, or
 * the quiet treatment, then is cut into places (`PLACE_SIDE`). The district carries the theme, so a
 * block reads as a block from across the map.
 *
 * A block no street reaches or no theme wanted gets the quiet treatment (sparse planting with an
 * edged border) rather than nothing: quiet ground at map scale is a place too, not a gap.
 *
 * The output is a `DesignPlan`, so everything downstream reads one model. A lot is cut out of a
 * district the streets already outlined. Pure and deterministic per (seed, template, composition,
 * streets, richness), with no browser API, so it runs in the worker pool.
 */
import { flatIndex } from '../../../../core/grid/rect';
import { clamp01, lerpClamped } from '../../../../core/base/math';
import { makeRng, type Rng, mix } from '../../../../core/base/rng';
import type { MapTemplate } from '../../../../core/model/types';
import type { Rect } from '../../../../core/grid/rect';
import { compositionPeak, type CompositionPlan } from '../composition/composition';
import { hubRect, type PlanetReading } from '../planet';
import type { MovementLine, MovementStop } from '../composition/movement-line';
import { planRegionList } from './region-list';
import { isSetPieceTheme, WATER_THEMES } from '../themes';
import { pavedMask, type District, type StreetPlan } from '../streets/model';
import type { AnchorRegionSpec, DesignInput, DesignPlan, Direction, RegionPlan, RegionSpec, ThemeRegionSpec } from '../types';
import { frontedLot, hubLot, lookOut } from './lots';
import { cutPlaces, rectCells, shrinkToFit } from './place-cut';
import { anchorRegion, nextTheme, quietRegion, stopSpec, themeFor, themeRegion } from './region-plans';

// --- tunables ------------------------------------------------------------------------------------

/** How far from a stop's own cell its block is looked for. */
const STOP_REACH = 6;
/** What a block on the walk is worth to an anchor looking for somewhere to stand, in cells of
 *  spread. Enough to pull a home onto the line where the two are close, never enough to gather the
 *  homes back into one place: the farthest-point term still decides between two stops. */
const STOP_ANCHOR_BONUS = 12;
/** The fewest cells a district must hold before it is worth a treatment of its own. */
const DISTRICT_MIN_CELLS = 40;

/**
 * Districts given the water treatment, as a share of the treated ones, at richness 0 and 1.
 *
 * A terraced planet spends about a quarter of its land on water and a flat one about a sixth, and
 * neither spreads it evenly: the water is gathered into whole places, such as water gardens, shaped
 * pools and flooded fields. A share of districts rather than a share of cells is what gathers it.
 */
const WATER_DISTRICT_SHARE = { low: 0.1, high: 0.34 } as const;

// --- what a district plan is ---------------------------------------------------------------------

/** What one block of the partition was made into. */
export interface DistrictAssignment {
  districtId: number;
  /** `anchor` holds a building region, `theme` one theme, `quiet` the edged ground a block takes
   *  where nothing claimed it — including every block no street reaches. */
  treatment: 'anchor' | 'theme' | 'quiet';
  /** The places cut out of it, as ids into `DesignPlan.regions`. */
  regionIds: string[];
  tier: number;
  served: boolean;
  /** Does this block carry the water treatment: a floor of shallow water with its planting standing
   *  on the ground the water leaves, rather than a bed cut into a corner of it. */
  water: boolean;
}

export interface DistrictPlan {
  /** The plan every later stage reads: the places as regions, the plaza, and the high ground. */
  design: DesignPlan;
  assignments: DistrictAssignment[];
}

// --- entry point -----------------------------------------------------------------------------

/** Hands every district a treatment and cuts it into places, meeting the walk's stops first. The
 *  anchor regions cover the live catalog's placeable Buildings and Facilities. */
export function planDistricts(
  { seed, template, composition, streets, richness, line, planet }:
    DesignInput & { composition: CompositionPlan; streets: StreetPlan; line: MovementLine; planet: PlanetReading },
): DistrictPlan {
  const r = clamp01(richness);
  const stage = openStage(seed, template, planet, streets);

  const specs = planRegionList(seed, r);
  // Biggest lot first. The shop's complex and the museum's forecourt are the roomiest anchors on the
  // map and the fewest blocks can hold them; asked for after nine homes have taken the large blocks,
  // the shop goes unplaced, which breaks the hard rule that every building is placed.
  const anchorSpecs = specs.filter((s): s is AnchorRegionSpec => s.kind !== 'theme')
    .sort((a, b) => b.size.w * b.size.h - a.size.w * a.size.h || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const themeSpecs = specs.filter((s): s is ThemeRegionSpec => s.kind === 'theme');

  const blocks = treatableBlocks(stage, streets.districts, line);
  const { picks, spent, unplaced } = pickAnchorLots(stage, blocks, anchorSpecs, composition, template);
  cutAnchorBlocks(stage, picks, themeSpecs);
  treatRemainingBlocks(stage, blocks, spent, themeSpecs, r);

  return {
    design: {
      seedInfo: { seed, richness: r, templateId: template.id },
      hubArea: stage.hub,
      // The landmark asks a plan for its high ground; the composition decided where the mass sits.
      backingBand: compositionPeak(composition).rect,
      regions: stage.regions,
      unplaced,
    },
    assignments: stage.assignments,
  };
}

/** What every step of the stage reads and writes: the map readings it judges lots on, the cells the
 *  lots have claimed, and the regions and assignments it has made so far. */
export interface DistrictStage {
  rng: Rng;
  W: number;
  H: number;
  hub: Rect;
  centre: { x: number; y: number };
  /** The street plan's pavement, 1 per paved cell. */
  paved: Uint8Array;
  tiers: Int8Array;
  pavable: Uint8Array;
  /** Cells a lot or a place already claimed. */
  taken: Set<number>;
  regions: RegionPlan[];
  assignments: DistrictAssignment[];
}

function openStage(
  seed: number, template: MapTemplate, planet: PlanetReading, streets: StreetPlan,
): DistrictStage {
  const rng = makeRng(mix(seed, 0x1d15721c));
  const W = template.width, H = template.height;
  const hub = hubRect(template);
  const centre = { x: hub.x + hub.w / 2, y: hub.y + hub.h / 2 };
  const paved = pavedMask(streets, W, H);
  const { tiers, level: pavable } = planet;
  return { rng, W, H, hub, centre, paved, tiers, pavable, taken: new Set(), regions: [], assignments: [] };
}

/** The districts large enough for a treatment, each with the walk's stop it holds. The walk's stops
 *  claim their blocks first, so a visitor meets the districts in the order the movement line planned
 *  them. Let another treatment take a stop's block and the map reads as an unordered field of places
 *  rather than as a sequence. */
function treatableBlocks(stage: DistrictStage, districts: readonly District[], line: MovementLine): Block[] {
  const onLine = stopBlocks(districts, line, stage.W, stage.H);
  return districts
    .filter((d) => d.cells.length >= DISTRICT_MIN_CELLS)
    .map((d) => ({
      d, cells: new Set(d.cells), dist: distanceTo(stage.centre, d.rect),
      ...(onLine.get(d.id) ? { stop: onLine.get(d.id)! } : {}),
    }));
}

interface AnchorPick { spec: AnchorRegionSpec; block: Block | null; lot: Rect; entry: Direction }

/**
 * The anchors first, spread over the planet. A planet's buildings stand 13 to 70 cells from the
 * plaza, near and far, so the choice is farthest-point over the blocks that can hold the
 * lot rather than the nearest ones that fit.
 *
 * Every lot is chosen before any block is cut up, so only the lot itself is claimed here and the
 * places around it are cut once every anchor has landed. Cutting a block into places as each
 * anchor takes it marks the whole block as spoken for, which stops two anchors ever sharing one
 * and starves the last homes on the list, breaking the hard rule that every building is placed.
 */
function pickAnchorLots(
  stage: DistrictStage, blocks: readonly Block[], anchorSpecs: readonly AnchorRegionSpec[],
  composition: CompositionPlan, template: MapTemplate,
): { picks: AnchorPick[]; spent: Set<number>; unplaced: string[] } {
  const { W, taken } = stage;
  const open = blocks.filter((b) => b.d.served).sort((a, b) => a.dist - b.dist || a.d.id - b.d.id);
  const anchorBlocks = new Map<string, Block>();
  const picks: AnchorPick[] = [];
  const unplaced: string[] = [];
  for (const spec of anchorSpecs) {
    // Loosening in the order that costs the least: a block of its own among the ones a street
    // reaches, then a block already spoken for, then any block at all, and finally the plaza's own
    // plate — ground the composition guarantees is level, buildable and beside the hub, so the last
    // fallback cannot itself be refused.
    const pick = pickAnchorBlock(stage, open, anchorBlocks, spec)
      ?? pickAnchorBlock(stage, open, new Map(), spec)
      ?? pickAnchorBlock(stage, blocks, new Map(), spec);
    const found = pick ?? hubLot(stage, spec, composition, template);
    if (!found) { unplaced.push(spec.id); continue; }
    if (found.block) anchorBlocks.set(spec.id, found.block);
    picks.push({ spec, block: found.block, lot: found.lot, entry: found.entry });
    for (const i of rectCells(found.lot, W)) taken.add(i);
  }
  return { picks, spent: new Set([...anchorBlocks.values()].map((b) => b.d.id)), unplaced };
}

/** Now the ground around the anchors. A block holding two anchors is cut once, so its places are the
 *  ones left between both lots rather than two overlapping readings of the same block. */
function cutAnchorBlocks(
  stage: DistrictStage, picks: readonly AnchorPick[], themeSpecs: readonly ThemeRegionSpec[],
): void {
  const { rng, paved, centre, W, H, taken, regions, assignments } = stage;
  const cutFor = new Set<number>();
  for (const { spec, block, lot, entry } of picks) {
    const region = anchorRegion(spec, lot, entry);
    regions.push(region);
    const rest = block && !cutFor.has(block.d.id)
      ? cutPlaces(block.cells, block.d, { taken, rng, W })
      : [];
    if (block) cutFor.add(block.d.id);
    const ids = [region.id, ...rest.map((p, k) => {
      const themed = themeRegion(
        `${region.id}-p${k}`, themeFor(themeSpecs, rng, spec.id, k), p,
        lookOut(p, paved, centre, W, H),
      );
      regions.push(themed);
      return themed.id;
    })];
    if (!block) continue;
    const at = assignments.find((a) => a.districtId === block.d.id);
    if (at) at.regionIds.push(...ids);
    else {
      assignments.push({
        districtId: block.d.id, treatment: 'anchor', regionIds: ids,
        tier: block.d.tier, served: true, water: false,
      });
    }
  }
}

/** Then a theme per remaining served block, and the quiet treatment for what is left. Both are cut
 *  into places the same way: a block is one theme so its places compose in one style. */
function treatRemainingBlocks(
  stage: DistrictStage, blocks: readonly Block[], spent: ReadonlySet<number>,
  themeSpecs: readonly ThemeRegionSpec[], r: number,
): void {
  const { rng, paved, centre, W, H, taken, regions, assignments } = stage;
  const waterQuota = Math.round(lerpClamped(WATER_DISTRICT_SHARE.low, WATER_DISTRICT_SHARE.high, r)
    * Math.max(0, blocks.length - spent.size));
  let watered = 0;
  let themeAt = 0;
  // The landmark goes to the biggest block left. Its phrase wants a panel of about 21x15, and a
  // block drawn at random is as likely as not to be a strip half that wide — the set piece then
  // never appears, which is a theme the map cannot draw rather than a taste choice.
  const landmark = themeSpecs.find((t) => isSetPieceTheme(t.themeId));
  const landmarkBlock = landmark
    ? blocks.filter((b) => !spent.has(b.d.id) && b.d.served)
      .reduce<Block | null>((big, b) => (!big || b.d.cells.length > big.d.cells.length ? b : big), null)
    : null;
  for (const block of blocks) {
    if (spent.has(block.d.id)) continue;
    const themed = block.d.served && themeSpecs.length > 0;
    const spec = block.stop
      ? stopSpec(block.stop)
      : block === landmarkBlock && landmark
        ? landmark
        : themed ? nextTheme(themeSpecs, themeAt++, landmark) : null;
    // A waterside stop is wet whatever the quota says. The walk asked for water there and the
    // sculptor cut the lake it skirts; a dry block around it would read as a lake nobody built for.
    const water = block.stop?.role === 'waterside'
      || (spec !== null && watered < waterQuota
        && (WATER_THEMES.has(spec.themeId) || rng.float() < 0.35));
    if (water) watered++;
    // A landmark is a set piece at district scale. Its phrase wants a panel of about 21x15 and a
    // composed place is 7x7 to 10x10, so the block that draws it is kept whole rather than cut into
    // places that could each hold two letters.
    const places = isSetPieceTheme(spec?.themeId)
      ? ([shrinkToFit({ ...block.d.rect }, block.cells, taken, W)].filter((r): r is Rect => !!r))
      : cutPlaces(block.cells, block.d, { taken, rng, W, setPiece: block.stop?.setPiece === true });
    const ids: string[] = [];
    for (const [k, place] of places.entries()) {
      const id = `d${block.d.id}-p${k}`;
      const entry = lookOut(place, paved, centre, W, H);
      const region = spec ? themeRegion(id, spec, place, entry) : quietRegion(id, place, entry);
      if (water) region.water = true;
      regions.push(region);
      ids.push(id);
    }
    assignments.push({
      districtId: block.d.id, treatment: themed ? 'theme' : 'quiet', regionIds: ids,
      tier: block.d.tier, served: block.d.served, water,
    });
  }
}

// --- the anchor's lot ------------------------------------------------------------------------

export interface Block { d: District; cells: Set<number>; dist: number; stop?: MovementStop }

/** Which block each of the walk's stops stands in. A stop that fell on pavement or on a block too
 *  small to compose in claims nothing, and the walk simply passes through it. */
function stopBlocks(
  districts: readonly District[], line: MovementLine, W: number, H: number,
): Map<number, MovementStop> {
  const out = new Map<number, MovementStop>();
  const owner = new Map<number, number>();
  for (const d of districts) for (const i of d.cells) owner.set(i, d.id);
  for (const stop of line.stops) {
    // The stop's own cell, then a short spiral out of it: an anchor sits at a plate's middle, which
    // a street can run straight through.
    for (let r = 0; r <= STOP_REACH; r++) {
      let found = -1;
      for (let dy = -r; dy <= r && found < 0; dy++) {
        for (let dx = -r; dx <= r && found < 0; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const x = stop.at.x + dx, y = stop.at.y + dy;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const id = owner.get(flatIndex(x, y, W));
          if (id !== undefined && !out.has(id)) found = id;
        }
      }
      if (found >= 0) { out.set(found, stop); break; }
    }
  }
  return out;
}

/**
 * The block one anchor region takes, and the lot inside it.
 *
 * A lot must stand with its entry edge against pavement, because that is what makes every door open
 * onto a street: `anchors.ts` stands the buildings flush along that edge and reads their doorstep
 * one cell beyond it. So the search is over the four ways a lot can face, and a lot that cannot find
 * a paved edge anywhere is not placed on that block at all.
 */
function pickAnchorBlock(
  stage: DistrictStage, blocks: readonly Block[], used: ReadonlyMap<string, Block>, spec: RegionSpec,
): { block: Block; lot: Rect; entry: Direction } | null {
  const spent = new Set([...used.values()].map((b) => b.d.id));
  let best: { block: Block; lot: Rect; entry: Direction; score: number } | null = null;
  for (const block of blocks) {
    if (spent.has(block.d.id)) continue;
    const lot = frontedLot(stage, block, spec);
    if (!lot) continue;
    // Farthest from the blocks already spoken for, so the buildings spread coast to coast rather
    // than crowding the plaza's own ring. A block the walk stops at is worth a bonus: a home met on
    // the movement line is a home the map introduces: a house per place, each with its own garden,
    // rather than a housing estate.
    let spread = Infinity;
    for (const other of used.values()) {
      spread = Math.min(spread, distanceTo(
        { x: other.d.rect.x + other.d.rect.w / 2, y: other.d.rect.y + other.d.rect.h / 2 }, block.d.rect,
      ));
    }
    const onWalk = block.stop ? STOP_ANCHOR_BONUS : 0;
    const score = (Number.isFinite(spread) ? spread : -block.dist) + onWalk;
    if (!best || score > best.score) best = { block, lot: lot.rect, entry: lot.entry, score };
  }
  return best ? { block: best.block, lot: best.lot, entry: best.entry } : null;
}

// --- arithmetic --------------------------------------------------------------------------------

/** Distance from a point to a rect's centre. */
const distanceTo = (from: { x: number; y: number }, rect: Rect): number =>
  Math.hypot(rect.x + rect.w / 2 - from.x, rect.y + rect.h / 2 - from.y);
