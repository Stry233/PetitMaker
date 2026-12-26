/**
 * The share picture's layout: every row's base-scale geometry and the pure pass that places the rows.
 * Painters and the 3D shot picker read their sizes from here.
 */
import {
  isImportable, shows3d, showsTopView, type Badge, type BlueprintCardFacts, type BlueprintCardLayout, type BlueprintComposition, type BlueprintImageOptions,
  type BlueprintListLayout,
  type DroppedRows, type ExportComposition, type ExportOptions, type ResolutionKey,
} from '../types';
import { canvasFitScale, CANVAS_LIMITS, type CanvasLimits, type PixelSize } from './sizing';
import { moduleBaseFor, currentBandSize, GRID_COLS } from '../../share/glyph/geometry';
import type { Rect } from '../../../core/grid/rect';
import type { SharePage } from '../../share/glyph/planner';
import { THUMB_ASPECT } from '../../blueprint/facts';

/** Composition width per preset. `original` is resolved from the captured canvas width. */
export const RESOLUTION_WIDTHS: Record<ResolutionKey, number> = { compact: 960, standard: 1600, high: 2400, original: 1600 };

/** The map's aspect (width / height) where a capture reports no size. */
export const FALLBACK_MAP_ASPECT = 1.2;

/** Reference width for all BASE-scale constants. S = actualWidth / BASE_WIDTH. */
const BASE_WIDTH = 800;

// ── BASE-scale layout constants (designed at 800px wide, scaled by S) ──────────
export const PAD = 28;
const GAP = 18;
const TITLE_H = 34, DESC_H = 26, BADGE_ONLY_H = 34;   // header sub-heights
const LAYER_LABEL_H = 20;                              // "LAYERS" strip above the column
const CARD_3D_H = 130;                          // optional 3D card row
export const CODE_LABEL_H = 20;                        // heading above the PetitGlyph raster
const FOOTER_H = 40;                                   // footer band
const BRAND_H = 56;                                    // maker's band, on every export
const COL_GAP = 16;                                    // gap between map and layer area
const SUB_COL_W = 148;                                 // width of one layer sub-column
/** Gap between stacked layer sub-columns (shared with paint). */
export const COL_GAP_INNER = 10;
/** Layers per sub-column before wrapping to the next column on the right (shared with paint). */
export const MAX_PER_COL = 5;

// The 3D card: a title strip over one row of shot cells, inset by its own side and bottom padding.
export const CARD_3D_TITLE_H = 30, CARD_3D_SIDE_PAD = 8, CARD_3D_BOTTOM_PAD = 8, CARD_3D_GAP = 6;
/** Cells keep the five-column size at every shot count; fewer shots leave the row shorter. */
export const CARD_3D_CELLS = 5;
const CARD_3D_INNER_W = BASE_WIDTH - PAD * 2 - CARD_3D_SIDE_PAD * 2;
const CARD_3D_AREA_H = CARD_3D_H - CARD_3D_TITLE_H - CARD_3D_BOTTOM_PAD;
/** A single 3D-card cell's aspect (width / height); the shot picker frames its stills at it. */
export const CARD_3D_CELL_ASPECT = (CARD_3D_INNER_W - CARD_3D_GAP * (CARD_3D_CELLS - 1)) / CARD_3D_CELLS / CARD_3D_AREA_H;

/** The grid legend's own gutters (left letters, bottom numbers), inside the map band. Owned here
 *  so the bare layout can size the canvas around them; drawMap consumes them at paint time. */
export const LEGEND_LEFT = 18;
export const LEGEND_BOTTOM = 18;

// The map+column content row height tracks the map's natural aspect, clamped readable. The upper
// clamp exists to balance the band against the layer column beside it; with the column off the
// map stands alone, and clamping it there only letterboxes it between wide side margins — alone
// it may run tall, held by the loose cap.
const CONTENT_MIN_RATIO = 0.42;   // of inner width
const CONTENT_MAX_RATIO = 0.64;
const CONTENT_MAX_RATIO_ALONE = 1.25;

/** The output canvas's own pixels. A composition held under a device ceiling floors them, so the
 *  rounding cannot put a canvas a fraction of a pixel back over the limit it was just fitted
 *  under — an area past the ceiling is refused whole, not cropped. */
