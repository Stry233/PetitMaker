/**
 * Preferences are declared once. A key that is read or written anywhere in src/ but not
 * declared here is a preference nothing can enumerate, reset, or reason about.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  jsonObject, jsonPref, OWN_KEY_PREFIXES, PREFS, prefStorageAvailable, readPref, readStoredPref, removeOwnStorage, removePref, writeJsonPref, writePref,
} from '../../../platform/storage/prefs';
import { posix, sourceFiles as listSources, sourceText } from '../../_support/source-graph';

/** Every source file under src/, tests excluded, as { path, text }. */
function sourceFiles(): { path: string; text: string }[] {
  return listSources().map((path) => ({ path: posix(path), text: sourceText(path) }));
}

/** Source text without comments; a `//` right after `:` (a URL) is kept. */
function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** Files outside prefs.ts that name web storage at all, the local data reset among them: it clears
 *  no store whole, since an origin's other keys are not this app's. */
function storageOffenders(files: { path: string; text: string }[]): string[] {
  const offenders: string[] = [];
  for (const { path, text } of files) {
    if (path.endsWith('platform/storage/prefs.ts')) continue;
    if (/\b(?:localStorage|sessionStorage)\b/.test(stripComments(text))) offenders.push(path.slice(path.indexOf('/src/') + 5));
  }
  return offenders.sort();
}

beforeEach(() => localStorage.clear());

describe('prefs', () => {
  it('uses defaults when the storage property itself is denied', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Storage denied', 'SecurityError'); },
    });
    try {
      expect(readPref('uiZoom')).toBe(1);
      expect(writePref('uiZoom', 1.4)).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', descriptor);
    }
  });

  it('falls back when nothing is stored', () => {
    expect(readPref('uiZoom')).toBe(1);
  });

  it('round-trips a written value', () => {
    writePref('uiZoom', 1.4);
    expect(readPref('uiZoom')).toBe(1.4);
  });

  it('a null author is stored as no entry and reads back as null, never the text "null"', () => {
    writePref('blueprintAuthor', 'Mei');
    expect(readPref('blueprintAuthor')).toBe('Mei');
    writePref('blueprintAuthor', null);
    expect(localStorage.getItem(PREFS.blueprintAuthor.key)).toBeNull();
    expect(readPref('blueprintAuthor')).toBeNull();
  });

  it('falls back when the stored value is out of range', () => {
    localStorage.setItem('petit-planet-ui-zoom', '99');
    expect(readPref('uiZoom')).toBe(1);
  });

  it('falls back when the stored value is not a member of the union', () => {
    localStorage.setItem('petit-planet-view-mode', 'holograph');
    expect(readPref('viewMode')).toBe('2d');
  });

  it('reaches web storage only through the prefs module', () => {
    expect(storageOffenders(sourceFiles())).toEqual([]);
  });

  it('files every key under one of the app\'s own prefixes, which is what the local data reset removes', () => {
    const outside = Object.values(PREFS).map((pref) => pref.key).filter((key) => !OWN_KEY_PREFIXES.some((prefix) => key.startsWith(prefix)));
    expect(outside).toEqual([]);
  });

  it('removes its own keys from local and session storage and leaves every other key of the origin', () => {
    localStorage.setItem('petit-planet-locale', 'en');
    localStorage.setItem('petit-agent-settings-v1', '{}');
    localStorage.setItem('petit.navGestureHintSeen', '1');
    localStorage.setItem('petit-planet-map-journal:m1/assistant-log', '{}');
    localStorage.setItem('other-tool:save', 'kept');
    localStorage.setItem('petitions', 'not this app\'s either');
    sessionStorage.setItem('petit-planet-tab-map', 'm1');
    sessionStorage.setItem('other-tool:tab', 'kept');
    removeOwnStorage();
    const keysOf = (storage: Storage): string[] => Array.from({ length: storage.length }, (_, i) => storage.key(i)!).sort();
    expect(keysOf(localStorage)).toEqual(['other-tool:save', 'petitions']);
    expect(keysOf(sessionStorage)).toEqual(['other-tool:tab']);
    sessionStorage.clear();
  });

  it('flags storage reached through an alias, a bracket or a global, the reset included', () => {
    const planted = (text: string, path = '/repo/src/io/planted.ts') => storageOffenders([{ path, text }]);
    expect(planted('const s = localStorage;\ns.getItem(k);')).toEqual(['io/planted.ts']);
    expect(planted("window['sessionStorage'].length;")).toEqual(['io/planted.ts']);
    expect(planted('globalThis.localStorage?.setItem(k, v);')).toEqual(['io/planted.ts']);
    expect(planted('// localStorage is mentioned here\n/* sessionStorage too */ const url = "https://x";')).toEqual([]);
    expect(planted('localStorage.clear();\nsessionStorage.clear();', '/repo/src/io/storage/local-reset.ts')).toEqual(['io/storage/local-reset.ts']);
  });
});

describe('stored prefs', () => {
  const denyStorage = (run: () => void): void => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')!;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('Storage denied', 'SecurityError'); },
    });
    try { run(); } finally { Object.defineProperty(globalThis, 'localStorage', descriptor); }
  };

  it('tells an unset key from unavailable storage', () => {
    expect(readStoredPref('tourSeen')).toEqual({ available: true, raw: null });
    localStorage.setItem(PREFS.tourSeen.key, '1');
    expect(readStoredPref('tourSeen')).toEqual({ available: true, raw: '1' });
    expect(prefStorageAvailable()).toBe(true);
    denyStorage(() => {
      expect(readStoredPref('tourSeen')).toEqual({ available: false });
      expect(prefStorageAvailable()).toBe(false);
    });
  });

  it('removes a key and reports a refused removal', () => {
    writePref('autosave', 'map');
    expect(removePref('autosave')).toBe(true);
    expect(localStorage.getItem(PREFS.autosave.key)).toBeNull();
    denyStorage(() => expect(removePref('autosave')).toBe(false));
  });
});

describe('json record prefs', () => {
  const asList = (data: unknown) => (Array.isArray(data) ? data as unknown[] : null);

  it('round-trips a record and reads an unset, non-JSON or refused one as null', () => {
    expect(jsonPref('ownImageExports', asList)).toBeNull();
    expect(writeJsonPref('ownImageExports', ['a'])).toBe(true);
    expect(jsonPref('ownImageExports', asList)).toEqual(['a']);
    localStorage.setItem(PREFS.ownImageExports.key, '{"broken');
    expect(jsonPref('ownImageExports', asList)).toBeNull();
    localStorage.setItem(PREFS.ownImageExports.key, '{"a":1}');
    expect(jsonPref('ownImageExports', asList)).toBeNull();
    expect(jsonPref('ownImageExports', jsonObject)).toEqual({ a: 1 });
  });

  it('unwraps the envelope its owner wrote, and lets a failing decode reach the caller', () => {
    writeJsonPref('customPlanets', { v: 1 }, (json) => 'env:' + json);
    expect(localStorage.getItem(PREFS.customPlanets.key)).toBe('env:{"v":1}');
    expect(jsonPref('customPlanets', jsonObject, (stored) => stored.slice(4))).toEqual({ v: 1 });
    const fault = new TypeError('decoder bug');
    expect(() => jsonPref('customPlanets', jsonObject, () => { throw fault; })).toThrow(fault);
  });

  it('accepts only plain objects as records', () => {
    expect(jsonObject([])).toBeNull();
    expect(jsonObject(null)).toBeNull();
    expect(jsonObject(3)).toBeNull();
    expect(jsonObject({ v: 1 })).toEqual({ v: 1 });
  });
});
