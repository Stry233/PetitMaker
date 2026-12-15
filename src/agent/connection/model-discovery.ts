/*
 * Asking a connection what it runs: the model list through the provider's own adapter under a
 * deadline, the key check behind setup (a refused key is forgotten), the roster a connection's
 * picker reads, and filing a custom endpoint. Each answer that arrives after its asker moved on is
 * dropped (`isCurrent`), so a late reply never touches the connection.
 */
import type { ErrorClass } from '../core/types';
import { classify } from '../core/errors';
import { buildAdapter } from '../providers/connect';
import { QUIRKS, type ProviderId, type ProviderRegion } from '../providers/defaults';
import { toRawFailure } from '../providers/http-failure';
import { withDeadline } from '../../platform/async/abort';
import { assistantModels, catalogProvider, ensureModelCatalog, suggestedModels } from '../providers/model-catalog';
import { forgetRoster, forgetRosters, rememberedRoster, rememberRoster, rosterKey } from './model-roster';
import { isConnected, runnerSettings, useAgentConnection } from './connection-store';

/** Maximum duration of a model-list request to the selected endpoint. */
const MODELS_DEADLINE_MS = 8000;
/** Longest a model listing waits for the live capability download; the bundled extract answers past it. */
const CATALOG_WAIT_MS = 2500;
const catalogSoon = (): Promise<void> => Promise.race([ensureModelCatalog(), new Promise<void>((resolve) => setTimeout(resolve, CATALOG_WAIT_MS))]);

/** Runs a model listing under the model-list deadline, linked to the asker's `signal`. It settles
 *  once either stops it, even where the request ignores its signal; the deadline's failure reads as
 *  the endpoint's silence, which is unreachable. */
async function withModelsDeadline<T>(run: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal, timeout = MODELS_DEADLINE_MS): Promise<T> {
  const deadline = withDeadline(timeout, signal);
  const stopped = new Promise<never>((_resolve, reject) => {
    const stop = (): void => reject(signal?.aborted
      ? signal.reason
      : new Error(`The endpoint answered nothing in ${Math.round(timeout / 1000)}s; the request timed out.`));
    if (deadline.signal.aborted) stop();
    else deadline.signal.addEventListener('abort', stop, { once: true });
  });
  // Promise.race attaches handlers to both, so neither late rejection goes unhandled.
  try {
    return await Promise.race([run(deadline.signal), stopped]);
  } finally {
    deadline.dispose();
  }
}

/** A typed id need not occur in /models. Verify one short turn without history, tools or
 *  map data. Only the error class crosses into the UI, never the endpoint's response body. */
export async function checkCustomModel(id: string, signal: AbortSignal): Promise<ErrorClass | null> {
  const state = useAgentConnection.getState();
  if (state.provider !== 'custom' || !state.customBaseUrl || !id.trim()) return 'config';
  if (!isConnected(state)) return 'auth';
  if (signal.aborted) return 'abort';
  try {
    const adapter = buildAdapter(runnerSettings(state));
    return await withModelsDeadline<ErrorClass | null>(async (bounded) => {
      const stream = adapter.stream({
        model: id, system: 'Reply briefly.', messages: [{ role: 'user', text: 'Reply with OK.' }],
        tools: [], sameModel: false, maxOutputTokens: 64,
      }, bounded);
      let answered = false;
      for await (const event of stream) {
        if (event.t === 'error') return event.error.cls;
        if (event.t === 'text' && event.delta.trim()) answered = true;
        if (event.t === 'done') {
          return answered && (event.stop === 'stop' || event.stop === 'length') ? null : 'unknown';
        }
      }
      return 'unknown';
    }, signal, 20_000);
  } catch {
    return signal.aborted ? 'abort' : 'network';
  }
}

export interface ListModelsRequest { provider: ProviderId; apiKey: string; customBaseUrl?: string; region?: ProviderRegion }
/** Lists the models `cfg` can run; `signal` stops the request once its asker has moved on. */
export type ListModels = (cfg: ListModelsRequest, signal?: AbortSignal) => Promise<string[]>;

