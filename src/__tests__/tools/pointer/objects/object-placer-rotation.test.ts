// The object placer's ghost and click: the rotate shortcuts turn an armed item's pending placement
// (the ghost and its validity follow, placements keep that rotation until the armed item changes, a
// selection wins); bridges and ramps land on their span; half-step items snap to half cells; and a
// building over a road replaces it in one undo step.
import { describe, it, expect, beforeEach } from 'vitest';
import { ObjectPlacerTool } from '../../../../tools/pointer/objects/object-placer';
import { CommandType, TerrainType, type MacroCoord, type PlaceObjectCommand } from '../../../../core/model/types';
import { ToolType } from '../../../../state/editing/vocabulary';
import { ItemCategory } from '../../../../config/catalog/categories';
import { CellZone } from '../../../../core/game/zones';
import { hasHalfStep, snapsOwnPlacement } from '../../../../state/objects/object-geometry';
import { placementOverlapRule } from '../../../../rules/placement/placement-overlap';
import { HEADLESS_OVERLAY } from '../../../../tools/pointer/manager/host';
import { makeState, setTerrain, setZone, makeExecutor } from '../../../_support/map-state';
import { makeToolCtx, objectsByCatalog, placementHover } from '../../../_support/tool-ctx';
import { __setCatalogItem, getCatalogItem } from '../../../../state/catalog/catalog';
import { useEditorStore } from '../../../../state/store';
import { COMMAND_BY_ID } from '../../../../editor/commands/commands';
import { cell, point } from '../../../_support/grid';
import { resetStore, armedEditMode } from '../../../_support/store';

beforeEach(resetStore);

const m = (x: number, y: number): MacroCoord => ({ x, y });
const exec = (s: any) => makeExecutor(s);
const noopCtx = { toggleMenu: () => {} };

// Rotatable, with the flat trait, and at least three cells wider than deep (the strip case needs it). No shipped house is that long since
// they took the game's 5 by 4, so a test-only one keeps the player's house's traits at 7 by 4.
const HOUSE = 'test-long-house';
__setCatalogItem({ ...getCatalogItem('building-myhouse')!, id: HOUSE, width: 7, height: 4 });
const { width: W, height: H } = getCatalogItem(HOUSE)!;

function reset(): void {
  useEditorStore.setState({
    gridState: null, commandExecutor: null, placementRotation: 0, selection: [],
    ...armedEditMode({ item: null, tool: ToolType.ObjectPlacer }),
  });
}

function arm(id: string): void {
  useEditorStore.setState({ placementRotation: 0, selection: [], ...armedEditMode({ item: id, tool: ToolType.ObjectPlacer }) });
}

