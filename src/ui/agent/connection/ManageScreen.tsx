/*
 * The connection settings: provider, custom endpoint, model, thinking effort and oversight, in that
 * dependency order, then what this device keeps, without changing the session phase. Connection
 * changes apply to the next job; oversight changes apply at the next tool call.
 */
import { useEditorStore } from '../../../state/store';
import { useEffectEvent } from '../../primitives/use-effect-event';
import { Pill } from '../../primitives/Pill';
import { providerName } from '../../../i18n/terms/providers';
import { EffortControl } from './EffortControl';
import { LimitsControl } from './LimitsControl';
import { CustomModelList } from './CustomModelList';
import { ModelChooser } from './ModelChooser';
import { ModelPicker } from './ModelPicker';
import {
  OVERSIGHTS, QUIRKS, catalogCapabilities, type CustomModel, type LiveConnection, type Oversight, type ProviderId,
  defaultListModels, forgetKeyAndRosters, type ListModels,
} from '../../../agent/panel';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence } from 'framer-motion';
import { Disclosure } from '../../primitives/Disclosure';
import { useT } from '../../../i18n/context';
import type { I18nKey } from '../../../i18n/keys';
import { FloatMenu, type FloatMenuItem } from '../../primitives/FloatMenu';
import { InfoLine } from '../../primitives/InfoLine';
import { ConfirmPill } from '../parts/ConfirmPill';
import { SegmentedControl } from '../../primitives/SegmentedControl';
import { Spinner } from '../../primitives/Spinner';
import { DANGER_INK, INK, MUTED, TRACK } from '../../design/tokens';
import { CELL_PAD } from '../panel-skin';
import { ACTION_ROW, PrimaryAction } from '../parts/actions';
import { Cell } from '../parts/Cell';
import { Icon, type IconId } from '../parts/sprite';
import { ONE_LINE, text } from '../parts/text';
import { connectionGaps, useAgentConnection } from '../../../agent/boot';
import { useEndpointReading } from './use-endpoint-reading';
import { EndpointField } from '../parts/EndpointField';
import { prettyModel } from './pretty-model';
import {
  CHAIN_GAP, CHAIN_STYLE, FOOT_STYLE, GROUP_STYLE, LABEL_STYLE, NOTE_STYLE, OVERSIGHT_COPY,
  PROVIDER_ROSTER, WRAP_STYLE,
} from './setup-parts';
import { showToast } from '../../../platform/channels/toast-bus';

/** The verdict line under the address field, by what the endpoint reading found. */
const ENDPOINT_NOTES: Record<NonNullable<ReturnType<typeof useEndpointReading>['endpointNote']>, I18nKey> = {
  invalid: 'agent.setup_endpoint_invalid',
  http: 'agent.setup_endpoint_http',
  unavailable: 'agent.setup_list_unavailable',
  blocked: 'agent.error_cors',
};

const AUTO_LIST_LIMIT = 10;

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
}

