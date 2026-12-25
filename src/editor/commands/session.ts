/**
 * The commands over the map this browser saved: the answers to the welcome-back offer. Both act on
 * the map, since resuming replaces the open one and, where the browser keeps one map, declining
 * lets the saved one go, so no job is offered them.
 */
import { restoreOfferShown } from '../../state/onboarding/greetings';
import { useEditorStore } from '../../state/store';
import { keepsEachMap } from '../opening/map-library';
import { acceptRestoreOffer, declineRestoreOffer, restoreNoteAlone, restoreOffer } from '../opening/restore';
import { type Command, refuse } from './types';

const NO_OFFER = 'No saved map is on offer: the offer stands once, as the page opens, until it is answered or the user sets to work.';

export const SESSION_COMMANDS: readonly Command[] = [
  {
    id: 'session.restore', effect: 'destroy', target: 'map', labelKey: 'restore.resume',
    description: 'Resumes the map this browser saved, as Resume does on the welcome-back offer: the saved map takes the open map\'s place, with its undo history and its camera, and the open map, which holds nothing while the offer stands, is not kept. Where another tab has the saved map open, it is taken from that tab, which saves it, lets it go and stands paused. It runs only while that offer is on screen.',
    args: [],
    async invoke() {
      if (!restoreOffer()) return refuse(NO_OFFER);
      const s = useEditorStore.getState();
      if (!restoreOfferShown(s, { inSession: s.planetSession !== null })) return refuse('The welcome-back offer is not on screen now; it waits behind the welcome tips, the assistant\'s panel, What\'s new or a repair.');
      if (!(await acceptRestoreOffer())) return refuse('The saved map was not opened here: another tab resumed it first, or it could not be read. The open map stays.');
      return useEditorStore.getState().repairSession
        ? 'The saved map changes what stands under a landmark, so it opens once the user has chosen in the repair window.'
        : 'The saved map is open in place of the map that was.';
    },
  },
  {
    id: 'session.decline_restore', effect: 'destroy', target: 'map', labelKey: 'restore.fresh',
    description: 'Declines the welcome-back offer, as Start fresh does, or dismisses Welcome back where it holds only what this opening could not read: the open map stays. Where the browser keeps each map, the saved map stays among the maps this browser keeps, as it was, with the assistant\'s conversation about it; where it keeps one map, that conversation is let go at once and the saved map once a map that holds something is saved.',
    args: [],
    invoke() {
      if (restoreNoteAlone()) {
        declineRestoreOffer();
        return 'Welcome back, which held only what this opening could not read, was dismissed; the open map stays.';
      }
      if (!restoreOffer()) return refuse(NO_OFFER);
      declineRestoreOffer();
      return keepsEachMap() ? 'The offer was declined; the open map stays, and the saved map stays among the maps this browser keeps.' : 'The saved map was let go; the open map stays.';
    },
  },
];