describe('ObjectPlacerTool: rotating the ghost before placement', () => {
  it('[EDIT-31] the rotate shortcut turns the pending rotation, and the ghost footprint swaps with it', () => {
    arm(HOUSE);
    try {
      const state = makeState(30, 30);
      const ctx = makeToolCtx(state, exec(state));

      const before = placementHover(HOUSE, m(10, 10), ctx, useEditorStore.getState().placementRotation)!;
      expect(before.rotation).toBe(0);
      const beforeW = Math.max(...before.cells.map((c) => c.x)) - Math.min(...before.cells.map((c) => c.x)) + 1;
      const beforeH = Math.max(...before.cells.map((c) => c.y)) - Math.min(...before.cells.map((c) => c.y)) + 1;
      expect([beforeW, beforeH]).toEqual([W, H]);

      COMMAND_BY_ID.get('selection.rotate_cw')!.run(noopCtx);
      expect(useEditorStore.getState().placementRotation).toBe(90);

      const after = placementHover(HOUSE, m(10, 10), ctx, useEditorStore.getState().placementRotation)!;
      expect(after.rotation).toBe(90);
      const afterW = Math.max(...after.cells.map((c) => c.x)) - Math.min(...after.cells.map((c) => c.x)) + 1;
      const afterH = Math.max(...after.cells.map((c) => c.y)) - Math.min(...after.cells.map((c) => c.y)) + 1;
      expect([afterW, afterH]).toEqual([H, W]);
    } finally {
      reset();
    }
  });

  it('a rotation that makes a placement illegal shows invalid before the click', () => {
    arm(HOUSE);
    try {
      // The flat-trait sweep (V-PLACE-TRAIT) reaches y = 10 + H unrotated and y = 10 + W rotated 90.
      // A strip at y = 10 + H + 3 is outside the first, past the door's rise depth (V-PLACE-DOOR),
      // and inside the second.
      const stripY = 10 + H + 3;
      expect(stripY).toBeLessThanOrEqual(10 + W);
      const state = makeState(30, 30);
      for (let x = 10; x <= 10 + H; x++) setTerrain(state, x, stripY, TerrainType.Mountain, 1);
      const ctx = makeToolCtx(state, exec(state));

      // The pointer holds the footprint's centre cell (EDIT-51), so both footprints start at (10, 10).
      const held = (w: number, h: number) => m(10 + Math.floor((w - 1) / 2), 10 + Math.floor((h - 1) / 2));
      const flat = placementHover(HOUSE, held(W, H), ctx, 0)!;
      expect(flat.cells[0]).toEqual(m(10, 10));
      expect(flat.valid, 'unrotated: the raised strip is outside the flat-check sweep').toBe(true);

      const turned = placementHover(HOUSE, held(H, W), ctx, 90)!;
      expect(turned.cells[0]).toEqual(m(10, 10));
      expect(turned.valid, 'rotated 90: the sweep now reaches the raised strip').toBe(false);
    } finally {
      reset();
    }
  });

  it('a placement lands at the pending rotation', () => {
    arm(HOUSE);
    try {
      const state = makeState(30, 30);
      const ex = exec(state);
      const ctx = makeToolCtx(state, ex, 1, { armedItem: HOUSE, placementRotation: 90 });

      new ObjectPlacerTool().onPointerDown(cell(m(10, 10)), point(m(10, 10)), ctx);

      const placed = objectsByCatalog(state, HOUSE);
      expect(placed).toHaveLength(1);
      expect(placed[0]!.rotation).toBe(90);
    } finally {
      reset();
    }
  });

  it('[EDIT-31] the rotation persists across consecutive placements, and resets when the armed item changes', () => {
    // Unlike `HOUSE`, the stall has no `maxCount`, so it can land twice.
    const STALL = 'other-medium-trading-rack';
    arm(STALL);
    try {
      const state = makeState(40, 40);
      const ex = exec(state);
      useEditorStore.setState({ placementRotation: 90 });
      const ctx = makeToolCtx(state, ex, 1, { armedItem: STALL, placementRotation: 90 });

      new ObjectPlacerTool().onPointerDown(cell(m(5, 5)), point(m(5, 5)), ctx);
      expect(useEditorStore.getState().placementRotation).toBe(90);
      new ObjectPlacerTool().onPointerDown(cell(m(25, 25)), point(m(25, 25)), ctx);

      const placed = objectsByCatalog(state, STALL);
      expect(placed).toHaveLength(2);
      expect(placed.every((o) => o.rotation === 90)).toBe(true);

      // Through `setEditMode`, the real re-pick path; `arm()` would set 0 regardless.
      useEditorStore.getState().setEditMode({ mode: 'object', arm: { kind: 'item', itemId: HOUSE } });
      expect(useEditorStore.getState().placementRotation).toBe(0);
    } finally {
      reset();
    }
  });

  it('a non-rotatable item ignores the shortcut entirely (no state change)', () => {
    arm('tree-apple'); // not rotatable
    try {
      COMMAND_BY_ID.get('selection.rotate_cw')!.run(noopCtx);
      expect(useEditorStore.getState().placementRotation).toBe(0);
      COMMAND_BY_ID.get('selection.rotate_ccw')!.run(noopCtx);
      expect(useEditorStore.getState().placementRotation).toBe(0);
    } finally {
      reset();
    }
  });

  it('precedence: a non-empty selection turns the SELECTED object, not the armed ghost', () => {
    const state = makeState(20, 20);
    const ex = exec(state);
    const obj = {
      id: 'sel-1', catalogId: HOUSE, position: { x: 5, y: 5 }, rotation: 0 as const,
      elevation: 0,
    };
    state.objects.set(obj.id, obj);
    useEditorStore.setState({ gridState: state, commandExecutor: ex, // an item is also armed
      placementRotation: 0, selection: [{ kind: 'object', id: obj.id }], ...armedEditMode({
        item: 'other-medium-trading-rack', tool: ToolType.ObjectPlacer,
      }) });
    try {
      COMMAND_BY_ID.get('selection.rotate_cw')!.run(noopCtx);
      expect(state.objects.get(obj.id)?.rotation, 'the selected object turned').toBe(90);
      expect(useEditorStore.getState().placementRotation, 'the ghost did not').toBe(0);
    } finally {
      reset();
    }
  });
});

