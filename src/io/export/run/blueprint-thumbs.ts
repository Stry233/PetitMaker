/*
 * The two pictures a blueprint card shows: its body alone on an empty map of the template, flat from
 * above and lifted in 3D, both at the Generate card's picture slot so they fill it without bars. A
 * save taken through the map's own views hands each picture the crop or camera the person framed it
 * with (`ThumbView`); without one each picture frames the body by itself.
 */
import { isBuildableZone } from '../../../core/game/zones';
import { PLACEMENT_GRID } from '../../../core/game/profile';
import { footprintTerrain } from '../../../core/grid/footprint';
import { cellsCapturing, type CellFrame } from '../../../core/grid/capture-frame';
import { getCell } from '../../../core/model/grid-model';
import { bareGridState } from '../../../core/model/planet/template';
import { isIsletCell, type BlueprintBody } from '../../../core/model/blueprint';
import { TerrainType, type GridState, type MapTemplate } from '../../../core/model/types';
import { layBlueprintDetached } from '../../../tools/blueprint';
import { renderThumbnail } from '../../../view/map2d/capture/thumbnail';
import { captureMapStills } from '../../../view/map3d/capture/stills';
import { islandBounds } from '../../../view/map3d/camera/controls';
import type { CameraAngle } from '../../../state/display/view-camera';
import { BLUEPRINT_THUMB_MAX_CHARS, type BlueprintFraming, type ThumbView } from '../../blueprint/format';
import { THUMB_ASPECT } from '../../blueprint/facts';
import { loadImage } from '../../../platform/async/load-image';
/** Long edges tried in device pixels, largest first: about twice the card's CSS size, then smaller until the file admits it.
 *  The last always fits: a picture of it stored uncompressed takes under two thirds of the cap. */
const THUMB_LONG_SIDES = [640, 480, 320, 200] as const;
/** The 3D camera's heading and tilt in degrees. */
const LIFT_AZIMUTH = 35, LIFT_ELEVATION = 38;
/** Cells across the lifted picture per unit of orbit distance, per cell of the template's longer
 *  side: the scene's unit is its resting view of the whole planet (measured on a 169 by 140 planet). */
const LIFT_CELLS_PER_DIST = 1.55;
/** The share of the lifted picture's width or height the body fills, and the closest orbit, the
 *  scene's own dolly floor (`view/map3d/camera/controls.ts`). */
const LIFT_FILL = 0.7, LIFT_DIST_MIN = 0.1;

/** The top-left terrain cell nearest the map's centre where the whole body stands on buildable zone, else the centre. */
function bodyOrigin(state: GridState, body: BlueprintBody): { x: number; y: number } {
  const { width, height } = state.template;
  const cx = Math.round((width - body.w) / 2), cy = Math.round((height - body.h) / 2);
  const fits = (x: number, y: number): boolean => {
    const area = footprintTerrain({ x, y, w: body.w, h: body.h });
    for (let j = 0; j < area.h; j++) for (let i = 0; i < area.w; i++) {
      if (!isBuildableZone(getCell(state.cells, area.x + i, area.y + j)?.zone)) return false;
    }
    return true;
  };
  const reach = Math.max(width, height);
  for (let r = 0; r <= reach; r++) {
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      const x = cx + dx, y = cy + dy;
      if (x >= 0 && y >= 0 && x + body.w <= width && y + body.h <= height && fits(x, y)) return { x, y };
    }
  }
  return { x: Math.max(0, cx), y: Math.max(0, cy) };
}

/** The body's rectangle plus a cell of air, grown to `aspect` and kept inside the template. */
function frameOf(at: { x: number; y: number }, body: BlueprintBody, template: MapTemplate): CellFrame {
  let width = body.w + 2, height = body.h + 2;
  if (width / height < THUMB_ASPECT) width = height * THUMB_ASPECT;
  else height = width / THUMB_ASPECT;
  width = Math.min(width, template.width);
  height = Math.min(height, template.height);
  const place = (mid: number, size: number, span: number): number => Math.min(span - size, Math.max(0, mid - size / 2));
  const x = place(at.x + body.w / 2, width, template.width), y = place(at.y + body.h / 2, height, template.height);
  return { x, y, width, height };
}

