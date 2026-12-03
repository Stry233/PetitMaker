// @vitest-environment jsdom
/** The languages each Lite host's package offers, and the language a visit opens in there. */
import { afterEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { LOCALES } from '../../../core/model/locale';
import { LITE_HOSTS, type LiteHostId } from '../../../platform/build/lite-hosts';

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

const visit = (language: string): void => { vi.stubGlobal('navigator', { ...navigator, language }); };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  for (const path of emptied.splice(0)) vi.doUnmock(path);
  vi.resetModules();
  localStorage.clear();
});

describe('the languages of each Lite package', () => {
  spec('UI-25', 'offer Chinese and English alone in the Xiaohongshu package, for the interface and Help alike', async () => {
    expect(await tablesAfterAsking('xhs')).toEqual({ offered: ['zh', 'en'], ui: ['en', 'zh'], help: ['en', 'zh'] });
  });

  spec('UI-25', 'offer all seven in the Bilibili package', async () => {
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
