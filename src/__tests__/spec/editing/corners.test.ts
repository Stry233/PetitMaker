/** Corner cuts: the corner tool's cycle, fillets in notches, Auto Trim and the repairs an edit owes. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world, type SpecWorld } from '../_world';
import { brush, eraser, placeItem, plateau, Pointer, terrainCell } from './_editing';
import { ToolType } from '../../../state/editing/vocabulary';
import type { MacroCoord } from '../../../core/model/types';
import { CORNER_POS, type CornerPos } from '../../../core/model/corners';
import { roadCellShape } from '../../../core/domain/edge-cut/road-cut-states';
import { roadLookup } from '../../../state/objects/object-index';
import { getRoadMaterials } from '../../../state/catalog/catalog';
import { staysUncut } from '../../../core/model/catalog/traits';
import { roadBodyElements } from '../../../view/shared/road/shape';
import { TERRAIN_GRID } from '../../../core/game/profile';
import { cellCornerWorld, layerToY } from '../../../view/map3d/geometry/coords';
import { buildTerrainMeshes } from '../../_support/terrain-meshes';

const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });
const SE = 3, SW = 2, NE = 1, NW = 0;

/** The corner tool, clicked at the corner where terrain cell `c`'s south-east corner lies. */
const cornerTool = (w: SpecWorld) => {
  const p = new Pointer(w, { tool: ToolType.EdgeCut });
  return { clickSE: (c: MacroCoord) => p.click(c) };
};

const cornerOf = (w: SpecWorld, c: MacroCoord, i: number): string => terrainCell(w, c)?.corners?.[i] ?? 'square';
/** The height of the mountain top the 3D view draws at (`dx`, `dz`) of a cell in from cell `c`'s upper left corner; null where it draws none. */
function drawnTopAt(w: SpecWorld, c: MacroCoord, dx: number, dz: number): number | null {
  const { width, height } = w.state.template;
  const corner = cellCornerWorld(c.x, c.y, width, height, TERRAIN_GRID);
  const px = corner.x + dx, pz = corner.z + dz;
  const { positions, index } = buildTerrainMeshes(w.state).solid;
  let top: number | null = null;
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, d] = [0, 1, 2].map((k) => positions.slice(index[i + k]! * 3, index[i + k]! * 3 + 3)) as [number[], number[], number[]];
    if (a[1] !== b[1] || b[1] !== d[1]) continue;   // a wall, not a top
    const turns = [[a, b], [b, d], [d, a]].map(([p, q]) => (q![0]! - p![0]!) * (pz - p![2]!) - (q![2]! - p![2]!) * (px - p![0]!));
    if (turns.every((t) => t >= 0) || turns.every((t) => t <= 0)) top = Math.max(top ?? -Infinity, a[1]!);
  }
  return top;
}
const look = (trim: string): string => (trim.startsWith('tri') ? 'bevel' : trim === 'fan' ? 'round' : trim);

const ROAD = 'path-overgrown-dirt';
const OTHER_ROAD = 'path-cobblestone';
/** The road surfaces whose tiles hold no cut (`surfaceCoating.uncut`). */
const CHECKERS = getRoadMaterials().filter((item) => staysUncut(item)).map((item) => item.id);
/** The side a road tile is joined on, by the cell its one neighbour stands in. */
const JOINS = { W: [-1, 0], N: [0, -1], E: [1, 0], S: [0, 1] } as const;
type Join = keyof typeof JOINS;
/** The quarter turns clockwise that carry a road joined on its west onto one joined on each side. */
const TURNS: Record<Join, number> = { W: 0, N: 1, E: 2, S: 3 };
/** The corner a quarter turn clockwise carries each corner to. */
const CLOCKWISE: Record<CornerPos, CornerPos> = { TL: 'TR', TR: 'BR', BR: 'BL', BL: 'TL' };
/** The presses' shapes on a road joined on its west alone, in order: its far end is the east side. */
const WEST_END_CYCLE = ['BR round', 'TR round'];
/** The presses' shapes on a road joined on its west and its north: its outer corner is the lower right. */
const WEST_NORTH_CYCLE = ['BR round', 'BR straight'];

/** `shape` as it reads once the road has turned `quarters` clockwise, its corners in `CORNER_POS` order. */
function turned(shape: string, quarters: number): string {
  const [corners, kind] = shape.split(' ') as [string, string];
  let at = corners.split('+') as CornerPos[];
  for (let q = 0; q < quarters; q++) at = at.map((c) => CLOCKWISE[c]);
  return `${CORNER_POS.filter((c) => at.includes(c)).join('+')} ${kind}`;
}

