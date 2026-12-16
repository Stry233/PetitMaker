/** A sandbox world's press answers as the live editor's: the facts of a press are the pointer machine's own reading. */
import { describe, expect, it } from 'vitest';
import { SandboxWorld } from '../../../editor/sandbox/demo-world';
import { makeState } from '../../_support/map-state';
import type { GridState, MacroCoord } from '../../../core/model/types';

const ROSE = 'flower-rose';
const FRAME = { x: 4, y: 4, w: 2, h: 1 };

/** A world whose map holds two roses side by side, the frame round them armed as a blueprint. */
function armedWorld(): SandboxWorld {
  const world = new SandboxWorld(undefined, { base: makeState(30, 30) });
  expect(world.place(ROSE, FRAME.x, FRAME.y)).not.toBeNull();
  expect(world.place(ROSE, FRAME.x + 1, FRAME.y)).not.toBeNull();
  world.commit();
  expect(world.armFrame(FRAME)).toBe(true);
  return world;
}

const roses = (state: GridState): MacroCoord[] =>
  [...state.objects.values()].filter((o) => o.catalogId === ROSE).map((o) => o.position).sort((a, b) => a.x - b.x || a.y - b.y);
const mid = (c: MacroCoord): MacroCoord => ({ x: c.x + 0.5, y: c.y + 0.5 });

describe('a sandbox world answers a press as the live editor does', () => {
  it('counts an armed blueprint as an armed placement: a finger carries it and it lands where the finger lifts', () => {
    const world = armedWorld();
    // The live press reads what the tool in hand declares armed (`press-facts.ts:armedPlacementOf`),
    // so a finger's press waits: its drag previews the blueprint and its release lays it.
    world.pressMap(mid({ x: 12, y: 12 }), true);
    expect(roses(world.state)).toHaveLength(2);
    world.moveMap(mid({ x: 20, y: 20 }));
    expect(roses(world.state)).toHaveLength(2);
    world.releaseMap(mid({ x: 20, y: 20 }));
    const laid = roses(world.state).filter((p) => p.y !== FRAME.y);
    expect(laid).toHaveLength(2);
    expect(laid.every((p) => p.y === 20 && Math.abs(p.x - 20) <= 1)).toBe(true);
  });

  it('lays an armed blueprint at a finger\'s tap', () => {
    const world = armedWorld();
    world.pressMap(mid({ x: 12, y: 12 }), true);
    expect(roses(world.state)).toHaveLength(2);
    world.releaseMap(mid({ x: 12, y: 12 }));
    expect(roses(world.state).filter((p) => p.y === 12)).toHaveLength(2);
  });

  it('puts a placed blueprint down at a tap inside its frame, off its members, as one undo step', () => {
    const world = new SandboxWorld(undefined, { base: makeState(30, 30) });
    world.blueprintMode = true;
    expect(world.place(ROSE, 4, 4)).not.toBeNull();
    world.commit();
    const body = world.captureFrame({ x: 4, y: 4, w: 3, h: 3 })!;
    const group = world.placeBody(body, { x: 12, y: 12 }, 'piece')!;
    expect(world.selectedGroup()).toBe(group);
    const selected = [...world.selection];
    // (14,14) is in the frame and holds none of the group's members.
    world.pressMap(mid({ x: 14, y: 14 }));
    world.releaseMap(mid({ x: 14, y: 14 }));
    expect(world.selection).toEqual([]);
    expect(world.pickedCell).toBeNull();
    expect(world.multiSelectLatched).toBe(false);
    expect(world.undo()).toBe(true);
    expect(world.selection).toEqual(selected);
  });
});
