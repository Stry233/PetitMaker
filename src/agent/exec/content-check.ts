/**
 * The local content check of the user's own text before a model reads it: the order, queued notes
 * and typed gate answers. A refused text answers the refusal line in the editor's language, quoting
 * what of it the check refuses.
 */
import { withDeadline } from '../../platform/async/abort';
import { ReviewWorkerLease, refusedSentences, reviewLongText } from '../../pipelines/moderation';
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
