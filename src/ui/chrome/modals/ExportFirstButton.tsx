/** Export first, the alternative at the start of a window's footer that keeps a copy of a map before
 *  the window's action replaces or repairs it. */
import { useT } from '../../../i18n/context';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { ExportFileIcon } from '../../primitives/marks/line-glyphs';

const style = { display: 'inline-flex', alignItems: 'center', gap: 6 } as const;

export function ExportFirstButton({ onPress, testId, disabled = false }: { onPress: () => void; testId: string; disabled?: boolean }) {
  const t = useT();
  return (
    <ActionButton appearance="secondary" data-testid={testId} disabled={disabled} onClick={onPress} style={style}>
      <ExportFileIcon />{t('modal.new_export_first')}
    </ActionButton>
  );
}
