/**
 * Touch: one finger drives the active tool (or, on a camera-only surface, slides the camera), a
 * second finger turns the gesture into camera navigation (pinch zoom, pan and twist) until every
 * finger lifts. On a camera that tilts, two fingers side by side that slide up or down together
 * tilt it instead, decided once the fingers have travelled past the drag threshold. The editor's pointer machine and `use-camera-only.ts` both run it. Fingers navigate; they never
 * draw mid-gesture. A cancelled finger's edits are the tool's to roll back (`onPointerCancel`);
 * the gesture holds no stroke of its own. Two fingers that land and lift together without travelling
 * are a tap, which runs the caller's `onTwoFingerTap`.
 */
import { clientPoint } from '../../../platform/device/viewport/viewport-space';
import { TouchPinch, type PinchDelta } from '../gestures';
import type { CameraGestures } from '../camera-gestures';
import { timingFor, travelledPast } from '../../../platform/input/gesture-timing';

/** A touch that may still be a two-finger tap: when its first finger landed, where each finger
 *  landed, and whether the second has. */
interface TapCandidate { start: number; from: Map<number, { x: number; y: number }>; paired: boolean }

/** A navigation not yet read as a tilt or as pan, zoom and twist: the travel held back since the
 *  second finger landed, and the fingers' spread then. */
interface Undecided { held: PinchDelta; spread: number }

/** The most a tilt's fingers may twist before deciding, in radians. */
const TILT_TWIST = 0.15;

/** Whether two fingers whose line runs at `angle` read as side by side: nearer level than upright. */
const sideBySide = (angle: number): boolean => Math.abs(Math.cos(angle)) >= Math.SQRT1_2;

export class TouchGesture {
  /** On from the second finger landing until every finger lifts. */
  navigating = false;
  private readonly pinch = new TouchPinch();
  private tap: TapCandidate | null = null;
  /** How this navigation drives the camera: held until decided, then a tilt or pan, zoom and twist. */
  private reading: Undecided | 'tilt' | 'navigate' = 'navigate';

  /** Fingers down on this surface. */
  get fingers(): number { return this.pinch.count; }

  constructor(private readonly gestures: CameraGestures, private readonly onTwoFingerTap?: () => void) {}

  /**
   * A press. A second finger turns the gesture into navigation, running `abandon` to cancel
   * whatever the first finger started; a single finger falls through to the tool/select path.
   * Returns whether the press is consumed here.
   */
  down(e: PointerEvent, abandon: (x: number, y: number) => void): boolean {
    if (e.pointerType !== 'touch') return false;
    const at = clientPoint(e);
    const count = this.pinch.down(e.pointerId, at.x, at.y);
    this.noteTapDown(e, count, at);
    if (count === 2) {
      // Second finger = navigation, never drawing: cancel whatever the first finger
      // started (stroke, drag, region brush) and hand the gesture to pinch/pan.
      e.preventDefault();
      abandon(clientPoint(e).x, clientPoint(e).y);
      if (!this.navigating) this.reading = this.gestures.touchTilts()
        ? { held: { panX: 0, panY: 0, scale: 1, twist: 0, midX: at.x, midY: at.y }, spread: this.pinch.pair?.dist ?? 0 }
        : 'navigate';
      this.navigating = true;
      return true;
    }
    if (count > 2) { e.preventDefault(); return true; } // extra fingers join the navigation gesture
    if (this.navigating) { e.preventDefault(); return true; } // still mid-gesture
    return false;
  }

  /** Keeps the pinch baseline fresh, and drives the camera while navigating. `leftPanning` is a
   *  one-finger drag the press resolved as a pan. Returns whether the move is consumed here. */
  move(e: PointerEvent, leftPanning: boolean): boolean {
    if (e.pointerType !== 'touch') return false;
    // Keep the tracker current on every touch move (so the pinch baseline is fresh the
    // instant a second finger lands); its deltas drive the camera only while navigating.
    const at = clientPoint(e);
    const delta = this.pinch.move(e.pointerId, at.x, at.y);
    const from = this.tap?.from.get(e.pointerId);
    const slop = timingFor(e).twoFingerTapSlop;
    if (from && travelledPast(at.x - from.x, at.y - from.y, slop)) this.tap = null;
    if (this.navigating) {
      if (delta) this.navigate(delta, timingFor(e).dragThreshold);
      return true;
    }
    // A one-finger pan drag slides the camera, the touch analog of the desktop left-drag pan. A
    // second finger switches to the pinch/pan/twist gesture above.
    if (leftPanning && delta) {
      this.gestures.touch({ ...delta, scale: 1, twist: 0 }); // one finger slides, it does not zoom or twist
      return true;
    }
    return false;
  }

  /** One move's travel while navigating: held until the fingers have travelled past `threshold`,
   *  then read as a tilt (two fingers side by side sliding up or down together, without spreading
   *  or twisting) or as pan, zoom and twist, which gets the held travel at once. */
  private navigate(delta: PinchDelta, threshold: number): void {
    const reading = this.reading;
    if (reading === 'navigate') { this.gestures.touch(delta); return; }
    if (reading === 'tilt') { if (this.pinch.count >= 2) this.gestures.touchTilt(-delta.panY); return; }
    const h = reading.held;
    const held: PinchDelta = {
      panX: h.panX + delta.panX, panY: h.panY + delta.panY, scale: h.scale * delta.scale, twist: h.twist + delta.twist, midX: delta.midX, midY: delta.midY,
    };
    const pair = this.pinch.pair;
    const spread = pair ? Math.abs(pair.dist - reading.spread) : 0;
    if (!travelledPast(held.panX, held.panY, threshold) && spread <= threshold && Math.abs(held.twist) < TILT_TWIST) {
      this.reading = { held, spread: reading.spread };
      return;
    }
    const tilts = pair !== null && sideBySide(pair.angle) && Math.abs(held.panY) >= 2 * Math.abs(held.panX)
      && spread <= Math.abs(held.panY) / 2 && Math.abs(held.twist) < TILT_TWIST;
    this.reading = tilts ? 'tilt' : 'navigate';
    if (tilts) this.gestures.touchTilt(-held.panY);
    else this.gestures.touch(held);
  }

  /** A finger lifted. Returns whether the release belongs to navigation, which never reaches the
   *  tool/select paths. */
  up(e: PointerEvent): boolean {
    if (e.pointerType !== 'touch') return false;
    const count = this.pinch.up(e.pointerId);
    if (count === 0) {
      const tap = this.tap;
      this.tap = null;
      if (this.navigating && tap?.paired && e.timeStamp - tap.start <= timingFor(e).twoFingerTapMs) this.onTwoFingerTap?.();
    }
    if (this.navigating) {
      if (count === 0) this.navigating = false;
      return true;
    }
    return false;
  }

  /** A finger landed as the `count`th: the first opens a tap candidate, the second pairs it, and any
   *  more make the touch something other than a two-finger tap. */
  private noteTapDown(e: PointerEvent, count: number, at: { x: number; y: number }): void {
    if (count === 1 && !this.navigating) {
      this.tap = { start: e.timeStamp, from: new Map([[e.pointerId, at]]), paired: false };
    } else if (count === 2 && this.tap && !this.tap.paired) {
      this.tap.from.set(e.pointerId, at);
      this.tap.paired = true;
    } else {
      this.tap = null;
    }
  }

  /** The browser cancelled a finger; the caller has already cancelled the tool's press. */
  cancelled(e: PointerEvent): void {
    this.tap = null;
    if (this.pinch.up(e.pointerId) === 0) this.navigating = false;
  }
}
