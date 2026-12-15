import { useEffect, useMemo, useRef, useState } from 'react';
import type { BeadDesign, BeadMaterial, BeadPlan } from '../../../../core/model/bead-design';
import { PLANET_MAX_CELLS } from '../../../../core/model/planet';
import type { MacroCoord } from '../../../../core/model/types';
import { SUPPORTS_JSON_FILES, SUPPORTS_PICTURE_DOWNLOAD } from '../../../../platform/build/edition';
import {
  beadPlacementOrigin, beadPlanetBounds, captureBeadMap, decodeBeadImage, exportBeadPlan, exportBeadPNG,
  makeBeadChart, MAX_BEAD_IMAGE_BYTES, placeBeadChart, saveBeadPlan, suggestBeadPlacement,
  type BeadMapPhoto, type BeadSourceImage,
} from '../../../../editor/session/bead-art';
import { MAX_BEAD_PLAN_NAME } from '../../../../io/bead-facts';
import { localizedName, useLocale, useT } from '../../../../i18n/context';
import { useEditorStore } from '../../../../state/store';
import { getCatalogItem } from '../../../../state/catalog';
import { nextMacrotask } from '../../../../platform/async/abort';
import type { BeadBackground, BeadFit, SourceRect } from '../../../../tools/generation/stencil';
import { declaredColorPalette } from '../../../../tools/generation/facts';
import { rgbHex } from '../../../../view/shared/bead-chart';
import { useMapRevision } from '../../../session/use-map-revision';
import { radii } from '../../../design/styles';
import { roleFont } from '../../../design/text-weight';
import { DANGER_INK, OVERLAY_DIM, plateShapeEdge } from '../../../design/tokens';
import { skin, windowChip, windowInset } from '../../../design/window-skin';
import { ActionButton } from '../../../primitives/ActionButton';
import { CloseIcon, ExportFileIcon, GridIcon, SaveBlueprintIcon, SwapIcon, WarningIcon } from '../../../primitives/line-glyphs';
import { ModalShell, useModalEntered } from '../../../primitives/ModalShell';
import { Pill } from '../../../primitives/Pill';
import { SegmentedControl } from '../../../primitives/SegmentedControl';
import { Spinner } from '../../../primitives/Spinner';
import { StepSlider } from '../../../primitives/StepSlider';
import { Switch } from '../../../primitives/Switch';
import { TextField } from '../../../primitives/TextField';
import { stageOutline } from '../../../primitives/pan-zoom-stage';
import { WindowBody, WindowFooter, WindowHeader, windowFrame } from '../../../primitives/Window';
import { useFilePick } from '../../../primitives/use-file-pick';
import { ImportDropZone } from '../../../chrome/modals/import/ImportDropZone';
import { GlyphIcon } from '../../GlyphIcon';
import { GLYPHS } from '../../frame';
import { SWATCH_FACE, SwatchTile } from '../SwatchTile';
import { BeadCanvas, BeadSource } from './BeadCanvas';
import { beadCopy } from '../../../../i18n/terms/bead-art';
import { useWindow } from '../../../chrome/modals/use-window';
import { BeadMapPreview } from './BeadMapPreview';
import './bead-window.css';

const SIZE_MODES = ['custom', 'planet'] as const;
const FIT_MODES = ['contain', 'cover', 'manual'] as const;
const BACKGROUNDS = ['transparent', 'auto', 'white'] as const;
const PREVIEWS = ['chart', 'map'] as const;
const fieldLabel = { ...roleFont('label'), color: skin.ink };
const sectionLabel = { ...roleFont('subhead'), color: skin.muted };
const note = { ...roleFont('note'), color: skin.muted };
const workspaceSkin = {
  color: skin.plateInk, '--bead-checker': skin.line, '--bead-ink': skin.ink, '--bead-plate': skin.plate, '--bead-crop-shade': OVERLAY_DIM,
};
const cellNumber = (value: string, max: number) => /^\d+$/.test(value) && Number(value) > 0 && Number(value) <= max ? Number(value) : null;

type BeadJob = 'upload' | 'generate' | 'preview' | 'apply' | 'download';

interface Draft {
  design: BeadDesign;
  settings: string;
  suggestedOrigin: MacroCoord | null;
  /** Each edit only records the one material it replaced. */
  history: readonly { index: number; previous: BeadMaterial | null }[];
}

