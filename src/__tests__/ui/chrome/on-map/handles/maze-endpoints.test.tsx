// @vitest-environment jsdom
/** The maze's marks on the map: each stands on the terrain cell it names, and a drop reads the terrain cell under its tip. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { GRIDS, TERRAIN_GRID } from '../../../../../core/game/profile';
import { gridCellCentre } from '../../../../../core/grid/grids';
import type { MacroCoord } from '../../../../../core/model/types';
import { I18nProvider } from '../../../../../i18n/context';
import { useEditorStore } from '../../../../../state/store';
import { MazeEndpoints } from '../../../../../ui/chrome/on-map/handles/MazeEndpoints';

/** Screen px per cell of the pictured view. */
const TILE = 20;

vi.mock('../../../../../view/active-view', () => ({
  getActiveView: () => ({ projection: {
    cellToScreen: (x: number, y: number) => ({ x: x * 20, y: y * 20, scale: 20 }),
    screenToPoint: (x: number, y: number) => ({ x: x / 20, y: y / 20 }),
  } }),
  onActiveViewChange: () => () => {},
  onProjectionChange: () => () => {},
}));

const CELL = { x: 10, y: 10 };
let moves: { which: string; cell: MacroCoord; dropped: boolean }[];

beforeEach(() => {
  moves = [];
  useEditorStore.setState({ locale: 'en' });
  render(
    <I18nProvider>
      <MazeEndpoints ends={{ entrance: { cell: CELL, kind: 'target' }, exit: null }} onMove={(which, cell, dropped) => moves.push({ which, cell, dropped })} />
    </I18nProvider>,
  );
});
afterEach(() => { cleanup(); });

/** The map point a mark's tip stands on. */
function tipOf(mark: HTMLElement): { x: number; y: number } {
  return { x: parseFloat(mark.style.left) / TILE, y: parseFloat(mark.style.top) / TILE };
}

// jsdom's pointer events carry no coordinates; a MouseEvent under the pointer event's name has them.
const at = (type: string, point: { x: number; y: number }): MouseEvent =>
  new MouseEvent(type, { clientX: point.x * TILE, clientY: point.y * TILE, bubbles: true });

it('stands on the middle of the terrain cell it names', () => {
  expect(tipOf(screen.getByTestId('shell-gate-entrance'))).toEqual(gridCellCentre(GRIDS[TERRAIN_GRID], CELL));
});

it('drops on the terrain cell under its tip, anywhere in that cell', () => {
  const mark = screen.getByTestId('shell-gate-entrance');
  // Terrain cell (12, 10) covers the map points from 11.5 up to 12.5 across and 9.5 up to 10.5 down.
  for (const point of [{ x: 11.6, y: 9.7 }, { x: 12.4, y: 10.4 }, { x: 11.6, y: 10.4 }, { x: 12.4, y: 9.7 }]) {
    moves = [];
    act(() => {
      mark.dispatchEvent(at('pointerdown', tipOf(mark)));
      window.dispatchEvent(at('pointermove', point));
      window.dispatchEvent(at('pointerup', point));
    });
    expect(moves.at(-1), `a drop at ${point.x}, ${point.y}`).toEqual({ which: 'entrance', cell: { x: 12, y: 10 }, dropped: true });
  }
});

it('drops where the pointer last was once the window loses the focus, and follows the pointer no further', () => {
  const mark = screen.getByTestId('shell-gate-entrance');
  act(() => {
    mark.dispatchEvent(at('pointerdown', tipOf(mark)));
    window.dispatchEvent(at('pointermove', { x: 12, y: 10 }));
    window.dispatchEvent(new Event('blur'));
  });
  expect(moves.at(-1)).toEqual({ which: 'entrance', cell: { x: 12, y: 10 }, dropped: true });
  const heard = moves.length;
  act(() => {
    window.dispatchEvent(at('pointermove', { x: 15, y: 12 }));
    window.dispatchEvent(at('pointerup', { x: 15, y: 12 }));
  });
  expect(moves).toHaveLength(heard);
});
