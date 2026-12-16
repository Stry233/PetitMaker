// @vitest-environment jsdom
/** The 3D view's hover outline, drawn by the interface round the projected body of what a press
 *  would select: where two footprints coincide it is the body the press selects, and over ground a
 *  press picks, with nothing to select, there is none. */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { SelectionMarks } from '../../../../../ui/chrome/on-map/selection/SelectionMarks';
import { OverlayLayer3D } from '../../../../../view/map3d/layers/overlay-layer';
import { setActiveView } from '../../../../../view/active-view';
import { selectionHoverBox } from '../../../../../view/interaction/selection-hover';
import { pointerTarget } from '../../../../../view/interaction/press/pointer-target';
import type { ActiveView } from '../../../../../tools/pointer/runtime';
import { mapPoint } from '../../../../../core/grid/grids';
import type { MacroCoord } from '../../../../../core/model/types';
import type { BlockRef } from '../../../../../state/selection/selection';
import { resetStore, setStoreState } from '../../../../_support/store';
import { headlessViewVerbs } from '../../../../_support/tool-manager';
import { world, type SpecWorld } from '../../../../spec/_world';
import { spec } from '../../../../_support/spec';

const TABLE = 'furniture-glowspire-round-side-table';
const BOOK = 'decoration-whimsical-storybook';
const SOIL = 'path-tilled-soil';
const FLOWER = 'flower-protea';

interface Box { x: number; y: number; w: number; h: number }

/** The 3D view over `w`'s map, each object's body projected to the screen box `bodies` gives it,
 *  with the interface's marks standing over it. */
function view3d(w: SpecWorld, bodies: Record<string, Box>): OverlayLayer3D {
  const overlay = new OverlayLayer3D({ state: () => w.state, requestRender: () => {} });
  setStoreState({ gridState: w.state });
  setActiveView({
    projection: { objectScreenBox: (id: string) => bodies[id] ?? null },
    overlay,
    camera: {},
    ...headlessViewVerbs(),
  } as unknown as ActiveView);
  render(<SelectionMarks />);
  return overlay;
}

/** The pointer resting over map point `at` with nothing armed, as the idle pointer shows its hover. */
function hover(w: SpecWorld, overlay: OverlayLayer3D, at: MacroCoord, shown?: (ref: BlockRef) => boolean): string | undefined {
  const target = pointerTarget(w.state, mapPoint(at), undefined, shown);
  const box = selectionHoverBox(w.state, target, true, false, null);
  act(() => {
    if (box) overlay.showHover(box, box.grid, box.body);
    else overlay.clearHover();
  });
  return target.hit?.id;
}

/** The screen box the hover outline is drawn round, or null with none drawn. */
function outlined(): Box | null {
  const rect = screen.getByTestId('selection-marks').querySelector('rect');
  if (!rect) return null;
  const n = (name: string): number => Number(rect.getAttribute(name));
  return { x: n('x'), y: n('y'), w: n('width'), h: n('height') };
}

describe('the hover outline in the 3D view', () => {
  beforeEach(() => { resetStore(); });
  afterEach(() => { cleanup(); setActiveView(null); });

  spec('EDIT-93', 'goes round what stands on a table of the same footprint, as a press selects it', () => {
    const w = world();
    const at = w.openGround(3, 3);
    const table = w.place(TABLE, at.x + 1, at.y + 1);
    const book = w.place(BOOK, at.x + 1, at.y + 1);
    expect([table.refusedBy, book.refusedBy]).toEqual([[], []]);
    const bodies = { [table.id!]: { x: 10, y: 40, w: 30, h: 20 }, [book.id!]: { x: 18, y: 22, w: 12, h: 16 } };
    const overlay = view3d(w, bodies);

    expect(hover(w, overlay, { x: at.x + 1.5, y: at.y + 1.5 })).toBe(book.id);
    expect(outlined()).toEqual(bodies[book.id!]);
    overlay.dispose();
  });

  spec('EDIT-93', 'goes round what stands on a road tile of the same footprint', () => {
    const w = world();
    const at = w.openGround(3, 3);
    const soil = w.place(SOIL, at.x + 1, at.y + 1);
    const flower = w.place(FLOWER, at.x + 1, at.y + 1);
    expect([soil.refusedBy, flower.refusedBy]).toEqual([[], []]);
    const bodies = { [soil.id!]: { x: 10, y: 40, w: 30, h: 20 }, [flower.id!]: { x: 20, y: 12, w: 8, h: 30 } };
    const overlay = view3d(w, bodies);

    expect(hover(w, overlay, { x: at.x + 1.5, y: at.y + 1.5 })).toBe(flower.id);
    expect(outlined()).toEqual(bodies[flower.id!]);
    overlay.dispose();
  });

  spec('EDIT-93', 'is not drawn over a cell a press picks, though an object on a hidden floor stands there', () => {
    const w = world();
    const at = w.openGround(3, 3);
    const book = w.place(BOOK, at.x + 1, at.y + 1);
    expect(book.refusedBy).toEqual([]);
    const overlay = view3d(w, { [book.id!]: { x: 18, y: 22, w: 12, h: 16 } });

    expect(hover(w, overlay, { x: at.x + 1.5, y: at.y + 1.5 }, () => false)).toBeUndefined();
    expect(outlined()).toBeNull();
    expect(hover(w, overlay, { x: at.x + 1.5, y: at.y + 1.5 })).toBe(book.id);
    expect(outlined()).toEqual({ x: 18, y: 22, w: 12, h: 16 });
    overlay.dispose();
  });
});