/** What the road surface draws of the tile at `c`: the corners of the cell its outline leaves out, and how the cut runs. */
function roadShape(w: SpecWorld, c: MacroCoord): string {
  const roads = roadLookup(w.state);
  const els = roadBodyElements(roadCellShape(roads, roads(c.x, c.y)!), { x: 0, y: 0, w: 1, h: 1 });
  const ends = new Set(els.flatMap((e) => [e.a, e.b]).map(([u, v]) => `${Math.round(u * 100) / 100},${Math.round(v * 100) / 100}`));
  const point: Record<CornerPos, string> = { TL: '0,0', TR: '1,0', BL: '0,1', BR: '1,1' };
  const cut = CORNER_POS.filter((p) => !ends.has(point[p]));
  if (cut.length === 0) return 'whole';
  return `${cut.join('+')} ${els.some((e) => e.kind === 'arc') ? 'round' : 'straight'}`;
}

/** A road tile on open ground, joined on each side of `joins` to one more tile, and the shapes
 *  `presses` presses of the corner tool on it leave, in order. */
function pressRoad(joins: readonly Join[], presses: number): string[] {
  const w = world();
  const at = shift(w.openGround(3, 3), 1, 1);
  const pave = brush(w, { contentType: 'road', tileMaterial: ROAD });
  pave.click(at);
  for (const join of joins) pave.click(shift(at, JOINS[join][0], JOINS[join][1]));
  expect(roadShape(w, at), 'a road is laid whole').toBe('whole');
  const tool = new Pointer(w, { tool: ToolType.EdgeCut });
  return Array.from({ length: presses }, () => { tool.click(at); return roadShape(w, at); });
}

/** The side a quarter turn clockwise carries each side to. */
const NEXT_SIDE: Record<Join, Join> = { W: 'N', N: 'E', E: 'S', S: 'W' };

/** A stroke of `cells` (relative to open ground) of the road surface under Auto Trim `mode`, as one
 *  rectangle between its two cells or freehand through them, and each tile's shape after it, row by row. */
function strokeShapes(mode: 'round' | 'rect', cells: readonly (readonly [number, number])[], rectangle: boolean): string[][] {
  const w = world();
  const at = shift(w.openGround(8, 8), 2, 2);
  const to = (c: readonly [number, number]): MacroCoord => shift(at, c[0], c[1]);
  const pave = brush(w, { contentType: 'road', tileMaterial: ROAD, autoEdgeCut: mode, shape: rectangle ? 'rect' : 'free' });
  pave.drag(...cells.map(to));
  const xs = cells.map((c) => c[0]), ys = cells.map((c) => c[1]);
  const rows: string[][] = [];
  for (let y = Math.min(...ys); y <= Math.max(...ys); y++) {
    const row: string[] = [];
    for (let x = Math.min(...xs); x <= Math.max(...xs); x++) {
      row.push(roadLookup(w.state)(at.x + x, at.y + y) ? roadShape(w, to([x, y])) : '-');
    }
    rows.push(row);
  }
  return rows;
}

