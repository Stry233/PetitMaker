import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { createDefaultRegistry, createPlanetRegistry } from '../../rules';
import { RuleRegistry } from '../../rules/registry';
import { TerrainType, type GridState, type MacroCoord, type TerrainCell, type ValidationError } from '../../core/model/types';
import { cloneCell } from '../../core/model/grid-model';
import { TERRAIN_GRID } from '../../core/game/profile';
import { landmarkItems } from '../../state/catalog/catalog';
import { hasTrait } from '../../core/model/catalog/traits';
import { makeState } from '../_support/map-state';
import { draws, reader, runs } from '../_support/property';

const W = 16, H = 12;
const BASE_ITEM = landmarkItems().find((item) => hasTrait(item, 'terrainBase'))!;

/** A terrain cell drawn so that falls, caps, tall blocks and fillets all turn up often. */
function drawTerrain(next: () => number): TerrainCell | null {
  const kind = next();
  if (kind < 0.15) return null;
  if (kind < 0.6) return { type: TerrainType.Mountain, elevation: 1 + Math.floor(next() * 6) };
  if (kind < 0.9) return { type: TerrainType.Water, elevation: Math.floor(next() * 4) };
  const elevation = 1 + Math.floor(next() * 5);
  const type = next() < 0.7 ? TerrainType.Mountain : TerrainType.Water;
  return { type, elevation, patchOnly: true, patchBase: Math.floor(next() * elevation) };
}

/** A capped fall: a strip of water between two blocks at its level, a wall behind it and a lower row
 *  in front, across the map or down it. */
function fall(state: GridState, next: () => number): void {
  const down = next() < 0.5;
  const level = 1 + Math.floor(next() * 3), length = 1 + Math.floor(next() * 4);
  const x0 = 1 + Math.floor(next() * (W - 8)), y0 = 1 + Math.floor(next() * (H - 8));
  const put = (along: number, across: number, t: TerrainCell): void => {
    const cell = down ? state.cells[y0 + along]?.[x0 + across] : state.cells[y0 + across]?.[x0 + along];
    if (cell) cell.terrain = t;
  };
  for (let i = -1; i <= length; i++) {
    const cap = i < 0 || i === length;
    put(i, 0, { type: TerrainType.Mountain, elevation: level });
    put(i, 1, { type: cap ? TerrainType.Mountain : TerrainType.Water, elevation: level });
    put(i, 2, { type: next() < 0.8 ? TerrainType.Mountain : TerrainType.Water, elevation: next() < 0.85 ? level - 1 : Math.floor(next() * level) });
  }
}

/** A map of rectangles of one terrain each, so water lies in strips with blocks beside it. */
function drawMap(next: () => number): GridState {
  const state = makeState(W, H);
  for (let i = 0; i < 14; i++) {
    const t = drawTerrain(next);
    const x0 = Math.floor(next() * W), y0 = Math.floor(next() * H);
    const w = 1 + Math.floor(next() * 5), h = 1 + Math.floor(next() * 4);
    for (let y = y0; y < Math.min(H, y0 + h); y++) for (let x = x0; x < Math.min(W, x0 + w); x++) state.cells[y]![x]!.terrain = t && { ...t };
  }
  for (let i = 0; i < 3; i++) fall(state, next);
  if (next() < 0.6) {
    const at = { x: Math.floor(next() * (W - 4)), y: Math.floor(next() * (H - 4)) };
    state.objects.set('base', { id: 'base', catalogId: BASE_ITEM.id, position: at, rotation: 0, elevation: Math.floor(next() * 4) });
  }
  return state;
}

/** `state` with the terrain of a few cells near one another rewritten, as a weighing's scratch is:
 *  new rows for the cells it changes, everything else shared. */
function edit(state: GridState, next: () => number): { state: GridState; changed: MacroCoord[] } {
  const cells = state.cells.slice();
  const changed: MacroCoord[] = [];
  const x0 = Math.floor(next() * W), y0 = Math.floor(next() * H);
  const count = 1 + Math.floor(next() * 3);
  for (let i = 0; i < count; i++) {
    const at = { x: x0 + Math.floor(next() * 3) - 1, y: y0 + Math.floor(next() * 3) - 1 };
    changed.push(at);
    const now = state.cells[at.y]?.[at.x];
    if (!now) continue;
    if (cells[at.y] === state.cells[at.y]) cells[at.y] = cells[at.y]!.slice();
    const cell = cloneCell(now);
    cell.terrain = drawTerrain(next);
    cells[at.y]![at.x] = cell;
  }
  return { state: { ...state, cells }, changed };
}

describe('post-stroke rules followed through terrain edits', () => {
  it.each([
    ['the editor', createDefaultRegistry],
    ['a planet session', createPlanetRegistry],
  ])('give after each edit what validating the whole map gives, under the rules of %s', (_, registry) => {
    fc.assert(fc.property(draws(600), (list) => {
      const next = reader(list);
      const rules = registry();
      let state = drawMap(next);
      const follower = rules.followPostStroke(state);
      expect(follower.errors()).toEqual(rules.validatePostStroke(state));
      for (let step = 0; step < 40; step++) {
        const edited = edit(state, next);
        state = edited.state;
        expect(follower.after(state, edited.changed)).toEqual(rules.validatePostStroke(state));
        expect(follower.errors()).toEqual(rules.validatePostStroke(state));
      }
    }), runs(150));
  });

  it('run a rule that keeps no account of its own whole on each edit', () => {
    const flagged = (state: GridState): ValidationError[] => state.cells.flatMap((row, y) => row.flatMap((cell, x) => (
      cell.terrain?.type === TerrainType.Water ? [{ ruleId: 'V-TEST', message: 'error.test', grid: TERRAIN_GRID, cells: [{ x, y }] } as ValidationError] : [])));
    const rules = new RuleRegistry();
    rules.register({ id: 'V-TEST', description: 'No water.', phase: 'post-stroke', validate: flagged });
    let state = makeState(W, H);
    const follower = rules.followPostStroke(state);
    expect(follower.errors()).toEqual([]);
    const next = reader([0.5, 0.5, 0, 0.5, 0.5, 0.7, 0.5]);
    const edited = edit(state, next);
    state = edited.state;
    expect(follower.after(state, edited.changed)).toEqual(flagged(state));
    expect(flagged(state)).toHaveLength(1);
  });
});
