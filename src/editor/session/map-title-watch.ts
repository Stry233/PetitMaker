/**
 * The open map's title, for as long as the session is installed: its background check, and the
 * page's title that names the map on the browser's tab.
 */
import { translate } from '../../i18n/context';
import { useEditorStore } from '../../state/store';
import { onTextVerdicts, shownMapTitle, textVerdictKnown } from '../../state/text-check/text-verdicts';
import { textReviewAtCommit } from '../review/edition-review';

/** How long a title written on the open map rests before the background check takes it, in ms: its
 *  field's own check answers first while its window stays open. */
const TITLE_REST_MS = 2000;

/**
 * Runs `review` (the edition's map title check) whenever the open map's title has no verdict: as a
 * map arrives, since a stored or imported title carries none, and once a title written since has
 * rested, since a field closed before its check answered and a command that sets the notes leave
 * one unchecked. Where typed text is checked only as it is committed, only an arrival is checked.
 * Returns the stop.
 */
export function watchMapTitle(review: () => void): () => void {
  let rest: ReturnType<typeof setTimeout> | undefined;
  const check = (): void => {
    const title = useEditorStore.getState().gridState?.notes?.title?.trim();
    if (title && !textVerdictKnown(title)) review();
  };
  check();
  const off = useEditorStore.subscribe((next, previous) => {
    if (next.gridState !== previous.gridState) { clearTimeout(rest); check(); return; }
    if (next.mapNotesEpoch === previous.mapNotesEpoch || textReviewAtCommit) return;
    clearTimeout(rest);
    rest = setTimeout(check, TITLE_REST_MS);
  });
  return () => { off(); clearTimeout(rest); };
}

/**
 * Names the open map in the page's title, which a browser shows on its tab, in its window list and
 * in its history: the map's title before the app's name once the text check approved it, else the
 * title the page loaded with. Returns the stop, which puts that title back.
 */
export function watchPageTitle(): () => void {
  if (typeof document === 'undefined') return () => {};
  const loaded = document.title;
  const write = (): void => {
    const title = shownMapTitle(useEditorStore.getState().gridState?.notes?.title);
    const next = title === null ? loaded : translate('app.page_title_map', { title });
    if (document.title !== next) document.title = next;
  };
  write();
  const offStore = useEditorStore.subscribe((next, previous) => {
    if (next.gridState !== previous.gridState || next.mapNotesEpoch !== previous.mapNotesEpoch || next.locale !== previous.locale) write();
  });
  const offVerdicts = onTextVerdicts(write);
  return () => { offStore(); offVerdicts(); document.title = loaded; };
}