function outPx(v: number, clamped: boolean): number {
  return clamped ? Math.floor(v) : Math.round(v);
}

/** The code band at a given output width: its own pixel geometry plus the gap above it. Null where
 *  the composition is too narrow to host a legible code. The band's modules must land on whole
 *  device pixels (`glyph/geometry.ts`), so this is measured from the output width rather than
 *  scaled out of the BASE-800 layout — which is also why the fit has to reserve it in advance. A code
 *  that stands on more base rows than one ribbon (`codeRows`) is reserved at its own height. */
function codeBandFootprint(widthPx: number, S: number, codeRows = 0): { gapPx: number; bandW: number; bandBlockH: number } | null {
  const mb = moduleBaseFor(widthPx - 2 * Math.round(PAD * S));
  if (mb === null) return null;
  const { width: bandW, height: ribbonH } = currentBandSize(mb);
  return { gapPx: Math.round(GAP * S), bandW, bandBlockH: Math.round(CODE_LABEL_H * S) + Math.max(ribbonH, codeRows * mb) };
}

/** The side, in px, of the base cell a share picture `width` px wide draws its code on; null for a
 *  picture too narrow to carry one. */
export function codeCellAt(width: number): number | null {
  return moduleBaseFor(width - 2 * Math.round(PAD * (width / BASE_WIDTH)));
}

/** The base rows a built code raster stands on: what a code taller than one ribbon hands the layout,
 *  which reserves rows and not pixels because a fitted width changes the module base under them. */
export function codeRowsOf(raster: { width: number; height: number }): number {
  return Math.round(raster.height * GRID_COLS / raster.width);
}

/** The page a composition's code is planned for (`io/share/glyph/planner.ts`): its width, and its
 *  height apart from the code's own raster, which is the same whichever code comes to stand in it.
 *  Null for a composition that reserves no code. */
export function sharePageOf(comp: { width: number; height: number; scale: number; codeBand?: Rect }): SharePage | null {
  return comp.codeBand ? { width: comp.width, rest: comp.height - (comp.codeBand.h - Math.round(CODE_LABEL_H * comp.scale)) } : null;
}

/** The output width before any device fit: presets are fixed; Native uses the map's native pixel
 *  width, with High as a floor. */
function requestedWidth(opts: ExportOptions, mapPx: PixelSize | undefined): number {
  return opts.resolution === 'original' && mapPx ? Math.max(RESOLUTION_WIDTHS.high, mapPx.w) : RESOLUTION_WIDTHS[opts.resolution];
}

/** The maker's band's height, in px, and the scale of a composition `width` px wide. */
export function brandRowAt(width: number): { h: number; S: number } {
  const S = width / BASE_WIDTH;
  return { h: BRAND_H * S, S };
}

function scaleRect(r: Rect, S: number): Rect {
  return { x: Math.round(r.x * S), y: Math.round(r.y * S), w: Math.round(r.w * S), h: Math.round(r.h * S) };
}

/** Pure layout in BASE-800 coords, scaled by S = width/BASE_WIDTH. Rows stack with a
 *  consistent `PAD` margin and `GAP`: header → [map | layer column] → [3D card] → [code band] → footer.
 *  Every row shares the same left/right margins so the composition reads as an aligned grid;
 *  the map and the layer column share the same top and bottom.
 *
 *  Presets and Native use the identical proportional layout — they differ only by the chosen
 *  output width (Native = the map's native pixel width, so the image is full-resolution while the
 *  chrome stays proportional). The whole image is uniformly downscaled if it would exceed the
 *  canvas limit. */
