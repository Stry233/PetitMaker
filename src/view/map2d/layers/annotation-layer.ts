/*
 * The plan-notes layer of the 2D map: zone washes with rounded outlines and their number + tag
 * captions, tag chips, route arrows and measurements, drawn between the objects and the tool
 * overlay. Each note's drawing is `note-drawings.ts`'s, every length readout one ruler there
 * (`rulerBody`). Every line wears `view/shared/annotation/annotation-line.ts:ANNOTATION_LINE`.
 *
 * It draws from the store's annotation data rather than the EventBus — annotations are not grid
 * state, and their epoch is bumped by every slice verb. Every note is its own node, reconciled by
 * the note's identity: an unchanged note keeps the node (and the PIXI.Text raster) it already has,
 * an edited one rebuilds only itself, and an arriving or leaving one fades (`animConfig.noteFade`) instead
 * of popping — planning ink appears on a map someone is looking at, and a mark from nowhere reads
 * as a glitch. Under reduced motion the fade is skipped to the end state.
 *
 * Sizes come from `core/model/annotation/text-metrics.ts:INK_CELLS` × the map's own `annotationInkScale`, so
 * a note holds the same share of the whole-map picture on every template — the layer's home
 * framing is the shared image, not the close-up. Line widths follow the view's cell size
 * (`setCellPixels`), and only the line graphics are stroked again; a measurement's ruler is drawn in
 * css px whatever the zoom, and drawn again at every change of cell size. A picture has no zoom, so
 * a layer drawn for one (`setPictureCellPixels`) sizes a ruler by the ink scale as well
 * (`annotation-line.ts:rulerCellPixels`).
 */
import * as PIXI from 'pixi.js-legacy';
import { TILE_SIZE } from '../geometry/world';
import { zoneGrid, type AnnotationsState, type MapAnnotation } from '../../../core/model/annotation/annotations';
import type { AnnotationDrawBase } from '../../shared/annotation/draw-options';
import { cellEdges, edgeRulers, rulerSpan, type CellEdges } from '../../../core/model/annotation/dimensions';
import { isMotionReduced } from '../../../platform/channels/motion-state';
import { animConfig, easeOutQuad } from '../../shared/motion/anim-config';
import { settleAtOnce, type Beat, type PlayBeat } from '../../shared/viewport/frame-loop';
import { ANNOTATION_LINE, annotationLineCells, rulerCellPixels } from '../../shared/annotation/annotation-line';
import {
  cellBox, chipBody, routeBody, rulerBody, zoneLabel, zoneOutline, zoneWash, type LabelInk, type Rescale, type Restroke, type RulerScale,
} from './note-drawings';

interface AnnotationDrawOpts extends AnnotationDrawBase {
  selectionIds: readonly string[];
  /** `annotationInkScale(template)`, handed in because the layer draws data, not a grid. */
  inkScale: number;
}

/** One note's screen presence: what it was built from (staleness by identity — the slice replaces
 *  an edited note's object), and the display parts standing in the passes. */
interface NoteNode {
  ref: MapAnnotation;
  selected: boolean;
  draft: boolean;
  label: string;
  inkScale: number;
  dimensions: boolean;
  parts: PIXI.Container[];
  /** Its line graphics, stroked again when the view's cell size moves the line width too far. */
  restroke: Restroke[];
  /** Its parts drawn in screen px, drawn again at every change of the cell size they are drawn for. */
  rescale: Rescale[];
  /** A fade in flight: negative-going means the note is leaving and the parts go at 0. `start` is
   *  the loop time of its first frame. */
  fade?: { from: number; to: number; start: number | null };
}

export class AnnotationLayer {
  public readonly container = new PIXI.Container();
  private readonly washPass = new PIXI.Container();
  private readonly routePass = new PIXI.Container();
  private readonly labelPass = new PIXI.Container();
  private readonly nodes = new Map<string, NoteNode>();
  /** The beat stepping every fade, while one runs, and its cancel. */
  private fading: Beat | null = null;
  private stopFading: () => void = () => {};
  /** The line width in cells the standing lines were stroked at. */
  private lineCells = annotationLineCells(TILE_SIZE);
  /** The view's cell size in css px, or a picture's in its own px. */
  private cellPixels = TILE_SIZE;
  /** Whether the layer is drawn for a picture, which sizes a ruler by the map and not by a zoom. */
  private picture = false;
  /** The cells the picture being drawn covers, which no badge stands past; null on screen. */
  private pictureFrame: CellEdges | null = null;

