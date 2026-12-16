import * as THREE from 'three';
import type { MacroCoord } from '../../../../core/model/types';
import type { GhostCell, PreviewCell, PreviewIcon } from '../../../../tools/pointer/runtime';
import { DECAL_LIFT, type DecalMesh } from '../../geometry/overlay/overlay-decals';
import { surfaceHeightAt } from '../../geometry/terrain/pick';
import { cellCornerWorld } from '../../geometry/coords';
import type { GridId } from '../../../../core/grid/grids';
import { previewDots, previewIconRect, previewPalette, type PreviewPalette } from '../../../shared/overlay/preview-cell';
import { HATCH_CELLS, previewHatchCanvas, previewIconCanvas } from '../../../shared/overlay/preview-cell-raster';
import { cellsBounds, cellKey } from '../../../../core/grid/rect';
import { cellCentre, gridSize } from '../../../../core/grid/grid-convert';
import type { OverlayHost3D } from './host';
import { makeMat, type BoxMaterials } from './paint';
import { toPlainGeometry } from '../../draw/mesh-upload';

/** Textures are cached for the page's life, shared by every overlay: a ghost rebuilds on every pointer move, and a
 *  re-uploaded canvas per move is a texture upload per move. Materials are the overlay's (`BoxMaterials`). */
const cardTextures = new Map<string, THREE.CanvasTexture | null>();

function cardTexture(key: string, make: () => HTMLCanvasElement | null): THREE.CanvasTexture | null {
  const hit = cardTextures.get(key);
  if (hit !== undefined) return hit;
  const canvas = make();
  const tex = canvas ? new THREE.CanvasTexture(canvas) : null;
  if (tex) tex.colorSpace = THREE.SRGBColorSpace;
  cardTextures.set(key, tex);
  return tex;
}

function iconTexture(icon: PreviewIcon): THREE.CanvasTexture | null {
  return cardTexture(`icon:${icon}`, () => previewIconCanvas(icon));
}

/** The refused state's stripe tile, mapped in world units (see `cardBackground`). */
function hatchTexture(palette: PreviewPalette): THREE.CanvasTexture | null {
  const tex = cardTexture(`hatch:${palette.bg}:${palette.hatch}`, () => previewHatchCanvas(palette));
  if (tex) { tex.wrapS = THREE.RepeatWrapping; tex.wrapT = THREE.RepeatWrapping; }
  return tex;
}

/**
 * The card background's material, plus the world-space UVs its stripes need on this flush's `geo`.
 *
 * The drape is one polygon soup at many heights, so the stripes cannot ride a per-cell quad's own
 * UVs: each vertex takes its texture coordinate from where it stands (x, z over the tile's 3-cell
 * span), which is what keeps one continuous 45-degree pattern across a footprint whatever the
 * terrain under it does. The tile carries the flat colour too, so this is one pass, not two.
 */
function cardBackground(palette: PreviewPalette, geo: THREE.BufferGeometry, mats: BoxMaterials): THREE.MeshBasicMaterial {
  const tex = palette.hatch === undefined ? null : hatchTexture(palette);
  if (!tex) return mats.cached(`card:${palette.bg}:${palette.bgAlpha}`, () => makeMat(palette.bg, palette.bgAlpha));
  const pos = geo.getAttribute('position');
  const uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = pos.getX(i) / HATCH_CELLS;
    // A CanvasTexture is flipped, so v runs against z — the bars would mirror to the other diagonal.
    uv[i * 2 + 1] = -pos.getZ(i) / HATCH_CELLS;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return mats.cached(`card-hatch:${palette.bg}:${palette.hatch}:${palette.bgAlpha}`, () => new THREE.MeshBasicMaterial({
    map: tex, transparent: true, opacity: palette.bgAlpha, side: THREE.DoubleSide, depthWrite: false,
  }));
}

/**
 * The preview card a tool shows where it acts: a background draped over its footprint, and the
 * parts that do not stretch with it (its four corner dots, its rim and its centre glyph), each
 * draped at the surface height where it stands, so the card follows a slope the way the background does.
 */
export class CardGhost3D {
  constructor(private readonly host: OverlayHost3D) {}

  /** The card's draped background. */
  private background: { mesh: THREE.Mesh; geo: THREE.BufferGeometry } | null = null;
  private parts: Array<THREE.Mesh | THREE.LineSegments> = [];

