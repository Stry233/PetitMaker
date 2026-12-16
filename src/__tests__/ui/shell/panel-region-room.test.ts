/** The assistant's window and the region screen: while a region is marked, its tools and Done stand in the bar's place, and
 *  the window stands clear of them as it does of a terrain tool bar, whatever a settled job asks of its height. */
import { describe, expect, it } from 'vitest';
import { panelMaxHeight } from '../../../ui/shell/dock/panel-frame';
import { resolveCss } from './_resolve-css';

/** The window's least height and what a settled job holding its picture in view asks, in frame px. */
const LEAST = 252;
const ASKS = 672;

const cap = (css: string, vh: number): number => resolveCss(css, vh, 1);

describe('the room the assistant window leaves a region screen', () => {
  it.each([600, 711, 900, 1200])('is the room it leaves a terrain tool bar, in a window %i px tall', (vh) => {
    expect(cap(panelMaxHeight(null, LEAST, undefined, LEAST, 'scope'), vh)).toBe(cap(panelMaxHeight('mountain', LEAST), vh));
  });

  it.each([600, 711, 900, 1200])('is kept when a settled job asks for more height, in a window %i px tall', (vh) => {
    expect(cap(panelMaxHeight(null, LEAST, undefined, ASKS, 'scope'), vh)).toBe(cap(panelMaxHeight(null, LEAST, undefined, LEAST, 'scope'), vh));
    expect(cap(panelMaxHeight(null, LEAST, undefined, ASKS, 'frame'), vh)).toBe(cap(panelMaxHeight(null, LEAST, undefined, LEAST, 'frame'), vh));
  });

  it('still yields to what a settled job asks where no region screen stands', () => {
    expect(cap(panelMaxHeight(null, LEAST, undefined, ASKS), 900)).toBeGreaterThan(cap(panelMaxHeight('mountain', LEAST, undefined, ASKS, 'scope'), 900));
  });
});
