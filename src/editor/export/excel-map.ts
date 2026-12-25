/** The terrain map a player builds from: the live map's heights, water and waterfalls on a sheet's
 *  grid, as an Excel workbook that imports back (`io/save/terrain-sheet.ts`) or a picture of the same
 *  grid. Both carry the map's title and description, badge and footer line as the share picture does,
 *  the load regions' labels, and the app's credit. */
import { translateFor } from '../../i18n/context';
import { joinList } from '../../i18n/locale-info';
import { badgesFor } from '../../io/export/layout/render';
import type { ExportOptions } from '../../io/export/types';
import type { MapProvenanceSummary } from '../../core/provenance/types';
import { downloadBlob } from '../../io/export/download';
import { mapFileName } from './map-file-name';
import { createExcelMap, excelMapRange, paintExcelMap, wholeMapFrame, type ExcelBoundaryMode, type ExcelMapCredit, type ExcelWords } from '../../io/export/run/excel-map';
import { exportText } from '../../io/export/review-text';
import { exportableState } from '../../io/export/exportable';
import { planetNaming } from '../planet/planet-names';
import { SUPPORTS_DOWNLOADS } from '../../platform/build/edition';
import { useEditorStore } from '../../state/store';
import { attributedNotes } from '../../state/map/notes-attribution';
import { heldWords } from '../review/held-words';
import { fileHeldBack } from './delivery/place-delivery';
import { tellMapDownload } from './delivery/map-download-notice';
import { DEFAULT_EXPORT_OPTIONS } from '../../io/export/options-store';
import type { ReviewIssue, ReviewResult, TextPart } from '../review/text-review';
import type { MapFrame } from '../../core/grid/map-chunks';
import type { GridState, MapNotes } from '../../core/model/types';
import type { Locale } from '../../core/model/locale';

export type { ExcelBoundaryMode } from '../../io/export/run/excel-map';

/** The choices the terrain map's controls hold. */
export interface ExcelMapChoices {
  /** Whether a range of the map is chosen; else the whole map, whatever the labels hold. */
  part: boolean;
  /** The first and last load region of the range, by the labels the map shows. */
  from: string;
  to: string;
  /** Inland water reads as land at its own height. */
  fillWater: boolean;
  boundaryMode: ExcelBoundaryMode;
}

/** What the sheet takes from the share picture's choices: its badge and its footer line, as the
 *  window holds them, with the footer's token values and the map's provenance. */
export interface ExcelPictureParts {
  options: Pick<ExportOptions, 'showBadge' | 'footer' | 'footerTemplate'>;
  footerValues: Readonly<Record<string, string>>;
  summary: MapProvenanceSummary | null;
}

interface ExcelExportRequest {
  choices: ExcelMapChoices;
  format: 'xlsx' | 'png';
  /** The words the window holds for the map; an image import's protected originals stand over them. */
  words: MapNotes;
  picture: ExcelPictureParts;
  /** The site the credit names. */
  site: string;
}

interface ExcelExportHooks {
  /** The check the share picture's words pass. */
  checkText: (parts: TextPart[]) => Promise<ReviewResult>;
  /** The responsibility notice; resolves whether it was confirmed. The sheet carries no share code. */
  confirmNotice: (carriesCode: boolean) => Promise<boolean>;
}

type ExcelExportOutcome = { status: 'held'; issue: ReviewIssue } | { status: 'done' } | { status: 'stopped' };

/** The sheet's own words in `locale`. */
const sheetWords = (locale: Locale): ExcelWords => ({
  title: translateFor(locale, 'export.excel_title'),
  info: translateFor(locale, 'export.excel_info_sheet'),
  legend: translateFor(locale, 'export.excel_legend'),
  land: translateFor(locale, 'export.excel_land'),
  water: translateFor(locale, 'mode.water'),
  waterfall: translateFor(locale, 'export.excel_waterfall'),
  beach: translateFor(locale, 'export.excel_beach'),
  boundary: translateFor(locale, 'export.excel_boundary'),
  boundaryLine: translateFor(locale, 'export.excel_boundary_mode'),
});

