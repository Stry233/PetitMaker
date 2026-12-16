/**
 * Group rotate: the selection turns as one rigid body. Each member's footprint turns about the
 * bounding-box centre and its own rotation advances 90 degrees; a 3x1 becomes 1x3, so its anchor moves
 * by an amount that depends on its extent. Rotating anchors alone drifts wide members outward, which
 * only four turns home reveal.
 */
import { describe, it, expect } from 'vitest';
import { CommandExecutor } from '../../../core/commands/command-executor';
import { __setCatalogItem } from '../../../state/catalog/catalog';
import { CommandType, TerrainType } from '../../../core/model/types';
import type { GridState, PlacedObject } from '../../../core/model/types';
import { makeState, setTerrain, makeExecutor } from '../../_support/map-state';
import { rotateGroup } from '../../../tools/objects/group-actions';
import { ItemCategory } from '../../../config/catalog/categories';

for (const [id, width, height, rotatable] of [
  // 'rot-span' stands for the bridges and ramps: unrotatable and non-square.
  ['rot-hut', 1, 1, true], ['rot-wide', 3, 1, true], ['rot-fixed', 1, 1, false], ['rot-span', 2, 4, false],
] as const) {
  __setCatalogItem({
    id, category: ItemCategory.Building, name: { en: id },
    width, height, loadValue: 0, rotatable, placementMode: 'point',
    traits: [],
  });
}

interface Spec { id: string; x: number; y: number; catalogId?: string; locked?: boolean }

function mapWith(specs: Spec[]): { gs: GridState; exec: CommandExecutor } {
  const gs = makeState(24, 24);
  const exec = makeExecutor(gs);
  for (const s of specs) {
    const object: PlacedObject = {
      id: s.id, catalogId: s.catalogId ?? 'rot-hut', position: { x: s.x, y: s.y },
      rotation: 0, elevation: 0,
      ...(s.locked ? { locked: true } : {}),
    };
    const res = exec.execute({ type: CommandType.PlaceObject, object });
    expect(res.success).toBe(true);
  }
  return { gs, exec };
}

const snapshot = (gs: GridState, ids: string[]) => ids.map((id) => {
  const obj = gs.objects.get(id)!;
  return { id, x: obj.position.x, y: obj.position.y, rotation: obj.rotation };
});

