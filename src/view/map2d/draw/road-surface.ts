/**
 * The 2D drawing of a road surface: a region feathered as a whole in stepped alpha bands, filled
 * with its path tile art or colour, or an authored material's band windows phased at the world
 * origin. Pure appearance; `layers/road-surfaces.ts` decides which regions draw.
 */
import * as PIXI from 'pixi.js-legacy';
import { TILE_SIZE } from '../geometry/world';
import { ROAD_FEATHER, type RoadPt } from '../../shared/road/shape';
import { smoothstep } from '../../../core/base/math';
import type { RoadRegion } from '../../shared/road/region';
import { hexStringToNumber } from '../../../core/base/color';
import type { IconArt } from '../../../assets/icon-urls';
import { roadTileCanvas, ROAD_TEXTURE_SIZE } from '../../shared/road/tile-texture';
import { roadFeatherOutline } from '../../shared/road/feather';
import { ROAD_BAND_WINDOW, type RoadBandLayout, type RoadBandWindow, type RoadMaterialPatch } from '../../shared/road/material';
import type { RoadMaterialSpec, RoadMaterialPattern, RoadMound } from '../../../config/catalog/road-material';
import { roadPatternRepeat } from '../../shared/road/pattern';
import { roadMaterialTexture } from '../../shared/road/material-texture';
import { cellCentre } from '../../../core/grid/grid-convert';
import { cellKey } from '../../../core/grid/rect';

/** Feather steps: the fade is drawn as this many stepped alpha bands between the outline and the
 *  fully-opaque core. At ROAD_FEATHER of a 64px tile each band is ~1.3px — the steps disappear
 *  into the gradient at rest zoom, straight edges and the fans' concentric arcs alike. */
const FEATHER_STEPS = 12;

/** One texture per path material, keyed by icon url. A fill references its texture rather than
 *  copying it, so a per-region texture would upload the same canvas once per surface on the map. */
const roadFillTextures = new Map<IconArt, PIXI.Texture>();

/**
 * The repeating fill for a path material's tile art, or nothing while that art is still decoding —
 * `onReady` fires once it lands, and is where the surfaces already drawn get their redraw.
 */
export function roadFillTexture(art: IconArt, onReady: () => void): PIXI.Texture | undefined {
  const hit = roadFillTextures.get(art);
  if (hit) return hit;
  const canvas = roadTileCanvas(art, onReady);
  if (!canvas) return undefined;
  const tex = PIXI.Texture.from(canvas);
  // The fill must tile, and the crop is power-of-two, which is what makes `REPEAT` legal on WebGL1
  // (an npot texture wraps to black there). Set at creation, so it holds from the first fill on.
  tex.baseTexture.wrapMode = PIXI.WRAP_MODES.REPEAT;
  roadFillTextures.set(art, tex);
  return tex;
}

const materialTextures = new Map<RoadMaterialPattern, PIXI.Texture>();
const materialMatrices = new Map<RoadMaterialPattern, PIXI.Matrix>();
function materialMatrix(pattern: RoadMaterialPattern): PIXI.Matrix {
  let matrix = materialMatrices.get(pattern);
  if (!matrix) {
    const scale = TILE_SIZE * roadPatternRepeat(pattern) / roadMaterialTexture(pattern).width;
    matrix = new PIXI.Matrix(scale, 0, 0, scale, 0, 0);
    materialMatrices.set(pattern, matrix);
  }
  return matrix;
}
/** The shared repeating texture of a material pattern; prints sprite with it too. */
export function materialTexture(pattern: RoadMaterialPattern, onReady?: () => void): PIXI.Texture {
  const canvas = roadMaterialTexture(pattern, onReady);
  const cached = materialTextures.get(pattern);
  if (cached) return cached;
  const texture = PIXI.Texture.from(canvas);
  roadMaterialTexture(pattern, () => texture.baseTexture.update());
  texture.baseTexture.wrapMode = PIXI.WRAP_MODES.REPEAT;
  materialTextures.set(pattern, texture);
  return texture;
}

/** Texture space → world px: the 128px tile art covers exactly one macro block. Region points are
 *  world px and a region's Graphics sits at the world origin, so the pattern is anchored to the
 *  Grid — two surfaces of one material can never disagree on phase where they meet. Shared: Pixi
 *  clones this on `beginTextureFill`. */
