/** The picture of one road cell: the bands a view fills, the outline it fades and the 3D surface
 *  are the shape the cell holds on the map, for a road joined on each side and for one standing
 *  alone through every shape the corner tool gives it. */
import { beforeAll, describe, expect, it } from 'vitest';
import { world, type SpecWorld } from '../../../spec/_world';
import { brush, Pointer } from '../../../spec/editing/_editing';
import { ToolType } from '../../../../state/editing/vocabulary';
import type { MacroCoord } from '../../../../core/model/types';
import { PLACEMENT_GRID } from '../../../../core/game/profile';
import { CORNER_POS } from '../../../../core/model/corners';
import { roadCellShape, roadStateCuts } from '../../../../core/domain/edge-cut/road-cut-states';
import { getCatalogItem } from '../../../../state/catalog/catalog';
import { roadLookup } from '../../../../state/objects/object-index';
import { RoadRegionCache, roadSurfaceTiles } from '../../../../view/shared/road/region-cache';
import { roadBandLayout, roadMaterialSettled } from '../../../../view/shared/road/material';
import { buildRoadTrimMeshes, RoadTrimCache } from '../../../../view/map3d/geometry/roads/road-mesh';
import { cellCornerWorld } from '../../../../view/map3d/geometry/coords';

const ROAD = 'path-overgrown-dirt';
const JOINS = { W: [-1, 0], N: [0, -1], E: [1, 0], S: [0, 1] } as const;
type Join = keyof typeof JOINS;

/** The shapes of a road joined on its west, in the order the corner tool's presses give them. */
const WEST = ['BR round', 'TR round', 'TR straight', 'BR straight', 'TR+BR wedge'];
const NORTH = ['BL round', 'BR round', 'BR straight', 'BL straight', 'BL+BR wedge'];
const EAST = ['TL round', 'BL round', 'BL straight', 'TL straight', 'TL+BL wedge'];
const SOUTH = ['TR round', 'TL round', 'TL straight', 'TR straight', 'TL+TR wedge'];
const CYCLES: Record<Join, string[]> = { W: WEST, N: NORTH, E: EAST, S: SOUTH };

type Point = readonly [number, number];

const inRing = (ring: readonly Point[], [px, py]: Point): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

/**
 * The shape a drawing gives the cell at `c`, read from what it covers: a side is kept where the
 * drawing reaches its middle, a corner is cut where neither of its sides is kept, one cut corner is
 * round where the drawing bulges past the straight cut, and two are a wedge. The points stand clear
 * of the rounding a surface's fade gives its sharp corners.
 */
function shapeDrawn(covers: (p: Point) => boolean, c: MacroCoord): string {
  const at = (u: number, v: number): boolean => covers([c.x + u, c.y + v]);
  const kept = { N: at(0.5, 0.1), S: at(0.5, 0.9), W: at(0.1, 0.5), E: at(0.9, 0.5) };
  const sides = { TL: ['N', 'W'], TR: ['N', 'E'], BL: ['S', 'W'], BR: ['S', 'E'] } as const;
  const cut = CORNER_POS.filter((p) => !sides[p].some((s) => kept[s]));
  if (cut.length === 0) return 'whole';
  if (cut.length === 2) return `${cut.join('+')} wedge`;
  if (cut.length !== 1) return `${cut.join('+')} cut`;
  // A point 0.6 of the way along each axis from the corner opposite the cut: inside a quarter disc, outside a triangle.
  const u = cut[0]!.endsWith('R') ? 0.6 : 0.4, v = cut[0]!.startsWith('B') ? 0.6 : 0.4;
  return `${cut[0]} ${at(u, v) ? 'round' : 'straight'}`;
}

/** The shape the road at `c` holds on the map, by the road states' own reading. */
function shapeHeld(w: SpecWorld, c: MacroCoord): string {
  const roads = roadLookup(w.state);
  const { state, conn } = roadCellShape(roads, roads(c.x, c.y)!);
  const cuts = roadStateCuts(state ?? 0, conn);
  const cut = CORNER_POS.filter((_, i) => cuts[i]);
  if (cut.length === 0) return 'whole';
  return `${cut.join('+')} ${cut.length === 2 ? 'wedge' : cuts.includes('round') ? 'round' : 'straight'}`;
}

