/** Live capability data supplements the models a connected account can actually use. */
import { endpointKey, MODEL_CATALOG_URL, PROVIDER_IDS, providerForEndpoint, QUIRKS, type ProviderId } from './defaults';
import snapshot from './model-catalog.snapshot.json';
import { createSignal } from '../../core/base/signal';
import { activeTarget } from '../../platform/build/deploy-targets';
import { withDeadline } from '../../platform/async/abort';
import type { ModelCapabilities } from '../core/adapter';
import { customCapabilities, type CustomModel } from './custom-models';

export { MODEL_CATALOG_URL };

/** A failed download is retried after this long, up to the attempt cap; one success serves the session. */
const RETRY_MS = 30_000;
const ATTEMPTS_MAX = 3;
/** The catalog is several megabytes; slow cross-border links need well over the probe deadline to deliver it. */
const CATALOG_DEADLINE_MS = 20_000;

type Catalog = Partial<Record<ProviderId, Record<string, ModelCapabilities>>>;

/** Capability extract bundled with the build, so effort and vision controls do not depend on reaching the live catalog. */
const MODEL_CATALOG_SNAPSHOT = snapshot as unknown as { takenAt: string; providers: Catalog };
/** The page's merged catalog: the bundled snapshot, overlaid by the live download once it lands. */
let catalog: Catalog = { ...MODEL_CATALOG_SNAPSHOT.providers };
/** Native discovery per provider and endpoint (`nativeKey`); it wins over the catalog entry. */
const native = new Map<string, Record<string, ModelCapabilities>>();
/** Download bookkeeping: whether one download succeeded, how many were tried and when the last
 *  began (the retry pacing), and the download in flight that concurrent callers share. */
let loaded = false;
let attempts = 0;
let lastAttempt = 0;
let pending: Promise<void> | undefined;
/** Bumped with every change to `catalog` or `native`, the key `useSyncExternalStore` readers watch. */
let version = 0;
const catalogChanged = createSignal();

export const catalogVersion = (): number => version;
export const subscribeCatalog = (listener: () => void): (() => void) => catalogChanged.subscribe(listener);

function changed(): void {
  version++;
  catalogChanged.emit();
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.length < 200) : undefined;
const positive = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;

/** Accepts data fields only; remote URLs, headers and request-body overrides are never used. */
function parseCapabilities(value: unknown): ModelCapabilities {
  const m = record(value);
  const modalities = record(m.modalities ?? m.architecture);
  const limit = record(m.limit);
  const options = Array.isArray(m.reasoning_options) ? m.reasoning_options.map(record) : [];
  const effort = options.find((o) => o.type === 'effort');
  const budget = options.find((o) => o.type === 'budget_tokens');
  const parameters = strings(m.supported_parameters);
  return {
    ...(typeof m.name === 'string' && m.name.length < 200 ? { name: m.name } : {}),
    ...(typeof m.tool_call === 'boolean' ? { tools: m.tool_call } : parameters ? { tools: parameters.includes('tools') } : {}),
    ...(strings(modalities.input ?? modalities.input_modalities) ? { input: strings(modalities.input ?? modalities.input_modalities) } : {}),
    ...(strings(modalities.output ?? modalities.output_modalities) ? { output: strings(modalities.output ?? modalities.output_modalities) } : {}),
    ...(typeof m.reasoning === 'boolean' ? { reasoning: m.reasoning } : {}),
    ...(effort ? { efforts: strings(effort.values)?.filter((v) => /^[a-z]+$/.test(v)) } : {}),
    ...(budget ? { budget: { min: positive(budget.min) ?? 1024, max: positive(budget.max) } } : {}),
    ...(positive(limit.context ?? m.context_length) ? { context: positive(limit.context ?? m.context_length) } : {}),
    ...(positive(limit.output) ? { maxOutput: positive(limit.output) } : {}),
  };
}

export function parseModelCatalog(value: unknown): Catalog {
  const root = record(value);
  const result: Catalog = {};
  for (const id of PROVIDER_IDS) {
    const models: Record<string, ModelCapabilities> = Object.create(null);
    for (const source of [...(QUIRKS[id].catalogSources ?? [])].reverse()) {
      for (const [name, data] of Object.entries(record(record(root[source]).models))) {
        if (name.length < 200) models[name] = parseCapabilities(data);
      }
    }
    if (Object.keys(models).length) result[id] = models;
  }
  return result;
}

/** One bounded, credential-free download per session, retaining live data over the bundled extract. */
export function ensureModelCatalog(force = false): Promise<void> {
  if (pending) return pending;
  if (!activeTarget().liveModelCatalog) return Promise.resolve();
  if (!force && (loaded || attempts >= ATTEMPTS_MAX || Date.now() - lastAttempt < RETRY_MS)) return Promise.resolve();
  const controller = withDeadline(CATALOG_DEADLINE_MS);
  attempts++;
  lastAttempt = Date.now();
  pending = (async () => {
    try {
      const response = await fetch(MODEL_CATALOG_URL, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!response.ok) return;
      const next = parseModelCatalog(await response.json());
      if (!Object.keys(next).length) return;
      catalog = { ...MODEL_CATALOG_SNAPSHOT.providers, ...next };
      loaded = true;
      changed();
    } catch {
      // Capability discovery must not prevent a connection or generation.
    } finally {
      controller.dispose();
      pending = undefined;
    }
  })();
  return pending;
}

/** The provider whose catalog entries and model rules describe a connection. */
export function catalogProvider(provider: ProviderId, endpoint?: string): ProviderId {
  const key = endpointKey(provider, endpoint);
  return key === undefined ? provider : providerForEndpoint(key) ?? provider;
}

const nativeKey = (provider: ProviderId, endpoint?: string) => `${provider}|${endpointKey(provider, endpoint) ?? ''}`;

