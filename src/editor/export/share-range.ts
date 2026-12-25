/**
 * Save and share's range framed on the map: Choose on map folds the window away, mounted with its
 * choices, and paints Save and share's own region with the rectangle tool grown to whole load
 * regions; Done names the framed regions as the range, and Done, Cancel, Escape or the brush put
 * down any other way bring the window back. The region is cleared as the step ends.
 */
import type { GridState, MacroCoord } from '../../core/model/types';
import { mapChunkAxes, type MapFrame } from '../../core/grid/map-chunks';
import { excelMapRange, rangeLabels, wholeMapLabels } from '../../io/export/run/excel-map';
import { paintsRegion, regionOf } from '../../state/editing/region';
import type { RegionRequest } from '../../state/editing/vocabulary';
import { NO_SHARE_RANGE } from '../../state/slices/shell';
import { batchStore, useEditorStore } from '../../state/store';

const store = () => useEditorStore.getState();

const RANGE_REQUEST: RegionRequest = { tools: ['rect'], single: true, minSide: null, snapToRegions: true };

/** The region bounds setting the step found, put back as it ends; null while no step stands. */
let boundsBefore: boolean | null = null;

/** The smallest frame holding `cells`, null for none. */
function cellsFrame(cells: readonly MacroCoord[]): MapFrame | null {
  if (cells.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { x, y } of cells) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** The load regions `cells` frame, by their first and last label and how many columns and rows of
 *  regions they span; null for none. */
export function framedRegions(cells: readonly MacroCoord[], template: GridState['template']): { from: string; to: string; columns: number; rows: number } | null {
  const frame = cellsFrame(cells);
  const labels = frame ? rangeLabels(template, frame) : null;
  if (!frame || !labels) return null;
  const axes = mapChunkAxes(template);
  const count = (spans: typeof axes.columns, from: number, to: number) => spans.filter((span) => span.end > from && span.start < to).length;
  return { ...labels, columns: count(axes.columns, frame.x, frame.x + frame.width), rows: count(axes.rows, frame.y, frame.y + frame.height) };
}

const frameCells = (f: MapFrame): MacroCoord[] => {
  const cells: MacroCoord[] = [];
  for (let y = f.y; y < f.y + f.height; y++) for (let x = f.x; x < f.x + f.width; x++) cells.push({ x, y });
  return cells;
};

/** Chooses the whole map or a range of it; a range chosen with neither label typed starts as the
 *  map's first and last load region, and labels typed before are kept either way. */
export function chooseShareScope(part: boolean): void {
  const s = store();
  const { from, to } = s.shareRange;
  const start = part && !from.trim() && !to.trim() && s.gridState ? wholeMapLabels(s.gridState.template) : { from, to };
  s.setShareRange({ part, ...start });
}

/** Choose on map: folds the open window and starts the frame on the range chosen, where the labels
 *  name one; whether the step started. */
export function beginShareRange(): boolean {
  const s = store();
  if (!s.gridState || !s.modals.share || s.shareFolded) return false;
  const { part, from, to } = s.shareRange;
  const typed = part ? excelMapRange(s.gridState.template, from, to) : null;
  batchStore(() => {
    boundsBefore = store().showChunkBounds;
    store().setShareFolded(true);
    store().setShowChunkBounds(true);
    store().setRegion(typed ? frameCells(typed) : [], 'share');
    store().setSelectingRegion(true, 'share', RANGE_REQUEST);
  });
  return paintsRegion(store(), 'share');
}

/** Ends the step: the brush down, the region cleared, region bounds as they were, the window back. */
function endShareRange(): void {
  const bounds = boundsBefore;
  boundsBefore = null;
  batchStore(() => {
    const s = store();
    if (paintsRegion(s, 'share')) s.setSelectingRegion(false);
    store().setRegion([], 'share');
    if (bounds !== null) store().setShowChunkBounds(bounds);
    store().setShareFolded(false);
  });
}

/** Done: the framed regions become the range chosen, and nothing framed chooses the whole map;
 *  whether a step stood. */
export function confirmShareRange(): boolean {
  const s = store();
  if (!s.shareFolded || !s.gridState) return false;
  const frame = cellsFrame(regionOf(s, 'share'));
  const labels = frame ? rangeLabels(s.gridState.template, frame) : null;
  s.setShareRange(labels ? { part: true, ...labels } : NO_SHARE_RANGE);
  endShareRange();
  return true;
}

/** Cancel or Escape: back to the window with the range it had. */
export function leaveShareRange(): void {
  if (store().shareFolded) endShareRange();
}

/** Keeps the step honest; returns the stop. The brush put down by anything but Done or Cancel (a
 *  mode change, another region) brings the window back; the window unfolded any other way (closed,
 *  reopened) ends the step, a brush that started late included; another map ends the step and
 *  closes the window, which forgets the range. */
export function watchShareRange(): () => void {
  return useEditorStore.subscribe((s, was) => {
    if (s.gridState !== was.gridState && was.gridState && s.modals.share) {
      if (s.shareFolded) endShareRange();
      store().setModal('share', false);
      return;
    }
    if (s.shareFolded ? !paintsRegion(s, 'share') : paintsRegion(s, 'share') || boundsBefore !== null) endShareRange();
  });
}
