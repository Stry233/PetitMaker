/**
 * The elevation labels of the 2D object layer. An object's label geometry is recorded when it is
 * drawn; its Text is built only while the labels show and only for a wrapper on screen, since a
 * Text per object is a rasterised texture each: texture memory and node count on a full map, and a
 * toggle hitch of thousands of small canvases if built at once.
 */
import type * as PIXI from 'pixi.js-legacy';
import { TILE_SIZE } from '../geometry/world';
import { layerNumeral } from '../../../i18n/terms/layer-name';
import { numeralText } from '../draw/numeral-text';
import { OBJECT_CHILD } from '../draw/object-children';
import { MIN_NUMBER_ZOOM } from './number-overlay';

/** What the labels read from the layer that holds them. */
interface ObjectLabelsHost {
  /** Every drawn object's wrapper. */
  wrappers(): Iterable<PIXI.Container>;
  /** The wrappers a label may be built for now: those in a chunk on screen and the unculled ones. */
  onScreen(): Iterable<PIXI.DisplayObject>;
  requestRender(): void;
}

export class ObjectLabels {
  private shown = false;
  /** The labels also honour the number overlay's zoom gate: below `MIN_NUMBER_ZOOM` they would be
   *  an illegible blur, so they hide with the terrain's number raster. */
  private zoomOk = true;
  /** Each object's label as recorded, by id, until its Text is built. */
  private meta = new Map<string, { text: string; bottom: number }>();
  /** Ids whose wrapper already carries its label. */
  private built = new Set<string>();

  constructor(private readonly host: ObjectLabelsHost) {}

  /** Whether the labels show: the toggle is on and the zoom is close enough to read them. */
  visible(): boolean {
    return this.shown && this.zoomOk;
  }

  setShown(show: boolean): void {
    if (show === this.shown) return;
    this.shown = show;
    this.changed();
  }

  /** Gates the labels by zoom as the terrain's number raster is gated. */
  setZoom(zoom: number): void {
    const ok = zoom >= MIN_NUMBER_ZOOM;
    if (ok === this.zoomOk) return;
    this.zoomOk = ok;
    this.changed();
  }

  /** Records the label of object `id`, drawn in `wrapper` on layer `elev` over a footprint
   *  `heightCells` tall, and builds it at once while the labels show. */
  record(wrapper: PIXI.Container, id: string, elev: number, heightCells: number): void {
    const text = layerNumeral(elev);
    const bottom = heightCells * TILE_SIZE;
    this.meta.set(id, { text, bottom });
    if (!this.visible()) return;
    wrapper.addChild(this.make(text, bottom));
    this.built.add(id);
  }

  forget(id: string): void {
    this.meta.delete(id);
    this.built.delete(id);
  }

  /** Chunks came on screen: their objects' labels, deferred until now, are built while the labels show. */
  cullChanged(): void {
    if (this.visible()) this.build();
  }

  private changed(): void {
    this.host.requestRender();
    // Every built label: a ramp carries two (its high and low numbers).
    const vis = this.visible();
    for (const wrapper of this.host.wrappers()) {
      for (const child of wrapper.children) if (child.name === OBJECT_CHILD.elevation) child.visible = vis;
    }
    if (vis) this.build();
  }

  private build(): void {
    for (const child of this.host.onScreen()) {
      const id = child.name;
      if (!id || this.built.has(id)) continue;
      const meta = this.meta.get(id);
      if (!meta) continue;
      (child as PIXI.Container).addChild(this.make(meta.text, meta.bottom));
      this.built.add(id);
      this.host.requestRender();
    }
  }

  /** The label in the bottom-left cell of a footprint whose bottom edge is at `bottom` px. */
  private make(text: string, bottom: number): PIXI.Text {
    const label = numeralText(text, 0, bottom);
    label.visible = this.visible();
    return label;
  }
}
