/*
 * A furnished place: one kind of set repeated in a grid that opens to one side, framed at its four
 * corners by a matching pair of planters at the back and another either side of the way in. Every
 * set of a place is the same set, laid at one pitch, so the place is mirrored about its own axis
 * because each set is. A set in a place lays no lamp, since the street lights it, and no frame or
 * markers of its own, since the place frames itself. A set built round a piece larger than a table
 * (a platform, a pavilion) is a place by itself: repeated, it reads as a copy, not as seating.
 *
 * Candidates run from the whole place down to one set: each grid with its corners framed, then
 * bare, then its sets cut to their cores, so a caller that cannot lay one tries the next.
 */
import { makeRng } from '../../core/base/rng';
import { getRotatedSize } from '../../core/grid/footprint';
import { isRug } from '../../core/model/catalog/traits';
import { getCatalogItem } from '../../state/catalog/catalog';
import { composeSet, turnPlan, type SetPiece, type SetPlan, type SetRequest } from './compose';
import { pieceTiers } from './pick';
import { PLACE_LAYOUTS, type SetRing } from './recipes';

/** What a place is asked for: a set's request with the room it must fit, its rings and series its own. */
type PlaceRequest = Omit<SetRequest, 'room' | 'series' | 'rings'> & { readonly room: { readonly w: number; readonly h: number } };

/** The most cells a piece of a repeated set may cover, a rug's excepted: a table and its chairs. */
const REPEAT_AREA = 4;
/** The rings a set inside a place lays. */
const PLACE_RINGS: readonly SetRing[] = ['core', 'riders', 'back', 'floor', 'canopy'];
const FRAME_SALT = 0x51ace;

/** The candidates for `request`, largest first, each fitting its room; empty when no set fits. */
export function composePlace(request: PlaceRequest): SetPlan[] {
  const layout = PLACE_LAYOUTS[request.kind] ?? { across: 1, deep: 1, gap: 0 };
  const { room, opens, ...asked } = request;
  const sets = composeSet({ ...asked, opens: 'south', rings: PLACE_RINGS });
  if (sets.length === 0) return [];
  const whole = sets[0]!, core = sets[sets.length - 1]!;
  const frame = framePiece(whole.series, request);
  const alone = whole.pieces.some((p) => {
    const item = getCatalogItem(p.catalogId)!;
    const { w, h } = getRotatedSize(item, p.rotation);
    return !isRug(item) && w * h > REPEAT_AREA;
  });
  const grids: { across: number; deep: number }[] = [];
  for (let a = alone ? 1 : layout.across; a > 0; a--) for (let d = alone ? 1 : layout.deep; d > 0; d--) grids.push({ across: a, deep: d });
  grids.sort((p, q) => q.across * q.deep - p.across * p.deep || q.across - p.across);
  const kept = core === whole ? [whole] : [whole, core];
  const variants = kept.flatMap((set) => (frame ? [[set, true], [set, false]] as const : [[set, false]] as const));
  const out: SetPlan[] = [];
  for (const grid of grids) {
    for (const [set, framed] of variants) {
      const upright = tiled(set, grid, layout.gap, framed ? frame : null);
      const plan = turnPlan(upright, opens);
      if (plan.w <= room.w && plan.h <= room.h) out.push(plan);
    }
  }
  return out;
}

/** The planter a place of `series` is framed with, drawn once for the whole place. */
function framePiece(series: string | null, request: PlaceRequest): string | null {
  const tier = pieceTiers(['planter', 'topiary'], { series, themes: request.themes })[0]
    ?.filter((i) => Number.isInteger(i.width) && Number.isInteger(i.height));
  return tier && tier.length > 0 ? makeRng(request.seed ^ FRAME_SALT).pick(tier).id : null;
}

/** `grid` copies of `set` at one pitch, upright, with `frame` at the grid's four corners outside its
 *  sides: a pair at the back and a pair either side of the way in, or the back pair alone where the
 *  grid is too shallow for both. */
function tiled(set: SetPlan, grid: { across: number; deep: number }, gap: number, frame: string | null): SetPlan {
  const gw = grid.across * set.w + (grid.across - 1) * gap, gh = grid.deep * set.h + (grid.deep - 1) * gap;
  const item = frame ? getCatalogItem(frame) : undefined;
  const fw = item ? getRotatedSize(item, 0).w : 0, fh = item ? getRotatedSize(item, 0).h : 0;
  const pieces: SetPiece[] = [];
  for (let d = 0; d < grid.deep; d++) {
    for (let a = 0; a < grid.across; a++) {
      const ox = fw + a * (set.w + gap), oy = d * (set.h + gap);
      for (const p of set.pieces) pieces.push({ ...p, x: p.x + ox, y: p.y + oy });
    }
  }
  if (item) {
    const rows = gh >= 2 * fh + 1 ? [0, gh - fh] : [0];
    for (const y of rows) pieces.push({ catalogId: item.id, x: 0, y, rotation: 0 }, { catalogId: item.id, x: fw + gw, y, rotation: 0 });
  }
  return { series: set.series, w: gw + 2 * fw, h: gh, pieces };
}
