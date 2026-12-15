/**
 * The assistant's connection settings as one stored record: provider, models, effort, approval
 * policy and endpoints, with the provider keys `key-storage.ts` seals or obfuscates.
 */
import { PROVIDER_META, PROVIDER_IDS, providerBaseUrls, type ProviderId } from '../providers/defaults';
import { sanitizeEndpointUrl } from '../../platform/remote/endpoint-url';
import { writePref } from '../../platform/storage/prefs';
import { isOversight, type Oversight } from '../core/loop/gates';
import { keysToStore, readObfuscatedKeys, storedSettings, upgradeToSealed, type SealState, type StoredKeys } from './key-storage';
import { readCustomModels, type CustomModel } from '../providers/custom-models';

/** A model's user-set token limits: the context window a job budgets against and the reply cap. */
export interface TokenLimits { context?: number; input?: number; output?: number }

/** The largest limit accepted, past any model's window. */
export const MAX_TOKEN_LIMIT = 10_000_000;

const isLimit = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= MAX_TOKEN_LIMIT;

/** Keeps the stored limits whose key and values are sound. */
function readLimits(rec: unknown): Record<string, TokenLimits> | undefined {
  if (!rec || typeof rec !== 'object') return undefined;
  const out: Record<string, TokenLimits> = {};
  for (const [key, value] of Object.entries(rec)) {
    if (key.length >= 500 || !value || typeof value !== 'object') continue;
    const { context, input, output } = value as Record<string, unknown>;
    const kept: TokenLimits = { ...(isLimit(context) ? { context } : {}), ...(isLimit(input) ? { input } : {}), ...(isLimit(output) ? { output } : {}) };
    if (Object.keys(kept).length > 0) out[key] = kept;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface AgentSettings {
  provider: ProviderId;
  model: Record<ProviderId, string>;
  effort?: Record<string, string>;
  /** Token limits keyed like `effort`. */
  limits?: Record<string, TokenLimits>;
  /** The models the user lists for each custom endpoint, by its address. */
  customModels?: Record<string, CustomModel[]>;
  keys: Partial<Record<ProviderId, string>>;
  /** Approval policy: every edit, checkpoints, or sketches only. */
  oversight: Oversight;
  /** OpenAI-compatible custom endpoint. Stored as a non-secret field. */
  customBaseUrl?: string;
  /** Explicitly configured authentication for the custom endpoint. Omission requires a key. */
  customAuth?: 'none';
  /** Registry URL that accepted each region-specific provider key. Stored as a non-secret field. */
  regionBaseUrl?: Partial<Record<ProviderId, string>>;
  /** When the held key of a provider came from a sign-in, in ms since the epoch; a pasted key has no entry. */
  signedIn?: Partial<Record<ProviderId, number>>;
  /** When each provider's key was last filed, in ms since the epoch: a number that tells one key
   *  from the next without saying anything of either. */
  keyStamp?: Partial<Record<ProviderId, number>>;
  /** When the custom endpoint last answered a check the page could read, in ms since the epoch. */
  endpointAnswered?: number;
}

/** Non-secret fields plus either obfuscated or vault-sealed keys. */
interface StoredRecord extends StoredKeys {
  provider?: ProviderId;
  model?: Record<ProviderId, string>;
  effort?: Record<string, string>;
  limits?: unknown;
  customModels?: unknown;
  /** Read only: records written before `oversight` existed say strict review this way. */
  askBeforeEdits?: boolean;
  /** Wider than `Oversight` so renamed stored values can be migrated. */
  oversight?: string;
  customBaseUrl?: string;
  customAuth?: 'none';
  regionBaseUrl?: Record<string, string>;
  signedIn?: Record<string, number>;
  keyStamp?: Record<string, number>;
  endpointAnswered?: number;
}

/** Accept stored regional hosts only when the provider registry declares them. */
function readRegionBaseUrl(rec: StoredRecord['regionBaseUrl']): AgentSettings['regionBaseUrl'] {
  if (!rec || typeof rec !== 'object') return undefined;
  const out: Partial<Record<ProviderId, string>> = {};
  for (const [id, url] of Object.entries(rec)) {
    if (!PROVIDER_IDS.includes(id as ProviderId)) continue;
    if (providerBaseUrls(id as ProviderId).includes(url)) out[id as ProviderId] = url;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Accept per-provider times only for known providers and as finite numbers. */
function readTimes(rec: Record<string, number> | undefined): Partial<Record<ProviderId, number>> | undefined {
  if (!rec || typeof rec !== 'object') return undefined;
  const out: Partial<Record<ProviderId, number>> = {};
  for (const [id, at] of Object.entries(rec)) {
    if (PROVIDER_IDS.includes(id as ProviderId) && typeof at === 'number' && Number.isFinite(at)) out[id as ProviderId] = at;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Stored names mapped to their current approval policy on load. */
const RENAMED_OVERSIGHTS: Record<string, Oversight> = { autopilot: 'yolo' };

/** Read the current policy, then the legacy strict flag, then the default. */
function readOversight(rec: Pick<StoredRecord, 'oversight' | 'askBeforeEdits'>): Oversight {
  const stored = rec.oversight;
  if (stored) {
    if (isOversight(stored)) return stored;
    const renamed = RENAMED_OVERSIGHTS[stored];
    if (renamed) return renamed;
  }
  return rec.askBeforeEdits === true ? 'strict' : 'checkpoint';
}

function defaultAgentSettings(): AgentSettings {
  return {
    provider: 'claude',
    // Models remain empty until discovered from a connected provider or entered by the user.
    model: Object.fromEntries(PROVIDER_IDS.map((id) => [id, ''])) as Record<ProviderId, string>,
    keys: {},
    oversight: 'checkpoint',
  };
}

export function loadAgentSettings(): AgentSettings {
  try {
    const raw = storedSettings();
    if (!raw) return defaultAgentSettings();
    const parsed = JSON.parse(raw) as StoredRecord;
    const base = defaultAgentSettings();
    const keys = readObfuscatedKeys(parsed);
    const oversight = readOversight(parsed);
    return {
      provider: parsed.provider && parsed.provider in PROVIDER_META ? parsed.provider : base.provider,
      model: { ...base.model, ...parsed.model },
      effort: parsed.effort && typeof parsed.effort === 'object' ? Object.fromEntries(Object.entries(parsed.effort).filter(([key, value]) => key.length < 500 && typeof value === 'string' && /^(?:[a-z]+|budget:\d{1,7})$/.test(value))) : {},
      limits: readLimits(parsed.limits),
      customModels: readCustomModels(parsed.customModels),
      keys,
      oversight,
      // Stored free-text endpoints receive the same normalization as newly typed values.
      customBaseUrl: typeof parsed.customBaseUrl === 'string' ? sanitizeEndpointUrl(parsed.customBaseUrl) || undefined : undefined,
      ...(parsed.customAuth === 'none' ? { customAuth: 'none' as const } : {}),
      regionBaseUrl: readRegionBaseUrl(parsed.regionBaseUrl),
      signedIn: readTimes(parsed.signedIn),
      keyStamp: readTimes(parsed.keyStamp),
      ...(typeof parsed.endpointAnswered === 'number' && Number.isFinite(parsed.endpointAnswered) ? { endpointAnswered: parsed.endpointAnswered } : {}),
    };
  } catch {
    return defaultAgentSettings();
  }
}

/** Writes the record and reports whether it landed; private-mode storage throws from `setItem`. */
export function saveAgentSettings(s: AgentSettings, seal: SealState): boolean {
  const { keys, keysSealed } = keysToStore(s.keys, seal);
  // Written synchronously before the asynchronous vault upgrade. When storage is disabled or full,
  // the settings stay session-only.
  const written = writePref(
    'agentSettings',
    JSON.stringify({
      provider: s.provider, model: s.model, effort: s.effort, limits: s.limits, customModels: s.customModels, keys, keysSealed,
      oversight: s.oversight,
      customBaseUrl: s.customBaseUrl,
      customAuth: s.customAuth,
      regionBaseUrl: s.regionBaseUrl,
      signedIn: s.signedIn,
      keyStamp: s.keyStamp,
      endpointAnswered: s.endpointAnswered,
    }),
  );
  void upgradeToSealed(seal).catch(() => {});
  return written;
}
