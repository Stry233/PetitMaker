import * as PIXI from 'pixi.js-legacy';
import type { Corners, GridState, PlacedObject, ValidationError } from '../../../core/model/types';
import type { Rect } from '../../../core/grid/rect';
import type { MacroRect } from '../../interaction/marquee';
import type { GhostBlock, GhostCell, GhostPrior, GhostPaint, PlacementGhost, RegionGuides, WorkZone, TrimmedCell, FlipAxes } from '../../../tools/pointer/runtime';
import type { SelectionMark, SelectionMarks } from '../../../state/selection/selection-marks';
import type { CellSet, GridId, MixedCellSet } from '../../../core/grid/grids';
import type { RowSpan } from '../../../core/grid/cell-spans';
import type { PlanetFrame } from '../../../core/model/planet/planet';
import type { MapAnnotation } from '../../../core/model/annotation/annotations';
import { OverlayNoteGhost, type NoteGhostHost } from './overlay/note-ghost';
import { OverlayWorkZones } from './overlay/work-zones';
import { OverlayFlashes } from './overlay/flash';
import { OverlayGhosts } from './overlay/ghost';
import { ghostObject } from '../../shared/overlay/ghost-geometry';
import { OverlayMarks } from './overlay/marks';
import { OverlayRegions } from './overlay/region';
import { OverlayPlanetFrame } from './overlay/planet-frame';
import { OverlayBand } from './overlay/band';
import { settleAtOnce, type PlayBeat } from '../../shared/viewport/frame-loop';
import { OverlayFlagged } from './overlay/flagged';

/**
 * The 2D tool overlay: the view's `ToolOverlay`, drawn by its parts in `overlay/`. Paint order is
 * fixed at construction, whatever is shown first: the region marks lowest, then the planet frame,
 * the flagged objects, the flashes and ghosts, the hover box, the band and the selection marks, with the error flash
 * on top of everything. At click time the ghost covers exactly the violating cells, and a flash
 * underneath its fill, outline or sprite reads as no feedback at all. The hover box sits under the
 * selection marks so selecting visibly commits it into them; the band sits under them too, so
 * members already in the group stay legible while dragging over them. Every part reuses its
 * Graphics with clear(), so nothing is re-added above the parts stacked after it.
 */
export class OverlayLayer implements NoteGhostHost {
  public readonly container = new PIXI.Container();
  viewZoom = 1;
  /** The map's `annotationInkScale`, which the renderer hands over with every notes draw. */
  noteInkScale = 1;
  /** Set by `dispose`: the renderer destroys these Graphics with its app, and a tool or UI teardown
   *  may still call in afterwards. */
  disposed = false;

  private readonly flashes = new OverlayFlashes(this);
  private readonly ghosts: OverlayGhosts;
  private readonly noteGhost = new OverlayNoteGhost(this);
  private readonly workZones = new OverlayWorkZones(this);
  private readonly marks = new OverlayMarks(this);
  private readonly regions = new OverlayRegions(this);
  private readonly planet = new OverlayPlanetFrame(this);
  private readonly band = new OverlayBand(this);
  private readonly flagged = new OverlayFlagged(this);

  /** Opens the owning renderer's render window; `state` is the map it draws, which a road ghost lays
   *  its tiles over; `play` runs the parts' beats on the renderer's frame loop (without one they land
   *  on their end states at once). */
  constructor(
    readonly requestRender: () => void,
    state: () => GridState | null = () => null,
    readonly play: PlayBeat = settleAtOnce,
  ) {
    this.ghosts = new OverlayGhosts(this, state);
    this.planet.planetFrameFlash.alpha = 0;
    this.container.addChild(
      this.workZones.zoneSlot,
      this.regions.buildableGraphics,
      this.regions.routeGraphics,
      this.regions.reviewGraphics,
      this.planet.planetFrameGraphics,
      this.planet.planetFrameFlash,
      this.flagged.washGraphics,
      this.flagged.spriteSlot,
      this.flagged.edgeGraphics,
      this.flashes.commitGraphics,
      this.ghosts.curveGraphics,
      this.ghosts.laySlot,
      this.ghosts.ghostGraphics,
      this.ghosts.previewIcon,
      this.noteGhost.noteSlot,
      this.marks.hoverGraphics,
      this.band.bandGraphics,
      this.marks.selectionGraphics,
      this.marks.selectionFrame,
      this.regions.dimensionSlot,
      this.ghosts.placementSlot,
      this.ghosts.groupSlot,
      this.ghosts.turnSlot,
      this.marks.labelSlot,
      this.flashes.errorGraphics,
    );
  }

  /** Builds the ghosts asked for since the last frame; the renderer calls it in every frame it draws,
   *  before drawing, so a ghost lands in the frame that shows the pointer move asking for it. */
  flush(): void {
    this.ghosts.flush();
    this.noteGhost.flush();
  }

