import type { Rect } from '../../../core/grid/rect';

/** The largest all-usable grid rectangle that fits whole corridor pitches and both outer walls.
 *  Each row is the base of a histogram of usable column heights. A monotone stack visits each
 *  maximal span once. Rounding down each span still finds the largest lattice that fits it. */
export function largestMazeRectangle(w: number, h: number, step: number, usable: (x: number, y: number) => boolean): Rect | null {
  const heights = new Int32Array(w);
  const stack: { left: number; height: number }[] = [];
  const fit = (size: number): number => Math.floor((size - 1) / step) * step + 1;
  const min = 2 * step + 1;
  let best: Rect | null = null;
  let area = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x <= w; x++) {
      const height = x < w && usable(x, y) ? heights[x]! + 1 : 0;
      if (x < w) heights[x] = height;
      let left = x;
      while (stack.length > 0 && stack[stack.length - 1]!.height > height) {
        const span = stack.pop()!;
        left = span.left;
        const rw = fit(x - left), rh = fit(span.height);
        if (rw < min || rh < min) continue;
        const top = y - span.height + 1;
        const size = rw * rh;
        // Same-area rectangles take the uppermost, then the leftmost origin.
        if (size > area || (size === area && best && (top < best.y || (top === best.y && left < best.x)))) {
          best = { x: left, y: top, w: rw, h: rh };
          area = size;
        }
      }
      if (height > (stack[stack.length - 1]?.height ?? 0)) stack.push({ left, height });
    }
  }
  return best;
}