describe('ObjectPlacerTool bridge and ramp placement', () => {
  it('places a bridge across a painted water river', () => {
    const S = 24; const state = makeState(S, S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) setZone(state, x, y, CellZone.Grass);
    for (let y = 2; y < S - 2; y++) for (const x of [10, 11, 12]) setTerrain(state, x, y, TerrainType.Water, 1); // 3-wide river, ground banks
    const ex = exec(state);
    new ObjectPlacerTool().onPointerDown(cell(m(11, 11)), point(m(11, 11)), makeToolCtx(state, ex, 1, { armedItem: 'bridge-teak' })); // width 2, waterSpan 3-6
    expect(objectsByCatalog(state, 'bridge-teak').length, 'bridge placed across the river').toBe(1);
  });

  it('places a ramp up a cliff in every drop direction', () => {
    // a level-1 plateau on one side, ground on the other; the ramp sits on the gap edge.
    const setups = [
      { name: 'top-high', hi: (_x: number, y: number) => y <= 9, at: m(8, 10) },
      { name: 'bottom-high', hi: (_x: number, y: number) => y >= 11, at: m(8, 10) },
      { name: 'left-high', hi: (x: number, _y: number) => x <= 9, at: m(10, 8) },
      { name: 'right-high', hi: (x: number, _y: number) => x >= 11, at: m(10, 8) },
    ];
    for (const s of setups) {
      const S = 20; const state = makeState(S, S);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        setZone(state, x, y, CellZone.Grass);
        if (s.hi(x, y)) setTerrain(state, x, y, TerrainType.Mountain, 1);
      }
      const ex = exec(state);
      new ObjectPlacerTool().onPointerDown(cell(s.at), point(s.at), makeToolCtx(state, ex, 1, { armedItem: 'ramp-teak-stair' })); // width 2, height 2, heightDrop 1
      expect(objectsByCatalog(state, 'ramp-teak-stair').length, `ramp placed (${s.name})`).toBe(1);
    }
  });

  // The ramp's bottom support is 2.5 macro blocks, so a 2-block lower terrace is too short: the ramp
  // is rejected and the ghost, which validates through the same rule, reads red. A 3-block one fits.
  it('rejects a ramp on a too-short (2-block) lower terrace — incl. the ghost; accepts a 3-block one', () => {
    const build = (lowLen: number) => {
      const S = 24; const state = makeState(S, S);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        setZone(state, x, y, CellZone.Grass);
        if (x <= 9) setTerrain(state, x, y, TerrainType.Mountain, 2);           // high plateau
        else if (x <= 9 + lowLen) setTerrain(state, x, y, TerrainType.Mountain, 1); // lower terrace (lowLen wide)
        // past x = 9 + lowLen the terrace ends at ground level
      }
      return state;
    };
    const ghostColor = (state: any): unknown => {
      let captured: unknown;
      const ctx = makeToolCtx(state, exec(state), 1, { armedItem: 'ramp-teak-stair' }); // width 2, spanLen 3
      ctx.overlay = { ...HEADLESS_OVERLAY, showGhost: (_cells: MacroCoord[], color: unknown) => { captured = color; } } as any;
      new ObjectPlacerTool().onPointerMove(cell(m(9, 10)), point(m(9, 10)), ctx);
      return captured;
    };

    // 2-block terrace: too short → rule rejects + nothing places + ghost red
    const tooShort = build(2);
    const exS = exec(tooShort);
    new ObjectPlacerTool().onPointerDown(cell(m(9, 10)), point(m(9, 10)), makeToolCtx(tooShort, exS, 1, { armedItem: 'ramp-teak-stair' }));
    expect(objectsByCatalog(tooShort, 'ramp-teak-stair').length, 'no ramp on a 2-block terrace').toBe(0);
    const shortColor = ghostColor(build(2));

    // 3-block terrace: fits → places + ghost green
    const ok = build(3);
    const exOk = exec(ok);
    new ObjectPlacerTool().onPointerDown(cell(m(9, 10)), point(m(9, 10)), makeToolCtx(ok, exOk, 1, { armedItem: 'ramp-teak-stair' }));
    expect(objectsByCatalog(ok, 'ramp-teak-stair').length, 'ramp placed on a 3-block terrace').toBe(1);
    const okColor = ghostColor(build(3));

    expect(shortColor, 'ghost RED on the too-short terrace, GREEN on the good one').not.toBe(okColor);
  });
});

