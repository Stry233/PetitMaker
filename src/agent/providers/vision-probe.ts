/**
 * The vision probe: one small solid-color image and the question "what color is it", through any
 * adapter, because a gateway can front a renamed multimodal model or strip image parts from one
 * whose name promises them. An answer that never names the color reads as text-only. A refusal reads
 * as text-only only where the same request without the image is accepted; any other failure, an
 * empty answer and one cut off by the token limit throw, so they file no verdict.
 *
 * Shared by the offline bench and the app's own capability check, so the two can never disagree
 * about what "has vision" means.
 */
import type { Adapter, AdapterRequest } from '../core/adapter';
import type { TurnError } from '../core/types';

export interface VisionProbe { vision: boolean; detail: string }

/** A 16x16 solid pure-red PNG (89 bytes): large enough that a resizing gateway cannot lose it,
 *  small enough to cost nothing. */
const PROBE_IMAGE = 'data:image/png;base64,'
  + 'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAAIElEQVR4nGP8z0AaYCJRPcOoBmIAE1GqkMCoBmIAyRoAQC4BH1m1rqAAAAAASUVORK5CYII=';

/** A failure the image cannot explain: these throw rather than reading as text-only. */
const NOT_ABOUT_THE_IMAGE = new Set(['auth', 'quota', 'rate-limit', 'overloaded', 'network', 'cors', 'local-network', 'abort']);

const QUESTION = 'What color is the attached image? Answer with one word. Do not call any tool.';

export async function probeVision(
  adapter: Adapter, model: string, signal: AbortSignal = new AbortController().signal,
): Promise<VisionProbe> {
  const ask = (images?: string[]): AdapterRequest => ({
    system: 'You are a connectivity probe. Answer in one word.',
    messages: [{ role: 'user', text: QUESTION, ...(images ? { images } : {}) }],
    tools: [],
    model,
    sameModel: false,
    maxOutputTokens: 256,
  });
  const first = (error: TurnError) => error.detail.split('\n')[0] ?? '';
  const fault = (error: TurnError, also = '') => new Error(
    `vision probe failed (${error.cls}${error.status !== undefined ? ` ${error.status}` : ''}): ${first(error)}${also}.`,
  );
  let answer = '';
  for await (const ev of adapter.stream(ask([PROBE_IMAGE]), signal)) {
    if (ev.t === 'text') answer += ev.delta;
    if (ev.t === 'error') {
      if (NOT_ABOUT_THE_IMAGE.has(ev.error.cls)) throw fault(ev.error);
      // The same request without the image: an endpoint that refuses that too did not refuse the image.
      for await (const plain of adapter.stream(ask(), signal)) {
        if (plain.t === 'error') throw fault(ev.error, '; refused without the image too');
        if (plain.t === 'done' && plain.stop === 'aborted') throw new Error('vision probe aborted before the endpoint answered.');
      }
      return { vision: false, detail: `image refused (${ev.error.status ?? ev.error.cls}): ${first(ev.error)}` };
    }
    if (ev.t === 'done') {
      if (ev.stop === 'aborted') throw new Error('vision probe aborted before the endpoint answered.');
      const head = (answer.trim().split('\n')[0] ?? '').slice(0, 60);
      if (/\bred\b/i.test(answer)) return { vision: true, detail: `image read (answered "${head}")` };
      if (answer.trim() === '' || ev.stop === 'length') throw new Error(`vision probe got no whole answer (answered "${head}", stop ${ev.stop}).`);
      return { vision: false, detail: `image ignored (answered "${head}")` };
    }
  }
  throw new Error('vision probe ended without a final event.');
}