  /** Cancels every beat and frame the layer holds and turns later calls into no-ops. The renderer
   *  calls it before destroying its app, so no frame outlives the Graphics it draws into. */
  dispose(): void {
    this.disposed = true;
    this.flashes.dispose();
    this.ghosts.dispose();
    this.noteGhost.dispose();
    this.workZones.dispose();
    this.marks.dispose();
    this.regions.dispose();
    this.planet.endFrameFlash();
  }

  /** Point the flashes at the live grid. */
  setShapeSource(fn: (x: number, y: number) => { corners?: Corners; patchOnly?: boolean } | null): void {
    this.flashes.setShapeSource(fn);
  }

  /** The view's zoom (screen px per world px). Marks keep their screen size, so a real change redraws them. */
  setViewZoom(zoom: number): void {
    if (!(zoom > 0) || Math.abs(zoom - this.viewZoom) / this.viewZoom < 0.03) return;
    this.viewZoom = zoom;
    this.noteGhost.rezoom(zoom);
    this.workZones.rezoom(zoom);
    this.planet.rezoom();
    this.regions.rezoom(zoom);
    this.marks.rezoom();
    this.flagged.rezoom();
    this.band.rezoom();
  }

  flashErrors(errors: ValidationError[]): void { this.flashes.flashErrors(errors); }
  flashCommit(sets: readonly CellSet[], opts: { color?: number } = {}): void { this.flashes.flashCommit(sets, opts); }

  showGhost(set: MixedCellSet, paint: GhostPaint, trim?: readonly TrimmedCell[], losses?: readonly GhostCell[]): void {
    this.ghosts.showGhost(set, paint, trim, losses);
  }
  showGhostSpans(spans: RowSpan[], paint: GhostPaint, grid: GridId, trim?: readonly TrimmedCell[]): void {
    this.ghosts.showGhostSpans(spans, paint, grid, trim);
  }
  showPlacementGhost(ghost: PlacementGhost, valid: boolean): void { this.ghosts.showPlacementGhost(ghostObject(ghost), valid); }
  /** 2D draws a body the same wherever it stands, so `onBuilt` changes nothing here. */
  showGroupPlacementGhost(members: readonly PlacementGhost[], valid: boolean): void {
    this.ghosts.showGroupPlacementGhost(members.map((member) => ghostObject(member)), valid);
  }
  /** A drag's drop preview as placement ghosts: the lone sprite for one object, the group's pool
   *  for several, each the moved object itself at its destination. */
  showObjectMove(destinations: readonly PlacedObject[], valid: boolean): void {
    if (destinations.length === 1) this.ghosts.showPlacementGhost(destinations[0]!, valid);
    else this.ghosts.showGroupPlacementGhost(destinations, valid);
  }
  showNoteGhost(note: MapAnnotation, label: string): void { this.noteGhost.show(note, label); }
  clearGhost(): void { this.ghosts.clearGhost(); this.noteGhost.clear(); }
  showCurveFootprint(set: CellSet): void { this.ghosts.showCurveFootprint(set); }
  clearCurveFootprint(): void { this.ghosts.clearCurveFootprint(); }

  turnBlocks(blocks: readonly GhostBlock[], prior: readonly GhostPrior[], pivot: { x: number; y: number }, sweepDeg: number, flip?: FlipAxes): void {
    this.ghosts.turnBlocks(blocks, prior, pivot, sweepDeg, flip);
  }
  showHover(rect: Rect, grid: GridId): void { this.marks.showHover(rect, grid); }
  clearHover(): void { this.marks.clearHover(); }
  setSelectionMarks(marks: SelectionMarks): void { this.marks.setSelection(marks); }
  /** The marks the selection's drawing was last made from. */
  shownSelection(): readonly SelectionMark[] { return this.marks.shownSelection(); }

  showBuildableRegion(set: CellSet, guides?: RegionGuides): void { this.regions.showBuildableRegion(set, guides); }
  clearBuildableRegion(): void { this.regions.clearBuildableRegion(); }
  pulseBuildableRegion(durationMs: number, dip: number): void { this.regions.pulseBuildableRegion(durationMs, dip); }
  showCellMarks(cells: CellSet | null, outline: Rect | null): void { this.regions.showCellMarks(cells, outline); }
  showWorkZones(zones: readonly WorkZone[]): void { this.workZones.show(zones); }
  /** The map's `annotationInkScale`, which the work zones' captions follow as the notes' do. */
  setNoteInkScale(scale: number): void {
    if (scale === this.noteInkScale) return;
    this.noteInkScale = scale;
    this.workZones.redraw();
  }
  showFlaggedObjects(objects: readonly PlacedObject[] | null): void { this.flagged.show(objects); }
  showPath(set: CellSet): void { this.regions.showPath(set); }
  clearPath(): void { this.regions.clearPath(); }

  showFrame(frame: PlanetFrame | null): void { this.planet.showFrame(frame); }
  flashFrame(durationMs: number): void { this.planet.flashFrame(durationMs); }
  /** Ends a running frame flash. */
  endFrameFlash(): void { this.planet.endFrameFlash(); }

  showBand(rect: MacroRect): void { this.band.showBand(rect); }
  clearBand(): void { this.band.clearBand(); }
}
