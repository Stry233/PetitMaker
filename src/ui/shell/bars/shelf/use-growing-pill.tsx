/*
 * A round plate button on a wide shelf's row that a resting mouse or the keyboard's focus grows along
 * the row into a pill naming a word, the field beside it shrinking by as much, and back: the object
 * shelf's brush button and the Blueprint strip's New folder. Touch mode never grows it.
 */
import { useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useReducedMotionConfig } from 'framer-motion';
import { cssMotion } from '../../../design/motion';
import { radii } from '../../../design/styles';
import { roleSize } from '../../../design/text-weight';
import { useObservedSize } from '../../../primitives/render/use-observed-size';
import { useReveal, type RevealBind } from '../../../primitives/callout/use-reveal';
import { useFrameReadableWeight } from '../../use-frame-zoom';

interface GrowingPill {
  /** Whether a rest or focus grows it now; a grown pill names itself, so its title says nothing more. */
  grows: boolean;
  /** The button's width in the row's px. */
  width: number;
  bind: Partial<RevealBind>;
  /** The width's glide, for the button's style. */
  transition: string;
  /** The button's content: `glyph` in its square, then the word, clipped while the pill grows. */
  content: (glyph: ReactNode, glyphStyle?: CSSProperties) => ReactNode;
}

/** `size` is the button's side; `room` is how far it may grow, none where it stays round; `still`
 *  holds it round, as an unavailable button stands. */
export function useGrowingPill(word: string, size: number, room: number | undefined, still = false): GrowingPill {
  const weightAt = useFrameReadableWeight();
  const reduced = useReducedMotionConfig();
  const reveal = useReveal();
  const grows = room !== undefined && !reveal.touch && !still;
  const wordRef = useRef<HTMLSpanElement>(null);
  const [wordW, setWordW] = useState(0);
  // The word's own box in the row's px, so the frame's zoom never enters it; a font landing late re-measures.
  useObservedSize(() => wordRef.current, ([el]) => {
    const w = el?.offsetWidth ?? 0;
    setWordW((was) => (was === w ? was : w));
  }, [word, room !== undefined]);
  const width = grows && reveal.shown ? size + Math.min(wordW, room ?? 0) : size;
  return {
    grows,
    width,
    bind: grows ? reveal.bind : {},
    transition: cssMotion('shelf.brush.expand', ['width'], reduced),
    content: (glyph, glyphStyle) => (
      // The pill clips its word while it grows; a reach below stands outside the clip.
      <span style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', alignItems: 'center', overflow: 'hidden', borderRadius: radii.pill }}>
        <span style={{ flex: 'none', width: size, height: size, display: 'grid', placeItems: 'center', ...glyphStyle }}>{glyph}</span>
        {room !== undefined ? (
          // Laid out at its own width whether shown or not, so the pill knows how far to grow.
          <span ref={wordRef} aria-hidden style={{
            flex: 'none', paddingRight: size * 0.4, whiteSpace: 'nowrap',
            fontSize: roleSize('label'), fontWeight: weightAt(800, roleSize('label')), lineHeight: 1,
          }}>{word}</span>
        ) : null}
      </span>
    ),
  };
}
