// @vitest-environment jsdom
/**
 * A notice whose answer leads away from the map stands on the shelf at the window's lower edge with
 * its answer and a pill that puts it away; it leaves by itself, never from under the key that would
 * press it, and gives the focus back as it goes. The browser notice stands on the same shelf.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../_support/spec';
import { I18nProvider, translateFor } from '../../../i18n/context';
import { browserNoticeDue } from '../../../io/storage/browser-notice-facts';
import { activeTarget } from '../../../platform/build/deploy-targets';
import { showToast } from '../../../platform/channels/toast-bus';
import { UnsupportedBrowserNotice } from '../../../ui/chrome/guards/UnsupportedBrowserNotice';
import { ToastContainer } from '../../../ui/chrome/notices/Toast';

/** WeChat on Android: another app's built-in browser, where the browser notice is owed. */
const WECHAT = 'Mozilla/5.0 (Linux; Android 14; V2307A Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/122.0.6261.120 Mobile Safari/537.36 XWEB/1220133 MMWEBSDK/20240301 MicroMessenger/8.0.47.2560(0x28002F35) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64';
/** How long a notice offering a press stands, in ms. */
const STANDS_MS = 6000;

const t = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);
const putAway = t('notice.shelf_dismiss');

const mount = (motion: 'always' | 'never' = 'always') => render(
  <MotionConfig reducedMotion={motion}><I18nProvider><button>Paint</button><ToastContainer /></I18nProvider></MotionConfig>,
);
/** Raises a notice with `label` as its answer on the shelf; answers how often the answer ran. */
function raise(text: string, label: string, type: 'info' | 'error' = 'info'): { ran: () => number } {
  let ran = 0;
  act(() => { showToast(text, type, { label, run: () => { ran += 1; }, shelf: true }); });
  return { ran: () => ran };
}
const notice = () => screen.queryByTestId('shelf-notice');
const pill = (name: string) => within(screen.getByTestId('shelf-notice')).getByRole('button', { name });
/** Whether a tap on `element` lands on it and not on what stands under: the nearest `pointer-events`
 *  the element or one of its ancestors states decides. */
const takesTaps = (element: HTMLElement): boolean => {
  for (let el: HTMLElement | null = element; el; el = el.parentElement) {
    if (el.style.pointerEvents) return el.style.pointerEvents !== 'none';
  }
  return true;
};
/** The words of the notices standing on the shelf, the oldest first. */
const standing = () => screen.queryAllByTestId('shelf-notice').filter((face) => !face.closest('[data-leaving]')).map((face) => face.textContent);
/** Waits until the notice has left the shelf, on the real clock, which the wait itself needs. */
const gone = async (): Promise<void> => {
  vi.useRealTimers();
  await waitFor(() => expect(notice()).toBeNull());
};

