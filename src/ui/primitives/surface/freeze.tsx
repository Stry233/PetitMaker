/**
 * A page frozen around a cover. Whatever the page shows as the freeze begins takes no input
 * (`inert`) and keeps its place in the ladder, so a cover on the `frozen` rung stands over all of
 * it, windows and what they opened included. What stands through a freeze (`StandsFrozen`, or a
 * surface the frozen page opens on the body afterwards) stays live and is drawn over the cover, the
 * ladder's own order kept among such surfaces.
 */
import { createContext, useContext, type ReactNode } from 'react';

const ATTRIBUTE = 'data-stands-frozen';
/** The rung a late surface had before the freeze lifted it, which the lift adds to. */
const OWN_RUNG = '--frozen-own-rung';
/** How far a standing surface is lifted: past every rung of `design/styles.ts:z` under the splash. */
const LIFT = 10000;

/** The attribute of a surface that stands through a freeze; `over` is one that speaks over the
 *  windows (the toasts), which keeps that place among the surfaces lifted. */
export function standsFrozen(over = false): Record<string, string> {
  return { [ATTRIBUTE]: over ? 'over' : '' };
}

const Stands = createContext(false);

/** Marks every window below it as one that stands through a freeze. */
export function StandsFrozen({ children }: { children: ReactNode }) {
  return <Stands.Provider value>{children}</Stands.Provider>;
}

/** The attribute a window's root wears where an owner above marked it (`StandsFrozen`). */
export function useStandsFrozen(): Record<string, string> {
  return useContext(Stands) ? standsFrozen() : {};
}

/** The rule that lifts what stands through a freeze over the cover, in force only while the page
 *  that renders it is frozen. An inline rung is the component's own and may be written again at any
 *  render, so the lift is a rule that outranks it. */
export function FrozenLift() {
  return (
    <style>{`[${ATTRIBUTE}]{z-index:calc(var(${OWN_RUNG}, 0) + ${LIFT}) !important}[${ATTRIBUTE}="over"]{z-index:${2 * LIFT} !important}`}</style>
  );
}

const SKIPPED = new Set(['SCRIPT', 'STYLE', 'LINK', 'NOSCRIPT', 'TEMPLATE']);
const surface = (node: Node): node is HTMLElement => node instanceof HTMLElement && !SKIPPED.has(node.tagName);

/**
 * Freezes what the page shows around `anchor`, the cover: at each level from the cover up to the
 * body, every surface beside the path that does not stand through a freeze takes no input. A surface
 * mounted later inside the app's own tree is frozen as it mounts; one mounted later on the body is
 * what the frozen page itself opened, so it stands, lifted by its own rung. Returns the thaw, which
 * gives each surface back what it had.
 */
export function freezeAround(anchor: Element): () => void {
  const undo: (() => void)[] = [];
  const still = (el: HTMLElement): void => {
    if (el.hasAttribute(ATTRIBUTE) || el.hasAttribute('inert')) return;
    el.setAttribute('inert', '');
    undo.push(() => el.removeAttribute('inert'));
  };
  const stand = (el: HTMLElement): void => {
    if (el.hasAttribute(ATTRIBUTE)) return;
    const rung = Number.parseInt(getComputedStyle(el).zIndex, 10);
    el.setAttribute(ATTRIBUTE, '');
    if (Number.isFinite(rung)) el.style.setProperty(OWN_RUNG, String(rung));
    undo.push(() => {
      el.removeAttribute(ATTRIBUTE);
      el.style.removeProperty(OWN_RUNG);
    });
  };
  const watch = (parent: Element, late: (el: HTMLElement) => void): void => {
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver((changes) => {
      for (const change of changes) for (const node of change.addedNodes) if (surface(node)) late(node);
    });
    observer.observe(parent, { childList: true });
    undo.push(() => observer.disconnect());
  };
  for (let node: Element = anchor; node.parentElement; node = node.parentElement) {
    const parent = node.parentElement;
    for (const beside of parent.children) if (beside !== node && surface(beside)) still(beside);
    const top = parent === document.body;
    watch(parent, top ? stand : still);
    if (top) break;
  }
  return () => { for (const back of undo.reverse()) back(); };
}