describe('rotateGroup', () => {
  it('turns the arrangement AND each member, not each member in place', () => {
    const { gs, exec } = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'b', x: 5, y: 4 }, { id: 'c', x: 6, y: 4 }]);
    expect(rotateGroup(exec, gs, ['a', 'b', 'c'], 1).blockedBy).toBeNull();
    const xs = ['a', 'b', 'c'].map((id) => gs.objects.get(id)!.position.x);
    const ys = ['a', 'b', 'c'].map((id) => gs.objects.get(id)!.position.y);
    expect(new Set(xs).size).toBe(1);   // the row became a column
    expect(new Set(ys).size).toBe(3);
    expect(gs.objects.get('a')!.rotation).toBe(90);  // and each member turned with it
  });

  it('keeps the arrangement centred on the selection, not anchored at a corner', () => {
    // Row of three at y=4, x=4..6: centre (5.5, 4.5). The column must straddle that same centre.
    const { gs } = (() => {
      const m = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'b', x: 5, y: 4 }, { id: 'c', x: 6, y: 4 }]);
      rotateGroup(m.exec, m.gs, ['a', 'b', 'c'], 1);
      return m;
    })();
    expect(snapshot(gs, ['a', 'b', 'c'])).toEqual([
      { id: 'a', x: 5, y: 3, rotation: 90 },
      { id: 'b', x: 5, y: 4, rotation: 90 },
      { id: 'c', x: 5, y: 5, rotation: 90 },
    ]);
  });

  it('returns every member exactly home after four turns', () => {
    // The identity that catches a footprint rotated by its anchor instead of its extent.
    const { gs, exec } = mapWith([
      { id: 'wide', x: 4, y: 4, catalogId: 'rot-wide' }, { id: 't', x: 8, y: 6 },
    ]);
    const before = snapshot(gs, ['wide', 't']);
    for (let i = 0; i < 4; i++) expect(rotateGroup(exec, gs, ['wide', 't'], 1).blockedBy).toBeNull();
    expect(snapshot(gs, ['wide', 't'])).toEqual(before);
  });

  it('returns home after four turns when the box centre is off the lattice', () => {
    // The 2x1 box centres at (5, 4.5), half a cell off in one axis only, so each turn nudges the
    // arrangement half a cell; the nudges must cancel.
    const { gs, exec } = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'b', x: 5, y: 4 }]);
    const before = snapshot(gs, ['a', 'b']);
    for (let i = 0; i < 4; i++) expect(rotateGroup(exec, gs, ['a', 'b'], 1).blockedBy).toBeNull();
    expect(snapshot(gs, ['a', 'b'])).toEqual(before);
  });

  it('returns home after four counter-clockwise turns, and undoes one clockwise turn', () => {
    const { gs, exec } = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'b', x: 5, y: 4 }]);
    const before = snapshot(gs, ['a', 'b']);
    for (let i = 0; i < 4; i++) expect(rotateGroup(exec, gs, ['a', 'b'], -1).blockedBy).toBeNull();
    expect(snapshot(gs, ['a', 'b'])).toEqual(before);

    rotateGroup(exec, gs, ['a', 'b'], 1);
    rotateGroup(exec, gs, ['a', 'b'], -1);
    expect(snapshot(gs, ['a', 'b'])).toEqual(before);
  });

  it('normalises each member rotation into 0..270', () => {
    const { gs, exec } = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'b', x: 6, y: 4 }]);
    rotateGroup(exec, gs, ['a', 'b'], -1);
    expect(gs.objects.get('a')!.rotation).toBe(270);
    rotateGroup(exec, gs, ['a', 'b'], 1);
    expect(gs.objects.get('a')!.rotation).toBe(0);
  });

  it('carries a member that cannot rotate: its position turns, its facing does not', () => {
    const { gs, exec } = mapWith([{ id: 'house', x: 4, y: 4 }, { id: 'flower', x: 6, y: 4, catalogId: 'rot-fixed' }]);
    const res = rotateGroup(exec, gs, ['house', 'flower'], 1);
    expect(res.blockedBy).toBeNull();
    expect(res.moved).toBe(2);
    // Both turn about (5.5, 4.5); only the house's own rotation advances.
    expect(snapshot(gs, ['house', 'flower'])).toEqual([
      { id: 'house', x: 5, y: 3, rotation: 90 },
      { id: 'flower', x: 5, y: 5, rotation: 0 },
    ]);
  });

  it('refuses the whole rotation when an unrotatable member is non-square, naming it', () => {
    // A span cannot swap its extent, so carrying it would walk the arrangement off its cells.
    const { gs, exec } = mapWith([{ id: 'house', x: 4, y: 4 }, { id: 'span', x: 8, y: 4, catalogId: 'rot-span' }]);
    const before = snapshot(gs, ['house', 'span']);
    const res = rotateGroup(exec, gs, ['house', 'span'], 1);
    expect(res.blockedBy).toBe('span');
    expect(res.moved).toBe(0);
    expect(snapshot(gs, ['house', 'span'])).toEqual(before);
    expect(res.refusal?.errors[0]?.ruleId).toBe('V-ROTATE-SPAN');
  });

  it('returns a carried member home after four turns, still unturned', () => {
    const { gs, exec } = mapWith([{ id: 'house', x: 4, y: 4 }, { id: 'flower', x: 6, y: 4, catalogId: 'rot-fixed' }]);
    const before = snapshot(gs, ['house', 'flower']);
    for (let i = 0; i < 4; i++) expect(rotateGroup(exec, gs, ['house', 'flower'], 1).blockedBy).toBeNull();
    expect(snapshot(gs, ['house', 'flower'])).toEqual(before);
  });

  it('refuses the whole rotation when a member is locked, and nothing turns', () => {
    const { gs, exec } = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'plaza', x: 8, y: 8, locked: true }]);
    const before = snapshot(gs, ['a', 'plaza']);
    const undos = exec.historyDepth();
    const res = rotateGroup(exec, gs, ['a', 'plaza'], 1);
    expect(res.blockedBy).toBe('plaza');
    expect(res.refusal?.errors[0]?.ruleId).toBe('V-LOCK-02');
    expect(snapshot(gs, ['a', 'plaza'])).toEqual(before);
    expect(exec.historyDepth()).toBe(undos);
  });

  it('refuses the whole rotation when a member lands illegally, and nothing turns', () => {
    // 'wall' is not in the group and sits where the row's rotation sends 'c'.
    const { gs, exec } = mapWith([
      { id: 'a', x: 4, y: 4 }, { id: 'b', x: 5, y: 4 }, { id: 'c', x: 6, y: 4 }, { id: 'wall', x: 5, y: 5 },
    ]);
    const before = snapshot(gs, ['a', 'b', 'c']);
    const res = rotateGroup(exec, gs, ['a', 'b', 'c'], 1);
    expect(res.blockedBy).not.toBeNull();
    expect(res.refusal?.errors.length).toBeGreaterThan(0);
    expect(snapshot(gs, ['a', 'b', 'c'])).toEqual(before);
  });

  it('is one undo entry, and one undo puts every member back', () => {
    const { gs, exec } = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'b', x: 6, y: 4 }]);
    const before = snapshot(gs, ['a', 'b']);
    const undos = exec.historyDepth();
    expect(rotateGroup(exec, gs, ['a', 'b'], 1).moved).toBe(2);
    expect(exec.historyDepth()).toBe(undos + 1);
    exec.undo();
    expect(snapshot(gs, ['a', 'b'])).toEqual(before);
  });

  it('skips an id whose object is gone rather than throwing or blocking the rest', () => {
    const { gs, exec } = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'b', x: 6, y: 4 }]);
    expect(rotateGroup(exec, gs, ['a', 'ghost', 'b'], 1).moved).toBe(2);
    expect(rotateGroup(exec, gs, ['ghost'], 1)).toEqual({ moved: 0, blockedBy: null, refusal: null });
  });

  it('tracks the destination terrain, so a member turning onto a terrace takes its elevation', () => {
    const { gs, exec } = mapWith([{ id: 'a', x: 4, y: 4 }, { id: 'b', x: 6, y: 4 }]);
    // The pair rotates about (5.5, 4.5): 'a' lands on (5, 3), 'b' on (5, 5).
    setTerrain(gs, 5, 3, TerrainType.Mountain, 2);
    expect(rotateGroup(exec, gs, ['a', 'b'], 1).blockedBy).toBeNull();
    expect(gs.objects.get('a')!.position).toEqual({ x: 5, y: 3 });
    expect(gs.objects.get('a')!.elevation).toBe(2);
  });
});
