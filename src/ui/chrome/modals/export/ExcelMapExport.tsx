import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { GridState } from '../../../../core/model/types';
import { useT } from '../../../../i18n/context';
import { excelMapRange, exportExcelMap, paintExcelMap, type ExcelBoundaryMode, type ExcelWords } from '../../../../io/export/excel-map';
import { downloadBlob, exportFileName, safeName } from '../../../../io/export/download';
import { afterPaint } from '../../../../platform/async/after-paint';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';
import { ActionButton } from '../../../primitives/ActionButton';
import { SegmentedControl } from '../../../primitives/SegmentedControl';
import { TextField } from '../../../primitives/TextField';
import { Switch } from '../../../primitives/Switch';
import { usePanZoom } from '../../../primitives/use-pan-zoom';
import { PanZoomResetHint, stageOutline } from '../../../primitives/pan-zoom-stage';
import { useEffectEvent } from '../../../primitives/use-effect-event';
import { radii } from '../../../design/styles';
import { capStyle } from './ExportControls';

const BOUNDARY_OPTIONS: readonly ExcelBoundaryMode[] = ['none', 'grid', 'grid-dash', 'dash'];

export function useExcelMapExport(state: GridState | null | undefined, active: boolean) {
  const t = useT();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [fillWater, setFillWater] = useState(false);
  const [boundaryMode, setBoundaryMode] = useState<ExcelBoundaryMode>('grid');
  const [busy, setBusy] = useState<'png' | 'xlsx' | null>(null);
  const [failed, setFailed] = useState(false);
  const [previewReady, setPreviewReady] = useState(false);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const pz = usePanZoom();

  const template = state?.template;
  const range = useMemo(() => template && active ? excelMapRange(template, from, to) : null, [template, active, from, to]);
  const resetView = useEffectEvent(pz.reset);
  useEffect(() => { resetView(); }, [range]);
  const words = useMemo<ExcelWords>(() => ({
    title: t('export.excel_title'),
    legend: t('export.excel_legend'),
    land: t('export.excel_land'),
    water: t('mode.water'),
    waterfall: t('export.excel_waterfall'),
    beach: t('export.excel_beach'),
    boundary: t('export.excel_boundary'),
    boundaryLine: t('export.excel_boundary_mode'),
  }), [t]);

  const previewRef = useCallback((node: HTMLCanvasElement | null) => {
    canvas.current = node;
    if (!node || !state || !range) return;
    try {
      setPreviewReady(paintExcelMap(node, state, range, words, { fillWater, boundaryMode }));
    } catch {
      setPreviewReady(false);
      setFailed(true);
    }
  }, [state, range, words, fillWater, boundaryMode]);

  async function download(format: 'png' | 'xlsx') {
    if (!state || !range || busy) return;
    setFailed(false);
    setBusy(format);
    try {
      if (format === 'xlsx') {
        await afterPaint();
        exportExcelMap(state, range, words, { fillWater, boundaryMode });
      } else {
        const image = canvas.current;
        const blob = image && await new Promise<Blob | null>(resolve => image.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('Terrain image encoding failed');
        downloadBlob(blob, exportFileName([safeName(state.template.name.en), 'terrain'], 'png'));
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  }

  const fields = [
    { label: t('export.excel_from'), value: from, change: setFrom, placeholder: 'A1' },
    { label: t('export.excel_to'), value: to, change: setTo, placeholder: 'B2' },
  ];
  return {
    controls: (
      <section aria-label={words.title} style={{ display: 'grid', gap: 8, marginTop: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {fields.map(({ label, value, change, placeholder }) => (
            <div key={placeholder} style={{ display: 'grid', gap: 4, ...roleFont('note') }}>
              <span>{label}</span>
              <TextField label={label} value={value} onChange={change} placeholder={placeholder} maxLength={8}
                style={{ width: 100 }} disabled={!!busy} danger={!range} aria-invalid={!range} />
            </div>
          ))}
        </div>
        <div style={{ ...roleFont('note'), color: skin.muted }}>{t('export.excel_range')}</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span style={roleFont('label')}>{t('export.excel_fill_water')}</span>
          <Switch label={t('export.excel_fill_water')} on={fillWater} disabled={!!busy}
            onClick={() => setFillWater(value => !value)} />
        </div>
        <div role="group" aria-label={words.boundaryLine} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={capStyle}>{words.boundaryLine}</div>
          <SegmentedControl wrapLabels idPrefix="excel-boundary" value={boundaryMode} options={BOUNDARY_OPTIONS}
            render={mode => t(`export.excel_boundary_${mode === 'grid-dash' ? 'grid_dash' : mode}`)}
            unavailable={() => !!busy} onChange={setBoundaryMode} />
        </div>
        {!range && <div role="alert">{t('export.excel_invalid')}</div>}
        {failed && <div role="alert">{t('export.excel_failed')}</div>}
      </section>
    ),
    preview: (
      <div {...(range && previewReady ? pz.stageProps : {})}
        style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'hidden', background: skin.inset,
          borderRadius: radii.lg, ...(range && previewReady ? pz.stageProps.style : {}) }}>
        <div style={{ position: 'absolute', inset: 0, ...pz.viewStyle }}>
          <canvas ref={previewRef} role="img" aria-label={words.title} hidden={!range || !previewReady}
            style={{ width: '100%', height: '100%', objectFit: 'contain', userSelect: 'none' }} />
        </div>
        <PanZoomResetHint show={pz.showResetHint} label={t('export.preview_reset_hint')} />
        <div style={stageOutline} aria-hidden />
      </div>
    ),
    actions: (
      <>
        <ActionButton appearance="primary" disabled={!range || !previewReady || !!busy} busy={busy === 'png'} onClick={() => void download('png')}>
          {t('export.btn_export')}
        </ActionButton>
        <ActionButton appearance="secondary" disabled={!range || !!busy} busy={busy === 'xlsx'} onClick={() => void download('xlsx')}>
          {t('export.excel_button')}
        </ActionButton>
      </>
    ),
  };
}
