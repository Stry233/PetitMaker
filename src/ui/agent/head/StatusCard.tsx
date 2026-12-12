/*
 * The head's status card: one word for the state, one fact, and the two controls that change the
 * state, Stop while a job runs and the settings in every state. Its paper and words repaint in
 * place; the head owns the turn between hands.
 */
import type { CSSProperties } from 'react';
import { useT } from '../../../i18n/context';
import { cssMotion } from '../../design/motion';
import { DANGER_INK, INK, PLATE_INK } from '../../design/tokens';
import type { Status } from '../derive/status';
import { CELL_RADIUS, statePaper } from '../panel-skin';
import { IconButton } from '../parts/IconButton';
import { FIGURES, ONE_LINE, text } from '../parts/text';

/** The card's height, and the head's with it, in css px. */
export const STATUS_CARD_HEIGHT = 72;

/** From the card's end edge to its last control, in css px. */
const STATUS_CARD_PAD_END = 12;

const CARD: CSSProperties = {
  position: 'relative', flex: 1, minWidth: 0, height: STATUS_CARD_HEIGHT, boxSizing: 'border-box',
  borderRadius: CELL_RADIUS, padding: `0 ${STATUS_CARD_PAD_END}px 0 16px`, display: 'flex', alignItems: 'center', gap: 8,
};

const WORD: CSSProperties = { ...text.title, ...ONE_LINE, lineHeight: 1.25, color: 'inherit' };

const FACT: CSSProperties = { ...text.note, ...ONE_LINE, ...FIGURES, marginTop: 5 };

export function StatusCard({ status, stop, managing = false, reduced, onStop, onManage }: {
  status: Status;
  /** Stop stands on the card. */
  stop: boolean;
  /** The settings or key entry stand, which lights their control. */
  managing?: boolean;
  reduced: boolean;
  onStop?(): void;
  /** Opens the settings or key entry, or closes them while they stand. */
  onManage?(): void;
}) {
  const t = useT();
  const danger = status.paper === 'danger';
  return (
    <div
      data-testid="status-card"
      data-paper={status.paper}
      style={{
        ...CARD, color: danger ? DANGER_INK : INK, background: statePaper[status.paper],
        transition: cssMotion('panel.repaint', ['background-color'], reduced),
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        {/* The word alone is announced as it changes: the fact under it can change every second. */}
        <div data-testid="status-word" aria-live="polite" aria-atomic="true" title={status.word} style={WORD}>{status.word}</div>
        {status.fact !== undefined && (
          <div data-testid="status-fact" title={status.fact} style={{ ...FACT, color: danger ? DANGER_INK : PLATE_INK }}>{status.fact}</div>
        )}
      </div>
      {stop && (
        <IconButton seat="paper" testId="status-stop" icon="pw-stop" label={t('agent.action_stop')} disabled={onStop === undefined} {...(onStop ? { onClick: onStop } : {})} />
      )}
      <IconButton
        seat="paper"
        testId="status-gear"
        icon="pw-settings"
        label={t('agent.action_settings')}
        pressed={managing}
        // A mount with no settings to open draws the control unavailable.
        disabled={onManage === undefined}
        {...(onManage ? { onClick: onManage } : {})}
      />
    </div>
  );
}
