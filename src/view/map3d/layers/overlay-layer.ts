import type { GlQuality } from '../../../platform/device/device-quality';
import * as THREE from 'three';
import type { GridState, ValidationError } from '../../../core/model/types';
import type { FlipAxes } from '../../../tools/objects';
import type { GhostBlock, GhostCell, GhostPrior, GhostPaint, HoverBody, PlacementGhost, RegionGuides, ToolOverlay, SelectionOpts, WorkZone } from '../../../tools/pointer/runtime';
import type { MacroRect } from '../../interaction/marquee';
import type { RowSpan } from '../../../core/grid/cell-spans';
import type { TrimmedCell } from '../../../tools/trim';
import { type CellSet, type GridId, type MixedCellSet } from '../../../core/grid/grids';
import type { PlacedObject } from '../../../core/model/types';
import type { Rect } from '../../../core/grid/rect';
import type { OverlayHost3D } from './overlay/host';
import { BoxMaterials } from './overlay/paint';
import { OverlayGhosts3D } from './overlay/ghost';
import { Boxes3D } from './overlay/boxes';
import { OverlayFlashes3D } from './overlay/flash';
import { OverlayRegions3D } from './overlay/region';
import { OverlayNoteGhost3D } from './overlay/note-ghost';
import { OverlayWorkZones3D } from './overlay/work-zones';
import { OverlayFlagged3D } from './overlay/flagged';
import { SelectionOutline3D } from './overlay/selection-outline';
import type { MapAnnotation } from '../../../core/model/annotations';
import type { JoinPreview } from '../../../state/fence-joins';

/** What the 3D overlay reads from the scene that holds it. */
interface Overlay3DDeps {
  /** The map the decals drape over (the scene's peel view while layers are hidden). */
  state(): GridState;
  /** The live map, when `state` is a view of it; see `OverlayHost3D.liveState`. */
  liveState?(): GridState;
  requestRender(): void;
  /** See `OverlayHost3D.previewJoins`. */
  previewJoins?(preview: JoinPreview | null): void;
  /** The rendered body box of a placed object, which selection marks fit. */
  objectBox?(id: string): THREE.Box3 | null;
  nowMs?(): number;
  /** See `OverlayHost3D.holdTerrain`. */
  holdTerrain?(prior: readonly GhostPrior[]): () => void;
  /** Shows the moved objects at their destinations while a move preview runs; `valid` says whether
   *  the drop would be accepted. */
  moveObjects?(destinations: readonly PlacedObject[], valid: boolean): void;
  /** The camera and canvas rect the selection's, move origins' and flags' screen-space outlines
   *  project through. */
  camera?: THREE.Camera;
  viewport?(): { width: number; height: number };
  modelQuality?(): GlQuality;
}

/**
 * The 3D ToolOverlay: every piece of tool feedback the 2D OverlayLayer draws,
 * as surface-draped decals in one scene group. Ghost updates are rAF-coalesced
 * (flush() runs once per rendered frame — a pointer stroke calls showGhost per
 * move); flashes decay through tick(). Colors arrive as the same 0xRRGGBB
 * numbers the 2D overlay uses, so validity tints match across views.
 */
export class OverlayLayer3D implements ToolOverlay, OverlayHost3D {
  readonly group = new THREE.Group();
  readonly mats = new BoxMaterials();

  private isMoving = false;

  private readonly regions: OverlayRegions3D;
  private readonly ghosts = new OverlayGhosts3D(this);
  private readonly boxes = new Boxes3D(this, () => this.deps);
  private readonly flashes = new OverlayFlashes3D(this);
  private readonly noteGhost = new OverlayNoteGhost3D(this);
  private readonly workZones = new OverlayWorkZones3D(this);
  private readonly flagged: OverlayFlagged3D;
  private readonly outline: SelectionOutline3D;

  readonly state = (): GridState => this.deps.state();
  readonly liveState = (): GridState => this.deps.liveState?.() ?? this.deps.state();
  readonly previewJoins = (preview: JoinPreview | null): void => this.deps.previewJoins?.(preview);
  readonly requestRender = (): void => this.deps.requestRender();
  readonly holdTerrain = (prior: readonly GhostPrior[]): (() => void) => this.deps.holdTerrain?.(prior) ?? (() => {});
  readonly objectBox = (id: string): THREE.Box3 | null => this.deps.objectBox?.(id) ?? null;
  readonly nowMs = (): number => this.deps.nowMs?.() ?? performance.now();
  readonly modelQuality = (): GlQuality => this.deps.modelQuality?.() ?? 'full';
  private moveObjects(destinations: readonly PlacedObject[], valid = true): void { this.deps.moveObjects?.(destinations, valid); }

  constructor(private readonly deps: Overlay3DDeps) {
    this.regions = new OverlayRegions3D(this);
    this.flagged = new OverlayFlagged3D(this, deps.camera, deps.viewport);
    this.outline = new SelectionOutline3D(this, deps.camera, deps.viewport);
    this.group.add(this.regions.regionDimensions.group);
    this.group.add(this.noteGhost.notes.group);
    this.group.add(this.workZones.notes.group);
    this.group.renderOrder = 50; // over terrain and water, under nothing that matters
  }

  moving(): boolean {
    return this.isMoving;
  }

  showGhost(set: MixedCellSet, paint: GhostPaint, trim?: readonly TrimmedCell[], losses?: readonly GhostCell[]): void {
    this.ghosts.showGhost(set, paint, trim, losses);
  }

  showGhostSpans(spans: RowSpan[], paint: GhostPaint, grid: GridId, trim?: readonly TrimmedCell[]): void {
    this.ghosts.showGhostSpans(spans, paint, grid, trim);
  }

