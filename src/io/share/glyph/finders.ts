// Where a picture holds a code: the finder pairs of a band, the geometry they give, and the samples
// every reading of the band takes at it.
import { GRID_COLS, TOP_ROWS, FINDER } from './geometry';
import type { GlyphPlan } from './profiles';
import { rgbToYcc, type RGB } from './palette';
import { median } from '../../../core/base/math';

interface Component { minx: number; maxx: number; miny: number; maxy: number; count: number }
/** `rise` is the height of one base row where a tall band's second finder pair measured it; a
 *  ribbon's rows are as high as its `module` is wide. */
export interface Geometry { ox: number; oy: number; module: number; rise?: number }

export function luminance(color: RGB): number {
  return rgbToYcc(color[0], color[1], color[2])[0];
}

/** An RGBA pixel buffer and its size. */
export interface Raster { rgba: Uint8Array; width: number; height: number }

/** Median RGB over the inner half of a pixel rectangle. */
export function sampleRect(img: Raster, box: { x0: number; y0: number; w: number; h: number }): RGB | null {
  const { rgba, width, height } = img;
  const { x0, y0, w, h } = box;
  const xa = Math.ceil(x0 + w * 0.25);
  const xb = Math.floor(x0 + w * 0.75);
  const ya = Math.ceil(y0 + h * 0.25);
  const yb = Math.floor(y0 + h * 0.75);
  const red: number[] = [];
  const green: number[] = [];
  const blue: number[] = [];
  const push = (x: number, y: number): void => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = (y * width + x) * 4;
    red.push(rgba[index]!);
    green.push(rgba[index + 1]!);
    blue.push(rgba[index + 2]!);
  };
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) push(x, y);
  }
  if (red.length === 0) push(Math.round(x0 + w / 2), Math.round(y0 + h / 2));
  return red.length > 0 ? [median(red, 'lower'), median(green, 'lower'), median(blue, 'lower')] : null;
}

/** How many of the darkest pairs are measured as finders. */
const FINDER_PAIRS = 4;

/** The share of its bounding box a dark shape must fill to be a finder, and the share a second look takes. */
const FINDER_FILL = 0.55;
const FINDER_FILL_BEYOND = 0.4;

/** Finder separation distinguishes the share band from dark shapes elsewhere in the image. With
 *  `beyond`, a second look for a band a resize shrank: strong recompression eats a small
 *  finder's rim until it fills too little of its box, and the band's dark modules clump into shapes
 *  that outweigh it, so thinner shapes count and every pair is measured until enough give a band. */
