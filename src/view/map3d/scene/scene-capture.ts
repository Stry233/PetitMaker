/**
 * The pictures taken of the scene's own frame: the framing on screen, its crop to an aspect, the
 * frame from another camera angle and the part of a view another surface shows.
 */
import type { CameraAngle, SeenView } from '../../../state/display/view-camera';

/** What the captures read from the scene that holds them. */
interface SceneCaptureHost {
  readonly canvas: HTMLCanvasElement;
  /** Lands what is still arriving and draws one frame in this task. The drawing buffer is not
   *  preserved across frames, so the canvas reads back only in the task that drew it. */
  drawNow(): void;
  readonly camera: {
    applyCameraAngle(angle: CameraAngle): void;
    /** Poses the camera on the part of a view `seen` holds; returns the way back. */
    showSeen(seen: SeenView): () => void;
  };
}

export class SceneCapture {
  constructor(private readonly host: SceneCaptureHost) {}

  /** The current framing as a PNG data URL. */
  image(): string {
    this.host.drawNow();
    return this.host.canvas.toDataURL('image/png');
  }

  /** The current framing cropped to the largest centred rect of `aspect` (width over height) the
   *  canvas holds. The export draws each shot at this aspect with the same camera and vertical
   *  field of view, so that still is exactly this crop. */
  framed(aspect: number): string {
    this.host.drawNow();
    const src = this.host.canvas;
    const sw = src.width, sh = src.height;
    let cw = sw, ch = sh;
    if (sw / sh > aspect) cw = Math.max(1, Math.round(sh * aspect)); // wider than aspect: crop width
    else ch = Math.max(1, Math.round(sw / aspect));                  // taller: crop height
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    c.getContext('2d')!.drawImage(src, Math.round((sw - cw) / 2), Math.round((sh - ch) / 2), cw, ch, 0, 0, cw, ch);
    return c.toDataURL('image/png');
  }

  /** Poses the camera at `angle` and captures it: the export's several stills from one scene. */
  fromAngle(angle: CameraAngle): string {
    this.host.camera.applyCameraAngle(angle);
    return this.image();
  }

  /** Exactly the part of a view `seen` holds, from this scene of the same map; the camera is put back. */
  seen(seen: SeenView): string {
    const undo = this.host.camera.showSeen(seen);
    try { return this.image(); } finally { undo(); }
  }
}
