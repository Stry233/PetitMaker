/*
 * The bug spots of a map: each planted tree, shrub, flower and crop, and the open ground around them. The
 * ground is read on half tiles, because objects sit half a tile off the terrain cells.
 */
import { TerrainType, type GridState } from '../../core/model/types';
import { BUG_PATHS, NO_SHRUB_BUGS, SHRUB_WORD, WILD_GRASS } from '../../config/spawn/bug-rules';
import { isCoatingItem, isSurfacePrint } from '../../core/model/catalog/traits';
import { getCatalogItem, itemRole } from '../../state/catalog/catalog';
import { objectRect } from '../../state/objects/object-geometry';
import { BUG_TAGS, type BugTag } from '../../state/display/bug-overlay';
import { landAt } from '../reading/masks';
import { DEFAULT_WATER_PARAMS } from './water-classes';

/** The bug spots a planet has: shrubs hold none on some. A custom planet names no galaxy, so it keeps all. */
export const bugTagsFor = (templateId: string | undefined): readonly BugTag[] =>
  (templateId && NO_SHRUB_BUGS.includes(templateId) ? BUG_TAGS.filter((t) => t !== 'shrubs') : BUG_TAGS);

export interface BugSpot { tag: Exclude<BugTag, 'open'>; x: number; y: number; w: number; h: number }

export interface BugReading {
  /** Each planted tree, shrub and flower, its rectangle in map units. */
  spots: BugSpot[];
  /** Open ground on a grid twice as fine as the terrain's, from the terrain grid's own corner. */
  open: Uint8Array;
  W: number;
  H: number;
  counts: Record<BugTag, number>;
  /** The layer bands each kind of spot is found on. */
  bands: Record<BugTag, ReadonlySet<'bug-low' | 'bug-high'>>;
}

export function readBugSpots(state: GridState): BugReading {
  const tw = state.template.width, th = state.template.height, W = tw * 2, H = th * 2;
  const open = new Uint8Array(W * H);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      if (!landAt(state, x, y) || state.cells[y]![x]!.terrain?.type === TerrainType.Water) continue;
      for (const i of [y * 2 * W + x * 2, (y * 2 + 1) * W + x * 2]) open[i] = open[i + 1] = 1;
    }
  }

  const spots: BugSpot[] = [];
  for (const o of state.objects.values()) {
    const item = getCatalogItem(o.catalogId);
    if (!item || isSurfacePrint(item)) continue;
    const role = itemRole(item), r = objectRect(o);
    if (role === 'canopy' || role === 'groundcover') {
      const tag = role === 'canopy' ? 'trees' : item.gameWords?.includes(SHRUB_WORD) ? 'shrubs' : 'flowers';
      spots.push({ tag, x: r.x, y: r.y, w: r.w, h: r.h });
    }
    if (role === 'crop') spots.push({ tag: 'crops', x: r.x, y: r.y, w: r.w, h: r.h });
    // Only plants, wild grass and the two dirt paths leave the ground open: other paths, farm plots,
    // crops, buildings, bridges, ramps and decorations all take it away.
    const plant = role === 'canopy' || role === 'groundcover';
    const blocks = isCoatingItem(item) ? !BUG_PATHS.includes(o.catalogId) : !plant && o.catalogId !== WILD_GRASS;
    if (!blocks) continue;
    // Map unit 0 is half a tile inside the terrain grid's corner, hence the one half cell.
    for (let y = Math.max(0, Math.floor(r.y * 2) + 1); y < Math.min(H, Math.ceil((r.y + r.h) * 2) + 1); y++) {
      for (let x = Math.max(0, Math.floor(r.x * 2) + 1); x < Math.min(W, Math.ceil((r.x + r.w) * 2) + 1); x++) open[y * W + x] = 0;
    }
  }

  const counts = { trees: 0, shrubs: 0, flowers: 0, crops: 0, open: 0 };
  for (const s of spots) counts[s.tag]++;
  let halves = 0;
  for (const v of open) halves += v;
  counts.open = Math.round(halves / 4);
  const bands = { trees: new Set(), shrubs: new Set(), flowers: new Set(), crops: new Set(), open: new Set() } as Record<BugTag, Set<'bug-low' | 'bug-high'>>;
  const bandAt = (tx: number, ty: number) => ((state.cells[ty]?.[tx]?.terrain?.elevation ?? 0) <= DEFAULT_WATER_PARAMS.lowMaxLevel ? 'bug-low' : 'bug-high');
  // Map units start half a tile inside the terrain grid's corner.
  for (const s of spots) bands[s.tag].add(bandAt(Math.floor(s.x + s.w / 2 + 0.5), Math.floor(s.y + s.h / 2 + 0.5)));
  for (let i = 0; i < open.length && bands.open.size < 2; i++) if (open[i]) bands.open.add(bandAt((i % W) >> 1, (i / W) >> 1 | 0));
  return { spots, open, W, H, counts, bands };
}
