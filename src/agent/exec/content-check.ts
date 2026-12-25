/**
 * The local content check of the user's own text before a model reads it: the order, queued notes
 * and typed gate answers. A refused text answers the refusal line in the editor's language, quoting
 * what of it the check refuses.
 */
import { withDeadline } from '../../platform/async/abort';
import { loadImage } from '../../platform/async/load-image';
import { liveMapCheck } from '../../editor/review/edition-review';
import { reviewRaster } from '../../editor/review/map-capture';
import { ReviewWorkerLease, refusedSentences, reviewLongText, reviewText, reviewWindowRanges } from '../../pipelines/moderation';
import { translateFor } from '../../i18n/context';
import { isLocale, type Locale } from '../../core/model/locale';
import type { ScreenedText } from '../core/loop/loop';

/** One worker lease per module: orders arrive seconds apart, and an idle lease releases the worker on its own. */
const screeningLease = new ReviewWorkerLease();

/** Runs `check` under one bound, so a slow first worker load never holds it longer than a model turn would. */
async function bounded<T>(check: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const bound = withDeadline(8_000);
  try {
    return await check(bound.signal);
  } finally {
    bound.dispose();
  }
}

/** Whether the export text check refuses the user's text, checked whole however long it is; an
 *  unavailable check does not block because the model carries the policy. */
async function textRefused(text: string): Promise<boolean> {
  try {
    return !(await bounded((signal) => reviewLongText('description', text, signal, screeningLease))).allowed;
  } catch {
    return false;
  }
}

/** The parts of a refused text to quote; none when the search cannot finish. */
async function quotable(text: string): Promise<string[]> {
  try {
    return await bounded((signal) => refusedSentences('description', text, signal, screeningLease));
  } catch {
    return [];
  }
}

/** How long the check of one window of a carried conversation's words may take, in ms. The limit is
 *  each window's own, so it catches a check that stops answering and holds no text to a length. */
const CARRIED_WINDOW_MS = 60_000;

/** What the text check says of `words`, what people typed into a conversation a map file carries.
 *  All of it is read, however long, a window at a time: the first refusal decides (`refused`), and a
 *  window that gets no answer in its time, a check that cannot run, or one `stopped` because what it
 *  read is no longer asked about, leaves the words `unchecked`. Only `allowed` lets them leave in a
 *  file or come in from one. */
export function typedWordsChecked(words: string, stopped?: AbortSignal): Promise<'allowed' | 'refused' | 'unchecked'> {
  const answer = carriedChecks.then(() => checkTyped(words, stopped));
  carriedChecks = answer.catch(() => undefined);
  return answer;
}

/** The worker of these checks, apart from the one that screens an order, so neither finds the
 *  other's lease busy. */
const carriedLease = new ReviewWorkerLease();
/** The checks asked so far, one after another: a lease takes one request at a time, and a check
 *  asked while another runs waits for it. */
let carriedChecks: Promise<unknown> = Promise.resolve();

async function checkTyped(words: string, stopped?: AbortSignal): Promise<'allowed' | 'refused' | 'unchecked'> {
  if (words.trim() === '') return 'allowed';
  for (const [start, end] of reviewWindowRanges(words)) {
    if (stopped?.aborted) return 'unchecked';
    const bound = withDeadline(CARRIED_WINDOW_MS, stopped);
    try {
      if (!(await reviewText([{ field: 'description', text: words.slice(start, end) }], bound.signal, () => {}, carriedLease)).allowed) return 'refused';
    } catch {
      return 'unchecked';
    } finally {
      bound.dispose();
    }
  }
  return 'allowed';
}

function refusalText(locale: Locale, kind: ScreenedText, quoted: readonly string[]): string {
  if (quoted.length === 0) return translateFor(locale, kind === 'order' ? 'agent.refusal.order' : 'agent.refusal.content');
  // Each quote stands as its own paragraph of the reply.
  const quotes = quoted.map((text) => translateFor(locale, 'agent.refusal.quote', { text })).join('\n\n');
  return translateFor(locale, kind === 'order' ? 'agent.refusal.order_quoted' : 'agent.refusal.note_quoted', { quotes });
}

/** `LoopDeps.screen`: the refusal line for a refused text, null for an allowed one. */
export async function screenText(text: string, uiLocale: string | undefined, kind: ScreenedText): Promise<string | null> {
  if (!await textRefused(text)) return null;
  return refusalText(isLocale(uiLocale) ? uiLocale : 'en', kind, await quotable(text));
}

/** Whether the map's picture check blocks one of `images`, read as it reads any picture. A check
 *  that cannot run or finish blocks nothing, as the text check does; the worker's own limits bound it. */
async function picturesBlocked(images: readonly string[], signal: AbortSignal): Promise<boolean> {
  if (!liveMapCheck) return false;
  try {
    const rasters = [];
    for (const image of images) rasters.push(reviewRaster(await loadImage(image)));
    return (await liveMapCheck.pictures(rasters, signal)).status === 'blocked';
  } catch {
    return false;
  }
}

/** `LoopDeps.screenPictures`: the refusal line where the picture check blocks one of the pictures given with an
 *  order, null otherwise. The check answers for the pictures together, so the line names none of them. */
export async function screenPictures(images: readonly string[], uiLocale: string | undefined, signal: AbortSignal): Promise<string | null> {
  if (!await picturesBlocked(images, signal)) return null;
  return translateFor(isLocale(uiLocale) ? uiLocale : 'en', images.length === 1 ? 'agent.refusal.picture' : 'agent.refusal.pictures');
}
