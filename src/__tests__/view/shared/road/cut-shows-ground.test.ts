/** What a cut road corner shows beside another surface: the ground, in the bands a view fills, the
 *  outline it fades and the 3D surface, whichever of the two surfaces is cut. */
import { beforeAll, describe, expect, it } from 'vitest';
import { world, type SpecWorld } from '../../../spec/_world';
import { brush, Pointer } from '../../../spec/editing/_editing';
import { ToolType } from '../../../../state/editing/vocabulary';
import type { MacroCoord } from '../../../../core/model/types';
import { PLACEMENT_GRID } from '../../../../core/game/profile';
import { CORNER_POS, type CornerPos } from '../../../../core/model/corners';
import { roadCellShape, roadCutOnMap } from '../../../../core/domain/edge-cut/road-cut-states';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { roadLookup } from '../../../../state/objects/object-index';
import { buildRoadRegions } from '../../../../view/shared/road/region';
import { roadSurfaceTiles } from '../../../../view/shared/road/region-cache';
import { roadBandLayout, roadMaterialSettled } from '../../../../view/shared/road/material';
import { buildRoadTrimMeshes } from '../../../../view/map3d/geometry/roads/road-mesh';
import { cellCornerWorld } from '../../../../view/map3d/geometry/coords';

const YARD = 'path-simple-brick';
const PAD = 'path-cobblestone';

type Point = readonly [number, number];
type Cut = readonly [dx: number, dy: number, corner: CornerPos, kind: 'round' | 'straight'];

const inRing = (ring: readonly Point[], [px, py]: Point): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

/** The surfaces each drawing of the map puts over map point `p`, by material. */
function surfacesAt(w: SpecWorld, p: Point): { fill: string[]; outline: string[]; faces: string[] } {
  const regions = buildRoadRegions(roadSurfaceTiles(w.state), roadLookup(w.state));
  const fill = regions.filter((region) => roadBandLayout(region, getCatalogItem(region.material)!.roadMaterial!).windows
    .some((window) => window.patches().some((patch) => patch.polygons
      .some(([outer, ...holes]) => inRing(outer!, p) && !holes.some((hole) => inRing(hole, p))))));
  const outline = regions.filter((region) => region.rings.filter((ring) => inRing(ring.points(0), p)).length % 2 === 1);
  const { width, height } = w.state.template;
  const origin = cellCornerWorld(0, 0, width, height, PLACEMENT_GRID);
  const faces = new Set<string>();
  for (const { material, mesh } of buildRoadTrimMeshes(w.state)) {
    for (let i = 0; i < mesh.index.length; i += 3) {
      const triangle = [mesh.index[i]!, mesh.index[i + 1]!, mesh.index[i + 2]!]
        .map((k): Point => [mesh.positions[k * 3]! - origin.x, mesh.positions[k * 3 + 2]! - origin.z]);
      if (inRing(triangle, p)) faces.add(material);
    }
  }
  const materials = (list: readonly { material: string }[]): string[] => [...new Set(list.map((r) => r.material))].sort();
  return { fill: materials(fill), outline: materials(outline), faces: [...faces].sort() };
}

/** Two points inside the part of cell `c` a cut of `corner` leaves open, one on each side of the
 *  corner's diagonal, further from the cut than a surface's fade is wide. */
function openPoints(c: MacroCoord, corner: CornerPos): Point[] {
  const u = (d: number): number => (corner.endsWith('R') ? 1 - d : d);
  const v = (d: number): number => (corner.startsWith('B') ? 1 - d : d);
  return [[c.x + u(0.05), c.y + v(0.12)], [c.x + u(0.12), c.y + v(0.05)]];
}

/** The shape the road at `c` holds on the map, by the road states' own reading. */
function shapeHeld(w: SpecWorld, c: MacroCoord): string {
  const roads = roadLookup(w.state);
  const { state, conn } = roadCellShape(roads, roads(c.x, c.y)!);
  const cut = roadCutOnMap(state, conn);
  return cut ? `${CORNER_POS[cut.corner]} ${cut.kind === 'round' ? 'round' : 'straight'}` : 'whole';
}

/**
 * A yard of one surface, six cells square, holding a four-lobed pad of another: the pad's middle is
 * two cells square with a lobe of two tiles on each side, and the yard's tiles stand in the four
 * cells diagonal to it. Cells are named from the yard's top-left cell.
 */