export function findFinders(img: Raster, beyond = false): Geometry[] {
  const { rgba, width, height } = img;
  const dark = (pixel: number) => rgba[pixel * 4]! + rgba[pixel * 4 + 1]! + rgba[pixel * 4 + 2]! < 100;
  const seen = new Uint8Array(width * height);
  const components: Component[] = [];
  // A shape is filled a run of a row at a time, and the list holds one pixel of each run still to
  // fill: a pixel at a time, a dark shape of millions of pixels kept a list of millions.
  const pending: number[] = [];
  for (let pixel = 0; pixel < width * height; pixel++) {
    if (seen[pixel] || !dark(pixel)) continue;
    let minx = width;
    let maxx = 0;
    let miny = height;
    let maxy = 0;
    let count = 0;
    pending.push(pixel);
    while (pending.length > 0) {
      let current = pending.pop()!;
      if (seen[current]) continue;
      const y = Math.floor(current / width);
      const first = y * width;
      const last = first + width - 1;
      while (current > first && !seen[current - 1] && dark(current - 1)) current--;
      minx = Math.min(minx, current - first);
      miny = Math.min(miny, y);
      maxy = Math.max(maxy, y);
      // Whether the pixel before this one, in the row above and in the row below, was dark and unfilled: only a run's first pixel joins the list.
      let above = false;
      let below = false;
      for (; current <= last && !seen[current] && dark(current); current++) {
        seen[current] = 1;
        count++;
        if (y > 0) {
          const open = !seen[current - width] && dark(current - width);
          if (open && !above) pending.push(current - width);
          above = open;
        }
        if (y < height - 1) {
          const open = !seen[current + width] && dark(current + width);
          if (open && !below) pending.push(current + width);
          below = open;
        }
      }
      maxx = Math.max(maxx, current - 1 - first);
      if (count > width * height) return [];
    }
    const componentWidth = maxx - minx + 1;
    const componentHeight = maxy - miny + 1;
    if (
      componentWidth >= 6
      && componentHeight >= 6
      && count > (beyond ? FINDER_FILL_BEYOND : FINDER_FILL) * componentWidth * componentHeight
      && componentWidth / componentHeight > 0.6
      && componentWidth / componentHeight < 1.66
    ) {
      components.push({ minx, maxx, miny, maxy, count });
    }
  }
  if (components.length < 2) return [];

  components.sort((a, b) => b.count - a.count);
  const candidates = components.slice(0, 64);
  const pairs: { left: Component; right: Component; score: number }[] = [];
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i]!;
      const b = candidates[j]!;
      const aw = a.maxx - a.minx + 1;
      const ah = a.maxy - a.miny + 1;
      const bw = b.maxx - b.minx + 1;
      const bh = b.maxy - b.miny + 1;
      if (Math.min(aw, bw) / Math.max(aw, bw) < 0.7 || Math.min(ah, bh) / Math.max(ah, bh) < 0.7) continue;
      if (Math.abs(a.miny - b.miny) > Math.max(ah, bh)) continue;
      const acx = (a.minx + a.maxx) / 2;
      const bcx = (b.minx + b.maxx) / 2;
      const spanInFinderWidths = Math.abs(acx - bcx) / ((aw + bw) / 2);
      if (spanInFinderWidths < 28 || spanInFinderWidths > 60) continue;
      const [left, right] = acx < bcx ? [a, b] : [b, a];
      pairs.push({ left, right, score: a.count + b.count });
    }
  }
  pairs.sort((a, b) => b.score - a.score);

  const geometries: Geometry[] = [];
  let measured = 0;
  for (const { left, right } of beyond ? pairs : pairs.slice(0, FINDER_PAIRS)) {
    if (measured === 2 * FINDER_PAIRS) break;
    const before = geometries.length;
    const leftCx = (left.minx + left.maxx + 1) / 2;
    const rightCx = (right.minx + right.maxx + 1) / 2;
    const leftCy = (left.miny + left.maxy + 1) / 2;
    const rightCy = (right.miny + right.maxy + 1) / 2;
    const centeredModule = (rightCx - leftCx) / (GRID_COLS - FINDER);
    const candidatesForPair: Geometry[] = [
      {
        module: centeredModule,
        ox: leftCx - FINDER * centeredModule / 2,
        oy: (leftCy + rightCy) / 2 - FINDER * centeredModule / 2,
      },
      {
        module: (right.maxx - left.minx + 1) / GRID_COLS,
        ox: left.minx,
        oy: left.miny,
      },
    ];
    for (const geometry of candidatesForPair) {
      const { module, ox, oy } = geometry;
      if (module < 2.5) continue;
      if (ox + GRID_COLS * module > width + 2 * module) continue;
      if (oy + TOP_ROWS * module > height + 2 * module) continue;
      const leftSize = (left.maxx - left.minx + 1 + left.maxy - left.miny + 1) / 2;
      const rightSize = (right.maxx - right.minx + 1 + right.maxy - right.miny + 1) / 2;
      if (Math.abs(leftSize - FINDER * module) > 1.5 * module) continue;
      if (Math.abs(rightSize - FINDER * module) > 1.5 * module) continue;
      if (!geometries.some((item) => Math.abs(item.ox - ox) < 0.01 && Math.abs(item.oy - oy) < 0.01 && Math.abs(item.module - module) < 0.01)) {
        geometries.push(geometry);
      }
    }
    if (geometries.length > before) measured++;
  }
  return geometries;
}

