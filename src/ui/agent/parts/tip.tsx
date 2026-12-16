import { useRef, type ReactNode } from 'react';
import { radii } from '../../design/styles';
import { FloatingControlBubble } from '../../primitives/callout/ControlBubble';
import { useReveal } from '../../primitives/callout/use-reveal';

/** The picture a tip shows over its words, in px wide; the words wrap to its width, so it stands the
 *  same distance from the bubble's two sides. */
const PICTURE_W = 168;
/** What the picture keeps above itself, which with the bubble's own edge is its distance from each side, and under itself to its words, in px. */
const PICTURE_TOP = 6;
const PICTURE_GAP = 6;

/** What a mark stands for, in the system's bubble while the pointer rests on it: spread `bind` and
 *  `seat` on the mark and render `bubble` inside it. `onChange` follows the bubble; `picture` stands over the words. */
export function useTip(label: string, onChange?: (shown: boolean) => void, picture?: string): {
  seat(el: HTMLElement | null): void;
  bind: ReturnType<typeof useReveal>['bind'];
  bubble: ReactNode;
} {
  const { shown, bind } = useReveal({ keepsClick: true, ...(onChange ? { onChange } : {}) });
  const anchor = useRef<HTMLElement | null>(null);
  return {
    seat: (el) => { anchor.current = el; },
    bind,
    bubble: (
      <FloatingControlBubble show={shown && label !== ''} side="above" anchor={anchor}>
        {picture !== undefined ? (
          <span style={{ display: 'block', width: PICTURE_W, whiteSpace: 'normal' }}>
            <img data-testid="tip-picture" alt="" draggable={false} src={picture} style={{ display: 'block', width: '100%', height: 'auto', borderRadius: radii.chip, margin: `${PICTURE_TOP}px 0 ${PICTURE_GAP}px` }} />
            {label}
          </span>
        ) : label}
      </FloatingControlBubble>
    ),
  };
}
