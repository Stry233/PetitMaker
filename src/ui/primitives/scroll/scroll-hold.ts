/**
 * Holds the vertical bar of each scroller inside a box that is about to change size, as it stands in
 * the size the box is heading for. A box travelling between two sizes passes through heights at which
 * its scrollers overflow, or no longer do, for a few frames only; a classic bar that comes and goes
 * there narrows the text, rewraps it and moves everything under it, and one that arrives late can keep
 * itself by the width it took. Read at the destination, before the first frame of travel paints, each
 * scroller keeps the bar it will have when the box lands.
 */

/** The attribute `design/animations.css` reads: `bar` keeps a scroll bar, `none` shows none. */
const HOLD = 'data-scroll-hold';

/** How many travels hold each viewport: a box gliding inside another that glides as well holds the
 *  same scrollers, and the bar stays as the first read it until the last of them lands. */
const holders = new WeakMap<HTMLElement, number>();

/** A bar that shows only while the viewport overflows; a standing gutter takes its room either way. */
function comesAndGoes(viewport: HTMLElement): boolean {
  const style = getComputedStyle(viewport);
  return style.overflowY === 'auto' && !style.getPropertyValue('scrollbar-gutter').startsWith('stable');
}

/**
 * Holds every `ScrollArea` viewport inside `box` at the bar it has now, which must be the box's
 * destination layout, and returns the release. A viewport another travel holds already keeps the bar
 * that travel read.
 */
export function holdScrollBars(box: HTMLElement): () => void {
  const fresh: HTMLElement[] = [];
  const held: HTMLElement[] = [];
  for (const viewport of box.querySelectorAll<HTMLElement>('[data-scroll-viewport]')) {
    const count = holders.get(viewport) ?? 0;
    if (count > 0) holders.set(viewport, count + 1);
    else if (comesAndGoes(viewport)) { fresh.push(viewport); holders.set(viewport, 1); }
    else continue;
    held.push(viewport);
  }
  // Every reading comes before the first write, so the box lays out once.
  const bars = fresh.map((viewport) => viewport.scrollHeight > viewport.clientHeight);
  fresh.forEach((viewport, i) => viewport.setAttribute(HOLD, bars[i] ? 'bar' : 'none'));
  return () => {
    for (const viewport of held) {
      const count = (holders.get(viewport) ?? 1) - 1;
      if (count > 0) { holders.set(viewport, count); continue; }
      holders.delete(viewport);
      viewport.removeAttribute(HOLD);
    }
  };
}
