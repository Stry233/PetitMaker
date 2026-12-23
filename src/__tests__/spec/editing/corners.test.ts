/** Corner cuts: the corner tool's cycle, fillets in notches, Auto Trim and the repairs an edit owes. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { rect, TerrainType, world, type SpecWorld } from '../_world';
import { brush, placeItem, plateau, Pointer, terrainCell } from './_editing';
import { ToolType } from '../../../state/editing/vocabulary';
import type { MacroCoord } from '../../../core/model/types';
import { CORNER_POS, type CornerPos } from '../../../core/model/corners';
import { roadCellShape } from '../../../core/domain/edge-cut/road-cut-states';
import { roadLookup } from '../../../state/objects/object-index';
import { roadBodyElements } from '../../../view/shared/road/shape';

const shift = (c: MacroCoord, dx: number, dy: number): MacroCoord => ({ x: c.x + dx, y: c.y + dy });
const SE = 3, SW = 2, NW = 0;

/** The corner tool, clicked at the corner where terrain cell `c`'s south-east corner lies. */
const cornerTool = (w: SpecWorld) => {
  const p = new Pointer(w, { tool: ToolType.EdgeCut });
  return { clickSE: (c: MacroCoord) => p.click(c) };
};

const cornerOf = (w: SpecWorld, c: MacroCoord, i: number): string => terrainCell(w, c)?.corners?.[i] ?? 'square';
const look = (trim: string): string => (trim.startsWith('tri') ? 'bevel' : trim === 'fan' ? 'round' : trim);

const ROAD = 'path-overgrown-dirt';
/** The side a road tile is joined on, by the cell its one neighbour stands in. */
const JOINS = { W: [-1, 0], N: [0, -1], E: [1, 0], S: [0, 1] } as const;
type Join = keyof typeof JOINS;
/** The quarter turns clockwise that carry a road joined on its west onto one joined on each side. */
const TURNS: Record<Join, number> = { W: 0, N: 1, E: 2, S: 3 };
/** The corner a quarter turn clockwise carries each corner to. */
const CLOCKWISE: Record<CornerPos, CornerPos> = { TL: 'TR', TR: 'BR', BR: 'BL', BL: 'TL' };
/** The presses' shapes on a road joined on its west, in order: its far end is the east side. */
const WEST_CYCLE = ['BR round', 'TR round'];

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
  return `${cut.join('+')} ${els.some((e) => e.kind === 'arc') ? 'round' : cut.length === 2 ? 'wedge' : 'straight'}`;
}

/** A road tile on open ground, joined on `join` to one more tile or standing alone, and the shapes
 *  `presses` presses of the corner tool on it leave, in order. */
function pressRoad(join: Join | null, presses: number, extra: readonly [number, number][] = []): string[] {
  const w = world();
  const at = shift(w.openGround(5, 5), 2, 2);
  const pave = brush(w, { contentType: 'road', tileMaterial: ROAD });
  pave.click(at);
  if (join) pave.click(shift(at, JOINS[join][0], JOINS[join][1]));
  for (const [dx, dy] of extra) pave.click(shift(at, dx, dy));
  expect(roadShape(w, at), 'a road is laid whole').toBe('whole');
  const tool = new Pointer(w, { tool: ToolType.EdgeCut });
  return Array.from({ length: presses }, () => { tool.click(at); return roadShape(w, at); });
}

describe('corner cuts', () => {
  for (const join of ['W', 'N', 'E', 'S'] as const) {
    spec('EDIT-103', `a road joined on its ${join} cycles its far corners in one order, turned with the road, and comes back whole`, () => {
      const cycle = WEST_CYCLE.map((shape) => turned(shape, TURNS[join]));
      expect(pressRoad(join, 6)).toEqual([...cycle, 'whole', ...cycle, 'whole']);
      const [dx, dy] = JOINS[join];
      expect(pressRoad(join, 3, [[2 * dx, 2 * dy]])).toEqual([...cycle, 'whole']);
    });
  }

  spec('EDIT-103', 'a bend cycles a rounded corner, a straight corner and whole', () => {
    expect(pressRoad('W', 3, [[0, -1]])).toEqual(['BR round', 'BR straight', 'whole']);
  });

  spec('EDIT-103', 'opposite, three and four joined sides stay whole', () => {
    for (const extra of [[[1, 0]], [[0, -1], [1, 0]], [[0, -1], [1, 0], [0, 1]]] as [number, number][][]) {
      expect(pressRoad('W', 3, extra)).toEqual(['whole', 'whole', 'whole']);
    }
  });

  spec('EDIT-103', 'a road standing alone stays whole when pressed', () => {
    expect(pressRoad(null, 4)).toEqual(['whole', 'whole', 'whole', 'whole']);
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
