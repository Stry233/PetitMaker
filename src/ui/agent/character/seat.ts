/**
 * Places the live character against her folded seat and her seat in the head. Positions are relative to the
 * character layer because transformed ancestors change the containing block for fixed descendants.
 * Floating gestures apply one shared progress value to the panel carriage and character.
 */
import type { CSSProperties } from 'react';
import { getCharacterHandle } from './Character';
import { CHARACTER_SEAT } from '../../shell/dock/panel-frame';
import { visualRect } from '../../design/visual-rect';
import { restingRect } from '../../primitives/morph';
import { createSignal } from '../../../core/base/signal';
import { CSS_CURVES } from '../../design/motion/curves';

function layerOrigin(el: HTMLElement): { left: number; top: number } {
  const layer = el.parentElement;
  if (!layer) return { left: 0, top: 0 };
  const r = visualRect(layer);
  return { left: r.left, top: r.top };
}

/** Her seat in the head, in panel px: she is drawn as wide as it and centred in its height. */
export const HEAD_SEAT = { w: 64, h: 72 } as const;

/** How much larger she is drawn in the head than folded. */
const HEAD_GROWTH = HEAD_SEAT.w / (CHARACTER_SEAT.w - CHARACTER_SEAT.pad * 2);

/** The box the host measures in the head: her folded box grown with her and centred on the seat, so one reading places her in both. */
export const HEAD_SLOT: CSSProperties = {
  position: 'absolute',
  width: CHARACTER_SEAT.w * HEAD_GROWTH,
  height: CHARACTER_SEAT.h * HEAD_GROWTH,
  left: (HEAD_SEAT.w - CHARACTER_SEAT.w * HEAD_GROWTH) / 2,
  top: (HEAD_SEAT.h - CHARACTER_SEAT.h * HEAD_GROWTH) / 2,
};

const seatInHead = createSignal<HTMLElement | null>(null);

/** Registers her seat in the head across the panel's lazy boundary. */
export function setHeadSeat(el: HTMLElement | null): void {
  if (seatInHead.get() !== el) seatInHead.emit(el);
}

/** Returns her currently registered seat in the head. */
export function headSeat(): HTMLElement | null {
  return seatInHead.get();
}

/** Subscribes to changes of her registered seat in the head. */
export function watchHeadSeat(tell: () => void): () => void {
  return seatInHead.subscribe(tell);
}

let carriage: HTMLElement | null = null;

/** Registers the floating panel carriage that receives collapse travel. */
export function setPanelCarriage(el: HTMLElement | null): void {
  carriage = el;
}

/** Character geometry in layer coordinates; height follows the artwork's aspect ratio. */
interface SeatedAt { left: number; top: number; width: number }

/** Computes layer-relative seated geometry from a live slot measurement without moving the character. */
export function seatBox(slot: HTMLElement | null): SeatedAt | null {
  const hero = getCharacterHandle();
  if (!hero || !slot) return null;
  // Read where the seat stands once a running morph has carried it, never midway.
  const r = restingRect(slot);
  const origin = layerOrigin(hero.el);
  const pad = CHARACTER_SEAT.pad * (r.width / CHARACTER_SEAT.w);
  return {
    left: r.left + pad - origin.left,
    top: r.top + pad - origin.top,
    width: r.width - pad * 2,
  };
}

/** Gesture travel in panel pixels, the scale from panel space to the character layer, and how much wider she is folded, in layer px. */
interface CarryStep { left: number; top: number; scale: number; grow: number }

/** Shared gesture progress: 0 folded, 1 open. Module state supports interrupted retargeting. */
let carriedAt = 0;
let carriedStep: CarryStep = { left: 0, top: 0, scale: 1, grow: 0 };
/** Current carriage displacement in panel pixels. */
let shift = { x: 0, y: 0 };

/** Removes the active carriage displacement from a measured seat in the head. */
export function restingSeat(seat: SeatedAt | null): SeatedAt | null {
  if (!seat) return null;
  const scale = seatScale(seat);
  return { ...seat, left: seat.left - shift.x * scale, top: seat.top - shift.y * scale };
}

/** Where the gesture stands. */
export function carriedAlong(): number {
  return carriedAt;
}

/** Repositions the character while preserving current gesture progress. */
export function parkCharacter(seat: SeatedAt | null): SeatedAt | null {
  if (seat) placeCarried(seat, carriedStep, carriedAt);
  return seat;
}

