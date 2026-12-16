// @vitest-environment jsdom
/** The editor's nine languages: complete tables, the language a visit opens in, and the languages each
 *  Lite host's package offers. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { LOCALES } from '../../../core/model/locale';
import { LOCALE_INFO } from '../../../i18n/locale-info';
import { translateFor } from '../../../i18n/context';
import { readPref } from '../../../platform/storage/prefs';
import { HELP_TABLES } from '../../_support/locale-tables';
import { LITE_HOSTS, type LiteHostId } from '../../../platform/build/lite-hosts';

const visit = (language: string): void => { vi.stubGlobal('navigator', { ...navigator, language }); };

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('the languages', () => {
  spec('UI-01', 'are the nine the editor promises, and Help leaves no value blank in any of them', () => {
    expect(LOCALES.map((l) => LOCALE_INFO[l].englishName).sort())
      .toEqual(['English', 'French', 'Indonesian', 'Japanese', 'Korean', 'Russian', 'Simplified Chinese', 'Thai', 'Vietnamese']);
    for (const locale of LOCALES) {
      const blank = Object.entries(HELP_TABLES[locale]).filter(([, text]) => text.trim() === '').map(([key]) => key);
      expect({ locale, blank }).toEqual({ locale, blank: [] });
    }
  });
});

describe('the language a visit opens in', () => {
  spec('UI-02', 'follows the browser language on a first visit when it is one of the nine, and is English otherwise', () => {
    for (const [language, opens] of [['ja-JP', 'ja'], ['ko-KR', 'ko'], ['zh-Hant-TW', 'zh'], ['fr-CA', 'fr'], ['th', 'th'], ['vi-VN', 'vi'], ['de-DE', 'en'], ['pt-BR', 'en']] as const) {
      visit(language);
      expect(readPref('locale'), language).toBe(opens);
    }
  });

  spec('UI-02', 'remembers a chosen language and opens the next visit in it from the first frame', async () => {
    visit('en-US');
    const before = await import('../../../state/store');
    before.useEditorStore.getState().setLocale('ja');

    vi.resetModules();
    const { useEditorStore } = await import('../../../state/store');
    expect(useEditorStore.getState().locale).toBe('ja');
    const { mountApp } = await import('../../../ui/app/boot');
    const { I18nProvider, useT } = await import('../../../i18n/context');
    const frames: string[] = [];
    function FirstWords() {
      frames.push(useT()('generate.budget_adapted'));
      return null;
    }
    const root = document.body.appendChild(document.createElement('div'));
    mountApp(root, <I18nProvider><FirstWords /></I18nProvider>);
    await waitFor(() => expect(frames.length).toBeGreaterThan(0));
    expect(frames[0]).toBe(translateFor('ja', 'generate.budget_adapted'));
  });

  spec('UI-02', 'opens in English rather than not at all when the remembered language\'s strings never arrive', async () => {
    visit('en-US');
    (await import('../../../state/store')).useEditorStore.getState().setLocale('ja');
    vi.resetModules();
    vi.doMock('../../../i18n/translations', async () => ({
      ...await vi.importActual<object>('../../../i18n/translations'), loadLocale: () => new Promise<void>(() => {}),
    }));
    try {
      const { mountApp, LOCALE_WAIT_MS } = await import('../../../ui/app/boot');
      const { I18nProvider, useT } = await import('../../../i18n/context');
      const frames: string[] = [];
      function FirstWords() {
        frames.push(useT()('generate.budget_adapted'));
        return null;
      }
      vi.useFakeTimers();
      mountApp(document.body.appendChild(document.createElement('div')), <I18nProvider><FirstWords /></I18nProvider>);
      await act(async () => { await vi.advanceTimersByTimeAsync(LOCALE_WAIT_MS); });
      vi.useRealTimers();
      await waitFor(() => expect(frames.length).toBeGreaterThan(0));
      expect(frames[0]).toBe(translateFor('en', 'generate.budget_adapted'));
    } finally {
      vi.useRealTimers();
      vi.doUnmock('../../../i18n/translations');
    }
  });

  spec('UI-03', 'keeps the language chosen last when an earlier choice\'s strings arrive after it', async () => {
    vi.resetModules();
    const { useEditorStore } = await import('../../../state/store');
    const { localeLoaded } = await import('../../../i18n/translations');
    const { switchLocale } = await import('../../../editor/settings/locale');
    useEditorStore.getState().setLocale('en');
    expect(localeLoaded('ru')).toBe(false);
    switchLocale('ru');
    switchLocale('en');
    await waitFor(() => expect(localeLoaded('ru')).toBe(true));
    await new Promise((settled) => setTimeout(settled, 0));
    expect(useEditorStore.getState().locale).toBe('en');
  });

  // A page declared in another language than it shows is machine-translated by the browser, whose
  // rewritten text nodes fail React's next commit of the surface holding them.
  spec('UI-02', 'is the language the page declares, windows outside the editor\'s root included, and follows a switch', async () => {
    visit('zh-CN');
    vi.resetModules();
    const { useEditorStore } = await import('../../../state/store');
    const { I18nProvider } = await import('../../../i18n/context');
    document.documentElement.setAttribute('lang', 'en');
    const view = render(<I18nProvider><div /></I18nProvider>);
    await waitFor(() => expect(document.documentElement.lang).toBe(LOCALE_INFO.zh.tag));
    act(() => useEditorStore.getState().setLocale('ja'));
    await waitFor(() => expect(document.documentElement.lang).toBe(LOCALE_INFO.ja.tag));
    view.unmount();
  });

  spec('UI-02', 'is never machine-translated by the browser, whose rewritten text would break the open window', () => {
    const page = readFileSync(resolve(__dirname, '../../../../index.html'), 'utf8');
    expect(page).toMatch(/<html\b[^>]*\btranslate="no"/);
  });
});

/** The table modules a test build loads empty, put back after each test. */
const emptied: string[] = [];