function yardWithPad() {
  const w = world();
  const at = w.openGround(6, 6);
  const cell = (dx: number, dy: number): MacroCoord => ({ x: at.x + dx, y: at.y + dy });
  const pave = (material: string, from: MacroCoord, to: MacroCoord): void =>
    brush(w, { contentType: 'road', shape: 'rect', tileMaterial: material, autoEdgeCut: 'off' }).drag(from, to);
  pave(YARD, cell(0, 0), cell(5, 5));
  pave(PAD, cell(2, 1), cell(3, 4));
  pave(PAD, cell(1, 2), cell(4, 3));
  const tool = new Pointer(w, { tool: ToolType.EdgeCut });
  /** Presses the corner tool on each tile until it holds its cut. */
  const cut = (cuts: readonly Cut[]): void => {
    for (const [dx, dy, corner, kind] of cuts) {
      const c = cell(dx, dy);
      for (let press = 0; press < 6 && shapeHeld(w, c) !== `${corner} ${kind}`; press++) tool.click(c);
      expect(shapeHeld(w, c), `the tile at ${dx},${dy}`).toBe(`${corner} ${kind}`);
    }
  };
  /** What every drawing puts in the open part of each cut, as `dx,dy: materials` lines; empty when
   *  every cut shows the ground. */
  const covered = (cuts: readonly Cut[]): string[] => cuts.flatMap(([dx, dy, corner]) => openPoints(cell(dx, dy), corner).flatMap((p) => {
    const at = surfacesAt(w, p);
    const over = [...new Set([...at.fill, ...at.outline, ...at.faces])];
    return over.length > 0 ? [`${dx},${dy} ${corner}: fill ${at.fill.join('+')}, outline ${at.outline.join('+')}, faces ${at.faces.join('+')}`] : [];
  }));
  /** The surfaces the 2D view fills over a grid of points across the pad's cells. */
  const padPicture = (): string => {
    const rows: string[] = [];
    for (let dy = 1; dy <= 4; dy++) for (let dx = 1; dx <= 4; dx++) {
      if ((dx === 1 || dx === 4) && (dy === 1 || dy === 4)) continue;
      for (let j = 0; j < 6; j++) for (let i = 0; i < 6; i++) {
        rows.push(surfacesAt(w, [at.x + dx + (i + 0.5) / 6, at.y + dy + (j + 0.5) / 6]).fill.join('+'));
      }
    }
    return rows.join('|');
  };
  return { w, cut, covered, padPicture };
}

/** The pad's eight lobe tiles, each rounded at its outer corner. */
const LOBES: readonly Cut[] = [
  [2, 1, 'TL', 'round'], [3, 1, 'TR', 'round'], [2, 4, 'BL', 'round'], [3, 4, 'BR', 'round'],
  [1, 2, 'TL', 'round'], [1, 3, 'BL', 'round'], [4, 2, 'TR', 'round'], [4, 3, 'BR', 'round'],
];
/** The yard's four tiles diagonal to the pad, each cut straight at the corner facing it. */
const DIAGONALS: readonly Cut[] = [[1, 1, 'BR', 'straight'], [4, 1, 'BL', 'straight'], [1, 4, 'TR', 'straight'], [4, 4, 'TL', 'straight']];

describe('a cut road corner beside another surface', () => {
  beforeAll(() => roadMaterialSettled());

  it('[EDIT-107] shows the ground in both views where the surface beside it stands whole', () => {
    const rounded = yardWithPad();
    rounded.cut(LOBES);
    expect(rounded.covered(LOBES), 'the pad cut round inside the whole yard').toEqual([]);

    const bevelled = yardWithPad();
    bevelled.cut(DIAGONALS);
    expect(bevelled.covered(DIAGONALS), 'the yard cut straight beside the whole pad').toEqual([]);
  });

  it('[EDIT-107] shows the ground in both views where both surfaces are cut', () => {
    const { cut, covered } = yardWithPad();
    cut(LOBES);
    cut(DIAGONALS);
    expect(covered([...LOBES, ...DIAGONALS])).toEqual([]);
  });

  it('[EDIT-107] draws a cut surface the same whether the surface beside it is cut or whole', () => {
    const { cut, padPicture } = yardWithPad();
    cut(LOBES);
    const beside = padPicture();
    cut(DIAGONALS);
    expect(padPicture()).toBe(beside);
  });
});
