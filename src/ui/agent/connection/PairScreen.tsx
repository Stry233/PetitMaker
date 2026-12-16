/*
 * The pairing step of a connection to an agent outside the app, laid out as the custom-endpoint step
 * is: one sentence, the row that copies the prompt for the user's own agent, the provider row, one
 * field for the pairing code and the two actions. The code is typed, or handed over by a pairing link
 * through the connection's state; it is kept here only while the step stands and goes nowhere but
 * the connection's own `begin`, and a failure keeps it in the field and says why under it.
 */
import { useState, type CSSProperties } from 'react';
import { motion } from 'framer-motion';
import type { LinkState, ProviderId } from '../../../agent/panel';
import { useAgentConnection } from '../../../agent/boot';
import { useT } from '../../../i18n/context';
import { copyText } from '../../../platform/device/clipboard';
import { amplitude, framerMotion } from '../../design/motion';
import { DANGER_INK } from '../../design/tokens';
import { CopiedBubble, useCopyFeedback } from '../../primitives/callout/CopiedBubble';
import { Disclosure } from '../../primitives/controls/Disclosure';
import { Pill } from '../../primitives/controls/Pill';
import { TextField } from '../../primitives/controls/TextField';
import { FloatMenu } from '../../primitives/surface/FloatMenu';
import { PAIR_FAILURE } from '../derive/outside';
import type { PanelOutsideProps } from '../panel-shell-props';
import { ACTION_ROW, PrimaryAction, QuietAction } from '../parts/actions';
import { Cell } from '../parts/Cell';
import { HelpLink } from '../parts/HelpLink';
import { KEPT_CELL_PAD, KeptRow } from '../parts/KeptRow';
import { Icon } from '../parts/sprite';
import { SetupProviderFace } from './SetupProviderFace';
import { OUTSIDE_ITEM, outsideFace, providerItems } from './setup-copy';
import { FOOT_STYLE, GROUP_STYLE, NOTE_STYLE, SAY_STYLE, WRAP_STYLE } from './setup-parts';

/** How far the refused field shakes, per its own declaration. */
const SHAKE = amplitude('panel.setup.refuse');

type Failure = Extract<LinkState, { phase: 'failed' }>['why'];

/** The copy control's seat, which the confirmation hangs from. */
const COPY_SEAT: CSSProperties = { position: 'relative', display: 'grid', flex: 'none' };

/**
 * The prompt the user hands their own agent, as a row with one action: the row names it and the
 * action copies all of it. The prompt is in the user's language and carries what the agent needs to
 * add the local program and ask it for the pairing code; it is never drawn, so nothing here reads as
 * a field to type into.
 */
function PromptRow({ setup }: { setup: PanelOutsideProps['setup'] }) {
  const t = useT();
  const { copied, copy } = useCopyFeedback(copyText);
  const name = t('agent.setup_pair_prompt_name');
  const prompt = t('agent.setup_pair_prompt', { server: setup.server, config: setup.config, command: setup.command, tool: setup.tool });
  return (
    <Cell testId="pair-prompt" role="group" aria-label={name} style={{ padding: KEPT_CELL_PAD }}>
      <KeptRow icon="pw-reply-bubble" name={name} fact="">
        <span style={COPY_SEAT}>
          <Pill data-testid="pair-prompt-copy" variant="quiet" on="inset" onClick={() => { void copy(prompt); }}>{t('agent.setup_pair_copy')}</Pill>
          <CopiedBubble show={copied !== null} side="above">{t('about.copied')}</CopiedBubble>
        </span>
      </KeptRow>
    </Cell>
  );
}