/** Native list capabilities take precedence; account availability stays in the returned ID list. */
export function rememberNativeModels(provider: ProviderId, rows: unknown[], endpoint?: string): void {
  const models: Record<string, ModelCapabilities> = Object.create(null);
  for (const row of rows) {
    const m = record(row);
    if (typeof m.id === 'string' && m.id.length < 200) models[m.id] = parseCapabilities(m);
  }
  native.set(nativeKey(provider, endpoint), models);
  changed();
}

/** The id a catalog lists a model under: a fine-tune's base model, and no `models/` prefix. */
const catalogId = (id: string): string => id.startsWith('ft:') ? id.split(':')[1] ?? id : id.replace(/^models\//, '');

/** A provider's catalog entry for `name`, dated or not. A model the live catalog no longer lists
 *  keeps what the bundled extract says of it. */
function listed(provider: ProviderId, name: string): ModelCapabilities | undefined {
  const undated = name.replace(/-\d{4}-?\d{2}-?\d{2}$/, '');
  const bundled = MODEL_CATALOG_SNAPSHOT.providers[provider];
  return catalog[provider]?.[name] ?? catalog[provider]?.[undated] ?? bundled?.[name] ?? bundled?.[undated];
}

/** What the catalog and native discovery say of a model, before any row the user wrote for it.
 *  `endpoint` may be any URL a reader holds; only a custom connection's URL selects a native list. */
export function catalogCapabilities(provider: ProviderId, id: string, endpoint?: string): ModelCapabilities | undefined {
  const remote = listed(catalogProvider(provider, endpoint), catalogId(id));
  const direct = native.get(nativeKey(provider, endpoint))?.[id];
  return remote || direct ? { ...remote, ...direct } : undefined;
}

/** The user's model lists, by custom endpoint address (`connection-store.ts` keeps them current). */
let customTable: Record<string, CustomModel[]> = {};

export function setCustomModelTable(table: Record<string, CustomModel[]>): void {
  if (table === customTable) return;
  customTable = table;
  changed();
}

/** The row the user wrote for `id` on this custom endpoint, if any. */
export function customModelFor(provider: ProviderId, id: string, endpoint?: string): CustomModel | undefined {
  if (provider !== 'custom' || !endpoint) return undefined;
  return customTable[endpoint]?.find((m) => m.id === id);
}

/** What a model can do: a row the user wrote for it stands over the catalog. */
export function modelCapabilities(provider: ProviderId, id: string, endpoint?: string): ModelCapabilities | undefined {
  const base = catalogCapabilities(provider, id, endpoint);
  const row = customModelFor(provider, id, endpoint);
  if (!row) return base;
  // A note or an empty limits panel must not discard native token limits or detected modalities.
  if (!row.reasoning) return { ...base, ...customCapabilities(row) };
  const { budget: _budget, efforts: _efforts, effortValues: _values, ...rest } = base ?? {};
  return { ...rest, ...customCapabilities(row) };
}

/**
 * What the rest of the catalog says of an id: the entry of the provider a vendor prefix names
 * (`vendor/name`), else every other provider's entry for the id, which may disagree. A prior for a
 * seat whose ids are no authority, where a served model may differ from its namesake; never an
 * answer about the connection.
 */
export function catalogPriors(provider: ProviderId, id: string, endpoint?: string): ModelCapabilities[] {
  const described = catalogProvider(provider, endpoint);
  const others = PROVIDER_IDS.filter((other) => other !== described);
  const full = catalogId(id);
  const find = (other: ProviderId, name: string) => listed(other, name) ?? listed(other, name.toLowerCase());
  const slash = full.indexOf('/');
  const name = slash > 0 ? full.slice(slash + 1) : undefined;
  if (name !== undefined) {
    const vendor = full.slice(0, slash).toLowerCase();
    const publisher = others.find((other) => other === vendor || QUIRKS[other].catalogSources?.includes(vendor));
    const entry = publisher && find(publisher, name);
    if (entry) return [entry];
  }
  return others.flatMap((other) => find(other, full) ?? (name === undefined ? undefined : find(other, name)) ?? []);
}

function unrelated(id: string): boolean {
  return /(?:^|[-/])(?:embedding|embeddings|rerank|tts|whisper|dall-e|sora|veo|lyria)(?:[-/]|$)|realtime|transcrib|(?:^|-)audio(?:-|$)|(?:^|-)image(?:-|$)|^gpt-.*-instruct$/.test(id)
    && !/^qwen.*instruct$/.test(id);
}

export function assistantModels(provider: ProviderId, ids: readonly string[], endpoint?: string): string[] {
  const quirks = QUIRKS[catalogProvider(provider, endpoint)];
  const usable = [...new Set(ids)].filter((id) => {
    const c = modelCapabilities(provider, id, endpoint);
    if (c?.tools === false || c?.output && !c.output.includes('text') || c?.input && !c.input.includes('text')) return false;
    if (c?.tools === true && c.output?.includes('text')) return true;
    if (unrelated(id)) return false;
    return quirks.chatModelIds?.test(id) ?? true;
  });
  const preferred = quirks.preferredModels?.find((id) => usable.includes(id));
  return preferred ? [preferred, ...usable.filter((id) => id !== preferred)] : usable;
}

/** Public suggestions do not assert that a key has access to these models. */
export function suggestedModels(provider: ProviderId, endpoint?: string): string[] {
  return assistantModels(provider, Object.keys(catalog[catalogProvider(provider, endpoint)] ?? {}), endpoint);
}

export function __resetModelCatalog(): void {
  catalog = { ...MODEL_CATALOG_SNAPSHOT.providers };
  native.clear();
  loaded = false;
  attempts = 0;
  lastAttempt = 0;
  changed();
}
