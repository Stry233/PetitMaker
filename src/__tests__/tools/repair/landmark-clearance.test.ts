/**
 * The load repair: what a landmark stands over is taken off, the template's ground under it comes back,
 * and whatever that leaves breaking a post-stroke rule gives way around the template's ground.
 */
import { describe, it, expect } from 'vitest';
import { clearUnderLandmarks } from '../../../tools/repair/landmark-clearance';
import { createDefaultRegistry } from '../../../rules';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { createGridState, baseTerrainAt } from '../../../core/model/planet/template';
import { templateAnchor } from '../../../core/model/planet/landmarks';
import { footprintTerrain } from '../../../core/grid/footprint';
import { isBuildableZone } from '../../../core/game/zones';
import { markLegacyUnknown } from '../../../io/save/sections/provenance-codec';
import { getMapTemplate } from '../../../config/maps';
import { isLegalMap } from '../../../rules/legality';
import { holdsBase } from '../../../core/model/planet/template';
import { ELEVATION_MAX, TERRAIN_GRID } from '../../../core/game/profile';
import { followWhole, type RuleDispatcher } from '../../../core/commands/rule-dispatcher';
import { TerrainType, type GridState } from '../../../core/model/types';

function hexia(): GridState {
  return createGridState(getMapTemplate('hexia'));
}

/** The cells the anchor landmark rests on. */
function underAnchor(state: GridState): { x: number; y: number }[] {
  const a = templateAnchor(state.template)!;
  const r = footprintTerrain({ x: a.x, y: a.y, w: a.width, h: a.height });
  const out: { x: number; y: number }[] = [];
  for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out.push({ x, y });
  return out;
}

/** The top-left of a `w` by `h` buildable block with no terrain, far from the landmarks. */
function openBlock(state: GridState, w: number, h: number): { x: number; y: number } {
  const anchor = templateAnchor(state.template)!;
  for (let y = 2; y + h < state.template.height - 2; y++) {
    for (let x = 2; x + w < state.template.width - 2; x++) {
      if (Math.abs(x - anchor.x) < 30 && Math.abs(y - anchor.y) < 30) continue;
      let open = true;
      for (let dy = 0; dy < h && open; dy++) for (let dx = 0; dx < w && open; dx++) {
        const c = state.cells[y + dy]![x + dx]!;
        open = isBuildableZone(c.zone) && !c.terrain;
      }
      if (open) return { x, y };
    }
  }
  throw new Error('no open block');
}

/** A buildable cell with no terrain on it or beside it, far from the landmarks. */
function openCell(state: GridState): { x: number; y: number } {
  const anchor = templateAnchor(state.template)!;
  for (let y = 2; y < state.template.height - 2; y++) {
    for (let x = 2; x < state.template.width - 2; x++) {
      if (Math.abs(x - anchor.x) < 30 && Math.abs(y - anchor.y) < 30) continue;
      const around = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => state.cells[y + dy!]![x + dx!]!);
      if (around.every((c) => isBuildableZone(c.zone) && !c.terrain)) return { x, y };
    }
  }
  throw new Error('no open cell');
}

