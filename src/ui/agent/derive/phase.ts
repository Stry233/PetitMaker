/* What each session phase means to the panel: the loop's own traits (`agent/boot.ts:PHASE_TRAITS`)
 * and how the panel shows the phase. */
import { PHASE_TRAITS } from '../../../agent/boot';
import type { PhaseTraits as LoopTraits, SessionPhase } from '../../../agent/panel';
import type { PaperState } from '../panel-skin';
import type { I18nKey } from '../../../i18n/keys';

interface PhaseTraits extends LoopTraits {
  /** The status card's paper. */
  paper: PaperState;
  /** The status card's word. Literal keys stay visible to the i18n drift check. */
  word: I18nKey;
}

export const PHASE: Record<SessionPhase, PhaseTraits> = {
  idle: { ...PHASE_TRAITS.idle, paper: 'idle', word: 'agent.status_idle' },
  thinking: { ...PHASE_TRAITS.thinking, paper: 'think', word: 'agent.status_thinking' },
  streaming: { ...PHASE_TRAITS.streaming, paper: 'think', word: 'agent.status_writing' },
  executing: { ...PHASE_TRAITS.executing, paper: 'work', word: 'agent.status_executing' },
  gated: { ...PHASE_TRAITS.gated, paper: 'ask', word: 'agent.status_gated' },
  retrying: { ...PHASE_TRAITS.retrying, paper: 'wait', word: 'agent.status_retry_again' },
  stopped: { ...PHASE_TRAITS.stopped, paper: 'stop', word: 'agent.status_stopped' },
  capped: { ...PHASE_TRAITS.capped, paper: 'stop', word: 'agent.status_capped' },
  incident: { ...PHASE_TRAITS.incident, paper: 'danger', word: 'agent.status_incident' },
  failed: { ...PHASE_TRAITS.failed, paper: 'danger', word: 'agent.status_incident' },
  ended: { ...PHASE_TRAITS.ended, paper: 'stop', word: 'agent.status_stopped' },
};
