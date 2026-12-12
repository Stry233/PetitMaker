import { WorkZoneNotes } from '../../../shared/annotation/work-zone-notes';
import type { WorkZone } from '../../../../tools/pointer/runtime';
import { AnnotationLayer3D, noteInk3D } from '../annotation-layer';
import type { OverlayHost3D } from './host';

/**
 * The areas someone is at work on, draped as plan zones by a notes layer of its own: they stand
 * beside the map's notes and are held by no map, so nothing that reads the map's notes (a save, a
 * picture, the notes' own tools) meets them. Built in `flush()`, once per rendered frame, and
 * draped again there over ground that moved, as the map's notes are.
 */
export class OverlayWorkZones3D {
  readonly notes = new AnnotationLayer3D();
  private readonly zones = new WorkZoneNotes();
  /** An ask not yet drawn. */
  private pending = false;
  /** Whether zones stand in the layer. */
  private shown = false;
  /** The terrain chunks remeshed since the last flush ('all' for every one). */
  private moved: Set<string> | 'all' | null = null;

  constructor(private readonly host: OverlayHost3D) {}

  show(zones: readonly WorkZone[]): void {
    if (!this.shown && !this.zones.any && zones.length === 0) return;
    this.zones.ask(zones);
    this.pending = true;
    this.host.requestRender();
  }

  /** The ground of `chunks` was remeshed, so the zones over it are draped again with the next frame. */
  groundMoved(chunks: readonly string[]): void {
    if (!this.shown || this.moved === 'all') return;
    this.moved ??= new Set();
    for (const key of chunks) this.moved.add(key);
  }

  /** Drops the baked captions, which the next frame rasterises afresh: the app's fonts landed. */
  rebakeText(): void {
    this.notes.dropBakes();
    if (!this.shown) return;
    this.moved = 'all';
    this.host.requestRender();
  }

  flush(): void {
    const moved = this.moved;
    this.moved = null;
    const state = this.host.state();
    if (this.pending) {
      this.pending = false;
      this.shown = this.zones.any;
      const { notes, tagLabel } = this.zones.drawing(noteInk3D(state));
      this.notes.update(state, this.shown ? notes : null, { draft: null, selectionIds: [], tagLabel, zoneDimensions: false }, moved ?? undefined);
    } else if (moved) this.notes.refresh(state, moved === 'all' ? undefined : moved);
  }

  dispose(): void {
    this.zones.clear();
    this.pending = false;
    this.shown = false;
    this.moved = null;
    this.notes.dispose();
  }
}