const ROAD_FILL_MATRIX = new PIXI.Matrix(
  TILE_SIZE / ROAD_TEXTURE_SIZE, 0, 0, TILE_SIZE / ROAD_TEXTURE_SIZE, 0, 0,
);

/**
 * One connected road surface without material bands, feathered as a whole (view/shared/road/region
 * — the same derivation the 3D mesher blends with vertex colours): each band is one closed contour
 * with the next contour as its hole, so no radial edge exists anywhere for anti-aliasing to trace —
 * band seams only ever follow the outline. A region's boundary fades everywhere (interior cell lines
 * are cancelled out of it), so a band's hole never touches its outer path and the triangulation
 * stays sound. Ring signed area tells outer rings (positive, in this y-down frame) from holes.
 *
 * `texture` is the material's tile art where it has any: the geometry is identical either way —
 * same outlines, same bands, same stepped alpha — only what fills them changes.
 */
export function drawRegion(
  g: PIXI.Graphics, region: RoadRegion, look: { color: number; alpha: number; texture?: PIXI.Texture; feather?: number },
): void {
  const { color, alpha, texture, feather = ROAD_FEATHER } = look;
  const fill = (a: number): void => {
    if (texture) g.beginTextureFill({ texture, alpha: a, matrix: ROAD_FILL_MATRIX });
    else g.beginFill(color, a);
  };
  // Each ring sampled once per inset level, scaled to px. The point count is fixed across `t` by
  // construction (view/shared/road/region.ts), which is what lets a band pair its two rings vertex by vertex.
  const ringSets = featherLevels(region, feather);
  // The fade: quad bands between consecutive insets, one strip per ring — outer contours and holes
  // alike, since every vertex's inset direction already points into the surface. A quad is two
  // triangles to the triangulator, where a contour-with-hole polygon at every band re-triangulated
  // the whole surface once per band, and the triangulation is what a paint stroke's per-frame
  // redraw of a large connected network spends nearly all of its time in.
  for (let i = 0; i < FEATHER_STEPS; i++) {
    fill(alpha * smoothstep(0, 1, (i + 0.5) / FEATHER_STEPS));
    for (const ring of ringSets) {
      forEachFadeQuad(ring.levels, i, (k, k2, outer, inner) =>
        g.drawPolygon([outer[k]!, outer[k + 1]!, outer[k2]!, outer[k2 + 1]!, inner[k2]!, inner[k2 + 1]!, inner[k]!, inner[k + 1]!]));
    }
    g.endFill();
  }
  // The core: the outer contour at full inset with the holes at theirs — the one shape that still
  // needs a real triangulation.
  fill(alpha);
  for (const ring of ringSets) {
    if (!ring.outer) continue;
    g.drawPolygon(Array.from(ring.levels[FEATHER_STEPS]!));
    g.beginHole();
    for (const hole of ringSets) if (!hole.outer) g.drawPolygon(Array.from(hole.levels[FEATHER_STEPS]!));
    g.endHole();
  }
  g.endFill();
}

/**
 * A raised surface as the 3D view builds it, one mound per tile: each tile's rounded square, inset
 * from its cell's edges, over its side in the side's colour shifted `planSide` south and east.
 * `tiles` are the tiles' north-west cells; the top wears the surface's pattern, world-phased.
 */
export function drawMounds(
  g: PIXI.Graphics, tiles: readonly { x: number; y: number }[], spec: RoadMaterialSpec & { mound: RoadMound }, onReady: () => void,
): void {
  const { inset, corner, planSide, side } = spec.mound;
  const size = (1 - 2 * inset) * TILE_SIZE;
  const radius = corner * TILE_SIZE;
  const at = (v: number, shift = 0): number => (v + inset + shift) * TILE_SIZE;
  g.beginFill(hexStringToNumber(side), 1);
  for (const t of tiles) g.drawRoundedRect(at(t.x, planSide), at(t.y, planSide), size, size, radius);
  g.endFill();
  const pattern = spec.edge.pattern;
  const color = hexStringToNumber(spec.edge.color);
  if (pattern) g.beginTextureFill({ texture: materialTexture(pattern, onReady), color, alpha: 1, matrix: materialMatrix(pattern) });
  else g.beginFill(hexStringToNumber(spec.mound.top), 1);
  for (const t of tiles) g.drawRoundedRect(at(t.x), at(t.y), size, size, radius);
  g.endFill();
}

