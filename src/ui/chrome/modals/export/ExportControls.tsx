import { CAUTION_INK, ACCENT, rgbaOf } from '../../../design/tokens';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { helpTargetAttr } from '../../../session/standings/help-targets';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { font, radii, cursors } from '../../../design/styles';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';
import { useT } from '../../../../i18n/context';
import type { I18nKey } from '../../../../i18n/keys';
import { EXPORT_PRESETS, RESOLUTION_KEYS, hasProvenanceBadge, isImportable, type ExportOptions } from '../../../../io/export/facts';
import { codeFitsSize } from '../../../../editor/export/share-code';
import type { MapProvenanceSummary } from '../../../../core/provenance/types';
import type { MapNotes } from '../../../../core/model/types';
import { NOTE_LIMITS } from '../../../../core/model/notes';
import { HelpBubble } from './HelpBubble';
import { SegmentedControl } from '../../../primitives/controls/SegmentedControl';
import { Switch } from '../../../primitives/controls/Switch';
import { Expand } from '../../../primitives/controls/Expand';
import { FooterEditor } from './FooterEditor';
import { Shot3dStrip } from './Shot3dStrip';
import { applyExportPreset, exportPresetDescriptions } from '../../../../editor/review/edition-review';
import { WRAPS_EXPORT_OPTION_LABELS } from '../../../../platform/build/edition';
import type { TextField as CheckedField } from '../../../../pipelines/moderation';
import { ReviewSlot } from '../review/ReviewIndicator';
import { TextField } from '../../../primitives/controls/TextField';
import { ChevronIcon, WarningIcon } from '../../../primitives/marks/line-glyphs';
import { cssMotion } from '../../../design/motion';
import { pressCommand } from '../../../../editor/commands/run';
import { useEditorStore } from '../../../../state/store';
import { notesOpenable } from '../../../../state/onboarding/tour-gates';
import { MORPH_PIECE_ATTR } from '../../../primitives/morph';

