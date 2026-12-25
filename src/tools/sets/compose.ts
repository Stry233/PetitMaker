/*
 * A furniture set composed from its recipe: geometry and relations only. Which of its pieces the map
 * takes is the placement's to answer, so the composer offers candidates, the whole set first and then
 * the set with its outer rings dropped in `RINGS` order, and the caller lays the first that stands.
 *
 * Work is in half cells about the set's axis (x = 0), the set upright and opening to +y. A piece on an
 * axis must be a whole number of cells across it, since a side of one and a half cells cannot be
 * centred on a half-cell line; such pieces take only the mirrored pairs.
 */
import { makeRng, shuffled, type Rng } from '../../core/base/rng';
import { DOOR_ROTATION, type Direction } from '../../core/grid/directions';
import { getRotatedSize } from '../../core/grid/footprint';
import { orientedFacing, turnedFacing } from '../../core/domain/terrain/facing';
import { rectsOverlap, type Rect } from '../../core/grid/rect';
import { isRug, isTable, standsOn, tableTopPart } from '../../core/model/catalog/traits';
import type { FurnishingPart } from '../../core/model/catalog/furnishing';
import type { Rotation } from '../../core/model/types';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import { getCatalogItem } from '../../state/catalog/catalog';
import { FURNISHING_FRONTS, type FurnishingTheme } from '../../config/catalog/furnishing';
import { chooseSeries, holdingSeries, pieceTiers, type SeriesChoice } from './pick';
import { RINGS, SET_RECIPES, type SetKind, type SetRing, type SetStep } from './recipes';

/** What a set is asked for: its kind, the room it may take as it opens (whole cells; any where none
 *  is given), the side it opens to, the themes its pieces come from, the series it draws first where
 *  one is named, else the series it must not draw, and the rings it lays (every ring where none are
 *  given; the core always). */
export interface SetRequest {
  readonly kind: SetKind;
  readonly room?: { readonly w: number; readonly h: number };
  readonly opens: Direction;
  readonly themes: readonly FurnishingTheme[];
  readonly series?: string;
  readonly avoidSeries?: readonly string[];
  readonly rings?: readonly SetRing[];
  readonly seed: number;
}

/** One piece of a set: its item, its top-left anchor from the set's top-left in cells (halves where
 *  the item stands on half cells) and its rotation. */
export interface SetPiece {
  readonly catalogId: string;
  readonly x: number;
  readonly y: number;
  readonly rotation: Rotation;
}

/** A set as laid in its own frame of `w` by `h` whole cells, its pieces in laying order: a rug before
 *  what stands on it, a table before what stands on its top. */
export interface SetPlan {
  readonly series: string | null;
  readonly w: number;
  readonly h: number;
  readonly pieces: readonly SetPiece[];
}

/** A piece while the set is composed, in half cells about the axis. */
interface Laid extends Rect {
  readonly item: CatalogEntry;
  readonly rotation: Rotation;
  readonly ring: SetRing;
}

interface Box { minX: number; minY: number; maxX: number; maxY: number }

/** An area of a set in half cells about the axis: a piece's footprint, or the way in kept open. */
type Area = Readonly<Rect>;

/** What the steps have laid: the pieces, and the way in a set keeps open where it has one. */
interface Drawn { readonly laid: readonly Laid[]; readonly wayIn: Area | null }

/** What a step lays beside: the box of the ground laid so far, the pieces, and the area every side
 *  is centred on, the focal piece or the way in. */
interface Beside { readonly box: Box; readonly laid: readonly Laid[]; readonly centre: Area }

/** The candidates for `request`, largest first, each fitting its room; empty when no core fits or the
 *  catalog lacks a piece the core needs. */
