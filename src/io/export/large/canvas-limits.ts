// What this device's 2D canvas can allocate, measured once instead of assumed.
//
// `CANVAS_LIMITS` is desktop Chrome's ceiling: 16384 px per side and 16384² pixels of area. WebKit
// allows about a sixteenth of that area, so a 169×140 map composed at Size = Original asks for
// ~10848×9838 px and comes back blank, or takes the tab down with it. The export composes against
// the measured ceiling instead, and a desktop that confirms the constants keeps every pixel.
import { CANVAS_LIMITS, type CanvasLimits } from '../layout/sizing';

/** Candidate longest sides and area sides, largest first: the first one a device confirms is its
 *  answer. The rungs are the ceilings engines actually ship, so the ladder is three probes deep. */
const DIM_RUNGS = [16384, 8192, 4096];
const AREA_SIDE_RUNGS = [16384, 8192, 4096];

/** Allocate a canvas that size and confirm it can be drawn to and read back. A browser past its
 *  ceiling keeps the element but leaves the backing store unusable, so only the round trip answers;
 *  the far corner is the pixel that tells a silently clamped canvas from an honest one. The backing
 *  store is released immediately, so at most one probe's pixels are live at a time. */
function probeCanvas2d(w: number, h: number): boolean {
  const canvas = document.createElement('canvas');
  try {
    canvas.width = w;
    canvas.height = h;
    if (canvas.width !== w || canvas.height !== h) return false;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(w - 1, h - 1, 1, 1);
    return ctx.getImageData(w - 1, h - 1, 1, 1).data[3] === 255;
  } catch {
    return false;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/** Descend both ladders through `probe`. A ladder that confirms nothing while the other confirms
 *  something takes its smallest rung, since the probe demonstrably ran; neither confirming means
 *  there is nothing to learn here (no 2D context at all) and the conservative constants stand. */
function measureCanvasLimits(probe: (w: number, h: number) => boolean): CanvasLimits {
  const maxDim = DIM_RUNGS.find((d) => probe(d, 1));
  // A square wider than the longest side allowed cannot be allocated whatever the area ceiling is.
  const areaSide = AREA_SIDE_RUNGS.filter((s) => s <= (maxDim ?? Infinity)).find((s) => probe(s, s));
  if (maxDim === undefined && areaSide === undefined) return CANVAS_LIMITS;
  const side = areaSide ?? AREA_SIDE_RUNGS[AREA_SIDE_RUNGS.length - 1]!;
  return { maxDim: maxDim ?? DIM_RUNGS[DIM_RUNGS.length - 1]!, maxArea: side * side };
}

let measured: CanvasLimits | null = null;

/** This device's ceiling, measured on first use and kept: the probe allocates real pixels. Only a
 *  picture that came out unusable lowers it (`lowerCanvasLimits`). */
export function deviceCanvasLimits(): CanvasLimits {
  if (measured) return measured;
  measured = typeof document === 'undefined' ? CANVAS_LIMITS : measureCanvasLimits(probeCanvas2d);
  return measured;
}

/** The least any measured ceiling is: the ladders' bottom rungs, which a device that confirms
 *  nothing still answers with (or with `CANVAS_LIMITS` where it has no 2D canvas at all). */
export const CANVAS_FLOOR: CanvasLimits = { maxDim: DIM_RUNGS[DIM_RUNGS.length - 1]!, maxArea: AREA_SIDE_RUNGS[AREA_SIDE_RUNGS.length - 1]! ** 2 };

/** What reading a picture learnt of this device: its longest side, and whether its area holds more than the floor's. */
let reading: CanvasLimits | null = null;

/** The ceiling a `width` by `height` picture is read under. Reading never takes the device's full
 *  measurement, whose area ladder allocates up to a gigabyte: a picture inside the floor every device
 *  holds is read under the floor. Any other is read under the longest side the device confirms, on
 *  canvases one pixel high, and under the floor's area or the area ladder's middle rung, told apart
 *  by one canvas a pixel past the floor, which an engine at the floor refuses and no other notices.
 *  A reading is cut at `maxRasterPixels`, the middle rung's area, so no more of the ladder matters. */
export function ceilingFor(width: number, height: number): CanvasLimits {
  if (measured) return measured;
  const inside = Math.max(width, height) <= CANVAS_FLOOR.maxDim && width * height <= CANVAS_FLOOR.maxArea;
  if (inside) return CANVAS_FLOOR;
  if (reading) return reading;
  if (typeof document === 'undefined') return CANVAS_LIMITS;
  const maxDim = DIM_RUNGS.find((d) => probeCanvas2d(d, 1));
  const pastFloor = probeCanvas2d(CANVAS_FLOOR.maxDim + 1, CANVAS_FLOOR.maxDim + 1);
  reading = maxDim === undefined && !pastFloor
    ? CANVAS_LIMITS
    : { maxDim: maxDim ?? CANVAS_FLOOR.maxDim, maxArea: pastFloor ? AREA_SIDE_RUNGS[1]! ** 2 : CANVAS_FLOOR.maxArea };
  return reading;
}

/** `layout` against this device's ceiling, probing only where the answer depends on it. Every
 *  measured ceiling lies between `CANVAS_FLOOR` and `CANVAS_LIMITS` and a layout only shrinks as its
 *  ceiling falls, so one that comes out the same size under both is the same under the device's
 *  own; a preview sized for the screen never pays the probe's full-size canvases. */
export function layoutWithinDevice<T extends { width: number; height: number }>(layout: (limits: CanvasLimits) => T): T {
  if (measured) return layout(measured);
  const roomy = layout(CANVAS_LIMITS);
  const least = layout(CANVAS_FLOOR);
  return roomy.width === least.width && roomy.height === least.height ? roomy : layout(deviceCanvasLimits());
}

/** Drops this session's ceiling to the floor after a canvas produced an unusable picture: a probe
 *  passes while memory is free, and a GPU that lost one large canvas loses the next one too. */
export function lowerCanvasLimits(): void {
  const now = deviceCanvasLimits();
  measured = { maxDim: Math.min(now.maxDim, CANVAS_FLOOR.maxDim), maxArea: Math.min(now.maxArea, CANVAS_FLOOR.maxArea) };
}

export function __resetCanvasLimits(): void { measured = null; reading = null; }