/** A ring's outline sampler that samples each inset once, for one drawing's reads of the ring. */
function sampledOnce(points: (t: number) => RoadPt[]): (t: number) => RoadPt[] {
  const sampled = new Map<number, RoadPt[]>();
  return (t) => {
    let at = sampled.get(t);
    if (!at) { at = points(t); sampled.set(t, at); }
    return at;
  };
}

/** A ring at each fade inset, each level its points' x and y in world px, and whether it is an outer contour. */
interface FadeRing { levels: Float64Array[]; outer: boolean }

/** `points`, one ring's sampler, at each fade inset. */
function fadeRing(points: (t: number) => RoadPt[], feather: number): FadeRing {
  const outlineAt = roadFeatherOutline(points);
  return {
    levels: Array.from({ length: FEATHER_STEPS + 1 }, (_, i) => {
      const outline = outlineAt(feather * (i / FEATHER_STEPS));
      const px = new Float64Array(outline.length * 2);
      for (let k = 0; k < outline.length; k++) {
        px[k * 2] = outline[k]![0] * TILE_SIZE;
        px[k * 2 + 1] = outline[k]![1] * TILE_SIZE;
      }
      return px;
    }),
    outer: ringArea(points(0)) > 0,
  };
}

/** Every ring of a region at each fade inset. */
function featherLevels(region: RoadRegion, feather: number): FadeRing[] {
  return region.rings.map((ring) => fadeRing(sampledOnce(ring.points), feather));
}

/** The fade quads of one ring between inset levels `i` and `i + 1`, skipping edges that do not fade:
 *  `quad` hears where the edge's two points start in the outer and the inner level. */
function forEachFadeQuad(
  levels: Float64Array[], i: number, quad: (k: number, k2: number, outer: Float64Array, inner: Float64Array, edge: number) => void,
): void {
  const outer = levels[i]!;
  const inner = levels[i + 1]!;
  const count = outer.length / 2;
  for (let edge = 0; edge < count; edge++) {
    const k = edge * 2, k2 = ((edge + 1) % count) * 2;
    // No fade where both ends stand where they stood a level out.
    if (outer[k] === inner[k] && outer[k + 1] === inner[k + 1] && outer[k2] === inner[k2] && outer[k2 + 1] === inner[k2 + 1]) continue;
    quad(k, k2, outer, inner, edge);
  }
}

/**
 * A banded region's fade quads, grouped by the band window that draws them and then by inset level,
 * a level's quads as one list of eight numbers each. Each strip goes to the window of a region cell
 * next to its midpoint, so the window's key covers every piece that shapes it.
 */