  /** The card over `footprint`, the draped decals of `cells` on `grid` and of `across`, the cells on
   *  other grids beside it, which take only the rim. */
  show(footprint: DecalMesh, cells: readonly MacroCoord[], grid: GridId, across: readonly [GridId, GhostCell[]][], card: PreviewCell): void {
    if (!footprint.positions.length) return;
    const geo = toPlainGeometry(footprint);
    const palette = previewPalette(card);
    const mesh = new THREE.Mesh(geo, cardBackground(palette, geo, this.host.mats));
    this.host.group.add(mesh);
    this.background = { mesh, geo };
    this.buildParts(cells, grid, card, palette);
    for (const [other, part] of across) this.buildParts(part, other, card, palette, false);
  }

  drop(): void {
    for (const part of this.parts) {
      this.host.group.remove(part);
      part.geometry.dispose();
    }
    this.parts = [];
    if (this.background) {
      this.host.group.remove(this.background.mesh);
      this.background.geo.dispose();
      this.background = null;
    }
  }

  /** Without `marks` only the rim is drawn, for cells on the other grid beside the card. */
  private buildParts(
    cells: readonly MacroCoord[], grid: GridId, card: PreviewCell, palette: PreviewPalette, marks = true,
  ): void {
    const bounds = cellsBounds(cells);
    if (!bounds) return;
    const s = this.host.state();
    // Positions below are in the grid's cells; the dots and the glyph keep their size in map cells.
    const size = gridSize(grid);
    const wx = (cx: number): number => cellCornerWorld(cx, 0, s.template.width, s.template.height, grid).x;
    const wz = (cy: number): number => cellCornerWorld(0, cy, s.template.width, s.template.height, grid).z;
    const surface = (cx: number, cy: number): number => surfaceHeightAt(s, wx(cx), wz(cy));
    const add = (part: THREE.Mesh | THREE.LineSegments): void => {
      this.host.group.add(part);
      this.parts.push(part);
    };

    const mapBounds = { x: bounds.x * size, y: bounds.y * size, w: bounds.w * size, h: bounds.h * size };
    for (const dot of marks ? previewDots(mapBounds) : []) {
      const geo = new THREE.CircleGeometry(dot.r, 12).rotateX(-Math.PI / 2);
      const dx = dot.x / size, dy = dot.y / size;
      geo.translate(wx(dx), surface(dx, dy) + DECAL_LIFT * 2, wz(dy));
      add(new THREE.Mesh(geo, this.host.mats.fill(palette.line, 1)));
    }

    // The footprint's own rim: a cell edge whose neighbour is outside the shape, at that cell's
    // height — the 2D card's inset line, as far as a one-pixel line can carry it.
    const inSet = new Set(cells.map((c) => cellKey(c.x, c.y)));
    const rim: number[] = [];
    for (const c of cells) {
      const mid = cellCentre(c);
      const y = surface(mid.x, mid.y) + DECAL_LIFT * 2;
      const x0 = wx(c.x), z0 = wz(c.y);
      const x1 = x0 + size, z1 = z0 + size;
      if (!inSet.has(cellKey(c.x, c.y - 1))) rim.push(x0, y, z0, x1, y, z0);
      if (!inSet.has(cellKey(c.x, c.y + 1))) rim.push(x0, y, z1, x1, y, z1);
      if (!inSet.has(cellKey(c.x - 1, c.y))) rim.push(x0, y, z0, x0, y, z1);
      if (!inSet.has(cellKey(c.x + 1, c.y))) rim.push(x1, y, z0, x1, y, z1);
    }
    if (rim.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(rim, 3));
      add(new THREE.LineSegments(geo, this.host.mats.edge(palette.line, 1)));
    }

    if (!marks || !card.icon) return;
    const tex = iconTexture(card.icon);
    if (!tex) return;
    const rect = previewIconRect(mapBounds, card.icon);
    const cx = bounds.x + bounds.w / 2, cy = bounds.y + bounds.h / 2;
    // The tallest surface under the footprint, sampled at a stride: a glyph at the centre cell's own
    // height sinks into any block beside it, and a map-sized drag shape must not cost a sample a cell.
    let top = surface(cx, cy);
    const stride = Math.max(1, Math.floor(cells.length / 256));
    for (let i = 0; i < cells.length; i += stride) {
      const mid = cellCentre(cells[i]!);
      top = Math.max(top, surface(mid.x, mid.y));
    }
    const geo = new THREE.PlaneGeometry(rect.w, rect.h).rotateX(-Math.PI / 2);
    geo.translate(wx(cx), top + DECAL_LIFT * 3, wz(cy));
    // One material per glyph, the texture being one per glyph for the page's life.
    add(new THREE.Mesh(geo, this.host.mats.cached(`icon:${card.icon}`, () => new THREE.MeshBasicMaterial({
      map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false,
    }))));
  }
}
