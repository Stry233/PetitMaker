/**
 * The frames a picture of the map is captured on: the cells a box of cells or a whole map shows once
 * terrain's half-cell bleed is counted, the box a given capture came from, and the band the
 * separately rendered layers of one picture share.
 */
import { TERRAIN_GRID_OFFSET } from './grid-convert';
import { mapFrame, type ChunkMap, type MapFrame } from './map-chunks';

/** A rectangle of macro cells a picture is framed on, where the whole template is not the answer. */
export interface CellFrame { x: number; y: number; width: number; height: number }

/** The frame that captures the cells `box` covers: grown up and left by the part of its first
 *  column's and row's terrain that shows past it, where the map has terrain (from cell 0), and kept
 *  where the box already reaches past that. */
export function cellsCaptureFrame(box: MapFrame): MapFrame {
  const x = Math.min(box.x, Math.max(box.x, 0) + TERRAIN_GRID_OFFSET.x);
  const y = Math.min(box.y, Math.max(box.y, 0) + TERRAIN_GRID_OFFSET.y);
  return { x, y, width: box.x + box.width - x, height: box.y + box.height - y };
}

/** The box whose capture (`cellsCaptureFrame`) is exactly `frame`: the terrain bleed left out of it. */
export function cellsCapturing(frame: MapFrame): MapFrame {
  const along = (at: number, offset: number): number => (at >= offset ? at - offset : at);
  const x = along(frame.x, TERRAIN_GRID_OFFSET.x), y = along(frame.y, TERRAIN_GRID_OFFSET.y);
  return { x, y, width: frame.x + frame.width - x, height: frame.y + frame.height - y };
}

/** Keep terrain's half-cell bleed where the surrounding sea does not already cover it. */
export function mapCaptureFrame(template: ChunkMap): MapFrame {
  return cellsCaptureFrame(mapFrame(template));
}

/** `range` held to the saved grid, or null when none of it lies on the map. */
export function rangeOnMap(template: ChunkMap, range: MapFrame): MapFrame | null {
  const x = Math.max(0, range.x), y = Math.max(0, range.y);
  const right = Math.min(template.width, range.x + range.width), bottom = Math.min(template.height, range.y + range.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

/** The frame a picture is captured on: a range of cells held to the map (`rangeOnMap`) with terrain's
 *  bleed, or the whole map's. */
export function pictureCaptureFrame(template: ChunkMap, range?: MapFrame | null): MapFrame {
  return range ? cellsCaptureFrame(range) : mapCaptureFrame(template);
}

/** The same cell frame as the 2D capture, so separately rendered maps, grids and annotations align. */
interface BandGeometry {
  /** Top-left of the capture in saved cell coordinates, including surrounding sea or terrain bleed. */
  originX: number;
  originY: number;
  widthCells: number;
  heightCells: number;
}

export function bandGeometry(t: ChunkMap): BandGeometry {
  const frame = mapCaptureFrame(t);
  return { originX: frame.x, originY: frame.y, widthCells: frame.width, heightCells: frame.height };
}
