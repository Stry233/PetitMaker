// Browser-only export-preview rendering, split so typing in title/description never recaptures the
// map or the 3D stills: captureBaseMap / captureCard3dAngles are the expensive steps (run only when
// the map / resolution / 3D toggle / chosen shots change); paintPreview is cheap (a canvas draw + text) and re-runs on
// every keystroke. paintPreview draws the real Share-Image layout (map dominant + the real
// share-code band) so the preview matches the final export; while the code is still encoding the
// preview stays in its loading state — there is no placeholder band.
import type { MapFrame } from '../../../core/grid/map-chunks';
import type { PictureRange } from './picture-range';
import { host } from '../../host/host';
import { codeRowsOf, computeComposition, sharePageOf } from '../../../io/export/layout/compose';
import { layoutWithinDevice } from '../../../io/export/large/canvas-limits';
import { CANVAS_LIMITS, mapNativePx, mapPictureAspect } from '../../../io/export/layout/sizing';
import { layersFor } from '../../../io/export/layout/layer-preview';
import { getMapStats } from '../../../state/map/map-stats';
import { paintComposition } from '../../../io/export/paint/paint';
import { aspectOf, capture3dStills, captureMapBase, compositionAssets, type BaseMapSource, type StylizedCompose } from '../../../io/export/run/composition-assets';
import { exportComposition } from '../../../io/export/layout/render';
import { composeStylizedBaseMap } from '../../../io/export/paint/stylized-band';
import type { CameraAngle } from '../../../state/display/view-camera';
import { translateFor } from '../../../i18n/context';
import { shownPlanetName } from '../../planet/planet-names';
import type { ExportOptions, PictureChoices } from '../../../io/export/types';
import type { GridState, MapNotes } from '../../../core/model/types';
import type { Locale } from '../../../core/model/locale';
import type { MapProvenanceSummary } from '../../../core/provenance/types';
import { selectedVersion } from '../../live/stylize-versions';
import { brandInfo, type HostMark } from '../../../io/export/run/brand';
import { pictureOptions } from '../../../io/export/picture-words';
import type { SharePage } from '../../../io/share/facts';
import { shareCodeBuildWidth } from './share-code';
import { layerNumeral } from '../../../i18n/terms/layer-name';

export { loadBrandLockup } from '../../../io/export/run/brand';

const PREVIEW_W = 1440; // cap the preview canvas width; the chosen Size affects only the final export.

export type { BaseMapSource };

/** Live footer token values for a map (date and dims are filled in by the painter from the comp). */
export function footerTokenValues(state: GridState, options: ExportOptions, locale: Locale, summary: MapProvenanceSummary | null): Record<string, string> {
  const now = new Date();
  const peak = getMapStats(state).terrainTop;
  const seed = state.generation?.seed;
  return {
    name: shownPlanetName(state.template, locale),
    cells: `${state.template.width}×${state.template.height}`,
    layers: String(layersFor(state).length),
    objects: String(state.objects.size),
    title: options.title || '',
    brand: translateFor(locale, 'app.name'),
    time: now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
    weekday: now.toLocaleDateString(locale, { weekday: 'long' }),
    peak: peak > 0 ? `L${layerNumeral(peak)}` : '',
    seed: seed != null ? String(seed) : '',
    // Coverage is a real number even at zero: no AI/procedural content means 0%, not "unavailable".
    ai: `${summary?.aiTerrainPct ?? 0}%`,
    proc: `${summary?.proceduralAreaPct ?? 0}%`,
  };
}

const EMPTY_SUMMARY: MapProvenanceSummary = {
  exportDisclosure: 'human_created', containsAi: false, containsProcedural: false,
  aiEverUsed: false, aiUsedNoRemaining: false, aiTerrainPct: 0, aiObjectCount: 0, proceduralAreaPct: 0,
  humanAfterAi: false, aiAfterHuman: false,
};

/** The selected stylize version as the map band's picture, or null while the original map is
 *  chosen. Every model-drawn picture carries the disclosure `aiTag`, whether its model ran locally
 *  or remotely. */
export function selectedStylizedBase(aiTag: string): StylizedCompose | null {
  const version = selectedVersion();
  return version ? (ink, grid, crop) => composeStylizedBaseMap(version.image, ink, version.kind === 'model' ? aiTag : '', grid, crop) : null;
}

/** Expensive: the map band's picture at preview resolution, the stylized picture when a version
 *  is selected (cache by resolution in the caller). */
export function captureBaseMap(px = 720, includeGrid = false, annotations?: boolean, aiTag = '', range: PictureRange | null = null): Promise<BaseMapSource | null> {
  return captureMapBase(host, { px, grid: includeGrid, annotations, stylized: selectedStylizedBase(aiTag), range });
}

/** Expensive: the 3D card's stills for the chosen shots, or smart angles; empty where 3D is unavailable. */
export function captureCard3dAngles(state: GridState, angles?: CameraAngle[], maxPx = 360): Promise<HTMLImageElement[]> {
  return capture3dStills(host, state, angles, maxPx);
}

/** Cheap: paint the preview from already-captured assets. Returns a PNG data URL (or null).
 *  Always the same composed layout as the export (map dominant + optional restore-strip band),
 *  so the preview matches the final image and every appearance option stays visible. */
