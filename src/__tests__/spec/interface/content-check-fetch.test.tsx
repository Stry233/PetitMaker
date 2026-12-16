// @vitest-environment jsdom
/**
 * The content check's data downloads when the check may run: Save and share opened on another section
 * fetches none of it, and the share picture fetches it as it shows.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { Windows } from '../../../ui/shell/windows/Windows';
import { __resetWindowFiles } from '../../../ui/shell/warm/window-files';
import { I18nProvider } from '../../../i18n/context';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { setStoreState } from '../../_support/store';
import { makeState } from '../../_support/map-state';
import { mapCheckWarmUrls } from '../../../pipelines/moderation/map-facts';
import type { ShareSection } from '../../../state/store';
import { handWebSurfaces } from '../../_support/frame-surfaces';

handWebSurfaces();

const Wrapper = ({ children }: { children: React.ReactNode }) => <I18nProvider>{children}</I18nProvider>;

/** Every address the page asked for: fetches and prefetch links alike. */
let requested: string[] = [];
let links: MutationObserver | null = null;

/** The check's runtime and data files, as this browser would load them. */
let checkFiles: ReadonlySet<string> = new Set();

/** Whether any of the check's files was asked for. */
const checkDataAsked = (): boolean => requested.some((url) => checkFiles.has(new URL(url, location.href).href));

function openShare(section: ShareSection) {
  const state = makeState(8, 8);
  setStoreState({ gridState: state, commandExecutor: createExecutor(state, createDefaultRegistry()), locale: 'en' });
  act(() => { useEditorStore.getState().openShare(section); });
  render(<Windows />, { wrapper: Wrapper });
}

describe('the content check downloads its data when it may run', () => {
  beforeAll(async () => {
    checkFiles = new Set((await mapCheckWarmUrls()).map((url) => new URL(url, location.href).href));
  });
  beforeEach(() => {
    __resetWindowFiles();
    requested = [];
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL) => {
      requested.push(String(input instanceof Request ? input.url : input));
      return Promise.resolve(new Response(new Uint8Array(0)));
    }));
    links = new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) if (node instanceof HTMLLinkElement) requested.push(node.href);
    });
    links.observe(document.head, { childList: true });
  });
  afterEach(() => {
    cleanup();
    links?.disconnect();
    vi.unstubAllGlobals();
    act(() => { useEditorStore.getState().setModal('share', false); });
  });

  spec('UI-37', 'Save and share opened on the checklist fetches none of the check data', async () => {
    openShare('stats');
    // The window's own work settles: a fetch it would start has started by then.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(checkDataAsked()).toBe(false);
  });

  spec('UI-37', 'Save and share opened on the save file fetches none of the check data', async () => {
    openShare('keep');
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(checkDataAsked()).toBe(false);
  });

  spec('UI-37', 'the share picture fetches the check data as it shows', async () => {
    openShare('friend');
    await waitFor(() => expect(checkDataAsked()).toBe(true));
  });
});
