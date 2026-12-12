/*
 * What the stage holds in view: a settled job's picture of its place with the blocks that belong to
 * it (`stage/Stage.tsx` marks them `data-keeps-view`). The window makes room for that block as it does for
 * waiting answers, so its height is read as laid out, with the height of what stands around the body
 * (the head, the foot's cell, the field and its notice); neither depends on the window's own height.
 */
import { useLayoutEffect, type RefObject } from 'react';

const HELD = '[data-keeps-view]';
const PICTURE = '[data-site]';

/** The held block's height and the height of the plate's parts around its body, in px. */
export interface HeldView { block: number; around: number }

/**
 * Tells `onHeld` the height of the held block inside `zone` and of what the plate stands around
 * `body` (the zone's frame, a child of the plate) while a picture stands in the block, and undefined
 * while none does.
 */
export function useHeldView(
  body: RefObject<HTMLElement | null>, zone: RefObject<HTMLElement | null>,
  onHeld: ((held: HeldView | undefined) => void) | undefined,
): void {
  useLayoutEffect(() => {
    const root = zone.current;
    const frame = body.current;
    const whole = frame?.parentElement;
    if (!root || !whole || !frame || !onHeld || typeof ResizeObserver === 'undefined' || typeof MutationObserver === 'undefined') return undefined;
    let watched: HTMLElement | null = null;
    let told: HeldView | undefined;
    const read = (): void => {
      // A stage on its way out stands before the one arriving.
      const blocks = root.querySelectorAll<HTMLElement>(HELD);
      const block = blocks[blocks.length - 1] ?? null;
      if (block !== watched) {
        if (watched) sizes.unobserve(watched);
        if (block) sizes.observe(block);
        watched = block;
      }
      // The plate's content height counts a foot that overflows a capped plate; its edges are added back.
      const around = whole.scrollHeight + (whole.offsetHeight - whole.clientHeight) - frame.offsetHeight;
      const next = block && block.querySelector(PICTURE) ? { block: Math.ceil(block.offsetHeight), around: Math.ceil(around) } : undefined;
      if (next?.block === told?.block && next?.around === told?.around) return;
      told = next;
      onHeld(next);
    };
    const sizes = new ResizeObserver(read);
    const tree = new MutationObserver(read);
    // The foot's cell changes its rows without changing a capped plate's size.
    tree.observe(whole, { childList: true, subtree: true });
    sizes.observe(whole);
    read();
    return () => {
      tree.disconnect();
      sizes.disconnect();
      if (told !== undefined) onHeld(undefined);
    };
  }, [body, zone, onHeld]);
}
