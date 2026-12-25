/**
 * Browser page zoom, measured against where this page started.
 *
 * `devicePixelRatio` is the screen's own scaling multiplied by the page zoom, and nothing exposed
 * to a page reads either factor alone. The two move the ratio differently, though: a zoom step
 * redefines the css px, so the window's css size moves against the ratio, while a window carried to
 * a screen of another scale keeps its css size. Each change of the ratio is read against the
 * reading before it, and only a zoom step moves the zoom; a screen change moves the ratio the zoom
 * is measured from.
 *
 * The zoom at load is the zero, stated plainly: a page loaded at 130% takes 130% as its zero, so it
 * matches a page loaded at 100%. That is the right trade — using the zoom control is a deliberate act
 * that should not resize the interface or the map, while the zoom a user happens to leave set for
 * other sites says nothing about this one.
 *
 * The 2D viewport reads from here, so the map holds its scale and the two views agree about how big
 * the world is.
 */

interface Reading {
  dpr: number;
  /** The window's css size. */
  width: number;
  height: number;
}

function read(): Reading {
  if (typeof window === 'undefined') return { dpr: 1, width: 0, height: 0 };
  return { dpr: window.devicePixelRatio || 1, width: window.innerWidth, height: window.innerHeight };
}

/** Whether the change from `before` to `after` moved the window to a screen of another scale rather
 *  than zooming: its css size stayed nearer where it was than where a zoom by the ratio's change
 *  would have put it. A window the system refits to a smaller screen still reads as a move. */
function movedScreen(before: Reading, after: Reading): boolean {
  const step = after.dpr / before.dpr;
  const asMove = Math.abs(after.width - before.width) + Math.abs(after.height - before.height);
  const asZoom = Math.abs(after.width * step - before.width) + Math.abs(after.height * step - before.height);
  return asMove <= asZoom;
}

let last = read();
/** The ratio at no page zoom on the screen the window stands on now. */
let unzoomed = last.dpr;

/** Reads the window, carrying the unzoomed ratio across a screen change since the last reading. */
function settle(): void {
  const now = read();
  if (now.dpr !== last.dpr && movedScreen(last, now)) unzoomed *= now.dpr / last.dpr;
  last = now;
}

// Every resize is read, so a later screen change is measured against the size the window had then.
if (typeof window !== 'undefined') window.addEventListener('resize', settle);

/** Page zoom relative to page load. 1 when nothing has been zoomed. */
export function pageZoom(): number {
  settle();
  return last.dpr / unzoomed;
}
