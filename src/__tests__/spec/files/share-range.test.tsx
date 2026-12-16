// @vitest-environment jsdom
/**
 * The share range chosen on the map: Choose on map folds Save and share away, the region bar frames
 * whole load regions, and Done or Escape brings the window back with its choices.
 */
import { afterEach, beforeEach, describe, expect } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { ShareWindow } from '../../../ui/chrome/modals/export/ShareWindow';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { paintsRegion, regionOf } from '../../../state/editing/region';
import { NO_SHARE_RANGE } from '../../../state/slices/shell';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { pressCommand } from '../../../editor/commands/run';
import { backOut } from '../../../editor/back/back-out';
import { watchShareRange } from '../../../editor/export/share-range';
import { excelMapRange } from '../../../io/export/run/excel-map';
import type { MacroCoord } from '../../../core/model/types';
import { setStoreState } from '../../_support/store';
import { makeState } from '../../_support/map-state';

const Wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;
const en = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);
const store = () => useEditorStore.getState();

/** A map of eight by eight load regions with Save and share open at Excel Terrain. */
function openExcel() {
  const state = makeState(128, 128);
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
  store().openShare('friend');
  render(<ShareWindow />, { wrapper: Wrapper });
  fireEvent.click(screen.getByRole('button', { name: en('export.excel_title') }));
  return state;
}

const cellsOf = (from: string, to: string): MacroCoord[] => {
  const f = excelMapRange(store().gridState!.template, from, to)!;
  const cells: MacroCoord[] = [];
  for (let y = f.y; y < f.y + f.height; y++) for (let x = f.x; x < f.x + f.width; x++) cells.push({ x, y });
  return cells;
};
const bounds = (cells: readonly MacroCoord[]) => ({
  x0: Math.min(...cells.map((c) => c.x)), y0: Math.min(...cells.map((c) => c.y)),
  x1: Math.max(...cells.map((c) => c.x)), y1: Math.max(...cells.map((c) => c.y)),
});
const field = (key: 'export.excel_from' | 'export.excel_to') => within(screen.getByRole('dialog')).getByLabelText(en(key));
const type = (key: 'export.excel_from' | 'export.excel_to', value: string) => fireEvent.change(field(key), { target: { value } });
const choose = () => fireEvent.click(screen.getByRole('button', { name: en('export.range_pick') }));

describe('the share range chosen on the map', () => {
  let stop: () => void = () => {};
  beforeEach(() => { localStorage.clear(); stop = watchShareRange(); });
  afterEach(() => { stop(); cleanup(); act(() => { store().setModal('share', false); }); });

  spec('FILE-45', 'Choose on map folds the window, and Done writes the framed regions back with every choice kept', () => {
    openExcel();
    fireEvent.click(screen.getByRole('button', { name: en('export.excel_boundary_dash') }));
    choose();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(paintsRegion(store(), 'share')).toBe(true);
    act(() => { store().setRegion(cellsOf('D3', 'G5'), 'share'); });
    act(() => { pressCommand('share.range_done'); });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(field('export.excel_from')).toHaveProperty('value', 'D3');
    expect(field('export.excel_to')).toHaveProperty('value', 'G5');
    expect(screen.getByRole('button', { name: en('export.excel_boundary_dash') }).getAttribute('aria-pressed')).toBe('true');
    expect(paintsRegion(store(), 'share')).toBe(false);
  });

  spec('FILE-45', 'the frame starts on the typed range, and Escape returns to the window with it unchanged', () => {
    openExcel();
    type('export.excel_from', 'G5');
    type('export.excel_to', 'D3');
    choose();
    expect(bounds(regionOf(store(), 'share'))).toEqual(bounds(cellsOf('D3', 'G5')));
    act(() => { backOut(); });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(store().shareRange).toEqual({ from: 'G5', to: 'D3' });
    expect(paintsRegion(store(), 'share')).toBe(false);
  });

  spec('FILE-45', 'a typed label that names no region starts an empty frame', () => {
    openExcel();
    type('export.excel_from', 'Z9');
    choose();
    expect(regionOf(store(), 'share')).toEqual([]);
    expect(paintsRegion(store(), 'share')).toBe(true);
  });

  spec('FILE-45', 'another map opened during the step ends it, closes the window and forgets the range', () => {
    openExcel();
    type('export.excel_from', 'B2');
    choose();
    const other = makeState(64, 64);
    act(() => { setStoreState({ gridState: other, commandExecutor: createExecutor(other, createDefaultRegistry()) }); });
    expect(paintsRegion(store(), 'share')).toBe(false);
    expect(store().modals.share).toBe(false);
    expect(store().shareRange).toEqual(NO_SHARE_RANGE);
  });

  spec('FILE-45', 'leaving the region bar another way unfolds the window', () => {
    openExcel();
    choose();
    act(() => { store().setSelectingRegion(false); });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(store().shareFolded).toBe(false);
  });

  spec('FILE-45', 'the window reopened during the step ends the step and puts region bounds back', () => {
    openExcel();
    const boundsBefore = store().showChunkBounds;
    choose();
    act(() => { store().setModal('share', false); store().openShare('friend'); });
    expect(paintsRegion(store(), 'share')).toBe(false);
    expect(store().shareFolded).toBe(false);
    expect(store().showChunkBounds).toBe(boundsBefore);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  spec('FILE-45', 'a frame step that starts late, after the window came back, is put down', () => {
    openExcel();
    act(() => { store().setSelectingRegion(true, 'share', { tools: ['rect'], single: true, minSide: null, snapToRegions: true }); });
    expect(paintsRegion(store(), 'share')).toBe(false);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
