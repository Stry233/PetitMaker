import { useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion } from '../../design/motion';
import { PLATE, PLATE_INK, rgbaOf } from '../../design/tokens';
import { Pill } from '../../primitives/controls/Pill';
import { useSizeGlide } from '../../primitives/motion/use-size-glide';
import { ModelProse } from './model-prose';
import { THOUGHT_LINE } from './ThoughtStream';
import { FIGURES, text } from './text';

/** A folded text draws only this much of itself: what the rest height can show, with room to spare. */
const HEAD_CHARS = 1200;
/** The fade over a folded text's last line, in px. */
const FADE_H = 28;
/** A text this little over its rest height stands open. */
const SLACK = 4;

/**
 * The model's own words as the Markdown they are: `restLines` of them at rest, and all of them from the
 * control under them, opening and closing as one glide. The words stay text, to select and copy.
 */
export function Fold({ words, restLines, more, less, ink = PLATE_INK, testId }: {
  words: string;
  restLines: number;
  /** The control's words while folded and while open. */
  more: string;
  less: string;
  ink?: string;
  testId?: string;
}) {
  const reduced = useReducedMotionConfig() === true;
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const rest = restLines * THOUGHT_LINE;
  const long = words.length > HEAD_CHARS;
  const prose = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = prose.current;
    if (el && !open) setOver(long || el.offsetHeight > rest + SLACK);
  }, [words, rest, long, open]);
  const { ref: box } = useSizeGlide<HTMLDivElement>({ axis: 'height', motionId: 'panel.thoughts.open', change: open });
  const folded = over && !open;
  return (
    <div data-testid={testId}>
      <div ref={box} style={{ position: 'relative', overflow: 'hidden', ...(open ? {} : { maxHeight: rest }) }}>
        <div ref={prose}>
          <ModelProse text={open || !long ? words : words.slice(0, HEAD_CHARS)} style={{ ...text.body, color: ink, lineHeight: `${THOUGHT_LINE}px` }} />
        </div>
        <span
          aria-hidden
          style={{
            position: 'absolute', left: 0, right: 0, bottom: 0, height: FADE_H, pointerEvents: 'none',
            background: `linear-gradient(to bottom, ${rgbaOf(PLATE, 0)}, ${PLATE})`,
            opacity: folded ? 1 : 0, transition: cssMotion('panel.thoughts.open', ['opacity'], reduced),
          }}
        />
      </div>
      {over || open ? (
        <div style={{ marginTop: 6, display: 'flex' }}>
          <Pill
            variant="quiet" on="plate" aria-expanded={open} onClick={() => setOpen(!open)}
            {...(testId !== undefined ? { 'data-testid': `${testId}-toggle` } : {})} style={{ flex: 'none', ...FIGURES }}
          >
            {open ? less : more}
          </Pill>
        </div>
      ) : null}
    </div>
  );
}
