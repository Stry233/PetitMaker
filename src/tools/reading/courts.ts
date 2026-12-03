/** What reads as a formal court: a water body holding an islet, mirrored about one axis of its box and
 *  small enough to take in as one composition. A region holds one main court. */
import type { WaterBody } from './water-bodies';

/** Past this span on either axis a mirrored body holding an islet is a pond, not a court. */
const COURT_SPAN_MAX = 17;

/** How closely a body has to mirror itself about the better of its box's two axes to read as composed. */
export const COURT_MIRROR_MIN = 0.9;

type BodyShape = Pick<WaterBody, 'cells' | 'x0' | 'y0' | 'x1' | 'y1' | 'holes'>;

/** How well a body (flat indices on a grid `W` wide) mirrors about the better axis of its own box, 0
 *  to 1. One axis suffices, since a single symmetric figure such as a heart mirrors one way only. */
export function mirrorShare(body: Omit<BodyShape, 'holes'>, W: number): number {
  const cells = new Set(body.cells);
  let acrossX = 0, acrossY = 0;
  for (const i of body.cells) {
    const x = i % W, y = (i / W) | 0;
    if (cells.has(y * W + (body.x0 + body.x1 - x))) acrossX++;
    if (cells.has((body.y0 + body.y1 - y) * W + x)) acrossY++;
  }
  return body.cells.length ? Math.max(acrossX, acrossY) / body.cells.length : 0;
}

export function readsAsCourt(body: BodyShape, W: number): boolean {
  if (body.holes === 0) return false;
  if (body.x1 - body.x0 + 1 > COURT_SPAN_MAX || body.y1 - body.y0 + 1 > COURT_SPAN_MAX) return false;
  return mirrorShare(body, W) >= COURT_MIRROR_MIN;
}
