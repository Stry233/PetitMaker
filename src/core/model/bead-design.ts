import { clamp } from '../base/math';
import type { MacroCoord } from './types';

/** A chart keeps the road assigned to each cell, including manual edits and empty cells. */
export interface BeadSize { width: number; height: number }
export interface BeadMaterial { catalogId: string; rgb: number }
export interface BeadDesign extends BeadSize { cells: readonly (BeadMaterial | null)[] }
export interface BeadPlan { id: string; name: string; design: BeadDesign }

/** Keep the window's movable preview inside the map without resizing the chart. */
export function clampBeadPlacement(at: MacroCoord, map: BeadSize, design: BeadSize): MacroCoord {
  return {
    x: clamp(at.x, 0, Math.max(0, map.width - design.width)),
    y: clamp(at.y, 0, Math.max(0, map.height - design.height)),
  };
}
