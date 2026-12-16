import type { MacroCoord, RegionCoord } from '../base/coords';
import { CHUNK_LABELS, CHUNK_SIZE } from '../game/profile';

/** A map's complete reference grid, including sea outside the saved cell rectangle. */
export interface ChunkGrid { origin: MacroCoord; columns: number; rows: number }

/** A map as its reference grid reads it: its saved size and, where it has one, its region grid. */
export type ChunkMap = { width: number; height: number; chunkGrid?: ChunkGrid };
const ZERO_ORIGIN: MacroCoord = { x: 0, y: 0 };

/** Map reference regions have their own origin; renderer culling buckets stay zero-aligned. */
export function mapChunkOrigin(template: { chunkGrid?: ChunkGrid }): MacroCoord {
  return template.chunkGrid?.origin ?? ZERO_ORIGIN;
}

/** A region row's label (`CHUNK_LABELS`). */
export function chunkRowLabel(cy: number): string {
  return CHUNK_LABELS.row(cy);
}

/** A region column's label (`CHUNK_LABELS`). */
export function chunkColumnLabel(cx: number): string {
  return CHUNK_LABELS.column(cx);
}

/** A region's name, from its column and row: the labels the map draws along its edges, row first. */
export function chunkName(cx: number, cy: number): string {
  return `${chunkRowLabel(cy)}${chunkColumnLabel(cx)}`;
}

export function mapChunkAt(template: { chunkGrid?: ChunkGrid }, x: number, y: number): RegionCoord {
  const origin = mapChunkOrigin(template);
  return { cx: Math.floor((x - origin.x) / CHUNK_SIZE), cy: Math.floor((y - origin.y) / CHUNK_SIZE) } as RegionCoord;
}

/** One load region's cells along an axis: `start` inclusive, `end` exclusive. */
export interface ChunkSpan { start: number; end: number; center: number }

function chunkSpans(length: number, origin: number): ChunkSpan[] {
  const spans: ChunkSpan[] = [];
  for (let edge = origin; edge < length; edge += CHUNK_SIZE) {
    const start = edge, end = Math.min(length, edge + CHUNK_SIZE);
    spans.push({ start, end, center: (start + end) / 2 });
  }
  return spans;
}

export function mapChunkAxes(template: ChunkMap): { columns: ChunkSpan[]; rows: ChunkSpan[] } {
  const frame = mapFrame(template);
  return { columns: chunkSpans(frame.x + frame.width, frame.x), rows: chunkSpans(frame.y + frame.height, frame.y) };
}

export interface MapFrame { x: number; y: number; width: number; height: number }

/** Presentation bounds never change the saved grid's dimensions or coordinate origin. */
export function mapFrame(template: ChunkMap): MapFrame {
  const grid = template.chunkGrid;
  return grid
    ? { ...grid.origin, width: grid.columns * CHUNK_SIZE, height: grid.rows * CHUNK_SIZE }
    : { x: 0, y: 0, width: template.width, height: template.height };
}