/** The sheet's credit in `locale`: `words` with an image import's originals standing over them, the
 *  badge and footer the picture would carry, and the app's line. */
function creditOf(
  map: GridState, words: MapNotes | null, { options, footerValues, summary }: ExcelPictureParts, site: string, locale: Locale,
): ExcelMapCredit {
  const notes = words ? attributedNotes(map, words) ?? {} : {};
  const badges = options.showBadge ? badgesFor(summary) : [];
  return {
    ...(notes.title ? { title: notes.title } : {}),
    ...(notes.description ? { description: notes.description } : {}),
    ...(badges.length
      ? { source: { label: joinList(locale, badges.map((badge) => translateFor(locale, badge.label))), kinds: badges.map((badge) => badge.kind) } }
      : {}),
    ...(options.footer ? { footer: { template: options.footerTemplate, values: footerValues } } : {}),
    credit: translateFor(locale, 'export.excel_credit', { site }),
  };
}

/** The part of `map` the choices' range covers, or the whole map; null for a label the map has no region for. */
export function excelMapFrame(map: GridState, choices: Pick<ExcelMapChoices, 'part' | 'from' | 'to'>): MapFrame | null {
  return choices.part ? excelMapRange(map.template, choices.from, choices.to) : wholeMapFrame(map.template);
}

/** Paints the terrain map of `map` onto `canvas` in `locale` with `words`, the words the window may
 *  show (null while they wait on their check); whether it painted. The map and the language are the
 *  caller's to hand in, so a surface repaints for the ones it holds. */
export function paintExcelPreview(canvas: HTMLCanvasElement, map: GridState, choices: ExcelMapChoices, { locale, words, picture, site }: {
  locale: Locale; words: MapNotes | null; picture: ExcelPictureParts; site: string;
}): boolean {
  const frame = excelMapFrame(map, choices);
  if (!frame) return false;
  return paintExcelMap(canvas, map, frame, { words: sheetWords(locale), credit: creditOf(map, words, picture, site, locale), ...choices });
}

/** Downloads the terrain map of the live map as a workbook or a PNG picture once its words passed the
 *  share picture's check and the notice was confirmed. Nothing is written in an edition without downloads. */
export async function exportExcelMap(request: ExcelExportRequest, hooks: ExcelExportHooks): Promise<ExcelExportOutcome> {
  if (!SUPPORTS_DOWNLOADS || fileHeldBack()) return { status: 'stopped' };
  const { gridState: map, locale } = useEditorStore.getState();
  const frame = map ? excelMapFrame(map, request.choices) : null;
  if (!map || !frame) return { status: 'stopped' };
  const credit = creditOf(map, request.words, request.picture, request.site, locale);
  const { footer, footerTemplate } = request.picture.options;
  const text = exportText({ ...DEFAULT_EXPORT_OPTIONS, title: credit.title ?? '', description: credit.description ?? '', footer, footerTemplate }, request.picture.footerValues);
  const issue = await heldWords(text, hooks.checkText);
  if (issue) return { status: 'held', issue };
  let file: Blob | null;
  if (request.format === 'xlsx') {
    file = createExcelMap(exportableState(map, planetNaming(locale)), frame, { words: sheetWords(locale), credit, ...request.choices });
  } else {
    const canvas = document.createElement('canvas');
    file = paintExcelMap(canvas, map, frame, { words: sheetWords(locale), credit, ...request.choices })
      ? await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      : null;
  }
  if (!file) throw new Error('The terrain map could not be encoded');
  if (!await hooks.confirmNotice(false)) return { status: 'stopped' };
  downloadBlob(file, mapFileName(map, { kind: request.format === 'xlsx' ? 'workbook' : 'terrain-picture' }, locale));
  tellMapDownload('');
  return { status: 'done' };
}