describe('corner cuts', () => {
  for (const join of ['W', 'N', 'E', 'S'] as const) {
    spec('EDIT-103', `a road joined on its ${join} alone cuts its far right corner round, then its far left, and comes back whole`, () => {
      const cycle = WEST_END_CYCLE.map((shape) => turned(shape, TURNS[join]));
      expect(pressRoad([join], 6)).toEqual([...cycle, 'whole', ...cycle, 'whole']);
    });

    spec('EDIT-103', `a road joined on its ${join} and the next side round cuts its outer corner round, then straight, and comes back whole`, () => {
      const cycle = WEST_NORTH_CYCLE.map((shape) => turned(shape, TURNS[join]));
      expect(pressRoad([join, NEXT_SIDE[join]], 6)).toEqual([...cycle, 'whole', ...cycle, 'whole']);
    });
  }

  spec('EDIT-103', 'a road standing alone takes no cut: a press changes nothing and leaves no undo step', () => {
    const w = world();
    const at = shift(w.openGround(3, 3), 1, 1);
    brush(w, { contentType: 'road', tileMaterial: ROAD }).click(at);
    const before = w.fingerprint();
    const tool = new Pointer(w, { tool: ToolType.EdgeCut });
    for (let i = 0; i < 4; i++) tool.click(at);
    expect(roadShape(w, at)).toBe('whole');
    expect(w.fingerprint()).toBe(before);
    expect(w.undo(), 'the step undone is the tile itself').toBe(true);
    expect(roadLookup(w.state)(at.x, at.y)).toBeNull();
  });

  spec('EDIT-103', 'a road joined on opposite sides or on three takes no cut', () => {
    for (const joins of [['W', 'E'], ['N', 'S'], ['W', 'N', 'E'], ['W', 'N', 'E', 'S']] as const) {
      expect(pressRoad(joins, 3), joins.join('+')).toEqual(['whole', 'whole', 'whole']);
    }
  });

  spec('EDIT-103', 'each press of the corner tool on a road is one undo step', () => {
    const w = world();
    const at = shift(w.openGround(3, 3), 1, 1);
    const pave = brush(w, { contentType: 'road', tileMaterial: ROAD });
    pave.click(at);
    pave.click(shift(at, -1, 0));
    const tool = new Pointer(w, { tool: ToolType.EdgeCut });
    tool.click(at);
    tool.click(at);
    expect(roadShape(w, at)).toBe('TR round');
    w.undo();
    expect(roadShape(w, at)).toBe('BR round');
    w.undo();
    expect(roadShape(w, at)).toBe('whole');
  });

  spec('EDIT-103', 'a surface the game always draws whole takes no cut, by the corner tool or by Auto Trim', () => {
    for (const surface of CHECKERS) {
      const w = world();
      const at = shift(w.openGround(6, 6), 1, 1);
      // An L of three laid under Auto Trim Round, then the corner tool on its corner tile and on an end.
      brush(w, { contentType: 'road', tileMaterial: surface, autoEdgeCut: 'round', shape: 'free' }).drag(at, shift(at, 0, 1), shift(at, 1, 1));
      const tiles = [at, shift(at, 0, 1), shift(at, 1, 1)];
      expect(tiles.map((c) => roadShape(w, c)), `${surface}: laid under Auto Trim`).toEqual(['whole', 'whole', 'whole']);
      const before = w.fingerprint();
      const tool = new Pointer(w, { tool: ToolType.EdgeCut });
      for (const c of tiles) { tool.click(c); tool.click(c); }
      expect(w.fingerprint(), `${surface}: pressed`).toBe(before);
    }
    expect(CHECKERS.length, 'the four board paths').toBe(4);
  });

  spec('EDIT-16', 'the corner tool cycles a free corner through square, bevel and round and back', () => {
    const w = world();
    const block = w.openGround(3, 3);
    plateau(w, block, 1, 1, 1);
    const tool = cornerTool(w);
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) { tool.clickSE(block); seen.push(look(cornerOf(w, block, SE))); }
    expect(new Set(seen)).toEqual(new Set(['bevel', 'round', 'square']));
    expect(seen[2]).toBe('square');
    expect(terrainCell(w, block)?.elevation, 'the block itself stays').toBe(1);
  });

  spec('EDIT-16', 'the corners meeting at one junction cycle independently of each other', () => {
    const w = world();
    const a = w.openGround(4, 4);
    const b = shift(a, 1, 1);
    plateau(w, a, 1, 1, 1);
    plateau(w, b, 1, 1, 1);
    const tool = cornerTool(w);
    const pairs = new Set<string>();
    for (let i = 0; i < 9; i++) {
      tool.clickSE(a);
      pairs.add(`${look(cornerOf(w, a, SE))}/${look(cornerOf(w, b, NW))}`);
    }
    expect(pairs.size).toBe(9);
    expect(pairs.has('square/square')).toBe(true);
  });

  spec('EDIT-16', 'a mountain capping a waterfall cuts its corner away from the water and keeps the corner at the lip', () => {
    const w = world();
    const at = w.openGround(3, 2);
    const cap = shift(at, 0, 1);
    const fall = shift(at, 1, 1);
    expect(w.stroke([...rect(at, 3, 1), cap, shift(at, 2, 1)], TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.stroke([fall], TerrainType.Water, 1).ok).toBe(true);
    const tool = cornerTool(w);
    tool.clickSE(shift(cap, -1, 0));
    expect(look(cornerOf(w, cap, SW))).toBe('round');
    const before = w.fingerprint();
    tool.clickSE(cap);
    expect(w.fingerprint(), 'the corner beside the falling water stays square').toBe(before);
  });

  spec('EDIT-16', 'water falling off a mountain\'s edge cuts its inner corners like a pond\'s and keeps its corners at the lip', () => {
    const w = world();
    const at = w.openGround(8, 3);
    expect(w.stroke(rect(at, 8, 3), TerrainType.Mountain, 1).ok).toBe(true);
    const left = shift(at, 3, 2), right = shift(at, 4, 2);
    brush(w, { contentType: 'water', shape: 'line' }).drag(left, right);
    expect([w.terrainAt(left), w.terrainAt(right)]).toEqual([{ type: TerrainType.Water, elevation: 1 }, { type: TerrainType.Water, elevation: 1 }]);
    const tool = cornerTool(w);
    // The inner corners: the left cell's north-west and the right cell's north-east.
    const seen: string[] = [];
    for (let i = 0; i < 3; i++) { tool.clickSE(shift(left, -1, -1)); seen.push(look(cornerOf(w, left, NW))); }
    expect(seen).toEqual(['round', 'bevel', 'square']);
    tool.clickSE(shift(right, 0, -1));
    expect(look(cornerOf(w, right, NE))).toBe('round');
    const before = w.fingerprint();
    // The corners at the lip, and the point between the two water cells at the back wall.
    for (const lip of [shift(left, -1, 0), right, shift(left, 0, -1)]) tool.clickSE(lip);
    expect(w.fingerprint(), 'the lip and the back wall between the cells stay as they were').toBe(before);
    expect(w.sandbox.kit.registry.validatePostStroke(w.state), 'the fall still stands within the rules').toEqual([]);
  });

  spec('EDIT-16', 'a pond corner cut inside a mountain is squared where an edit makes it the lip of a fall', () => {
    const w = world();
    const at = w.openGround(8, 4);
    expect(w.stroke(rect(at, 8, 4), TerrainType.Mountain, 1).ok).toBe(true);
    const pond = shift(at, 3, 2);
    brush(w, { contentType: 'water' }).click(pond);
    const tool = cornerTool(w);
    // All four corners of the one-cell pond, cut round.
    for (const c of [shift(pond, -1, -1), shift(pond, 0, -1), shift(pond, -1, 0), pond]) tool.clickSE(c);
    expect([NW, NE, SW, SE].map((i) => look(cornerOf(w, pond, i)))).toEqual(['round', 'round', 'round', 'round']);
    // The row below the pond erased: the pond now falls off the mountain's edge.
    new Pointer(w, { tool: ToolType.Eraser, shape: 'rect' }).drag(shift(at, 0, 3), shift(at, 7, 3));
    expect(w.terrainAt(shift(pond, 0, 1)), 'the ground below the pond').toBeNull();
    expect([NW, NE, SW, SE].map((i) => look(cornerOf(w, pond, i))), 'the lip squared, the inner corners kept').toEqual(['round', 'round', 'square', 'square']);
  });

  spec('EDIT-16', 'a corner joined along an edge to the same terrain at the same height cannot be cut', () => {
    const w = world();
    const at = w.openGround(4, 3);
    plateau(w, at, 2, 1, 1);
    const before = w.fingerprint();
    cornerTool(w).clickSE(shift(at, 0, -1));
    expect(w.fingerprint()).toBe(before);
    expect(w.undo(), 'and leaves no undo step').toBe(true);
    expect(w.terrainAt(at), 'the step undone was the block itself').toBeNull();
  });

  spec('EDIT-16', 'the ground between two ponds touching at a corner cannot be cut, while an islet\'s corner can', () => {
    const w = world();
    const at = w.openGround(5, 5);
    const gap = shift(at, 1, 1);
    expect(w.stroke([shift(gap, 1, 0)], TerrainType.Water, 0).ok).toBe(true);
    expect(w.stroke([shift(gap, 0, 1)], TerrainType.Water, 0).ok).toBe(true);
    // A click there may round a pond's own corner; the ground on either side of the meeting stays square.
    const tool = cornerTool(w);
    for (let i = 0; i < 3; i++) {
      tool.clickSE(gap);
      expect(cornerOf(w, gap, SE), `click ${i + 1}: the ground corner between the ponds`).toBe('square');
      expect(cornerOf(w, shift(gap, 1, 1), NW), `click ${i + 1}: the ground corner across the meeting`).toBe('square');
    }

    const islet = shift(at, 2, 2);
    const ring = rect(shift(islet, -1, -1), 3, 3).filter((c) => c.x !== islet.x || c.y !== islet.y);
    const isle = world();
    isle.openGround(5, 5);
    expect(isle.stroke(ring, TerrainType.Water, 0).ok).toBe(true);
    cornerTool(isle).clickSE(islet);
    expect(cornerOf(isle, islet, SE), 'the islet\'s corner into the water is cut').not.toBe('square');
  });

  spec('EDIT-17', 'a click in an L-shaped notch rounds it with a fillet as high as the walls, and cycling it away restores the cell', () => {
    const w = world();
    const at = w.openGround(4, 4);
    plateau(w, at, 2, 1, 2);
    plateau(w, shift(at, 0, 1), 1, 1, 2);
    const notch = shift(at, 1, 1);
    const before = w.fingerprint();
    const tool = cornerTool(w);
    tool.clickSE(at);
    expect(look(cornerOf(w, notch, NW))).toBe('round');
    expect(terrainCell(w, notch)?.elevation, 'the fillet rises to the walls').toBe(2);
    tool.clickSE(at);
    tool.clickSE(at);
    expect(w.fingerprint()).toBe(before);
  });

  spec('EDIT-17', 'a round fillet hugs its corner: it stands beside the walls and leaves the middle of its quarter cell open', () => {
    const w = world();
    const at = w.openGround(4, 4);
    plateau(w, at, 2, 1, 2);
    plateau(w, shift(at, 0, 1), 1, 1, 2);
    const notch = shift(at, 1, 1);
    cornerTool(w).clickSE(at);
    expect(look(cornerOf(w, notch, NW))).toBe('round');
    // The quarter circle runs a half cell from the quarter's far corner, 0.146 of a cell from each wall at its middle.
    expect(drawnTopAt(w, notch, 0.12, 0.12), 'next to the corner').toBeCloseTo(layerToY(2));
    expect(drawnTopAt(w, notch, 0.02, 0.3), 'along the wall').toBeCloseTo(layerToY(2));
    expect(drawnTopAt(w, notch, 0.17, 0.17), 'just past the curve').toBeNull();
    expect(drawnTopAt(w, notch, 0.25, 0.25), 'the middle of the quarter').toBeNull();
  });

  spec('EDIT-18', 'cut corners take no support away: a block they surround rises exactly as high', () => {
    const peak = (cut: boolean) => {
      const w = world();
      const at = w.openGround(3, 3);
      plateau(w, at, 3, 3, 1);
      if (cut) {
        const tool = cornerTool(w);
        for (const c of [shift(at, -1, -1), shift(at, 2, -1), shift(at, -1, 2), shift(at, 2, 2)]) tool.clickSE(c);
        expect(look(cornerOf(w, at, NW))).toBe('round');
      }
      for (let i = 0; i < 4; i++) brush(w).click(shift(at, 1, 1));
      return w.terrainAt(shift(at, 1, 1))?.elevation;
    };
    const cut = peak(true);
    expect(cut).toBe(4);
    expect(cut).toBe(peak(false));
  });

  spec('EDIT-18', 'a fillet adds no support: a notch it rounds still holds nothing up', () => {
    const peak = (notch: 'empty' | 'fillet' | 'block') => {
      const w = world();
      const at = w.openGround(3, 3);
      const centre = shift(at, 1, 1);
      plateau(w, at, 3, 2, 1);
      plateau(w, shift(at, 0, 2), 2, 1, 1);
      if (notch === 'fillet') {
        cornerTool(w).clickSE(centre);
        expect(terrainCell(w, shift(at, 2, 2))?.patchOnly).toBe(true);
      }
      if (notch === 'block') plateau(w, shift(at, 2, 2), 1, 1, 1);
      for (let i = 0; i < 4; i++) brush(w).click(centre);
      return w.terrainAt(centre)?.elevation;
    };
    expect(peak('block')).toBe(4);
    expect(peak('empty')).toBe(3);
    expect(peak('fillet')).toBe(peak('empty'));
  });

  spec('EDIT-18', 'an object stands on a cut block at the height it stands on the square one', () => {
    const footing = (cut: boolean) => {
      const w = world();
      const at = w.openGround(3, 3);
      plateau(w, at, 3, 3, 1);
      if (cut) cornerTool(w).clickSE(shift(at, -1, -1));
      return placeItem(w, 'tree-apple', at)?.elevation;
    };
    expect(footing(false)).toBe(1);
    expect(footing(true)).toBe(footing(false));
  });

  spec('EDIT-19', 'with Auto Trim on, a stroke cuts the corners it left exposed inside its own undo step', () => {
    for (const mode of ['round', 'rect'] as const) {
      const w = world();
      const at = w.openGround(3, 3);
      const before = w.fingerprint();
      brush(w, { autoEdgeCut: mode, shape: 'rect' }).drag(at, shift(at, 2, 2));
      const corners = [cornerOf(w, at, 0), cornerOf(w, shift(at, 2, 0), 1), cornerOf(w, shift(at, 0, 2), 2), cornerOf(w, shift(at, 2, 2), 3)];
      expect(corners.map(look), mode).toEqual(Array(4).fill(mode === 'round' ? 'round' : 'bevel'));
      expect(cornerOf(w, shift(at, 1, 0), 0), 'an edge joined to its neighbour stays square').toBe('square');
      w.undo();
      expect(w.fingerprint(), `${mode}: one undo takes the stroke and its cuts`).toBe(before);
    }
  });

  spec('EDIT-19', 'Auto Trim fills a notch the stroke formed', () => {
    const w = world();
    const at = w.openGround(3, 3);
    plateau(w, at, 2, 1, 1);
    brush(w, { autoEdgeCut: 'round' }).click(shift(at, 0, 1));
    expect(terrainCell(w, shift(at, 1, 1))?.patchOnly, 'the notch holds a fillet').toBe(true);
  });

  spec('EDIT-19', 'Auto Trim leaves a corner the stroke did not touch, and every cut it made can be changed by hand', () => {
    const w = world();
    const at = w.openGround(10, 3);
    plateau(w, at, 1, 1, 1);
    const away = shift(at, 6, 0);
    brush(w, { autoEdgeCut: 'round' }).click(away);
    expect(cornerOf(w, at, SE), 'the far block keeps its square corner').toBe('square');
    expect(look(cornerOf(w, away, SE))).toBe('round');
    cornerTool(w).clickSE(away);
    expect(look(cornerOf(w, away, SE)), 'the corner tool moves it on').toBe('bevel');
  });

  spec('EDIT-19', 'Auto Trim leaves the tiles of another road surface as they were, at the stroke\'s end and beside it', () => {
    for (const mode of ['round', 'rect'] as const) {
      const w = world();
      const at = w.openGround(8, 4);
      const pave = (material: string, autoEdgeCut: 'off' | 'round' | 'rect') =>
        brush(w, { contentType: 'road', shape: 'line', tileMaterial: material, autoEdgeCut });
      const line = [1, 2, 3].map((dx) => shift(at, dx, 1));
      pave(ROAD, 'off').drag(line[0]!, line[2]!);
      expect(line.map((c) => roadShape(w, c)), 'laid with Auto Trim off').toEqual(['whole', 'whole', 'whole']);
      pave(OTHER_ROAD, mode).drag(shift(at, 4, 1), shift(at, 6, 1));
      expect(line.map((c) => roadShape(w, c)), `${mode}: a stroke continuing the line`).toEqual(['whole', 'whole', 'whole']);
      pave(OTHER_ROAD, mode).drag(shift(at, 1, 2), shift(at, 3, 2));
      expect(line.map((c) => roadShape(w, c)), `${mode}: a stroke lying beside the line`).toEqual(['whole', 'whole', 'whole']);
      pave(OTHER_ROAD, mode).drag(line[1]!, line[1]!);
      expect([line[0]!, line[2]!].map((c) => roadShape(w, c)), `${mode}: a stroke replacing the line's middle tile`).toEqual(['whole', 'whole']);
    }
  });

  spec('EDIT-19', 'Auto Trim cuts a road tile outside the stroke only where the stroke made it a corner tile', () => {
    const beside = (stroke: MacroCoord): string => {
      const w = world();
      const at = w.openGround(5, 5);
      const pave = (autoEdgeCut: 'off' | 'round') => brush(w, { contentType: 'road', tileMaterial: ROAD, autoEdgeCut });
      pave('off').click(shift(at, 1, 1));
      pave('off').click(shift(at, 1, 2));
      pave('round').click(shift(at, stroke.x, stroke.y));
      return roadShape(w, shift(at, 1, 1));
    };
    expect(beside({ x: 2, y: 0 }), 'a tile the stroke touches only at a corner').toBe('whole');
    expect(beside({ x: 2, y: 1 }), 'a tile the stroke joined on a second, adjacent side').toBe('TL round');
  });

  spec('EDIT-19', 'the road eraser with Auto Trim cuts the corner tile it leaves and no tile of another surface', () => {
    const w = world();
    const at = w.openGround(7, 5);
    const pave = (material: string) => brush(w, { contentType: 'road', shape: 'line', tileMaterial: material, autoEdgeCut: 'off' });
    pave(ROAD).drag(shift(at, 1, 1), shift(at, 3, 1));
    pave(ROAD).click(shift(at, 2, 2));
    pave(OTHER_ROAD).drag(shift(at, 1, 0), shift(at, 3, 0));
    eraser(w, { contentType: 'road', tileMaterial: ROAD, autoEdgeCut: 'round' }).click(shift(at, 3, 1));
    expect(roadShape(w, shift(at, 2, 1)), 'the junction tile the erasure left a corner tile').toBe('TR round');
    expect(roadShape(w, shift(at, 1, 1)), 'an end stays whole').toBe('whole');
    expect([1, 2, 3].map((dx) => roadShape(w, shift(at, dx, 0))), 'the other surface beside them').toEqual(['whole', 'whole', 'whole']);
  });

  spec('EDIT-19', 'Auto Trim on a road cuts corner tiles alone, round or straight, and leaves a lone tile and every end whole', () => {
    const W = 'whole';
    for (const [mode, kind] of [['round', 'round'], ['rect', 'straight']] as const) {
      expect(strokeShapes(mode, [[0, 0], [0, 0]], true), `${mode}: one cell`).toEqual([[W]]);
      expect(strokeShapes(mode, [[0, 0], [1, 0]], true), `${mode}: 1 by 2`).toEqual([[W, W]]);
      expect(strokeShapes(mode, [[0, 0], [3, 0]], true), `${mode}: 1 by 4`).toEqual([[W, W, W, W]]);
      expect(strokeShapes(mode, [[0, 0], [0, 3]], true), `${mode}: four tall`).toEqual([[W], [W], [W], [W]]);
      expect(strokeShapes(mode, [[0, 0], [1, 1]], true), `${mode}: 2 by 2`).toEqual([[`TL ${kind}`, `TR ${kind}`], [`BL ${kind}`, `BR ${kind}`]]);
      expect(strokeShapes(mode, [[0, 0], [0, 1], [1, 1]], false), `${mode}: an L of three`).toEqual([[W, '-'], [`BL ${kind}`, W]]);
      expect(strokeShapes(mode, [[0, 0], [3, 2]], true), `${mode}: a filled area`).toEqual([
        [`TL ${kind}`, W, W, `TR ${kind}`],
        [W, W, W, W],
        [`BL ${kind}`, W, W, `BR ${kind}`],
      ]);
    }
  });

  spec('EDIT-20', 'an edit that leaves a cut corner unable to stand squares it in the same step, and undo brings the cut back', () => {
    const w = world();
    const at = w.openGround(4, 3);
    plateau(w, at, 1, 1, 1);
    cornerTool(w).clickSE(at);
    expect(look(cornerOf(w, at, SE))).toBe('round');
    const cut = w.fingerprint();
    brush(w).click(shift(at, 1, 0));
    expect(cornerOf(w, at, SE), 'joined along its edge, the cut is squared').toBe('square');
    expect(w.terrainAt(shift(at, 1, 0))).toEqual({ type: TerrainType.Mountain, elevation: 1 });
    w.undo();
    expect(w.fingerprint()).toBe(cut);
  });

  spec('EDIT-20', 'a fillet whose walls an edit takes away is removed with the edit', () => {
    const w = world();
    const at = w.openGround(4, 4);
    plateau(w, at, 2, 1, 1);
    plateau(w, shift(at, 0, 1), 1, 1, 1);
    cornerTool(w).clickSE(at);
    const notch = shift(at, 1, 1);
    expect(terrainCell(w, notch)?.patchOnly).toBe(true);
    const filleted = w.fingerprint();
    new Pointer(w, { tool: ToolType.Eraser }).click(shift(at, 0, 1));
    expect(terrainCell(w, notch), 'no wall left to wrap, no fillet').toBeNull();
    w.undo();
    expect(w.fingerprint()).toBe(filleted);
  });
});
