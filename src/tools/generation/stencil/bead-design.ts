/** A bead design keeps the exact road assigned to each cell, including manual edits. */
import type { MacroCoord } from '../../../core/model/types';
import type { BeadDesign, BeadSize } from '../../../core/model/bead-design';
import { clamp } from '../../../core/base/math';
import { COVERAGE_ON, nearestByColor } from './stencil';
import type { SourceRect } from './stencil-crop';
import type { ColorEntry } from './stencil-palette';
import { matchWithDiffusion, stencilFromPixels, type SourcePixels } from './stencil-sample';

export type BeadFit = 'contain' | 'cover' | 'manual';
export type BeadBackground = 'transparent' | 'auto' | 'white';
export interface BeadCropEdge { x: -1 | 0 | 1; y: -1 | 0 | 1 }

/** Cover uses a centred crop of the destination's shape. A free selection stays in source pixels. */
export function beadImageFrame(source: BeadSize, target: BeadSize | null, fit: BeadFit, crop: SourceRect | null): SourceRect | null {
  if (fit === 'manual') return crop;
  if (fit !== 'cover' || !target) return null;
  const scale = Math.max(target.width / source.width, target.height / source.height);
  const width = Math.min(source.width, target.width / scale);
  const height = Math.min(source.height, target.height / scale);
  return { x: (source.width - width) / 2, y: (source.height - height) / 2, width, height };
}

/** A drag can start in any corner; a collapsed axis still selects one source pixel. */
export function drawBeadCrop(source: BeadSize, from: MacroCoord, to: MacroCoord): SourceRect {
  const x = clamp(Math.min(from.x, to.x), 0, source.width - 1);
  const y = clamp(Math.min(from.y, to.y), 0, source.height - 1);
  return { x, y, width: clamp(Math.max(from.x, to.x), x + 1, source.width) - x, height: clamp(Math.max(from.y, to.y), y + 1, source.height) - y };
}

/** Move the frame when no handle is held, or resize only the edges that the handle names. */
export function adjustBeadCrop(source: BeadSize, crop: SourceRect, delta: MacroCoord, edge?: BeadCropEdge): SourceRect {
  if (!edge) return { ...crop, x: clamp(crop.x + delta.x, 0, source.width - crop.width), y: clamp(crop.y + delta.y, 0, source.height - crop.height) };
  const right = crop.x + crop.width, bottom = crop.y + crop.height;
  const x = edge.x < 0 ? clamp(crop.x + delta.x, 0, right - 1) : crop.x;
  const y = edge.y < 0 ? clamp(crop.y + delta.y, 0, bottom - 1) : crop.y;
  const endX = edge.x > 0 ? clamp(right + delta.x, x + 1, source.width) : right;
  const endY = edge.y > 0 ? clamp(bottom + delta.y, y + 1, source.height) : bottom;
  return { x, y, width: endX - x, height: endY - y };
}

/** Keep a custom canvas its requested size when centering it over the current buildable extent. */
export function centeredBeadOrigin(size: BeadSize, bounds: BeadSize & { origin: MacroCoord }, map: BeadSize): MacroCoord {
  return {
    x: Math.max(0, Math.min(map.width - size.width, bounds.origin.x + Math.floor((bounds.width - size.width) / 2))),
    y: Math.max(0, Math.min(map.height - size.height, bounds.origin.y + Math.floor((bounds.height - size.height) / 2))),
  };
}

function whiteBackdrop(source: SourcePixels): SourcePixels {
  const data = source.data.slice();
  for (let i = 0; i < data.length; i += 4) {
    const opacity = data[i + 3]! / 255;
    for (let channel = 0; channel < 3; channel++) {
      data[i + channel] = Math.round(255 + (data[i + channel]! - 255) * opacity);
    }
    data[i + 3] = 255;
  }
  return { ...source, data };
}

function contrastColor(rgb: number, contrast: number): number {
  const channel = (shift: number): number => Math.max(0, Math.min(255, Math.round(128 + (((rgb >> shift) & 255) - 128) * contrast)));
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** Use the stencil's area and alpha sampling, then choose one road per covered cell. */
export function buildBeadDesign(source: SourcePixels, size: BeadSize, palette: readonly ColorEntry[], options: {
  fit: BeadFit; crop: SourceRect | null; background: BeadBackground; contrast: number; dither: boolean;
}): BeadDesign | null {
  const { fit, crop, background, contrast, dither } = options;
  const rect = beadImageFrame(source, size, fit, crop);
  const stencil = stencilFromPixels(background === 'white' ? whiteBackdrop(source) : source, size, {
    background: background === 'auto', trim: false, ...(rect ? { frame: rect } : {}),
  });
  if (!stencil) return null;
  const wanted = (i: number): number | null => stencil.coverage[i]! >= COVERAGE_ON ? contrastColor(stencil.color[i]!, contrast) : null;
  const pick = (rgb: number) => nearestByColor(palette, rgb);
  const cells = dither && stencil.nature !== 'flat'
    ? matchWithDiffusion(stencil, wanted, pick, (entry) => entry.rgb)
    : Array.from({ length: size.width * size.height }, (_, i) => {
      const rgb = wanted(i);
      return rgb === null ? null : pick(rgb);
    });
  return { ...size, cells };
}
