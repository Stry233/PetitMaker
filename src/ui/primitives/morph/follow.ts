/** The follow clock: the time a pass set off at, and the frames that follow its pieces while it runs. */
import { progressAt } from '../../design/motion';
import type { MotionId } from '../../design/motion/registry';
import { effectiveZoom, visualRect } from '../../design/visual-rect';
import { bareOrigin, cardKids, layoutIn, movePiece, PROBE_PX, type Carried } from './moves';
import { page, placeLayouts, type Scope } from './scope';
import { restandStyle } from './snapshot';
import { MORPH_ANIMATION } from './vocabulary';

/** Settles once every animation in `started` has finished or been cancelled, those added to it while
 *  it runs included. */
export async function allFinished(started: Animation[]): Promise<void> {
  for (;;) {
    const live = started.filter((anim) => anim.playState !== 'finished' && anim.playState !== 'idle');
    if (!live.length) return;
    await Promise.allSettled(live.map((anim) => anim.finished));
  }
}

/** Runs `check` on every frame after its animation frame callbacks and layout and before its paint (a
 *  size observer on a probe each frame resizes), so whatever a callback committed that frame is seen
 *  before it is drawn; stops once `check` returns false. */
function beforeEachPaint(check: () => boolean): void {
  if (typeof ResizeObserver !== 'function' || typeof requestAnimationFrame !== 'function') return;
  const probe = document.createElement('div');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;visibility:hidden;pointer-events:none';
  document.body.appendChild(probe);
  const watch = new ResizeObserver(() => { if (!check()) { watch.disconnect(); probe.remove(); } });
  watch.observe(probe);
  const tick = () => {
    if (!probe.isConnected) return;
    probe.style.width = probe.style.width === '1px' ? '2px' : '1px';
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * Follows the pieces of a pass while it runs: one a later commit moves or resizes (a dock landing, a
 * panel's content arriving a frame late) is drawn on from where its move draws it to its new box, on
 * the same clock, from the start whose eased path passes through there, so it never jumps at the start,
 * midway or as the pass ends. A move all but run, or none, takes the motion's departure
 * share or what is left of the motion instead.
 */
export function follow(
  scope: Scope, started: Animation[], pieces: Carried[],
  { motion, duration, easing, out, pass }: { motion: MotionId; duration: number; easing: string; out: number; pass: Pass },
): void {
  beforeEachPaint(() => {
    if (scope.running !== started) return false;
    if (!started.some((anim) => anim.playState === 'running' || anim.playState === 'paused')) return false;
    const holding = !pass.off;
    // The pass's clock: the start time the compositor gave its first move, read before any move is
    // re-aimed this frame and kept once read, the time it set off at until then. Never a move's own
    // time, which stops at its end and restarts with a re-aimed move, so a piece re-aimed every frame
    // would start over every frame and the pass never end.
    if (pass.off && !pass.timed) {
      const first = passClock(scope)?.startTime;
      if (first != null) { pass.at = Number(first); pass.timed = true; }
    }
    const clockStart = pass.off ? pass.at : null;
    const passTime = clockStart === null ? 0 : Math.max(0, timelineNow() - clockStart);
    // A pass follows its pieces for its motion and the departure share past it, no longer: what a
    // commit moves after that lands at once.
    if (!holding && passTime > duration + out) return false;
    // Read every piece before any is re-aimed, then probe them together: a read after an animation
    // starts or ends recalculates the page's style, once per piece if they interleave.
    const frame = scope.frame?.() ?? null;
    const moved = pieces.flatMap((piece) => {
      const real = piece.real ?? piece.el;
      if (!real.isConnected || !piece.el.isConnected) return [];
      const layout = layoutIn(real, frame);
      return layout === piece.layout ? [] : [{ piece, layout }];
    });
    if (!moved.length) return true;
    const frameNow = frame ? visualRect(frame) : null;
    const aims = moved.map(({ piece, layout }) => {
      piece.layout = layout;
      const own = passTime - piece.since;
      // Where its move draws it now on its old box: read off the move, since a reading now would put
      // the old move on the new layout, which no frame showed; carried as far as its frame has moved.
      const was = piece.box, from = piece.start;
      const at = piece.anims.length ? progressAt(motion, Math.min(1, Math.max(0, own / piece.duration))) : 1;
      const dx = frameNow && piece.frameAt ? frameNow.left - piece.frameAt.left : 0;
      const dy = frameNow && piece.frameAt ? frameNow.top - piece.frameAt.top : 0;
      piece.frameAt = frameNow;
      for (const anim of piece.anims) { anim.cancel(); started.splice(started.indexOf(anim), 1); }
      return {
        piece,
        drawnNow: {
          left: from.left + (was.left - from.left) * at + dx, top: from.top + (was.top - from.top) * at + dy,
          width: from.width + (was.width - from.width) * at, height: from.height + (was.height - from.height) * at,
        },
      };
    });
    // A copy in the lifted layer stands on the piece's new box first. Copies stand fixed in layers of
    // their own, so none moves another or a real piece: every place is read, then written, then every
    // box read back, in one layout.
    const restood = aims.map(({ piece }) => (piece.real ? restandStyle(piece.el, visualRect(piece.real)) : null));
    aims.forEach(({ piece }, i) => { const place = restood[i]; if (place) Object.assign(piece.el.style, place); });
    for (const { piece } of aims) {
      piece.box = visualRect(piece.el);
      // Its size, and so its origin in px, and its zoom may have changed with its layout.
      piece.origin = bareOrigin(piece.el);
      if (piece.wasScale !== null) {
        piece.content = piece.wasScale / effectiveZoom(piece.el);
        piece.kids = [...cardKids(piece.el), ...piece.kids.filter((kid) => kid.stood && kid.el.isConnected)];
      }
    }
    const shift = `translate(${PROBE_PX}px, ${PROBE_PX}px)`;
    const probes = aims.map(({ piece }) => {
      const probe = piece.el.animate([{ transform: shift }, { transform: shift }], { duration, composite: 'add' });
      probe.pause();
      return probe;
    });
    const probed = aims.map(({ piece }) => visualRect(piece.el));
    for (const probe of probes) probe.cancel();
    const e = progressAt(motion, Math.min(1, Math.max(0, passTime / duration)));
    const along = e < 0.9;
    const k = along ? e : 0;
    aims.forEach(({ piece, drawnNow }, i) => {
      const box = piece.box;
      const kx = (probed[i]!.left - box.left) / PROBE_PX, ky = (probed[i]!.top - box.top) / PROBE_PX;
      if (Math.abs(kx) < 1e-3 || Math.abs(ky) < 1e-3) return;
      piece.kx = kx;
      piece.ky = ky;
      // The start whose eased path passes through where the piece is drawn now.
      const s = {
        left: (drawnNow.left - box.left * k) / (1 - k), top: (drawnNow.top - box.top * k) / (1 - k),
        sx: (drawnNow.width - box.width * k) / (1 - k) / box.width, sy: (drawnNow.height - box.height * k) / (1 - k) / box.height,
      };
      piece.start = { left: s.left, top: s.top, width: s.sx * box.width, height: s.sy * box.height };
      piece.duration = along ? duration : Math.max(out, duration - passTime);
      piece.since = along ? 0 : passTime;
      piece.anims = movePiece(piece, s, piece.kids, { duration: piece.duration, easing });
      for (const anim of piece.anims) {
        anim.id = MORPH_ANIMATION;
        // On the pass's own clock; while the clock waits to start, a new move starts with it.
        if (along && clockStart !== null) anim.startTime = clockStart;
        if (holding) anim.pause();
        started.push(anim);
      }
    });
    // What stands on a re-aimed piece (the character on her seat) takes its place on the new box, and
    // is followed from where it is drawn on the next frame.
    if (scope === page) placeLayouts();
    return true;
  });
}

/** Whether a pass has set off, the document timeline's time it did, and whether that time is the
 *  start the compositor gave its moves rather than the frame `go` ran in. */
export interface Pass { off: boolean; at: number | null; timed: boolean }

/** The document timeline's time now, in ms. */
export function timelineNow(): number {
  const t = typeof document !== 'undefined' ? document.timeline?.currentTime : null;
  return t == null ? performance.now() : Number(t);
}

/** A move of the running pass still on the time its moves set off at: a piece's that was never
 *  re-aimed but along its path. Null while the pass is held, or with no move. */
export function passClock(scope: Scope): Animation | null {
  const live = (anim: Animation | null) => !!anim && anim.playState !== 'idle' && anim.playState !== 'paused';
  if (live(scope.clock)) return scope.clock;
  scope.clock = null;
  for (const piece of scope.pieces) {
    if (piece.since !== 0) continue;
    // A move of its transform, which the compositor runs, rather than a held origin or clip.
    const move = piece.anims.find((anim) => live(anim) && !!(anim.effect as KeyframeEffect | null)?.getKeyframes?.().some((k) => k.transform != null));
    if (move) return (scope.clock = move);
  }
  return null;
}