export function composeSet(request: SetRequest): SetPlan[] {
  const recipe = SET_RECIPES[request.kind];
  const rng = makeRng(request.seed);
  const steps = [...recipe.steps].filter((s) => s.ring === 'core' || !request.rings || request.rings.includes(s.ring))
    .sort((a, b) => RINGS.indexOf(a.ring) - RINGS.indexOf(b.ring));
  // The series is drawn even where one is named, so naming the series drawn unnamed gives the same set.
  const wants = steps.filter((s) => s.ring !== 'core' && s.parts.length > 0).map((s) => s.parts);
  const drawn = chooseSeries(coreParts(request.kind), request.themes, request.avoidSeries ?? [], rng, wants);
  const series = request.series ?? drawn;
  const choice: SeriesChoice = { series, themes: request.themes };
  const four = recipe.symmetry === 'four';
  const laid: Laid[] = [];
  let wayIn: Area | null = null;
  for (const step of steps) {
    if (step.place === 'way-in') {
      const { w, h } = step.size ?? { w: 1, h: 1 };
      wayIn = { x: -w, y: 0, w: 2 * w, h: 2 * h };
      continue;
    }
    const added = layStep(step, { laid, wayIn }, choice, rng, four);
    if (added === null && step.ring === 'core') return [];
    if (added) laid.push(...added);
  }
  const plans: SetPlan[] = [];
  let last = -1;
  for (let keep = RINGS.length; keep > 0; keep--) {
    const kept = laid.filter((p) => RINGS.indexOf(p.ring) < keep);
    if (kept.length === last) continue;
    last = kept.length;
    const plan = framed(request.opens, series, { laid: kept, wayIn });
    if (!request.room || (plan.w <= request.room.w && plan.h <= request.room.h)) plans.push(plan);
  }
  return plans;
}

/** The series of `themes` that hold a piece of every part the core of a `kind` set needs, in
 *  registry order: those a set of that kind may be drawn from whole. */
export function seriesFor(kind: SetKind, themes: readonly FurnishingTheme[]): string[] {
  return holdingSeries(coreParts(kind), themes).map((s) => s.id);
}

/** The parts each core step of a `kind` set draws from. */
const coreParts = (kind: SetKind): (readonly FurnishingPart[])[] =>
  SET_RECIPES[kind].steps.filter((s) => s.ring === 'core' && s.parts.length > 0).map((s) => s.parts);

/** `plan` mirrored inside its own frame, across the line down its middle (`v`) or across it (`h`):
 *  the set a mirrored composition lays on the far side of its mirror line. */
export function mirrorPlan(plan: SetPlan, axis: 'v' | 'h'): SetPlan {
  const flip = axis === 'v' ? { quarters: 0, mirror: true } : { quarters: 2, mirror: true };
  return {
    ...plan,
    pieces: plan.pieces.map((p) => {
      const item = getCatalogItem(p.catalogId)!;
      const { w, h } = getRotatedSize(item, p.rotation);
      const rotation = imageFacing({ item, rotation: p.rotation }, flip);
      return axis === 'v' ? { ...p, x: plan.w - p.x - w, rotation } : { ...p, y: plan.h - p.y - h, rotation };
    }),
  };
}

// --- steps ------------------------------------------------------------------------------------------

/** The pieces `step` adds beside `laid`, with their mirror images; null when it can add none. */
function layStep(step: SetStep, { laid, wayIn }: Drawn, choice: SeriesChoice, rng: Rng, four: boolean): Laid[] | null {
  if (step.place === 'on-tables') return riders(step, laid, choice, rng);
  const box = boxOf(laid, wayIn);
  const centre = laid[0] ?? wayIn;
  const beside = box && centre ? { box, laid, centre } : null;
  for (const tier of pieceTiers(step.parts, choice)) {
    for (const item of shuffled(rng, tier)) {
      const seeds = seedsFor(step, item, beside, four);
      if (!seeds) continue;
      const pieces = seeds.flatMap((s) => images(s, four));
      const free = (p: Laid): boolean => isRug(p.item) || (!laid.some((q) => !isRug(q.item) && rectsOverlap(p, q)) && !(wayIn && rectsOverlap(p, wayIn)));
      if (pieces.every(free) && !overlapsAmong(pieces)) return pieces;
    }
  }
  return null;
}

/** The pieces `step` lays before mirroring: the one on the left or on the axis, and for a set
 *  symmetric both ways also the one on the other axis; null when `item` cannot take the step. */