/** Places the carriage and character from one progress value, with no independent character transition. */
function placeCarried(seat: SeatedAt, step: CarryStep, at: number): void {
  const back = 1 - at;
  shift = { x: back * step.left, y: back * step.top };
  if (carriage) {
    carriage.style.transform = back === 0
      ? 'none'
      : `translate(${shift.x}px, ${shift.y}px)`;
  }
  const hero = getCharacterHandle();
  if (!hero) return;
  hero.el.style.transition = 'none';
  hero.el.style.position = 'fixed';
  hero.el.style.width = `${seat.width + back * step.grow}px`;
  hero.el.style.left = `${seat.left + back * step.left * step.scale}px`;
  hero.el.style.top = `${seat.top + back * step.top * step.scale}px`;
}

/** Clips her drawn box to `viewport`'s, the scrolling plate her seat stands in, while it is scrolled,
 *  so a seat scrolled past its edge never draws her outside it; a plate at its top, as every deep dock
 *  stands, or null draws her whole, her glides and artwork past the plate's edge included. */
export function clipCharacterTo(viewport: HTMLElement | null): void {
  const hero = getCharacterHandle();
  if (!hero) return;
  if (!viewport || (viewport.scrollTop === 0 && viewport.scrollLeft === 0)) { hero.el.style.clipPath = ''; return; }
  const v = viewport.getBoundingClientRect(), r = hero.el.getBoundingClientRect();
  // The inset is in her own px, which CSS zoom draws larger than the window's.
  const scale = hero.el.offsetHeight > 0 ? r.height / hero.el.offsetHeight : 1;
  const cut = [v.top - r.top, r.right - v.right, r.bottom - v.bottom, v.left - r.left].map((d) => Math.max(0, d) / scale);
  hero.el.style.clipPath = cut.every((d) => d === 0) ? '' : `inset(${cut.map((d) => `${d}px`).join(' ')})`;
}

/** Scale from panel pixels to the character layer, derived from her measured width in the head. */
function seatScale(seat: SeatedAt): number {
  return seat.width / HEAD_SEAT.w;
}

/** Stores current gesture progress and travel for resize-time repositioning. */
export function setCarry(at: number, step: CarryStep = carriedStep): void {
  carriedAt = at;
  carriedStep = step;
}

/** Arrival overshoot as a fraction of the scale-up distance. */
const POP_PAST = 1 / 3;

/**
 * Animates cross-form arrival or departure with WAAPI while destination inline styles remain
 * authoritative. Returns null when no character or animation engine is available.
 */
export function popCharacter(
  to: 0 | 1,
  shape: { total: number; easing: string; land: string; from: number; past: number },
): Animation | null {
  const hero = getCharacterHandle();
  if (!hero) return null;
  hero.el.style.opacity = String(to);
  hero.el.style.transformOrigin = '50% 100%';
  hero.el.style.transform = to === 1 ? 'none' : `scale(${shape.from})`;
  if (typeof hero.el.animate !== 'function') return null;
  const small = { opacity: 0, transform: `scale(${shape.from})` };
  const home = { opacity: 1, transform: 'scale(1)' };
  // Arrivals overshoot; departures leave directly. Each keyframe easing controls its next interval.
  const frames = to === 1
    ? [
      { ...small, easing: shape.easing },
      {
        ...home,
        transform: `scale(${1 + (1 - shape.from) * POP_PAST})`,
        offset: shape.past,
        easing: shape.land,
      },
      home,
    ]
    : [{ ...home, easing: shape.easing }, small];
  return hero.el.animate(frames, { duration: shape.total * 1000, easing: CSS_CURVES.linear });
}

/** Writes visibility immediately for reduced motion and unchanged-form placement. */
export function showCharacter(to: 0 | 1): void {
  const hero = getCharacterHandle();
  if (!hero) return;
  hero.el.style.opacity = String(to);
  hero.el.style.transform = 'none';
}

/** Measures travel from her seat in the head to the folded seat in panel pixels. */
export function carryStep(seat: SeatedAt, folded: SeatedAt): CarryStep {
  const scale = seatScale(seat);
  return {
    left: (folded.left - seat.left) / scale,
    top: (folded.top - seat.top) / scale,
    scale,
    grow: folded.width - seat.width,
  };
}