export function computeComposition(
  opts: ExportOptions,
  mapAspect: number,
  badges: Badge[],
  ctx: { layerCount: number; mapPx?: PixelSize; limits?: CanvasLimits; dropped?: DroppedRows; codeRows?: number },
): ExportComposition {
  const innerW = BASE_WIDTH - PAD * 2;
  // The device's own ceiling where the caller measured it (`canvas-limits.ts`); desktop's constants
  // otherwise. A composition past it is not a large image, it is a blank one.
  const limits = ctx.limits ?? CANVAS_LIMITS;
  const aspect = mapAspect > 0 ? mapAspect : FALLBACK_MAP_ASPECT;

  const importable = isImportable(opts);
  // A dropped row closes, but the picture keeps the card it was asked for rather than turning bare.
  const codeBandRow = importable && !ctx.dropped?.codeBand;
  const card3dRow = opts.card3d && !ctx.dropped?.card3d;
  const showBadge = opts.showBadge && badges.length > 0;
  const hasHeader = !!opts.title || !!opts.description || showBadge;
  const headerH = hasHeader ? ((opts.title ? TITLE_H : 0) + (opts.description ? DESC_H : 0) || BADGE_ONLY_H) : 0;

  // Bare export: nothing was asked for but the 2D map — no header, no layer column, no 3D card,
  // no code band, no footer. The card chrome (margins, cream frame, rounded corners) says "this
  // is a composed share sheet"; with nothing composed it is only a border around the picture, so
  // the canvas takes the map's own aspect and the map takes the whole canvas, keeping just the
  // grid legend's gutters when the legend is on.
  if (!hasHeader && !opts.layerPreview && !opts.card3d && !opts.footer && !importable) {
    const legendL = opts.grid ? LEGEND_LEFT : 0;
    const legendB = opts.grid ? LEGEND_BOTTOM : 0;
    // Unrounded in base coords: the one rounding happens at output scale, so height and the map
    // rect cannot disagree by a pixel.
    const bareH = legendB + (BASE_WIDTH - legendL) / aspect;
    let width = requestedWidth(opts, ctx.mapPx);
    let S = width / BASE_WIDTH;
    const f = canvasFitScale(width, (bareH + BRAND_H) * S, limits);
    width *= f; S *= f;
    return {
      width: outPx(width, f < 1), height: outPx((bareH + BRAND_H) * S, f < 1), scale: S,
      map: scaleRect({ x: 0, y: 0, w: BASE_WIDTH, h: bareH }, S),
      brand: scaleRect({ x: 0, y: bareH, w: BASE_WIDTH, h: BRAND_H }, S),
      badges: [], bare: true,
    };
  }

  // Layer area: stacked sub-columns on the right (wraps to a 2nd/3rd column past MAX_PER_COL),
  // map fills the rest.
  const nCols = opts.layerPreview ? Math.max(1, Math.ceil(ctx.layerCount / MAX_PER_COL)) : 0;
  const layerAreaW = opts.layerPreview ? nCols * SUB_COL_W + (nCols - 1) * COL_GAP_INNER : 0;
  const mapW = opts.layerPreview ? innerW - layerAreaW - COL_GAP : innerW;
  // Content height follows the map's natural aspect (so it fills its band, minimal letterbox),
  // clamped to a balanced range so the map is never oversized or a thin slice.
  const maxRatio = opts.layerPreview ? CONTENT_MAX_RATIO : CONTENT_MAX_RATIO_ALONE;
  const contentH = Math.round(Math.min(innerW * maxRatio, Math.max(innerW * CONTENT_MIN_RATIO, mapW / aspect)));

  // Build the layout in BASE-800 coordinates first; width/scale are chosen afterwards so the
  // proportions are identical at every output size.
  const baseRects: Record<string, Rect> = {};
  let y = PAD;
  if (hasHeader) { baseRects.header = { x: PAD, y, w: innerW, h: headerH }; y += headerH + GAP; }
  baseRects.map = { x: PAD, y, w: mapW, h: contentH };
  if (opts.layerPreview) {
    const colX = PAD + mapW + COL_GAP;
    baseRects.layerLabel = { x: colX, y, w: layerAreaW, h: LAYER_LABEL_H };
    baseRects.layerCol = { x: colX, y: y + LAYER_LABEL_H, w: layerAreaW, h: contentH - LAYER_LABEL_H };
  }
  y += contentH;
  if (card3dRow) { y += GAP; baseRects.card3d = { x: PAD, y, w: innerW, h: CARD_3D_H }; y += CARD_3D_H; }
  if (opts.footer) { y += GAP; baseRects.footer = { x: PAD, y, w: innerW, h: FOOTER_H }; y += FOOTER_H; }
  y += GAP;
  baseRects.brand = { x: PAD, y, w: innerW, h: BRAND_H };
  y += BRAND_H;
  const baseH = y + PAD;

  let width = requestedWidth(opts, ctx.mapPx);
  // Uniformly shrink a composition that would exceed the canvas ceiling. The code band is the one
  // row whose height is not in `baseH`: it is quantized from the final width, so it does not shrink
  // with everything else and the fit is repeated against the band each candidate width carries. A
  // composition that already fits leaves its width untouched on the first pass.
  let clamped = false;
  for (let pass = 0; pass < 8; pass++) {
    const s = width / BASE_WIDTH;
    const band = codeBandRow ? codeBandFootprint(width, s, ctx.codeRows) : null;
    const f = canvasFitScale(width, baseH * s + (band ? band.gapPx + band.bandBlockH : 0), limits);
    if (f >= 1) break;
    width = Math.max(1, Math.floor(width * f));
    clamped = true;
  }
  const S = width / BASE_WIDTH;

  const out: ExportComposition = {
    width: outPx(width, clamped), height: outPx(baseH * S, clamped), scale: S,
    map: scaleRect(baseRects.map!, S), brand: scaleRect(baseRects.brand!, S),
    badges: showBadge ? badges : [],
  };
  for (const k of ['header', 'layerLabel', 'layerCol', 'card3d', 'footer'] as const) {
    if (baseRects[k]) out[k] = scaleRect(baseRects[k]!, S);
  }

  // Code band: Exact pixel geometry driven by the final fitted width. The band sits at the same
  // `PAD` as everything else and takes its module base from that inset width.
  if (codeBandRow) {
    const band = codeBandFootprint(out.width, S, ctx.codeRows);
    if (!band) {
      out.codeBandUnavailable = true; // composition too small to host a legible code
    } else {
      const prevBottom = out.card3d ? out.card3d.y + out.card3d.h : out.map.y + out.map.h;
      const bandY = prevBottom + band.gapPx;
      out.codeBand = { x: Math.round((out.width - band.bandW) / 2), y: bandY, w: band.bandW, h: band.bandBlockH };
      const footprint = band.gapPx + band.bandBlockH;
      if (out.footer) out.footer.y += footprint;
      out.brand.y += footprint;
      out.height += footprint;
    }
  }

  return out;
}