function seedsFor(step: SetStep, item: CatalogEntry, beside: Beside | null, four: boolean): Laid[] | null {
  const gap = step.gap ?? 0;
  const at = (rotation: Rotation, x: (w: number, h: number) => number, y: (w: number, h: number) => number): Laid | null => {
    if (rotation !== 0 && !item.rotatable) return null;
    const { w, h } = halfSize(item, rotation);
    return { item, x: x(w, h), y: y(w, h), w, h, rotation, ring: step.ring };
  };
  const faced = (toward: Rotation): Rotation => (step.facing === 'in' && FURNISHING_FRONTS[item.furnishing!.part] ? toward : 0);
  if (step.place === 'focal') {
    const piece = at(0, (w) => -w / 2, (_, h) => (four ? -h / 2 : 0));
    return piece && whole(piece.w) && (!four || whole(piece.h)) ? [piece] : null;
  }
  if (!beside) return null;
  const { box, laid, centre: focal } = beside;
  const centredOnFocal = (h: number): number => focal.y + Math.floor((focal.h - h) / 2);
  switch (step.place) {
    case 'sides': {
      const piece = at(step.facing === 'in' ? faced(270) : 0, (w) => box.minX - gap - w, (_, h) => centredOnFocal(h));
      return piece && (!four || whole(piece.h)) ? [piece] : null;
    }
    case 'behind': {
      const piece = at(0, (w) => -w / 2, (_, h) => box.minY - gap - h);
      return piece && whole(piece.w) ? [piece] : null;
    }
    case 'ahead': {
      const piece = at(faced(180), (w) => -w / 2, () => box.maxY + gap);
      return piece && whole(piece.w) ? [piece] : null;
    }
    case 'far-corners': {
      const piece = at(0, (w) => box.minX - gap - w, () => box.minY);
      return piece ? [piece] : null;
    }
    case 'open-corners': {
      const piece = at(0, (w) => box.minX - gap - w, (_, h) => box.maxY - h);
      return piece ? [piece] : null;
    }
    case 'under': {
      const piece = at(0, (w) => -w / 2, (_, h) => centredOnFocal(h));
      return piece && whole(piece.w) && whole(piece.h - focal.h) ? [piece] : null;
    }
    case 'around': {
      const north = at(faced(0), (w) => -w / 2, (_, h) => box.minY - gap - h);
      const west = at(faced(270), (w) => box.minX - gap - w, (_, h) => -h / 2);
      return north && west && whole(north.w) && whole(west.h) ? [north, west] : null;
    }
    case 'corners': {
      const inside = at(0, () => box.minX, () => box.minY);
      if (inside && !laid.some((q) => !isRug(q.item) && rectsOverlap(inside, q))) return [inside];
      const outside = at(0, (w) => box.minX - w, (_, h) => box.minY - h);
      return outside ? [outside] : null;
    }
    default:
      return null;
  }
}

/** One piece centred on every table laid whose top is its whole footprint, the same item on tables of
 *  one item; null when no table takes one. */
function riders(step: SetStep, laid: readonly Laid[], choice: SeriesChoice, rng: Rng): Laid[] | null {
  const out: Laid[] = [];
  const byTable = new Map<string, CatalogEntry | null>();
  for (const table of laid) {
    if (!isTable(table.item) || tableTopPart(table.item)) continue;
    if (!byTable.has(table.item.id)) {
      const fits = (item: CatalogEntry): boolean => {
        const { w, h } = halfSize(item, table.rotation);
        return w <= table.w && h <= table.h && whole(table.w - w) && whole(table.h - h)
          && standsOn(item, 'table');
      };
      const tier = pieceTiers(step.parts, choice).map((t) => t.filter(fits)).find((t) => t.length > 0);
      byTable.set(table.item.id, tier ? rng.pick(tier) : null);
    }
    const item = byTable.get(table.item.id);
    if (!item) continue;
    const { w, h } = halfSize(item, table.rotation);
    out.push({ item, x: table.x + (table.w - w) / 2, y: table.y + (table.h - h) / 2, w, h, rotation: table.rotation, ring: step.ring });
  }
  return out.length > 0 ? out : null;
}

// --- symmetry ---------------------------------------------------------------------------------------

/** `piece` with its mirror images across the axis, and across the cross axis too for a set symmetric
 *  both ways; a piece lying on an axis is its own image there. */
