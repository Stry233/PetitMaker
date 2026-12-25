/**
 * A plan note's parts in the 3D view, built from the note and the ground it lies on: a zone's wash
 * and border, a route's ribbon and arrowhead, a length readout's ruler, and the lettering. Each builder hands
 * its parts to a sink in the order three draws them and keeps nothing.
 */
import * as THREE from 'three';
import type { GridState, MacroCoord } from '../../../core/model/types';
import { chipTextSize, routeWidth, zoneCellSet, zoneGrid, zoneHalfCells, zoneHasCaption, type ChipNote, type RouteNote, type ZoneNote } from '../../../core/model/annotation/annotations';
import { INK_CELLS } from '../../../core/model/annotation/text-metrics';
import { routeSamples, zoneLabelAnchor } from '../../../core/model/annotation/geometry';
import { RULER, rulerBadge, rulerBeadStep, rulerCountPx, rulerPoint, type CellEdges, type RulerSpan } from '../../../core/model/annotation/dimensions';
import { cellCornerWorld } from '../geometry/coords';
import { densify, drapeHeights, labelPlaneHeight, ribbonStrips, worldPt } from '../geometry/overlay/ink-path';
import { paintChipLabel, paintRulerBadge, paintZoneCaption, type LabelPainter } from '../draw/note-label-raster';
import { cellDecals, DECAL_LIFT } from '../geometry/overlay/overlay-decals';
import { toPlainGeometry } from '../draw/mesh-upload';
import { surfaceHeightAt } from '../geometry/terrain/pick';
import { gridSize } from '../../../core/grid/grid-convert';
import {
  ANNOTATION_LINE, NOTE_LABEL, annotationDashes, annotationLineCells, annotationLineColor, dashRuns, rulerCellPixels, zoneBorderPaths,
} from '../../shared/annotation/annotation-line';
import { HALF_GRID, PLACEMENT_GRID } from '../../../core/game/profile';
import { cellKey } from '../../../core/grid/rect';
import type { NoteMaterials } from './note-materials';

const OUTLINE_LIFT = DECAL_LIFT * 2;
const ROUTE_LIFT = 0.07;
const BILLBOARD = NOTE_LABEL.billboard;
/** How far in front of its foot a standing caption is taken to reach, in cells. */
const CAPTION_FOOT = 0.25;
/** The whole ink is a step larger than its 2D twin (words, borders and routes alike): the oblique
 *  view and the camera's rest distance compress a world unit against what the 2D fit gives a
 *  cell, and this keeps the two views' ink at one proportion at the default framing. */
export const INK_3D_BOOST = 1.5;

/** The notes draw over the scene in this order, above everything the map draws (`note-materials.ts`). */
const ORDER = {
  wash: 90, outlineHalo: 91, outline: 92, select: 97, routeHalo: 93, route: 94, headHalo: 95, head: 96, beadEdge: 98, bead: 99, label: 100,
} as const;
const OUTLINE_ORDERS = { halo: ORDER.outlineHalo, line: ORDER.outline } as const;

/** Where a builder's parts go, and what it reads of the layer building them. */
export interface NoteSink {
  /** A built part joins the note being built. */
  add(part: THREE.Object3D): void;
  /** The map's ink scale in cells; one cell is one world unit here. */
  readonly ink: number;
  readonly mats: NoteMaterials;
  /** The note being built draws the label raster `key`. */
  useRaster(key: string): void;
  /** `sprite` is the label of note `id`, which a press on it picks. */
  nameLabel(id: string, sprite: THREE.Sprite): void;
}

type Path3 = Array<[number, number, number]>;

/** The width every 3D annotation line takes. Ribbons are baked into world geometry, so it is the
 *  2D width at the reference cell size, with the view's own ink boost. */
function lineWidth(): number {
  return annotationLineCells(ANNOTATION_LINE.refCellPx) * INK_3D_BOOST;
}

/** The ribbon strips along `paths` as one geometry, or null when nothing draws. */
function ribbonGeometry(paths: ReadonlyArray<ReadonlyArray<[number, number, number]>>, width: number): THREE.BufferGeometry | null {
  const strips = ribbonStrips(paths, width);
  return strips && toPlainGeometry(strips);
}