/** The orbit distance at which the body, seen from the lifted camera, fills `LIFT_FILL` of the
 *  picture's width or height, whichever it reaches first, before the dolly's range holds it. */
function liftReach(body: Pick<BlueprintBody, 'w' | 'h'>, template: MapTemplate): number {
  const az = (LIFT_AZIMUTH * Math.PI) / 180, el = (LIFT_ELEVATION * Math.PI) / 180;
  const across = body.w * Math.cos(az) + body.h * Math.sin(az);
  const deep = (body.w * Math.sin(az) + body.h * Math.cos(az)) * Math.sin(el);
  const cells = Math.max(across, deep * THUMB_ASPECT) / LIFT_FILL;
  return cells / (LIFT_CELLS_PER_DIST * Math.max(template.width, template.height));
}

/** `liftReach` held to the scene's dolly range. */
function liftDistance(body: BlueprintBody, template: MapTemplate): number {
  return Math.min(1, Math.max(LIFT_DIST_MIN, liftReach(body, template)));
}

/** The most a share image's 3D picture is enlarged past the dolly floor, so its pixels stay sharp. */
const LIFT_ZOOM_MAX = 3;

/** The share of `LIFT_FILL` an enlarged picture keeps, since the reach counts the ground and not what stands on it. */
const LIFT_HEADROOM = 0.65;
/** Where the cut stands between the enlarged picture's top (0) and bottom (1): above the middle, so a
 *  tall object keeps room over it. */
const LIFT_CUT_AT = 0.45;

/** How much larger than the camera's closest view a share image's 3D picture of `body` is drawn and cut
 *  about its middle, so a body too small to fill the picture from the dolly floor fills it nearly as a larger one does. */
function liftedZoom(body: Pick<BlueprintBody, 'w' | 'h'>, template: MapTemplate): number {
  return Math.min(LIFT_ZOOM_MAX, Math.max(1, (LIFT_HEADROOM * LIFT_DIST_MIN) / liftReach(body, template)));
}

const within = (v: number, lo: number, hi: number): boolean => v >= lo && v <= hi;

/** Whether the lifted camera `lifted` aims within reach of `template`: its target over the map's
 *  extent and its eye no farther than a few of the map's spans. */
function aimsAt(lifted: NonNullable<ThumbView['lifted']>, template: MapTemplate): boolean {
  const { width, height } = template, span = Math.max(width, height);
  if ('az' in lifted) return within(lifted.tx ?? 0, -width, width) && within(lifted.tz ?? 0, -height, height);
  const { eye, target } = lifted;
  return within(target.x, -width, width) && within(target.z, -height, height) && Math.hypot(eye.x - target.x, eye.y - target.y, eye.z - target.z) <= 4 * span;
}

/** `framing` where it fits a body of `body`'s size drawn on `template`: framed on that template, the
 *  body laid inside it and the crop and camera aimed at it; undefined otherwise, which draws the
 *  default framing. */
export function framingOn(framing: BlueprintFraming | undefined, body: Pick<BlueprintBody, 'w' | 'h'>, template: MapTemplate): ThumbView | undefined {
  if (!framing || framing.template !== template.id) return undefined;
  const { width, height } = template;
  const { at, flat, lifted } = framing;
  if (at.x + body.w > width || at.y + body.h > height) return undefined;
  if (flat) {
    const span = Math.max(width, height);
    if (flat.width > span || flat.height > span) return undefined;
    if (!within(flat.x + flat.width / 2, 0, width) || !within(flat.y + flat.height / 2, 0, height)) return undefined;
  }
  if (lifted && !aimsAt(lifted, template)) return undefined;
  return { at, ...(flat ? { flat } : {}), ...(lifted ? { lifted } : {}) };
}

/** The first long side whose picture fits a record's thumbnail cap; '' when none does or none could be drawn. */
async function smallestFitting(draw: (longSide: number) => Promise<string | null | undefined>, sides: readonly number[]): Promise<string> {
  for (const side of sides) {
    const url = await draw(side);
    if (!url) return '';
    if (url.length <= BLUEPRINT_THUMB_MAX_CHARS) return url;
  }
  return '';
}