// ── Blueprint share images (BASE-scale, as above) ──────────────────────────────
// One blueprint shared alone: its name over its author lines, then its top view (and 3D picture)
// with its pills beside its item list, sectioned as the build checklist is.
const BP_ONE_VIEW = 412, BP_ONE_COL_GAP = 16, BP_ONE_LINE_H = 26, BP_ONE_PILLS_TOP = 8, BP_ONE_PILLS_H = 24;
const BP_LIST_LABEL_H = 20, BP_LIST_LABEL_GAP = 6, BP_LIST_PAD_X = 10, BP_LIST_PAD_Y = 8;
const BP_LIST_HEAD_H = 18, BP_LIST_ROW_H = 25, BP_LIST_RULE_H = 13;
// A set's cards three across, two across for two and four; a split set's image of one card stands
// centred in a two-across cell.
const BP_CARD_GAP = 12, BP_CARD_PAD = 8, BP_LIFT_GAP = 6, BP_PILLS_GAP = 10, BP_TILE_GAP = 6;
const BP_NAME_H = 27, BP_LINE_H = 16, BP_PILLS_H = 20;
const BP_MINI_TOP = 7, BP_MINI_W = 38, BP_MINI_H = 40, BP_MINI_GAP = 4;
/** A blueprint share image's width: the band needs 1488 px, so there is no smaller size. */
const BLUEPRINT_IMAGE_WIDTH = RESOLUTION_WIDTHS.standard;

/** Tiles `n` items in `cols` columns from the tile `first` stands at; past `rows` rows the last tile
 *  counts the kinds left over. */
function tileGrid(n: number, first: Rect, cols: number, rows: number):
  { tiles: Rect[]; more: { rect: Rect; count: number } | null; height: number } {
  const { x, y, w, h } = first;
  const slots = cols * rows;
  const shown = n <= slots ? n : slots - 1;
  const at = (i: number): Rect => ({ x: x + (i % cols) * (w + BP_TILE_GAP), y: y + Math.floor(i / cols) * (h + BP_TILE_GAP), w, h });
  const tiles = Array.from({ length: shown }, (_, i) => at(i));
  const used = n <= slots ? n : slots;
  const usedRows = Math.ceil(used / cols);
  return { tiles, more: n > slots ? { rect: at(shown), count: n - shown } : null, height: usedRows ? usedRows * h + (usedRows - 1) * BP_TILE_GAP : 0 };
}