/** Lists models through the selected provider's own adapter, whose SDK loads on first use. */
export function defaultListModels(cfg: ListModelsRequest, signal?: AbortSignal): Promise<string[]> {
  // A platform with no model list a browser can read is answered from the capability catalog.
  if (QUIRKS[catalogProvider(cfg.provider, cfg.customBaseUrl)].listsModels === false) return catalogSoon().then(
    () => suggestedModels(cfg.provider, cfg.customBaseUrl),
  );
  return withModelsDeadline(async (bounded) => {
    const metadata = catalogSoon();
    const ids = await buildAdapter({
      providerId: cfg.provider, apiKey: cfg.apiKey,
      ...(cfg.region === undefined ? {} : { region: cfg.region }),
      ...(cfg.customBaseUrl ? { customBaseUrl: cfg.customBaseUrl } : {}),
    }).listModels(bounded);
    await metadata;
    return assistantModels(cfg.provider, ids, cfg.customBaseUrl);
  }, signal);
}

/** Statuses a server answers for a path it does not serve. */
const NOT_SERVED: ReadonlySet<number> = new Set([404, 405]);

/** The address a custom endpoint is asked at once more: the same host and path with `/v1` added,
 *  which many OpenAI-compatible relays serve their API under alone. None where the path already
 *  ends in a version segment (`/v1`, `/v4`, `/v1beta`). */
function versionedAddress(base: string): string | null {
  let url: URL;
  try { url = new URL(base); } catch { return null; }
  const path = url.pathname.replace(/\/+$/, '');
  if (/\/v\d+[a-z0-9]*$/i.test(path)) return null;
  url.pathname = `${path}/v1`;
  return url.toString().replace(/\/+$/, '');
}

/**
 * Lists `request`'s models. A custom address that lists none (an empty answer, which is also how the
 * SDK reads a reply that is no model list, such as a relay's web page, or a 404 or 405) is asked once
 * more at its versioned address on the same host; `customBaseUrl` names that address where it listed
 * models. Every other failure, and the typed address's answer where the second lists nothing, stand.
 */
async function listOrVersioned(request: ListModelsRequest, listModels: ListModels, signal?: AbortSignal): Promise<{ ids: string[]; customBaseUrl?: string }> {
  const ask = (req: ListModelsRequest): Promise<string[]> => (signal === undefined ? listModels(req) : listModels(req, signal));
  let first: { ids: string[] } | { err: unknown };
  try { first = { ids: await ask(request) }; } catch (err: unknown) { first = { err }; }
  const unserved = 'ids' in first ? first.ids.length === 0 : NOT_SERVED.has(toRawFailure(first.err, false).status ?? 0);
  const retry = request.provider === 'custom' && request.customBaseUrl ? versionedAddress(request.customBaseUrl) : null;
  if (unserved && retry !== null && signal?.aborted !== true) {
    try {
      const ids = await ask({ ...request, customBaseUrl: retry });
      if (ids.length > 0) return { ids, customBaseUrl: retry };
    } catch {
      // The typed address's own answer is the one reported.
    }
  }
  if ('err' in first) throw first.err;
  return first;
}

/** Remembers a listing's answer and files the versioned address it was found at, roster first, so
 *  a reading that follows the changed address finds the list held. */
function keepListing(provider: ProviderId, base: string, listed: { ids: string[]; customBaseUrl?: string }): void {
  rememberRoster(rosterKey(provider, listed.customBaseUrl ?? base), listed.ids);
  if (listed.customBaseUrl !== undefined) useAgentConnection.getState().setCustomBaseUrl(listed.customBaseUrl);
}

/**
 * Records that the custom endpoint answered a listing the page could read: its list, or a refusal
 * that carries a status of its own. Silence and a refusal of web pages are no such answer, and
 * neither is a list read from the catalog without asking the address.
 */
function noteAnswer(provider: ProviderId, base: string, err?: unknown): void {
  if (provider !== 'custom' || base === '' || QUIRKS[catalogProvider(provider, base)].listsModels === false) return;
  if (err !== undefined && !((toRawFailure(err, false).status ?? 0) > 0)) return;
  useAgentConnection.getState().noteEndpointAnswer();
}

/** How a key check ended: no request made, the models listed (and remembered), the key refused
 *  (and forgotten), the listing failed otherwise (the endpoint stays usable, since a model can be
 *  entered by hand), or the asker moved on. */