describe('clearUnderLandmarks', () => {
  it('leaves a map the rules built as it is', () => {
    const state = hexia();
    expect(clearUnderLandmarks(state, createDefaultRegistry())).toEqual({ objects: 0, cells: 0, restored: 0, cuts: 0 });
  });

  it('lays back the template ground under a landmark and settles what then breaks a rule elsewhere', () => {
    const state = hexia();
    const under = underAnchor(state).find((c) => baseTerrainAt(state.template, c.x, c.y))!;
    const laid = state.cells[under.y]![under.x]!.terrain;
    state.cells[under.y]![under.x]!.terrain = null;
    const loose = openCell(state);
    state.cells[loose.y]![loose.x]!.terrain = { type: TerrainType.Water, elevation: 1 };
    expect(createDefaultRegistry().validatePostStroke(state).length).toBeGreaterThan(0);

    const cleared = clearUnderLandmarks(state, createDefaultRegistry());
    expect(cleared.restored).toBe(1);
    expect(state.cells[under.y]![under.x]!.terrain).toEqual(laid);
    expect(state.cells[loose.y]![loose.x]!.terrain).toBeNull();
    expect(cleared.cells).toBe(1);
    expect(createDefaultRegistry().validatePostStroke(state)).toEqual([]);
  });

  it('takes off an object a landmark stands over, keeping its taint for its return', () => {
    const state = hexia();
    const a = templateAnchor(state.template)!;
    state.objects.set('under', { id: 'under', catalogId: 'tree-apple', position: { x: Math.floor(a.x) + 2, y: Math.floor(a.y) + 2 }, rotation: 0, elevation: 1 });
    markLegacyUnknown(state);
    expect(state.provenance!.objectTaint.has('under')).toBe(true);

    expect(clearUnderLandmarks(state, createDefaultRegistry())).toMatchObject({ objects: 1 });
    expect(state.objects.has('under')).toBe(false);
    expect(state.provenance!.objectTaint.has('under')).toBe(true);
  });

  it('[PLAN-27] holds a map with nothing under its landmarks to the same rules: refused terrain goes back to the template\'s and a refused object comes off', () => {
    const state = hexia();
    const sea = { x: 1, y: 1 };
    expect(isBuildableZone(state.cells[sea.y]![sea.x]!.zone)).toBe(false);
    state.cells[sea.y]![sea.x]!.terrain = { type: TerrainType.Mountain, elevation: 2 };
    const peak = openCell(state);
    state.cells[peak.y]![peak.x]!.terrain = { type: TerrainType.Mountain, elevation: ELEVATION_MAX + 2 };
    state.objects.set('afloat', { id: 'afloat', catalogId: 'tree-apple', position: { x: 2, y: 2 }, rotation: 0, elevation: 0 });

    const cleared = clearUnderLandmarks(state, createDefaultRegistry());
    const report = cleared.report!;
    expect(report.landmarks).toEqual([]);
    expect(state.cells[sea.y]![sea.x]!.terrain).toBeNull();
    expect(holdsBase(state.template, peak.x, peak.y, state.cells[peak.y]![peak.x]!)).toBe(true);
    expect(report.terrain.filter((t) => t.before !== null).map(({ x, y }) => ({ x, y })))
      .toEqual(expect.arrayContaining([sea, peak]));
    expect(report.objects).toEqual([expect.objectContaining({ issue: 'invalid', rule: 'V-ZONE-01', object: expect.objectContaining({ id: 'afloat' }) })]);
    expect(isLegalMap(state, createDefaultRegistry())).toBe(true);
  });

  it('takes off a ramp whose run no longer lies on one level, though another spot near it would hold it', () => {
    const state = hexia();
    const at = openBlock(state, 12, 7);
    // Tiers stepping down westward, 3 | 2 2 | 1 1 1 1 ...: a ramp facing west from the 3 tier runs
    // over the 2 tier and on down to the 1 tier, while the 1-2 cliff beside it could hold one.
    for (let dy = 0; dy < 7; dy++) for (let dx = 0; dx < 12; dx++) {
      state.cells[at.y + dy]![at.x + dx]!.terrain = { type: TerrainType.Mountain, elevation: dx >= 8 ? 3 : dx >= 6 ? 2 : 1 };
    }
    state.objects.set('ramp', { id: 'ramp', catalogId: 'ramp-retro-steps', position: { x: at.x + 5, y: at.y + 2 }, rotation: 270, elevation: 3 });

    const cleared = clearUnderLandmarks(state, createDefaultRegistry());
    expect(cleared.report!.objects).toEqual([expect.objectContaining({ issue: 'invalid', rule: 'V-PLACE-TRAIT', object: expect.objectContaining({ id: 'ramp' }) })]);
    expect(state.objects.has('ramp')).toBe(false);
  });

  it('sets every cell back to its template\'s terrain and plans every object afresh when the rules still fail after the settle', () => {
    const state = hexia();
    const loose = openCell(state);
    state.cells[loose.y]![loose.x]!.terrain = { type: TerrainType.Mountain, elevation: 1 };
    const a = templateAnchor(state.template)!;
    state.objects.set('tree', { id: 'tree', catalogId: 'tree-apple', position: { x: loose.x + 3, y: loose.y }, rotation: 0, elevation: 0 });
    // A rule neither the settle nor taking refused objects answers: it flags a cell of the landmark's
    // own ground while any unlocked object stands anywhere.
    const base = createDefaultRegistry();
    const flag = { ruleId: 'V-TEST', message: 'error.test', grid: TERRAIN_GRID, cells: [{ x: Math.floor(a.x) + 2, y: Math.floor(a.y) + 2 }] };
    const strict: RuleDispatcher = {
      resolve: (cmd, s) => base.resolve(cmd, s),
      validatePreCommand: (cmd, s, scope) => base.validatePreCommand(cmd, s, scope),
      getRules: () => base.getRules(),
      strokePolicy: (s) => base.strokePolicy(s),
      validatePostStroke: (s, opts) => [
        ...base.validatePostStroke(s, opts),
        ...([...s.objects.values()].some((o) => !o.locked) ? [flag as ReturnType<RuleDispatcher['validatePostStroke']>[number]] : []),
      ],
      followPostStroke: (s) => followWhole((next) => strict.validatePostStroke(next), s),
    };
    const cleared = clearUnderLandmarks(state, strict);
    expect(cleared.reset).toBe(true);
    expect(state.cells.every((row, y) => row.every((cell, x) => holdsBase(state.template, x, y, cell)))).toBe(true);
    expect(cleared.report!.objects.map((o) => o.object.id)).toEqual(['tree']);
    expect(cleared.report!.plan.moves).toEqual([{ id: 'tree', group: 0, proposal: { kind: 'no-place' } }]);
    expect(isLegalMap(state, strict)).toBe(true);
  });
});

