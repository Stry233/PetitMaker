/** Whether a place on the map is in the user's sight, read through a flat projection. */
import { describe, expect, it } from 'vitest';
import { placeInSight } from '../../../../view/shared/viewport/place-sight';

/** Screen px to a cell, with the map's origin at the window's. */
const PX = 10;
const flat = { cellToScreen: (x: number, y: number) => ({ x: x * PX, y: y * PX, scale: 1 }) };
const WINDOW = { left: 0, top: 0, width: 800, height: 600 };

describe('placeInSight', () => {
  it('holds for a place drawn on the window', () => {
    expect(placeInSight(flat, { x: 10, y: 10, w: 20, h: 10 }, WINDOW)).toBe(true);
  });

  it('fails for a place drawn off the window', () => {
    expect(placeInSight(flat, { x: 100, y: 10, w: 20, h: 10 }, WINDOW)).toBe(false);
    expect(placeInSight(flat, { x: 10, y: -40, w: 20, h: 10 }, WINDOW)).toBe(false);
  });

  it('fails for a place under a surface standing over the map', () => {
    const panel = { left: 0, top: 0, width: 420, height: 540 };
    expect(placeInSight(flat, { x: 10, y: 10, w: 20, h: 10 }, WINDOW, [panel])).toBe(false);
    expect(placeInSight(flat, { x: 50, y: 10, w: 20, h: 10 }, WINDOW, [panel])).toBe(true);
  });

  it('fails for a place behind the camera', () => {
    const behind = { cellToScreen: () => ({ x: 400, y: 300, scale: 1, behind: true }) };
    expect(placeInSight(behind, { x: 10, y: 10, w: 20, h: 10 }, WINDOW)).toBe(false);
  });
});