interface PaintPreviewArgs {
  options: PictureChoices;
  /** The title and description the caller's text check approved for this picture, over which an
   *  image import's protected originals stand as on the export (`pictureOptions`); null paints
   *  none, and the stock footer, as while the words wait for their check. */
  words: MapNotes | null;
  summary: MapProvenanceSummary | null; state: GridState; locale: Locale;
  baseMap: BaseMapSource; card3dAngles: HTMLImageElement[];
  /** The real rendered share-code band (built async by the modal); the caller gates painting on
   *  it being ready, so null here only means "this export carries no code". */
  codeImg?: HTMLCanvasElement | null;
  /** The locale's logo lockup, preloaded by the caller (null = plain-text fallback). */
  brandLockup?: HTMLImageElement | null;
  /** The deployment's canonical origin, which the band names under the site mark, or the QR its host made. */
  site: string | HostMark;
  /** Resolved values approved by the text check; do not substitute fresh map metadata afterward. */
  footerTokens?: Record<string, string>;
  /** The cells the picture shows (`picture-range.ts`), `state` being the map holding only them; the whole map when omitted. */
  range?: MapFrame | null;
}

/** What a painted preview is made of: the picture, and the layout it was painted at, so a reader
 *  of one band (the Help Center's crops) can slice by the composition's own rects. `scale` maps
 *  the comp's coordinates onto the returned canvas's pixels. */
export interface PaintedPreview { url: string; comp: ReturnType<typeof computeComposition>; scale: number }

/** The page a preview's band is planned for (`io/share/glyph/planner.ts`): the picture as the export
 *  lays it out with these choices and words, before any code stands in it, at the width the band is
 *  built for. The Original builds its preview band at the High width, so its page is scaled to that.
 *  Null for a picture that reserves no code. */
export function previewSharePage(args: Pick<PaintPreviewArgs, 'state' | 'options' | 'words' | 'summary' | 'range'>): SharePage | null {
  const options = pictureOptions(args.state, args.options, args.words);
  const map = { aspect: mapPictureAspect(args.state.template, args.range), px: mapNativePx(args.state.template, args.range) };
  const page = sharePageOf(exportComposition(options, args.state, args.summary ?? EMPTY_SUMMARY, map, { limits: CANVAS_LIMITS }));
  if (!page) return null;
  const width = shareCodeBuildWidth(options.resolution);
  return page.width === width ? page : { width, rest: page.rest * width / page.width };
}

/** Interactive previews display pixels directly instead of synchronously encoding a PNG on every edit. */
export function paintPreview(args: PaintPreviewArgs): HTMLCanvasElement | null {
  return paintCanvasLayout(args)?.canvas ?? null;
}

export function paintPreviewLayout(args: PaintPreviewArgs): PaintedPreview | null {
  const painted = paintCanvasLayout(args);
  return painted ? { url: painted.canvas.toDataURL('image/png'), comp: painted.comp, scale: painted.scale } : null;
}

function paintCanvasLayout(args: PaintPreviewArgs): { canvas: HTMLCanvasElement; comp: ReturnType<typeof computeComposition>; scale: number } | null {
  const { summary, state, locale, baseMap, card3dAngles, codeImg } = args;
  const options = pictureOptions(state, args.options, args.words);
  const sum = summary ?? EMPTY_SUMMARY;
  const mapAspect = aspectOf(baseMap);
  // The code band's geometry is exact pixel math (moduleBaseFor of the composition width), so the
  // preview gets the true band rect for free, and codeImg is the real encoded band (identical to
  // the export for the standard/high presets — same session createdAt).
  const dropped = { card3d: card3dAngles.length === 0 };
  // The built code's own rows, which the layout reserves where they pass one ribbon.
  const codeRows = codeImg ? codeRowsOf(codeImg) : undefined;
  const mapPx = { w: baseMap.width, h: baseMap.height };
  const comp = layoutWithinDevice((limits) => exportComposition(options, state, sum, { aspect: mapAspect, px: mapPx }, { limits, dropped, codeRows }));

  // Footer dimensions must report the final export size. Presets fix their width, so the preview
  // composition already matches; Native is captured small for the preview, so compute its true
  // native composition size and show that instead.
  let footerDims: { w: number; h: number } | undefined;
  if (options.resolution === 'original') {
    const nativePx = mapNativePx(state.template, args.range);
    // The export composes the Original in tiles where one canvas cannot hold it, so its size does
    // not depend on this device's ceiling.
    const nativeComp = exportComposition(options, state, sum, { aspect: mapAspect, px: nativePx }, { limits: CANVAS_LIMITS, dropped, codeRows });
    footerDims = { w: nativeComp.width, h: nativeComp.height };
  }

  const scale = Math.min(1, PREVIEW_W / comp.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(comp.width * scale); canvas.height = Math.round(comp.height * scale);
  // The compositor copies these pixels immediately; avoid queuing thousands of thumbnail draws on the GPU.
  const ctx = canvas.getContext('2d', { willReadFrequently: true }); if (!ctx) return null;
  ctx.scale(scale, scale);
  paintComposition(ctx, comp, compositionAssets({
    options, state, summary: sum, baseMap, card3dAngles, codeImg: codeImg ?? null, footerDims, range: args.range ?? null,
    footerTokens: args.footerTokens ?? footerTokenValues(state, options, locale, sum),
    translate: (k, v) => translateFor(locale, k, v),
    brand: brandInfo(locale, options, args.brandLockup ?? null, args.site),
  }));
  return { canvas, comp, scale };
}
