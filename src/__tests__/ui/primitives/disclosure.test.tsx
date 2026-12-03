// @vitest-environment jsdom
import { useState } from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { AnimatePresence, MotionConfig, frame as nextFrame } from 'framer-motion';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { Disclosure } from '../../../ui/primitives/Disclosure';

function Form({ open }: { open: boolean }) {
  const [value, setValue] = useState('');
  return <Disclosure open={open} testId="fold"><input aria-label="Draft" value={value} onChange={e => setValue(e.target.value)} /></Disclosure>;
}

it('keeps a draft mounted while excluding closed fields from interaction', () => {
  const view = render(<MotionConfig reducedMotion="always"><Form open /></MotionConfig>);
  fireEvent.change(view.getByLabelText('Draft'), { target: { value: 'A retained draft' } });
  view.rerender(<MotionConfig reducedMotion="always"><Form open={false} /></MotionConfig>);
  expect(view.getByTestId('fold').hasAttribute('inert')).toBe(true);
  view.rerender(<MotionConfig reducedMotion="always"><Form open /></MotionConfig>);
  expect((view.getByLabelText('Draft') as HTMLInputElement).value).toBe('A retained draft');
  expect(view.getByTestId('fold').hasAttribute('inert')).toBe(false);
});

it('excludes departing controls before their exit completes', () => {
  const content = (open: boolean) => <AnimatePresence>{open && <Disclosure key="row" testId="fold"><button>Recall</button></Disclosure>}</AnimatePresence>;
  const view = render(content(true));
  view.rerender(content(false));
  expect(view.getByTestId('fold').hasAttribute('inert')).toBe(true);
});

/** The Web Animations surface a browser offers, enough for Framer to hand it opacity: a browser
 *  finishes that half of a glide outside Framer's frame loop, which jsdom alone never does. */
class BrowserAnimation {
  playState = 'running';
  currentTime = 0;
  startTime = 0;
  playbackRate = 1;
  onfinish: (() => void) | null = null;
  readonly effect: { getComputedTiming: () => { duration: number }; updateTiming: () => void };
  private readonly timer: ReturnType<typeof setTimeout>;
  constructor(duration: number) {
    this.effect = { getComputedTiming: () => ({ duration }), updateTiming: () => {} };
    this.timer = setTimeout(() => { this.playState = 'finished'; this.currentTime = duration; this.onfinish?.(); }, duration);
  }
  cancel() { clearTimeout(this.timer); this.playState = 'idle'; }
  pause() {}
  play() {}
  finish() {}
  commitStyles() {}
}

beforeAll(() => {
  Object.defineProperty(Element.prototype, 'animate', {
    configurable: true,
    value: (_keyframes: unknown, options: { duration?: number }) => new BrowserAnimation(options.duration ?? 0),
  });
});
afterAll(() => { Reflect.deleteProperty(Element.prototype, 'animate'); });

spec('UI-43', 'an arrived disclosure holds no fixed height, so content that grows later pushes what follows down', async () => {
  // jsdom lays nothing out; a one-line row's height stands in for the measured one.
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(31);
  try {
    const view = render(
      <MotionConfig reducedMotion="never">
        <AnimatePresence><Disclosure key="row" testId="fold"><span>Building a road</span></Disclosure></AnimatePresence>
      </MotionConfig>,
    );
    const frame = view.getByTestId('fold');
    await waitFor(() => expect(frame.style.overflow).toBe('visible'));
    // Any frame the glide still owes, the one after it lands included, paints before the resting style is read.
    for (let n = 0; n < 2; n++) await new Promise<void>((resolve) => { nextFrame.postRender(() => resolve()); });
    expect(frame.style.height).toBe('');
  } finally {
    height.mockRestore();
  }
});
