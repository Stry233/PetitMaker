/** What's new as a visit answers it: opened when its notes are due, and this version recorded read. */
import { APP_VERSION } from '../../platform/build/build-info';
import { writePref } from '../../platform/storage/prefs';
import { useEditorStore } from '../../state/store';
import { whatsNewDue } from '../../state/onboarding/greetings';
import { lastSeenVersion } from '../../io/storage/seen-version-facts';

/** Records this version's notes read (`io/storage/seen-version-facts.ts:lastSeenVersion`). */
function recordSeenVersion(): void {
  writePref('lastSeenVersion', APP_VERSION);
}

/** What's new as the visit's greetings reach it at `step` (`state/onboarding/greetings.ts:whatsNewStep`): a
 *  greeting opens the window when `changelog` (the bundled notes in the reader's language, which
 *  `legal` holds above this layer) owes this browser notes it has not seen; a greeting owing none and
 *  a first visit record this version read, so its notes never open later; a skip records nothing. */
export function greetWhatsNew(step: 'record' | 'skip' | 'greet', changelog: () => string): void {
  if (step === 'skip') return;
  const due = step === 'greet'
    && whatsNewDue({ returning: true, lastSeen: lastSeenVersion(), current: APP_VERSION, changelog: changelog() });
  if (due) useEditorStore.getState().setModal('whatsNew', true);
  else recordSeenVersion();
}

/** The visitor has read What's new: this version is recorded read and the window closes. */
export function closeWhatsNew(): void {
  recordSeenVersion();
  useEditorStore.getState().setModal('whatsNew', false);
}