type ListEntry = { kind: 'head'; section: 'objects' | 'roads' } | { kind: 'row' } | { kind: 'rule' };
const entryH = (e: ListEntry): number => (e.kind === 'head' ? BP_LIST_HEAD_H : e.kind === 'rule' ? BP_LIST_RULE_H : BP_LIST_ROW_H);

/** The item list in the column at `x`, `w` wide, from `top`, ending by `bottom`: the objects' section
 *  then the roads', and where they do not all fit, a last row counting the kinds left out. */
function itemList(facts: BlueprintCardFacts, x: number, w: number, top: number, bottom: number): BlueprintListLayout {
  const label = { x, y: top, w, h: BP_LIST_LABEL_H };
  const panelY = top + BP_LIST_LABEL_H + BP_LIST_LABEL_GAP;
  const objects = facts.itemKinds - facts.roadKinds;
  const rows = (n: number): ListEntry[] => Array.from({ length: n }, () => ({ kind: 'row' as const }));
  const entries: ListEntry[] = [
    ...(objects ? [{ kind: 'head' as const, section: 'objects' as const }, ...rows(objects)] : []),
    ...(facts.roadKinds ? [...(objects ? [{ kind: 'rule' as const }] : []), { kind: 'head' as const, section: 'roads' as const }, ...rows(facts.roadKinds)] : []),
  ];
  const room = bottom - panelY - 2 * BP_LIST_PAD_Y;
  let shown = entries;
  if (entries.reduce((sum, e) => sum + entryH(e), 0) > room) {
    // What fits with a row to spare, ending on an item, then that row counts the rest.
    let used = 0, n = 0;
    while (n < entries.length && used + entryH(entries[n]!) <= room - BP_LIST_ROW_H) used += entryH(entries[n++]!);
    while (n > 0 && entries[n - 1]!.kind !== 'row') n--;
    shown = entries.slice(0, n);
  }
  const inner = { x: x + BP_LIST_PAD_X, w: w - 2 * BP_LIST_PAD_X };
  const list: BlueprintListLayout = { label, panel: { x, y: panelY, w, h: 0 }, heads: [], rows: [], more: null };
  let y = panelY + BP_LIST_PAD_Y;
  for (const e of shown) {
    const rect = { ...inner, y, h: entryH(e) };
    if (e.kind === 'head') list.heads.push({ rect, section: e.section });
    else if (e.kind === 'rule') list.rule = rect;
    else list.rows.push(rect);
    y += rect.h;
  }
  if (shown.length < entries.length) {
    list.more = { rect: { ...inner, y, h: BP_LIST_ROW_H }, count: facts.itemKinds - list.rows.length };
    y += BP_LIST_ROW_H;
  }
  list.panel.h = y + BP_LIST_PAD_Y - panelY;
  return list;
}

/** One blueprint shared alone, from `top`: its name and author lines, then its picture block (the
 *  top view and the 3D picture under it, either alone in the view's place, then the pills) beside its
 *  item list, or centred where it lists none. */
