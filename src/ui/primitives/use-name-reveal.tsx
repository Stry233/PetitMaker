/**
 * The name of a control drawn as a glyph alone. In PC mode it rides the native `title`, which a
 * resting mouse shows, or with `hover` the same bubble a hold shows in touch mode, hung from the
 * control while the mouse rests on it; in touch mode, where nothing hovers, a hold shows it in that
 * bubble (`useReveal`, `ControlBubble`), and the release ending that hold presses nothing.
 */
import { useRef, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import { useReveal, type RevealBind } from './use-reveal';
import { FloatingControlBubble, type BubbleEdge } from './ControlBubble';

type NameBind = Omit<RevealBind, 'onPointerDown' | 'onPointerEnter' | 'onFocus'> & {
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerEnter: (e: PointerEvent<HTMLElement>) => void;
  onFocus: (e: FocusEvent<HTMLElement>) => void;
};

/** Spread `bind` on the control and render `bubble` anywhere inside it: the bubble stands on the
 *  window's floating layer, hung from the control the reveal last met, so a clipping ancestor never
 *  cuts it. `side` is where it hangs where there is room. `title` is the hover title in PC mode where
 *  it says more than the name, such as the control's shortcut, and none where it is empty; `hover`
 *  shows the bubble in PC mode instead, for a row of glyphs whose names a reader looks for; `edge` is
 *  the bubble's edge, the map's for a control on the map's chrome. */
export function useNameReveal(label: string, side: 'above' | 'below' = 'above', title: string = label, { hover = false, edge }: { hover?: boolean; edge?: BubbleEdge } = {}): {
  bind: Partial<NameBind> & { title?: string };
  bubble: ReactNode;
} {
  const { shown, bind, touch } = useReveal();
  const anchor = useRef<HTMLElement | null>(null);
  if (!touch && !hover) return { bind: title ? { title } : {}, bubble: null };
  const named: NameBind = {
    ...bind,
    onPointerDown: (e) => { anchor.current = e.currentTarget; bind.onPointerDown(); },
    onPointerEnter: (e) => { anchor.current = e.currentTarget; bind.onPointerEnter(); },
    onFocus: (e) => { anchor.current = e.currentTarget; bind.onFocus(e); },
  };
  return { bind: named, bubble: <FloatingControlBubble show={shown} side={side} anchor={anchor} edge={edge}>{label}</FloatingControlBubble> };
}
