/**
 * `src/core` is the engine a port to another game keeps: plain data and functions that run the same
 * in a browser, a worker, Node and a test. It reads no browser globals, starts no timers, reads neither
 * the wall clock nor `Math.random`, touches no storage, spawns no workers and imports neither React
 * nor zustand. What still does is listed in `purity-allowlist.json`, by repository path with the
 * names it uses and its reason.
 */
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { SRC, allSpecifiers, globalReads, sourceFiles, srcRelative } from '../_support/source-graph';
import allowlist from './purity-allowlist.json';

const CORE = join(SRC, 'core');

/** Runtime names that exist only in a browser or tie code to the host's clock, storage or threads. */
const GLOBALS = [
  'window', 'document', 'navigator', 'location', 'screen', 'matchMedia', 'getComputedStyle',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame',
  'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'queueMicrotask',
  'Worker', 'SharedWorker', 'BroadcastChannel', 'MessageChannel', 'postMessage',
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource',
  'Image', 'OffscreenCanvas', 'createImageBitmap', 'crypto', 'performance', 'Date', 'Math.random',
] as const;

/** Packages core never imports. */
const PACKAGES = ['react', 'react-dom', 'zustand', 'framer-motion', 'three', 'pixi.js', 'pixi.js-legacy'] as const;

const ALLOW: Readonly<Record<string, { uses: string[]; reason: string }>> = allowlist;

/** The globals `text` reads as values, through `globalThis` and `self` included, in source order. */
const globalsIn = (text: string, path = 'src/core/x.ts'): string[] => globalReads(path, GLOBALS, text);

/** Every impure use in core, as `file: name`. */
function impureUses(): Map<string, Set<string>> {
  const uses = new Map<string, Set<string>>();
  const add = (file: string, name: string): void => {
    if (!uses.has(file)) uses.set(file, new Set());
    uses.get(file)!.add(name);
  };
  for (const file of sourceFiles(CORE)) {
    const rel = `src/${srcRelative(file)}`;
    for (const name of globalReads(file, GLOBALS)) add(rel, name);
    for (const spec of allSpecifiers(file)) {
      const pkg = PACKAGES.find((p) => spec === p || spec.startsWith(`${p}/`));
      if (pkg) add(rel, pkg);
      if (spec.includes('?worker')) add(rel, 'Worker');
    }
  }
  return uses;
}

describe('core purity', () => {
  it('reads no browser globals, timers, clock, randomness, storage or workers and imports neither React nor zustand', () => {
    const offenders: string[] = [];
    for (const [file, names] of impureUses()) {
      const allowed = new Set(ALLOW[file]?.uses ?? []);
      for (const name of names) if (!allowed.has(name)) offenders.push(`${file}: ${name}`);
    }
    expect(offenders).toEqual([]);
  });

  it('every allowlist entry is still needed', () => {
    const uses = impureUses();
    const stale: string[] = [];
    for (const [file, entry] of Object.entries(ALLOW)) {
      for (const name of entry.uses) if (!uses.get(file)?.has(name)) stale.push(`${file}: ${name}`);
    }
    expect(stale).toEqual([]);
  });

  it('sees what it is looking for', () => {
    expect(globalsIn('const a = 1; // window\nwindow.alert("setTimeout")')).toEqual(['window']);
    expect(globalsIn('const o = { window: 3 }; type O = { crypto?: 1 }; o.setTimeout(); xWorker();')).toEqual([]);
    expect(globalsIn('setTimeout(f, 0); new Worker(u);')).toEqual(['setTimeout', 'Worker']);
    expect(globalsIn('Date.now(); Math.random(); Math.floor(x); type T = { Date: 1 }; xDate;')).toEqual(['Date', 'Math.random']);
  });

  it('sees a global reached through globalThis or self, and not a local of the same name', () => {
    expect(globalsIn("globalThis.setTimeout(f); self.fetch(u); globalThis['crypto'].subtle; globalThis.Math.random();"))
      .toEqual(['setTimeout', 'fetch', 'crypto', 'Math.random']);
    expect(globalsIn('const performance = clock(); performance.now(); function f(Date: number) { return Date; } let x: Date; const { fetch } = io; fetch(u); const { crypto: c } = io;'))
      .toEqual([]);
  });
});