function oneCard(facts: BlueprintCardFacts, opts: BlueprintImageOptions, top: number): { card: BlueprintCardLayout; bottom: number } {
  const innerW = BASE_WIDTH - PAD * 2;
  let y = top;
  const name = { x: PAD, y, w: innerW, h: TITLE_H }; y += TITLE_H;
  const author = { x: PAD, y, w: innerW, h: BP_ONE_LINE_H }; y += BP_ONE_LINE_H;
  let origin: Rect | undefined;
  if (facts.adapted) { origin = { x: PAD, y, w: innerW, h: BP_ONE_LINE_H }; y += BP_ONE_LINE_H; }
  y += GAP;
  const listed = opts.items && facts.itemKinds > 0;
  const blockW = BP_ONE_VIEW;
  const x0 = listed ? PAD : PAD + (innerW - blockW) / 2;
  let at = y;
  let view: Rect | undefined;
  if (showsTopView(opts)) { view = { x: x0, y, w: BP_ONE_VIEW, h: BP_ONE_VIEW }; at += BP_ONE_VIEW; }
  let lifted: Rect | undefined;
  if (shows3d(opts)) { if (view) at += BP_LIFT_GAP; lifted = { x: x0, y: at, w: blockW, h: blockW / THUMB_ASPECT }; at += lifted.h; }
  at += BP_ONE_PILLS_TOP;
  const pills = { x: x0, y: at, w: BP_ONE_VIEW, h: BP_ONE_PILLS_H }; at += BP_ONE_PILLS_H;
  const card: BlueprintCardLayout = { name, author, pills, ...(view ? { view } : {}), ...(origin ? { origin } : {}), ...(lifted ? { lifted } : {}) };
  if (!listed) return { card, bottom: at };
  const listX = x0 + blockW + BP_ONE_COL_GAP;
  card.list = itemList(facts, listX, PAD + innerW - listX, y, at);
  return { card, bottom: Math.max(at, card.list.panel.y + card.list.panel.h) };
}

/** Columns for `n` cards: two across for two and four, else three, so no row stands alone. */
const gridColumns = (n: number): number => (n === 2 || n === 4 ? 2 : Math.min(3, n));
/** How many cells share the row a card's width comes from: one card takes a two-across cell. */
const cellColumns = (n: number): number => Math.max(2, gridColumns(n));

/** The cards of a set from `top`, in rows; a short last row, and a split set's card alone, is centred. */
function cardGrid(facts: readonly BlueprintCardFacts[], opts: BlueprintImageOptions, top: number): { cards: BlueprintCardLayout[]; bottom: number } {
  const innerW = BASE_WIDTH - PAD * 2;
  const cols = gridColumns(facts.length), cells = cellColumns(facts.length);
  const cardW = (innerW - BP_CARD_GAP * (cells - 1)) / cells;
  const viewSide = cardW - 2 * BP_CARD_PAD;
  const liftedH = viewSide / THUMB_ASPECT;
  const adapted = facts.some((f) => f.adapted);
  const listsItems = opts.items && facts.some((f) => f.itemKinds > 0);
  // Every card of a set is as tall as the tallest, so the rows line up.
  const innerH = (showsTopView(opts) ? viewSide : 0) + (shows3d(opts) ? (showsTopView(opts) ? BP_LIFT_GAP : 0) + liftedH : 0)
    + BP_NAME_H + BP_LINE_H * (adapted ? 2 : 1) + BP_PILLS_GAP / 2 + BP_PILLS_H + (listsItems ? BP_MINI_TOP + BP_MINI_H : 0);
  const cardH = innerH + 2 * BP_CARD_PAD;
  const rows = Math.ceil(facts.length / Math.max(1, cols));
  const cards = facts.map((f, i): BlueprintCardLayout => {
    const row = Math.floor(i / cols), inRow = Math.min(cols, facts.length - row * cols);
    const rowX = PAD + (innerW - (inRow * cardW + (inRow - 1) * BP_CARD_GAP)) / 2;
    const panel = { x: rowX + (i % cols) * (cardW + BP_CARD_GAP), y: top + row * (cardH + BP_CARD_GAP), w: cardW, h: cardH };
    const x = panel.x + BP_CARD_PAD, w = cardW - 2 * BP_CARD_PAD;
    let y = panel.y + BP_CARD_PAD;
    let view: Rect | undefined;
    if (showsTopView(opts)) { view = { x, y, w: viewSide, h: viewSide }; y += viewSide; }
    let lifted: Rect | undefined;
    if (shows3d(opts)) { if (view) y += BP_LIFT_GAP; lifted = { x, y, w, h: liftedH }; y += lifted.h; }
    const name = { x, y, w, h: BP_NAME_H }; y += BP_NAME_H;
    const author = { x, y, w, h: BP_LINE_H }; y += BP_LINE_H;
    let origin: Rect | undefined;
    if (adapted) { if (f.adapted) origin = { x, y, w, h: BP_LINE_H }; y += BP_LINE_H; }
    y += BP_PILLS_GAP / 2;
    const pills = { x, y, w, h: BP_PILLS_H }; y += BP_PILLS_H;
    const card: BlueprintCardLayout = { panel, name, author, pills, ...(view ? { view } : {}), ...(lifted ? { lifted } : {}), ...(origin ? { origin } : {}) };
    if (listsItems && f.itemKinds > 0) {
      const slots = Math.floor((w + BP_MINI_GAP) / (BP_MINI_W + BP_MINI_GAP));
      const grid = tileGrid(f.itemKinds, { x, y: y + BP_MINI_TOP, w: BP_MINI_W, h: BP_MINI_H }, slots, 1);
      card.items = { tiles: grid.tiles, more: grid.more };
    }
    return card;
  });
  return { cards, bottom: top + rows * cardH + Math.max(0, rows - 1) * BP_CARD_GAP };
}