export function ManageScreen({
  jobCount, jobInFlight = false,
  onDone, onNeedKey, onClearJobs, listModels = defaultListModels, liveConnection,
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
  const model = settings.model[provider] ?? '';
  const customBaseUrl = settings.customBaseUrl;
  /** Whether the address rows stand: they follow the provider once its card no longer hangs over their place. */
  const [addressed, setAddressed] = useState(provider === 'custom');
  if (!provCard && addressed !== (provider === 'custom')) setAddressed(provider === 'custom');

  const endpoint = useEndpointReading({ listModels, onFiled: noteNextJob });
  const { needsEndpoint: down, allowManual } = endpoint;
  // The picker, chooser and cutoff must agree even if an endpoint repeats an id or returns blanks.
  const models = useMemo(() => [...new Set(endpoint.models.map((id) => id.trim()).filter(Boolean))], [endpoint.models]);
  const listing = endpoint.status === 'loading';

  // The rosters go with the key: what an endpoint can run is an answer about the credential that
  // asked for it, and the next key on this provider deserves to have its own asked.
  const forget = useCallback(() => forgetKeyAndRosters(provider), [provider]);

  /** What the connection is still missing. The endpoint gap is the one this screen can create (a check
   *  that failed outright), and Done reads the whole answer: the screen is the door to idle, and idle
   *  says it can carry an order. */
  const gaps = connectionGaps(settings);
  const modelItems: FloatMenuItem[] = models.map((id, index) => ({
    id,
    label: index === 0 ? t('agent.setup_default_model_entry', { name: prettyModel(id) }) : prettyModel(id),
  }));
  /** A custom endpoint's own model list, where the user wrote one; else the rows its listing gives. */
  const ownRows = provider === 'custom' && customBaseUrl !== '' ? settings.customModels[customBaseUrl] : undefined;
  const customized = ownRows !== undefined;
  // Without a custom list, the picker still offers the endpoint's original roster.
  const listRows: readonly CustomModel[] = ownRows ?? [];
  const pickerItems: FloatMenuItem[] = customized
    ? ownRows.map((m) => ({ id: m.id, label: m.name || prettyModel(m.id) }))
    : modelItems;
  const setModal = useEditorStore((s) => s.setModal);
  const choosing = useEditorStore((s) => s.modals.modelChooser);
  // A refresh belongs to this endpoint and credential only. Background discovery alone never
  // overwrites a saved selection, and leaving settings dismisses its dependent window.
  const [fetching, setFetching] = useState<{ url: string; stamp: number | undefined; inWindow: boolean } | null>(null);
  const stamp = settings.keyStamp.custom;
  useEffect(() => () => setModal('modelChooser', false), [setModal, provider, customBaseUrl, stamp]);
  const fetchAvailable = () => {
    setFetching({ url: customBaseUrl, stamp, inWindow: choosing });
    if (!listing) endpoint.refresh();
  };
  /** The ticked ids become the list; a model it already held keeps its settings, and a new one takes
   *  the name the endpoint's listing gives it. */
  const saveChosen = (ids: string[]) => {
    const held = new Map(listRows.map((m) => [m.id, m]));
    settings.setCustomModels(ids.map((id) => {
      const kept = held.get(id);
      if (kept) return kept;
      const name = catalogCapabilities('custom', id, customBaseUrl)?.name;
      return name && name !== id ? { id, name } : { id };
    }));
    setModal('modelChooser', false);
    noteNextJob();
  };
  const finishFetch = useEffectEvent(() => {
    if (!fetching || listing) return;
    setFetching(null);
    if (provider !== 'custom' || fetching.url !== customBaseUrl || stamp !== fetching.stamp
      || (fetching.inWindow && !choosing)) return;
    if (endpoint.status !== 'ready' || models.length === 0) {
      showToast(t('agent.setup_list_unavailable'), 'warning');
      return;
    }
    if (models.length > AUTO_LIST_LIMIT) {
      setModal('modelChooser', true);
      return;
    }
    // No confirmation for short lists. Keep manually added ids and any per-model limits.
    saveChosen([...new Set([...listRows.map((row) => row.id), ...models])]);
  });
  useEffect(() => { finishFetch(); }, [fetching, listing, models, endpoint.status, provider, customBaseUrl, stamp, choosing]);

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
            if (settings.chooseProvider(id as ProviderId) === 'needs-key') onNeedKey?.();
            noteNextJob();
          }}
          activeId={provider}
          items={[
            ...PROVIDER_ROSTER.map((id) => ({ id, label: providerName(id, t) })),
            { id: 'custom', label: providerName('custom', t), separated: true },
          ]}
          row={(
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
            </div>
            </div>
          </Disclosure>
          )}
        </AnimatePresence>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div data-testid="manage-model-label" style={LABEL_STYLE}>{t('agent.setup_manage_model')}</div>
          {/* A custom endpoint's list carries its own "get models" press. */}
          {provider !== 'custom' && (
            <Pill on="plate" variant="quiet" data-testid="manage-refresh-models" disabled={listing}
              onClick={endpoint.refresh}>
              {t('agent.setup_refresh_models')}
            </Pill>
          )}
        </div>
        <ModelPicker
          key={`${provider}|${customBaseUrl}`}
          model={model}
          items={pickerItems}
          allowManual={allowManual}
          listing={listing}
          // A custom endpoint's address field carries the one listing spinner.
          loader={provider !== 'custom'}
          hint={QUIRKS[provider].modelHintKey !== undefined ? t(QUIRKS[provider].modelHintKey) : undefined}
          onPick={(id) => { settings.setModel(id); noteNextJob(); }}
          onCard={setModelCard}
        />
        {provider === 'custom' && !down && (
          <CustomModelList
            key={JSON.stringify([customBaseUrl, stamp])}
            models={listRows}
            renderEffort={(id) => <EffortControl model={id} held={provCard || modelCard} onChange={noteNextJob} />}
            customized={customized}
            onChange={(rows) => { settings.setCustomModels(rows); noteNextJob(); }}
            fetching={!!fetching || endpoint.draft.trim() !== customBaseUrl}
            onFetch={fetchAvailable}
            onRestore={() => { settings.restoreCustomModels(); noteNextJob(); }}
          />
        )}
        {provider === 'custom' && (
          <ModelChooser
            listed={models}
            // Before the user picks any, nothing is ticked: the list is the endpoint's until then.
            chosen={ownRows?.map((m) => m.id) ?? []}
            listing={listing}
            onRefresh={fetchAvailable}
            onSave={saveChosen}
          />
        )}
        <AnimatePresence initial={false}>
          {down && (
            <Disclosure key="blocked" spaceBefore={CHAIN_GAP} style={{ marginTop: -CHAIN_GAP }}>
              <p data-testid="manage-model-blocked" style={NOTE_STYLE}>
                <InfoLine>{t('agent.setup_manage_model_needs_endpoint')}</InfoLine>
              </p>
            </Disclosure>
          )}
        </AnimatePresence>
      </div>

      <div>
        {/* Listed models own their controls. A manually typed id still needs a place to edit them. */}
        {!down && !listRows.some((row) => row.id === model) && (
          <LimitsControl onChange={noteNextJob}>
            <EffortControl model={model} held={provCard || modelCard} onChange={noteNextJob} />
          </LimitsControl>
        )}
        <OversightRow value={settings.oversight} onChange={settings.setOversight} />
      </div>

      {/* What this device keeps, one row each: its name, how much there is, and the action that clears it. */}
      <Cell testId="manage-verbs" style={{ padding: `0 ${KEPT_END}px 0 ${CELL_PAD}px` }}>
        <KeptRow icon="pw-key" name={t('agent.setup_manage_key')} fact={t(anonymous ? 'agent.setup_manage_no_key' : 'agent.setup_manage_on_device')}>
          <ConfirmPill testId="manage-forget-key" on="inset" title={t(forgetQuestion)} actLabel={t(forgetLabel)} help="agent-setup" onConfirm={forget}>
            {t(anonymous ? 'agent.setup_manage_disconnect' : 'agent.setup_manage_key_clear')}
          </ConfirmPill>
        </KeptRow>
        <KeptRow
          divided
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
            data-gated={gaps.length > 0 || undefined}
            {...(gaps.length > 0 ? { 'data-gap': gaps[0] } : {})}
            disabled={gaps.length > 0}
            onClick={onDone}
          >
            {t('agent.setup_done')}
          </PrimaryAction>
        </div>
      </div>
    </div>
  );
}

/** One thing the device keeps: its glyph and name, a fact about it on one line, and the control that clears it. */
function KeptRow({ icon, name, fact, factTestId, divided = false, children }: {
  icon: IconId;
  name: string;
  fact: string;
  factTestId?: string;
  /** A hairline separates it from the row above. */
  divided?: boolean;
  children: ReactNode;
}) {
  return (
    <div style={{ ...KEPT_ROW, ...(divided ? { borderTop: `1px solid ${TRACK}` } : null) }}>
      <span style={{ color: MUTED, display: 'grid', flex: 'none' }}><Icon id={icon} size={15} /></span>
      <span style={{ ...text.label, flex: 'none' }}>{name}</span>
      <span data-testid={factTestId} title={fact} style={{ ...text.note, ...ONE_LINE, flex: 1, minWidth: 0 }}>{fact}</span>
      {children}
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
/** A kept row is a fingertip tall; its clearing pill stands this far from the cell's end. */
const KEPT_ROW: CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, height: 48 };
const KEPT_END = 8;