// Half-step snapping: a halfStep item probes and places with its footprint centre on the half-cell
// point nearest `ctx.point`; every other item centres on its whole-cell `coord`.
__setCatalogItem({
  id: 'hs-ux-slab', category: ItemCategory.Facility, name: { en: 'HalfStep UX Slab' },
  width: 1, height: 1, loadValue: 0, rotatable: false, placementMode: 'point',
  traits: [{ type: 'halfStep' }],
});

function grassMap(size = 20) {
  const state = makeState(size, size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) setZone(state, x, y, CellZone.Grass);
  return state;
}

describe('the placement hover: anchor resolution', () => {
  it('a 1x1 halfStep item at pointer 7.8 centres on the nearest half point (8), anchoring at 7.5; a tree takes the whole cell (7)', () => {
    const state = grassMap();
    const ctx = {
      ...makeToolCtx(state, exec(state)),
      point: point({ x: 7.8, y: 5.5 }), // the half-cell point nearest (7.8, 5.5) is (8, 5.5)
    };
    const coord = { x: 7, y: 5 }; // the placement cell holding the pointer

    const half = placementHover('hs-ux-slab', coord, ctx);
    expect(half?.cells[0]).toEqual({ x: 7.5, y: 5 });
    expect(half?.valid).toBe(true);

    const tree = placementHover('tree-apple', coord, ctx);
    expect(tree?.cells[0]).toEqual({ x: 7, y: 5 });
  });

  it('centres a large halfStep item (the station) on the half point nearest the pointer', () => {
    const station = getCatalogItem('facility-station')!;
    expect(hasHalfStep(station) && !snapsOwnPlacement(station), 'the station is a halfStep item that does not snap').toBe(true);
    const state = grassMap(60);
    for (const at of [{ x: 30.2, y: 31.7 }, { x: 29.8, y: 30.1 }]) {
      const ctx = { ...makeToolCtx(state, exec(state)), point: point(at) };
      const plan = placementHover(station.id, { x: Math.floor(at.x), y: Math.floor(at.y) }, ctx)!;
      const anchor = plan.cells[0]!;
      expect({ x: anchor.x + station.width / 2, y: anchor.y + station.height / 2 }, `pointer at ${at.x}, ${at.y}`)
        .toEqual({ x: Math.round(at.x * 2) / 2, y: Math.round(at.y * 2) / 2 });
    }
  });
});

describe('ObjectPlacerTool.onPointerDown: half anchor click', () => {
  it('places a halfStep item centred on the pointer\'s nearest half point, not on the whole cell under it', () => {
    const state = grassMap();
    const executor = exec(state);
    const ctx = {
      ...makeToolCtx(state, executor, 1, { armedItem: 'hs-ux-slab', placementRotation: 0 }),
      point: point({ x: 7.8, y: 5.5 }),
    };
    const tool = new ObjectPlacerTool();
    tool.onPointerDown(cell({ x: 7, y: 5 }), point({ x: 14, y: 10 }), ctx);
    const placed = [...state.objects.values()].find((o) => o.catalogId === 'hs-ux-slab');
    expect(placed?.position).toEqual({ x: 7.5, y: 5 });
  });

  it('places a non-halfStep item at the whole cell, ignoring the pointer half-cell position', () => {
    const state = grassMap();
    const executor = exec(state);
    const ctx = {
      ...makeToolCtx(state, executor, 1, { armedItem: 'tree-apple', placementRotation: 0 }),
      point: point({ x: 7.3, y: 5 }),
    };
    const tool = new ObjectPlacerTool();
    tool.onPointerDown(cell({ x: 7, y: 5 }), point({ x: 14, y: 10 }), ctx);
    const placed = [...state.objects.values()].find((o) => o.catalogId === 'tree-apple');
    expect(placed?.position).toEqual({ x: 7, y: 5 });
  });
});

