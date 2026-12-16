import { httpFailureKind, QUOTA_WORDING } from '../../platform/remote/http-failure';
import { redactAddresses, redactSecrets } from '../../platform/remote/redact';
import type { ErrorClass, TurnError } from './types';

interface RawFailure { status?: number; message: string; retryAfterMs?: number; aborted?: boolean }

// Context-window and request-size messages across supported providers.
const OVERFLOW_MESSAGE = /context.length|maximum context|too many tokens|prompt is too long|exceed context limit/i;
// A request body the host would not take, whatever it holds: gateways and proxies word a 413 these ways.
const SIZE_MESSAGE = /request entity too large|payload too large|content too large|request (?:body )?(?:is )?too large|request exceeds the maximum size/i;
// Browser, Node, Safari and SDK connection-failure messages.
const NETWORK_MESSAGE = /failed to fetch|networkerror|network error|econnreset|enotfound|load failed|connection error|socket hang up|other side closed|^(?:typeerror: )?terminated$/i;
// SDK, gateway and local idle-stream timeout messages.
const TIMEOUT_MESSAGE = /timed out|timeout/i;

/** Empty successful-response messages emitted by supported SDKs and adapters. */
const SILENCE_MESSAGE = /response with no body|no response body|no status code or body|without producing a Message/i;

/** Adapter message for a successful response that carried no frames. Classified as retryable overload. */
export const PROVIDER_SILENCE = 'The provider sent no response body.';

/** Adapter message for a custom endpoint that answered a request the page may not read: it sends no
 *  cross-origin permission. Carried with status 0, which classifies as `cors`. */
export const CROSS_ORIGIN_REFUSAL = 'The endpoint answered, but does not allow requests from web pages.';

/** Adapter message for a custom endpoint at a local-network http address that nothing answered, not
 *  even a request the page may not read, where the page holds no local network permission: the
 *  browser's own block reads exactly as a gateway that is down. */
export const LOCAL_NETWORK_SILENCE = 'Nothing answered at the local network address; the browser may have blocked the connection.';

/** A stream that closed before the provider said its turn was over: what arrived is no whole answer,
 *  so the turn is retried as a dropped connection is. */
export const STREAM_CUT: TurnError = { cls: 'network', detail: 'The provider closed the stream before its answer was finished.' };

/**
 * Custom-endpoint configuration error raised before any request. This prevents an absent base URL
 * from falling through to an SDK's default host with the user's private-gateway key.
 */
export const NO_ENDPOINT_ADDRESS = 'No endpoint address is configured for the custom provider; nothing was sent.';

/** The one wording above, as the pattern `classify` reads it by. */
const CONFIG_MESSAGE = /no endpoint address is configured/i;

/**
 * A refusal that asks something of the account, not of the key: a provider that serves a key only
 * once its account is linked, verified or completed answers 401 or 403 in these words. Read as a
 * refused key, it would have the user throw away a key that works.
 */
const ACCOUNT_MESSAGE = /bind your [\w ]*account|real-name verif|email verification|complete your profile/i;

/** Model-specific absence or invalidity messages. Bare `not found` remains an endpoint error. */
const MODEL_MESSAGE = new RegExp([
  "invalid value for 'model'",
  'invalid model',
  'unknown model',
  'model_not_found',
  'model not found',
  'no such model',
  'not a valid model',
  'no endpoints found',
  'unsupported model',
  'has no provider supported',
  'model does not exist',
  'model `[^`]*` (?:does not exist|not found)',
  "model '[^']*' (?:does not exist|not found)",
  'model "[^"]*" (?:does not exist|not found)',
].join('|'), 'i');

/** Classifies failures using abort state, then status, then provider-message patterns. */
export function classify(input: RawFailure): TurnError {
  const { status, message, retryAfterMs, aborted } = input;
  const cls = classifyCls(status, message, aborted);
  return { cls, detail: message, retryAfterMs, status };
}

function classifyCls(status: number | undefined, message: string, aborted: boolean | undefined): ErrorClass {
  if (aborted) return 'abort';
  if (status !== undefined) {
    if ((status === 401 || status === 403) && ACCOUNT_MESSAGE.test(message)) return 'account';
    // A platform that lists a model it does not serve refuses it with 401 or 403 as well: the key works.
    if ((status === 401 || status === 403) && MODEL_MESSAGE.test(message)) return 'model';
    const kind = httpFailureKind(status, message);
    if (kind === 'auth' || kind === 'quota' || kind === 'rate-limit') return kind;
    // Status zero represents the custom adapter's opaque browser response.
    if (status === 0) return 'cors';
    // A 404 is a model error only when the response identifies the model.
    if (status === 404 && /\bmodel\b/i.test(message)) return 'model';
    if (kind === 'server') return 'overloaded'; // Anthropic overloaded_error and every other 5xx fold in here
  }
  // Configuration failures precede provider-message matching because no request was made.
  if (CONFIG_MESSAGE.test(message)) return 'config';
  if (message === LOCAL_NETWORK_SILENCE) return 'local-network';
  // SDK empty-response messages precede text parsed from provider bodies.
  if (SILENCE_MESSAGE.test(message)) return 'overloaded';
  if (QUOTA_WORDING.test(message)) return 'quota';
  if (OVERFLOW_MESSAGE.test(message)) return 'overflow';
  // Overflow precedes model matching because context-limit messages also name the model.
  if (MODEL_MESSAGE.test(message)) return 'model';
  if (NETWORK_MESSAGE.test(message) || TIMEOUT_MESSAGE.test(message)) return 'network';
  return 'unknown';
}

/** Whether the provider refused the request for the size of its body, which pictures make most of. */
export function isSizeFault(error: TurnError): boolean {
  return error.status === 413 || SIZE_MESSAGE.test(error.detail);
}

/** The most of a provider's message an error shows, in characters. */
const SAID_MAX = 200;

/**
 * What the provider answered a request it refused for a reason no class names, as the error shows
 * it: one line without keys or addresses, cut to length. Undefined for a fault with no status, which
 * is no provider's answer, and for a class whose own sentence says what happened.
 */
export function providerSaid(error: TurnError): string | undefined {
  if (error.cls !== 'unknown' || error.status === undefined) return undefined;
  const line = redactAddresses(redactSecrets(error.detail)).replace(/\s+/g, ' ').trim();
  if (line === '') return undefined;
  return line.length > SAID_MAX ? `${line.slice(0, SAID_MAX - 1)}…` : line;
}

const RETRYABLE: ReadonlySet<ErrorClass> = new Set(['rate-limit', 'overloaded', 'network']);

/** Refusals of the account itself (its key, its balance, its standing), which every job on it meets alike. */
const ACCOUNT_REFUSALS: ReadonlySet<ErrorClass> = new Set(['auth', 'quota', 'account']);

export function refusesAccount(cls: ErrorClass): boolean {
  return ACCOUNT_REFUSALS.has(cls);
}

export function isRetryable(cls: ErrorClass): boolean {
  return RETRYABLE.has(cls);
}

