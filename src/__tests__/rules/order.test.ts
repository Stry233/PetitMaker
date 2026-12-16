import { describe, expect, it } from 'vitest';
import { createDefaultRegistry, createPlanetRegistry, RuleRegistry } from '../../rules/index';
import { CommandType, TerrainType } from '../../core/model/types';
import { makeExecutor, makeState, paintCmd } from '../_support/map-state';

/** The canonical order: locks first, the snapping trait rule before zone and overlap, post-stroke last. */
const DEFAULT_ORDER = [
  ['V-LOCK-01', 'pre-command'],
  ['V-LOCK-02', 'pre-command'],
  ['V-MTN-01', 'pre-command'],
  ['V-MTN-02', 'pre-command'],
  ['V-WTR-01', 'pre-command'],
  ['V-PLACE-BLOCK', 'pre-command'],
  ['V-CUT-01', 'pre-command'],
  ['V-PLACE-TRAIT', 'pre-command'],
  ['V-PLACE-DOOR', 'pre-command'],
  ['V-GROUND-LOCK', 'pre-command'],
  ['V-ZONE-01', 'pre-command'],
  ['V-PLACE-OVERLAP', 'pre-command'],
  ['V-PLACE-MAX', 'pre-command'],
  ['V-CHUNK-01', 'pre-command'],
  ['V-FARM-01', 'pre-command'],
  ['V-MTN-03', 'post-stroke'],
  ['V-WTR-02', 'post-stroke'],
  ['V-WTR-03', 'post-stroke'],
  ['V-PLACE-COATED', 'post-stroke'],
  ['V-FARM-02', 'post-stroke'],
] as const;

const table = (registry: RuleRegistry) => registry.getRules().map((r) => [r.id, r.phase]);

describe('rule registration order', () => {

  it('gives the planet session every rule but the ground lock, with the planet ground rule last', () => {
    const expected: string[][] = DEFAULT_ORDER.filter(([id]) => id !== 'V-GROUND-LOCK').map((r) => [...r]);
    // Post-stroke rules are listed after every pre-command rule whatever their registration order.
    expected.splice(expected.findIndex(([, phase]) => phase === 'post-stroke'), 0, ['V-PLANET-01', 'pre-command']);
    expect(table(createPlanetRegistry())).toEqual(expected);
  });
});

describe('repair registration order', () => {
  it('holds the terrain repair, then the farmland repair, in both rule sets', () => {
    expect(createDefaultRegistry().getRepairs().map((r) => r.id)).toEqual(['R-SURFACE', 'R-FARMLAND']);
    expect(createPlanetRegistry().getRepairs().map((r) => r.id)).toEqual(['R-SURFACE', 'R-FARMLAND']);
  });

  it('runs every repair at each hook in registration order, with a policy of its own for each executor', () => {
    const calls: string[] = [];
    let made = 0;
    const registry = new RuleRegistry();
    for (const id of ['first', 'second']) {
      registry.registerRepair({
        id, description: id,
        policy: () => {
          made++;
          return {
            afterCommand: () => { calls.push(`${id} after command`); },
            beforeValidate: () => { calls.push(`${id} before validate`); },
            afterValidate: () => { calls.push(`${id} after validate`); },
          };
        },
      });
    }
    const exec = makeExecutor(makeState(10, 10), registry);
    const stroke = exec.beginStroke();
    expect(exec.execute(paintCmd([{ x: 5, y: 5 }], TerrainType.Mountain, 1)).success).toBe(true);
    stroke.commit();
    expect(calls).toEqual([
      'first after command', 'second after command',
      'first before validate', 'second before validate',
      'first after validate', 'second after validate',
    ]);
    makeExecutor(makeState(10, 10), registry);
    expect(made).toBe(4);
  });
});

describe('rollback after a post-stroke violation', () => {
  it('a stroke of open water leaves the map exactly as it was before the stroke', () => {
    const cmds = [paintCmd([{ x: 5, y: 5 }], TerrainType.Water, 1)];
    const state = makeState(20, 20);
    const exec = makeExecutor(state);
    const start = exec.beginStroke();
    exec.execute(paintCmd([{ x: 15, y: 15 }], TerrainType.Mountain, 1));
    start.commit();
    const before = JSON.stringify(state.cells);
    const objects = [...state.objects.keys()];
    const strokeStart = exec.beginStroke();
    for (const cmd of cmds) expect(exec.execute(cmd).success).toBe(true);
    expect(strokeStart.commit().length).toBeGreaterThan(0);
    expect(JSON.stringify(state.cells)).toBe(before);
    expect([...state.objects.keys()]).toEqual(objects);
    expect(strokeStart.size).toBe(0);
    expect(exec.canRedo()).toBe(false);
    expect(createDefaultRegistry().validatePostStroke(state)).toEqual([]);
    // The step before the stroke is still the one undo takes back.
    exec.undo();
    expect(state.cells[15]![15]!.terrain).toBeNull();
  });

  it('a tower stroke that outgrows its base reverts to its tallest legal tier', () => {
    const state = makeState(20, 20);
    const exec = makeExecutor(state);
    const whole = exec.beginStroke();
    for (const e of [1, 2, 3, 4, 5]) expect(exec.execute(paintCmd([{ x: 5, y: 5 }], TerrainType.Mountain, e)).success).toBe(true);
    expect(whole.commit().map((e) => e.ruleId)).toContain('V-MTN-03');
    expect(state.cells[5]![5]!.terrain).toMatchObject({ type: TerrainType.Mountain, elevation: 3 });
    expect(exec.historyDepth()).toBe(1);
    exec.undo();
    expect(state.cells[5]![5]!.terrain).toBeNull();
  });

  it('keeps the part of a stroke that is legal on its own and drops only what broke the map', () => {
    const state = makeState(20, 20);
    const exec = makeExecutor(state);
    const whole = exec.beginStroke();
    exec.execute(paintCmd([{ x: 2, y: 2 }], TerrainType.Mountain, 1));
    exec.execute({ type: CommandType.PaintTerrain, cells: [{ x: 9, y: 9 }], terrainType: TerrainType.Water, elevation: 1 });
    expect(whole.commit().map((e) => e.ruleId)).toEqual(['V-WTR-02']);
    expect(state.cells[2]![2]!.terrain).not.toBeNull();
    expect(state.cells[9]![9]!.terrain).toBeNull();
    expect(exec.historyDepth()).toBe(1);
  });
});
