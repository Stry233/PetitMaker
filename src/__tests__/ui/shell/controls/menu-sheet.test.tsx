// @vitest-environment jsdom
/** The menu's rows open their windows or press their commands: each row is found by its role and
 *  label and pressed. jsdom has no install dialog, so the browser's install offer and the display
 *  mode stand in for a real device's. */
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '../../../../i18n/context';
import { translations } from '../../../_support/locale-tables';
import { spec } from '../../../_support/spec';
import { MODAL_IDS } from '../../../../state/slices/shell';
import { useEditorStore } from '../../../../state/store';
import { watchInstallOffer } from '../../../../platform/device/app-install';
import { MenuSheet } from '../../../../ui/shell/controls/MenuSheet';

const s = () => useEditorStore.getState();

function mount() {
  const trigger = createRef<HTMLButtonElement>();
  return render(
    <I18nProvider>
      <button ref={trigger} type="button" />
      <MenuSheet open onDismiss={vi.fn()} trigger={trigger as React.RefObject<HTMLElement>} />
    </I18nProvider>,
  );
}

beforeEach(() => {
  useEditorStore.setState({ locale: 'en', planetSession: null, repairSession: null });
  for (const id of MODAL_IDS) s().setModal(id, false);
});
afterEach(() => {
  cleanup();
  for (const id of MODAL_IDS) s().setModal(id, false);
});

describe('the menu', () => {
  const ROWS = [
    ['modal.new_title', 'newProject'],
    ['import.title', 'import'],
    ['modal.settings_title', 'settings'],
    ['modal.help_title', 'help'],
    ['modal.about_title', 'about'],
  ] as const;

  for (const [labelKey, window] of ROWS) {
    it(`opens the ${window} window from its row`, () => {
      mount();
      expect(s().modals[window]).toBe(false);
      fireEvent.click(screen.getByRole('menuitem', { name: translations.en[labelKey] }));
      expect(s().modals[window]).toBe(true);
    });
  }

  const HELD = [
    ['a planet being edited', { planetSession: { entryId: null } as never }],
    ['a hand repair', { repairSession: { phase: 'hand' } as never }],
  ] as const;

  for (const [session, state] of HELD) {
    it(`[UI-74] offers only Settings, Help and About during ${session}`, () => {
      useEditorStore.setState(state);
      mount();
      expect(screen.getAllByRole('menuitem').map((row) => row.textContent)).toEqual(
        (['modal.settings_title', 'modal.help_title', 'modal.about_title'] as const).map((key) => translations.en[key]),
      );
    });
  }
});

/** The browser's install offer, as Chromium fires it once the page can be installed. */
function offerInstall() {
  const prompt = vi.fn(() => Promise.resolve());
  const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt, userChoice: new Promise<never>(() => {}) });
  act(() => { window.dispatchEvent(offer); });
  return prompt;
}

describe('the menu\'s Install as app', () => {
  const INSTALL = translations.en['install.app'];
  const rowNames = () => screen.getAllByRole('menuitem').map((row) => row.textContent);
  const originalMatchMedia = window.matchMedia;
  let unwatch: () => void = () => {};
  beforeEach(() => { unwatch = watchInstallOffer(); });
  afterEach(() => {
    unwatch();
    window.matchMedia = originalMatchMedia;
  });

  spec('UI-78', 'stands right above About once the browser offers to install', () => {
    offerInstall();
    mount();
    expect(rowNames().slice(-3)).toEqual([translations.en['modal.help_title'], INSTALL, translations.en['modal.about_title']]);
  });

  spec('UI-79', 'opens the browser\'s install dialog within the press', () => {
    const prompt = offerInstall();
    mount();
    fireEvent.click(screen.getByRole('menuitem', { name: INSTALL }));
    expect(prompt).toHaveBeenCalledTimes(1);
  });

  spec('UI-80', 'is absent where the browser offers no way to install', () => {
    mount();
    expect(rowNames()).not.toContain(INSTALL);
  });

  spec('UI-80', 'is absent in an installed app, even with the browser\'s offer standing', () => {
    window.matchMedia = ((query: string) => ({ matches: query === '(display-mode: standalone)', media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    offerInstall();
    mount();
    expect(rowNames()).not.toContain(INSTALL);
  });
});