/** Settings only — the modal renders the fixed footer (Cancel / Export) outside the scroll region. */
export function ExportControls({ options, setOptions, notes, setNotes, summary, footerSamples, artStyle, presetField, rangeField, initialOpen = false, checkingFields = [], refusedFields = [], reviewLabel = '', titleLocked = false, descriptionLocked = false }: {
  options: ExportOptions; setOptions: (o: ExportOptions) => void; summary: MapProvenanceSummary | null;
  /** The map's own title and description, shared with the JSON export and the share code. */
  notes: MapNotes; setNotes: (n: MapNotes) => void;
  /** Current value of each footer token (date/dims/name/…), shown in the footer editor's menu. */
  footerSamples: Record<string, string>;
  /** The Art style group, where the edition has an illustration studio; its surface hands it down. */
  artStyle?: ReactNode;
  /** The Preset group, where its surface offers more than the picture's presets; else the picture's own;
   *  null where the surface draws it above these settings. */
  presetField?: ReactNode | null;
  /** The share range's fields, where the surface offers a range of the map. */
  rangeField?: ReactNode;
  /** Initial expanded state for embedded previews. */
  initialOpen?: boolean;
  checkingFields?: CheckedField[];
  refusedFields?: CheckedField[];
  reviewLabel?: string;
  titleLocked?: boolean;
  descriptionLocked?: boolean;
}) {
  const t = useT();
  const notesOpen = useEditorStore(notesOpenable);
  const [details, setDetails] = useState(initialOpen);
  const set = <K extends Exclude<keyof ExportOptions, 'preset'>>(k: K, v: ExportOptions[K]) => setOptions({ ...options, [k]: v });
  // The preset is the edition's to apply, since an edition's preset may set the picture's parts too.
  const setPreset = (preset: ExportOptions['preset']) => setOptions(applyExportPreset(options, preset));

  // Compact output is narrower than the share-code minimum.
  const codeDropped = isImportable(options) && !codeFitsSize(options.resolution);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {presetField === undefined ? <ExportPresetField value={options.preset} offers={EXPORT_PRESETS} onChange={setPreset} /> : presetField}

      <ExportNotesFields notes={notes} setNotes={setNotes} checkingFields={checkingFields} refusedFields={refusedFields} reviewLabel={reviewLabel}
        titleLocked={titleLocked} descriptionLocked={descriptionLocked} />

      {rangeField}

      {/* Size */}
      <div {...helpTargetAttr('share', 'share-size')} {...exportPiece('size')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={capStyle}>{t('export.sec_size')}</div>
        <SegmentedControl wrapLabels={WRAPS_EXPORT_OPTION_LABELS} idPrefix="size" value={options.resolution} options={RESOLUTION_KEYS} render={(k) => t(`export.res_${k}`)} onChange={(k) => set('resolution', k)} />
      </div>

      {artStyle}

      {/* Importability — labels + help bubbles, no paragraphs */}
      <div {...helpTargetAttr('share', 'share-glyph')} {...exportPiece('glyph')} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={capStyle}>{t('export.importability')}</div>
        {/* The warning shares its row's flex item to avoid a gap while collapsed. */}
        <div>
          <Row>
            <Label text={t('export.importable')} help={t('export.importable_sub')} />
            <Switch on={isImportable(options)} onClick={() => setPreset(isImportable(options) ? 'plain' : 'share')} label={t('export.importable')} />
          </Row>
          <Expand open={codeDropped}>
            <div style={{ paddingTop: 8 }}><CodeWarn text={t('export.code_size_warn')} /></div>
          </Expand>
        </div>
      </div>

      <ExportBadgeRow summary={summary} on={options.showBadge} onChange={(on) => set('showBadge', on)} />

      {/* Appearance — always available (the share-code band is part of the composed image, so these still apply). */}
      <div {...exportPiece('appearance')} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <ActionButton interaction="quietLink" aria-expanded={details} onClick={() => setDetails((d) => !d)} style={detailsBtn}><span aria-hidden style={{ display: 'flex', transform: details ? undefined : 'rotate(-90deg)', transition: cssMotion('section.expand', ['transform']) }}><ChevronIcon size={14} /></span>{t('export.appearance')}</ActionButton>
        <Expand open={details}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 2 }}>
            <ExportFooterField options={options} setOptions={(change) => setOptions({ ...options, ...change })} samples={footerSamples}
              checking={checkingFields.includes('footer')} refused={refusedFields.includes('footer')} reviewLabel={reviewLabel} />
            <Row><span style={rowLabel}>{t('export.opt_layer')}</span><Switch on={options.layerPreview} onClick={() => set('layerPreview', !options.layerPreview)} label={t('export.opt_layer')} /></Row>
            <div>
              <Row><span style={rowLabel}>{t('export.opt_3d')}</span><Switch on={options.card3d} onClick={() => set('card3d', !options.card3d)} label={t('export.opt_3d')} /></Row>
              <Expand open={options.card3d}><div style={{ paddingTop: 10 }}><Shot3dStrip open={options.card3d} /></div></Expand>
            </div>
            <Row><span style={rowLabel}>{t('export.opt_grid')}</span><Switch on={options.grid} onClick={() => set('grid', !options.grid)} label={t('export.opt_grid')} /></Row>
            {/* Editing annotations is available independently of their inclusion in the export. */}
            <Row>
              <span style={rowLabel}>{t('annot.export_include')}</span>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                <ActionButton interaction="pill" {...helpTargetAttr('notes')} unavailable={!notesOpen} onClick={() => pressCommand('notes.edit')} style={{ ...editNotesBtn, cursor: notesOpen ? cursors.clickable : cursors.blocked }}>{t('annot.export_edit')}</ActionButton>
                <Switch on={options.annotations} onClick={() => set('annotations', !options.annotations)} label={t('annot.export_include')} />
              </span>
            </Row>
          </div>
        </Expand>
      </div>
    </div>
  );
}

