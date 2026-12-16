/*
 * The furnished places of the dressing pass: one per themed block whose kit furnishes, a whole place
 * of one kind of set (`tools/sets:composePlace`) in its lot, opening to its street. Its site is planned
 * with the kit's ground (`planPlaceSite`), which keeps it from a sunken court; the water and the seam
 * erosion still take ground there, so the place is laid wherever its lot carries it whole, nearest
 * the street and the site's middle, before the ground is read, so the planting composes round it.
 * Its region's edge species then frames its back and sides past the walk round it, leaving its way
 * in open.
 */
import { fnv1a32 } from '../../../../../core/base/hash';
import { flatIndex, inflateRect, rectsBounds, type Rect } from '../../../../../core/grid/rect';
import type { MacroCoord, PlacedObject } from '../../../../../core/model/types';
import { refusesOwnNeighbour } from '../../../../../rules/placement/spacing';
import type { FurnishingTheme } from '../../../../../config/catalog/furnishing';
import { getCatalogItem } from '../../../../../state/catalog/catalog';
import { objectRect } from '../../../../../state/objects/object-geometry';
import { centredIn } from '../../../../sets/frame';
import { composePlace } from '../../../../sets/place';
import type { SetPlan } from '../../../../sets/compose';
import type { SetKind } from '../../../../sets/recipes';
import type { Direction, RegionPlan, KitGround, PlaceSite } from '../../types';
import { drawnFirst, layFirst, recentSeries, type SetLaying, type SetTry } from './lay-set';
import type { RegionPalette } from '../kits/palette';
import type { KitSets, KitStyle, PlantMark } from '../types';

/** How far a site runs along its lot's street side and how deep it reaches, in cells: a place and
 *  the walk and planting round it. */
const SITE = { across: 12, deep: 8 } as const;
/** The least site worth planning: one set with its frame. */
const SITE_MIN = { across: 5, deep: 4 } as const;
/** Cells between a place's pieces and the planting framing it: the walk round the place, then the frame. */
const FRAME_OUT = 2;
const PLACE_SALT = 0x91ace5;

/** A place a region asks for: its site, the kinds of set it may repeat in the order it tries them
 *  (the one drawn for it first, then its kit's others), and the themes of its pieces. */
interface PlaceAsk {
  regionId: string;
  site: PlaceSite;
  kinds: readonly SetKind[];
  themes: readonly FurnishingTheme[];
}

/** A place on the map: its region, the bounds of its pieces, and the side it opens to. */
interface LaidPlace {
  regionId: string;
  box: Rect;
  opens: Direction;
}

/** The place each block with a site asks for, of a kind its kit's sets name, drawn per region, with
 *  the kit's other kinds after it for a lot the drawn kind cannot furnish. */
export function placeAsks(ground: readonly KitGround[], setsOf: (regionId: string) => KitSets | undefined, seed: number): PlaceAsk[] {
  const out: PlaceAsk[] = [];
  for (const g of ground) {
    const sets = setsOf(g.regionId);
    if (!g.place || !sets) continue;
    out.push({ regionId: g.regionId, site: g.place, kinds: drawnFirst(sets.kinds, fnv1a32(g.regionId, seed ^ PLACE_SALT)), themes: sets.themes });
  }
  return out;
}

/** The site of `region`'s place: centred along the street side of its lot, one cell in from the lot's
 *  edge so a terraced lot carries it whole, in a band of the lot one cell in all round; null for a kit
 *  that furnishes no place, a block whose buildings hold its street side, or a lot too small for one
 *  set and its frame. */
export function planPlaceSite(region: RegionPlan, style: KitStyle): PlaceSite | null {
  const lot = region.lot[0];
  if (!lot || !style.sets || style.sets.kinds.length === 0 || region.anchors.length > 0) return null;
  const inner = inflateRect(lot, -1);
  const opens = region.orientation;
  const alongX = opens === 'north' || opens === 'south';
  const span = alongX ? inner.w : inner.h, depth = alongX ? inner.h : inner.w;
  const across = Math.min(SITE.across, span), deep = Math.min(SITE.deep, depth);
  if (across < SITE_MIN.across || deep < SITE_MIN.deep) return null;
  const off = Math.floor((span - across) / 2);
  const rect: Rect = opens === 'south' ? { x: inner.x + off, y: inner.y + inner.h - deep, w: across, h: deep }
    : opens === 'north' ? { x: inner.x + off, y: inner.y, w: across, h: deep }
      : opens === 'east' ? { x: inner.x + inner.w - deep, y: inner.y + off, w: deep, h: across }
        : { x: inner.x, y: inner.y + off, w: deep, h: across };
  return { rect, band: inner, opens };
}