beforeEach(() => { localStorage.clear(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a notice on the shelf', () => {
  spec('UI-127', 'holds its words, its answer and a pill that puts it away, outside the toasts', () => {
    mount();
    raise('The map is not being stored', 'Save and share');
    expect(notice()!.textContent).toContain('The map is not being stored');
    expect(within(notice()!).getAllByRole('button').map((button) => button.textContent)).toEqual(['Save and share', putAway]);
    expect(screen.queryByTestId('toast')).toBeNull();
  });

  spec('UI-127', 'a press on its answer runs the answer once and takes the notice away', async () => {
    mount();
    const { ran } = raise('The map is not being stored', 'Save and share');
    act(() => { fireEvent.click(pill('Save and share')); });
    expect(ran()).toBe(1);
    await waitFor(() => expect(notice()).toBeNull());
  });

  spec('UI-127', 'a press on the other pill takes the notice away and runs nothing', async () => {
    mount();
    const { ran } = raise('The map is not being stored', 'Save and share');
    act(() => { fireEvent.click(pill(putAway)); });
    await waitFor(() => expect(notice()).toBeNull());
    expect(ran()).toBe(0);
  });

  spec('UI-127', 'takes a tap on its plate, which what stands under it does not hear', () => {
    mount();
    raise('The map is not being stored', 'Save and share');
    expect(takesTaps(notice()!)).toBe(true);
  });

  spec('UI-127', 'is put away as it starts to leave, so a second press on its answer reaches nothing', () => {
    mount('never');
    const { ran } = raise('Download started', 'Copy map link');
    const answer = pill('Copy map link');
    act(() => { fireEvent.click(answer); });
    expect(ran()).toBe(1);
    // It still stands while its leave plays, inert and out of assistive technology's reading.
    expect(answer.isConnected).toBe(true);
    expect(answer.closest('[inert]')).not.toBeNull();
    expect(answer.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  spec('UI-127', 'raised again, the same notice stands once with its count and its six seconds start again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mount();
    const first = raise('Download started', 'Copy map link');
    act(() => { vi.advanceTimersByTime(STANDS_MS - 1); });
    const second = raise('Download started', 'Copy map link');
    expect(standing()).toHaveLength(1);
    expect(notice()!.textContent).toContain('2');
    act(() => { vi.advanceTimersByTime(STANDS_MS - 1); });
    expect(standing()).toHaveLength(1);
    // The one answer is the newest notice's.
    act(() => { fireEvent.click(pill('Copy map link')); });
    expect([first.ran(), second.ran()]).toEqual([0, 1]);
    await gone();
  });

  spec('UI-127', 'no more than two notices stand: a third sends the oldest away', async () => {
    mount();
    raise('Autosave: not enough browser storage', 'Export', 'error');
    raise('Could not read saved maps', 'Change planet', 'error');
    raise('Download started', 'Copy map link');
    await waitFor(() => expect(screen.getAllByTestId('shelf-notice')).toHaveLength(2));
    expect(standing().map((words) => words!.includes('Autosave'))).toEqual([false, false]);
  });

  spec('UI-127', 'a notice whose pill holds the focus is the last a third sends away', async () => {
    mount();
    raise('Autosave: not enough browser storage', 'Export', 'error');
    raise('Could not read saved maps', 'Change planet', 'error');
    const held = within(screen.getAllByTestId('shelf-notice')[0]!).getByRole('button', { name: 'Export' });
    act(() => { held.focus(); });
    raise('Download started', 'Copy map link');
    await waitFor(() => expect(screen.getAllByTestId('shelf-notice')).toHaveLength(2));
    expect(standing().map((words) => words!.includes('Could not read'))).toEqual([false, false]);
    expect(document.activeElement).toBe(held);
  });

  spec('UI-127', 'leaving with the focus and no control to give it back to, lets it go, so no key reaches its answer again', () => {
    mount('never');
    const { ran } = raise('Download started', 'Copy map link');
    const answer = pill('Copy map link');
    // The focus comes from nowhere, as a first Tab into the page brings it.
    expect(document.activeElement).toBe(document.body);
    act(() => { answer.focus(); });
    act(() => { fireEvent.click(answer); });
    expect(answer.isConnected).toBe(true);
    expect(document.activeElement).toBe(document.body);
    expect(ran()).toBe(1);
  });

  spec('UI-127', 'leaves by itself after six seconds and no sooner', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mount();
    const { ran } = raise('Download started', 'Copy map link');
    act(() => { vi.advanceTimersByTime(STANDS_MS - 1); });
    expect(pill('Copy map link')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(1); });
    await gone();
    expect(ran()).toBe(0);
  });

  spec('UI-127', 'stays while one of its pills holds the keyboard focus, and its six seconds start again once the focus left', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mount();
    raise('Download started', 'Copy map link');
    act(() => { pill('Copy map link').focus(); });
    act(() => { vi.advanceTimersByTime(STANDS_MS * 10); });
    // Moving between its pills is not leaving it.
    act(() => { pill(putAway).focus(); });
    act(() => { vi.advanceTimersByTime(STANDS_MS * 10); });
    expect(notice()).not.toBeNull();
    act(() => { screen.getByRole('button', { name: 'Paint' }).focus(); });
    act(() => { vi.advanceTimersByTime(STANDS_MS - 1); });
    expect(notice()).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    await gone();
  });

  spec('UI-127', 'leaves the page\'s other controls reachable, and gives the focus back to the one that held it as it leaves', async () => {
    mount();
    const paint = screen.getByRole('button', { name: 'Paint' });
    act(() => { paint.focus(); });
    raise('The map is not being stored', 'Save and share');
    // The notice takes no focus by itself and closes nothing off.
    expect(document.activeElement).toBe(paint);
    expect(paint.closest('[inert], [aria-hidden="true"]')).toBeNull();
    act(() => { pill(putAway).focus(); });
    expect(document.activeElement).toBe(pill(putAway));
    act(() => { fireEvent.click(pill(putAway)); });
    await waitFor(() => expect(notice()).toBeNull());
    expect(document.activeElement).toBe(paint);
  });

  spec('UI-127', 'is announced as a toast is: an error as an alert, any other as a status', () => {
    mount();
    raise('Could not read saved maps', 'Change planet', 'error');
    expect(screen.getByRole('alert').textContent).toContain('Could not read saved maps');
    raise('Download started', 'Copy map link');
    expect(screen.getByRole('status').textContent).toContain('Download started');
  });

  spec('UI-127', 'a toast that offers any other press keeps it in the toast', () => {
    mount();
    act(() => { showToast('Deleted “Pier”', 'info', { label: 'Undo', run: () => {} }); });
    expect(within(screen.getByTestId('toast')).getByRole('button', { name: 'Undo' })).toBeTruthy();
    expect(notice()).toBeNull();
  });
});

describe('the browser notice', () => {
  const mountNotice = () => render(<MotionConfig reducedMotion="always"><I18nProvider><UnsupportedBrowserNotice /></I18nProvider></MotionConfig>);

  spec('UI-127', 'stands on the shelf with its two download links and its answer, and a press on the answer takes it away for good', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WECHAT);
    expect(browserNoticeDue()).toBe(true);
    mountNotice();
    const shown = within(screen.getByTestId('browser-notice-shelf')).getByTestId('unsupported-browser-notice');
    expect(takesTaps(shown)).toBe(true);
    expect(shown.textContent).toContain(t('browser.unsupported_title'));
    expect(shown.textContent).toContain(t('browser.unsupported_body'));
    const { chrome, firefox } = activeTarget().browserDownloads;
    expect(within(shown).getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual([chrome, firefox]);
    act(() => { fireEvent.click(within(shown).getByRole('button', { name: t('browser.dismiss') })); });
    await waitFor(() => expect(screen.queryByTestId('unsupported-browser-notice')).toBeNull());
    expect(browserNoticeDue()).toBe(false);
  });

  spec('UI-127', 'the other notices stand on the shelf with it', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(WECHAT);
    render(<MotionConfig reducedMotion="always"><I18nProvider><UnsupportedBrowserNotice /><ToastContainer /></I18nProvider></MotionConfig>);
    raise('Download started', 'Copy map link');
    expect(screen.getByTestId('unsupported-browser-notice')).toBeTruthy();
    expect(pill('Copy map link')).toBeTruthy();
  });
});