export function fadeQuadsByWindow(
  region: RoadRegion, spec: RoadMaterialSpec, layout: RoadBandLayout, only?: readonly RoadBandWindow[],
): Map<RoadBandWindow, Float64Array[]> {
  const cells = new Set(region.members.map((m) => cellKey(m.position.x, m.position.y)));
  // A ring's strips stay within one cell of its outline, so rings away from every wanted window are skipped.
  const near = (outline: RoadPt[]): boolean => {
    if (!only) return true;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of outline) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    return only.some((w) => x0 - 1 <= w.x + ROAD_BAND_WINDOW && w.x <= x1 + 1 && y0 - 1 <= w.y + ROAD_BAND_WINDOW && w.y <= y1 + 1);
  };
  // Counted first, so each window's level is one list of exactly its quads.
  const rings: { levels: Float64Array[]; owners: RoadBandWindow[] }[] = [];
  const counts = new Map<RoadBandWindow, number[]>();
  for (const { points } of region.rings) {
    const sampled = sampledOnce(points);
    if (!near(sampled(0))) continue;
    const { levels } = fadeRing(sampled, spec.feather);
    const owners: RoadBandWindow[] = [];
    const outer = levels[0]!, core = levels[FEATHER_STEPS]!;
    for (let k = 0; k < outer.length; k += 2) {
      const k2 = (k + 2) % outer.length;
      const mx = (outer[k]! + outer[k2]! + core[k]! + core[k2]!) / (4 * TILE_SIZE);
      const my = (outer[k + 1]! + outer[k2 + 1]! + core[k + 1]! + core[k2 + 1]!) / (4 * TILE_SIZE);
      let cx = Math.floor(mx), cy = Math.floor(my);
      search: for (const dy of [0, -1, 1]) for (const dx of [0, -1, 1]) {
        if (cells.has(cellKey(cx + dx, cy + dy))) { cx += dx; cy += dy; break search; }
      }
      const mid = cellCentre({ x: cx, y: cy });
      owners.push(layout.windowAt(mid.x, mid.y));
    }
    for (let i = 0; i < FEATHER_STEPS; i++) {
      forEachFadeQuad(levels, i, (_k, _k2, _outer, _inner, edge) => {
        let count = counts.get(owners[edge]!);
        if (!count) { count = new Array<number>(FEATHER_STEPS).fill(0); counts.set(owners[edge]!, count); }
        count[i]!++;
      });
    }
    rings.push({ levels, owners });
  }
  const out = new Map<RoadBandWindow, Float64Array[]>();
  for (const [window, count] of counts) out.set(window, count.map((quads) => new Float64Array(quads * QUAD)));
  const filled = new Map<RoadBandWindow, number[]>();
  for (const [window, count] of counts) filled.set(window, count.map(() => 0));
  for (const { levels, owners } of rings) {
    for (let i = 0; i < FEATHER_STEPS; i++) {
      forEachFadeQuad(levels, i, (k, k2, outer, inner, edge) => {
        const into = out.get(owners[edge]!)![i]!;
        const ends = filled.get(owners[edge]!)!;
        const at = ends[i]!;
        into[at] = outer[k]!; into[at + 1] = outer[k + 1]!;
        into[at + 2] = outer[k2]!; into[at + 3] = outer[k2 + 1]!;
        into[at + 4] = inner[k2]!; into[at + 5] = inner[k2 + 1]!;
        into[at + 6] = inner[k]!; into[at + 7] = inner[k + 1]!;
        ends[i] = at + QUAD;
      });
    }
  }
  return out;
}

const wrap = (v: number, period: number): number => ((v % period) + period) % period;

/** Numbers a fade quad takes in a list of them: four corners. */
const QUAD = 8;

/** One fade level's quads of a band window as one shape, eight numbers a quad. Only a
 *  `BandWindowGeometry` fills it, each quad as the polygon it is. */
class FadeQuads extends PIXI.Polygon {
  constructor(quads: Float64Array) {
    super();
    // Pixi reads a shape's points by index and copies them with `slice`, which a typed list answers alike.
    this.points = quads as unknown as number[];
  }

  override contains(x: number, y: number): boolean {
    for (let at = 0; at < this.points.length; at += QUAD) {
      if (new PIXI.Polygon(Array.from(this.points.slice(at, at + QUAD))).contains(x, y)) return true;
    }
    return false;
  }
}

/** Earcut's signed area of the corner `q` between `p` and `r`, negative where an ear may be cut. */
const corner = (v: ArrayLike<number>, p: number, q: number, r: number): number =>
  (v[q + 1]! - v[p + 1]!) * (v[r]! - v[q]!) - (v[q]! - v[p]!) * (v[r + 1]! - v[q + 1]!);

/** The last quad `fillQuads` added: its corners' coordinates and the vertices that hold them. */
const lastCorners = new Float64Array(QUAD);
const lastVertices = new Int32Array(QUAD / 2);
const corners = new Int32Array(QUAD / 2);

/**
 * Fills the quads of `points` into a geometry's `verts` and `indices` as the triangles Pixi fills each
 * into as a polygon of its own (`buildPoly.triangulate`: its orientation fix, then earcut), without a
 * shape, a copy and a linked list per quad. A quad earcut cuts in its first two ears is cut here; any
 * other (a corner that does not turn the polygon's way, a repeated point) goes through earcut itself.
 * A corner that stands where one of the quad before it stands takes that vertex, as a strip's
 * neighbours do, so a triangle holds the same three points in the same order with half the vertices.
 * Returns how many corners took a vertex already there.
 */
