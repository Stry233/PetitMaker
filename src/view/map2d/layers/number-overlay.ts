import * as PIXI from 'pixi.js-legacy';
import { onFontsSettled } from '../../../assets/fonts/settled';
import type { GridState } from '../../../core/model/types';
import { isWaterSurface, limitSides, planNumbers, surfaceAt, surfaceLayer, type NumbersPlan } from '../../shared/terrain/number-cells';
import { LAYER_TINTS, TINT_ALPHA } from '../../shared/terrain/number-look';
import { paintNumberAtlas } from '../../shared/terrain/number-atlas';
import { numberMarks, quadIndices, type NumberMarks } from '../../shared/terrain/number-marks';
import { TERRAIN_GRID_OFFSET_PX, TILE_SIZE } from '../geometry/world';

/** Below this zoom the edge lengths hide and the limit's dashes are one line. */
const MIN_EDGE_ZOOM = 0.28;

/** Quads in one mesh, whose corners a 16-bit index still reaches: WebGL1 need not have a wider one. */
const MESH_QUADS = 0x10000 / 4;

const RGB = LAYER_TINTS.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]);

/** What the numbers are drawn with once they were first shown: the tints, one pixel a cell, and the marks over them. */
interface Shown {
  tints: HTMLCanvasElement;
  tintSprite: PIXI.Sprite;
  atlas: PIXI.Texture;
  /** The digits' steps in the face `atlas` holds. */
  advance: readonly number[];
  marks: PIXI.Mesh<PIXI.MeshMaterial>[] | null;
  stopFonts: () => void;
}

/**
 * The layer numbers over the 2D terrain: a picture of the tints with one pixel for each cell, and every
 * mark of the map as a mesh or a few over the shared number atlas. Both are small enough to be made whole again
 * after an edit, in the frame that draws it. The owning TerrainLayer delegates to this and exposes
 * {@link container}.
 */
export class NumberOverlay {
  public readonly container = new PIXI.Container();

  private numbersVisible = false;
  private shown: Shown | null = null;
  /** What the map's numbers are, and the hidden layers they leave out. */
  private plan: { numbers: NumbersPlan; limits: ReturnType<typeof limitSides>; hidden: string } | null = null;
  private far = false;

  /** @param requestRender opens the owning renderer's render window. */
  constructor(private readonly requestRender: () => void) {
    this.container.position.set(TERRAIN_GRID_OFFSET_PX.x, TERRAIN_GRID_OFFSET_PX.y);
    this.container.scale.set(TILE_SIZE);
    this.container.visible = false;
  }

  setShowNumbers(show: boolean): void {
    this.numbersVisible = this.container.visible = show;
  }

  isShowingNumbers(): boolean {
    return this.numbersVisible;
  }

  /** Crossing `MIN_EDGE_ZOOM` lays the marks anew; the plan stands. */
  setNumberZoom(zoom: number): void {
    const far = zoom < MIN_EDGE_ZOOM;
    if (far === this.far) return;
    this.far = far;
    this.dropMarks();
  }

  markNumbersDirty(): void {
    this.plan = null;
  }

  /** Brings the drawing up to the map, where anything changed since it was made. */
  drawNumbers(state: GridState, hiddenLayers: ReadonlySet<number>): void {
    if (!this.numbersVisible) return;
    // A capture shows every layer for its own picture and hides them again.
    const hidden = [...hiddenLayers].join();
    if (this.plan?.hidden !== hidden) this.plan = null;
    if (this.plan && this.shown?.marks) return;
    const shown = this.shown ??= this.build();
    if (!this.plan) {
      this.plan = { numbers: planNumbers(state, hiddenLayers), limits: limitSides(state), hidden };
      this.paintTints(shown, this.plan.numbers);
      this.dropMarks();
    }
    const marks = numberMarks(this.plan.numbers, this.plan.limits, shown, this.far);
    shown.marks = [];
    for (let from = 0; from < marks.count; from += MESH_QUADS) shown.marks.push(this.mesh(marks, from, shown.atlas));
  }

  /** The quads of `marks` from `from` on, as many as one mesh takes. */
  private mesh({ corners, uvs, count }: NumberMarks, from: number, atlas: PIXI.Texture): PIXI.Mesh<PIXI.MeshMaterial> {
    const to = Math.min(count, from + MESH_QUADS);
    const buffers = [corners.subarray(8 * from, 8 * to), uvs.subarray(8 * from, 8 * to), quadIndices(to - from)];
    return this.container.addChild(new PIXI.Mesh(new PIXI.MeshGeometry(...(buffers as unknown as PIXI.IArrayBuffer[])), new PIXI.MeshMaterial(atlas)));
  }

  private build(): Shown {
    const { canvas, advance } = paintNumberAtlas();
    const atlas = PIXI.Texture.from(canvas, { mipmap: PIXI.MIPMAP_MODES.ON });
    const tints = document.createElement('canvas');
    const tintSprite = new PIXI.Sprite(PIXI.Texture.from(tints, { scaleMode: PIXI.SCALE_MODES.NEAREST, mipmap: PIXI.MIPMAP_MODES.OFF }));
    tintSprite.alpha = TINT_ALPHA;
    this.container.addChild(tintSprite);
    // The digits are painted in the face the browser has at that moment.
    const stopFonts = onFontsSettled(() => {
      if (!this.shown) return;
      const repainted = paintNumberAtlas();
      canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
      canvas.getContext('2d')?.drawImage(repainted.canvas, 0, 0);
      atlas.baseTexture.update();
      this.shown.advance = repainted.advance;
      this.dropMarks();
      this.requestRender();
    });
    return { tints, tintSprite, atlas, advance, marks: null, stopFonts };
  }

  /** One pixel for each cell of raised land in its layer's colour; water keeps its own. */
  private paintTints({ tints, tintSprite }: Shown, { field }: NumbersPlan): void {
    const { width, height } = field;
    if (tints.width !== width || tints.height !== height) {
      tints.width = width;
      tints.height = height;
      tintSprite.texture.baseTexture.setRealSize(width, height);
    }
    const ctx = tints.getContext('2d');
    if (!ctx) return;
    const image = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const surface = surfaceAt(field, x, y), layer = surfaceLayer(surface);
      if (layer < 1 || isWaterSurface(surface)) continue;
      image.data.set(RGB[Math.min(layer, RGB.length) - 1]!, 4 * (y * width + x));
      image.data[4 * (y * width + x) + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    tintSprite.texture.baseTexture.update();
  }

  private dropMarks(): void {
    if (!this.shown?.marks) return;
    for (const mesh of this.shown.marks) {
      mesh.geometry.dispose();
      mesh.destroy();
    }
    this.shown.marks = null;
  }

  /** Gives everything back; the next frame that shows the numbers makes it again. */
  dispose(): void {
    this.plan = null;
    if (!this.shown) return;
    this.dropMarks();
    this.shown.stopFonts();
    this.shown.tintSprite.destroy({ texture: true, baseTexture: true });
    this.shown.atlas.destroy(true);
    this.shown = null;
  }
}