function images(piece: Laid, four: boolean): Laid[] {
  const out: Laid[] = [piece];
  const across = (p: Laid): Laid => ({ ...p, x: -p.x - p.w, rotation: imageFacing(p, { quarters: 0, mirror: true }) });
  const down = (p: Laid): Laid => ({ ...p, y: -p.y - p.h, rotation: imageFacing(p, { quarters: 2, mirror: true }) });
  const add = (p: Laid): void => { if (!out.some((q) => q.x === p.x && q.y === p.y)) out.push(p); };
  add(across(piece));
  if (four) for (const p of [...out]) add(down(p));
  return out;
}

/** The turn `p` takes in its image: a piece with a front turns to face the mirrored side, since the
 *  game never mirrors an item's art; one without keeps its turn, so it reads the same on both sides. */
const imageFacing = (p: Pick<Laid, 'item' | 'rotation'>, o: { quarters: number; mirror: boolean }): Rotation =>
  (FURNISHING_FRONTS[p.item.furnishing!.part] ? orientedFacing(p.rotation, p.item, o) : p.rotation);

// --- framing ----------------------------------------------------------------------------------------

/** `laid` in its own frame, turned to open to `opens`. */
function framed(opens: Direction, series: string | null, { laid, wayIn }: Drawn): SetPlan {
  const box = boxOf(laid, wayIn)!;
  // An odd height leaves its half cell at the far side, so the set's open side stays flush.
  const W = box.maxX - box.minX, H = box.maxY - box.minY + ((box.maxY - box.minY) % 2);
  const pieces = [...laid].sort((a, b) => rank(a) - rank(b))
    .map((p) => ({ catalogId: p.item.id, x: (p.x - box.minX) / 2, y: (p.y - box.maxY + H) / 2, rotation: p.rotation }));
  return turnPlan({ series, w: W / 2, h: H / 2, pieces }, opens);
}

/** `plan`, drawn upright and opening to +y, turned a quarter at a time until it opens to `opens`. */
export function turnPlan(plan: SetPlan, opens: Direction): SetPlan {
  let { w, h } = plan;
  let pieces = plan.pieces;
  for (let q = DOOR_ROTATION[opens] / 90; q > 0; q--) {
    const frameH = h;
    pieces = pieces.map((p) => {
      const item = getCatalogItem(p.catalogId)!;
      return { ...p, x: frameH - p.y - getRotatedSize(item, p.rotation).h, y: p.x, rotation: turnedFacing(p.rotation, item) };
    });
    [w, h] = [h, w];
  }
  return { ...plan, w, h, pieces };
}

/** Rugs first, since the pieces on one share its cells; what stands on a table after its table. */
const rank = (p: Laid): number => (isRug(p.item) ? 0 : p.ring === 'riders' ? 2 : 1);

// --- geometry ---------------------------------------------------------------------------------------

/** `item`'s footprint turned to `rotation`, in half cells. */
function halfSize(item: CatalogEntry, rotation: Rotation): { w: number; h: number } {
  const { w, h } = getRotatedSize(item, rotation);
  return { w: Math.round(w * 2), h: Math.round(h * 2) };
}

/** Whether a length in half cells is a whole number of cells, so it centres on a half-cell line. */
const whole = (halves: number): boolean => halves % 2 === 0;

function boxOf(pieces: readonly Laid[], wayIn: Area | null): Box | null {
  const ground: Area[] = [...pieces.filter((p) => p.ring !== 'riders'), ...(wayIn ? [wayIn] : [])];
  if (ground.length === 0) return null;
  return {
    minX: Math.min(...ground.map((p) => p.x)), minY: Math.min(...ground.map((p) => p.y)),
    maxX: Math.max(...ground.map((p) => p.x + p.w)), maxY: Math.max(...ground.map((p) => p.y + p.h)),
  };
}

function overlapsAmong(pieces: readonly Laid[]): boolean {
  for (let i = 0; i < pieces.length; i++) {
    for (let j = i + 1; j < pieces.length; j++) if (!isRug(pieces[i]!.item) && !isRug(pieces[j]!.item) && rectsOverlap(pieces[i]!, pieces[j]!)) return true;
  }
  return false;
}
