import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion } from '../../design/motion';
import { INSET, PLATE, PLATE_INK, rgbaOf } from '../../design/tokens';
import { Pill } from '../../primitives/controls/Pill';
import { useSizeGlide } from '../../primitives/motion/use-size-glide';
import { ACTION_ROW } from './actions';
import { ModelProse } from './model-prose';
import { THOUGHT_LINE } from './ThoughtStream';
import { FIGURES, text } from './text';

/** A folded text draws only this much of itself: what the rest height can show, with room to spare. */
const HEAD_CHARS = 1200;
/** The fade over a folded text's last line, in px. */
const FADE_H = 28;
/** A text this little over its rest height stands open. */
const SLACK = 4;
/** The fill of each surface a fold stands on, which its last line fades into. */
const FILL = { plate: PLATE, inset: INSET } as const;
/** How far under the words the row of a fold with `actions` stands, as a cell's actions do. */
const ACTIONS_GAP = 10;

/**
 * Words folded to `restLines` at rest, and all of them from the control under them, opening and closing as
 * one glide: the model's own `words` as the Markdown they are, or `children`, a body of several parts. The
 * words stay text, to select and copy. `actions` stand beside the control in one row of actions, which then
 * stands whether or not the fold has more to show.
 */
export function Fold({ words, children, restLines, more, less, ink = PLATE_INK, surface = 'plate', actions, testId }: {
  words?: string;
  children?: ReactNode;
  restLines: number;
  /** The control's words while folded and while open. */
  more: string;
  less: string;
  ink?: string;
  /** The surface the fold stands on: its last line fades into that fill, and its control is drawn for it. */
  surface?: keyof typeof FILL;
  actions?: ReactNode;
  testId?: string;
}) {
  const reduced = useReducedMotionConfig() === true;
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const rest = restLines * THOUGHT_LINE;
  const long = words !== undefined && words.length > HEAD_CHARS;
  const prose = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = prose.current;
    if (el && !open) setOver(long || el.offsetHeight > rest + SLACK);
  }, [words, children, rest, long, open]);
  const { ref: box } = useSizeGlide<HTMLDivElement>({ axis: 'height', motionId: 'panel.thoughts.open', change: open });
  const folded = over && !open;
  const control = over || open ? (
    <Pill
      variant="quiet" on={surface} aria-expanded={open} onClick={() => setOpen(!open)}
      {...(testId !== undefined ? { 'data-testid': `${testId}-toggle` } : {})} style={{ flex: 'none', ...FIGURES }}
    >
      {open ? less : more}
    </Pill>
  ) : null;
  return (
    <div data-testid={testId}>
      <div ref={box} style={{ position: 'relative', overflow: 'hidden', ...(open ? {} : { maxHeight: rest }) }}>
        <div ref={prose}>
          {words !== undefined
            ? <ModelProse text={open || !long ? words : words.slice(0, HEAD_CHARS)} style={{ ...text.body, color: ink, lineHeight: `${THOUGHT_LINE}px` }} />
            : children}
        </div>
        <span
          aria-hidden
          style={{
            position: 'absolute', left: 0, right: 0, bottom: 0, height: FADE_H, pointerEvents: 'none',
            background: `linear-gradient(to bottom, ${rgbaOf(FILL[surface], 0)}, ${FILL[surface]})`,
            opacity: folded ? 1 : 0, transition: cssMotion('panel.thoughts.open', ['opacity'], reduced),
          }}
        />
      </div>
      {actions !== undefined
        ? <div style={{ ...ACTION_ROW, marginTop: ACTIONS_GAP }}>{control}{actions}</div>
        : control ? <div style={{ marginTop: 6, display: 'flex' }}>{control}</div> : null}
    </div>
  );
}
