/**
 * The share picture's export, from the map to an encoded PNG. The composition every device produces
 * is sized against desktop's constants; where this device cannot hold it in one canvas, or one
 * capture cannot hold the map, the Original is painted in tiles from a map captured region by region.
 * A selected stylize version replaces the map bitmap, so the map itself is never captured then.
 */
import type { CameraAngle } from '../../../state/display/view-camera';
import type { GridState } from '../../../core/model/types';
import type { MapFrame } from '../../../core/grid/map-chunks';
import type { MapProvenanceSummary } from '../../../core/provenance/types';
import { shotsOf } from '../../../view/map3d/capture/shot-list';
import type { MapCapturer } from '../../../view/map-capture';
import { needsBanding } from '../large/banded';
import { encodePicture, PictureFaultError } from './encode-picture';
import { aspectOf, capture3dStills, captureMapBase, compositionAssets, type BaseMapSource, type MapCaptureHost, type StylizedCompose } from './composition-assets';
import { CARD_3D_CELL_ASPECT, CODE_LABEL_H, codeRowsOf, sharePageOf } from '../layout/compose';
import type { SharePage } from '../../share/facts';
import { paintComposition, type CompositionAssets } from '../paint/paint';
import { exportComposition } from '../layout/render';
import { CANVAS_LIMITS, clampedCaptureRequestPx, mapNativePx, mapPictureAspect, type CanvasLimits } from '../layout/sizing';
import { TiledMap } from '../large/tiled-map';
import type { DroppedRows, ExportComposition, ExportOptions } from '../types';
import type { I18nKey } from '../../../i18n/keys';

/** The captures an image export reads, as the view host offers them. */
type ImageExportHost = MapCaptureHost & Pick<MapCapturer, 'capture2d' | 'capture2dTextureCap' | 'capture3dStills'>;

/** The share code drawn at a band width for the page it stands in: its canvas and a notice to show
 *  after the export, or null where the band cannot hold a legible code. Throws where the code could
 *  not be built. */
type ShareCodeBand = (width: number, page: SharePage) => Promise<{ canvas: HTMLCanvasElement; notice: I18nKey | null } | null>;

interface ImageExportRequest {
  state: GridState;
  summary: MapProvenanceSummary;
  options: ExportOptions;
  stylized: StylizedCompose | null;
  /** The chosen 3D shots; smart angles stand in when none were chosen. */
  shots: CameraAngle[];
  footerTokens: Record<string, string>;
  brand: CompositionAssets['brand'];
  translate: CompositionAssets['translate'];
  shareCode: ShareCodeBand;
  /** What this device's canvas can allocate; a composition past it is a blank image, not a large one. */
  limits: CanvasLimits;
  /** The cells the picture shows, held to the map (`capture-frame.ts:rangeOnMap`); the whole map when
   *  omitted. `state` is then the map holding only them (`io/export/partial-map.ts`). */
  range?: MapFrame | null;
}

type ImageExportResult =
  | { status: 'no-capture' }
  /** The picture came out unusable (empty, unreadable, or its code did not read back) and was refused. */
  | { status: 'bad-image' }
  /** The picture reserved a code band and its code could not be built (`error`); a share picture is
   *  never exported without the code it promises. */
  | { status: 'code-failed'; error: unknown }
  | { status: 'done'; blob: Blob; carriesCode: boolean; codeTooSmall: boolean; codeNotice: I18nKey | null };

/** A non-tiled capture is bounded; the renderer clamps to its GPU texture size either way. */
const PRESET_CAPTURE_PX = 2400;
/** The largest tile a tiled export captures at once. */
const MAX_TILE_PX = 4096;
/** Layouts a code and its page get to agree on the code's rows before the export gives up. */
const SETTLE_TURNS = 4;
/** The stylized picture's grid and ink are captured at this size before they are laid over it. */
const STYLIZED_LAYER_PX = 2048;