export function buildZone(sink: NoteSink, state: GridState, zone: ZoneNote, selected = false): void {
  const toWorld = (x: number, y: number) => cellCornerWorld(x, y, state.template.width, state.template.height, PLACEMENT_GRID);
  const decal = cellDecals(state, zone.cells, zoneGrid(zone));
  // The wash covers the cell tops; a zone spanning terraces would read as strips with bare
  // ground-coloured walls between them, so the wall faces between two zone cells wear the wash
  // too and the region reads whole. Only interior steps: the rim is the outline's to mark.
  // Placement cells cover [x, x + 1) and terrain cells [x - 0.5, x + 0.5), so a terrace step runs
  // through the middle of a placement cell, and a ground step along an edge two of them share:
  // both are edges between two of the zone's half-grid cells. Each half-cell length takes its own
  // wall, as the ground on each side of it belongs to a different terrain row.
  const half = zoneHalfCells(zone);
  const set = zoneCellSet(half);
  const wall = (a: { x: number; z: number }, b: { x: number; z: number }, y0: number, y1: number): void => {
    const { x: ax, z: az } = a, { x: bx, z: bz } = b;
    const base = decal.positions.length / 3;
    decal.positions.push(ax, y0, az, bx, y0, bz, ax, y1, az, bx, y1, bz);
    decal.index.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
  };
  /** A wall along the half-cell length from (ax, az) in direction (ux, uz), wherever the ground
   *  on its two sides stands at different heights. Grid coordinates. */
  const step = (ax: number, az: number, ux: number, uz: number): void => {
    const { x: mx, z: mz } = toWorld(ax + ux * 0.25, az + uz * 0.25);
    const h1 = surfaceHeightAt(state, mx - uz * 0.25, mz - ux * 0.25);
    const h2 = surfaceHeightAt(state, mx + uz * 0.25, mz + ux * 0.25);
    if (Math.abs(h1 - h2) < 0.05) return;
    const a = toWorld(ax, az), b = toWorld(ax + ux * 0.5, az + uz * 0.5);
    wall(a, b, Math.min(h1, h2), Math.max(h1, h2) + DECAL_LIFT);
  };
  const side = gridSize(HALF_GRID);
  for (const c of half) {
    const x = c.x * side, y = c.y * side;
    if (set.has(cellKey(c.x + 1, c.y))) step(x + side, y, 0, 1);
    if (set.has(cellKey(c.x, c.y + 1))) step(x, y + side, 1, 0);
  }
  if (decal.positions.length > 0) {
    const wash = new THREE.Mesh(toPlainGeometry(decal), sink.mats.wash(zone.color));
    wash.renderOrder = ORDER.wash;
    sink.add(wash);
  }
  // The border: the same closed paths the 2D view strokes (`zoneBorderPaths`, inset so the line
  // lies in its own cells, where a taller neighbour's wall cannot clip it), as one continuous
  // ribbon per outline. Each point's height is read at the point, so the drape follows each
  // terrace it crosses.
  const w = lineWidth();
  const paths = zoneBorderPaths(zone.cells, w, zoneGrid(zone))
    .map((path) => drapeHeights(state, densify(path.map(([x, y]) => worldPt(state, x, y))), [0, 0.8], w / 2, OUTLINE_LIFT));
  inkRibbons(sink, paths, zone.color, w, OUTLINE_ORDERS);
  if (selected) selectionRibbons(sink, paths, w);
}

/**
 * A route draws as a draped ribbon, never a THREE.Line: WebGL rasterises a line at one pixel
 * whatever its material asks, so the arrow's shaft was a hairline beside a cone that scaled with
 * the map. The ribbon carries the drawn width itself — flat quads along the samples, each dash
 * its own run — at the same `INK_CELLS.route` the 2D stroke uses.
 */