  showObjectMove(destinations: readonly PlacedObject[], valid: boolean): void {
    this.outline.move(destinations.map(obj => obj.id));
    this.isMoving = true;
    this.ghosts.hideBodies();
    this.clearHover();
    this.boxes.setShadowsVisible(false);
    this.moveObjects(destinations, valid);
    this.requestRender();
  }

  clearGhost(): void {
    this.outline.endMove();
    if (this.isMoving) {
      this.isMoving = false;
      this.moveObjects([]);
      this.boxes.setShadowsVisible(true);
    }
    this.ghosts.clearGhost();
    this.noteGhost.clear();
    this.requestRender();
  }

  showNoteGhost(note: MapAnnotation, label: string): void {
    this.noteGhost.show(note, label);
  }

  showPlacementGhost(ghost: PlacementGhost, valid: boolean): void {
    this.ghosts.showPlacementGhost(ghost, valid);
  }

  showGroupPlacementGhost(members: readonly PlacementGhost[], valid: boolean, onBuilt?: boolean, moves?: readonly string[]): void {
    this.ghosts.showGroupPlacementGhost(members, valid, onBuilt, moves);
  }

  /** Consume the pending selection and ghost updates — called once per rendered frame. */
  flush(): void {
    this.boxes.flush();
    this.outline.flush(this.boxes.selectedObjects());
    this.ghosts.flush();
    this.noteGhost.flush();
    this.workZones.flush();
    this.flagged.flush();
  }

  /** Renders the offscreen passes the next frame's overlay samples (the selection's silhouette
   *  masks) at the frame's `size` in device px; after `flush`, before the scene. */
  renderPasses(renderer: THREE.WebGLRenderer, size: { width: number; height: number }): void {
    this.outline.render(renderer, size);
  }

  showSelection(rect: Rect, grid: GridId, opts: SelectionOpts = {}): void { this.boxes.showSelection(rect, grid, opts); }
  showObjectSelection(objectId: string, append = false): void { this.boxes.showObjectSelection(objectId, append); }
  /** The members the last flush could draw no selection for: the map no longer holds them. */
  unresolvedSelections(): readonly string[] { return this.boxes.unresolvedSelections(); }
  clearSelection(): void { this.boxes.clearSelection(); }
  turnBlocks(blocks: readonly GhostBlock[], prior: readonly GhostPrior[], pivot: { x: number; y: number }, sweepDeg: number, flip?: FlipAxes): void {
    this.ghosts.turnBlocks(blocks, prior, pivot, sweepDeg, flip);
  }
  showHover(rect: Rect, grid: GridId, body: HoverBody | null = null): void { this.boxes.showHover(rect, grid, body); }
  clearHover(): void { this.boxes.clearHover(); }
  showBand(rect: MacroRect): void { this.boxes.showBand(rect); }
  clearBand(): void { this.boxes.clearBand(); }

  flashCommit(sets: readonly CellSet[], opts: { color?: number } = {}): void { this.flashes.flashCommit(sets, opts); }
  flashErrors(errors: ValidationError[]): void { this.flashes.flashErrors(errors); }

  /** Advance flash decay, the selection outline's fades and dash, and the region pulse; true while
   *  any runs (keeps the render window open, like a canvas animation). */
  tick(): boolean {
    const noteArriving = this.noteGhost.tick();
    const turning = this.ghosts.tickTurn();
    const arriving = noteArriving || turning;
    const flagFading = this.flagged.tick();
    const fading = this.outline.tick() || arriving || flagFading;
    const pulsing = this.regions.stepRegionPulse() || fading;
    return this.flashes.tick() || pulsing;
  }

  showBuildableRegion(set: CellSet, guides?: RegionGuides): void { this.regions.showBuildableRegion(set, guides); }
  /** Re-bake the buildable drape over the terrain as it stands now; the scene calls this whenever cells change. */
  refreshBuildable(): void { this.regions.refreshBuildable(); }
  pulseBuildableRegion(durationMs: number, dip: number): void { this.regions.pulseBuildableRegion(durationMs, dip); }
  clearBuildableRegion(): void { this.regions.clearBuildableRegion(); }
  showCurveFootprint(set: CellSet): void { this.ghosts.showCurveFootprint(set); }
  clearCurveFootprint(): void { this.ghosts.clearCurveFootprint(); }
  showPath(set: CellSet): void { this.regions.showPath(set); }
  showFlaggedObjects(objects: readonly PlacedObject[] | null): void { this.flagged.show(objects); }
  showWorkZones(zones: readonly WorkZone[]): void { this.workZones.show(zones); }
  /** The terrain of `chunks` was remeshed; the scene calls this with the terrain flush, so what is
   *  draped over that ground follows it in the same frame. */
  groundMoved(chunks: readonly string[]): void { this.workZones.groundMoved(chunks); }
  /** Bakes the overlay's standing captions again, the app's fonts having landed. */
  rebakeNoteText(): void { this.workZones.rebakeText(); }
  clearPath(): void { this.regions.clearPath(); }

  dispose(): void {
    if (this.isMoving) this.moveObjects([]);
    this.isMoving = false;
    this.ghosts.dispose();
    this.clearGhost();
    this.flush();
    this.outline.dispose();
    this.clearSelection();
    this.clearHover();
    this.clearBand();
    this.clearBuildableRegion();
    this.regions.regionDimensions.dispose();
    this.noteGhost.dispose();
    this.workZones.dispose();
    this.flagged.dispose();
    this.clearPath();
    this.flashes.dispose();
    this.mats.dispose();
  }
}
