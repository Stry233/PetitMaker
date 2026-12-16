/* How a part of the panel asks for a mark on the map; `SiteMarks.tsx` is the layer that draws them. */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { CellBox } from '../../../agent/panel';
import { useReveal, type RevealBind } from '../../primitives/callout/use-reveal';
import { showPlace } from './show-place';

export interface Marks {
  look(box: CellBox | null): void;
  go(box: CellBox): void;
}

/** Without the layer nothing is marked; the map still goes to a place, with no panel to keep clear of. */
const NO_MARKS: Marks = { look() {}, go: (box) => showPlace(box) };
export const MarksContext = createContext<Marks>(NO_MARKS);

/** The place marked now, for a picture of the map that shows the same mark. */
export const PointedContext = createContext<CellBox | null>(null);

export function usePointed(): CellBox | null {
  return useContext(PointedContext);
}

/** Marks the one place the caller names with the map's own outline, or with null takes the mark down. */
export function useLookHere(): (box: CellBox | null) => void {
  return useContext(MarksContext).look;
}

/** Glides the map's view to the place the caller names, into the part of the window the panel leaves free. */
export function useGoThere(): (box: CellBox) => void {
  return useContext(MarksContext).go;
}

/** Marks `box` on the map while the pointer rests on an element, a touch holds it or it has focus:
 *  spread `bind` on the element. `clear` takes the mark down before the element leaves. */
export function useLookAt(box: CellBox | null | undefined): { bind: RevealBind | undefined; clear(): void } {
  const look = useLookHere();
  const { bind } = useReveal({ keepsClick: true, onChange: (shown) => look(shown && box ? box : null) });
  return { bind: box ? bind : undefined, clear: () => look(null) };
}

/** Within `children`, a mark taken down gives way to `area` again: a helper's record keeps its area marked. */
export function LookWithin({ area, children }: { area: CellBox; children: ReactNode }) {
  const outer = useContext(MarksContext);
  const within = useMemo<Marks>(() => ({ ...outer, look: (box) => outer.look(box ?? area) }), [outer, area]);
  return <MarksContext.Provider value={within}>{children}</MarksContext.Provider>;
}
