/**
 * The canvas motion registry: every animation constant both map views play (durations,
 * amplitudes, particle counts, caps). `view` ranks below `ui`, so these cannot be entries in
 * `ui/design/motion/registry.ts`, which owns DOM motion; a canvas motion is declared here and named
 * at its call site. Each one passes `platform/channels/motion-state.ts:isMotionReduced`, under
 * which it lands on its end state at once.
 *
 * The defaults favor short, springy, toy-like motion.
 */
import { hexStringToNumber } from '../../../core/base/color';
import { ERROR_RED } from '../../../assets/brand-palette';

/**
 * Overshoot ease, landing exactly on 1 at t = 1; `s` controls the overshoot. Lives here with the
 * tunables it is always paired with, so both renderers can share one curve: an easing that differs
 * between the 2D and 3D tween of the same beat is the same drift a duplicated duration would be.
 */
export function easeOutBack(t: number, s = 1.7): number {
  const c3 = s + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2);
}

/** Ease-out cubic: fast out of the start, settling into 1. */
export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Ease-out quadratic: a gentler settle than the cubic. */
/** Ease-in-out cubic: slow away, slow home, for a move from rest to rest. */
export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutQuad(t: number): number {
  return 1 - (1 - t) * (1 - t);
}

/** A decaying regional flash. `alpha = peakAlpha * (1 - t²)` over `durationMs`. */
interface FlashSpec {
  peakAlpha: number;
  durationMs: number;
  color: number;
}

export const animConfig = {
  flash: {
    /** "Something committed here." A light pulse — visible over any terrain
     *  (a material-tint blended into matching terrain), still well under the error curve. */
    commit: { peakAlpha: 0.35, durationMs: 200, color: 0xffffff } as FlashSpec,
    /** Rare → loud. Used by `flashErrors`. */
    error: { peakAlpha: 0.45, durationMs: 400, color: hexStringToNumber(ERROR_RED) } as FlashSpec,
    /** A repeated violation with identical evidence (a brush held over a landmark
     *  rejects once per pointer sample) stays quiet this long after its flash
     *  started, then may pulse again — one clean flash instead of a solid strobe. */
    errorRepeatCooldownMs: 900,
  },

  /** Placement plop: squash on landing, then bounce to rest. squashX/Y is
   *  the 1×1 amplitude; larger footprints get a smaller squash (scaled by ~1/size).
   *  `bounce` is the settle overshoot (higher = bouncier). */
  plop: { squashX: 1.12, squashY: 0.86, settleMs: 200, bounce: 2.6 },

  /** Deletion: collapse is the carrier; the poof fires partway through it. */
  deletion: { collapseMs: 180, poofOffsetFrac: 0.4 },

  /** Object rotation: an angular ease, not a squash — a turn reads as a
   *  rotation; a squash would read as a re-place. `overshoot` is the `easeOutBack`
   *  overshoot of the spin curve both views sample. */
  rotation: { durationMs: 180, overshoot: 2.4 },

  /** Group rotation: the selection turns as one rigid body, every member arcing about the shared
   *  centre. Longer than a single spin because a member also travels (an outer member crosses a
   *  whole radius, not just its own axis), and a milder overshoot because that travel is already
   *  the beat — the single spin's 2.4 on a swinging arm reads as a wobble. */
  groupRotation: { durationMs: 280, overshoot: 1.2 },

  /** Group flip: the body squashes along the flip's axis to nothing and opens out again, mirrored,
   *  like a card turning over, on the group rotation's clock and curve (`group-arc.ts:groupEase`), so
   *  it opens a little past flat and settles as a turn swings a little past its quarter.
   *  `minScale` keeps a squashed body's matrix invertible at the turn. */
  groupFlip: { minScale: 0.04 },

  /** Selection ring pop: a constant pixel travel, not a constant scale fraction. A fixed fraction
   *  moves a large footprint's edges many times as far as a single cell's, so one easing would read
   *  as a tick on a tree and a bounce on a landmark. `maxAmp` caps the travel on a sub-tile box. */
  selectionPop: { travelPx: 12, maxAmp: 0.2, durationMs: 180 },

  /** How long a camera glide the view controls start (zoom and tilt steppers, fit to map) runs in
   *  each view, eased out cubic. */
  cameraGlide: { map2dMs: 220, map3dMs: 260 },

  /**
   * The 3D map's photo, play and build views (`map3d/camera/scene-views.ts`). A change of view is
   * one eased move of the camera, longer the farther it travels over the ground; within a view
   * the camera, the wedge that says where the character faces and the camera's push-in round a
   * wall follow what is asked on short time constants. A hop is a change of level, a jump a
   * crossing of water (longer by `jumpPerCellMs` a cell), a teleport the move to an aimed place;
   * in the play view a ring widens from the standing mark for `pulseMs` on arriving.
   */
  sceneView: {
    travelMs: { least: 650, perCell: 12, most: 1500 },
    followMs: 80, headingMs: 110, armInMs: 60, armOutMs: 600,
    hopMs: 260, jumpMs: 380, jumpPerCellMs: 40, teleportMs: 450,
    pulseMs: 600,
  },

  /** The cell grid gliding between grids (a terrain brush armed or put down under the automatic
   *  grid), eased out cubic, so the lines slide half a cell rather than jump. */
  gridShift: { durationMs: 220 },

  /** A plan note arriving on or leaving the notes layer, eased out quadratic. */
  noteFade: { durationMs: 220 },

  /** A note ghost arriving under the pointer (measure, route and chip previews), eased out
   *  quadratic; it follows the pointer and leaves without a fade, as the cell ghosts do. */
  noteGhost: { fadeInMs: 120 },

  /** Layer-visibility fade: the whole per-elevation object container, as one
   *  fade — never per-object. */
  layerFade: { durationMs: 180 },

  /** The 3D view's opening camera fly-in (far → the resting frame). Ambient: skipped outright
   *  under reduced motion, and landed early by any camera verb, so this is how long it runs for
   *  someone who watches it rather than how long the view is held. */
  intro3d: { durationMs: 800 },

  /** Shared pooled particle emitter (spawnPuff) — placement dust + deletion poof. */
  puff: {
    globalCap: 12,        // concurrent particles across place + delete
    /** Placement dust — small, warm, settling (upward fan, mild gravity). */
    place: { count: 5, spread: 0.9, lifetimeMs: 330, risePx: 6, gravity: 8, arcSpread: 4.4, maxRadiusPx: 14, color: 0xefe6cf },
    /** Deletion poof — energetic, same-hue, near-radial scatter with gravity.
     *  count = countBase + round(area · countPerArea), capped at countCap. The
     *  spread is footprint-INDEPENDENT (a tight central burst at any size). */
    delete: { countBase: 5, countPerArea: 1 / 3, countCap: 10, spreadMul: 1.7, lifetimeMs: 340, gravity: 14, arcSpread: 6.28, risePx: 6, maxRadiusPx: 13 },
  },

  /** Work that lands at once arriving step by step (`staged-arrival.ts`): the gap between two steps, shortened so that any
   *  burst is whole on screen within `capMs`, and the most steps one change's objects arrive in. */
  stagedArrival: { gapMs: 70, capMs: 1500, partsPerChange: 24 },

  /** A body outline (a selected object, a moved object's origin) fading in or out, and the 3D
   *  selection's hand-over between body outlines and screen marks. */
  outlineFade: { durationMs: 160 },

  /** A selected object's solid outline opening into the move origin's dashes as a drag starts,
   *  and closing again when the move ends. */
  outlineDash: { durationMs: 220 },
};
