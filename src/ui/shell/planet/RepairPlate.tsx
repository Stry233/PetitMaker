/**
 * The plate over a map under a hand repair: how many of its objects still stand against the rules,
 * and the ways out: repair the rest automatically, finish once nothing is left, or cancel back to the map
 * that was open before.
 */
import { quantityParams, useLocale, useT } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { ActionButton } from '../../primitives/controls/ActionButton';
import { CheckIcon } from '../../primitives/marks/line-glyphs';
import { MapPlate, plateButton, plateLabel } from './MapPlate';
import { useRunCommand } from '../use-shell-commands';

const TICK = 18;

export function RepairPlate({ motionProps }: { motionProps?: Record<string, unknown> }) {
  const t = useT();
  const locale = useLocale();
  const left = useEditorStore((s) => (s.repairSession?.phase === 'hand' ? s.repairSession.left.length : 0));
  // The plan for the rest is being made: its button is busy until it lands.
  const resting = useEditorStore((s) => s.repairSession?.phase === 'hand' && !!s.repairSession.resting);
  const run = useRunCommand();
  return (
    <MapPlate title={t('repair.plate_title')} testId="repair-plate" {...(motionProps ? { motionProps } : {})}>
      <span data-testid="repair-left" style={plateLabel}>{t('repair.left', quantityParams(locale, { n: left }))}</span>
      <ActionButton appearance="tertiary" interaction="pill" data-testid="repair-cancel" onClick={() => run('repair.cancel')}
        style={{ ...plateButton, marginInlineStart: 6 }}>
        {t('delete.cancel')}
      </ActionButton>
      <ActionButton appearance="secondary" interaction="pill" data-testid="repair-rest" busy={resting} disabled={left === 0} onClick={() => run('repair.rest')}
        style={plateButton}>
        {t('repair.rest')}
      </ActionButton>
      <ActionButton appearance="primary" interaction="pill" data-testid="repair-finish" disabled={left > 0} onClick={() => run('repair.finish')}
        style={plateButton}>
        <CheckIcon size={TICK} />
        {t('repair.finish')}
      </ActionButton>
    </MapPlate>
  );
}