export function buildRoute(sink: NoteSink, state: GridState, route: RouteNote, selected = false): void {
  if (route.points.length < 2) return;
  const samples = densify(routeSamples(route.points).map(([x, y]) => worldPt(state, x, y)));
  const L = ANNOTATION_LINE;
  const width = lineWidth() * routeWidth(route);
  const pts: Path3 = drapeHeights(state, samples, [0, 0.8, -0.8], width / 2, ROUTE_LIFT);
  // The annotation line over its halo, then a flat two-layer arrowhead sized in line widths.
  inkRibbons(sink, [pts], route.color, width, { halo: ORDER.routeHalo, line: ORDER.route, dashes: route.dashed ? annotationDashes(width) : null });
  const n = pts.length;
  const tip = pts[n - 1]!;
  const back = pts[Math.max(0, n - 4)]!;
  const ang = Math.atan2(tip[2] - back[2], tip[0] - back[0]);
  if (!Number.isFinite(ang)) return;
  const head = (size: number, y: number, mat: THREE.Material, order: number): void => {
    const tri = toPlainGeometry({ positions: [
      tip[0] + Math.cos(ang) * size * L.arrowTip, y, tip[2] + Math.sin(ang) * size * L.arrowTip,
      tip[0] + Math.cos(ang + L.arrowWing) * size, y, tip[2] + Math.sin(ang + L.arrowWing) * size,
      tip[0] + Math.cos(ang - L.arrowWing) * size, y, tip[2] + Math.sin(ang - L.arrowWing) * size,
    ], index: [0, 1, 2] });
    const m = new THREE.Mesh(tri, mat);
    m.renderOrder = order;
    sink.add(m);
  };
  head(width * (L.arrowHead + L.halo.scale - 1), tip[1] + 0.004, sink.mats.ink(), ORDER.headHalo);
  head(width * L.arrowHead, tip[1] + 0.01, sink.mats.edge(route.color), ORDER.head);
  if (selected) {
    selectionRibbons(sink, [pts], width);
    // The 2D mark: a white disc with an ink rim on every waypoint, where the grab would land.
    for (const wp of route.points) {
      const [wx, wz] = worldPt(state, wp.x, wp.y);
      const y = surfaceHeightAt(state, wx, wz) + ROUTE_LIFT + 0.02;
      disc(sink, { x: wx, y, z: wz }, width * (L.selection.dot + (L.halo.scale - 1) / 2), sink.mats.ink(), ORDER.select);
      disc(sink, { x: wx, y: y + 0.004, z: wz }, width * L.selection.dot, sink.mats.select(), ORDER.select);
    }
  }
}

/** A flat fan disc on the ground — the 3D spelling of a drawn dot. */
function disc(sink: NoteSink, centre: { x: number; y: number; z: number }, r: number, mat: THREE.Material, order: number): void {
  const { x, y, z } = centre;
  const positions: number[] = [x, y, z];
  const index: number[] = [];
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    positions.push(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
    if (i > 0) index.push(0, i, i + 1);
  }
  const geo = toPlainGeometry({ positions, index });
  const m = new THREE.Mesh(geo, mat);
  m.renderOrder = order;
  sink.add(m);
}

/** The selection mark over a line `width` wide: a white line over a dark rim. */
function selectionRibbons(sink: NoteSink, paths: Path3[], width: number): void {
  const S = ANNOTATION_LINE.selection;
  for (const [scale, material, order] of [[S.rim, sink.mats.ink(), ORDER.select], [1, sink.mats.select(), ORDER.select + 1]] as const) {
    const geometry = ribbonGeometry(paths, width * S.width * scale);
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = order;
    sink.add(mesh);
  }
}

/** The annotation line along `paths`: its halo just below, then the line in the note's colour, at
 *  the render orders `look` names. `dashes` gives the dashed variant. */
function inkRibbons(
  sink: NoteSink, paths: Path3[], color: string, width: number,
  look: { halo: number; line: number; dashes?: { dash: number; gap: number } | null },
): void {
  const { halo: haloOrder, line: order, dashes = null } = look;
  const runs = paths.flatMap((path) => dashRuns(path, dashes));
  const lower = runs.map((run) => run.map(([x, y, z]) => [x, y - 0.012, z] as [number, number, number]));
  for (const [geometry, material, renderOrder] of [
    [ribbonGeometry(lower, width * ANNOTATION_LINE.halo.scale), sink.mats.ink(), haloOrder],
    [ribbonGeometry(runs, width), sink.mats.edge(color), order],
  ] as const) {
    if (!geometry) continue;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = renderOrder;
    sink.add(mesh);
  }
}

/** A zone's caption, standing on its anchor and facing the camera. Returns the ground it stands
 *  over as the view first looks at the map, from the south: the width of its foot, and as far
 *  behind the foot as the caption is tall; null without a caption. A turned camera sees it stand
 *  over other ground, which a part built once cannot follow. */
