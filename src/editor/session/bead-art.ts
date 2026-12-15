import { createSignal } from '../../core/base/signal';
import { clampBeadPlacement, type BeadDesign, type BeadSize } from '../../core/model/bead-design';
import { generateRecordId } from '../../core/model/object-id';
import type { GridState, MacroCoord } from '../../core/model/types';
import type { MapFrame } from '../../core/grid/map-chunks';
import { beadPlanFile, beadPlanFilename, MAX_BEAD_FILE_BYTES, readBeadPlanFile, updateBeadPlans } from '../../io/bead-plans';
import { downloadBlob, downloadJSON } from '../../io/export/download';
import { readRasterImage } from '../../io/import/raster';
import { beadCopy } from '../../i18n/terms/bead-art';
import { showToast } from '../../platform/channels/toast-bus';
import { useEditorStore } from '../../state/store';
import { beadImageFrame } from '../../tools/generation/facts';
import {
  buildBeadDesign, centeredBeadOrigin, COMPACT_IMAGE_LIMIT, stencilBoxFor, type BeadBackground, type BeadFit,
  type ColorEntry, type SourceRect, type SourcePixels,
} from '../../tools/generation/stencil';
import { mapPictureFrame, renderThumbnail } from '../../view/map2d/capture/thumbnail';
import { paintBeadChart } from '../../view/shared/bead-chart';
import { layBeadDesign, previewBeadDesign, suggestBeadOrigin } from '../operations/bead-design';
import { currentEditor } from './context';

export const MAX_BEAD_IMAGE_BYTES = 24 * 1024 * 1024;
const MAX_BEAD_IMAGE_SIDE = 4096;

export interface BeadSourceImage extends SourcePixels { name: string }
export interface BeadMapPhoto {
  src: string;
  base: string;
  frame: MapFrame;
  origin: MacroCoord;
  placed: number;
  skipped: number;
}

/** Only successful cache changes reach the shelf. It reads the initial library through IO facts. */
export const beadLibraryChange = createSignal<{ selected: string | null } | null>(null);

export function saveBeadPlan(id: string | null, name: string, design: BeadDesign): string | null {
  const key = id ?? generateRecordId('bead');
  const saved = updateBeadPlans((all) => {
    const plan = { id: key, name: name || `${beadCopy.unnamed_plan} ${all.length + 1}`, design };
    const updating = all.some((item) => item.id === key);
    return updating ? all.map((item) => item.id === key ? plan : item) : [...all, plan];
  });
  if (!saved) { showToast(beadCopy.cache_error, 'error'); return null; }
  useEditorStore.getState().setBeadPlacement(null);
  beadLibraryChange.emit({ selected: key });
  showToast(beadCopy.saved_plan);
  return key;
}

export function deleteBeadPlan(id: string): void {
  if (!updateBeadPlans((all) => all.filter((plan) => plan.id !== id))) {
    showToast(beadCopy.cache_error, 'error');
    return;
  }
  beadLibraryChange.emit({ selected: null });
}

export async function importBeadPlan(file: File): Promise<void> {
  try {
    if (file.size > MAX_BEAD_FILE_BYTES) throw new Error('Bead file too large');
    const imported = readBeadPlanFile(JSON.parse(await file.text()));
    if (!imported) throw new Error('Invalid bead file');
    saveBeadPlan(null, imported.name, imported.design);
  } catch {
    showToast(beadCopy.invalid_plan, 'error');
  }
}

export function exportBeadPlan(design: BeadDesign, name: string): void {
  downloadJSON(JSON.stringify(beadPlanFile(name, design)), beadPlanFilename(name, 'json'));
}

export async function decodeBeadImage(file: File): Promise<BeadSourceImage> {
  if (!file.type.startsWith('image/') || file.size > MAX_BEAD_IMAGE_BYTES) throw new Error('Invalid bead image');
  const { width, height, pixels: data } = await readRasterImage(file, MAX_BEAD_IMAGE_SIDE);
  return { name: file.name, width, height, data };
}

/** Bound the raster before sampling. Size it by the selected part of the original, then carry that
 * same rectangle into the reduced raster's coordinates so a small crop keeps its source detail. */
