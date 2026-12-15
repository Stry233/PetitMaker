/*
 * The assistant's connection: provider, per-provider model, oversight, effort, custom endpoint and
 * saved regional hosts, shared by setup, the panel and the runner. Keys stay in the credential store,
 * outside Zustand state; that store owns hydration order, revocation and persistence, and this one
 * mirrors which providers are connected.
 */
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import type { Oversight } from '../core/loop/gates';
import type { FailedOn } from '../core/types';
import { endpointKey, isRegionSplit, PROVIDER_IDS, QUIRKS, type ProviderId, type ProviderRegion } from '../providers/defaults';
import { createCredentialStore, type CredentialStore } from '../security/credential-store';
import type { TokenLimits } from '../security/settings-record';
import type { CustomModel } from '../providers/custom-models';
import { setCustomModelTable } from '../providers/model-catalog';
import { sanitizeEndpointUrl } from '../../platform/remote/endpoint-url';
import { forgetRosters } from './model-roster';

/** The mounted runner's stop: one page-wide registration. */
let stopLiveJob: (() => void) | undefined;

/** Registers or clears the running job's stop callback. */
export function setLiveJobStop(stop: (() => void) | undefined): void {
  stopLiveJob = stop;
}

function newCredentials(): CredentialStore {
  return createCredentialStore({
    stopJob: () => stopLiveJob?.(),
    fields: () => {
      const state = useAgentConnection.getState();
      return {
        ...(state.regionBaseUrl ? { regionBaseUrl: state.regionBaseUrl } : {}),
        provider: state.provider,
        model: state.model,
        oversight: state.oversight,
        effort: state.effort,
        // Always present, so clearing the last limit replaces the stored ones rather than leaving them.
        limits: state.limits,
        customModels: state.customModels,
        customBaseUrl: state.customBaseUrl || undefined,
        ...(Object.keys(state.signedIn).length > 0 ? { signedIn: state.signedIn } : {}),
        ...(Object.keys(state.keyStamp).length > 0 ? { keyStamp: state.keyStamp } : {}),
        ...(state.endpointAnswered !== undefined ? { endpointAnswered: state.endpointAnswered } : {}),
      };
    },
  });
}

/** The page's credential store, replaced only by `__resetAgentConnection`. */
let credentials = newCredentials();

export interface AgentConnectionState {
  provider: ProviderId;
  /** Per-provider model id, keyed like the stored record so switching providers keeps each pick. */
  model: Record<ProviderId, string>;
  oversight: Oversight;
  effort: Record<string, string>;
  /** User-set token limits, keyed like `effort` by provider, endpoint and model. */
  limits: Record<string, TokenLimits>;
  /** The models the user lists for each custom endpoint, by its address. */
  customModels: Record<string, CustomModel[]>;
  /** The `custom` provider's endpoint, already sanitized. Empty means none configured. */
  customBaseUrl: string;
  customAuth: 'key' | 'none';
  /** The explicitly saved host of each region-split provider; absent until one is saved. */
  regionBaseUrl: Partial<Record<ProviderId, string>> | undefined;
  /** Providers with a held key; secret values remain outside the store. */
  keyed: readonly ProviderId[];
  /** Whether the user explicitly selected the provider; transient setup-flow state. */
  providerPinned: boolean;
  /** When each held key that came from a sign-in was issued, in ms since the epoch. A pasted key has
   *  no entry, so a refusal of it asks for a key and a refusal of a signed-in one for a new sign-in. */
  signedIn: Partial<Record<ProviderId, number>>;
  /** When each provider's key was last filed, in ms since the epoch, later than the stamp before it:
   *  it changes whenever a key is replaced or signed in again, and says nothing of the key. */
  keyStamp: Partial<Record<ProviderId, number>>;
  /** When the custom endpoint last answered a check the page could read, in ms since the epoch,
   *  later than the stamp before it; undefined until one is answered. */
  endpointAnswered: number | undefined;
  /** Whether async sealed-key hydration is complete. */
  hydrated: boolean;

