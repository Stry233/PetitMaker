import * as THREE from 'three';
import type { GridState, PlacedObject } from '../../../../core/model/types';
import { BodyOutlines3D, MOVE_ORIGIN_LOOK, outlineEase, type BodyOutlineLook } from '../body-outlines';
import type { ContourDash } from '../../geometry/objects/move-silhouette';
import { animConfig } from '../../../shared/motion/anim-config';
import { setRingShare } from '../../../shared/overlay/selection-marks';
import type { OverlayHost3D } from './host';
import { SelectionSilhouette3D } from './selection-silhouette';

/** A move origin's outline as a drag starts: the move origin's contour, solid and unfilled. */
const SELECTION_LOOK: BodyOutlineLook = { ...MOVE_ORIGIN_LOOK, dash: null, fillOpacity: 0, name: 'selection-outline' };

/** Screen px one cell spans at the selection's centre: the outlines show from `NEAR_IN` and give way
 *  to the screen marks below `NEAR_OUT`, apart so a camera resting between them never flickers. */
const NEAR_IN = 26;
const NEAR_OUT = 21;

interface Fade { from: number; target: number; since: number }

/**
 * The selected objects' outlines in the 3D view: silhouettes the scene hides where anything stands
 * in front (`SelectionSilhouette3D`), whatever the count. When a move preview starts, the move
 * origins' traced contours (`BodyOutlines3D`) take over on the dash's clock: they appear solid where
 * the silhouettes fade, and their gaps open into the move origin's dashes. Near enough the outlines
 * mark the members and the per-member rings fade out (`selection-marks.ts:setRingShare`); farther out
 * the outlines fade out and the rings back in, on the outline fade's clock. A move's origins are
 * always outlined.
 */
export class SelectionOutline3D {
  /** The move origins' contours. */
  private readonly outlines: BodyOutlines3D;
  private readonly silhouettes: SelectionSilhouette3D;
  private moveIds: readonly string[] | null = null;
  private shownKey = '';
  private shownState: GridState | null = null;
  /** The placed objects the outlines were traced from; an edit replaces an object's record. */
  private shownObjects: readonly (PlacedObject | undefined)[] = [];
  /** How far the outlines, rather than the rings, mark the selection. */
  private readonly share: Fade = { from: 0, target: 0, since: 0 };
  /** 0 a solid selection outline, 1 the move origin's dashes. */
  private readonly dash: Fade = { from: 0, target: 0, since: 0 };

  constructor(
    private readonly host: OverlayHost3D,
    private readonly camera: THREE.Camera | undefined,
    private readonly viewport: (() => { width: number; height: number }) | undefined,
  ) {
    this.outlines = new BodyOutlines3D(host.group, { camera, viewport, nowMs: () => host.nowMs(), modelQuality: () => host.modelQuality() }, SELECTION_LOOK);
    this.silhouettes = new SelectionSilhouette3D(host.group, () => host.modelQuality(), { stroke: SELECTION_LOOK.stroke, opacity: SELECTION_LOOK.opacity });
  }

  /** A move preview of `ids` starts or follows the pointer. */
  move(ids: readonly string[]): void {
    if (!this.moveIds) this.retarget(this.dash, 1, !(this.silhouettes.size && this.share.target));
    this.moveIds = ids;
    this.host.requestRender();
  }

  endMove(): void {
    if (!this.moveIds) return;
    this.moveIds = null;
    this.retarget(this.dash, 0);
    this.host.requestRender();
  }

  /** Outline `selected`, the selection the overlay's boxes resolved on the map, and the move's
   *  origins while one runs; once per rendered frame. */
  flush(selected: readonly string[]): void {
    const state = this.host.state();
    const joins = { on: this.host.liveState() };
    this.silhouettes.show(state, selected, joins);
    if (!this.moveIds && selected.length) this.retarget(this.share, this.wantsOutlines() ? 1 : 0);
    const ids = this.moveIds ?? [];
    const key = ids.join(',');
    const objects = ids.map((id) => state.objects.get(id));
    if (key !== this.shownKey || state !== this.shownState || objects.some((o, i) => o !== this.shownObjects[i])) {
      this.shownKey = key;
      this.shownState = state;
      this.shownObjects = objects;
      this.outlines.show(state, ids, joins);
    }
    this.restyle();
    this.outlines.update();
    setRingShare(1 - this.at(this.share));
  }

  /** Renders the silhouettes' masks for the frame about to be drawn at `size` device px. */
  render(renderer: THREE.WebGLRenderer, size: { width: number; height: number }): void {
    if (!(this.camera instanceof THREE.PerspectiveCamera) || !this.viewport) return;
    this.silhouettes.render(renderer, this.camera, size, this.viewport().height);
  }

  /** Advances the fades and the dash; true while one runs. */
  tick(): boolean {
    const now = this.host.nowMs();
    const running = [this.share, this.dash].some((f) => f.from !== f.target && now - f.since < this.durationOf(f));
    this.restyle();
    setRingShare(1 - this.at(this.share));
    return this.outlines.tick() || running;
  }

  dispose(): void {
    this.outlines.dispose();
    this.silhouettes.dispose();
    setRingShare(1);
  }

  private restyle(): void {
    const m = this.at(this.dash);
    this.outlines.restyle(dashAt(m), MOVE_ORIGIN_LOOK.fillOpacity * m);
    this.silhouettes.opacity = this.at(this.share) * (1 - m);
  }

  private wantsOutlines(): boolean {
    if (!this.camera || !this.viewport) return false;
    const centre = this.silhouettes.centre();
    if (!centre) return this.share.target === 1;
    this.camera.updateMatrixWorld();
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    const a = centre.clone().project(this.camera), b = centre.clone().add(right).project(this.camera);
    const { width, height } = this.viewport();
    const px = Math.hypot((b.x - a.x) * width / 2, (b.y - a.y) * height / 2);
    return px >= (this.share.target ? NEAR_OUT : NEAR_IN);
  }

  private durationOf(fade: Fade): number {
    return fade === this.dash ? animConfig.outlineDash.durationMs : animConfig.outlineFade.durationMs;
  }

  private at(fade: Fade): number {
    return fade.from + (fade.target - fade.from) * outlineEase(fade.since, this.host.nowMs(), this.durationOf(fade));
  }

  private retarget(fade: Fade, target: number, jump = false): void {
    if (fade.target === target && !jump) return;
    fade.from = jump ? target : this.at(fade);
    fade.target = target;
    fade.since = this.host.nowMs();
    this.host.requestRender();
  }
}

/** The dash at `m` of the way from solid to the move origin's: the gaps open from just closed (a
 *  gap the line's round caps fill) to the move origin's. */
function dashAt(m: number): ContourDash | null {
  const dash = MOVE_ORIGIN_LOOK.dash;
  if (m <= 0 || !dash) return null;
  const closed = Math.min(MOVE_ORIGIN_LOOK.width, dash.period - dash.on);
  const gap = closed + (dash.period - dash.on - closed) * m;
  return { on: dash.period - gap, period: dash.period };
}
