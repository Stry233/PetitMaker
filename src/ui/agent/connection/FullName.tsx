/*
 * A name cut to one line with an ellipsis that shows whole in a bubble above it while the pointer is
 * over it or its row holds focus (`focused`), but only when it is in fact cut.
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { INK, PLATE } from '../../design/tokens';
import { radii } from '../../design/styles';

const WRAP: CSSProperties = { position: 'relative', flex: 1, minWidth: 0, display: 'block' };
const CUT: CSSProperties = { display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const BUBBLE: CSSProperties = {
  position: 'absolute', left: 0, bottom: 'calc(100% + 6px)', zIndex: 10, maxWidth: 'min(520px, 80vw)',
  padding: '6px 10px', borderRadius: radii.md, background: INK, color: PLATE, fontSize: 12, lineHeight: 1.4,
  whiteSpace: 'normal', wordBreak: 'break-all', boxShadow: '0 4px 14px rgba(0,0,0,0.18)', pointerEvents: 'none',
};

export function FullName({ text, style, focused = false }: { text: string; style?: CSSProperties; focused?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [hovered, setHovered] = useState(false);
  const [cut, setCut] = useState(false);
  const active = hovered || focused;
  useLayoutEffect(() => {
    const el = ref.current;
    if (active && el) setCut(el.scrollWidth > el.clientWidth + 1);
  }, [active, text]);
  return (
    <span style={WRAP} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      <span ref={ref} data-testid="full-name" style={{ ...CUT, ...style }}>{text}</span>
      {active && cut && <span role="tooltip" data-testid="full-name-bubble" style={BUBBLE}>{text}</span>}
    </span>
  );
}
