// @vitest-environment jsdom
/**
 * What greets a visit and in what order, through the session's install, the page's attendance of the
 * greetings and the rendered arrival notice and speech bubbles: the welcome tips, the start question,
 * What's new, the arrival notice and the menu's bubbles, for a first visit, a returning browser owed
 * notes, one owed none, one offered newer tips, and a visitor already at work.
 */
import { describe, expect, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider } from '../../../i18n/context';
import { InputModeProvider } from '../../../ui/design/input-mode';
import type { InputMode } from '../../../platform/device/input-mode';
import { useEditorStore } from '../../../state/store';
import { PREFS, readPref, writePref } from '../../../platform/storage/prefs';
import { APP_VERSION } from '../../../platform/build/build-info';
import { tourVisitStanding } from '../../../state/onboarding/tour-offer';
import { installEditorSession } from '../../../editor/session/install';
import { openFresh } from '../../../editor/opening/planet-switch';
import { __resetArrivals } from '../../../editor/opening/arrival';
import { __setRestoreOffer } from '../../../editor/opening/restore';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { __resetGreetings, attendGreetings, setGreetingsSplash } from '../../../editor/greetings/sequence';
import { closeWhatsNew } from '../../../editor/greetings/whats-new';
import { runCommand } from '../../../editor/commands/run';
import { ArrivalToast } from '../../../ui/chrome/notices/ArrivalToast';
import { MenuBubbles } from '../../../ui/chrome/notices/MenuBubbles';
import { ShelfBrushButton } from '../../../ui/shell/bars/objects/ShelfBrushButton';
import { ToolType } from '../../../state/editing/vocabulary';
import { armedEditMode, resetStore, setStoreModal, setStoreState } from '../../_support/store';
import { TOUR_OFFERED, TOUR_SEEN_KEY } from '../../_support/tour';
import { spec } from '../../_support/spec';

/** A changelog whose one release is newer than any version a case records as read. */
const NOTES = '# Changelog\n\n## [9.9.9]\n\n- Something a returning visitor has not read.\n';
const live = () => useEditorStore.getState();
const arrival = () => screen.queryByTestId('arrival-row');
const bubble = () => screen.queryByTestId('speech-bubble');
/** Lets the greetings read the turn's outcome. */
const turn = () => act(async () => { await Promise.resolve(); });

let stops: (() => void)[] = [];

/** A browser that answered the start question and was offered this build's tips. */
function returning(lastSeen: string): void {
  localStorage.setItem(TOUR_SEEN_KEY, TOUR_OFFERED);
  localStorage.setItem(PREFS.newMapStart.key, 'flat');
  writePref('lastSeenVersion', lastSeen);
}

/** The page as the app root stands it: the session installed over a fresh map, then the greetings
 *  attended under the boot splash, with the arrival notice and the bubbles mounted. */
async function visit(inputMode: InputMode = 'pc'): Promise<void> {
  openFresh('hexia', 'flat');
  act(() => { stops.push(installEditorSession({ frameFlashMs: 0 })); });
  stops.push(attendGreetings({ changelog: () => NOTES }));
  render(
    <MotionConfig reducedMotion="always">
      <I18nProvider><InputModeProvider inputMode={inputMode}><ArrivalToast /><MenuBubbles /></InputModeProvider></I18nProvider>
    </MotionConfig>,
  );
  await turn();
}

/** The boot splash lifts away. */
async function splashEnds(): Promise<void> {
  act(() => setGreetingsSplash(false));
  await turn();
}

beforeEach(() => {
  localStorage.clear();
  // A new page: the visit's standing with the tips is read again from the emptied record.
  tourVisitStanding();
  resetStore();
  useEditorStore.setState({ locale: 'en' });
  __resetArrivals();
  __resetGreetings();
  stops = [];
});
afterEach(() => {
  cleanup();
  act(() => { live().finishTour(); });
  for (const stop of stops.reverse()) stop();
  __setRestoreOffer(null);
  __resetGreetings();
  __resetArrivals();
});