/** The provenance badge's switch; a map made by hand keeps it, turned off, with the reason. */
export function ExportBadgeRow({ summary, on, onChange }: { summary: MapProvenanceSummary | null; on: boolean; onChange: (on: boolean) => void }) {
  const t = useT();
  const can = hasProvenanceBadge(summary);
  return (
    <div {...exportPiece('badge')}>
      <Row>
        <Label text={t('export.opt_badge')} help={can ? t('export.badge_help') : t('export.badge_why')} />
        <Switch on={can && on} disabled={!can} onClick={() => onChange(!on)} label={t('export.opt_badge')} />
      </Row>
    </div>
  );
}

/** The footer line's switch and, while it is on, its editor. */
export function ExportFooterField({ options, setOptions, samples, checking, refused, reviewLabel }: {
  options: Pick<ExportOptions, 'footer' | 'footerTemplate'>; setOptions: (change: Partial<Pick<ExportOptions, 'footer' | 'footerTemplate'>>) => void;
  samples: Record<string, string>; checking: boolean; refused: boolean; reviewLabel: string;
}) {
  const t = useT();
  // The row and its editor are one flex item, so the collapsed editor adds no gap.
  return (
    <div {...exportPiece('footer-line')}>
      <Row><Label text={t('export.opt_footer')} /><Switch on={options.footer} onClick={() => setOptions({ footer: !options.footer })} label={t('export.opt_footer')} /></Row>
      <Expand open={options.footer}>
        <div style={{ paddingTop: 10 }}>
          <FooterEditor value={options.footerTemplate} onChange={(footerTemplate) => setOptions({ footerTemplate })} samples={samples} t={t}
            checking={checking} refused={refused} reviewLabel={reviewLabel} />
        </div>
      </Expand>
    </div>
  );
}

/** The map's title and description fields, which every output of the image section carries. */
export function ExportNotesFields({ notes, setNotes, checkingFields = [], refusedFields = [], reviewLabel = '', titleLocked = false, descriptionLocked = false }: {
  notes: MapNotes; setNotes: (n: MapNotes) => void;
  checkingFields?: CheckedField[]; refusedFields?: CheckedField[]; reviewLabel?: string;
  titleLocked?: boolean; descriptionLocked?: boolean;
}) {
  const t = useT();
  return (
    <>
      <Field label={t('export.field_title')} help={titleLocked ? t('export.attribution_locked') : undefined} piece="title">
        <div {...helpTargetAttr('share', 'share-header')}>
          <TextField disabled={titleLocked} value={notes.title ?? ''} maxLength={NOTE_LIMITS.title} onChange={(title) => setNotes({ ...notes, title })}
            placeholder={t('export.optional')} label={t('export.field_title')} aria-busy={checkingFields.includes('title')} aria-invalid={refusedFields.includes('title')}
            trailing={<ReviewSlot label={reviewLabel} checking={checkingFields.includes('title')} />} />
        </div>
      </Field>
      <Field label={t('export.field_desc')} help={descriptionLocked ? t('export.attribution_locked') : undefined} piece="description">
        <div {...helpTargetAttr('share', 'share-header')}>
          <TextField rows={2} disabled={descriptionLocked} value={notes.description ?? ''} maxLength={NOTE_LIMITS.description} onChange={(description) => setNotes({ ...notes, description })}
            placeholder={t('export.optional')} label={t('export.field_desc')} aria-busy={checkingFields.includes('description')} aria-invalid={refusedFields.includes('description')}
            trailing={<ReviewSlot label={reviewLabel} checking={checkingFields.includes('description')} />} />
        </div>
      </Field>
    </>
  );
}

/** The Preset group: the picture's presets and any other output its surface offers, the chosen one's
 *  description under them. */
