import { useCallback, useEffect, useMemo, useState } from 'react';
import { settleMapTitle } from './use-attribution';
import type { GridState, MapNotes } from '../../../../core/model/types';
import { useLocale, useT } from '../../../../i18n/context';
import { excelMapFrame, exportExcelMap, paintExcelPreview, type ExcelBoundaryMode, type ExcelMapChoices, type ExcelPictureParts } from '../../../../editor/export/excel-map';
import type { ReviewIssue, ReviewResult, TextPart } from '../../../../editor/review/text-review';
import { afterPaint } from '../../../../platform/async/after-paint';
import { useEditorStore } from '../../../../state/store';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { useMapDerived } from '../../../session/readings/use-map-derived';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { SegmentedControl } from '../../../primitives/controls/SegmentedControl';
import { Switch } from '../../../primitives/controls/Switch';
import { usePanZoom } from '../../../primitives/media/use-pan-zoom';
import { PanZoomResetHint, stageOutline } from '../../../primitives/media/pan-zoom-stage';
import { useEffectEvent } from '../../../primitives/render/use-effect-event';
import { radii } from '../../../design/styles';
import { capStyle, exportPiece, Label, Row } from './ExportControls';

const BOUNDARY_OPTIONS: readonly ExcelBoundaryMode[] = ['none', 'grid', 'grid-dash', 'dash'];
const BOUNDARY_LABEL_KEYS = {
  none: 'export.excel_boundary_none',
  grid: 'export.excel_boundary_grid',
  'grid-dash': 'export.excel_boundary_grid_dash',
  dash: 'export.excel_boundary_dash',
} as const;

/** What the terrain map takes from its window: the map's words as held and as the preview may show
 *  them, the picture's badge and footer choices, the site its credit names, the words' check, the
 *  responsibility notice, and where a held check's issue goes. */
interface ExcelWindow {
  words: MapNotes;
  shownWords: MapNotes | null;
  picture: ExcelPictureParts;
  site: string;
  checkText: (parts: TextPart[]) => Promise<ReviewResult>;
  confirmNotice: (carriesCode: boolean) => Promise<boolean>;
  onHeld: (issue: ReviewIssue) => void;
}

/** The terrain map's controls under the window's range, preview and footer buttons over one set of choices. */
export function useExcelMapExport(state: GridState | null | undefined, active: boolean, shell: ExcelWindow) {
  const t = useT();
  const locale = useLocale();
  const { part, from, to } = useEditorStore((s) => s.shareRange);
  const [fillWater, setFillWater] = useState(false);
  const [boundaryMode, setBoundaryMode] = useState<ExcelBoundaryMode>('grid');
  const [busy, setBusy] = useState<'png' | 'xlsx' | null>(null);
  const [failed, setFailed] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const pz = usePanZoom();

  const choices = useMemo<ExcelMapChoices>(() => ({ part, from, to, fillWater, boundaryMode }), [part, from, to, fillWater, boundaryMode]);
  const range = useMemo(() => (state && active ? excelMapFrame(state, choices) : null), [state, active, choices]);
  const resetView = useEffectEvent(pz.reset);
  useEffect(() => { resetView(); }, [range]);

  // The map is edited in place, so the painter follows its revision; a new painter is a new ref
  // callback, which React runs on the canvas that stands.
  const paint = useMapDerived(
    () => (state && range
      ? (node: HTMLCanvasElement) => paintExcelPreview(node, state, choices, { locale, words: shell.shownWords, picture: shell.picture, site: shell.site })
      : null),
    [state, range, choices, locale, shell.shownWords, shell.picture, shell.site],
    { listening: active, timing: 'frame' },
  );
  const previewRef = useCallback((node: HTMLCanvasElement | null) => {
    if (!node || !paint) return;
    try {
      setPreviewReady(paint(node));
    } catch {
      setPreviewReady(false);
      setFailed(true);
    }
  }, [paint]);

  async function download(format: 'png' | 'xlsx') {
    if (!range || busy) return;
    settleMapTitle();
    setFailed(false);
    setBusy(format);
    try {
      await afterPaint();
      const outcome = await exportExcelMap({ choices, format, words: shell.words, picture: shell.picture, site: shell.site },
        { checkText: shell.checkText, confirmNotice: shell.confirmNotice });
      if (outcome.status === 'held') shell.onHeld(outcome.issue);
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  return {
    /** Whether the range chosen names no load regions of the map, which the window's range fields say. */
    rangeInvalid: !range,
    /** Whether a file is being made, which holds the range as it stands. */
    busy: !!busy,
    controls: (
      <section {...helpTargetAttr('share', 'share-terrain')} aria-label={t('export.excel_title')} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div role="group" aria-label={t('export.excel_boundary_mode')} {...exportPiece('boundary')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={capStyle}>{t('export.excel_boundary_mode')}</div>
          <SegmentedControl wrapLabels idPrefix="excel-boundary" value={boundaryMode} options={BOUNDARY_OPTIONS}
            render={(mode) => t(BOUNDARY_LABEL_KEYS[mode])} unavailable={() => !!busy} onChange={setBoundaryMode} />
        </div>
        <div {...exportPiece('water')}>
          <Row>
            <Label text={t('export.excel_fill_water')} help={t('export.excel_fill_water_help')} />
            <Switch label={t('export.excel_fill_water')} on={fillWater} disabled={!!busy} onClick={() => setFillWater((value) => !value)} />
          </Row>
        </div>
        {failed && <div role="alert" style={{ ...roleFont('note'), color: skin.ink, lineHeight: 1.4 }}>{t('export.excel_failed')}</div>}
      </section>
    ),
    preview: (
      <div {...(range && previewReady ? pz.stageProps : {})}
        style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', background: skin.inset,
          borderRadius: radii.lg, ...(range && previewReady ? pz.stageProps.style : {}) }}>
        <div style={{ position: 'absolute', inset: 0, ...pz.viewStyle }}>
          <canvas ref={previewRef} role="img" aria-label={t('export.excel_title')} hidden={!range || !previewReady}
            style={{ width: '100%', height: '100%', objectFit: 'contain', userSelect: 'none' }} />
        </div>
        <PanZoomResetHint show={pz.showResetHint} label={t('export.preview_reset_hint')} />
        <div style={stageOutline} aria-hidden />
      </div>
    ),
    /** The picture's export, a step aside from the workbook's. */
    secondary: (
      <ActionButton appearance="secondary" {...exportPiece('workbook-picture')} style={{ flex: 1 }} disabled={!range || !previewReady || !!busy} busy={busy === 'png'} onClick={() => void download('png')}>
        {t('export.btn_export')}
      </ActionButton>
    ),
    primary: (
      <ActionButton appearance="primary" {...exportPiece('workbook')} disabled={!range || !!busy} busy={busy === 'xlsx'} onClick={() => void download('xlsx')}>
        {t('export.excel_button')}
      </ActionButton>
    ),
  };
}