/** Lay each place of `asks` on the ground its site's band carries as the water and the erosion left
 *  it: whole on cells `open` accepts at the tier of the band's street edge (`tierAt`), clear of every
 *  place laid before, the largest candidate first, nearest the street and then the site's middle
 *  first, of the first of its kinds that stands; the places laid. */
export function furnishPlaces(
  laying: SetLaying, asks: readonly PlaceAsk[], open: (x: number, y: number) => boolean,
  tierAt: (x: number, y: number) => number, seed: number,
): LaidPlace[] {
  const out: LaidPlace[] = [];
  const recent = recentSeries();
  const clear = clearOf(out);
  const ground: PlaceGround = { open, tierAt, clear };
  for (const ask of asks) {
    for (const kind of ask.kinds) {
      const laid = furnishPlace(laying, { ...ask, kind }, ground, recent.avoid(), seed);
      if (!laid) continue;
      out.push({ regionId: ask.regionId, box: rectsBounds(laid.objects.map((o) => objectRect(o)))!, opens: ask.site.opens });
      recent.note(laid.series);
      break;
    }
  }
  return out;
}

/** The ground a place is laid on: the cells it may take, the tier of each and the cells clear of the
 *  places laid before. */
interface PlaceGround {
  open: (x: number, y: number) => boolean;
  tierAt: (x: number, y: number) => number;
  clear: (x: number, y: number) => boolean;
}

/** Lay `ask`'s place as a place of its `kind`, as `furnishPlaces` says; its pieces and series, or null
 *  when none of its candidates stands. */
function furnishPlace(
  laying: SetLaying, ask: PlaceAsk & { kind: SetKind }, { open, tierAt, clear }: PlaceGround, avoidSeries: string[], seed: number,
): { objects: PlacedObject[]; series: string | null } | null {
  const { kind } = ask;
  const { rect, opens } = ask.site;
  const plans = composePlace({
    kind, room: { w: rect.w, h: rect.h }, opens, themes: ask.themes,
    avoidSeries, seed: fnv1a32(`place:${ask.regionId}`, seed ^ PLACE_SALT),
  });
  if (plans.length === 0) return null;
  // Each try stands at the tier of the band's street edge in front of its middle, so a place slid
  // along the band still meets its street on the level.
  const levelFor = (t: SetTry) => {
    const edge = streetEdgeOf(ask.site, t);
    const tier = tierAt(edge.x, edge.y);
    return (x: number, y: number): boolean => open(x, y) && tierAt(x, y) === tier && clear(x, y);
  };
  // Every candidate wherever the band holds it, those whose frame's ground is whole first: a
  // smaller place framed all round reads better than a larger one whose frame a pool or a bed breaks.
  const whole: SetTry[] = [], broken: SetTry[] = [];
  for (const t of placeTries(ask.site, plans)) {
    const level = levelFor(t);
    (frameRing({ x: t.at.x, y: t.at.y, w: t.plan.w, h: t.plan.h }, opens).every((c) => level(c.x, c.y)) ? whole : broken).push(t);
  }
  const laid = layFirst(laying, levelFor, [...whole, ...broken]);
  return laid ? { objects: laid, series: plans[0]!.series } : null;
}

/** Where each of `plans` may stand in `site`: anywhere its band holds it, each candidate nearest the
 *  street first, then nearest the site's middle. */
function placeTries(site: PlaceSite, plans: readonly SetPlan[]): SetTry[] {
  const alongX = site.opens === 'north' || site.opens === 'south';
  const { band } = site;
  const out: { t: SetTry; rank: number; back: number; off: number }[] = [];
  plans.forEach((plan, rank) => {
    const length = alongX ? plan.w : plan.h;
    const lo = alongX ? band.x : band.y, hi = lo + (alongX ? band.w : band.h) - length;
    const deepest = (alongX ? band.h - plan.h : band.w - plan.w);
    for (let back = 0; back <= deepest; back++) {
      const centred = frameAt(site, plan, back);
      const from = alongX ? centred.x : centred.y;
      for (let d = lo - from; d <= hi - from; d++) {
        const at = alongX ? { x: centred.x + d, y: centred.y } : { x: centred.x, y: centred.y + d };
        const off = Math.abs(alongX ? at.x + plan.w / 2 - (site.rect.x + site.rect.w / 2) : at.y + plan.h / 2 - (site.rect.y + site.rect.h / 2));
        out.push({ t: { plan, at, axis: alongX ? 'x' : 'y' }, rank, back, off });
      }
    }
  });
  return out.sort((a, b) => a.rank - b.rank || a.back - b.back || a.off - b.off).map((o) => o.t);
}

/** Whether a cell stands clear of each of `places`, its frame and a cell beyond, so no other
 *  furniture or the walk round it takes a frame's cell and two places never read as one. */