export function BeadWindow() {
  const { open, close } = useWindow('beadArt');
  const request = useEditorStore((s) => s.beadEditor);
  const { entered, onEntered } = useModalEntered(open, request?.session);
  return (
    <ModalShell helpTarget={{ page: 'generate' }} open={open} onClose={close} onEntered={onEntered}
      size="panel" width={1020} cardStyle={windowFrame} ariaLabel={beadCopy.title} testId="bead-window">
      {request && <BeadEditor key={request.session} session={request.session} entered={entered} onClose={close} initial={request.plan} />}
    </ModalShell>
  );
}

function BeadEditor({ session, entered, onClose, initial }: {
  session: number; entered: boolean; onClose: () => void; initial: BeadPlan | null;
}) {
  const t = useT();
  const locale = useLocale();
  const map = useEditorStore((s) => s.gridState);
  const locks = useEditorStore((s) => s.gridState?.lockedLayers);
  const revision = useMapRevision();
  const planet = beadPlanetBounds(map);
  const palette = useMemo(() => declaredColorPalette('roads'), []);
  const [source, setSource] = useState<BeadSourceImage | null>(null);
  const [name, setName] = useState(initial?.name ?? '');
  const editingId = useRef(initial?.id ?? null);
  const [sizeMode, setSizeMode] = useState<'custom' | 'planet'>('custom');
  const [wide, setWide] = useState(String(initial?.design.width ?? 32));
  const [high, setHigh] = useState(String(initial?.design.height ?? 32));
  const [lockedRatio, setLockedRatio] = useState<number | null>(null);
  const [movedOrigin, setMovedOrigin] = useState<{ at: MacroCoord; map: typeof map } | null>(null);
  const [fit, setFit] = useState<BeadFit>('contain');
  const [crop, setCrop] = useState<SourceRect | null>(null);
  const [background, setBackground] = useState<BeadBackground>('transparent');
  const [contrast, setContrast] = useState(100);
  const [dither, setDither] = useState(false);
  const [grid, setGrid] = useState(true);
  const [brush, setBrush] = useState<BeadMaterial | null | undefined>();
  const [draft, setDraft] = useState<Draft | null>(() => {
    if (!initial) return null;
    const { design } = initial;
    const suggestedOrigin = suggestBeadPlacement(map, design);
    return { design, settings: JSON.stringify([design.width, design.height, 'contain', null, 'transparent', 100, false]), suggestedOrigin, history: [] };
  });
  const [tab, setTab] = useState<'chart' | 'map'>('chart');
  const [photo, setPhoto] = useState<BeadMapPhoto | null>(null);
  const [result, setResult] = useState<{ placed: number; skipped: number } | null>(null);
  const [job, setJob] = useState<BeadJob | null>(null);
  const working = job !== null;
  const [error, setError] = useState<'upload' | 'large' | 'design' | 'map' | 'export' | null>(null);
  const sourceCanvas = useRef<HTMLCanvasElement>(null);
  const work = useRef(0);
  // Work from a closed dialog cannot replace the next run's image or preview.
  useEffect(() => () => { work.current++; }, []);

  const width = sizeMode === 'planet' ? planet?.width ?? null : cellNumber(wide, PLANET_MAX_CELLS);
  const height = sizeMode === 'planet' ? planet?.height ?? null : cellNumber(high, PLANET_MAX_CELLS);
  const size = width && height ? { width, height } : null;
  const settings = JSON.stringify([width, height, fit, fit === 'manual' ? crop : null, background, contrast, dither]);
  const current = draft?.settings === settings ? draft.design : null;
  const origin = beadPlacementOrigin(map, current, planet, {
    suggested: draft?.suggestedOrigin ?? null,
    ...(movedOrigin?.map === map && movedOrigin ? { moved: movedOrigin.at } : null),
    wholePlanet: sizeMode === 'planet',
  });
  const ready = !!origin && !!map && !working;
  const mapPhoto = tab === 'map' ? photo : null;
  const placement = result ?? (mapPhoto && mapPhoto.origin.x === origin?.x && mapPhoto.origin.y === origin?.y ? mapPhoto : null);
  const stats = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of draft?.design.cells ?? []) if (entry) counts.set(entry.catalogId, (counts.get(entry.catalogId) ?? 0) + 1);
    return { counts, total: [...counts.values()].reduce((sum, count) => sum + count, 0) };
  }, [draft?.design]);
  // A changed map or design invalidates both images; a drag reuses the base image until it lands.
  useEffect(() => { setPhoto(null); }, [map, revision, locks, current]);

  async function perform<T>(
    action: BeadJob, task: (isCurrent: () => boolean) => T | Promise<T>, failed: NonNullable<typeof error>, accept?: (value: T) => void,
  ) {
    const id = ++work.current;
    // The dialog may still be animating out when a decode or download finishes.
    const isCurrent = () => {
      const state = useEditorStore.getState();
      return id === work.current && state.modals.beadArt && state.beadEditor?.session === session;
    };
    setJob(action);
    setError(null);
    try {
      await nextMacrotask();
      if (!isCurrent()) return;
      const value = await task(isCurrent);
      if (isCurrent()) accept?.(value);
    } catch {
      if (isCurrent()) setError(failed);
    } finally {
      if (isCurrent()) setJob(null);
    }
  }

  const takeImage = (picked: File) => {
    if (picked.size > MAX_BEAD_IMAGE_BYTES) { setError('large'); return; }
    void perform('upload', () => decodeBeadImage(picked), 'upload', (image) => {
      setSource(image);
      // Use the image's name as a starting point without overwriting a name already entered.
      setName((previous) => previous.trim() ? previous : image.name.replace(/\.[^.]+$/, '').trim().slice(0, MAX_BEAD_PLAN_NAME));
      setDraft(null);
      setMovedOrigin(null);
      setResult(null);
      setCrop(null);
      setTab('chart');
    });
  };
  const file = useFilePick({ accept: 'image/*', onFile: takeImage });

  const changeWidth = (value: string) => {
    setWide(value);
    const valid = cellNumber(value, PLANET_MAX_CELLS);
    if (lockedRatio !== null && valid) setHigh(String(Math.max(1, Math.round(valid / lockedRatio))));
  };
  const changeHeight = (value: string) => {
    setHigh(value);
    const valid = cellNumber(value, PLANET_MAX_CELLS);
    if (lockedRatio !== null && valid) setWide(String(Math.max(1, Math.round(valid * lockedRatio))));
  };

  const generate = () => {
    if (!source || !size || (fit === 'manual' && !crop)) return;
    void perform('generate', () => {
      const design = makeBeadChart(sourceCanvas.current, source, size, palette, { fit, crop, background, contrast: contrast / 100, dither });
      const suggestedOrigin = sizeMode === 'custom' ? suggestBeadPlacement(map, size) : null;
      return { design, settings, suggestedOrigin, history: [] };
    }, 'design', (next) => { setDraft(next); setTab('chart'); setResult(null); });
  };

  const paint = (index: number) => {
    if (!current || brush === undefined || working) return;
    setDraft((previous) => {
      if (!previous || previous.design.cells[index] === brush) return previous;
      const cells = [...previous.design.cells];
      const history = [...previous.history, { index, previous: cells[index] ?? null }];
      cells[index] = brush;
      return { ...previous, design: { ...previous.design, cells }, history };
    });
    setResult(null);
  };
  const undo = () => {
    setDraft((previous) => {
      const entry = previous?.history[previous.history.length - 1];
      if (!previous || !entry) return previous;
      const cells = [...previous.design.cells];
      cells[entry.index] = entry.previous;
      return { ...previous, design: { ...previous.design, cells }, history: previous.history.slice(0, -1) };
    });
    setResult(null);
  };

  const mapAction = (preview: boolean, at = origin) => {
    if (!current || !at || !ready) return;
    if (preview) {
      void perform('preview', () => captureBeadMap(map, current, at, revision, photo?.base), 'map', (next) => {
        setPhoto(next);
        setTab('map');
      });
    } else {
      void perform('apply', () => placeBeadChart(map, current, at), 'map', (next) => {
        setPhoto(null);
        setResult(next);
        setTab('chart');
      });
    }
  };

  const moveOnMap = (at: MacroCoord) => {
    if (!ready || !map || (at.x === origin?.x && at.y === origin?.y)) return;
    setMovedOrigin({ at, map });
    setResult(null);
    mapAction(true, at);
  };

  const download = () => {
    if (!current) return;
    void perform('download', (isCurrent) => exportBeadPNG(current, grid, planName, isCurrent), 'export');
  };

  const save = () => {
    if (!current) return;
    const id = saveBeadPlan(editingId.current, planName, current);
    if (id) editingId.current = id;
  };

  const errorText = error && {
    upload: beadCopy.bad_image, large: beadCopy.image_limit(MAX_BEAD_IMAGE_BYTES / 1024 / 1024),
    design: beadCopy.design_error, map: beadCopy.map_error, export: t('toast.export_image_failed'),
  }[error];
  const materialName = (entry: BeadMaterial) => {
    const item = getCatalogItem(entry.catalogId);
    return item ? localizedName(item.name, locale) : entry.catalogId;
  };
  const fitLabel = { contain: beadCopy.contain, cover: beadCopy.cover, manual: beadCopy.manual };
  const backgroundLabel = { transparent: beadCopy.transparent, auto: beadCopy.auto_background, white: beadCopy.white_background };
  const backgroundShort = { ...backgroundLabel, auto: beadCopy.auto_short, white: beadCopy.white_short };
  const buildLabel = draft ? beadCopy.rebuild : beadCopy.build;
  const planName = name.trim() || beadCopy.unnamed_plan;
  const canBuild = !!source && !!size && (fit !== 'manual' || !!crop) && palette.length > 0;
  const canLay = ready && !!current && stats.total > 0;
  const status = errorText || (draft && !current ? beadCopy.stale : draft && !origin ? beadCopy.no_room : placement ? beadCopy.placed(placement) : null);

  return (
    <>
      <WindowHeader title={beadCopy.title} reserve close={{ label: t('hint.close'), onPress: onClose }} style={{ marginBottom: 14 }} />
      <WindowBody>
        <div className="bead-workspace" style={workspaceSkin}>
          <fieldset className="bead-settings" disabled={working} aria-label={beadCopy.build}>
            <input {...file.input} data-testid="bead-file" />
            <div className="bead-number">
              <span style={sectionLabel}>{beadCopy.plan_name}</span>
              <TextField label={beadCopy.plan_name} value={name} onChange={setName} maxLength={MAX_BEAD_PLAN_NAME}
                placeholder={beadCopy.unnamed_plan} disabled={working} />
            </div>
            <div className="bead-setting">
              <div className="bead-row">
                <span style={sectionLabel}>{beadCopy.source}</span>
                {source && <Pill onClick={file.pick} disabled={working} aria-label={t('generate.import_change')} title={t('generate.import_change')}>
                  <SwapIcon size={16} />{t('generate.import_change')}
                </Pill>}
              </div>
              {source ? <>
                <div className="bead-source-stage" style={windowInset}>
                  <BeadSource source={source} size={size} fit={fit} crop={crop} onCrop={setCrop} disabled={working} canvasRef={sourceCanvas} />
                  {job === 'upload' && <span className="bead-stage-busy" role="status"><Spinner size={20} />{beadCopy.working}</span>}
                </div>
                {fit === 'manual' && <div className="bead-row">
                  <span style={note}>{crop ? beadCopy.crop_size(crop.width, crop.height) : beadCopy.crop_draw}</span>
                  {crop && <Pill disabled={working} onClick={() => setCrop(null)}>{beadCopy.crop_reset}</Pill>}
                </div>}
                <div className="bead-row bead-file" style={note}><span title={source.name}>{source.name}</span><span>{source.width} × {source.height}</span></div>
              </> : (
                <ImportDropZone busy={job === 'upload'} label={beadCopy.drop}
                  {...(!working ? { onClick: file.pick, onFiles: ([first]) => { if (first) takeImage(first); } } : {})} />
              )}
            </div>
            {initial && !source ? <div className="bead-setting">
              <span style={sectionLabel}>{t('export.sec_size')}</span>
              <output className="bead-size-reading" style={windowChip()}>{initial.design.width} × {initial.design.height}</output>
            </div> : <>
            <div className="bead-setting">
              <span style={sectionLabel}>{t('export.sec_size')}</span>
              <SegmentedControl idPrefix="bead-size" options={SIZE_MODES} value={sizeMode} onChange={(mode) => { setSizeMode(mode); setMovedOrigin(null); }}
                render={(mode) => mode === 'custom' ? beadCopy.custom_size : t('generate.scope_all')} unavailable={() => working} />
              {sizeMode === 'custom' ? <>
                <div className="bead-pair">
                  <BeadNumber label={beadCopy.width} value={wide} max={PLANET_MAX_CELLS} onChange={changeWidth} disabled={working} />
                  <BeadNumber label={beadCopy.height} value={high} max={PLANET_MAX_CELLS} onChange={changeHeight} disabled={working} />
                </div>
                <div className="bead-row">
                  <span style={fieldLabel}>{beadCopy.lock_ratio}</span>
                  <Switch label={beadCopy.lock_ratio} on={lockedRatio !== null} disabled={working || (!size && lockedRatio === null)}
                    onClick={() => setLockedRatio(lockedRatio === null && size ? size.width / size.height : null)} />
                </div>
              </> : size && <output className="bead-size-reading" style={windowChip()}>{size.width} × {size.height}</output>}
            </div>
            <div className="bead-setting">
              <span style={sectionLabel}>{beadCopy.fit}</span>
              <SegmentedControl idPrefix="bead-fit" options={FIT_MODES} value={fit} onChange={setFit}
                render={(mode) => fitLabel[mode]} unavailable={() => working} />
              {fit === 'manual' && crop && <span style={note}>{beadCopy.crop_resize}</span>}
            </div>
            <div className="bead-setting">
              <span style={sectionLabel}>{beadCopy.background}</span>
              <SegmentedControl idPrefix="bead-background" options={BACKGROUNDS} value={background} onChange={setBackground}
                label={(mode) => backgroundLabel[mode]} render={(mode) => backgroundShort[mode]} unavailable={() => working} />
            </div>
            <div className="bead-setting bead-tones" style={windowInset}>
              <div className="bead-row" style={fieldLabel}><span>{t('generate.contrast')}</span><span>{contrast}%</span></div>
              <div>
                <StepSlider label={t('generate.contrast')} stops={201} value={contrast} valueText={`${contrast}%`} mark={100} tickEvery={20}
                  onPick={(step) => { if (!working) setContrast(step); }} />
              </div>
              <div className="bead-row">
                <span style={fieldLabel}>{beadCopy.dither}</span>
                <Switch label={beadCopy.dither} on={dither} onClick={() => setDither(!dither)} disabled={working} />
              </div>
            </div>
            </>}
          </fieldset>

          <section className="bead-result">
            <div className="bead-preview-head">
              <SegmentedControl idPrefix="bead-preview" options={PREVIEWS} value={mapPhoto ? 'map' : 'chart'}
                render={(mode) => mode === 'map' ? beadCopy.map_preview : beadCopy.chart}
                unavailable={(mode) => working || (mode === 'map' && !canLay)}
                onChange={(mode) => {
                  if (mode === 'chart' || (photo && placement)) setTab(mode);
                  else mapAction(true);
                }} />
              {draft && <span className="bead-size-reading" style={windowChip()}>{draft.design.width} × {draft.design.height}</span>}
            </div>
            <div className="bead-preview" style={windowInset} aria-busy={job === 'preview'}>
              {mapPhoto && current && map && origin
                ? <BeadMapPreview photo={mapPhoto} design={current} map={map.template} origin={origin} disabled={working} onMove={moveOnMap} /> : draft
                ? <BeadCanvas design={draft.design} grid={grid} entered={entered} onPaint={paint} />
                : <div className="bead-empty" style={note}>
                  <span className="bead-empty-icon" style={{ background: skin.plate, color: skin.ink }}><GridIcon size={30} /></span>
                  <p>{beadCopy.empty}</p>
                </div>}
              {job === 'preview' && <span className="bead-stage-busy" role="status" style={{ ...windowChip(), ...fieldLabel }}>
                <Spinner size={20} />{beadCopy.working}
              </span>}
              <span aria-hidden style={stageOutline} />
            </div>
            {mapPhoto && <span style={note}>{beadCopy.move_design}</span>}
            {draft && <>
              <div className="bead-row bead-chart-tools">
                <div className="bead-inline" style={fieldLabel}>
                  <Switch on={grid} onClick={() => setGrid(!grid)} label={t('modal.settings_grid')} disabled={working} />
                  <span>{t('modal.settings_grid')}</span>
                </div>
                <Pill disabled={!current || !draft.history.length || working} onClick={undo}>
                  <GlyphIcon glyph={GLYPHS.undo} size={16} />{t('a11y.undo')}
                </Pill>
                {current && source && <Pill busy={job === 'generate'} disabled={working && job !== 'generate'}
                  aria-label={buildLabel} onClick={generate}>{buildLabel}</Pill>}
              </div>
              <div className="bead-materials" style={windowInset}>
                <div className="bead-row"><strong style={roleFont('subhead')}>{beadCopy.materials(palette.length)}</strong>
                  <span style={windowChip('inset')}>{t('units.cells', { n: stats.total })}</span>
                </div>
                <div className="bead-swatches">
                  <SwatchTile active={brush === null} aria-label={beadCopy.skip} title={beadCopy.skip} disabled={working} onClick={() => setBrush(null)}>
                    <span className="bead-erase" style={{ ...SWATCH_FACE, background: skin.inset, color: skin.ink }}><CloseIcon size={18} /></span>
                  </SwatchTile>
                  {palette.map((entry) => {
                    const name = materialName(entry), count = stats.counts.get(entry.catalogId) ?? 0;
                    return <SwatchTile key={entry.catalogId} active={brush?.catalogId === entry.catalogId} disabled={working}
                      aria-label={`${name} · ${count}`} title={`${name} · ${count}`} onClick={() => setBrush(entry)}>
                      <span style={{ ...SWATCH_FACE, background: rgbHex(entry.rgb), boxShadow: plateShapeEdge() }} />
                    </SwatchTile>;
                  })}
                </div>
                <ul className="bead-counts" style={note}>
                  {palette.filter((entry) => stats.counts.has(entry.catalogId)).map((entry) => (
                    <li key={entry.catalogId}>
                      <span aria-hidden style={{ backgroundColor: rgbHex(entry.rgb), borderRadius: radii.sm }} />
                      {materialName(entry)}<b>{stats.counts.get(entry.catalogId)}</b>
                    </li>
                  ))}
                </ul>
              </div>
            </>}
          </section>
        </div>
      </WindowBody>
      <WindowFooter style={{ marginTop: 12, paddingTop: 12, borderTop: `1px solid ${skin.line}` }}
        lead={status && <div className="bead-inline" role={errorText ? 'alert' : 'status'} style={{ ...note, color: errorText ? DANGER_INK : skin.muted }}>
          {errorText && <WarningIcon size={17} />}{status}
        </div>}
        tertiary={draft && <div className="bead-file-actions">
          <Pill disabled={!current || working} onClick={save}>
            <SaveBlueprintIcon size={16} />{beadCopy.save_plan}
          </Pill>
          {SUPPORTS_JSON_FILES && <Pill disabled={!current || working} onClick={() => { if (current) exportBeadPlan(current, planName); }}>
            <ExportFileIcon size={16} />{beadCopy.export_plan}
          </Pill>}
          {SUPPORTS_PICTURE_DOWNLOAD && <Pill busy={job === 'download'} disabled={!current || working} aria-label={beadCopy.save_png} onClick={download}>
            <ExportFileIcon size={16} />{beadCopy.save_png}
          </Pill>}
        </div>}
        primary={current
          ? <ActionButton appearance="primary" aria-label={beadCopy.apply} busy={job === 'apply'} disabled={!canLay} onClick={() => mapAction(false)}>{beadCopy.apply}</ActionButton>
          : <ActionButton appearance="primary" aria-label={buildLabel} busy={job === 'generate'} disabled={!canBuild || working} onClick={generate}>{buildLabel}</ActionButton>}
      />
    </>
  );
}

/** A numeric value on the same field plate as the editor's other window inputs. */
function BeadNumber({ label, value, max, onChange, disabled }: {
  label: string; value: string; max: number; onChange: (value: string) => void; disabled: boolean;
}) {
  return <div className="bead-number">
    <span style={fieldLabel}>{label}</span>
    <TextField label={label} type="number" min={1} max={max} value={value} disabled={disabled} onChange={onChange} />
  </div>;
}