  /** `requestRender` opens the owning renderer's render window and `play` runs the fades on its frame
   *  loop (without one a note arrives and leaves at once); `fadeMs` is how long a note takes to arrive
   *  or leave, 0 for a layer whose owner fades it whole (the note ghost). */
  constructor(
    readonly requestRender: () => void,
    private readonly play: PlayBeat = settleAtOnce,
    private readonly fadeMs: number = animConfig.noteFade.durationMs,
  ) {
    this.container.addChild(this.washPass);
    this.container.addChild(this.routePass);
    this.container.addChild(this.labelPass);
  }

  draw(data: AnnotationsState | null, opts: AnnotationDrawOpts): void {
    this.requestRender();
    this.container.visible = data?.visible !== false;
    const items: MapAnnotation[] = [...(data?.items ?? [])];
    if (opts.draft) items.push(opts.draft);
    const present = new Set(items.map((n) => n.id));

    for (const [id, node] of this.nodes) {
      if (present.has(id)) continue;
      if (node.fade?.to === 0) continue;
      this.beginFade(id, node, 0);
    }
    for (const note of items) {
      const node = this.nodes.get(note.id);
      const label = (note.kind === 'zone' || note.kind === 'chip') && note.tag ? opts.tagLabel(note.tag) : '';
      const fresh = node === undefined || node.fade?.to === 0
        ? this.rebuild(note, label, opts, node)
        : node.ref !== note || node.selected !== (opts.selectionIds.includes(note.id))
          || node.draft !== (note === opts.draft)
          || node.inkScale !== opts.inkScale || node.label !== label || node.dimensions !== (opts.zoneDimensions !== false)
          ? this.rebuild(note, label, opts, node)
          : node;
      // Later notes paint over earlier within each pass, the same order the hit test reads back.
      for (const part of fresh.parts) part.parent?.addChild(part);
    }
  }

  /** Follow the view's cell size in css px (the live zoom times `TILE_SIZE`). Live zooms restroke
   *  only past `restrokeStep` of drift; `exact` always restrokes, which puts the view's lines back
   *  after a picture. */
  setCellPixels(cellPixels: number, exact = false): void {
    this.follow(cellPixels, exact, null);
  }

  /** Draw for a picture of `cellPixels` px a cell (a capture's resolution times `TILE_SIZE`) that
   *  covers `frame`: its lines are the width that resolution asks for, its rulers take the notes'
   *  share of the map, and no badge stands past the frame. */
  setPictureCellPixels(cellPixels: number, frame: CellEdges): void {
    this.follow(cellPixels, true, frame);
  }

  /** `frame` is the picture's, null for the screen. A part drawn in screen px is drawn once however
   *  much of what it follows moved: its line width is set first and its scale draws it. */
  private follow(cellPixels: number, exact: boolean, frame: CellEdges | null): void {
    if (!(cellPixels > 0)) return;
    const picture = frame !== null;
    const rescaled = cellPixels !== this.cellPixels || picture !== this.picture || frame !== this.pictureFrame;
    const next = annotationLineCells(cellPixels);
    if (next !== this.lineCells && (exact || Math.abs(next / this.lineCells - 1) >= ANNOTATION_LINE.restrokeStep)) {
      this.lineCells = next;
      for (const node of this.nodes.values()) for (const restroke of node.restroke) restroke(next, !rescaled);
      this.requestRender();
    }
    if (!rescaled) return;
    this.cellPixels = cellPixels;
    this.picture = picture;
    this.pictureFrame = frame;
    for (const node of this.nodes.values()) {
      const scale = this.rulerScale(node.inkScale);
      for (const rescale of node.rescale) rescale(scale);
    }
    this.requestRender();
  }

  /** The cell size a ruler on a map of `inkScale` is drawn for now, and how many of the layer's own
   *  px one of its css px takes (1 on screen). */
  private rulerScale(inkScale: number): RulerScale {
    const cellPixels = rulerCellPixels(this.cellPixels, this.picture ? { inkScale } : null);
    const sized = this.picture ? { lineCells: annotationLineCells(cellPixels), within: this.pictureFrame } : {};
    return { cellPixels, magnify: this.cellPixels / cellPixels, ...sized };
  }

  /** Every fade ends where it is heading now: arriving notes stand whole, leaving ones are gone. */
  settleFades(): void {
    this.stopFading();
    this.fading = null;
    this.settleAll();
    this.requestRender();
  }

  /** The box the drawn notes cover, labels and chips included, in 2D world px; null with none. */
  inkExtent(): { x: number; y: number; width: number; height: number } | null {
    if (this.nodes.size === 0) return null;
    const b = this.container.getLocalBounds();
    return b.width > 0 && b.height > 0 ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
  }

  destroy(): void {
    this.stopFading();
    this.fading = null;
    for (const [, node] of this.nodes) this.drop(node);
    this.nodes.clear();
  }