function scaleCard(c: BlueprintCardLayout, S: number): BlueprintCardLayout {
  const r = (x: Rect) => scaleRect(x, S);
  return {
    name: r(c.name), author: r(c.author), pills: r(c.pills), ...(c.view ? { view: r(c.view) } : {}),
    ...(c.panel ? { panel: r(c.panel) } : {}), ...(c.lifted ? { lifted: r(c.lifted) } : {}), ...(c.origin ? { origin: r(c.origin) } : {}),
    ...(c.items ? {
      items: { tiles: c.items.tiles.map(r), more: c.items.more && { rect: r(c.items.more.rect), count: c.items.more.count } },
    } : {}),
    ...(c.list ? {
      list: {
        label: r(c.list.label), panel: r(c.list.panel), heads: c.list.heads.map((h) => ({ rect: r(h.rect), section: h.section })),
        rows: c.list.rows.map(r), more: c.list.more && { rect: r(c.list.more.rect), count: c.list.more.count },
        ...(c.list.rule ? { rule: r(c.list.rule) } : {}),
      },
    } : {}),
  };
}

/** A blueprint share image's layout: one blueprint shared alone as its own page, a set's image as a
 *  grid of cards, over one band carrying them all, then the footer and the maker's band. A header
 *  names the set over several cards and over any image of a split set (`part.count` above one). A
 *  code that stands on more base rows than one ribbon (`codeRows`) is reserved at its own height. */
export function computeBlueprintComposition(
  facts: readonly BlueprintCardFacts[], opts: BlueprintImageOptions, part: { index: number; count: number } = { index: 0, count: 1 }, codeRows = 0,
): BlueprintComposition {
  const innerW = BASE_WIDTH - PAD * 2;
  const several = facts.length > 1;
  let y = PAD;
  let header: Rect | undefined;
  if (several || part.count > 1) { header = { x: PAD, y, w: innerW, h: TITLE_H + DESC_H }; y += header.h + GAP; }
  const laid = several || part.count > 1 ? cardGrid(facts, opts, y) : oneCard(facts[0] ?? { itemKinds: 0, roadKinds: 0, adapted: false }, opts, y);
  const cards = 'cards' in laid ? laid.cards : [laid.card];
  y = laid.bottom;
  const contentBottom = y;
  let footer: Rect | undefined;
  if (opts.footer) { y += GAP; footer = { x: PAD, y, w: innerW, h: FOOTER_H }; y += FOOTER_H; }
  y += GAP;
  const brand = { x: PAD, y, w: innerW, h: BRAND_H };
  y += BRAND_H + PAD;

  const width = BLUEPRINT_IMAGE_WIDTH;
  const S = width / BASE_WIDTH;
  const out: BlueprintComposition = {
    width, height: Math.round(y * S), scale: S, cards: cards.map((c) => scaleCard(c, S)),
    brand: scaleRect(brand, S),
    ...(header ? { header: scaleRect(header, S) } : {}),
    ...(footer ? { footer: scaleRect(footer, S) } : {}),
  };
  if (isImportable(opts)) {
    const band = codeBandFootprint(width, S, codeRows);
    if (!band) out.codeBandUnavailable = true;
    else {
      const bandY = Math.round(contentBottom * S) + band.gapPx;
      out.codeBand = { x: Math.round((width - band.bandW) / 2), y: bandY, w: band.bandW, h: band.bandBlockH };
      const footprint = band.gapPx + band.bandBlockH;
      if (out.footer) out.footer.y += footprint;
      out.brand.y += footprint;
      out.height += footprint;
    }
  }
  return out;
}
