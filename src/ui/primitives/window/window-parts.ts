/*
 * What one window card's parts share, apart from the parts themselves: a control that answers for
 * standing in a window (`ActionButton`'s touch reach) reads it here, since `Window.tsx` builds on it.
 */
import { createContext, useContext, type RefObject } from 'react';
import type { MotionValue } from 'framer-motion';

/**
 * What one card's head, body and footer share: how far the body has scrolled into the title's tuck
 * (0 to 1), and where the footer stands. `ModalShell` provides it per card; outside one (a pictured
 * window) there is none and each part stands as it is.
 */
export interface WindowParts {
  tuck: MotionValue<number>;
  /** The card, whose content width tells a body spanning it from a column beside another. */
  card: RefObject<HTMLElement | null>;
  /** The card is short (`Window.tsx:SHORT_CARD`), so the head stands tucked from the start. */
  short: boolean;
  /** The body's slot the footer joins, its shown and its content height in css px, and whether the
   *  footer is in it. */
  slot: HTMLElement | null;
  setSlot: (el: HTMLElement | null) => void;
  body: BodyRoom;
  setBody: (room: BodyRoom) => void;
  joined: boolean;
  setJoined: (joined: boolean) => void;
  /** Hears the id of the title heading `WindowHeader` stands in the card, and when it leaves. */
  nameTitle?: (id: string, shown: boolean) => void;
}

export interface BodyRoom { shown: number; content: number }

export const WindowPartsContext = createContext<WindowParts | null>(null);

/** Whether this render stands inside a window's card. */
export function useInWindow(): boolean {
  return useContext(WindowPartsContext) !== null;
}