describe('objects standing too close in a map that opens', () => {
  const SAPLING = 'tree-apple-sapling';
  /** A hexia map holding `building` and two saplings against it, at its side and its corner, and a
   *  third a cell clear, written in the order `first` names. */
  function against(building: string, first: 'building' | 'saplings') {
    const state = hexia();
    const at = openBlock(state, 16, 14);
    const b = { id: 'b', catalogId: building, position: { x: at.x + 6, y: at.y + 5 }, rotation: 0 as const, elevation: 0 };
    const saplings = [[-1, 0], [-1, -1], [-2, 3]].map(([dx, dy], i) => (
      { id: `s${i}`, catalogId: SAPLING, position: { x: b.position.x + dx!, y: b.position.y + dy! }, rotation: 0 as const, elevation: 0 }
    ));
    for (const o of first === 'building' ? [b, ...saplings] : [...saplings, b]) state.objects.set(o.id, o);
    return { state, b };
  }

  it.each([
    ['building-forest-cabin', 'building'], ['building-forest-cabin', 'saplings'],
    ['facility-shop', 'building'], ['facility-shop', 'saplings'], ['facility-pavilion', 'saplings'],
  ] as const)('[PLAN-29] keeps %s where it stands and sets aside only the saplings against it, the %s written first', (building, first) => {
    const { state, b } = against(building, first);
    const rules = createDefaultRegistry();
    const { report } = clearUnderLandmarks(state, rules);
    expect(report?.objects.map((a) => a.object.id).sort()).toEqual(['s0', 's1']);
    expect(state.objects.get('b')?.position).toEqual(b.position);
    expect(state.objects.has('s2')).toBe(true);
    expect(report?.plan.moves.every((m) => m.proposal.kind !== 'no-place')).toBe(true);
    expect(isLegalMap(state, rules)).toBe(true);
  });

  it.each(['house', 'tree'] as const)('[PLAN-29] sets aside both a house and a grown tree against it, neither giving way alone, the %s written first', (first) => {
    const state = hexia();
    const at = openBlock(state, 16, 14);
    const house = { id: 'house', catalogId: 'building-forest-cabin', position: { x: at.x + 6, y: at.y + 5 }, rotation: 0 as const, elevation: 0 };
    const tree = { id: 'tree', catalogId: 'tree-apple', position: { x: house.position.x - 1, y: house.position.y }, rotation: 0 as const, elevation: 0 };
    for (const o of first === 'house' ? [house, tree] : [tree, house]) state.objects.set(o.id, o);
    const rules = createDefaultRegistry();
    expect(clearUnderLandmarks(state, rules).report?.objects.map((a) => a.object.id).sort()).toEqual(['house', 'tree']);
    expect(isLegalMap(state, rules)).toBe(true);
  });

  it('[PLAN-27] leaves two houses, Glenn\'s Goods and the Omni-Gallery standing against one another', () => {
    const state = hexia();
    const at = openBlock(state, 24, 12);
    let x = at.x + 1;
    for (const catalogId of ['building-forest-cabin', 'building-bamboo-cabin', 'facility-shop', 'facility-pavilion']) {
      state.objects.set(catalogId, { id: catalogId, catalogId, position: { x, y: at.y + 2 }, rotation: 0, elevation: 0 });
      x += getCatalogItem(catalogId)!.width;
    }
    const before = [...state.objects.values()].map((o) => ({ ...o }));
    const rules = createDefaultRegistry();
    expect(clearUnderLandmarks(state, rules).report).toBeUndefined();
    expect([...state.objects.values()]).toEqual(before);
    expect(isLegalMap(state, rules)).toBe(true);
  });
});