function fillQuads(points: number[] | Float64Array, verts: number[], indices: number[]): number {
  let shared = 0;
  for (let at = 0; at < points.length; at += QUAD) {
    // Pixi's orientation fix: the summed edge terms, then the corners end for end.
    let area = 0;
    for (let i = 0, x1 = points[at + 6]!, y1 = points[at + 7]!; i < QUAD; i += 2) {
      const x2 = points[at + i]!, y2 = points[at + i + 1]!;
      area += (x2 - x1) * (y2 + y1);
      x1 = x2; y1 = y2;
    }
    if (area > 0) {
      let held = points[at]!; points[at] = points[at + 6]!; points[at + 6] = held;
      held = points[at + 1]!; points[at + 1] = points[at + 7]!; points[at + 7] = held;
      held = points[at + 2]!; points[at + 2] = points[at + 4]!; points[at + 4] = held;
      held = points[at + 3]!; points[at + 3] = points[at + 5]!; points[at + 5] = held;
    }
    for (let c = 0; c < QUAD / 2; c++) {
      const x = points[at + c * 2]!, y = points[at + c * 2 + 1]!;
      let vertex = -1;
      if (at > 0) {
        for (let p = 0; p < QUAD / 2; p++) {
          if (lastCorners[p * 2] === x && lastCorners[p * 2 + 1] === y) { vertex = lastVertices[p]!; break; }
        }
      }
      if (vertex < 0) {
        vertex = verts.length / 2;
        verts.push(x, y);
      } else shared++;
      corners[c] = vertex;
    }
    // Earcut links the corners in the order its own signed area names and starts at the last linked.
    let sum = 0;
    for (let i = 0, j = QUAD - 2; i < QUAD; i += 2) {
      sum += (points[at + j]! - points[at + i]!) * (points[at + i + 1]! + points[at + j + 1]!);
      j = i;
    }
    const n0 = sum > 0 ? 0 : 3, n1 = sum > 0 ? 1 : 2, n2 = sum > 0 ? 2 : 1, n3 = sum > 0 ? 3 : 0;
    if (corner(points, at + n2 * 2, at + n3 * 2, at + n0 * 2) < 0 && corner(points, at + n0 * 2, at + n1 * 2, at + n2 * 2) < 0) {
      indices.push(corners[n2]!, corners[n3]!, corners[n0]!, corners[n0]!, corners[n1]!, corners[n2]!);
    } else {
      for (const i of PIXI.utils.earcut(points.slice(at, at + QUAD), [], 2)) indices.push(corners[i]!);
    }
    for (let i = 0; i < QUAD; i++) lastCorners[i] = points[at + i]!;
    lastVertices.set(corners);
  }
  return shared;
}

/** A band window's drawing, whose textured fills take another phase without being triangulated again
 *  and whose fade levels are each one shape. */
class BandWindowGeometry extends PIXI.GraphicsGeometry {
  /** Corners of the fade that took a neighbour's vertex in the build that stands. */
  private sharedCorners = 0;

  protected override processFill(data: PIXI.GraphicsData): void {
    // The first fill of a build, after `clear` or `invalidate` emptied the vertices.
    if (this.points.length === 0) this.sharedCorners = 0;
    if (data.shape instanceof FadeQuads && data.holes.length === 0) this.sharedCorners += fillQuads(data.points, this.points, this.indices);
    else super.processFill(data);
  }

  /** Pixi batches a small drawing with others and draws a large one by itself, by its vertex count:
   *  a window is drawn the way its count with a vertex per corner decides. */
  protected override isBatchable(): boolean {
    return super.isBatchable() && this.points.length + this.sharedCorners * 2 < PIXI.GraphicsGeometry.BATCHABLE_SIZE * 2;
  }