describe('the order of a visit\'s greetings', () => {
  spec('UI-51', 'a first visit is greeted by the welcome tips alone, then the start question, then the arrival notice with the pointer to Help', async () => {
    await visit();
    expect(live().tourRunning).toBe(true);
    await splashEnds();
    expect(arrival()).toBeNull();
    expect(bubble()).toBeNull();
    expect(live().modals.whatsNew).toBe(false);
    // The tips are this visitor's welcome: the version is recorded read and its notes never open.
    expect(readPref('lastSeenVersion')).toBe(APP_VERSION);

    act(() => { live().finishTour(); });
    await turn();
    expect(live().modals.startChoice).toBe(true);
    expect(arrival()).toBeNull();
    expect(bubble()).toBeNull();

    act(() => setStoreModal('startChoice', false));
    await turn();
    expect(arrival()).not.toBeNull();
    expect(bubble()).not.toBeNull();
    expect(live().modals.whatsNew).toBe(false);
  });

  spec('UI-51', 'in touch mode the pointer to Help waits until the arrival notice is taken', async () => {
    await visit('touch');
    await splashEnds();
    act(() => { live().finishTour(); });
    await turn();
    act(() => setStoreModal('startChoice', false));
    await turn();
    expect(arrival()).not.toBeNull();
    expect(bubble()).toBeNull();
    fireEvent.click(screen.getByTestId('arrival-ok'));
    await waitFor(() => expect(bubble()).not.toBeNull());
    await waitFor(() => expect(arrival()).toBeNull());
  });

  spec('UI-51', 'a returning browser owed notes reads What\'s new first, and the arrival notice follows as it closes', async () => {
    returning('1.0.0');
    await visit();
    expect(live().modals.whatsNew).toBe(false);
    expect(arrival()).toBeNull();

    await splashEnds();
    expect(live().modals.whatsNew).toBe(true);
    expect(arrival()).toBeNull();
    expect(bubble()).toBeNull();

    act(() => closeWhatsNew());
    await turn();
    expect(arrival()).not.toBeNull();
    expect(readPref('lastSeenVersion')).toBe(APP_VERSION);
  });

  spec('UI-51', 'What\'s new closed by the window command is read as its own close reads it: the arrival notice follows and the next visit opens no notes', async () => {
    returning('1.0.0');
    await visit();
    await splashEnds();
    expect(live().modals.whatsNew).toBe(true);

    await act(async () => { await runCommand('window.close', { window: 'whatsNew' }); });
    await turn();
    expect(live().modals.whatsNew).toBe(false);
    expect(arrival()).not.toBeNull();
    expect(readPref('lastSeenVersion')).toBe(APP_VERSION);

    cleanup();
    for (const stop of stops.reverse()) stop();
    stops = [];
    resetStore();
    useEditorStore.setState({ locale: 'en' });
    __resetArrivals();
    __resetGreetings();
    await visit();
    await splashEnds();
    expect(live().modals.whatsNew).toBe(false);
  });

  spec('UI-51', 'the window command leaves a What\'s new that is not open unread', async () => {
    returning('1.0.0');
    await visit();
    await act(async () => { await runCommand('window.close', { window: 'whatsNew' }); });
    expect(readPref('lastSeenVersion')).toBe('1.0.0');
    await splashEnds();
    expect(live().modals.whatsNew).toBe(true);
  });

  spec('UI-51', 'a returning browser owed no notes is told where it arrived as the loading screen lifts', async () => {
    returning(APP_VERSION);
    await visit();
    expect(arrival()).toBeNull();
    await splashEnds();
    expect(live().modals.whatsNew).toBe(false);
    expect(arrival()).not.toBeNull();
  });

  spec('UI-51', 'a visit that opens newer tips says nothing of What\'s new, and the arrival notice follows the tips', async () => {
    returning('1.0.0');
    localStorage.setItem(TOUR_SEEN_KEY, '1');
    await visit();
    await splashEnds();
    expect(live().tourRunning).toBe(true);
    expect(arrival()).toBeNull();

    act(() => { live().finishTour(); });
    await turn();
    expect(live().modals.whatsNew).toBe(false);
    expect(readPref('lastSeenVersion')).toBe('1.0.0');
    expect(arrival()).not.toBeNull();
  });

  spec('UI-51', 'a page that attends twice, as a development build mounts it, still says the arrival it was handed', async () => {
    returning(APP_VERSION);
    openFresh('hexia', 'flat');
    act(() => { stops.push(installEditorSession({ frameFlashMs: 0 })); });
    attendGreetings({ changelog: () => NOTES })();
    stops.push(attendGreetings({ changelog: () => NOTES }));
    render(<MotionConfig reducedMotion="always"><I18nProvider><ArrivalToast /></I18nProvider></MotionConfig>);
    await splashEnds();
    expect(arrival()).not.toBeNull();
  });

  spec('UI-83', 'an arrival said while a window the visitor opened stands waits until it closes, and gives way once they set to work', async () => {
    returning(APP_VERSION);
    await visit();
    act(() => setStoreModal('settings', true));
    await splashEnds();
    expect(arrival()).toBeNull();

    act(() => setStoreModal('settings', false));
    await turn();
    expect(arrival()).not.toBeNull();

    // The shell says a mode or the menu stands open.
    act(() => publishChosenSurfaces(true));
    await waitFor(() => expect(arrival()).toBeNull());
    act(() => publishChosenSurfaces(false));
    await turn();
    expect(arrival()).toBeNull();
  });
});

describe('the brush pointer', () => {
  spec('UI-57', 'pressing its words opens the brush bar as the button does, and it is not shown again', async () => {
    returning(APP_VERSION);
    await visit();
    await splashEnds();
    act(() => setStoreState(armedEditMode({ tool: ToolType.ObjectPlacer })));
    render(
      <MotionConfig reducedMotion="always">
        <I18nProvider><InputModeProvider inputMode="pc"><ShelfBrushButton size={40} paints /></InputModeProvider></I18nProvider>
      </MotionConfig>,
    );
    await waitFor(() => expect(bubble()).not.toBeNull());
    expect(live().objectBrushBar).toBe(false);
    // The bubble's close comes first, its words second.
    fireEvent.click(within(bubble()!).getAllByRole('button')[1]!);
    expect(live().objectBrushBar).toBe(true);
    expect(readPref('brushHintSeen')).toBe(true);
    await waitFor(() => expect(bubble()).toBeNull());
  });
});
