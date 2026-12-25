/**
 * This page's text-check verdicts by exact text: on the words a map carries as custom tags, on a
 * map's title, and on planet names no library entry carries. The checks run in io and the interface; renderers, hit
 * testing and exports read only `textApproved`, so a text with no verdict yet, and a refused one,
 * is never drawn or handed on. Verdicts are not persisted: a reload checks the text again.
 */
import { createSignal } from '../../core/base/signal';
import type { CustomTag } from '../../core/model/annotation/annotations';
import type { GridState } from '../../core/model/types';
import { designNotesTexts, type DesignNotes } from '../../core/model/design-notes';

const verdicts = new Map<string, boolean>();
/** Texts the check was run on and could not finish: they hold no verdict until it is run on them again. */
const unanswered = new Set<string>();
const changed = createSignal<number>(0);

type TextVerdict = 'approved' | 'refused' | 'unchecked';

/** The check's verdict on exactly `text`. */
export function textVerdict(text: string): TextVerdict {
  const approved = verdicts.get(text);
  return approved === undefined ? 'unchecked' : approved ? 'approved' : 'refused';
}

/** Whether the check has approved exactly `text`. */
export function textApproved(text: string): boolean {
  return verdicts.get(text) === true;
}

/** Whether the check has answered for exactly `text`. */
export function textVerdictKnown(text: string): boolean {
  return verdicts.has(text);
}

/** The tags among `tags` whose text the check approved, in order: the ones a surface may show. */
export function approvedTexts<T extends { text: string }>(tags: readonly T[]): T[] {
  return tags.filter((tag) => textApproved(tag.text));
}

/** The map's custom tags the notes bar's tag row shows: those whose text the check approved. */
export function shownCustomTags(map: GridState | null | undefined): CustomTag[] {
  return approvedTexts(map?.annotations?.customTags ?? []);
}

/**
 * A map's title as a surface may show it and a file's name may carry it: the title as the map holds
 * it, without the spaces round it, once the check approved it; null for a map without one and for a
 * title not yet checked or refused. Verdicts on titles are kept by that trimmed text.
 */
export function shownMapTitle(title: string | null | undefined): string | null {
  const text = title?.trim() ?? '';
  return text !== '' && textApproved(text) ? text : null;
}

/**
 * The design notes a map was opened with, as a surface may show them and a model may read them: the
 * notes once the check approved every text they hold; null for a map without them and while a text
 * of theirs is unchecked or refused.
 */
export function shownDesignNotes(map: Pick<GridState, 'designNotes'> | null | undefined): DesignNotes | null {
  const notes = map?.designNotes;
  return notes && designNotesTexts(notes).every(textApproved) ? notes : null;
}

/** Whether the check refused a text of the design notes a map was opened with: such notes are never shown. */
export function designNotesRefused(map: Pick<GridState, 'designNotes'> | null | undefined): boolean {
  const notes = map?.designNotes;
  return !!notes && designNotesTexts(notes).some((text) => textVerdict(text) === 'refused');
}

export function recordTextVerdict(text: string, approved: boolean): void {
  if (verdicts.get(text) === approved) return;
  verdicts.set(text, approved);
  unanswered.delete(text);
  changed.emit(changed.get() + 1);
}

/** Records that the check was run on exactly `text` and could not finish. */
export function recordTextUnanswered(text: string): void {
  if (verdicts.has(text) || unanswered.has(text)) return;
  unanswered.add(text);
  changed.emit(changed.get() + 1);
}

/** Forgets that the check could not finish on `texts`, as it is run on them again. */
export function forgetTextUnanswered(texts: readonly string[]): void {
  let forgot = false;
  for (const text of texts) forgot = unanswered.delete(text) || forgot;
  if (forgot) changed.emit(changed.get() + 1);
}

/** Whether the check could not finish reading a text of the design notes a map was opened with: they
 *  wait for another reading, which the page starts only when asked. */
export function designNotesUnanswered(map: Pick<GridState, 'designNotes'> | null | undefined): boolean {
  return designNotesTexts(map?.designNotes).some((text) => unanswered.has(text));
}

/** Bumped on every new verdict; the freshness key a drawing surface subscribes to. */
export function textVerdictsVersion(): number {
  return changed.get();
}

export function onTextVerdicts(listener: () => void): () => void {
  return changed.subscribe(() => listener());
}

/** Forgets every verdict; for tests that reuse texts. */
export function __resetTextVerdicts(): void {
  verdicts.clear();
  unanswered.clear();
  changed.emit(changed.get() + 1);
}
