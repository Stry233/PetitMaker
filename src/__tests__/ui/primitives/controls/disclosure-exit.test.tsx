// @vitest-environment jsdom
/** A disclosure leaving inside AnimatePresence: it is taken out although what holds it keeps rendering. */
import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { AnimatePresence } from 'framer-motion';
import { Disclosure } from '../../../../ui/primitives/controls/Disclosure';

/** How often the holder renders again, in ms: more often than the glide is long. */
const RENDER_EVERY_MS = 40;
/** Renders enough for many glides; the loop ends at the first one that finds the content gone. */
const RENDERS = 150;

function Holder({ open, turn }: { open: boolean; turn: number }) {
  return (
    <div data-turn={turn}>
      <AnimatePresence initial={false}>
        {open ? <Disclosure key="held"><button type="button">held</button></Disclosure> : null}
      </AnimatePresence>
    </div>
  );
}

describe('a disclosure leaving', () => {
  it('is taken out while its holder keeps rendering, as a streaming panel does', async () => {
    const view = render(<Holder open turn={0} />);
    expect(screen.queryByText('held')).not.toBeNull();
    view.rerender(<Holder open={false} turn={0} />);
    let turn = 0;
    while (screen.queryByText('held') !== null && turn < RENDERS) {
      turn += 1;
      await act(async () => {
        view.rerender(<Holder open={false} turn={turn} />);
        await new Promise((done) => { setTimeout(done, RENDER_EVERY_MS); });
      });
    }
    expect(screen.queryByText('held')).toBeNull();
  });
});
