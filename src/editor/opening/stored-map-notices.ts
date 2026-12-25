/** What the tab says where a stored map does not open, or where its save went to a map of its own. */
import { translate } from '../../i18n/context';
import { showToast } from '../../platform/channels/toast-bus';
import { liveTabMap } from '../live/tab-map';

/** The control a paused tab's take-back was pressed from: the notice's Edit here, or Export first,
 *  which takes the map back before it exports. */
export type ResumePress = 'resume' | 'export';

/** Says that a map did not open because its latest changes were not saved (`unstored`), wherever
 *  the opening was asked for: a card, the offer's Resume, or a page opened for that map; a paused
 *  tab's take-back names the control pressed (`ResumePress`). */
export function sayUnstored(press: 'open' | ResumePress = 'open'): void {
  showToast(translate(press === 'resume' ? 'maps.resume_unstored' : press === 'export' ? 'maps.export_first_unstored' : 'maps.open_unstored'), 'error');
}

/** Says that the map stays with the tab that has it, where the claim of its record did not reach
 *  the store and that tab has it back (`handed`, `TabMap.takeToOpen`). */
export function sayHanded(): void {
  showToast(translate('maps.paused'), 'info');
}

/** Says that the tab's save went to a separate map because another tab saved the map first
 *  (`TabMap.onParted`), and that the tab goes on editing that map. */
export function sayParted(): void {
  showToast(translate('maps.parted'), 'info');
}

export function watchPartedMap(): () => void {
  return liveTabMap().onParted(sayParted);
}

/** Says that a map did not open because the data saved in the browser could not be read this time
 *  (`unread`, `TabMap.reserve`), wherever the opening was asked for, as `sayUnstored` does. */
export function sayUnread(press: 'open' | ResumePress = 'open'): void {
  showToast(translate(press === 'resume' ? 'maps.resume_unread' : press === 'export' ? 'maps.export_first_unread' : 'maps.open_unread'), 'error');
}
