/**
 * The picture of the tab's map that its card in the Maps window shows, and the welcome-back offer
 * where it shows what the offer would draw: drawn by the renderer that draws the live map, whole
 * and from above, and kept in the map's entry. A picture is owed whenever the record's save is
 * newer than the one its picture shows, and once for a picture an earlier build kept smaller. It is
 * drawn once that save has stood for a while with no pointer down and the page in view, at an idle
 * moment, so that no stroke and no save waits for it.
 */
import { MAP_PICTURE_ASPECT, MAP_PICTURE_LONG_SIDE, keptPicture } from '../opening/map-library';
import { liveMaps, liveTabMap, subscribeTabMap } from '../live/tab-map';
import { THUMB_MAX } from '../../io/storage/maps/map-facts';
import { nextIdle } from '../../platform/async/idle';
import { mapHeld } from '../../state/session/frame-pose';
import { useEditorStore } from '../../state/store';
import { mapPicture } from '../../view/map2d/capture/thumbnail';

/** How long a save stands before its picture is drawn, in ms: edits that follow one another draw none between them. */
export const THUMB_QUIET_MS = 3000;
/** The longest the draw waits for an idle moment once it is due, in ms. */
const THUMB_IDLE_MS = 1000;
/** The JPEG qualities a picture is kept at, the first whose text an entry takes (`THUMB_MAX`). */
const THUMB_QUALITIES = [0.9, 0.8, 0.7, 0.5, 0.3] as const;

/** `picture` as the JPEG an entry takes, at the highest of the qualities that fits; null where none does. */
function keptText(picture: HTMLCanvasElement): string | null {
  for (const quality of THUMB_QUALITIES) {
    const text = picture.toDataURL('image/jpeg', quality);
    if (text.length <= THUMB_MAX) return text;
  }
  return null;
}

/** The tab's map where its record's save is newer than its picture, or its picture is one an
 *  earlier build kept smaller and this page has not drawn that save (`drawn`), with that save's time. */
function owed(drawn: ReadonlySet<string>): { id: string; at: number } | null {
  const maps = liveMaps();
  const { id, status } = liveTabMap().state();
  if (maps.kind !== 'many' || status !== 'own' || id === null) return null;
  const entry = maps.entry(id);
  if (!entry || entry.unreadable) return null;
  const kept = keptPicture(entry);
  return kept === 'owed' || (kept === 'small' && !drawn.has(`${id}:${entry.changedAt}`)) ? { id, at: entry.changedAt } : null;
}

/** Draws the picture of the tab's map as each save of it has stood a while; returns the stop. */
export function watchMapThumb(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  /** The saves this page drew a picture of, so that a planet too small for a picture of the full
   *  size is not drawn over and over. */
  const drawn = new Set<string>();
  /** The pointers down now: a stroke under way, or a finger on a control. */
  const down = new Set<number>();
  const press = (e: PointerEvent): void => { down.add(e.pointerId); };
  const lift = (e: PointerEvent): void => { down.delete(e.pointerId); };

  const arm = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!stopped && owed(drawn)) timer = setTimeout(() => { void draw(); }, THUMB_QUIET_MS);
  };
  const draw = async (): Promise<void> => {
    timer = null;
    const due = owed(drawn);
    if (stopped || !due) return;
    const store = useEditorStore.getState();
    // A stroke, a hidden page, or a map set aside for a planet or a repair: the picture waits its turn again.
    if (down.size > 0 || document.visibilityState !== 'visible' || mapHeld(store) || store.tourBorrow !== null || !store.gridState) { arm(); return; }
    await nextIdle(THUMB_IDLE_MS);
    const now = owed(drawn);
    const state = useEditorStore.getState().gridState;
    if (stopped || !state || !now || now.id !== due.id || now.at !== due.at || down.size > 0) { arm(); return; }
    // No notes: a card is too small to read them, and a tag's words are text the picture would carry out unchecked.
    const picture = await mapPicture(state, MAP_PICTURE_LONG_SIDE, { aspect: MAP_PICTURE_ASPECT, notes: null, version: `thumb:${due.at}` });
    if (stopped || !picture) return;
    drawn.add(`${due.id}:${due.at}`);
    const thumb = keptText(picture);
    // A save that landed while the picture was drawn makes it one of an earlier map: the library refuses it, and that save arms the next.
    if (thumb !== null) await liveMaps().setThumb(due.id, thumb, due.at);
  };

  window.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', lift, true);
  window.addEventListener('pointercancel', lift, true);
  const offMaps = liveMaps().onChange(arm);
  const offTab = subscribeTabMap(arm);
  arm();
  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    window.removeEventListener('pointerdown', press, true);
    window.removeEventListener('pointerup', lift, true);
    window.removeEventListener('pointercancel', lift, true);
    offMaps();
    offTab();
  };
}