/** Cells of water a picture of land in water shows round its frame. */
const ISLET_WATER = 1;

/** Water at the ground's own height under a body's frame at `at` and `ISLET_WATER` round it, for its land in water to stand in. */
function flood(state: GridState, body: BlueprintBody, at: { x: number; y: number }): void {
  const m = ISLET_WATER;
  const area = footprintTerrain({ x: at.x - m, y: at.y - m, w: body.w + 2 * m, h: body.h + 2 * m });
  for (let y = area.y; y < area.y + area.h; y++) for (let x = area.x; x < area.x + area.w; x++) {
    const cell = getCell(state.cells, x, y);
    if (cell && isBuildableZone(cell.zone)) cell.terrain = { type: TerrainType.Water, elevation: 0 };
  }
}

/** The empty map of `template` with `body` laid at `at`, the default one near its centre. */
export function staged(body: BlueprintBody, template: MapTemplate, at?: { x: number; y: number }): Staged {
  const state = bareGridState(template);
  const where = at ?? bodyOrigin(state, body);
  if (body.cells.some(isIsletCell)) flood(state, body, where);
  layBlueprintDetached(state, body, { at: where, quarters: 0 });
  return { state, body, template, at: where };
}

/** The lifted camera's default aim at a body laid at `at`. */
function defaultAim(body: BlueprintBody, template: MapTemplate, at: { x: number; y: number }): CameraAngle {
  const island = islandBounds(template, 0);
  return {
    az: LIFT_AZIMUTH, el: LIFT_ELEVATION, dist: liftDistance(body, template),
    // The scene aims at its island's centre, which the target is offset from.
    tx: at.x + body.w / 2 - template.width / 2 - (island.centerX ?? 0),
    tz: at.y + body.h / 2 - template.height / 2 - (island.centerZ ?? 0),
  };
}

/** A body laid on the empty map of its template, at `at`: laid once, drawn as often as asked. */
export interface Staged { state: GridState; body: BlueprintBody; template: MapTemplate; at: { x: number; y: number } }

/** One picture of a staged body, `which` of the two, as `view` frames it, at the first of `sides`
 *  (device px) that fits a record. '' where it could not be drawn. */
async function picture({ state, body, template, at }: Staged, which: 'flat' | 'lifted', view: ThumbView | undefined, sides: readonly number[]): Promise<string> {
  if (which === 'flat') {
    // The 2D picture adds terrain's bleed above and left of a frame, so the frame leaves it out and
    // the picture shows the crop exactly, with no sea bars.
    const frame = cellsCapturing(view?.flat ?? frameOf(at, body, template));
    const turn = view?.flat?.turn ?? 0;
    return smallestFitting((side) => renderThumbnail(state, side, { aspect: THUMB_ASPECT, frame, turn }), sides);
  }
  const angle = view?.lifted ?? defaultAim(body, template, at);
  // One scene draws the largest side and a smaller side shrinks its picture: each scene holds a WebGL
  // context of its own, and WebKit drops the page's oldest, often the map's, past sixteen. The scene
  // draws at the screen's pixel ratio, so each side is reached by shrinking to it, never by a share
  // of what was drawn.
  const drawn = (await captureMapStills(state, [angle], { maxPx: sides[0]!, aspect: THUMB_ASPECT }))[0] ?? '';
  return smallestFitting((side) => (drawn ? shrunk(drawn, side) : Promise.resolve(drawn)), sides);
}

/** `url`, a picture, drawn again with its long edge at most `longSide` px; itself where it is no
 *  larger, null where it cannot be drawn. */
async function shrunk(url: string, longSide: number): Promise<string | null> {
  const image = new Image();
  image.src = url;
  try { await image.decode(); } catch { return null; }
  const scale = longSide / Math.max(image.naturalWidth, image.naturalHeight);
  if (!(scale < 1)) return url;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const g = canvas.getContext('2d');
  if (!g) return null;
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}

