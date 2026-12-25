/**
 * The materials and label rasters of a 3D notes layer, cached by role for the layer's life: a note's
 * geometry is rebuilt as the ask or the ground changes, its materials and textures are not.
 *
 * Planning ink draws over the scene, whatever stands in front of it: no depth test, because that is
 * what the 2D layer is, a sheet above the map's objects. A depth test would hide a route behind
 * every tree it passes and break a zone's border against the houses in it.
 */
import * as THREE from 'three';
import { isAnnotationInk } from '../../../config/annotation-palette';
import { ANNOTATION_LINE, NOTE_LABEL, annotationLineColor } from '../../shared/annotation/annotation-line';
import { rasterNoteLabel, type LabelPainter } from '../draw/note-label-raster';
import { MAP_TEXT } from '../../../assets/brand-palette';

/** The 3D wash is a pastel plate rather than the 2D layer's thin tint: this view's ground is
 *  textured, side-lit, part-shadowed and changes colour per terrace, so a low-alpha tint takes a
 *  different apparent colour on every surface it crosses and the "one colour, one region" cue
 *  dies. Pulling the colour toward white and raising the alpha keeps the region one readable
 *  pastel wherever it runs, while the ground still shows through. */
const WASH = NOTE_LABEL.wash.lit;

export class NoteMaterials {
  private mats = new Map<string, THREE.Material>();
  private textures = new Map<string, THREE.CanvasTexture>();
  /** The share of each material's own opacity the layer draws at: 1 for the notes, less for a note
   *  ghost. Each material keeps its own opacity as `userData.opacity`. */
  private strength = 1;

  /** Draws every part at `strength` of its own opacity, the cached materials and any built later. */
  setStrength(strength: number): void {
    this.strength = strength;
    for (const mat of this.mats.values()) mat.opacity = (mat.userData.opacity as number) * strength;
  }

  /** Caches `mat` under `key`, at the layer's strength. */
  private keep(key: string, mat: THREE.Material): void {
    mat.userData.opacity = mat.opacity;
    mat.opacity *= this.strength;
    this.mats.set(key, mat);
  }

  /** A zone's wash in `color`. */
  wash(color: string): THREE.Material {
    const key = `wash:${color}`;
    let mat = this.mats.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(color).lerp(new THREE.Color('#FFFFFF'), WASH.whiten),
        transparent: true,
        opacity: isAnnotationInk(color) ? WASH.inkAlpha : WASH.alpha,
        side: THREE.DoubleSide,
        depthWrite: false,
        depthTest: false,
      });
      this.keep(key, mat);
    }
    return mat;
  }

  /** The selection's white, at the 2D mark's alpha. */
  select(): THREE.Material {
    let mat = this.mats.get('select');
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color('#FFFFFF'),
        transparent: true, opacity: ANNOTATION_LINE.selection.alpha, side: THREE.DoubleSide, depthWrite: false, depthTest: false,
      });
      this.keep('select', mat);
    }
    return mat;
  }

  /** The annotation line's own colour and alpha. */
  edge(color: string): THREE.Material {
    const shown = annotationLineColor(color);
    const key = `edge:${shown}`;
    let mat = this.mats.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(shown),
        transparent: true, opacity: ANNOTATION_LINE.alpha, side: THREE.DoubleSide, depthWrite: false, depthTest: false,
      });
      this.keep(key, mat);
    }
    return mat;
  }

  /** The cream of a ruler's beads, its badge's plate colour. */
  plate(): THREE.Material {
    let mat = this.mats.get('plate');
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(MAP_TEXT), transparent: true, side: THREE.DoubleSide, depthWrite: false, depthTest: false });
      this.keep('plate', mat);
    }
    return mat;
  }

  /** The annotation line's halo. */
  ink(): THREE.Material {
    const key = 'ink';
    let mat = this.mats.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(ANNOTATION_LINE.halo.color),
        transparent: true, opacity: ANNOTATION_LINE.halo.alpha, side: THREE.DoubleSide, depthWrite: false, depthTest: false,
      });
      this.keep(key, mat);
    }
    return mat;
  }

  /** The label raster under `key`, `worldH` world units tall, painted on first use; undefined when
   *  nothing rasterises. */
  raster(key: string, worldH: number, paint: LabelPainter): THREE.CanvasTexture | undefined {
    let tex = this.textures.get(key);
    if (!tex) {
      const canvas = rasterNoteLabel(worldH, paint);
      if (!canvas) return undefined;
      tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      this.textures.set(key, tex);
    }
    return tex;
  }

  /** The material that draws raster `key`: a plane's when `flat`, else a camera-facing sprite's. */
  label(key: string, tex: THREE.CanvasTexture, flat: boolean): THREE.Material {
    const matKey = `label:${key}`;
    let mat = this.mats.get(matKey);
    if (!mat) {
      mat = flat
        ? new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide })
        : new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
      this.keep(matKey, mat);
    }
    return mat;
  }

  /** Frees the label rasters, and their materials, whose key `used` does not hold. */
  releaseUnused(used: ReadonlySet<string>): void {
    for (const [key, tex] of this.textures) {
      if (used.has(key)) continue;
      this.textures.delete(key);
      tex.dispose();
      const mat = this.mats.get(`label:${key}`);
      if (mat) { this.mats.delete(`label:${key}`); mat.dispose(); }
    }
  }

  /** Forgets every label raster, so the next build rasterises afresh: a texture baked against a
   *  fallback face keeps its shapes forever. */
  dropRasters(): void {
    for (const [key, tex] of this.textures) {
      tex.dispose();
      const mat = this.mats.get(`label:${key}`);
      if (mat) { this.mats.delete(`label:${key}`); mat.dispose(); }
    }
    this.textures.clear();
  }

  dispose(): void {
    for (const [, mat] of this.mats) mat.dispose();
    this.mats.clear();
    for (const [, tex] of this.textures) tex.dispose();
    this.textures.clear();
  }
}
