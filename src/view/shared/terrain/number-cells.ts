/**
 * The pure plan for one chunk of the layer-number overlay: which cells inside
 * the chunk show which elevation label. The raster painter stays a thin canvas
 * loop over this; the masking rules (object footprints, hidden layers, ground
 * islet cells) live here where they can be unit-tested.
 */
import { APP_FONT_FAMILY } from '../../../assets/fonts/family';
import { getCell } from '../../../core/model/grid-model';
import { TerrainType } from '../../../core/model/types';
import type { GridState } from '../../../core/model/types';
import { entriesNear, getObjectIndex } from '../../../state/objects/object-index';
import { getPlacedObjectSize } from '../../../state/objects/object-geometry';
import { footprintCells } from '../../../core/grid/footprint';
import { bucketSpan } from '../../../core/grid/buckets';
import { cellKey } from '../../../core/grid/rect';
import { layerNumeral } from '../../../i18n/terms/layer-name';
import { numberToHexString } from '../../../core/base/color';

interface NumberCell { x: number; y: number; label: string }

/** The layer numerals' one look, on the cells' rasters in both views and on objects in 2D: bold 14px
 *  app font, white over a 3px black outline, its bottom-left `inset` px inside the cell's corner. */
export const NUMERAL_LOOK = { fontSize: 14, fontWeight: 'bold', fill: 0xffffff, stroke: 0x000000, strokeThickness: 3, inset: 3 } as const;

/** Configure `ctx` for the number-label glyphs. Call once before a batch of draws. */
export function setNumberLabelStyle(ctx: CanvasRenderingContext2D): void {
  ctx.font = `${NUMERAL_LOOK.fontWeight} ${NUMERAL_LOOK.fontSize}px ${APP_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
}

/** Draw one label (white over a black outline) with its bottom-left at (px, py). */
export function drawNumberLabel(ctx: CanvasRenderingContext2D, label: string, px: number, py: number): void {
  ctx.strokeStyle = numberToHexString(NUMERAL_LOOK.stroke);
  ctx.lineWidth = NUMERAL_LOOK.strokeThickness;
  ctx.strokeText(label, px, py);
  ctx.fillStyle = numberToHexString(NUMERAL_LOOK.fill);
  ctx.fillText(label, px, py);
}

/** Labelled cells of chunk (cx, cy). Object-covered cells are masked using the
 *  canonical macro footprint (position .. position + size − 1), matching the
 *  sprite that would cover the number. */
export function chunkNumberCells(state: GridState, cx: number, cy: number, hiddenLayers: ReadonlySet<number>): NumberCell[] {
  const { x0, y0, x1, y1 } = bucketSpan(cx, cy, state.template.width, state.template.height);
  if (x1 <= x0 || y1 <= y0) return [];

  // Occupancy mask from the spatial index — only objects near this chunk matter. Covered cells
  // (floor/ceil-expanded), not position + integer offset: a half-anchored deck (halfStep) would
  // otherwise mask no cell at all, since `position.x + dx` for a half position never lands on an
  // integer key this set's lookups (below) ever ask for.
  const occupied = new Set<string>();
  const near = entriesNear(getObjectIndex(state), { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  for (const e of near) {
    const dims = getPlacedObjectSize(e.obj);
    for (const c of footprintCells(e.obj.position.x, e.obj.position.y, dims.w, dims.h)) {
      occupied.add(cellKey(c.x, c.y));
    }
  }

  const out: NumberCell[] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (occupied.has(cellKey(x, y))) continue;
      const cell = getCell(state.cells, x, y);
      if (!cell) continue;
      if (cell.terrain && cell.terrain.type === TerrainType.None) continue;
      const elev = cell.terrain?.elevation ?? 0;
      if (hiddenLayers.has(elev)) continue;
      out.push({ x, y, label: layerNumeral(elev) });
    }
  }
  return out;
}