export function PairScreen({ outside, onNeedKey }: {
  outside: PanelOutsideProps;
  /** Opens key entry, for a provider chosen from the row that holds no key yet. */
  onNeedKey(): void;
}) {
  const t = useT();
  const settings = useAgentConnection();
  const { link } = outside;
  const offered = link.phase === 'waiting' ? link.offered : undefined;
  const [typed, setTyped] = useState(offered ?? '');
  // A code a link hands over while the step stands takes the field, as a paste over it would.
  const [taken, setTaken] = useState(link);
  if (taken !== link) { setTaken(link); if (offered !== undefined) setTyped(offered); }
  const [rowOpen, setRowOpen] = useState(false);
  const failure: Failure | null = link.phase === 'failed' ? link.why : null;
  const wrong = failure === 'wrong-code';
  // Each refusal shakes the field, a second refusal of the same code included.
  const [refusal, setRefusal] = useState<{ of: LinkState; seq: number }>({ of: link, seq: 0 });
  if (refusal.of !== link) setRefusal({ of: link, seq: wrong ? refusal.seq + 1 : refusal.seq });
  /** The reason last given, which a line that is folding away still reads. */
  const [said, setSaid] = useState<Failure | null>(failure);
  if (failure !== null && said !== failure) setSaid(failure);
  const connecting = link.phase === 'connecting';
  const whole = outside.whole(typed);
  const begin = (): void => { if (whole && !connecting) outside.onBegin(typed); };
  const label = t('agent.setup_pair_code');
  return (
    <div data-testid="pair-screen" data-phase={link.phase} style={WRAP_STYLE}>
      <p style={SAY_STYLE}>{t('agent.setup_say_pair')} <HelpLink page="agent-setup" anchor="agsetup-outside" /></p>
      <PromptRow setup={outside.setup} />
      <FloatMenu
        data-testid="pair-prov-row"
        aria-label={t('agent.setup_pick_provider')}
        open={rowOpen}
        onOpen={() => setRowOpen(true)}
        onClose={() => setRowOpen(false)}
        // Another provider is chosen as the settings choose one, and pairing is given up for it.
        onPick={(id) => {
          if (id === OUTSIDE_ITEM) return;
          outside.onEnd();
          if (settings.chooseProvider(id as ProviderId) === 'needs-key') onNeedKey();
        }}
        activeId={OUTSIDE_ITEM}
        items={providerItems(t, true)}
        row={<SetupProviderFace row={outsideFace(t)} mark={null} />}
      />
      <div style={GROUP_STYLE}>
        <motion.div
          data-testid="pair-code-field"
          data-danger={wrong || undefined}
          // Alternating targets replay a repeated refusal without remounting the focused field.
          animate={wrong ? { x: refusal.seq % 2 === 0 ? [0, -SHAKE, SHAKE, 0] : [0, SHAKE, -SHAKE, 0] } : { x: 0 }}
          transition={framerMotion('panel.setup.refuse')}
        >
          <TextField
            type="text" data-testid="pair-code-input" danger={wrong} leading={<Icon id="pw-plug" size={17} />}
            spellCheck={false} autoComplete="off" autoCapitalize="characters" label={label} placeholder={label}
            value={typed} onChange={(next) => setTyped(outside.grouped(next))} onEnter={begin}
          />
        </motion.div>
        {/* The reason opens its line under the field and stays mounted, so the actions travel and do not jump. */}
        <Disclosure open={failure !== null} spaceBefore={2}>
          <p data-testid="pair-note" role="status" style={{ ...NOTE_STYLE, color: DANGER_INK }}>
            {said !== null ? t(PAIR_FAILURE[said].note) : null}
            {said === 'blocked' || said === 'absent' ? <> <HelpLink page="agent-setup" anchor="agsetup-outside" /></> : null}
          </p>
        </Disclosure>
      </div>
      <div style={FOOT_STYLE}>
        <div style={ACTION_ROW}>
          <PrimaryAction
            data-testid="pair-connect"
            // The action keeps its place until the code is whole.
            data-gated={!whole || undefined}
            disabled={!whole}
            busy={connecting}
            onClick={begin}
          >
            {t(failure !== null && !wrong ? 'agent.setup_pair_retry' : 'agent.setup_pair_connect')}
          </PrimaryAction>
          <QuietAction data-testid="pair-back" onClick={outside.onEnd}>{t('agent.setup_back')}</QuietAction>
        </div>
      </div>
    </div>
  );
}
