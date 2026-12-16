import { offsetWithin } from '../../../primitives/scroll/scroll-geometry';
/** Tabs are direct children of a positioned row, so offsets and scrollLeft share local pixels.
 * Only the row moves: scrollIntoView would also scroll enclosing articles and windows. */
export function reveal(el: HTMLElement | null | undefined): void {
  const row = el?.parentElement;
  if (!el || !row || row.clientWidth === 0) return;
  const left = el.offsetLeft - row.scrollLeft;
  const right = left + el.offsetWidth - row.clientWidth;
  // A tab spanning both edges already fills the viewport.
  if (left < 0 && right > 0) return;
  if (left < 0) row.scrollLeft += Math.max(left, right);
  else if (right > 0) row.scrollLeft += Math.min(left, right);
}

/** Scrolls `container` alone so `el` stands at its middle along `axis`: `el`'s offset is summed up its
 *  offset parents to `container`, which must be positioned, so the zoom never enters it. */
export function centreIn(container: HTMLElement, el: HTMLElement, axis: 'x' | 'y'): void {
  centreSpanIn(container, offsetWithin(container, el)[axis], axis === 'x' ? el.offsetWidth : el.offsetHeight, axis);
}

/** Scrolls `container` alone so the span `length` css px long from `at` in its content stands at its
 *  middle along `axis`: a card a windowed list has not drawn, by where its line stands. */
export function centreSpanIn(container: HTMLElement, at: number, length: number, axis: 'x' | 'y'): void {
  if (axis === 'x') container.scrollLeft = at + length / 2 - container.clientWidth / 2;
  else container.scrollTop = at + length / 2 - container.clientHeight / 2;
}