export function ExportPresetField<P extends PresetChoice>({ value, offers, onChange }: {
  value: P; offers: readonly P[]; onChange: (preset: P) => void;
}) {
  const t = useT();
  return (
    <div {...helpTargetAttr('share', 'share-preset')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={capStyle}>{t('export.preset')}</div>
      <SegmentedControl<P> wrapLabels={WRAPS_EXPORT_OPTION_LABELS} idPrefix="preset" value={value} options={offers}
        render={(p) => t(PRESET_LABEL_KEYS[p])} onChange={onChange} />
      {/* Keyed by its preset, so the window's morph fades one description out and the other in. */}
      <div key={value} {...exportPiece(`preset-note-${value}`)} style={{ ...roleFont('note'), color: skin.muted, lineHeight: 1.4 }}>{t(PRESET_DESCRIPTION_KEYS[value])}</div>
    </div>
  );
}

/** A preset of the picture, or the terrain map the image section also offers. */
export type PresetChoice = ExportOptions['preset'] | 'terrain';
const PRESET_LABEL_KEYS: Readonly<Record<PresetChoice, I18nKey>> = { share: 'export.preset_share', plain: 'export.preset_plain', terrain: 'export.excel_title' };
const PRESET_DESCRIPTION_KEYS: Readonly<Record<PresetChoice, I18nKey>> = { ...exportPresetDescriptions, terrain: 'export.preset_terrain_desc' };

/** Marks a part of the window as one piece of its morph between the picture's settings and the terrain
 *  map's (`ExportModal`): a piece both show travels between its places, one only one shows fades. */
export function exportPiece(id: string): { [MORPH_PIECE_ATTR]: string } {
  return { [MORPH_PIECE_ATTR]: id };
}

/** A group's caption over its controls. */
export const capStyle: CSSProperties = { ...roleFont('subhead'), color: skin.muted };
/** Shared warning treatment for unavailable share codes. */
export function CodeWarn({ text }: { text: string }) {
  return (
    <div style={codeWarn}>
      <span style={{ display: 'flex', flex: 'none', marginTop: 2, color: CAUTION_INK }}><WarningIcon size={15} /></span>
      <span>{text}</span>
    </div>
  );
}

const codeWarn: CSSProperties = {
  display: 'flex', gap: 6, alignItems: 'flex-start', ...roleFont('note'), lineHeight: 1.4,
  color: skin.ink, background: rgbaOf(ACCENT, 0.26),
  borderRadius: radii.sm, padding: '6px 8px',
};
const detailsBtn: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, alignSelf: 'flex-start', background: 'transparent', border: 'none', cursor: cursors.clickable, fontFamily: font.family, ...roleFont('chip'), color: skin.muted, padding: 0 };

const editNotesBtn: CSSProperties = {
  background: 'transparent', border: `1.5px dashed ${skin.muted}`, borderRadius: radii.pill,
  padding: '2px 10px', fontFamily: font.family,
  ...roleFont('caption'), color: skin.ink,
};
const rowLabel: CSSProperties = { ...roleFont('label'), color: skin.ink };

/** A labelled field of a window's form: the caption over its control. */
/** A field's caption over its control, `FIELD_CAPTION_GAP` above it. */
export const fieldCaption: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, ...roleFont('label'), color: skin.ink };
export const FIELD_CAPTION_GAP = 4;

export function Field({ label, help, piece, children }: { label: string; help?: string; piece?: string; children: React.ReactNode }) {
  return <div {...(piece ? exportPiece(piece) : null)} style={{ display: 'flex', flexDirection: 'column', gap: FIELD_CAPTION_GAP }}><span style={fieldCaption}>{label}{help && <HelpBubble text={help} />}</span>{children}</div>;
}
/** A label and its control on one line, the control at the end. */
export function Row({ children }: { children: React.ReactNode }) {
  return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>{children}</div>;
}
/** A row's label, with its help bubble when it has one. */
export function Label({ text, help }: { text: string; help?: string }) {
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, ...roleFont('label'), color: skin.ink }}>{text}{help && <HelpBubble text={help} />}</span>;
}