/** The i18n registry and the offered languages as the Lite build for `host` evaluates them: the build
 *  loads the tables of every language the package leaves out as an empty module (`scripts/edition-build.mts`). */
async function liteBuild(host: LiteHostId) {
  vi.resetModules();
  vi.stubGlobal('__PETIT_LITE__', true);
  vi.stubGlobal('__PETIT_LITE_HOST__', host);
  vi.stubEnv('PETIT_LITE_HOST', '');
  for (const locale of LOCALES.filter((l) => !LITE_HOSTS[host].locales.includes(l))) {
    for (const path of [`../../../i18n/locales/${locale}`, `../../../i18n/locales/help/${locale}`]) {
      vi.doMock(path, async () => Object.fromEntries(Object.keys(await vi.importActual(path)).map((name) => [name, undefined])));
      emptied.push(path);
    }
  }
  const i18n = await import('../../../i18n/translations');
  const { EDITION_LOCALES } = await import('../../../platform/build/edition');
  return { i18n, offered: EDITION_LOCALES };
}

/** The interface and Help tables the registry holds once every language has been asked for. */
async function tablesAfterAsking(host: LiteHostId) {
  const { i18n, offered } = await liteBuild(host);
  await i18n.loadAllLocales();
  await Promise.all(LOCALES.map((locale) => Promise.all([i18n.loadLocale(locale), i18n.loadHelpTables(locale)])));
  return { offered, ui: Object.keys(i18n.translations).sort(), help: Object.keys(i18n.helpTranslations).sort() };
}

describe('the languages of each Lite package', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    for (const path of emptied.splice(0)) vi.doUnmock(path);
    vi.resetModules();
  });

  spec('UI-25', 'offer Chinese and English alone in the Xiaohongshu package, for the interface and Help alike', async () => {
    expect(await tablesAfterAsking('xhs')).toEqual({ offered: ['zh', 'en'], ui: ['en', 'zh'], help: ['en', 'zh'] });
  });

  spec('UI-25', 'offer all nine in the Bilibili package', async () => {
    const all = [...LOCALES].sort();
    expect(await tablesAfterAsking('bilibili')).toEqual({ offered: LOCALES, ui: all, help: all });
  });

  spec('UI-25', 'open a remembered language the Xiaohongshu package leaves out in the device language when it carries that, and in English otherwise', async () => {
    for (const [language, opens] of [['zh-Hant-TW', 'zh'], ['ja-JP', 'en'], ['fr-FR', 'en']] as const) {
      localStorage.setItem('petit-planet-locale', 'ja');
      visit(language);
      await liteBuild('xhs');
      const { useEditorStore } = await import('../../../state/store');
      const { translate } = await import('../../../i18n/context');
      const { loadLocale, translations } = await import('../../../i18n/translations');
      expect(useEditorStore.getState().locale, language).toBe(opens);
      await loadLocale(opens);
      expect(translate('modal.settings_language'), language).toBe(translations[opens]!['modal.settings_language']);
    }
  });
});