type KeyCheck = 'skipped' | 'listed' | 'refused' | 'unlisted' | 'stale';

/**
 * Checks `apiKey` for `id` by listing its models, without choosing one. A custom provider's key is
 * never sent before its endpoint is explicit. A refused key is forgotten; an explicit provider
 * choice outlives it.
 */
export async function checkKey(id: ProviderId, apiKey: string, listModels: ListModels, isCurrent: () => boolean): Promise<KeyCheck> {
  const base = useAgentConnection.getState().customBaseUrl;
  if ((apiKey === '' && id !== 'custom') || (id === 'custom' && base === '')) return 'skipped';
  const region = runnerSettings(useAgentConnection.getState()).region;
  try {
    const request: ListModelsRequest = { provider: id, apiKey, ...(region === undefined ? {} : { region }), ...(base ? { customBaseUrl: base } : {}) };
    const listed = await listOrVersioned(request, listModels);
    if (!isCurrent()) return 'stale';
    keepListing(id, base, listed);
    noteAnswer(id, base);
    return 'listed';
  } catch (err: unknown) {
    if (!isCurrent()) return 'stale';
    noteAnswer(id, base, err);
    if (classify(toRawFailure(err, false)).cls !== 'auth') return 'unlisted';
    const state = useAgentConnection.getState();
    const explicit = state.providerPinned && state.provider === id;
    state.forgetKey(id);
    if (explicit) state.pinProvider(id);
    return 'refused';
  }
}

/** Asks for a connection's model list, remembering the answer while the asker is current. */
export type RosterAsk = (signal: AbortSignal, isCurrent: () => boolean) => Promise<readonly string[]>;

/**
 * The connection's model list: the remembered answer at once, else the request to make for it.
 * `fresh` retires the remembered answer first.
 */
export function loadRoster(
  cfg: ListModelsRequest & { customBaseUrl: string }, listModels: ListModels, fresh: boolean,
): { held: readonly string[] } | { ask: RosterAsk } {
  const key = rosterKey(cfg.provider, cfg.customBaseUrl);
  if (fresh) forgetRoster(key);
  const held = rememberedRoster(key);
  if (held) return { held };
  const { customBaseUrl, region, ...rest } = cfg;
  const request: ListModelsRequest = { ...rest, ...(region === undefined ? {} : { region }), ...(customBaseUrl ? { customBaseUrl } : {}) };
  return {
    ask: (signal, isCurrent) => listOrVersioned(request, listModels, signal).then((listed) => {
      if (isCurrent()) {
        keepListing(cfg.provider, cfg.customBaseUrl, listed);
        noteAnswer(cfg.provider, cfg.customBaseUrl);
      }
      return listed.ids;
    }, (err: unknown) => {
      if (isCurrent()) noteAnswer(cfg.provider, cfg.customBaseUrl, err);
      throw err;
    }),
  };
}

/** What a failed model listing says of its endpoint: `unreachable` when nothing answered or no
 *  request could be built, `blocked` when a server answered but lets no web page read it, `no-list`
 *  when a server answered without a model catalog, which proves nothing about generation. */
export function endpointCheckVerdict(err: unknown): 'unreachable' | 'blocked' | 'no-list' {
  const cls = classify(toRawFailure(err, false)).cls;
  if (cls === 'cors') return 'blocked';
  return cls === 'network' || cls === 'config' ? 'unreachable' : 'no-list';
}

/** Forgets `id`'s key and every remembered roster: what an endpoint can run is an answer about the
 *  credential that asked, and the next key deserves its own. */
export function forgetKeyAndRosters(id: ProviderId): void {
  forgetRosters();
  useAgentConnection.getState().forgetKey(id);
}

/** Files a typed custom endpoint, retiring its remembered roster. The stored address, empty when
 *  the sanitizer refused it, and whether it is the address already filed. */
export function fileEndpoint(raw: string): { stored: string; same: boolean } {
  const was = useAgentConnection.getState().customBaseUrl;
  const stored = useAgentConnection.getState().setCustomBaseUrl(raw);
  if (stored !== '') forgetRoster(rosterKey('custom', stored));
  return { stored, same: stored === was };
}