/** Finder darkness supplies fractional edge coverage after antialiased resizing. */
export function refineGeometry(img: Raster, geometry: Geometry): Geometry {
  const { rgba, width, height } = img;
  const { ox, oy, module } = geometry;
  const ink = sampleRect(img, { x0: ox, y0: oy, w: FINDER * module, h: FINDER * module });
  const paper = sampleRect(img, { x0: ox + 80 * module, y0: oy + module, w: module, h: module });
  if (!ink || !paper) return geometry;
  const white = luminance(paper);
  const contrast = white - luminance(ink);
  if (contrast < 80) return geometry;
  const center = (left: number): { x: number; y: number } => {
    let sx = 0, sy = 0, total = 0;
    for (let y = Math.max(0, Math.floor(oy - 2)); y < Math.min(height, oy + FINDER * module + 2); y++) {
      for (let x = Math.max(0, Math.floor(left - 2)); x < Math.min(width, left + FINDER * module + 2); x++) {
        const p = (y * width + x) * 4;
        const value = luminance([rgba[p]!, rgba[p + 1]!, rgba[p + 2]!]);
        const weight = Math.max(0, Math.min(1, (white - value) / contrast));
        sx += (x + 0.5) * weight;
        sy += (y + 0.5) * weight;
        total += weight;
      }
    }
    return { x: sx / total, y: sy / total };
  };
  const left = center(ox), right = center(ox + (GRID_COLS - FINDER) * module);
  const refinedModule = (right.x - left.x) / (GRID_COLS - FINDER);
  return { module: refinedModule, ox: left.x - FINDER * refinedModule / 2,
    oy: (left.y + right.y) / 2 - FINDER * refinedModule / 2 };
}

/** A resize rounds each side to whole pixels, so rows and columns scale a little apart. Across a
 *  ribbon that is a small part of a module, and a ribbon is read without it; across a sparse band
 *  it is not, so its second finder pair gives the row pitch. */
export function measureRise(img: Raster, geometry: Geometry, plan: GlyphPlan): Geometry {
  const { rgba, width, height } = img;
  const { ox, oy, module } = geometry;
  const ink = sampleRect(img, { x0: ox, y0: oy, w: FINDER * module, h: FINDER * module });
  const paper = sampleRect(img, { x0: ox + 80 * module, y0: oy + module, w: module, h: module });
  if (!ink || !paper) return geometry;
  const white = luminance(paper);
  const contrast = white - luminance(ink);
  if (contrast < 80) return geometry;
  // The blank row over the pair keeps data out of a window half a module larger than the finder.
  const margin = Math.max(2, module / 2);
  const centerY = (left: number): number | null => {
    let top = oy + (plan.gridRows - FINDER) * module;
    for (let pass = 0; pass < 2; pass++) {
      let sy = 0, total = 0;
      for (let y = Math.max(0, Math.floor(top - margin)); y < Math.min(height, top + FINDER * module + margin); y++) {
        for (let x = Math.max(0, Math.floor(left - margin)); x < Math.min(width, left + FINDER * module + margin); x++) {
          const p = (y * width + x) * 4;
          const weight = Math.max(0, Math.min(1, (white - luminance([rgba[p]!, rgba[p + 1]!, rgba[p + 2]!])) / contrast));
          sy += (y + 0.5) * weight;
          total += weight;
        }
      }
      // A finder is a disc of this area; much less ink than that is no finder.
      if (total < 0.4 * (FINDER * module) ** 2) return null;
      top = sy / total - FINDER * module / 2;
    }
    return top + FINDER * module / 2;
  };
  const left = centerY(ox), right = centerY(ox + (GRID_COLS - FINDER) * module);
  if (left === null || right === null) return geometry;
  const rise = ((left + right) / 2 - (oy + FINDER * module / 2)) / (plan.gridRows - FINDER);
  return Math.abs(rise / module - 1) < 0.05 ? { ...geometry, rise } : geometry;
}
