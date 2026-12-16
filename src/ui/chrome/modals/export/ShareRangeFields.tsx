/** The share range under its heading: two load region labels, Choose on map under them, and the hint or the refusal
 *  under that, as every preset of the For a friend tab offers them over one shared range. */
import { useT } from '../../../../i18n/context';
import { pressCommand } from '../../../../editor/commands/run';
import { useEditorStore } from '../../../../state/store';
import { skin } from '../../../design/window-skin';
import { roleFont } from '../../../design/text-weight';
import { ActionButton } from '../../../primitives/controls/ActionButton';
import { TextField } from '../../../primitives/controls/TextField';
import { capStyle, exportPiece, Field } from './ExportControls';

export function ShareRangeFields({ invalid, disabled }: { invalid: boolean; disabled: boolean }) {
  const t = useT();
  const { from, to } = useEditorStore((s) => s.shareRange);
  const fields = [
    { label: t('export.excel_from'), value: from, change: (value: string) => pressCommand('share.range_set', { from: value, to }), placeholder: 'A1' },
    { label: t('export.excel_to'), value: to, change: (value: string) => pressCommand('share.range_set', { from, to: value }), placeholder: 'B2' },
  ];
  return (
    <div {...exportPiece('range')} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={capStyle}>{t('export.range_title')}</div>
      <div style={{ display: 'flex', gap: 12 }}>
        {fields.map(({ label, value, change, placeholder }) => (
          <div key={placeholder} style={{ flex: 1, minWidth: 0 }}>
            <Field label={label}>
              <TextField label={label} value={value} onChange={change} placeholder={placeholder} maxLength={8}
                disabled={disabled} danger={invalid} aria-invalid={invalid} />
            </Field>
          </div>
        ))}
      </div>
      <ActionButton appearance="secondary" disabled={disabled} onClick={() => pressCommand('share.range_pick')}>
        {t('export.range_pick')}
      </ActionButton>
      {/* The refusal takes the hint's place, so the controls under it stay put. */}
      <div role={invalid ? 'alert' : undefined} style={{ ...roleFont('note'), color: invalid ? skin.ink : skin.muted, lineHeight: 1.4 }}>
        {t(invalid ? 'export.excel_invalid' : 'export.excel_range')}
      </div>
    </div>
  );
}
