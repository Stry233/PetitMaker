// @vitest-environment jsdom
/**
 * The start question and Settings' start for new maps, through the session's install, the rendered
 * windows and the command door: when the question opens, what its answers open, and what the
 * setting changes.
 */
import { describe, expect, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { greetingGate, restoreOfferShown } from '../../../state/onboarding/greetings';
import { PREFS } from '../../../platform/storage/prefs';
import { afterPaint } from '../../../platform/async/after-paint';
import { createGridState } from '../../../core/model/planet/template';
import { mapFingerprint } from '../../../core/model/fingerprint';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType, type GridState } from '../../../core/model/types';
import { getMapTemplate } from '../../../config/maps';
import { installEditorSession } from '../../../editor/session/install';
import { openFresh } from '../../../editor/opening/planet-switch';
import { __setRestoreOffer, acceptRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { readRestorableAutosave } from '../../../io/storage/autosave';
import { runCommand } from '../../../editor/commands/run';
import { autosave } from '../../../editor/live/autosave';
import { wipeLocalData } from '../../../io/storage/local-reset';
import { __resetStorageGate } from '../../../platform/storage/storage-gate';
import { StartChoiceWindow } from '../../../ui/chrome/modals/planet/StartChoiceWindow';
import { ChangePlanetModal } from '../../../ui/chrome/modals/planet/ChangePlanetModal';
import { installPictureRenderer } from '../../_support/picture-renderer';
import { resetStore } from '../../_support/store';
import { TOUR_OFFERED, TOUR_SEEN_KEY } from '../../_support/tour';
import { spec } from '../../_support/spec';

const en = (key: Parameters<typeof translateFor>[1], params?: Record<string, string | number>) => translateFor('en', key, params as never);
const HEXIA = getMapTemplate('hexia');
const START_KEY = PREFS.newMapStart.key;
const live = () => useEditorStore.getState();
const asked = () => live().modals.startChoice;
const fingerprintOf = (start: 'original' | 'flat') => mapFingerprint(createGridState(HEXIA, start));

/** The session as the editor installs it, over a fresh map on Hexia from flat ground. */
function session(): () => void {
  openFresh('hexia', 'flat');
  let stop = (): void => {};
  act(() => { stop = installEditorSession({ frameFlashMs: 0 }); });
  return stop;
}

/** The open map with one cell raised a layer: a build, as Change Planet reads one. */
function build(map: GridState = live().gridState!): void {
  const executor = live().commandExecutor!;
  const { cells } = map;
  for (let at = 0; at < cells.length * cells[0]!.length; at++) {
    const depth = executor.historyDepth();
    executor.execute(paintTerrainCommand([{ x: at % cells[0]!.length, y: Math.floor(at / cells[0]!.length) }], TerrainType.Mountain, 1));
    if (executor.historyDepth() > depth) return;
  }
  throw new Error('no ground left to raise');
}

const mountQuestion = () => render(
  <MotionConfig reducedMotion="always"><I18nProvider><StartChoiceWindow /></I18nProvider></MotionConfig>,
);
const choice = (start: 'original' | 'flat') => screen.getByTestId(`planet-start-${start}`);
/** Lets a planet switch that waits for the next paint land. */
const landed = () => act(async () => { await afterPaint(); await afterPaint(); });

let pictures: ReturnType<typeof installPictureRenderer>;
let stops: (() => void)[] = [];

beforeEach(() => {
  pictures = installPictureRenderer();
  localStorage.clear();
  resetStore();
  useEditorStore.setState({ locale: 'en' });
  stops = [];
});
afterEach(() => {
  cleanup();
  act(() => { live().finishTour(); });
  for (const stop of stops.reverse()) stop();
  __setRestoreOffer(null);
  pictures.uninstall();
});

describe('the start question', () => {
  spec('PLAN-37', 'on a first visit it opens as the welcome tips close, original terrain chosen, and the greetings wait for it', async () => {
    stops.push(session());
    expect(live().tourRunning).toBe(true);
    expect(asked()).toBe(false);
    act(() => { live().finishTour(); });
    expect(asked()).toBe(true);
    const s = live();
    expect(greetingGate(s, { splashActive: false, tourSettled: true })).toBe(false);
    expect(restoreOfferShown(s, { inSession: false })).toBe(false);
    mountQuestion();
    expect(screen.getByRole('radiogroup', { name: en('planet.start_question_title') })).toBeTruthy();
    expect(choice('original').getAttribute('aria-checked')).toBe('true');
    expect(choice('flat').getAttribute('aria-checked')).toBe('false');
    // The chosen way takes the first focus, so Enter answers it and its close stays unnamed.
    await waitFor(() => expect(document.activeElement).toBe(choice('original')));
  });

  spec('PLAN-37', 'a browser from before the question is asked once over an empty map, and never again', async () => {
    localStorage.setItem(TOUR_SEEN_KEY, TOUR_OFFERED);
    const stop = session();
    expect(asked()).toBe(true);
    mountQuestion();
    fireEvent.click(screen.getByRole('button', { name: en('hint.close') }));
    await landed();
    expect(asked()).toBe(false);
    cleanup();
    stop();
    stops.push(session());
    expect(asked()).toBe(false);
  });

  spec('PLAN-37', 'a returning visitor whose saved session holds a build is asked once, and the welcome-back offer then resumes that build unchanged', async () => {
    localStorage.setItem(TOUR_SEEN_KEY, TOUR_OFFERED);
    openFresh('hexia', 'flat');
    build();
    const saved = mapFingerprint(live().gridState!);
    act(() => { autosave.schedule(live().gridState!); autosave.flush(); });
    openFresh('hexia', 'flat');
    // The visit is a page of its own, whose start stands the saved map on offer.
    __setLiveMaps();
    act(() => { void openTabMap(); });
    const stop = session();
    expect(asked()).toBe(true);
    // The offer stands behind the question, so it cannot resume by itself meanwhile.
    expect(restoreOfferShown(live(), { inSession: false })).toBe(false);
    mountQuestion();
    fireEvent.click(screen.getByRole('button', { name: en('hint.close') }));
    await landed();
    expect(asked()).toBe(false);
    expect(mapFingerprint(live().gridState!)).toBe(fingerprintOf('original'));
    expect(restoreOfferShown(live(), { inSession: false })).toBe(true);
    // The fresh map is never written over the save on offer.
    act(() => { autosave.flush(); });
    expect(mapFingerprint(readRestorableAutosave()!.state)).toBe(saved);
    act(() => { expect(acceptRestoreOffer()).toBe(true); });
    expect(mapFingerprint(live().gridState!)).toBe(saved);
    cleanup();
    stop();
    stops.push(session());
    expect(asked()).toBe(false);
  });

  spec('PLAN-37', 'an open map holding a build is asked too, and the answer sets how new maps start without replacing it', async () => {
    localStorage.setItem(TOUR_SEEN_KEY, TOUR_OFFERED);
    openFresh('hexia', 'flat');
    build();
    const built = mapFingerprint(live().gridState!);
    act(() => { stops.push(installEditorSession({ frameFlashMs: 0 })); });
    expect(asked()).toBe(true);
    mountQuestion();
    fireEvent.click(choice('flat'));
    fireEvent.click(screen.getByRole('button', { name: en('tour.start') }));
    await landed();
    expect(asked()).toBe(false);
    expect(live().newMapStart).toBe('flat');
    expect(mapFingerprint(live().gridState!)).toBe(built);
  });

  spec('PLAN-37', 'closing it without choosing opens the original terrain, and Start building opens the way chosen; either sets how new maps start', async () => {
    localStorage.setItem(TOUR_SEEN_KEY, TOUR_OFFERED);
    stops.push(session());
    mountQuestion();
    fireEvent.click(screen.getByRole('button', { name: en('hint.close') }));
    await landed();
    expect(mapFingerprint(live().gridState!)).toBe(fingerprintOf('original'));
    expect(live().newMapStart).toBe('original');
    expect(localStorage.getItem(START_KEY)).toBe('original');

    cleanup();
    localStorage.removeItem(START_KEY);
    act(() => { live().setModal('startChoice', true); });
    mountQuestion();
    fireEvent.click(choice('flat'));
    fireEvent.click(screen.getByRole('button', { name: en('tour.start') }));
    await landed();
    expect(asked()).toBe(false);
    expect(mapFingerprint(live().gridState!)).toBe(fingerprintOf('flat'));
    expect(live().newMapStart).toBe('flat');
  });

  spec('PLAN-37', 'Escape answers it as its close does', async () => {
    localStorage.setItem(TOUR_SEEN_KEY, TOUR_OFFERED);
    stops.push(session());
    mountQuestion();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await landed();
    expect(asked()).toBe(false);
    expect(mapFingerprint(live().gridState!)).toBe(fingerprintOf('original'));
  });
});

describe('how new maps start', () => {
  spec('PLAN-38', 'Settings\' start is what Change Planet chooses for a fresh start, and changing it leaves the open map as it is', async () => {
    openFresh('hexia', 'flat');
    const before = mapFingerprint(live().gridState!);
    await act(async () => { await runCommand('settings.new_map_start', { value: 'flat' }); });
    expect(mapFingerprint(live().gridState!)).toBe(before);
    expect(localStorage.getItem(START_KEY)).toBe('flat');
    render(<I18nProvider><ChangePlanetModal open onSwitch={() => {}} onClose={() => {}} /></I18nProvider>);
    fireEvent.click(screen.getByTestId('planet-switch'));
    const group = screen.getByRole('radiogroup', { name: en('planet.start_over_on', { name: HEXIA.name.en }) });
    expect(within(group).getByTestId('planet-start-flat').getAttribute('aria-checked')).toBe('true');
  });

  spec('PLAN-38', 'the full reset forgets it, so the next visit is asked again', async () => {
    localStorage.setItem(TOUR_SEEN_KEY, TOUR_OFFERED);
    await act(async () => { await runCommand('settings.new_map_start', { value: 'flat' }); });
    const stop = session();
    expect(asked()).toBe(false);
    stop();
    // Settings, Local data's wipe, then the page it reloads into.
    await act(async () => { await wipeLocalData(autosave); });
    autosave.setSuspended(false);
    __resetStorageGate();
    resetStore();
    expect(live().newMapStart).toBe('original');
    stops.push(session());
    await waitFor(() => expect(live().tourRunning).toBe(true));
    act(() => { live().finishTour(); });
    expect(asked()).toBe(true);
  });
});