export function buildZoneLabel(sink: NoteSink, state: GridState, zone: ZoneNote, label: string): CellEdges | null {
  if (!zoneHasCaption(zone, label)) return null;
  const withNum = zone.num > 0;
  const key = `zone:${sink.ink}:${zone.color}:${zone.size ?? 'm'}:${withNum ? zone.num : ''}:${label}`;
  const at = zoneLabelAnchor(zone.cells, zoneGrid(zone));
  const worldH = INK_CELLS.zoneLabel[chipTextSize(zone.size ?? 'm')] * sink.ink * BILLBOARD.pad;
  const sprite = addLabel(sink, state, { key, at, worldH }, (ctx, h) => paintZoneCaption(ctx, h, label, zone.num, zone.color));
  if (!sprite) return null;
  sink.nameLabel(zone.id, sprite);
  const half = sprite.scale.x / 2;
  return { left: at.x - half, right: at.x + half, top: at.y - sprite.scale.y, bottom: at.y + CAPTION_FOOT };
}

/** The cell size a 3D ruler is drawn for: a picture's. A ruler takes the share of the map it takes in
 *  a picture, without the step the view's other ink is enlarged by, or its badges would cover what
 *  they read. */
export function rulerCellPixels3D(ink: number): number {
  return rulerCellPixels(0, { inkScale: ink / INK_3D_BOOST });
}

/** A length readout as a ruler laid on the ground (`RULER`), its line, end bars and beads sized in
 *  cells as a picture has them: a bead at every cell or every fifth, and the count on its plate in
 *  the map plane, on the line's middle or outside it where it makes way (`rulerBadge`), and past
 *  `avoid`, the ground its zone's caption stands over. The plate is built at the picture's size
 *  and keeps the 2D view's screen size once the layer fits it to a camera (`fitRulerBadge`).
 *  Returns the plate. */
export function buildRuler(
  sink: NoteSink, state: GridState, span: RulerSpan, color: string, { selected = false, avoid = null }: { selected?: boolean; avoid?: CellEdges | null } = {},
): THREE.Mesh | undefined {
  const cellPixels = rulerCellPixels3D(sink.ink);
  const width = annotationLineCells(cellPixels);
  const at = (alongCells: number, outPx: number): [number, number] => {
    const p = rulerPoint(span, alongCells, outPx, cellPixels);
    return worldPt(state, p.x, p.y);
  };
  const lay = (from: [number, number], to: [number, number], w: number): Path3 => drapeHeights(state, densify([from, to]), [0], w / 2, ROUTE_LIFT);
  const end = RULER.line + RULER.endPast;
  const strokes = [[at(0, RULER.line), at(span.cells, RULER.line)], [at(0, 0), at(0, end)], [at(span.cells, 0), at(span.cells, end)]] as const;
  inkRibbons(sink, strokes.map(([from, to]) => lay(from, to, width)), color, width, OUTLINE_ORDERS);
  if (selected) {
    const { left, top, right, bottom } = span.box;
    const corners = [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]].map(([x, y]) => worldPt(state, x!, y!));
    selectionRibbons(sink, corners.slice(1).map((to, i) => lay(corners[i]!, to, lineWidth())), lineWidth());
  }
  for (let i = rulerBeadStep(cellPixels); i < span.cells; i += rulerBeadStep(cellPixels)) {
    const [x, z] = at(i, RULER.line);
    const y = surfaceHeightAt(state, x, z) + ROUTE_LIFT + 0.02;
    const r = (i % 5 === 0 ? RULER.fifthBead : RULER.bead) / cellPixels;
    disc(sink, { x, y, z }, r + RULER.beadEdge / 2 / cellPixels, sink.mats.ink(), ORDER.beadEdge);
    disc(sink, { x, y: y + 0.004, z }, r, sink.mats.plate(), ORDER.bead);
  }
  const text = String(span.value);
  const upright = span.along.x === 0;
  const label = {
    key: `ruler:${sink.ink}:${annotationLineColor(color)}:${text}:${upright}`,
    at: rulerBadge(span, cellPixels, rulerCountPx(span.value), avoid).at,
    worldH: BADGE_PX / cellPixels,
    flat: true as const,
  };
  const plate = addLabel(sink, state, label, (ctx, h) => paintRulerBadge(ctx, h, text, color, upright));
  if (plate) plate.userData.rulerBadge = { span, avoid, cellPixels } satisfies RulerBadgeFit;
  return plate;
}

/** A ruler badge's height in css px with its rim, as the 2D view draws it on screen. */
const BADGE_PX = RULER.fontPx * 1.3 + RULER.padY * 2 + RULER.rim;

/** What a ruler's plate was built from, which fitting it to a camera reads. */
interface RulerBadgeFit {
  span: RulerSpan;
  avoid: CellEdges | null;
  /** The cell size its line and bars were drawn for (`rulerCellPixels3D`). */
  cellPixels: number;
}

