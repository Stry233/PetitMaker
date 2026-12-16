import { useSyncExternalStore } from 'react';
import { signIn } from '../../../agent/panel';
import { ProviderLogo } from '../../../assets/agent/provider-logos';
import { useT } from '../../../i18n/context';
import { providerName } from '../../../i18n/terms/providers';
import { activeTarget } from '../../../platform/build/deploy-targets';
import { SUPPORTS_SIGN_IN } from '../../../platform/build/edition';
import { useUiPreview } from '../../design/preview';
import { DANGER_INK } from '../../design/tokens';
import { useCharacterChannel } from '../character/intent';
import { SIGN_IN_COPY } from '../connection/setup-copy';
import { ACTION_ICON, ActionCell, type CellAction } from '../parts/ActionCell';
import { HelpLink } from '../parts/HelpLink';
import { Icon } from '../parts/sprite';

/** The logo's side on the sign-in action, beside its label. */
const LOGO = 17;

/**
 * The ways to connect a provider, wherever the panel asks for one: signing in first where the build
 * offers it, with the round's standing as the cell's sentence, and an API key second. Where the edition
 * connects an agent outside the app, that is the third way, beside the key's.
 */
export function ConnectRequest({ onUseKey, onOutside, title }: {
  /** Opens key entry. */
  onUseKey(): void;
  /** Opens the pairing step of an agent outside the app. */
  onOutside?(): void;
  /** What happened for want of a provider, said in place of the plain invitation. */
  title?: string;
}) {
  const t = useT();
  const character = useCharacterChannel();
  const provider = activeTarget().signInProvider;
  const name = providerName(provider, t);
  // A pictured cell holds still: it shows no round of the reader's own panel.
  const pictured = useUiPreview();
  const live = useSyncExternalStore(signIn.subscribe, signIn.get);
  const round = pictured ? null : live;
  const waiting = round?.standing === 'waiting';
  const failed = round?.standing === 'blocked' || round?.standing === 'failed';

  const useKey: CellAction = {
    label: t('agent.connect_use_key'),
    testId: 'connect-use-key',
    act: () => {
      character.cue({ kind: 'acknowledge' });
      character.cue({ kind: 'wake' });
      onUseKey();
    },
  };
  const useOutside: CellAction | undefined = onOutside && {
    label: t('agent.connect_outside'),
    testId: 'connect-outside',
    // A sign-in under way is answered or cancelled first.
    ...(round?.standing === 'waiting' ? { refused: t(SIGN_IN_COPY.waiting, { name: providerName(round.provider, t) }) } : {}),
    act: () => {
      character.cue({ kind: 'acknowledge' });
      character.cue({ kind: 'wake' });
      onOutside();
    },
  };
  if (!SUPPORTS_SIGN_IN) {
    return (
      <ActionCell
        testId="connect-cell"
        title={title ?? t('agent.connect_title')}
        detail={<>{t('agent.connect_key_note')} <HelpLink page="agent-setup" anchor="agsetup-providers" /></>}
        primary={{ ...useKey, icon: <Icon id="pw-plug" size={ACTION_ICON} /> }}
        {...(useOutside ? { secondary: useOutside } : {})}
      />
    );
  }
  return (
    <ActionCell
      testId="connect-cell"
      title={title ?? t('agent.connect_title')}
      detail={(
        <span data-testid="connect-note" style={failed ? { color: DANGER_INK } : undefined}>
          {round
            ? t(SIGN_IN_COPY[round.standing], { name: providerName(round.provider, t) })
            : <>{t('agent.connect_ways_note', { name })} <HelpLink page="agent-setup" anchor="agsetup-providers" /></>}
        </span>
      )}
      primary={{
        label: t('agent.setup_sign_in', { name }),
        icon: <ProviderLogo provider={provider} size={LOGO} fill="currentColor" />,
        busy: waiting,
        testId: 'connect-sign-in',
        act: () => signIn.start(provider),
      }}
      secondary={waiting ? { label: t('agent.action_cancel'), testId: 'connect-cancel', act: signIn.cancel } : useKey}
      {...(useOutside ? { tertiary: useOutside } : {})}
    />
  );
}
