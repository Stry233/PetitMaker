/** Putting a stroke's cells back restores the corner cuts the stroke's repairs squared. */
import { describe, expect, it } from 'vitest';
import { paintTerrainCommand, trimTerrainCommand } from '../../../../core/model/command-build';
import { StrokePreimage, restoreStroke } from '../../../../tools/pointer/paint/restore';
import { rect, TerrainType, world } from '../../../spec/_world';

describe('restoring a stroke', () => {
  it('puts back the cuts of a hill that the stroke joined to a plateau', () => {
    const w = world();
    const at = w.openGround(9, 5);
    const gap = { x: at.x + 3, y: at.y + 1 }, hill = { x: at.x + 4, y: at.y + 1 };
    expect(w.stroke(rect(at, 3, 3), TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.stroke([hill], TerrainType.Mountain, 1).ok).toBe(true);
    expect(w.sandbox.execute(trimTerrainCommand(hill.x, hill.y, ['tri-SE', 'tri-SW', 'tri-NE', 'tri-NW'])).success).toBe(true);
    const before = w.fingerprint();

    // Filling the gap joins the hill to the plateau, which squares the hill's two west corners.
    const executor = w.sandbox.executor;
    const stroke = executor.beginStroke();
    expect(executor.execute(paintTerrainCommand([gap], TerrainType.Mountain, 1)).success).toBe(true);
    const preimage = new StrokePreimage();
    preimage.record(stroke.entries());
    stroke.commit();
    expect(w.state.cells[hill.y]![hill.x]!.terrain?.corners).toEqual(['square', 'tri-SW', 'square', 'tri-NW']);

    const back = executor.beginStroke();
    expect(restoreStroke({ state: w.state, execute: (cmd) => executor.execute(cmd) }, preimage)).toBe(true);
    back.commit();
    expect(w.fingerprint()).toBe(before);
    expect(w.state.cells[hill.y]![hill.x]!.terrain?.corners).toEqual(['tri-SE', 'tri-SW', 'tri-NE', 'tri-NW']);
  });
});