/** Where on the map a ruler plate built by `buildRuler` is measured from: its line's middle. */
export function rulerBadgeAnchor(state: GridState, part: THREE.Object3D): THREE.Vector3 | null {
  const fit = part.userData.rulerBadge as RulerBadgeFit | undefined;
  if (!fit) return null;
  const p = rulerPoint(fit.span, fit.span.cells / 2, RULER.line, fit.cellPixels);
  const [x, z] = worldPt(state, p.x, p.y);
  return new THREE.Vector3(x, surfaceHeightAt(state, x, z), z);
}

/** Sizes and places a ruler's plate for a camera that draws `screenCellPx` css px a cell where the
 *  ruler lies, by the 2D view's rule: the plate keeps its screen size at every distance and makes
 *  way from the line where it would cover more than its share of it, while the line, its bars
 *  and its beads keep the map's size. */
export function fitRulerBadge(state: GridState, plate: THREE.Object3D, screenCellPx: number): void {
  const fit = plate.userData.rulerBadge as RulerBadgeFit | undefined;
  if (!fit || !(screenCellPx > 0)) return;
  const { span, avoid, cellPixels } = fit;
  // The stand-off, in screen px, that keeps the line where the map's ruler draws it.
  const standOff = (RULER.line + (span.standOff ?? 0)) * (screenCellPx / cellPixels) - RULER.line;
  const at = rulerBadge({ ...span, standOff }, screenCellPx, rulerCountPx(span.value), avoid).at;
  const k = cellPixels / screenCellPx;
  const { width, height } = (plate as THREE.Mesh<THREE.PlaneGeometry>).geometry.parameters;
  const [x, z] = worldPt(state, at.x, at.y);
  plate.scale.set(k, k, 1);
  plate.position.set(x, labelPlaneHeight(state, x, z, width * k, height * k) + ROUTE_LIFT, z);
}

export function buildChip(sink: NoteSink, state: GridState, note: ChipNote, label: string, selected: boolean): void {
  if (!label) return;
  const key = `chip:${sink.ink}:${note.color}:${note.size}:${label}:${selected}`;
  const worldH = INK_CELLS.text[note.size] * sink.ink * BILLBOARD.pad;
  const sprite = addLabel(sink, state, { key, at: { x: note.x, y: note.y }, worldH }, (ctx, h) => paintChipLabel(ctx, h, label, note.color, selected));
  if (sprite) sink.nameLabel(note.id, sprite);
}

/** Labels share a cropped text raster; a ruler's badge lies in the map plane while captions face the camera. */
function addLabel(
  sink: NoteSink, state: GridState, label: { key: string; at: MacroCoord; worldH: number; flat: true }, paint: LabelPainter,
): THREE.Mesh | undefined;
function addLabel(
  sink: NoteSink, state: GridState, label: { key: string; at: MacroCoord; worldH: number; flat?: false }, paint: LabelPainter,
): THREE.Sprite | undefined;
function addLabel(
  sink: NoteSink, state: GridState, label: { key: string; at: MacroCoord; worldH: number; flat?: boolean }, paint: LabelPainter,
): THREE.Object3D | undefined {
  const { key, at, worldH, flat = false } = label;
  sink.useRaster(key);
  const tex = sink.mats.raster(key, worldH, paint);
  if (!tex) return;
  const mat = sink.mats.label(key, tex, flat);
  const [wx, wz] = worldPt(state, at.x, at.y);
  const img = tex.image as HTMLCanvasElement;
  const worldW = worldH * (img.width / img.height);
  if (flat) {
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(worldW, worldH), mat);
    plane.rotation.x = -Math.PI / 2;
    plane.renderOrder = ORDER.label;
    plane.position.set(wx, labelPlaneHeight(state, wx, wz, worldW, worldH) + ROUTE_LIFT, wz);
    sink.add(plane);
    return plane;
  }
  const sprite = new THREE.Sprite(mat as THREE.SpriteMaterial);
  sprite.renderOrder = ORDER.label;
  sprite.scale.set(worldW, worldH, 1);
  // Anchored by its foot, so the word stands on the ground instead of sinking through a slope.
  sprite.center.set(0.5, 0);
  sprite.position.set(wx, surfaceHeightAt(state, wx, wz) + OUTLINE_LIFT, wz);
  sink.add(sprite);
  return sprite;
}
