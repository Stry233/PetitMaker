/** The share range under its heading: the whole map or a part of it, and for a part the two load region
 *  labels, Choose on map under them and the refusal under that, as every preset of the For a friend tab
 *  offers them over one shared range. */
import { useT } from '../../../../i18n/context';
import type { I18nKey } from '../../../../i18n/keys';
import { pressCommand } from '../../../../editor/commands/run';
import { useEditorStore } from '../../../../state/store';
import { WRAPS_EXPORT_OPTION_LABELS } from '../../../../platform/build/edition';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { Expand } from '../../../primitives/controls/Expand';
import { SegmentedControl } from '../../../primitives/controls/SegmentedControl';
import { TextField } from '../../../primitives/controls/TextField';
import { capStyle, exportPiece, Field } from './ExportControls';

type Scope = 'whole' | 'part';
const SCOPES: readonly Scope[] = ['whole', 'part'];
const SCOPE_KEYS: Readonly<Record<Scope, I18nKey>> = { whole: 'export.range_whole', part: 'export.range_part' };

export function ShareRangeFields({ invalid, disabled }: { invalid: boolean; disabled: boolean }) {
  const t = useT();
  const { part, from, to } = useEditorStore((s) => s.shareRange);
  const fields = [
    { label: t('export.excel_from'), value: from, change: (value: string) => pressCommand('share.range_set', { from: value, to }), placeholder: 'A1' },
    { label: t('export.excel_to'), value: to, change: (value: string) => pressCommand('share.range_set', { from, to: value }), placeholder: 'B2' },
  ];
  return (
    <div {...exportPiece('range')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={capStyle}>{t('export.range_title')}</div>
      {/* The choice and what a part unfolds share one flex item, so the folded fields add no gap. */}
      <div>
        <SegmentedControl<Scope> wrapLabels={WRAPS_EXPORT_OPTION_LABELS} idPrefix="range" value={part ? 'part' : 'whole'} options={SCOPES}
          render={(scope) => t(SCOPE_KEYS[scope])} unavailable={() => disabled} onChange={(scope) => pressCommand('share.range_scope', { scope })} />
        <Expand open={part}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10 }}>
            <div style={{ display: 'flex', gap: 12 }}>
              {fields.map(({ label, value, change, placeholder }) => (
                <div key={placeholder} style={{ flex: 1, minWidth: 0 }}>
                  <Field label={label}>
                    <TextField label={label} value={value} onChange={change} placeholder={placeholder} maxLength={8}
                      disabled={disabled} danger={part && invalid} aria-invalid={part && invalid} />
                  </Field>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <ActionButton appearance="secondary" disabled={disabled} onClick={() => pressCommand('share.range_pick')}>
                {t('export.range_pick')}
              </ActionButton>
              <Expand open={part && invalid}>
                <div role={part && invalid ? 'alert' : undefined} style={{ paddingTop: 8, ...roleFont('note'), color: skin.ink, lineHeight: 1.4 }}>
                  {t('export.excel_invalid')}
                </div>
              </Expand>
            </div>
          </div>
        </Expand>
      </div>
    </div>
  );
}