export const clearOf = (places: readonly LaidPlace[]) => (x: number, y: number): boolean =>
  !places.some(({ box }) => x >= Math.floor(box.x) - FRAME_OUT - 1 && y >= Math.floor(box.y) - FRAME_OUT - 1
    && x <= Math.ceil(box.x + box.w) + FRAME_OUT && y <= Math.ceil(box.y + box.h) + FRAME_OUT);

/** The cells of the frame round a place standing on `box` and opening to `opens`: the ring
 *  `FRAME_OUT` cells out along its back and both sides, corners included, its open side left out. */
function frameRing(box: Rect, opens: Direction): MacroCoord[] {
  const x0 = Math.floor(box.x) - FRAME_OUT, y0 = Math.floor(box.y) - FRAME_OUT;
  const x1 = Math.ceil(box.x + box.w) + FRAME_OUT - 1, y1 = Math.ceil(box.y + box.h) + FRAME_OUT - 1;
  const out: MacroCoord[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const onRing = x === x0 || x === x1 || y === y0 || y === y1;
      const openSide = opens === 'south' ? y === y1 : opens === 'north' ? y === y0 : opens === 'east' ? x === x1 : x === x0;
      if (onRing && !openSide) out.push({ x, y });
    }
  }
  return out;
}

/** The ground a place's frame is planted on: its cells as mirrored pairs, and the cells one beyond
 *  it, whose planting the frame takes its species from. */
interface PlaceFrame {
  regionId: string;
  pairs: readonly (readonly MacroCoord[])[];
  outer: readonly number[];
}

/** The frame of each of `places` along its back and both sides, `FRAME_OUT` cells from its pieces,
 *  on cells `open` holds, each cell with its mirror image across the place's axis or neither, so a
 *  frame stays as symmetric as its place. */
export function frameRings(places: readonly LaidPlace[], open: Uint8Array, W: number): PlaceFrame[] {
  const taken = new Set<number>();
  const H = open.length / W;
  const onMap = (x: number, y: number): boolean => x >= 0 && x < W && y >= 0 && y < H;
  return places.map((place) => {
    const ring = frameRing(place.box, place.opens);
    const across = place.opens === 'north' || place.opens === 'south';
    // The ring's own extent, whose middle is the place's axis.
    const along = ring.map((c) => (across ? c.x : c.y));
    const twice = Math.min(...along) + Math.max(...along);
    const free = (x: number, y: number): boolean => onMap(x, y) && open[flatIndex(x, y, W)] === 1 && !taken.has(flatIndex(x, y, W));
    const pairs: MacroCoord[][] = [];
    for (const { x, y } of ring) {
      const twin = across ? { x: twice - x, y } : { x, y: twice - y };
      if ((across ? twin.x < x : twin.y < y) || !free(x, y) || !free(twin.x, twin.y)) continue;
      const pair = twin.x !== x || twin.y !== y ? [{ x, y }, twin] : [{ x, y }];
      for (const c of pair) taken.add(flatIndex(c.x, c.y, W));
      pairs.push(pair);
    }
    const box = inflateRect(place.box, 1);
    const outer = frameRing(box, place.opens).filter((c) => onMap(c.x, c.y)).map((c) => flatIndex(c.x, c.y, W));
    return { regionId: place.regionId, pairs, outer };
  });
}

/** The planting of each of `frames`, in the edge species of the palette `paletteOf` gives it. */
export function frameMarks(frames: readonly PlaceFrame[], paletteOf: (frame: PlaceFrame) => RegionPalette | undefined): PlantMark[][] {
  return frames.flatMap((frame) => {
    const catalogId = paletteOf(frame)?.species('edge');
    if (!catalogId || refusesOwnNeighbour(getCatalogItem(catalogId))) return [];
    return frame.pairs.map((pair) => pair.map((c) => ({ ...c, catalogId })));
  });
}

/** The cell of `site`'s band on its street edge in front of the middle of `t`'s frame. */
function streetEdgeOf({ band, opens }: PlaceSite, t: SetTry): MacroCoord {
  const cx = t.at.x + Math.floor(t.plan.w / 2), cy = t.at.y + Math.floor(t.plan.h / 2);
  if (opens === 'south') return { x: cx, y: band.y + band.h - 1 };
  if (opens === 'north') return { x: cx, y: band.y };
  if (opens === 'east') return { x: band.x + band.w - 1, y: cy };
  return { x: band.x, y: cy };
}

/** Where `plan`'s frame stands in `site`: centred along its street edge, `back` cells behind it. */
function frameAt({ rect, opens }: PlaceSite, plan: SetPlan, back: number): MacroCoord {
  const { x, y } = centredIn(plan, rect, opens);
  if (opens === 'south') return { x, y: rect.y + rect.h - plan.h - back };
  if (opens === 'north') return { x, y: rect.y + back };
  if (opens === 'east') return { x: rect.x + rect.w - plan.w - back, y };
  return { x: rect.x + back, y };
}
