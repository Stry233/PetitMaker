/**
 * The plan notes over the scene: the latest ask, held until the next frame draws it, and the
 * remeshed ground the standing notes have still to re-drape over. A note's heights are baked into
 * its vertices, so the notes follow the terrain flush.
 */
import type * as THREE from 'three';
import type { GridState } from '../../../core/model/types';
import type { AnnotationsState } from '../../../core/model/annotation/annotations';
import { AnnotationLayer3D, type AnnotationLayer3DOpts } from '../layers/annotation-layer';

/** What the notes read from the scene that holds them. */
interface SceneNotesHost {
  /** The map as the terrain is meshed: the notes drape over what is drawn. */
  state(): GridState;
  requestRender(): void;
}

type ViewRect = { left: number; top: number; width: number; height: number };

export class SceneNotes {
  private readonly layer = new AnnotationLayer3D();
  private pending: { data: AnnotationsState | null; opts: AnnotationLayer3DOpts } | null = null;
  /** The remeshed chunks the notes have not re-draped over yet, or 'all' for a whole rebuild. */
  private moved: Set<string> | 'all' | null = null;

  constructor(private readonly host: SceneNotesHost) {}

  /** The layer's own group, which the scene adds. */
  get group(): THREE.Group {
    return this.layer.group;
  }

  /** The notes as the store holds them, drawn by the next frame. */
  ask(data: AnnotationsState | null, opts: AnnotationLayer3DOpts): void {
    this.pending = { data, opts };
    this.host.requestRender();
  }

  /** Draws the latest ask, or re-drapes the standing notes over the ground that moved. */
  flush(): void {
    const pending = this.pending;
    this.pending = null;
    const moved = this.moved;
    if (pending) this.layer.update(this.host.state(), pending.data, pending.opts, moved ?? undefined);
    else if (moved) this.layer.refresh(this.host.state(), moved === 'all' ? undefined : moved);
    this.moved = null;
  }

  /** Terrain chunks were remeshed: the notes over them re-drape at the next flush. */
  groundMoved(chunks: Iterable<string>): void {
    if (this.moved === 'all') return;
    this.moved ??= new Set();
    for (const key of chunks) this.moved.add(key);
  }

  /** Forgets every label raster, so the next flush rasterises them afresh and rebuilds every note. */
  rebake(): void {
    this.layer.dropBakes();
    this.moved = 'all';
  }

  /** The note whose label stands under a screen point, with the latest ask drawn first. */
  pickLabel(sx: number, sy: number, camera: THREE.PerspectiveCamera, rect: ViewRect): string | null {
    this.flush();
    return this.layer.pickLabel(sx, sy, camera, rect);
  }

  /** Fits the rulers' counts to the camera of the frame about to draw (`AnnotationLayer3D.fitLabels`). */
  fitLabels(camera: THREE.PerspectiveCamera, viewHeightPx: number): void {
    this.layer.fitLabels(camera, viewHeightPx);
  }

  /** The cell size the notes' rulers are drawn for, with the latest ask drawn first. */
  rulerCellPixels(): number {
    this.flush();
    return this.layer.rulerCellPixels();
  }

  /** A note label's box on screen, with the latest ask drawn first. */
  labelBox(id: string, camera: THREE.PerspectiveCamera, rect: ViewRect): { x: number; y: number; w: number; h: number } | null {
    this.flush();
    return this.layer.labelBox(id, camera, rect);
  }

  dispose(): void {
    this.layer.dispose();
  }
}