/** One of a blueprint's two pictures: flat from above or lifted in 3D. */
export type ThumbKind = 'flat' | 'lifted';
const BOTH_THUMBS: readonly ThumbKind[] = ['flat', 'lifted'];

/**
 * The flat and the lifted picture of `body` laid on the ground of an empty map of `template`, as
 * `view` frames them where given, drawing only the `kinds` asked for (a lifted picture fetches the 3D
 * models of what it shows); a record's own framing comes through `framingOn`. An empty string stands
 * for a picture not asked for or that could not be drawn (no renderer, no WebGL2), which a card shows
 * as a blank face.
 */
export async function blueprintThumbs(
  body: BlueprintBody, template: MapTemplate, view?: ThumbView, kinds: readonly ThumbKind[] = BOTH_THUMBS,
): Promise<{ flat: string; lifted: string }> {
  const stage = staged(body, template, view?.at);
  const flat = kinds.includes('flat') ? await picture(stage, 'flat', view, THUMB_LONG_SIDES) : '';
  const lifted = kinds.includes('lifted') ? await picture(stage, 'lifted', view, THUMB_LONG_SIDES) : '';
  return { flat, lifted };
}

/** Long edges a live preview of one picture is drawn at: small, as it is drawn again while the view moves. */
const PREVIEW_LONG_SIDES = [200] as const;

/** One picture of a staged body, `which` of the two, as `view` frames it, drawn small for a live preview. */
export function blueprintThumbPreview(stage: Staged, view: ThumbView, which: 'flat' | 'lifted'): Promise<string> {
  return picture(stage, which, view, PREVIEW_LONG_SIDES);
}

/** Cells of air a share image's top view keeps around a body. */
const TOP_VIEW_AIR = 1;

/** The cells a share image's top view of a body laid at `at` shows: a square of the body's longer side
 *  and its air, the body centred in it. */
function topViewSquare(body: Pick<BlueprintBody, 'w' | 'h'>, at: { x: number; y: number }): CellFrame {
  const n = Math.max(body.w, body.h) + 2 * TOP_VIEW_AIR;
  return { x: at.x + body.w / 2 - n / 2, y: at.y + body.h / 2 - n / 2, width: n, height: n };
}

/** The frame that captures exactly `topViewSquare`, the terrain bleed left out of it. */
const topViewFrame = (body: Pick<BlueprintBody, 'w' | 'h'>, at: { x: number; y: number }): CellFrame => cellsCapturing(topViewSquare(body, at));

/** A staged body's top view for a share image, square at `side` px, with `grid` the map's own cell
 *  lines over it; '' where it could not be drawn. */
export async function blueprintTopView({ state, body, at }: Staged, side: number, grid = false): Promise<string> {
  return (await renderThumbnail(state, side, { aspect: 1, frame: topViewFrame(body, at), ...(grid ? { grid } : {}) })) ?? '';
}

/** A staged body's 3D picture for a share image, from the cards' own lifted camera, at `aspect`, a
 *  small body drawn larger and cut a little above its middle (`liftedZoom`), with `grid` the map's own
 *  cell grid as the live 3D view draws it; '' where it could not be drawn. */
export async function blueprintLiftedView({ state, body, template, at }: Staged, maxPx: number, aspect: number, grid = false): Promise<string> {
  const zoom = liftedZoom(body, template);
  const url = (await captureMapStills(state, [defaultAim(body, template, at)], {
    maxPx: Math.round(maxPx * zoom), aspect, ...(grid ? { grid: PLACEMENT_GRID } : {}),
  }))[0] ?? '';
  if (!url || zoom === 1) return url;
  const drawn = await loadImage(url).catch(() => null);
  if (!drawn) return '';
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(drawn.naturalWidth / zoom);
  canvas.height = Math.round(drawn.naturalHeight / zoom);
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const [sx, sy] = [(drawn.naturalWidth - canvas.width) / 2, (drawn.naturalHeight - canvas.height) * LIFT_CUT_AT];
  ctx.drawImage(drawn, sx, sy, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/png');
}