  /** Hydrates non-secret settings and sealed keys while preserving mutations made during the read. */
  hydrate(): Promise<void>;
  /** Files a provider credential; a blank custom key explicitly configures an unauthenticated endpoint. */
  connectKey(provider: ProviderId, key: string): void;
  /** Files the key a sign-in returned at `at`, and releases any provider pin: no key screen follows. */
  connectSignedIn(provider: ProviderId, key: string, at: number): void;
  /** Revokes a provider key and aborts work using the armed provider before removal. */
  forgetKey(provider?: ProviderId): void;
  setProvider(provider: ProviderId): void;
  /** Arms and pins an explicitly selected provider. */
  pinProvider(provider: ProviderId): void;
  /** Arms a connected provider, or pins one still owed a key; whether a key is owed. */
  chooseProvider(provider: ProviderId): 'armed' | 'needs-key';
  clearProviderPin(): void;
  setProviderRegion(provider: ProviderId, region: ProviderRegion): void;
  setModel(model: string): void;
  setOversight(oversight: Oversight): void;
  /** A settings row can edit its own effort without arming that model. */
  setEffort(effort: string, model?: string): void;
  /** Sets the armed model's token limits; an absent field reverts to the model's own. */
  setLimits(limits: TokenLimits): void;
  /** Replaces the model list of the current custom endpoint with the user's own, an empty one included. */
  setCustomModels(models: CustomModel[]): void;
  /** Drops the current custom endpoint's own list, returning it to what the endpoint lists. */
  restoreCustomModels(): void;
  /** Sanitizes the endpoint and returns the stored value. */
  setCustomBaseUrl(raw: string): string;
  /** Records that the custom endpoint answered a check the page could read. */
  noteEndpointAnswer(): void;
}

/** Whether the provider has a credential or an explicitly configured unauthenticated endpoint. */
export function isConnected(state: AgentConnectionState, provider?: ProviderId): boolean {
  const id = provider ?? state.provider;
  return state.keyed.includes(id) || (id === 'custom' && state.customAuth === 'none' && state.customBaseUrl !== '');
}

/** Missing request inputs in setup order: key, custom endpoint, then model. */
type ConnectionGap = 'key' | 'endpoint' | 'model';

export function connectionGaps(
  state: AgentConnectionState, provider?: ProviderId,
): readonly ConnectionGap[] {
  const id = provider ?? state.provider;
  const gaps: ConnectionGap[] = [];
  if (!isConnected(state, id)) gaps.push('key');
  if (id === 'custom' && state.customBaseUrl === '') gaps.push('endpoint');
  if ((state.model[id] ?? '') === '') gaps.push('model');
  return gaps;
}

/** Shared readiness test for setup completion, composer input and idle-panel selection. */
export function connectionReady(state: AgentConnectionState, provider?: ProviderId): boolean {
  return connectionGaps(state, provider).length === 0;
}

/** A region is known only when its endpoint was explicitly saved. */
export function providerRegion(state: AgentConnectionState, provider: ProviderId): ProviderRegion | undefined {
  const host = state.regionBaseUrl?.[provider];
  const index = host ? (QUIRKS[provider].baseUrls ?? []).indexOf(host) : -1;
  return index === 0 || index === 1 ? index : undefined;
}

/** Exact local matches reuse one saved destination; duplicates and incomplete routes stay undecided. */
export function providerForSavedKey(raw: string): ProviderId | 'ambiguous' | null {
  const key = raw.trim();
  if (!key) return null;
  const matches = credentials.holding(key);
  if (matches.length > 1) return 'ambiguous';
  const id = matches[0];
  if (!id) return null;
  const state = useAgentConnection.getState();
  if (id === 'custom' && !state.customBaseUrl) return 'ambiguous';
  if (isRegionSplit(id) && providerRegion(state, id) === undefined) return 'ambiguous';
  return id;
}

/** The armed connection a job launches with, its regional-host index derived from the saved host. */
export interface ArmedConnection {
  providerId: ProviderId; apiKey: string; model: string; oversight: Oversight;
  customBaseUrl?: string; region?: ProviderRegion; effort?: string;
  /** The armed model's user-set context, input and output limits, in tokens. */
  context?: number; maxInput?: number; maxOutput?: number;
  /** The armed provider's key stamp (`AgentConnectionState.keyStamp`); absent reads as 0. */
  keyStamp?: number;
  /** The custom endpoint's answer stamp (`AgentConnectionState.endpointAnswered`), where it is the one armed. */
  endpointAnswered?: number;
}

/** A custom endpoint as a record keeps it: its origin and path. An address can carry a credential
 *  in its query string, fragment or user info, and the session log is stored and exported. */
