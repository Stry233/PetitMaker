/*
 * The connection settings: provider, custom endpoint, model, thinking effort and oversight, in that
 * dependency order, then what this device keeps, without changing the session phase. Connection
 * changes apply to the next job; oversight changes apply at the next tool call.
 */
import { SHARES_ORIGIN } from '../../../platform/build/edition';
import { Pill } from '../../primitives/controls/Pill';
import { providerName } from '../../../i18n/terms/providers';
import { EffortControl } from './EffortControl';
import { ModelPicker } from './ModelPicker';
import {
  OVERSIGHTS, QUIRKS, type LiveConnection, type Oversight, type ProviderId,
  defaultListModels, forgetKeyAndRosters, type ListModels,
} from '../../../agent/panel';
import { useCallback, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Disclosure } from '../../primitives/controls/Disclosure';
import { useT } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
import { FloatMenu, type FloatMenuItem } from '../../primitives/surface/FloatMenu';
import { InfoLine } from '../../primitives/marks/InfoLine';
import { ConfirmPill } from './ConfirmPill';
import { SegmentedControl } from '../../primitives/controls/SegmentedControl';
import { Spinner } from '../../primitives/marks/Spinner';
import { DANGER_INK, INK } from '../../design/tokens';
import { ACTION_ROW, PrimaryAction } from '../parts/actions';
import { Cell } from '../parts/Cell';
import { KEPT_CELL_PAD, KeptRow } from '../parts/KeptRow';
import { Icon } from '../parts/sprite';
import { connectionGaps, isConnected, useAgentConnection } from '../../../agent/boot';
import { connectedAgent } from '../derive/outside';
import type { PanelOutsideProps } from '../panel-shell-props';
import { SetupProviderFace } from './SetupProviderFace';
import { ENDPOINT_PROBLEM_NOTES, OUTSIDE_ITEM, outsideFace, providerItems } from './setup-copy';
import { useEndpointReading } from './use-endpoint-reading';
import { EndpointField } from './EndpointField';
import { modelLabels, modelName } from './pretty-model';
import { catalogModelName, catalogVersion, subscribeCatalog } from '../../../agent/panel';
import {
  CHAIN_GAP, CHAIN_STYLE, FOOT_STYLE, GROUP_STYLE, LABEL_STYLE, NOTE_STYLE, OVERSIGHT_COPY, WRAP_STYLE,
} from './setup-parts';
import { showToast } from '../../../platform/channels/toast-bus';
import { isLocalNetworkHttp } from '../../../platform/remote/endpoint-url';

/** The verdict line under the address field, by what the endpoint reading found. */
const ENDPOINT_NOTES: Record<NonNullable<ReturnType<typeof useEndpointReading>['endpointNote']>, I18nKey> = {
  ...ENDPOINT_PROBLEM_NOTES,
  unavailable: 'agent.setup_list_unavailable',
  blocked: 'agent.error_cors',
  'local-blocked': 'agent.error_local_network',
};

interface ManageScreenProps {
  /** How many settled records the clear verb would take. 0 disables it. */
  jobCount: number;
  /** Whether a job is in flight, which clearing the records or removing the credential would stop. */
  jobInFlight?: boolean;
  onDone?: () => void;
  /** Opens key entry directly when the selected provider has no saved credential. */
  onNeedKey?: () => void;
  /** Removes every settled record. The map keeps what was built. */
  onClearJobs?: () => void;
  /** Injected for tests; the default reaches an SDK adapter by dynamic import. */
  listModels?: ListModels;
  /** The immutable connection captured by the running job, if any. */
  liveConnection?: LiveConnection;
  /** The connection to an agent outside the app, where the edition has one: the provider list ends on its item,
   *  and while it stands the settings show oversight and what the device keeps, since that agent runs on a model of its own. */
  outside?: PanelOutsideProps;
}