function beadSamplePixels(canvas: HTMLCanvasElement | null, source: SourcePixels, size: BeadSize, fit: BeadFit, crop: SourceRect | null) {
  const selected = fit === 'manual' ? crop : null;
  const original = { pixels: source, crop: selected };
  if (!canvas) return original;
  const frame = beadImageFrame(source, size, fit, selected) ?? source;
  const scale = Math.min(1, 2048 / Math.max(source.width, source.height),
    8 * Math.max(size.width, COMPACT_IMAGE_LIMIT) / frame.width, 8 * Math.max(size.height, COMPACT_IMAGE_LIMIT) / frame.height);
  if (scale === 1) return original;
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const reduced = document.createElement('canvas');
  reduced.width = width;
  reduced.height = height;
  try {
    const ctx = reduced.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, width, height);
    const sx = width / source.width, sy = height / source.height;
    return {
      pixels: { width, height, data: ctx.getImageData(0, 0, width, height).data },
      crop: selected && { x: selected.x * sx, y: selected.y * sy, width: selected.width * sx, height: selected.height * sy },
    };
  } finally { reduced.width = 0; reduced.height = 0; }
}

export function makeBeadChart(canvas: HTMLCanvasElement | null, source: SourcePixels, size: BeadSize, palette: readonly ColorEntry[], options: {
  fit: BeadFit; crop: SourceRect | null; background: BeadBackground; contrast: number; dither: boolean;
}): BeadDesign {
  const sampled = beadSamplePixels(canvas, source, size, options.fit, options.crop);
  const design = buildBeadDesign(sampled.pixels, size, palette, { ...options, crop: sampled.crop });
  if (!design) throw new Error('Image could not be sampled');
  return design;
}

export const beadPlanetBounds = (map: GridState | null) => stencilBoxFor(map, []);

/** Find an open spot for a custom chart, while using the buildable extent for planet-wide charts. */
export function suggestBeadPlacement(map: GridState | null, design: BeadSize): MacroCoord | null {
  const bounds = beadPlanetBounds(map);
  return map && bounds ? suggestBeadOrigin(map, design, centeredBeadOrigin(design, bounds, map.template)) : null;
}

export function beadPlacementOrigin(map: GridState | null, current: BeadDesign | null, planet: ReturnType<typeof beadPlanetBounds>,
  { suggested, moved, wholePlanet }: { suggested?: MacroCoord | null; moved?: MacroCoord; wholePlanet: boolean }): MacroCoord | null {
  if (!map || !current || !planet || current.width > map.template.width || current.height > map.template.height) return null;
  const origin = wholePlanet ? planet.origin : suggested ?? centeredBeadOrigin(current, planet, map.template);
  return clampBeadPlacement(moved ?? origin, map.template, current);
}

function readyBeadEditor(map: GridState | null) {
  const editor = currentEditor();
  if (!editor || editor.state !== map || editor.executor.heldOpen()) throw new Error('Map unavailable');
  return editor;
}

export function placeBeadChart(map: GridState | null, design: BeadDesign, at: MacroCoord) {
  return layBeadDesign(readyBeadEditor(map), design, at);
}

export async function captureBeadMap(
  map: GridState | null, design: BeadDesign, origin: MacroCoord, version: string, previousBase?: string,
): Promise<BeadMapPhoto> {
  const editor = readyBeadEditor(map);
  const frame = mapPictureFrame(editor.state);
  const laid = previewBeadDesign(editor, design, origin);
  const [base, src] = await Promise.all([
    previousBase ?? renderThumbnail(editor.state, 960, { notes: null, version }),
    renderThumbnail(laid.state, 960, { notes: null }),
  ]);
  if (!src || !base) throw new Error('Preview unavailable');
  return { base, src, frame, origin, placed: laid.placed, skipped: laid.skipped };
}

export async function exportBeadPNG(design: BeadDesign, grid: boolean, name: string, current: () => boolean): Promise<void> {
  const canvas = document.createElement('canvas');
  try {
    if (!paintBeadChart(canvas, design, grid)) throw new Error('Canvas unavailable');
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => {
      if (value) resolve(value); else reject(new Error('PNG unavailable'));
    }, 'image/png'));
    if (current()) downloadBlob(blob, beadPlanFilename(name, 'png'));
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
