import * as PIXI from 'pixi.js-legacy';
import { WorkZoneNotes } from '../../../shared/annotation/work-zone-notes';
import type { WorkZone } from '../../../../tools/pointer/runtime';
import { TILE_SIZE } from '../../geometry/world';
import { AnnotationLayer } from '../annotation-layer';
import type { NoteGhostHost } from './note-ghost';

/**
 * The areas someone is at work on, drawn as plan zones by a notes layer of its own: they stand
 * beside the map's notes and are held by no map, so nothing that reads the map's notes (a save, a
 * picture, the notes' own tools) meets them. A zone arrives and leaves on the notes' fade.
 */
export class OverlayWorkZones {
  readonly zoneSlot = new PIXI.Container();
  private readonly notes: AnnotationLayer;
  private readonly zones = new WorkZoneNotes();

  constructor(private readonly host: NoteGhostHost) {
    this.notes = new AnnotationLayer(() => host.requestRender(), host.play);
    this.zoneSlot.addChild(this.notes.container);
  }

  show(zones: readonly WorkZone[]): void {
    if (this.host.disposed) return;
    this.zones.ask(zones);
    this.draw();
  }

  /** The map's ink scale changed, so the captions are set again at it. */
  redraw(): void {
    if (this.zones.any) this.draw();
  }

  /** Follows the view's zoom, so a zone's line is the width a note's is. */
  rezoom(zoom: number): void {
    this.notes.setCellPixels(zoom * TILE_SIZE);
  }

  dispose(): void {
    this.zones.clear();
    this.notes.destroy();
  }

  private draw(): void {
    const { notes, tagLabel } = this.zones.drawing(this.host.noteInkScale);
    this.notes.draw(notes, { draft: null, selectionIds: [], tagLabel, inkScale: this.host.noteInkScale, zoneDimensions: false });
  }
}