export function ManageScreen({
  jobCount, jobInFlight = false,
  onDone, onNeedKey, onClearJobs, listModels = defaultListModels, liveConnection, outside,
}: ManageScreenProps) {
  const t = useT();
  const settings = useAgentConnection();
  const [provOpen, setProvOpen] = useState(false);
  /** Whether a choice's card hangs over the rows under it, each from its opening until it has left. */
  const [provCard, setProvCard] = useState(false);
  const [modelCard, setModelCard] = useState(false);

  /** The running job's connection the next-job notice was given for; a later job earns its own. */
  const noted = useRef<LiveConnection | null>(null);

  /** Reports that a connection change will not affect the running job. */
  const noteNextJob = useCallback(() => {
    if (!liveConnection || noted.current === liveConnection) return;
    noted.current = liveConnection;
    showToast(t('agent.setup_manage_next_job'), 'info');
  }, [liveConnection, t]);

  const provider = settings.provider;
  /** An agent outside the app is connected, in a provider's place. */
  const lent = connectedAgent(outside?.link) !== undefined;
  const model = settings.model[provider] ?? '';
  const customBaseUrl = settings.customBaseUrl;
  /** Whether the address rows stand: they follow the provider once its card no longer hangs over their place. */
  const custom = provider === 'custom' && !lent;
  const [addressed, setAddressed] = useState(custom);
  if (!provCard && addressed !== custom) setAddressed(custom);

  const endpoint = useEndpointReading({ listModels, onFiled: noteNextJob });
  const { models, needsEndpoint: down, allowManual } = endpoint;
  const listing = endpoint.status === 'loading';

  // The rosters go with the key: what an endpoint can run is an answer about the credential that
  // asked for it, and the next key on this provider deserves to have its own asked.
  const forget = useCallback(() => forgetKeyAndRosters(provider), [provider]);

  /** What the connection is still missing. The endpoint gap is the one this screen can create (a check
   *  that failed outright), and Done reads the whole answer: the screen is the door to idle, and idle
   *  says it can carry an order. */
  const gaps = connectionGaps(settings);
  /** Something is still missing of the connection the next job runs on; an outside agent's needs nothing of it. */
  const owed = !lent && gaps.length > 0;
  /** A provider's connection is held on this device, under an outside agent's too. */
  const keyed = !lent || isConnected(settings);
  useSyncExternalStore(subscribeCatalog, catalogVersion);
  const labels = modelLabels(models, (id) => catalogModelName(provider, id, customBaseUrl));
  const modelItems: FloatMenuItem[] = models.map((id, index) => {
    const name = labels.get(id) ?? id;
    return { id, text: name, label: index === 0 ? t('agent.setup_default_model_entry', { name }) : name };
  });
  /** The verdict under the address field; empty where the address answered. */
  const endpointNote = endpoint.endpointNote === null ? '' : t(ENDPOINT_NOTES[endpoint.endpointNote]);
  /** The verdict last given, which a line that is folding away still reads. */
  const [verdict, setVerdict] = useState(endpointNote);
  if (endpointNote !== '' && verdict !== endpointNote) setVerdict(endpointNote);

  const clearQuestion = jobInFlight ? 'agent.setup_manage_clear_pause_q' : 'agent.setup_manage_clear_q';
  const anonymous = provider === 'custom' && settings.customAuth === 'none';
  const forgetLabel = anonymous ? 'agent.setup_manage_disconnect' : 'agent.setup_manage_forget_key';
  // Removing the armed credential stops the job running on it, so the question says so.
  const forgetQuestion = anonymous
    ? (jobInFlight ? 'agent.setup_manage_disconnect_pause_q' : 'agent.setup_manage_disconnect_q')
    : (jobInFlight ? 'agent.setup_manage_forget_pause_q' : 'agent.setup_manage_forget_q');

  return (
    <div data-testid="manage-screen" style={WRAP_STYLE}>
      <div style={CHAIN_STYLE}>
        <FloatMenu
          data-testid="manage-prov-row"
          aria-label={t('agent.setup_pick_provider')}
          open={provOpen}
          onOpen={() => { setProvOpen(true); setProvCard(true); }}
          onClose={() => setProvOpen(false)}
          onExitComplete={() => setProvCard(false)}
          onPick={(id) => {
            if (id === OUTSIDE_ITEM) { if (!lent) outside?.onPair(); return; }
            // A provider chosen in the outside agent's place ends that agent's connection.
            if (lent) outside?.onEnd();
            if (settings.chooseProvider(id as ProviderId) === 'needs-key') onNeedKey?.();
            noteNextJob();
          }}
          activeId={lent ? OUTSIDE_ITEM : provider}
          items={providerItems(t, outside !== undefined, jobInFlight && !lent)}
          // Ending the outside agent's connection stops its job, which only its own row does, after asking.
          {...(lent && jobInFlight ? { unavailable: t('agent.outside_busy') } : {})}
          row={lent ? <SetupProviderFace row={outsideFace(t)} mark={null} /> : (
            <span data-testid="manage-prov-face" data-provider={provider} style={ROW_INNER}>
              <span style={{ color: INK, display: 'inline-flex', flex: '0 0 auto' }}>
                <Icon id="pw-check" size={15} />
              </span>
              <span style={{ whiteSpace: 'nowrap' }}>{providerName(provider, t)}</span>
            </span>
          )}
        />
        <AnimatePresence initial={false}>
          {addressed && (
          <Disclosure key="endpoint" testId="manage-endpoint-reveal" spaceAfter={CHAIN_GAP} style={{ marginBottom: -CHAIN_GAP }}>
            <div style={CHAIN_STYLE}>
            <div style={LABEL_STYLE}>
              {t('agent.setup_manage_endpoint')}
            </div>
            {/* The field and its verdict note are one flex child: an empty note has no height, so
                the model row stands the chain's own gap below the field, and a verdict opens its
                line under the field when it arrives. */}
            <div>
              <EndpointField
                testId="manage-endpoint-input"
                value={endpoint.draft}
                bad={endpoint.bad}
                onChange={endpoint.edit}
                onEnter={endpoint.confirm}
                // The check's wait stands inside the field it is about.
                trailing={listing && !endpoint.bad ? <Spinner size={13} color={INK} /> : null}
              />
              {/* The verdict line opens on the shared unfold beat rather than pushing the model row
                  down in one frame; the node stays mounted either way (the quiet is a verdict). */}
              <Disclosure open={endpointNote !== ''} spaceBefore={2}>
                <div data-testid="manage-endpoint-note" style={{ ...NOTE_STYLE, color: DANGER_INK }}>
                  {endpointNote === '' ? verdict : endpointNote}
                </div>
              </Disclosure>
              {/* A local-network http address carries the key and the conversation unencrypted. */}
              <Disclosure open={endpointNote === '' && isLocalNetworkHttp(endpoint.draft)} spaceBefore={2}>
                <div data-testid="manage-endpoint-plain" style={NOTE_STYLE}>{t('agent.setup_note_local_http')}</div>
              </Disclosure>
            </div>
            </div>
          </Disclosure>
          )}
        </AnimatePresence>
        {lent ? null : (
        <>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div data-testid="manage-model-label" style={LABEL_STYLE}>{t('agent.setup_manage_model')}</div>
          <Pill on="plate" variant="quiet" data-testid="manage-refresh-models" disabled={listing}
            onClick={endpoint.refresh}>
            {t('agent.setup_refresh_models')}
          </Pill>
        </div>
        <ModelPicker
          key={`${provider}|${customBaseUrl}`}
          model={model}
          face={labels.get(model) ?? modelName(provider, model, customBaseUrl)}
          items={modelItems}
          allowManual={allowManual}
          listing={listing}
          // A custom endpoint's address field carries the one listing spinner.
          loader={provider !== 'custom'}
          hint={QUIRKS[provider].modelHintKey !== undefined ? t(QUIRKS[provider].modelHintKey) : undefined}
          onPick={(id) => { settings.setModel(id); noteNextJob(); }}
          onCard={setModelCard}
        />
        <AnimatePresence initial={false}>
          {down && (
            <Disclosure key="blocked" spaceBefore={CHAIN_GAP} style={{ marginTop: -CHAIN_GAP }}>
              <p data-testid="manage-model-blocked" style={NOTE_STYLE}>
                <InfoLine>{t('agent.setup_manage_model_needs_endpoint')}</InfoLine>
              </p>
            </Disclosure>
          )}
        </AnimatePresence>
        </>
        )}
      </div>

      <div>
        {lent ? null : <EffortControl held={provCard || modelCard} onChange={noteNextJob} />}
        <OversightRow value={settings.oversight} onChange={settings.setOversight} />
      </div>

      {/* What this device keeps, one row each: its name, how much there is, and the action that clears it. */}
      <Cell testId="manage-verbs" style={{ padding: KEPT_CELL_PAD }}>
        {keyed && (
        <KeptRow icon="pw-key" name={t('agent.setup_manage_key')} fact={t(anonymous ? 'agent.setup_manage_no_key' : SHARES_ORIGIN ? 'agent.setup_manage_this_visit' : 'agent.setup_manage_on_device')}>
          <ConfirmPill testId="manage-forget-key" on="inset" title={t(forgetQuestion)} actLabel={t(forgetLabel)} help="agent-setup" onConfirm={forget}>
            {t(anonymous ? 'agent.setup_manage_disconnect' : 'agent.setup_manage_key_clear')}
          </ConfirmPill>
        </KeptRow>
        )}
        <KeptRow
          divided={keyed}
          icon="pw-history"
          name={t('agent.history_past_jobs')}
          fact={jobCount === 0 ? t('agent.setup_manage_jobs_none') : t('agent.setup_manage_jobs_count', { n: jobCount })}
          factTestId="manage-jobs-count"
        >
          <ConfirmPill
            testId="manage-clear-jobs"
            on="inset"
            disabled={jobCount === 0}
            title={t(clearQuestion, { n: jobCount })}
            actLabel={t('agent.setup_manage_clear_jobs')}
            help="agent-setup"
            onConfirm={() => onClearJobs?.()}
          >
            {t('agent.setup_manage_jobs_clear')}
          </ConfirmPill>
        </KeptRow>
      </Cell>

      <div style={FOOT_STYLE}>
        <div style={ACTION_ROW}>
          {/* Done is the door to idle: it waits while anything is missing and names the first gap. */}
          <PrimaryAction
            data-testid="manage-done"
            data-gated={owed || undefined}
            {...(owed ? { 'data-gap': gaps[0] } : {})}
            disabled={owed}
            onClick={onDone}
          >
            {t('agent.setup_done')}
          </PrimaryAction>
        </div>
      </div>
    </div>
  );
}

/** The oversight row: its name, the three levels and the chosen level's caption. */
export function OversightRow({ value, onChange }: { value: Oversight; onChange: (o: Oversight) => void }) {
  const t = useT();
  return (
    <div style={GROUP_STYLE}>
      <div style={LABEL_STYLE}>
        {t('agent.setup_oversight')}
      </div>
      <SegmentedControl
        value={value}
        options={OVERSIGHTS}
        onChange={onChange}
        render={(o) => t(OVERSIGHT_COPY[o].label)}
        idPrefix="agent-oversight"
      />
      <p data-testid="manage-oversight-caption" style={NOTE_STYLE}>
        {t(OVERSIGHT_COPY[value].caption)}
      </p>
    </div>
  );
}

const ROW_INNER: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 };