  /**
   * Phase every textured fill for a drawing that stands (`x`, `y`) world px from the world origin,
   * so its patterns stay the ones the world origin phases. A fill's matrix maps drawing px to
   * texture px and its pattern repeats every frame of them, so the phase is kept within one frame.
   */
  phaseAt(x: number, y: number): void {
    let changed = false;
    for (const { fillStyle: { texture, matrix } } of this.graphicsData) {
      if (!matrix) continue;
      const tx = wrap(matrix.a * x + matrix.c * y, texture.frame.width);
      const ty = wrap(matrix.b * x + matrix.d * y, texture.frame.height);
      if (matrix.tx === tx && matrix.ty === ty) continue;
      matrix.set(matrix.a, matrix.b, matrix.c, matrix.d, tx, ty);
      changed = true;
    }
    // Pixi derives a shape's UVs from its matrix when it batches the shape; only batched ones are redone here.
    if (!changed || this.batches.length === 0) return;
    if (this.shapeIndex < this.graphicsData.length) { this.invalidate(); return; }
    for (const { style: { texture, matrix }, attribStart, attribSize } of this.batches) {
      if (!matrix) continue;
      const { frame, baseTexture } = texture;
      // A frame within a larger image has its UVs adjusted past this formula; leave that to Pixi.
      if (frame.width < baseTexture.width || frame.height < baseTexture.height) { this.invalidate(); return; }
      for (let i = attribStart * 2, end = (attribStart + attribSize) * 2; i < end; i += 2) {
        const px = this.points[i]!, py = this.points[i + 1]!;
        this.uvs[i] = (matrix.a * px + matrix.c * py + matrix.tx) / frame.width;
        this.uvs[i + 1] = (matrix.b * px + matrix.d * py + matrix.ty) / frame.height;
      }
    }
    if (this.batchable) this.uvsFloat32.set(this.uvs);
    else this.packAttributes();
  }
}

/** An empty band window drawing for `drawBandWindow`. */
export function bandWindowGraphics(): PIXI.Graphics {
  return new PIXI.Graphics(new BandWindowGeometry());
}

/** Phase a band window drawn at the world origin for standing `origin` cells from it (`BandWindowGeometry.phaseAt`). */
export function phaseBandWindow(g: PIXI.DisplayObject, origin: { x: number; y: number }): void {
  if (g instanceof PIXI.Graphics && g.geometry instanceof BandWindowGeometry) g.geometry.phaseAt(origin.x * TILE_SIZE, origin.y * TILE_SIZE);
}

/** One band window: its share of the fade, then its band patches, all world-phased at the origin. */
export function drawBandWindow(
  g: PIXI.Graphics, spec: RoadMaterialSpec, window: { fade: Float64Array[] | undefined; patches: RoadMaterialPatch[] }, alpha: number, onReady: () => void,
): void {
  const { fade, patches } = window;
  const edge = hexStringToNumber(spec.edge.color);
  const pattern = spec.edge.pattern;
  fade?.forEach((quads, i) => {
    if (!quads.length) return;
    const a = alpha * smoothstep(0, 1, (i + 0.5) / FEATHER_STEPS);
    if (pattern) g.beginTextureFill({ texture: materialTexture(pattern, onReady), color: edge, alpha: a, matrix: materialMatrix(pattern) });
    else g.beginFill(edge, a);
    // A level is one shape where the drawing fills it quad by quad, else a polygon per quad.
    if (g.geometry instanceof BandWindowGeometry) g.drawShape(new FadeQuads(quads));
    else for (let at = 0; at < quads.length; at += QUAD) g.drawPolygon(Array.from(quads.subarray(at, at + QUAD)));
    g.endFill();
  });
  for (const patch of patches) {
    if (!patch.polygons.length) continue;
    if (patch.pattern) g.beginTextureFill(
      { texture: materialTexture(patch.pattern, onReady), color: hexStringToNumber(patch.color), alpha, matrix: materialMatrix(patch.pattern) },
    );
    else g.beginFill(hexStringToNumber(patch.color), alpha);
    for (const [outer, ...holes] of patch.polygons) {
      g.drawPolygon(outer!.flat().map((v) => v * TILE_SIZE));
      for (const hole of holes) {
        g.beginHole();
        g.drawPolygon(hole.flat().map((v) => v * TILE_SIZE));
        g.endHole();
      }
    }
    g.endFill();
  }
}

function ringArea(pts: RoadPt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i]!, [x2, y2] = pts[(i + 1) % pts.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return a;
}