  private rebuild(note: MapAnnotation, label: string, opts: AnnotationDrawOpts, old: NoteNode | undefined): NoteNode {
    // A note re-arriving mid-leave keeps its alpha, so an undo right after a delete fades back
    // from wherever the leave had got to; a brand-new note arrives from 0.
    const arriveFrom = old ? this.alphaOf(old) : 0;
    const wasHere = old !== undefined && old.fade?.to !== 0;
    if (old) this.drop(old);
    const selected = opts.selectionIds.includes(note.id);
    const restroke: Restroke[] = [];
    const rescale: Rescale[] = [];
    const node: NoteNode = {
      ref: note, selected, draft: note === opts.draft, label, inkScale: opts.inkScale, dimensions: opts.zoneDimensions !== false,
      parts: this.build(note, selected, label, opts, { restroke, rescale }), restroke, rescale,
    };
    this.nodes.set(note.id, node);
    if (!wasHere) this.beginFade(note.id, node, 1, arriveFrom);
    return node;
  }

  private build(
    note: MapAnnotation, selected: boolean, label: string, opts: AnnotationDrawOpts, { restroke, rescale }: { restroke: Restroke[]; rescale: Rescale[] },
  ): PIXI.Container[] {
    const w = this.lineCells;
    const ink: LabelInk = { inkScale: opts.inkScale, lineCells: w, restroke };
    if (note.kind === 'zone') {
      const parts: PIXI.Container[] = [
        this.washPass.addChild(zoneWash(note)),
        this.washPass.addChild(zoneOutline(note, selected, w, restroke)),
      ];
      const caption = zoneLabel(note, label, opts.inkScale);
      const bounds = cellEdges(note.cells, zoneGrid(note));
      if (bounds && opts.zoneDimensions !== false && (selected || note === opts.draft)) {
        const scale = this.rulerScale(opts.inkScale);
        // A caption larger than its zone reaches to where a readout's badge stands, which then stands
        // past it; the caption draws over the rulers' lines, which run under it there.
        const avoid = caption ? cellBox(caption.getLocalBounds()) : null;
        for (const span of edgeRulers(bounds)) {
          parts.push(this.labelPass.addChild(rulerBody(span, note.color, ink, { selected: false, scale, rescale, avoid })));
        }
      }
      if (caption) parts.push(this.labelPass.addChild(caption));
      return parts;
    }
    if (note.kind === 'measure') {
      const scale = this.rulerScale(opts.inkScale);
      return [this.labelPass.addChild(rulerBody(rulerSpan(note.points, note.flipped), note.color, ink, { selected, scale, rescale }))];
    }
    if (note.kind === 'route') return [this.routePass.addChild(routeBody(note, selected, w, restroke))];
    return [this.labelPass.addChild(chipBody(note, label, selected, ink))];
  }

  private drop(node: NoteNode): void {
    for (const part of node.parts) part.destroy({ children: true });
    node.parts = [];
    node.restroke = [];
    node.rescale = [];
  }

  private alphaOf(node: NoteNode): number {
    return node.parts[0]?.alpha ?? 1;
  }

  private beginFade(id: string, node: NoteNode, to: number, fromOverride?: number): void {
    const from = fromOverride ?? this.alphaOf(node);
    if (isMotionReduced() || this.fadeMs <= 0) {
      this.settleFade(id, node, to);
      return;
    }
    node.fade = { from, to, start: null };
    for (const part of node.parts) part.alpha = from;
    this.tickFades();
  }

  private settleFade(id: string, node: NoteNode, to: number): void {
    node.fade = undefined;
    if (to === 0) {
      this.drop(node);
      this.nodes.delete(id);
    } else {
      for (const part of node.parts) part.alpha = 1;
    }
  }

  private settleAll(): void {
    for (const [id, node] of [...this.nodes]) if (node.fade) this.settleFade(id, node, node.fade.to);
  }

  /** One open-ended beat steps every fade in flight; each starts on its own first frame. */
  private tickFades(): void {
    if (this.fading) return;
    const beat: Beat = {
      step: (now) => {
        let live = false;
        for (const [id, node] of [...this.nodes]) {
          const f = node.fade;
          if (!f) continue;
          f.start ??= now;
          const t = Math.min(1, (now - f.start) / this.fadeMs);
          const alpha = f.from + (f.to - f.from) * easeOutQuad(t);
          for (const part of node.parts) part.alpha = alpha;
          if (t >= 1) this.settleFade(id, node, f.to);
          else live = true;
        }
        if (!live && this.fading === beat) this.fading = null;
        return live;
      },
      settle: () => {
        if (this.fading === beat) this.fading = null;
        this.settleAll();
      },
    };
    this.fading = beat;
    this.stopFading = this.play(beat);
  }
}
