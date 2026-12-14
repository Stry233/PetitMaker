/**
 * Whether a connection's model is sent pictures. A single-vendor provider is read from its own
 * metadata. Where model ids are no authority (`Quirks.vision.probe`: a custom endpoint, an
 * aggregator) one small request per session asks the endpoint itself, unless a catalog lists the
 * model as text only: it confirms what a catalog promises and decides what nothing describes, so it
 * can add the capability as well as remove it. Verdicts key on endpoint and model without retaining
 * or hashing credentials. A failed probe records nothing, leaving the prior in force.
 */
import { endpointKey, QUIRKS, type ProviderId } from './defaults';
import { catalogPriors, customModelFor, modelCapabilities } from './model-catalog';
import { probeVision } from './vision-probe';
import { buildAdapter, type AdapterConfig } from './connect';
import { createSignal } from '../../core/base/signal';
import { withDeadline } from '../../platform/async/abort';

/** A probe unanswered for this long is given up as a fault, so a silent endpoint can be asked again. */
const PROBE_DEADLINE_MS = 60_000;

const VERDICTS = new Map<string, boolean>();
const IN_FLIGHT = new Set<string>();

/** Counts filed verdicts, so a reader can subscribe to a new one landing. */
const filed = createSignal(0);

export function visionKey(provider: ProviderId, customBaseUrl: string | undefined, model: string): string {
  return `${provider}|${endpointKey(provider, customBaseUrl) ?? ''}|${model}`;
}

function knownVision(key: string): boolean | undefined {
  return VERDICTS.get(key);
}

/** Notifies when a new verdict is filed. */
export function subscribeVisionVerdicts(listener: () => void): () => void {
  return filed.subscribe(listener);
}

/** The number of verdicts filed so far, for `useSyncExternalStore`. */
export function visionVerdictsVersion(): number {
  return filed.get();
}

type ProbeConnection = AdapterConfig & { model: string };

/**
 * What the catalog says of the model reading pictures: the endpoint's own entry, then, on a seat
 * that can check it, the other providers' entries for the same id where they agree. Undefined
 * where nothing describes the id.
 */
function listedVision(provider: ProviderId, customBaseUrl: string | undefined, model: string): boolean | undefined {
  const own = modelCapabilities(provider, model, customBaseUrl)?.input;
  if (own) return own.includes('image');
  if (!QUIRKS[provider].vision.probe) return undefined;
  const elsewhere = catalogPriors(provider, model, customBaseUrl).flatMap((c) => c.input ? [c.input.includes('image')] : []);
  return elsewhere.length > 0 && elsewhere.every((reads) => reads === elsewhere[0]) ? elsewhere[0] : undefined;
}

/** Asks for the connection's vision verdict if it is worth asking for and not already known or in flight. */
export function ensureVisionVerdict(conn: ProbeConnection): void {
  if (!QUIRKS[conn.providerId].vision.probe) return;
  if (conn.model === '' || (conn.apiKey === '' && !(conn.providerId === 'custom' && conn.customBaseUrl))) return;
  if (customModelFor(conn.providerId, conn.model, conn.customBaseUrl)) return; // the user's row decides
  if (listedVision(conn.providerId, conn.customBaseUrl, conn.model) === false) return; // a listed text-only model is safe unprobed
  const key = visionKey(conn.providerId, conn.customBaseUrl, conn.model);
  if (VERDICTS.has(key) || IN_FLIGHT.has(key)) return;
  IN_FLIGHT.add(key);
  const deadline = withDeadline(PROBE_DEADLINE_MS);
  void probeVision(buildAdapter(conn), conn.model, deadline.signal)
    .then((probe) => {
      VERDICTS.set(key, probe.vision);
      filed.emit(filed.get() + 1);
    })
    .catch(() => {
      // A fault is not an answer: the prior stands, and the next mount may ask again.
    })
    .finally(() => {
      deadline.dispose();
      IN_FLIGHT.delete(key);
    });
}

/** Whether the connection's model reads images: a probe verdict, then the capability catalog, then the id. */
export function readsImages(provider: ProviderId, customBaseUrl: string | undefined, model: string): boolean {
  // The user's own row says it outright, over any probe.
  const row = customModelFor(provider, model, customBaseUrl);
  if (row) return row.image === true;
  return knownVision(visionKey(provider, customBaseUrl, model))
    ?? listedVision(provider, customBaseUrl, model)
    ?? QUIRKS[provider].vision.guess(model);
}
