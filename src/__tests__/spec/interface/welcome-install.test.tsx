// @vitest-environment jsdom
/**
 * The welcome card's Install as app and Immersive mode, through the rendered tips. jsdom has neither
 * an install dialog nor fullscreen, so the browser's install offer, its fullscreen calls, the display
 * mode and the user agent stand in for a real device's.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { InputModeProvider } from '../../../ui/design/input-mode';
import type { InputMode } from '../../../platform/device/input-mode';
import { Tour } from '../../../ui/chrome/tour/Tour';
import { useEditorStore } from '../../../state/store';
import { startTour } from '../../../editor/session/tour';
import { watchInstallOffer } from '../../../platform/device/app-install';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { setStoreState } from '../../_support/store';
import { spec } from '../../_support/spec';

const en = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);
const INSTALL = en('install.app');
const IMMERSIVE = en('modal.settings_immersive');
const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

function mountWelcome(inputMode: InputMode) {
  act(() => { startTour(); });
  render(
    <MotionConfig reducedMotion="always">
      <I18nProvider><InputModeProvider inputMode={inputMode} shape="portrait"><Tour /></InputModeProvider></I18nProvider>
    </MotionConfig>,
  );
  return within(screen.getByTestId('tour-deck'));
}

/** The browser's install offer, as Chromium fires it once the page can be installed. */
function offerInstall(outcome: 'accepted' | 'dismissed' = 'dismissed') {
  const prompt = vi.fn(() => Promise.resolve());
  const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: Promise.resolve({ outcome }) });
  act(() => { window.dispatchEvent(offer); });
  return { prompt, offer };
}

const request = vi.fn(async () => {});
const exit = vi.fn(async () => {});
/** A page that can go full screen, and is full screen already where `already`. */
function pageFullscreen(already = false): void {
  Object.defineProperty(document, 'fullscreenEnabled', { configurable: true, value: true });
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: already ? document.documentElement : null });
  Object.defineProperty(document.documentElement, 'requestFullscreen', { configurable: true, value: request });
  Object.defineProperty(document, 'exitFullscreen', { configurable: true, value: exit });
}
const asIphone = () => Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => IPHONE_SAFARI });
function installedApp(): void {
  window.matchMedia = ((query: string) => ({ matches: query === '(display-mode: standalone)', media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
}

const toasts = vi.fn();
let unwatch: () => void = () => {};
let unpresent: () => void = () => {};
const originalMatchMedia = window.matchMedia;
beforeEach(() => {
  localStorage.clear();
  setStoreState({ locale: 'en', tourRunning: false });
  unwatch = watchInstallOffer();
  toasts.mockClear();
  request.mockClear();
  exit.mockClear();
  unpresent = setToastPresenter(toasts);
});
afterEach(() => {
  cleanup();
  act(() => { useEditorStore.getState().finishTour(); });
  unwatch();
  unpresent();
  for (const key of ['fullscreenEnabled', 'fullscreenElement', 'exitFullscreen']) delete (document as unknown as Record<string, unknown>)[key];
  delete (document.documentElement as unknown as Record<string, unknown>).requestFullscreen;
  delete (navigator as unknown as Record<string, unknown>).userAgent;
  window.matchMedia = originalMatchMedia;
});

describe('the welcome card\'s install and immersive buttons', () => {
  spec('UI-76', 'stand on the welcome card in touch mode, Immersive mode first, and in PC mode not at all', () => {
    pageFullscreen();
    offerInstall();
    let deck = mountWelcome('touch');
    const shown = deck.getAllByRole('button').map((button) => button.textContent).filter((name) => name === INSTALL || name === IMMERSIVE);
    expect(shown).toEqual([IMMERSIVE, INSTALL]);
    cleanup();
    act(() => { useEditorStore.getState().finishTour(); });
    deck = mountWelcome('pc');
    expect(deck.queryByRole('button', { name: INSTALL })).toBeNull();
    expect(deck.queryByRole('button', { name: IMMERSIVE })).toBeNull();
  });

  spec('UI-79', 'Install as app opens the browser\'s install dialog within the press', () => {
    const { prompt } = offerInstall();
    const deck = mountWelcome('touch');
    fireEvent.click(deck.getByRole('button', { name: INSTALL }));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(toasts).not.toHaveBeenCalled();
  });

  spec('UI-80', 'the button stands only once the browser offers its dialog, and goes once the app is installed', async () => {
    const deck = mountWelcome('touch');
    expect(deck.queryByRole('button', { name: INSTALL })).toBeNull();
    // The card keeps the button's room unseen while the browser may still offer it, so its arrival moves nothing.
    expect(deck.queryAllByText(INSTALL).length).toBeGreaterThan(0);
    offerInstall();
    expect(deck.getByRole('button', { name: INSTALL })).toBeTruthy();
    act(() => { window.dispatchEvent(new Event('appinstalled')); });
    await waitFor(() => expect(deck.queryByRole('button', { name: INSTALL })).toBeNull());
  });

  spec('UI-79', 'on iPhone, which has no install dialog, Install as app shows the steps through the Share menu', () => {
    asIphone();
    const deck = mountWelcome('touch');
    fireEvent.click(deck.getByRole('button', { name: INSTALL }));
    expect(toasts).toHaveBeenCalledWith(en('install.steps'), 'info');
  });

  spec('UI-80', 'an installed app offers no install, even with the browser\'s offer standing', () => {
    pageFullscreen();
    installedApp();
    offerInstall();
    const deck = mountWelcome('touch');
    expect(deck.queryByRole('button', { name: INSTALL })).toBeNull();
    expect(deck.getByRole('button', { name: IMMERSIVE })).toBeTruthy();
  });

  spec('UI-76', 'an installed app without page fullscreen, as opened from an iPhone\'s Home Screen, keeps no room for either button', () => {
    asIphone();
    installedApp();
    const deck = mountWelcome('touch');
    expect(deck.queryAllByText(INSTALL)).toEqual([]);
    expect(deck.queryAllByText(IMMERSIVE)).toEqual([]);
  });

  spec('UI-81', 'Immersive mode enters fullscreen within the press where the page has it', () => {
    pageFullscreen();
    const deck = mountWelcome('touch');
    fireEvent.click(deck.getByRole('button', { name: IMMERSIVE }));
    expect(request).toHaveBeenCalledTimes(1);
    expect(toasts).not.toHaveBeenCalled();
  });

  spec('UI-81', 'Immersive mode keeps a page that is full screen already, as an installed app makes itself', () => {
    pageFullscreen(true);
    const deck = mountWelcome('touch');
    fireEvent.click(deck.getByRole('button', { name: IMMERSIVE }));
    expect(exit).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  spec('UI-81', 'a browser without page fullscreen, as on iPhone, offers no Immersive mode, only Install as app', () => {
    asIphone();
    const deck = mountWelcome('touch');
    expect(deck.queryByRole('button', { name: IMMERSIVE })).toBeNull();
    expect(deck.getByRole('button', { name: INSTALL })).toBeTruthy();
  });

  spec('UI-80', 'a browser with neither an install dialog nor page fullscreen, off iPhone, offers neither button', () => {
    const deck = mountWelcome('touch');
    expect(deck.getByRole('heading').textContent).toBe(en('tour.welcome_title'));
    expect(deck.queryByRole('button', { name: INSTALL })).toBeNull();
    expect(deck.queryByRole('button', { name: IMMERSIVE })).toBeNull();
  });
});
