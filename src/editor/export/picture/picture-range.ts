/**
 * The part of the map a share picture shows: the range named in Save and share (`shareRange`), held
 * to the map, with the map that holds only it (`io/export/partial-map.ts`). A range chosen needs both
 * labels; labels the map has no region for, an empty one included, name no range, and the window
 * refuses the export.
 */
import { rangeOnMap } from '../../../core/grid/capture-frame';
import type { MapFrame } from '../../../core/grid/map-chunks';
import type { GridState } from '../../../core/model/types';
import { deriveSummary } from '../../../core/provenance/policy';
import type { MapProvenanceSummary } from '../../../core/provenance/types';
import { partialMap } from '../../../io/export/partial-map';
import { excelMapRange } from '../../../io/export/run/excel-map';
import type { ShareRange } from '../../../state/slices/shell';
import { useEditorStore } from '../../../state/store';

export interface PictureRange {
  /** The cells the picture shows, held to the map. */
  cells: MapFrame;
  /** The map holding only them, which the picture draws and its share code carries. */
  map: GridState;
  /** What its own origin record says, for the badge, the footer and the code; null without a record. */
  summary: MapProvenanceSummary | null;
}

function rangeOf(state: GridState, cells: MapFrame): PictureRange {
  const map = partialMap(state, cells);
  const record = map.provenance;
  return { cells, map, summary: record ? deriveSummary(record.cellTaint, record.objectTaint, record.session) : null };
}

/** The last range built, kept while its map and the map's content stand, so a window asking at every
 *  render gets the same map back. */
let last: { state: GridState; key: string; range: PictureRange } | null = null;

/** What `named` makes of `state`'s picture: the whole map, a range, or labels that name none. */
export function pictureRange(state: GridState, named: ShareRange): { kind: 'whole' } | { kind: 'range'; range: PictureRange } | { kind: 'invalid' } {
  if (!named.part) return { kind: 'whole' };
  const frame = excelMapRange(state.template, named.from, named.to);
  const cells = frame ? rangeOnMap(state.template, frame) : null;
  if (!cells) return { kind: 'invalid' };
  const key = JSON.stringify([cells, state.cellsVersion, state.objectsVersion, useEditorStore.getState().annotationsEpoch, state.notes ?? null]);
  if (last?.state !== state || last.key !== key) last = { state, key, range: rangeOf(state, cells) };
  return { kind: 'range', range: last.range };
}