/** One view's drawings of a map, kept between edits as a view keeps them. */
function view(w: SpecWorld) {
  const regions = new RoadRegionCache();
  const scene = new RoadTrimCache();
  const spec = getCatalogItem(ROAD)!.roadMaterial!;
  const surface = (c: MacroCoord) => regions.regionsFor(w.state, roadSurfaceTiles(w.state), roadLookup(w.state))
    .find((r) => r.cells.some((cell) => cell.x === c.x && cell.y === c.y))!;
  return {
    /** The bands the 2D view fills. */
    fill(c: MacroCoord): string {
      const polygons = roadBandLayout(surface(c), spec).windows.flatMap((window) => window.patches().flatMap((patch) => patch.polygons));
      return shapeDrawn((p) => polygons.some(([outer, ...holes]) => inRing(outer!, p) && !holes.some((hole) => inRing(hole, p))), c);
    },
    /** The outline both views fade the surface in from. */
    outline(c: MacroCoord): string {
      const rings = surface(c).rings.map((ring) => ring.points(0));
      return shapeDrawn((p) => rings.filter((ring) => inRing(ring, p)).length % 2 === 1, c);
    },
    /** The opaque faces of the 3D surface. */
    faces(c: MacroCoord): string {
      const { width, height } = w.state.template;
      const origin = cellCornerWorld(0, 0, width, height, PLACEMENT_GRID);
      const triangles: Point[][] = [];
      for (const { mesh } of buildRoadTrimMeshes(w.state, undefined, undefined, scene)) {
        for (let i = 0; i < mesh.index.length; i += 3) {
          const corners = [mesh.index[i]!, mesh.index[i + 1]!, mesh.index[i + 2]!];
          if (corners.some((k) => mesh.alpha![k]! < 1)) continue;
          triangles.push(corners.map((k): Point => [mesh.positions[k * 3]! - origin.x, mesh.positions[k * 3 + 2]! - origin.z]));
        }
      }
      return shapeDrawn((p) => triangles.some((triangle) => inRing(triangle, p)), c);
    },
  };
}

/** A road tile on open ground, joined on `join` to one more tile or standing alone, with the corner tool over it. */
function roadTile(join: Join | null): { w: SpecWorld; at: MacroCoord; press(): void } {
  const w = world();
  const open = w.openGround(3, 3);
  const at = { x: open.x + 1, y: open.y + 1 };
  const pave = brush(w, { contentType: 'road', tileMaterial: ROAD });
  pave.click(at);
  if (join) pave.click({ x: at.x + JOINS[join][0], y: at.y + JOINS[join][1] });
  const tool = new Pointer(w, { tool: ToolType.EdgeCut });
  return { w, at, press: () => tool.click(at) };
}

describe('the picture of a road cell', () => {
  beforeAll(() => roadMaterialSettled());

  it('[EDIT-103] fills a lone road turned to its east side with the shape it holds, not the one it held facing west', () => {
    const { w, at, press } = roadTile(null);
    const drawn = view(w);
    press();
    expect(shapeHeld(w, at)).toBe('BR round');
    expect(drawn.fill(at)).toBe('BR round');
    // Eleven more presses bring the same corner tokens back with the road turned half way round.
    for (let k = 2; k <= 12; k++) { press(); drawn.fill(at); }
    expect(roadLookup(w.state)(at.x, at.y)).toMatchObject({ corners: ['square', 'square', 'square', 'fan'], rotation: 180 });
    expect(shapeHeld(w, at)).toBe('BL round');
    expect(drawn.outline(at)).toBe('BL round');
    expect(drawn.fill(at)).toBe('BL round');
  });

  it('[EDIT-103] draws a lone road as each of its twelve shapes in turn, in both views', () => {
    const { w, at, press } = roadTile(null);
    const drawn = view(w);
    const cycle = [...WEST, ...NORTH, ...EAST, ...SOUTH, 'whole'];
    const seen = { held: [] as string[], fill: [] as string[], outline: [] as string[], faces: [] as string[] };
    for (let k = 0; k < cycle.length * 2; k++) {
      press();
      seen.held.push(shapeHeld(w, at));
      seen.fill.push(drawn.fill(at));
      seen.outline.push(drawn.outline(at));
      seen.faces.push(drawn.faces(at));
    }
    expect(seen.held).toEqual([...cycle, ...cycle]);
    expect(seen.fill).toEqual(seen.held);
    expect(seen.outline).toEqual(seen.held);
    expect(seen.faces).toEqual(seen.held);
    expect(new Set(seen.fill).size, 'twelve shapes and the whole cell').toBe(13);
  });

  for (const join of ['W', 'N', 'E', 'S'] as const) {
    it(`[EDIT-103] draws a road joined on its ${join} as each shape it holds, in both views`, () => {
      const { w, at, press } = roadTile(join);
      const drawn = view(w);
      const cycle = [...CYCLES[join], 'whole'];
      for (const shape of [...cycle, ...cycle]) {
        press();
        expect(shapeHeld(w, at)).toBe(shape);
        expect([drawn.fill(at), drawn.outline(at), drawn.faces(at)]).toEqual([shape, shape, shape]);
      }
    });
  }
});