/** Exports the share picture; null when `signal` aborted it. `progress` reports a tiled export's share done. */
export async function runImageExport(
  host: ImageExportHost, request: ImageExportRequest, signal: AbortSignal, progress: (fraction: number | null) => void,
): Promise<ImageExportResult | null> {
  const { state, summary, options, stylized, limits } = request;
  const range = request.range ?? null;
  const nativePx = mapNativePx(state.template, range);
  const wide = options.resolution === 'original' && !stylized
    ? exportComposition(options, state, summary, { aspect: mapPictureAspect(state.template, range), px: nativePx }, { limits: CANVAS_LIMITS })
    : null;
  // A GPU texture cap below the native size would otherwise shrink the Original. A range is drawn off
  // stage in one pass, never in tiles.
  const tiled = wide !== null && range === null && (needsBanding(wide, limits) || Math.max(nativePx.w, nativePx.h) > host.capture2dTextureCap());

  let baseMap: BaseMapSource | TiledMap;
  let mapAspect: number;
  let mapPx: { w: number; h: number };
  if (tiled) {
    await host.capture2dReady();
    const tile = Math.min(MAX_TILE_PX, host.capture2dTextureCap());
    baseMap = new TiledMap(
      nativePx.w, nativePx.h, (region) => host.capture2d({ tile: { region, resolution: 1 }, grid: options.grid, annotations: options.annotations }),
      tile,
    );
    mapAspect = mapPictureAspect(state.template);
    mapPx = nativePx;
  } else {
    // The Original asks for the largest native capture this device holds; presets a bounded one.
    const px = stylized ? STYLIZED_LAYER_PX : options.resolution === 'original' ? clampedCaptureRequestPx(state.template, limits, range) : PRESET_CAPTURE_PX;
    const captured = await captureMapBase(host, {
      px, grid: options.grid, annotations: options.annotations, stylized, range: range ? { cells: range, map: state } : null,
    });
    if (!captured) return { status: 'no-capture' };
    baseMap = captured;
    mapAspect = aspectOf(captured);
    mapPx = { w: captured.width, h: captured.height };
  }
  if (signal.aborted) return null;

  // The layout is laid out again without any row its assets could not fill, so a dropped row
  // leaves no gap. The 3D stills come first: the code band is built at the width of the final layout.
  const dropped: DroppedRows = {};
  let codeRows: number | undefined;
  // A tiled Original is laid out against desktop's ceiling; its tiles keep each canvas inside this device's.
  const layout = (): ExportComposition =>
    exportComposition(options, state, summary, { aspect: mapAspect, px: mapPx }, { limits: tiled ? CANVAS_LIMITS : limits, dropped, codeRows });
  let comp = layout();

  let card3dAngles: HTMLImageElement[] = [];
  if (comp.card3d) {
    const shots = shotsOf(request.shots, state);
    card3dAngles = await capture3dStills(host, state, shots, Math.round(comp.card3d.h * CARD_3D_CELL_ASPECT));
    if (card3dAngles.length === 0) { dropped.card3d = true; comp = layout(); }
  }

  let codeImg: HTMLCanvasElement | null = null;
  let codeTooSmall = comp.codeBandUnavailable === true;
  let codeNotice: I18nKey | null = null;
  if (comp.codeBand) {
    // The code is built at the exact width the composition reserved: encoding at canvas width clips it.
    try {
      let band = await request.shareCode(comp.codeBand.w, sharePageOf(comp)!);
      // A code taller than the ribbon the layout reserved is laid out again on its own rows. Where the
      // taller page passes the canvas ceiling the width shrinks and the code is built for that page,
      // which may give it other rows once more; a few turns settle it.
      const fits = (canvas: HTMLCanvasElement): boolean => !comp.codeBand
        || (canvas.width === comp.codeBand.w && canvas.height === comp.codeBand.h - Math.round(CODE_LABEL_H * comp.scale));
      for (let turn = 0; band && !fits(band.canvas) && turn < SETTLE_TURNS; turn++) {
        if (band.canvas.width !== comp.codeBand!.w) band = await request.shareCode(comp.codeBand!.w, sharePageOf(comp)!);
        if (band) { codeRows = codeRowsOf(band.canvas); comp = layout(); }
      }
      if (band && !fits(band.canvas)) throw new Error('The share code and its page did not settle on one height.');
      codeImg = comp.codeBand ? band?.canvas ?? null : null;
      codeNotice = codeImg ? band?.notice ?? null : null;
      if (!codeImg) codeTooSmall = true;
    } catch (error) {
      console.error('[export] share code build failed', error);
      return { status: 'code-failed', error };
    }
    if (!codeImg) { dropped.codeBand = true; comp = layout(); }
  }
  const assets = compositionAssets({
    options, state, summary, baseMap, card3dAngles, codeImg, range,
    footerTokens: request.footerTokens, brand: request.brand, translate: request.translate,
  });

  // Painted in tiles whenever one canvas would not hold the picture safely, and checked before it
  // is handed over: a share picture must give its code back through the import's own reader.
  if (tiled || needsBanding(comp, limits)) progress(0);
  const painted = comp;
  let blob: Blob;
  try {
    blob = await encodePicture({
      width: painted.width, height: painted.height, limits, signal, code: codeImg ? 'map' : null,
      paint: (ctx, window) => paintComposition(ctx, painted, window ? { ...assets, window } : assets),
      onProgress: progress,
    });
  } catch (e) {
    if (signal.aborted) return null;
    if (e instanceof PictureFaultError) return { status: 'bad-image' };
    throw e;
  }
  if (signal.aborted) return null;
  return { status: 'done', blob, carriesCode: codeImg !== null, codeTooSmall, codeNotice };
}
