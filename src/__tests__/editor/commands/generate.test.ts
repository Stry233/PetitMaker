/**
 * The generate commands over the live map: a card of the open shelf's batch lands by its place in
 * the row as one undo step, a maze end moves to a cell as dropping its mark there does, and Clear
 * takes what the run built back off the map.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { runCommand } from '../../../editor/commands/run';
import { createGenerateBatch } from '../../../editor/editing/generate/batch';
import { createGenerateRecipe } from '../../../editor/editing/generate-recipe';
import { __resetLiveMazeEnds, liveMazeEnds } from '../../../editor/editing/maze-ends';
import { serialize } from '../../../io/save/json-codec';
import { createDefaultRegistry } from '../../../rules';
import { useEditorStore } from '../../../state/store';
import { CANDIDATES } from '../../../tools/generation/facts';
import { makeTemplate } from '../../_support/map-state';

const s = () => useEditorStore.getState();

/** The map by value without object ids, which are minted per placement. */
function mapValue(): string {
  const parsed = JSON.parse(serialize(s().gridState!));
  return JSON.stringify({ cells: parsed.cells, objects: (parsed.objects as Record<string, unknown>[]).map(({ id: _id, ...rest }) => rest) });
}

let putAway = (): void => {};

/** The shelf's sessions as it opens them at the maze, whose cards are recipe numbers. */
function openShelf(): void {
  const recipe = createGenerateRecipe(['maze'], 'maze', { richness: 50, corridorWidth: 1, contrast: 100 });
  const batch = createGenerateBatch({ shotSize: { px: 64, aspect: 1 }, failedMs: 4000, recipe });
  const takeDown = batch.show();
  putAway = () => { takeDown(); batch.dispose(); };
}

/** The shelf at the maze with the page's ends, drawn as the shelf draws them at each render. */
function openShelfWithEnds() {
  const recipe = createGenerateRecipe(['maze'], 'maze', { richness: 50, corridorWidth: 1, contrast: 100 });
  const ends = liveMazeEnds();
  const batch = createGenerateBatch({ shotSize: { px: 64, aspect: 1 }, failedMs: 4000, recipe, ends });
  const takeDown = batch.show();
  const stop = ends.start();
  putAway = () => { stop(); takeDown(); batch.dispose(); };
  const inputs = { maze: true, gridState: s().gridState, scope: null, corridorWidth: 1 };
  return { ends, draw: () => ends.view(inputs) };
}

/** The steps on the map's history. */
const depth = (): number => s().commandExecutor!.historyDepth();

beforeEach(() => {
  __resetLiveMazeEnds();
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
});

afterEach(() => {
  putAway();
  putAway = () => {};
});

describe('the generate commands', () => {
  it('land a card of the open shelf as one undo step', async () => {
    const empty = mapValue();
    openShelf();
    expect(await runCommand('generate.land', { card: 2 })).toMatchObject({ ok: true });
    expect(mapValue(), 'the maze stands on the map').not.toBe(empty);
    expect(s().generateApplied?.card).toBe(2);
    expect(await runCommand('history.undo')).toMatchObject({ ok: true });
    expect(mapValue()).toBe(empty);
  });

  it('clear what the landed run built', async () => {
    const empty = mapValue();
    openShelf();
    await runCommand('generate.land', { card: 0 });
    expect(mapValue()).not.toBe(empty);
    expect(await runCommand('generate.clear')).toMatchObject({ ok: true });
    expect(mapValue()).toBe(empty);
    expect(s().generateApplied, 'the card no longer stands as the landed one').toBeNull();
  });

  it('move an end of the standing maze to a cell, laying the maze again as one more undo step with its walls kept', async () => {
    const { ends, draw } = openShelfWithEnds();
    ends.toggleEnds();
    draw();
    await runCommand('generate.land', { card: 0 });
    expect(depth()).toBe(1);
    const before = draw().gates!;
    const raised = (): string[] => s().gridState!.cells.flatMap((row, y) => row.flatMap((cell, x) => (cell.terrain ? [`${x},${y}`] : [])));
    const walls = raised();

    expect(await runCommand('generate.maze_end', { end: 'exit', x: 7, y: 21 })).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(depth()).toBe(2));
    const after = draw().gates!;
    expect(after.entrance, 'the other end stays').toEqual(before.entrance);
    expect(after.exit, 'the exit moved').not.toEqual(before.exit);
    expect(s().gridState!.cells[after.exit!.y]![after.exit!.x]!.terrain ?? null, 'the exit stands on open ground').toBeNull();
    // A door is one wall cell: every other cell of the walls stands as it did.
    const doors = new Set([before, after].flatMap((g) => [g.entrance!, g.exit!]).map((c) => `${c.x},${c.y}`));
    const apart = (cells: string[]): string[] => cells.filter((c) => !doors.has(c));
    expect(apart(raised())).toEqual(apart(walls));

    expect(await runCommand('history.undo')).toMatchObject({ ok: true });
    expect(raised(), 'undo takes the one step back').toEqual(walls);
  });

  it('refuse to move an end with no shelf open, and while the ends are not being chosen', async () => {
    expect(await runCommand('generate.maze_end', { end: 'entrance', x: 5, y: 5 })).toMatchObject({ ok: false, reason: expect.stringContaining('not open') });
    const { draw } = openShelfWithEnds();
    draw();
    expect(await runCommand('generate.maze_end', { end: 'entrance', x: 5, y: 5 })).toMatchObject({ ok: false });
    expect(await runCommand('generate.maze_end', { end: 'middle', x: 5, y: 5 }), 'a maze has two ends').toMatchObject({ ok: false });
    expect(depth()).toBe(0);
  });

  it('refuse a card with no shelf open, and a place the row does not have', async () => {
    const empty = mapValue();
    expect(await runCommand('generate.land', { card: 0 })).toMatchObject({ ok: false, reason: expect.stringContaining('not open') });
    openShelf();
    expect(await runCommand('generate.land', { card: CANDIDATES + 1 })).toMatchObject({ ok: false });
    expect(await runCommand('generate.land', { card: CANDIDATES }), 'the own card has no recipe yet').toMatchObject({ ok: false });
    expect(mapValue()).toBe(empty);
  });
});