const addRoad = (state: any, x: number, y: number, id = `road-${x}-${y}`) =>
  state.objects.set(id, { id, catalogId: 'path-overgrown-dirt', position: { x, y }, rotation: 0, elevation: 0 });
const addStall = (state: any, x: number, y: number, id = `blocker-${x}-${y}`) =>
  state.objects.set(id, { id, catalogId: 'other-medium-trading-rack', position: { x, y }, rotation: 0, elevation: 0 });

// A building placed over a road removes the road. The removal is tied to the placement: it happens
// only if the placement is legal, and the two undo together as one step (never leave the road gone with
// no building on top).
describe('ObjectPlacerTool: placing over a road', () => {
  it('places a building above the road with one undo step', () => {
    const state = makeState(20, 20);
    const ex = exec(state);
    addRoad(state, 5, 5);
    const tool = new ObjectPlacerTool();
    const ctx = makeToolCtx(state, ex, 1, { armedItem: 'other-medium-trading-rack' });
    const before = ex.historyDepth();

    tool.onPointerDown(cell(m(5, 5)), point(m(5, 5)), ctx);

    expect(objectsByCatalog(state, 'path-overgrown-dirt'), 'compatible road remains').toHaveLength(1);
    expect(objectsByCatalog(state, 'other-medium-trading-rack'), 'building placed').toHaveLength(1);
    expect(ex.historyDepth(), 'road removal + placement = ONE undo entry').toBe(before + 1);

    ex.undo();
    expect(objectsByCatalog(state, 'path-overgrown-dirt'), 'undo restores the road').toHaveLength(1);
    expect(objectsByCatalog(state, 'other-medium-trading-rack'), 'undo removes the building').toHaveLength(0);
  });

  it('rejected placement leaves the road untouched (no orphaned removal)', () => {
    const state = makeState(20, 20);
    const ex = exec(state);
    addRoad(state, 5, 5);
    addStall(state, 5, 5); // a real building already here → V-PLACE-OVERLAP rejects the new one
    const tool = new ObjectPlacerTool();
    const ctx = makeToolCtx(state, ex, 1, { armedItem: 'other-medium-trading-rack' });
    const before = ex.historyDepth();

    tool.onPointerDown(cell(m(5, 5)), point(m(5, 5)), ctx);

    expect(objectsByCatalog(state, 'path-overgrown-dirt'), 'road survives a rejected placement').toHaveLength(1);
    expect(objectsByCatalog(state, 'other-medium-trading-rack'), 'only the pre-existing blocker remains').toHaveLength(1);
    expect(ex.historyDepth(), 'nothing committed').toBe(before);
  });
});

// The overlap rule treats a surface coating as coat-over-able: it never blocks placement (so the ghost
// reads valid over a road), while a real object still blocks.
describe('V-PLACE-OVERLAP: surface coatings do not block', () => {
  const placeStallAt = (x: number, y: number): PlaceObjectCommand => ({
    type: CommandType.PlaceObject,     object: { id: 'new', catalogId: 'other-medium-trading-rack', position: { x, y }, rotation: 0, elevation: 0 },
  });

  it('a road under the footprint is not an overlap', () => {
    const state = makeState(20, 20);
    addRoad(state, 5, 5);
    expect(placementOverlapRule.validate(placeStallAt(5, 5), state)).toHaveLength(0);
  });

  it('a real object under the footprint still blocks', () => {
    const state = makeState(20, 20);
    addStall(state, 5, 5);
    expect(placementOverlapRule.validate(placeStallAt(5, 5), state).length).toBeGreaterThan(0);
  });
});
