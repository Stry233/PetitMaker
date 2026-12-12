import type { AskRecord, GateVerdict } from '../../../agent/panel';
import { useT } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
import { font, radii } from '../../design/styles';
import { roleFont } from '../../design/text-weight';
import { DANGER_INK, DANGER_SURFACE, INSET, PLATE_INK } from '../../design/tokens';
import { Icon, type IconId } from '../parts/sprite';

const VERDICT: Record<GateVerdict, { icon: IconId; key: I18nKey; bad?: true }> = {
  approved: { icon: 'pw-check', key: 'agent.gate_verdict_approved' },
  'approved-rest': { icon: 'pw-check', key: 'agent.gate_verdict_rest' },
  declined: { icon: 'pw-cross', key: 'agent.gate_verdict_declined', bad: true },
  words: { icon: 'pw-note', key: 'agent.gate_verdict_words' },
  unanswered: { icon: 'pw-stop', key: 'agent.gate_verdict_unanswered' },
};

/** How the user answered a question of the record, as a chip under it; nothing while it is unsettled. */
export function Verdict({ ask }: { ask: AskRecord }) {
  const t = useT();
  if (ask.verdict === undefined) return null;
  // A tapped quick answer reads as that answer, where "answered in words" would say less.
  const quick = ask.verdict === 'words' && ask.answeredBy === 'quick';
  const spec = VERDICT[ask.verdict];
  return (
    <span
      data-testid="record-verdict"
      data-verdict={quick ? 'quick' : ask.verdict}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, maxWidth: '100%', minWidth: 0, overflow: 'hidden',
        background: spec.bad ? DANGER_SURFACE : INSET, color: spec.bad ? DANGER_INK : PLATE_INK,
        borderRadius: radii.pill, padding: '2px 10px', ...roleFont('small'), fontFamily: font.family,
      }}
    >
      <span style={{ flex: 'none', display: 'inline-flex' }}><Icon id={quick ? 'pw-check' : spec.icon} size={11} /></span>
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{quick ? t('agent.gate_verdict_quick', { word: ask.words ?? '' }) : t(spec.key)}</span>
    </span>
  );
}