function recordedEndpoint(address: string): string {
  try {
    const url = new URL(address);
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return address.replace(/[?#].*$/, '').replace(/\/\/[^/]*@/, '//');
  }
}

/** The armed connection as an incident records it and as a repair is measured against it. */
export function connectionStamp(armed: Pick<ArmedConnection, 'providerId' | 'model' | 'customBaseUrl' | 'region' | 'keyStamp' | 'endpointAnswered'>): FailedOn {
  return {
    provider: armed.providerId, model: armed.model, keyStamp: armed.keyStamp ?? 0,
    ...(armed.customBaseUrl !== undefined ? { endpoint: recordedEndpoint(armed.customBaseUrl) } : {}),
    ...(armed.region !== undefined ? { region: armed.region } : {}),
    ...(armed.endpointAnswered !== undefined ? { answered: armed.endpointAnswered } : {}),
  };
}

/** Builds the runner's connection data, with the two situational fields absent when they do not apply. */
export function runnerSettings(state: AgentConnectionState): ArmedConnection {
  const providerId = state.provider;
  const out: ArmedConnection = {
    providerId,
    apiKey: credentials.key(providerId) ?? '',
    model: state.model[providerId] ?? '',
    oversight: state.oversight,
    effort: state.effort[effortKey(state)],
  };
  const limits = state.limits[effortKey(state)];
  if (limits?.context !== undefined) out.context = limits.context;
  if (limits?.input !== undefined) out.maxInput = limits.input;
  if (limits?.output !== undefined) out.maxOutput = limits.output;
  const endpoint = endpointKey(providerId, state.customBaseUrl);
  if (endpoint !== undefined) out.customBaseUrl = endpoint;
  if (providerRegion(state, providerId) === 1) out.region = 1;
  const stamp = state.keyStamp[providerId];
  if (stamp !== undefined) out.keyStamp = stamp;
  if (endpoint !== undefined && state.endpointAnswered !== undefined) out.endpointAnswered = state.endpointAnswered;
  return out;
}

/** `times` without `provider`'s entry. */
function without(times: Partial<Record<ProviderId, number>>, provider: ProviderId): Partial<Record<ProviderId, number>> {
  const { [provider]: _dropped, ...rest } = times;
  return rest;
}

function emptyModels(): Record<ProviderId, string> {
  return Object.fromEntries(PROVIDER_IDS.map((id) => [id, ''])) as Record<ProviderId, string>;
}

/** The connection facts this store mirrors from the credential store. */
function credentialState(): Pick<AgentConnectionState, 'keyed' | 'customAuth' | 'hydrated'> {
  return {
    keyed: credentials.keyed(),
    customAuth: credentials.isAnonymous('custom') ? 'none' : 'key',
    hydrated: credentials.hydrated,
  };
}

const INITIAL = {
  provider: 'claude', oversight: 'checkpoint', effort: {}, limits: {}, customModels: {}, customBaseUrl: '', customAuth: 'key',
  regionBaseUrl: undefined, keyed: [], providerPinned: false, signedIn: {}, keyStamp: {}, endpointAnswered: undefined, hydrated: false,
} as const satisfies Partial<AgentConnectionState>;

export const useAgentConnection: UseBoundStore<StoreApi<AgentConnectionState>> =
  create<AgentConnectionState>((set, get) => {
    /** One mutation: fold the patch in, then write the whole record. */
    function commit(patch: Partial<AgentConnectionState>): void {
      set(patch);
      credentials.persist();
    }

    /** The stamps with a new one for `provider`, later than its last. */
    function stamped(provider: ProviderId): Pick<AgentConnectionState, 'keyStamp'> {
      const stamps = get().keyStamp;
      return { keyStamp: { ...stamps, [provider]: Math.max(Date.now(), (stamps[provider] ?? 0) + 1) } };
    }

    return {
      ...INITIAL,
      model: emptyModels(),

      hydrate: async () => {
        await credentials.hydrate((stored) => {
          set({
            provider: stored.provider,
            model: { ...emptyModels(), ...stored.model },
            oversight: stored.oversight,
            effort: stored.effort ?? {},
            limits: stored.limits ?? {},
            customModels: stored.customModels ?? {},
            customBaseUrl: stored.customBaseUrl ?? '',
            signedIn: stored.signedIn ?? {},
            keyStamp: { ...stored.keyStamp, ...get().keyStamp },
            endpointAnswered: get().endpointAnswered ?? stored.endpointAnswered,
            regionBaseUrl: stored.regionBaseUrl,
            ...credentialState(),
          });
        });
        set(credentialState());
      },

      connectKey: (provider, key) => {
        const trimmed = key.trim();
        if (trimmed === '') {
          if (provider !== 'custom' || get().customBaseUrl === '') return;
          credentials.connectAnonymous(provider);
        } else {
          credentials.connect(provider, trimmed);
        }
        forgetRosters();
        commit({ provider, signedIn: without(get().signedIn, provider), ...stamped(provider), ...credentialState() });
      },

      connectSignedIn: (provider, key, at) => {
        credentials.connect(provider, key.trim());
        forgetRosters();
        commit({ provider, providerPinned: false, signedIn: { ...get().signedIn, [provider]: at }, ...stamped(provider), ...credentialState() });
      },

      forgetKey: (provider) => {
        const id = provider ?? get().provider;
        const armed = id === get().provider;
        if (!credentials.forget(id, armed)) return;
        forgetRosters();
        // Revoking the armed key also releases its transient provider pin.
        commit({ ...credentialState(), signedIn: without(get().signedIn, id), ...(armed ? { providerPinned: false } : {}) });
      },

      setProvider: (provider) => commit({ provider, providerPinned: false }),

      pinProvider: (provider) => commit({ provider, providerPinned: true }),
      chooseProvider: (provider) => {
        const connected = isConnected(get(), provider);
        commit({ provider, providerPinned: !connected });
        return connected ? 'armed' : 'needs-key';
      },
      clearProviderPin: () => set({ providerPinned: false }),

      setProviderRegion: (provider, region) => {
        const url = QUIRKS[provider].baseUrls?.[region];
        if (!url) return;
        forgetRosters();
        commit({ regionBaseUrl: { ...get().regionBaseUrl, [provider]: url } });
      },

      setModel: (model) => commit({ model: { ...get().model, [get().provider]: model } }),

      setEffort: (effort, model) => commit({ effort: { ...get().effort, [effortKey(get(), model)]: effort } }),
      setLimits: (limits) => {
        const { [effortKey(get())]: _old, ...rest } = get().limits;
        const kept: TokenLimits = {
          ...(limits.context !== undefined ? { context: limits.context } : {}),
          ...(limits.input !== undefined ? { input: limits.input } : {}),
          ...(limits.output !== undefined ? { output: limits.output } : {}),
        };
        commit({ limits: Object.keys(kept).length > 0 ? { ...rest, [effortKey(get())]: kept } : rest });
      },
      setCustomModels: (models) => {
        const endpoint = get().customBaseUrl;
        if (endpoint === '') return;
        // An id entered before discovery uses the active model's limits. Once it gets a
        // custom row, move those overrides with it so a later edit has a single source.
        const state = get();
        const limits = { ...state.limits };
        const rows = models.map((row) => {
          const key = effortKey(state, row.id);
          const saved = limits[key];
          if (state.provider !== 'custom' || !saved) return row;
          delete limits[key];
          return {
            ...(saved.context !== undefined ? { context: saved.context } : {}),
            ...(saved.input !== undefined ? { maxInput: saved.input } : {}),
            ...(saved.output !== undefined ? { maxOutput: saved.output } : {}),
            ...row,
          };
        });
        commit({ limits, customModels: { ...state.customModels, [endpoint]: rows } });
      },
      restoreCustomModels: () => {
        const { [get().customBaseUrl]: _old, ...rest } = get().customModels;
        commit({ customModels: rest });
      },
      setOversight: (oversight) => commit({ oversight }),

      setCustomBaseUrl: (raw) => {
        const url = sanitizeEndpointUrl(raw);
        commit({ customBaseUrl: url });
        return url;
      },

      noteEndpointAnswer: () => commit({ endpointAnswered: Math.max(Date.now(), (get().endpointAnswered ?? 0) + 1) }),
    };
  });

// The capability readers see the user's model rows as they change.
useAgentConnection.subscribe((state) => setCustomModelTable(state.customModels));

/** Restores the page's connection to its state before hydration, with an empty credential store. */
export function __resetAgentConnection(): void {
  credentials = newCredentials();
  useAgentConnection.setState({ ...INITIAL, model: emptyModels() });
}

/** Effort belongs to one provider, endpoint and model selection. */
export function effortKey(state: AgentConnectionState, model = state.model[state.provider]): string {
  return `${state.provider}|${state.provider === 'custom' ? state.customBaseUrl : ''}|${model}`;
}
