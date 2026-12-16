import { motion, useReducedMotionConfig } from 'framer-motion';
import { useT } from '../../../i18n/context';
import { framerMotion } from '../../design/motion';
import { Pill } from '../../primitives/controls/Pill';
import { quotedAgent } from '../derive/outside';
import { useAskFirst } from '../parts/ask-first';
import { Cell } from '../parts/Cell';
import { KEPT_CELL_PAD, KeptRow } from '../parts/KeptRow';
import { CAVEAT_STYLE } from './Field';

/**
 * The connection to an agent outside the app, where the field would stand: nothing is typed here while
 * it stands, since that agent takes its orders in its own host. It names the agent as it named itself,
 * which is text from outside and so stands in quotation marks, and ends the connection; with a job
 * running the press asks first, since ending stops the job.
 */
export function OutsideRow({ agent, running, caveat, onEnd }: {
  /** The agent's own name; empty where it gave none. */
  agent: string;
  /** A job runs, which ending the connection stops. */
  running: boolean;
  /** The note under the row while the session waits for a job. */
  caveat?: string;
  onEnd(): void;
}) {
  const t = useT();
  const reduced = useReducedMotionConfig() === true;
  const label = t('agent.setup_manage_disconnect');
  const { control, card } = useAskFirst('outside-end', running
    ? { title: t('agent.setup_manage_disconnect_pause_q'), actLabel: label, help: 'agent-setup', onConfirm: onEnd }
    : undefined);
  // The button holds the card's anchor from its first render, whether or not it asks.
  const press = running ? control : { ref: control.ref, 'data-testid': 'outside-end', onClick: onEnd };
  return (
    // The row fades in as the foot glides to its height, as a request's cell does.
    <motion.div
      data-testid="outside-row" role="group" aria-label={t('agent.outside_name')}
      initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={framerMotion('panel.zone.swap', reduced)}
    >
      <Cell style={{ padding: KEPT_CELL_PAD }}>
        <KeptRow icon="pw-plug" name={t('agent.outside_name')} fact={agent === '' ? t('agent.outside_connected') : quotedAgent(t, agent)} factTestId="outside-agent">
          <Pill {...press} variant="quiet" on="inset">{label}</Pill>
          {card}
        </KeptRow>
      </Cell>
      {caveat !== undefined && <p data-testid="agent-caveat" style={CAVEAT_STYLE}>{caveat}</p>}
    </motion.div>
  );
}
