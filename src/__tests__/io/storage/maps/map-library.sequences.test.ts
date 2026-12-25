// Randomized sequences of what several tabs do to the map library, against the library's
// and the tab binding's public seams, with the editor's own order of calls mirrored from
// `editor/opening/restore.ts`, `editor/live/leave-map.ts` and `editor/commands/maps.ts`.
// Every save text carries a content tag; a store-wide audit sees each write the backend takes and
// says where a record took content that does not descend from what it held, content of another map,
// an entry that disagrees with its save, or a deleted map that came back.
// Profiles: plain, deaths, freeze, all; every one runs unless SEQ_PROFILE names one. A failure prints
// the seeds and the first step that broke each rule. SEQ_SEED=<n> SEQ_TRACE=1 prints one seed's steps;
// SEQ_TABS caps the tabs.
// Run: SEQ_SEEDS=1000 SEQ_STEPS=80 SEQ_PROFILE=plain npx vitest run --maxWorkers=2 src/__tests__/io/storage/maps/map-library.sequences.test.ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTabMap, type TabMap, type TabPorts } from '../../../../io/storage/maps/tab-map';
import { createMapLibrary, type MapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../../io/storage/maps/map-backend';
import type { MapFacts } from '../../../../io/storage/maps/map-facts';
import { decodeRecord, encodeRecord } from '../../../../io/storage/record-codec';
import { buildSaveFile } from '../../../../io/save/json-codec';
import { workingMap } from '../../../_support/stored-maps';
import { tabWorld, type TabWorld, type WorldTab } from '../../../_support/tab-world';
import { HANG_MS, SLOW_HANG_MS } from '../../../_support/limits';
import { makeRng } from '../../../../core/base/rng';

type Profile = 'plain' | 'deaths' | 'freeze' | 'all';
const PROFILES: readonly Profile[] = process.env.SEQ_PROFILE ? [process.env.SEQ_PROFILE as Profile] : ['plain', 'deaths', 'freeze', 'all'];
const SEEDS = Number(process.env.SEQ_SEEDS ?? 25);
const FIRST = Number(process.env.SEQ_FIRST ?? 1);
const STEPS = Number(process.env.SEQ_STEPS ?? 60);
const ONLY = process.env.SEQ_SEED ? Number(process.env.SEQ_SEED) : null;
/** The most tabs open at once. */
const TABS = Number(process.env.SEQ_TABS ?? 4);
const TRACE = process.env.SEQ_TRACE === '1';

const BASE = buildSaveFile(workingMap('base'));
const TEMPLATE_ID = workingMap('base').template.id;

/** The map a content belongs to: unknown until the first save of a new map makes its record. */
interface Home { id: string | null }

interface Violation { kind: string; detail: string; step: number }

interface World {
  disk: MapBackend;
  tabs: TabWorld;
  clock: number;
  step: number;
  parent: Map<number, number | null>;
  tagHome: Map<number, Home>;
  homes: Map<string, Home>;
  stored: Map<string, { tag: number; title: string; changedAt: number }>;
  deleted: Set<string>;
  violations: Violation[];
  log: string[];
  nextTag: number;
  /** The journal's copy in the database, and whether local storage has room for the journal's own entry. */
  deep: Map<string, string>;
  localFull: boolean;
}

interface Sim {
  name: string;
  page: WorldTab;
  gate: { dead: boolean; dying: null | 'no-commit' | 'commit-no-ack' };
  maps: MapLibrary;
  tab: TabMap;
  session: () => string | null;
  screen: { tag: number | null; title: string; home: Home; dirty: boolean };
  frozen: boolean;
}

const never = <T,>(): Promise<T> => new Promise<T>(() => {});

function saveText(tag: number, title: string): string {
  return encodeRecord(JSON.stringify({ ...BASE, autosave: 1, notes: { ...(title ? { title } : {}), description: String(tag) } }));
}
function factsOf(title: string): MapFacts {
  return { title, templateId: TEMPLATE_ID, planetName: null, objects: 0, terrainCells: 1 };
}
function readTag(save: string): { tag: number; title: string } {
  const file = JSON.parse(decodeRecord(save)) as { notes?: { title?: string; description?: string } };
  return { tag: Number(file.notes?.description), title: file.notes?.title ?? '' };
}

function descends(w: World, tag: number, ancestor: number): boolean {
  for (let t: number | null = tag; t !== null && t !== undefined; t = w.parent.get(t) ?? null) if (t === ancestor) return true;
  return false;
}

function violate(w: World, kind: string, detail: string): void {
  w.violations.push({ kind, detail, step: w.step });
  w.log.push(`  !! ${kind}: ${detail}`);
}

/** The audit of each write the store takes from a page. */
function audited(w: World, sim: { name: string; gate: Sim['gate'] }): MapBackend {
  const { disk } = w;
  const gated = <T,>(apply: () => T | Promise<T>): T | Promise<T> => {
    if (sim.gate.dead || sim.gate.dying === 'no-commit') return never<T>();
    if (sim.gate.dying === 'commit-no-ack') { void apply(); return never<T>(); }
    return apply();
  };
  return {
    kind: 'many',
    entries: () => (sim.gate.dead ? never() : disk.entries()),
    save: (id) => (sim.gate.dead ? never() : disk.save(id)),
    record: (id) => (sim.gate.dead ? never() : disk.record(id)),
    claim: (id) => Promise.resolve(gated(() => disk.claim(id))),
    // A write is audited once the store has taken it: one the store judged stale or gone lands nothing.
    put: (id, entry, save, guard, carry) => gated(async () => {
      const how = await disk.put(id, entry, save, guard, carry);
      if (how !== 'stored') {
        w.log.push(`    put ${sim.name} ${id} ${how}`);
        return how;
      }
      const e = entry as { title?: string; changedAt?: number };
      const { tag, title } = readTag(save);
      const prev = w.stored.get(id);
      w.log.push(`    put ${sim.name} ${id} tag=${tag} title=${JSON.stringify(title)} at=${e.changedAt}${prev ? ` over tag=${prev.tag} at=${prev.changedAt}` : ' (new)'}`);
      if (e.title !== title) violate(w, 'title-mismatch', `${id}: entry title ${JSON.stringify(e.title)} beside save title ${JSON.stringify(title)}`);
      if (w.deleted.has(id)) violate(w, 'resurrected', `${id}: a deleted map was stored again by ${sim.name} (tag ${tag})`);
      if (prev && !descends(w, tag, prev.tag)) {
        violate(w, descends(w, prev.tag, tag) ? 'older-over-newer' : 'foreign-content', `${id}: ${sim.name} stored tag ${tag} over tag ${prev.tag}, which it does not descend from`);
      }
      if (prev && (e.changedAt ?? 0) < prev.changedAt) violate(w, 'time-back', `${id}: changedAt ${e.changedAt} after ${prev.changedAt}`);
      const home = w.tagHome.get(tag);
      if (home && !(prev && prev.tag === tag)) {
        if (home.id === null) {
          if (prev) violate(w, 'new-map-over-record', `${id}: a new map's first save (tag ${tag}) landed on an existing record`);
          else { home.id = id; w.homes.set(id, home); }
        } else if (home.id !== id) {
          if (prev) violate(w, 'other-maps-content', `${id}: ${sim.name} stored tag ${tag}, content of map ${home.id}`);
          else w.homes.set(id, { id });
        }
      } else if (!prev && !w.homes.has(id)) w.homes.set(id, { id });
      w.stored.set(id, { tag, title, changedAt: e.changedAt ?? 0 });
      return how;
    }),
    patchEntry: (id, patch, at) => Promise.resolve(gated(async () => {
      const how = await disk.patchEntry(id, patch, at);
      w.log.push(`    patchEntry ${sim.name} ${id} ${how}`);
      if (how !== 'stored') return how;
      const e = (await disk.record(id))!.entry as { title?: string; changedAt?: number; thumb?: string };
      const prev = w.stored.get(id);
      if (!prev) violate(w, 'entry-without-save', `${id}: ${sim.name} stored an entry for a record with no save`);
      else if (e.changedAt !== prev.changedAt || e.title !== prev.title) {
        violate(w, 'stale-entry', `${id}: ${sim.name} left an entry (title ${JSON.stringify(e.title)}, at ${e.changedAt}) beside a save of title ${JSON.stringify(prev.title)}, at ${prev.changedAt}`);
      }
      const thumbTag = e.thumb ? Number(e.thumb.split(',')[1]) : NaN;
      const home = Number.isFinite(thumbTag) ? w.tagHome.get(thumbTag) : undefined;
      if (home && home.id !== null && home.id !== id && !(prev && descends(w, prev.tag, thumbTag))) violate(w, 'other-maps-picture', `${id}: picture of tag ${thumbTag}, content of map ${home.id}`);
      return how;
    })),
    putEntry: (id, entry) => Promise.resolve(gated(() => {
      const e = entry as { title?: string; changedAt?: number; thumb?: string };
      const prev = w.stored.get(id);
      w.log.push(`    putEntry ${sim.name} ${id} at=${e.changedAt} title=${JSON.stringify(e.title)}`);
      if (!prev) violate(w, 'entry-without-save', `${id}: ${sim.name} stored an entry for a record with no save`);
      else if (e.changedAt !== prev.changedAt || e.title !== prev.title) {
        violate(w, 'stale-entry', `${id}: ${sim.name} stored an entry alone (title ${JSON.stringify(e.title)}, at ${e.changedAt}) beside a save of title ${JSON.stringify(prev.title)}, at ${prev.changedAt}`);
      }
      const thumbTag = e.thumb ? Number(e.thumb.split(',')[1]) : NaN;
      const home = Number.isFinite(thumbTag) ? w.tagHome.get(thumbTag) : undefined;
      if (home && home.id !== null && home.id !== id && !(prev && descends(w, prev.tag, thumbTag))) violate(w, 'other-maps-picture', `${id}: picture of tag ${thumbTag}, content of map ${home.id}`);
      return disk.putEntry(id, entry);
    })),
    remove: (id) => gated(async () => {
      w.log.push(`    remove ${sim.name} ${id}`);
      w.stored.delete(id);
      w.deleted.add(id);
      await disk.remove(id);
    }) as Promise<void>,
    attachment: (id, name) => (sim.gate.dead ? never() : disk.attachment(id, name)),
    setAttachment: (id, name, value, guard) => gated(async () => {
      const how = await disk.setAttachment(id, name, value, guard);
      w.log.push(`    keep ${sim.name} ${id}/${name}=${value} ${how}`);
      if (how !== 'stored') return how;
      if (value !== null && name === 'assistant-log') {
        const tag = Number(value.split(':')[1]);
        const home = w.tagHome.get(tag);
        const prev = w.stored.get(id);
        if (!prev) violate(w, 'kept-without-record', `${id}: ${sim.name} kept ${value} with no record`);
        else if (home && home.id !== null && home.id !== id && !descends(w, prev.tag, tag)) violate(w, 'other-maps-conversation', `${id}: holds ${value}, of map ${home.id}`);
      }
      return how;
    }),
    wipe: () => disk.wipe(),
  };
}

/** The tab's ports, silent once the page is dead. */
function portsOf(w: World, page: WorldTab, gate: Sim['gate']): TabPorts {
  const p = page.ports;
  return {
    locks: {
      take: (name) => (gate.dead ? never() : p.locks.take(name)),
      steal: (name) => (gate.dead ? never() : p.locks.steal(name)),
      names: () => (gate.dead ? never() : p.locks.names()),
      heldByOther: (name) => (gate.dead ? never() : p.locks.heldByOther(name)),
      alone: (name, work) => (gate.dead ? never() : p.locks.alone(name, work)),
    },
    channel: { post: (m) => { if (!gate.dead) p.channel.post(m); }, listen: (hear) => p.channel.listen((m) => { if (!gate.dead) hear(m); }) },
    session: { get: () => p.session.get(), set: (id) => { if (!gate.dead) p.session.set(id); } },
    journal: {
      // While local storage has no room, as other tools on a shared origin can leave it, an entry is refused.
      set: (key, text) => (gate.dead || w.localFull ? false : p.journal.set(key, text)),
      remove: (key) => { if (!gate.dead) p.journal.remove(key); },
      all: () => p.journal.all(),
      fits: () => !w.localFull,
    },
    // The journal's copy in the database: a page that dies without a commit leaves none there either.
    deepJournal: {
      set: (key, text) => {
        if (gate.dead || gate.dying === 'no-commit') return never();
        w.deep.set(key, text);
        return Promise.resolve(true);
      },
      remove: (key) => (gate.dead ? never() : Promise.resolve(w.deep.delete(key) || true)),
      all: () => (gate.dead ? never() : Promise.resolve([...w.deep].map(([key, text]) => ({ key, text })))),
    },
  };
}

let names = 0;
function openSim(w: World, session: string | null = null): Sim {
  const page = w.tabs.open(session);
  const gate: Sim['gate'] = { dead: false, dying: null };
  const name = `T${++names}`;
  const maps = createMapLibrary(audited(w, { name, gate }), { now: () => w.clock });
  const ports = portsOf(w, page, gate);
  const tab = createTabMap(maps, ports, () => w.clock);
  const sim: Sim = { name, page, gate, maps, tab, session: () => page.ports.session.get(), screen: { tag: null, title: '', home: { id: null }, dirty: false }, frozen: false };
  // What `saveBeforeLettingGo` registers: the owed save, awaited, before the map goes to another tab.
  tab.onLetGo(async () => { await flush(sim); });
  return sim;
}

/** Lets promises and the take-over's wait run until `p` ends, or gives it up as hung. */
async function settle(p?: Promise<unknown>): Promise<boolean> {
  let done = p === undefined;
  void p?.then(() => { done = true; }, () => { done = true; });
  for (let i = 0; i < 6; i++) {
    await vi.advanceTimersByTimeAsync(0);
    if (done && i >= 1) return true;
  }
  for (let i = 0; i < 3 && !done; i++) await vi.advanceTimersByTimeAsync(1600);
  await vi.advanceTimersByTimeAsync(0);
  return done;
}

/** The autosave's flush: the owed save handed over at once; resolves once it ended. */
function flush(sim: Sim): Promise<unknown> {
  if (!sim.screen.dirty || sim.screen.tag === null) return Promise.resolve();
  sim.screen.dirty = false;
  const how = { immediate: true, worthy: true, made: sim.tab.made() };
  return Promise.resolve(sim.tab.write(saveText(sim.screen.tag, sim.screen.title), factsOf(sim.screen.title), how));
}

/** What the autosave and the session hold of the map on screen to hand over later: a save in its
 *  lighter form after a refusal, a session in its shorter form, each made of the map the tab had then. */
function owedLater(sim: Sim): { save: string; facts: MapFacts; conversation: string; made: number } | null {
  if (sim.screen.tag === null) return null;
  return { save: saveText(sim.screen.tag, sim.screen.title), facts: factsOf(sim.screen.title), conversation: `conv:${sim.screen.tag}`, made: sim.tab.made() };
}

function edit(w: World, sim: Sim): void {
  const tag = w.nextTag++;
  w.parent.set(tag, sim.screen.tag);
  w.tagHome.set(tag, sim.screen.home);
  sim.screen.tag = tag;
  sim.screen.dirty = true;
}

/** `openStoredMap` and `restoreSession`, in their order. */
async function open(w: World, sim: Sim, id: string, starting = false): Promise<string> {
  const now = sim.tab.state();
  if (!starting && now.id === id && now.status === 'own') return 'open';
  if ((await sim.tab.reserve(id)) === 'held') return 'held';
  if (sim.gate.dead) return 'dead';
  const read = await sim.maps.read(id);
  if (sim.gate.dead) return 'dead';
  if (typeof read === 'string') { sim.tab.unreserve(); return read; }
  void flush(sim);
  const { tag, title } = readTag(read.save);
  // The screen holds a content of its own, a child of what was read, so a copy's content is told from its original's.
  const mine = w.nextTag++;
  w.parent.set(mine, tag);
  const home = w.homes.get(id) ?? { id };
  w.homes.set(id, home);
  w.tagHome.set(mine, home);
  sim.screen = { tag: mine, title, home, dirty: false };
  void sim.tab.bind(id).then((how) => { if (how === 'held') sim.tab.release(); });
  return 'opened';
}

async function start(w: World, sim: Sim, wanted: string | null = null): Promise<void> {
  const found = await sim.tab.start(wanted);
  if (sim.gate.dead) return;
  if ('open' in found) await open(w, sim, found.open, true);
}

async function takeOver(w: World, sim: Sim, id: string): Promise<string> {
  await sim.maps.list();
  const held = (await sim.tab.heldElsewhere()).has(id);
  const st = sim.tab.state();
  if (held || (st.id === id && st.status === 'paused')) {
    await flush(sim);
    await sim.tab.takeToOpen(id);
  }
  if (sim.gate.dead) return 'dead';
  return open(w, sim, id);
}

function die(sim: Sim): void {
  sim.gate.dead = true;
  sim.page.close();
}

const SCENARIO_OPS = {
  plain: ['edit', 'edit', 'edit', 'save', 'save', 'hide', 'lateSave', 'lateKeep', 'cancelRepair', 'open', 'open', 'takeOver', 'takeOver', 'newMap', 'rename', 'renameOwn', 'duplicate', 'remove', 'thumb', 'keep', 'reload', 'newTab', 'closeTab', 'dupTab', 'pair'],
  deaths: ['edit', 'edit', 'edit', 'save', 'save', 'hide', 'localFull', 'lateSave', 'lateKeep', 'cancelRepair', 'open', 'takeOver', 'newMap', 'rename', 'duplicate', 'remove', 'thumb', 'keep', 'reload', 'newTab', 'closeTab', 'crash', 'hideDie', 'hideDieAcked', 'restoreTab', 'pair'],
  freeze: ['edit', 'edit', 'edit', 'save', 'save', 'hide', 'lateSave', 'lateKeep', 'cancelRepair', 'open', 'takeOver', 'takeOver', 'newMap', 'rename', 'duplicate', 'remove', 'thumb', 'keep', 'reload', 'newTab', 'closeTab', 'freeze', 'thaw', 'thaw', 'pair'],
  all: ['edit', 'edit', 'edit', 'save', 'save', 'hide', 'localFull', 'lateSave', 'lateKeep', 'cancelRepair', 'open', 'takeOver', 'newMap', 'rename', 'renameOwn', 'duplicate', 'remove', 'thumb', 'keep', 'reload', 'newTab', 'closeTab', 'dupTab', 'crash', 'hideDie', 'hideDieAcked', 'restoreTab', 'freeze', 'thaw', 'pair', 'clockBack'],
} as const;

async function runSeed(seed: number, profile: Profile): Promise<World> {
  const rand = makeRng(seed).float;
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  const w: World = {
    disk: memoryMapBackend(), tabs: tabWorld(), clock: 1_000_000, step: 0, parent: new Map(), tagHome: new Map(), homes: new Map(),
    stored: new Map(), deleted: new Set(), violations: [], log: [], nextTag: 1, deep: new Map(), localFull: false,
  };
  names = 0;
  let sims: Sim[] = [];
  const dead: { session: string | null }[] = [];
  const live = (): Sim[] => sims.filter((s) => !s.frozen);
  const ids = (): string[] => [...w.stored.keys()];

  const boot = async (session: string | null = null, wanted: string | null = null): Promise<Sim> => {
    const sim = openSim(w, session);
    sims.push(sim);
    await settle(start(w, sim, wanted));
    return sim;
  };
  await boot();

  const one = (op: string, sim: Sim | undefined): Promise<unknown> | void => {
    if (op === 'newTab') { if (sims.length < TABS) return boot(null, rand() < 0.3 && ids().length ? pick(ids()) : null); return; }
    if (op === 'restoreTab') { const gone = dead.pop(); if (gone && sims.length < TABS) return boot(gone.session); return; }
    if (op === 'thaw') { const cold = sims.find((s) => s.frozen); if (cold) { cold.frozen = false; cold.page.thaw(); } return; }
    if (op === 'clockBack') { w.clock -= 5000; return; }
    if (op === 'localFull') { w.localFull = !w.localFull; return; }
    if (!sim) return;
    const st = sim.tab.state();
    switch (op) {
      case 'edit': if (st.status !== 'paused' || rand() < 0.2) edit(w, sim); return;
      case 'save': {
        if (!sim.screen.dirty || sim.screen.tag === null) return;
        sim.screen.dirty = false;
        // Where the journal has no room the tab's save is made without the wait, straight to the store.
        const how = { immediate: false, worthy: true, ...(sim.tab.starved() ? { prompt: true } : {}) };
        return Promise.resolve(sim.tab.write(saveText(sim.screen.tag, sim.screen.title), factsOf(sim.screen.title), how));
      }
      case 'hide': return flush(sim);
      case 'open': { const all = ids(); if (all.length) return open(w, sim, pick(all)); return; }
      case 'takeOver': { const all = ids(); if (all.length) return takeOver(w, sim, st.status === 'paused' && st.id && rand() < 0.5 ? st.id : pick(all)); return; }
      case 'lateSave': case 'lateKeep': {
        // A save, or what is kept with the map, made of the map on screen and handed over only after
        // the tab has opened another map, as a refused save tried again lighter is: it goes to the
        // map it was made of or nowhere.
        const owed = owedLater(sim);
        const others = ids().filter((id) => id !== st.id);
        if (!owed || others.length === 0) return;
        return (async () => {
          if ((await open(w, sim, pick(others))) !== 'opened') return;
          if (op === 'lateSave') await sim.tab.write(owed.save, owed.facts, { immediate: false, worthy: true, made: owed.made });
          else await sim.tab.keep('assistant-log', owed.conversation, false, owed.made);
        })();
      }
      case 'cancelRepair': {
        // A stored map opened into the repair by hand and cancelled: the screen goes back to the
        // map that was open, and the tab to the map it had, or to none (`leave-map.ts:returnToLeftMap`).
        const back = { screen: sim.screen, id: st.status === 'own' ? st.id : null };
        const others = ids().filter((id) => id !== st.id);
        if (others.length === 0 || st.status === 'paused') return;
        return (async () => {
          if ((await open(w, sim, pick(others))) !== 'opened') return;
          sim.screen = back.screen;
          sim.tab.release();
          if (back.id !== null) await sim.tab.bind(back.id).then((how) => { if (how === 'held') sim.tab.release(); });
          // Where the tab could not have its map back, what is on screen is a map of its own from here on.
          if (sim.tab.state().status !== 'own' && sim.screen.tag !== null) {
            const mine = w.nextTag++;
            w.parent.set(mine, sim.screen.tag);
            w.tagHome.set(mine, { id: null });
            sim.screen = { ...sim.screen, tag: mine, home: w.tagHome.get(mine)!, dirty: true };
          }
        })();
      }
      case 'newMap': {
        void flush(sim);
        sim.tab.release();
        sim.screen = { tag: null, title: '', home: { id: null }, dirty: false };
        return;
      }
      case 'rename': {
        const all = ids();
        if (!all.length) return;
        const id = pick(all);
        const title = `r${w.step}`;
        return (async () => {
          await sim.maps.list();
          const held = await sim.tab.heldElsewhere();
          const now = sim.tab.state();
          if (held.has(id)) return;
          if (now.id === id && now.status !== 'none') {
            if (sim.screen.tag === null) return;
            sim.screen.title = title;
            edit(w, sim);
            await flush(sim);
            return;
          }
          // As `maps.rename` does: the map is held for this tab while it is read and written.
          if ((await sim.tab.reserve(id)) === 'held') return;
          try { await sim.maps.rename(id, title); } finally { sim.tab.unreserve(); }
        })();
      }
      case 'renameOwn': {
        if (st.status !== 'own' || sim.screen.tag === null) return;
        sim.screen.title = `o${w.step}`;
        edit(w, sim);
        return flush(sim);
      }
      case 'duplicate': {
        const all = ids();
        if (!all.length) return;
        const id = pick(all);
        return (async () => {
          // `listed` reads the maps afresh before every command of the window.
          await sim.maps.list();
          const now = sim.tab.state();
          if (now.id === id && now.status !== 'none') await flush(sim);
          await sim.maps.duplicate(id);
        })();
      }
      case 'remove': {
        const all = ids();
        if (!all.length) return;
        const id = pick(all);
        return (async () => {
          await sim.maps.list();
          const held = await sim.tab.heldElsewhere();
          const now = sim.tab.state();
          if ((now.id === id && now.status !== 'none') || held.has(id)) return;
          if ((await sim.tab.reserve(id)) === 'held') return;
          try { await sim.maps.remove(id); } finally { sim.tab.unreserve(); }
        })();
      }
      case 'thumb': {
        if (st.status !== 'own' || st.id === null || sim.screen.tag === null) return;
        const entry = sim.maps.entry(st.id);
        if (!entry || entry.unreadable) return;
        return sim.maps.setThumb(st.id, `data:image/jpeg;base64,${sim.screen.tag}`, entry.changedAt);
      }
      case 'keep': {
        if (sim.screen.tag === null) return;
        return Promise.resolve(sim.tab.keep('assistant-log', `conv:${sim.screen.tag}`, rand() < 0.3));
      }
      case 'reload': return (async () => {
        await settle(flush(sim));
        const session = sim.session();
        die(sim);
        sims = sims.filter((s) => s !== sim);
        await boot(session);
      })();
      case 'closeTab': {
        if (sims.length < 2) return;
        return (async () => {
          await settle(flush(sim));
          die(sim);
          sims = sims.filter((s) => s !== sim);
        })();
      }
      case 'dupTab': if (sims.length < TABS) return boot(sim.session()); return;
      case 'crash': {
        if (sims.length < 2) return;
        dead.push({ session: sim.session() });
        die(sim);
        sims = sims.filter((s) => s !== sim);
        return;
      }
      case 'hideDie': case 'hideDieAcked': {
        if (sims.length < 2) return;
        // The page is hidden: its journal entry is written on the thread; the database commit either
        // never happens, or happens with the page gone before it heard so.
        sim.gate.dying = op === 'hideDie' ? 'no-commit' : 'commit-no-ack';
        void flush(sim);
        return (async () => {
          await vi.advanceTimersByTimeAsync(0);
          dead.push({ session: sim.session() });
          die(sim);
          sims = sims.filter((s) => s !== sim);
        })();
      }
      case 'freeze': if (live().length > 1) { sim.frozen = true; sim.page.freeze(); } return;
      default: return;
    }
  };

  const check = async (): Promise<void> => {
    const owners = new Map<string, string[]>();
    for (const s of live()) {
      const st = s.tab.state();
      if (st.status === 'own' && st.id) owners.set(st.id, [...(owners.get(st.id) ?? []), s.name]);
    }
    for (const [id, who] of owners) if (who.length > 1) violate(w, 'two-writers', `${id}: ${who.join(' and ')} both stand as its tab`);
  };

  for (w.step = 1; w.step <= STEPS; w.step++) {
    w.clock += Math.floor(rand() * 4);
    let op = pick(SCENARIO_OPS[profile]);
    const sim = live().length ? pick(live()) : undefined;
    if (op === 'pair') {
      // Two tabs act in the same moment.
      const a = pick(['open', 'takeOver', 'hide', 'save', 'rename', 'remove', 'duplicate', 'newMap', 'thumb']);
      const b = pick(['open', 'takeOver', 'hide', 'save', 'rename', 'remove', 'duplicate', 'newMap', 'edit']);
      const other = live().length ? pick(live()) : undefined;
      w.log.push(`${w.step}: pair ${sim?.name}.${a} + ${other?.name}.${b}`);
      const pa = one(a, sim);
      const pb = sim !== other ? one(b, other) : undefined;
      await settle(Promise.all([pa ?? undefined, pb ?? undefined]));
    } else {
      w.log.push(`${w.step}: ${sim?.name}.${op} [${sims.map((s) => `${s.name}${s.frozen ? '*' : ''}:${s.tab.state().id ?? '-'}/${s.tab.state().status}/${s.screen.tag}${s.screen.dirty ? 'd' : ''}`).join(' ')}]`);
      op = op as typeof op;
      const p = one(op, sim);
      await settle(p instanceof Promise ? p : undefined);
    }
    await check();
  }

  // The end: every tab thaws, saves what it owes as it is hidden and closes; a new page then starts,
  // which takes the journal in, and reads every map.
  w.step = STEPS + 1;
  w.log.push('end: thaw, hide and close every tab');
  for (const s of sims) if (s.frozen) { s.frozen = false; s.page.thaw(); }
  await settle();
  for (const s of sims) { await settle(flush(s)); }
  for (const s of sims) die(s);
  w.log.push('end: a new page starts');
  const last = openSim(w);
  await settle(last.tab.start());
  const listed = await last.maps.list();
  for (const [id, held] of w.stored) {
    const entry = listed.find((e) => e.id === id);
    if (!entry) { violate(w, 'missing-at-end', `${id} is not listed`); continue; }
    if (entry.unreadable) { violate(w, 'unreadable-at-end', id); continue; }
    const read = await last.maps.read(id);
    if (typeof read === 'string') { violate(w, 'unread-at-end', `${id}: ${read}`); continue; }
    const { tag, title } = readTag(read.save);
    if (tag !== held.tag) violate(w, 'audit-drift', `${id}: tag ${tag} stored, audit saw ${held.tag}`);
    if (entry.title !== title) violate(w, 'title-mismatch-at-end', `${id}: entry ${JSON.stringify(entry.title)}, save ${JSON.stringify(title)}`);
  }
  for (const entry of listed) if (!w.stored.has(entry.id)) violate(w, 'unknown-at-end', `${entry.id} is listed and the audit never saw it stored`);
  const journal = w.tabs.journal();
  if (journal.length > 0) violate(w, 'journal-left', journal.map(([key]) => key).join(', '));
  if (w.deep.size > 0) violate(w, 'journal-copy-left', [...w.deep.keys()].join(', '));
  last.page.close();
  return w;
}

afterEach(() => vi.useRealTimers());

describe.each(PROFILES)('random sequences over several tabs (%s)', (PROFILE) => {
  it('leaves every saved map whole, its own and current', async () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seeds = ONLY !== null ? [ONLY] : Array.from({ length: SEEDS }, (_, i) => FIRST + i);
    const summary = new Map<string, number[]>();
    const firsts: string[] = [];
    for (const seed of seeds) {
      const w = await runSeed(seed, PROFILE);
      const kinds = new Set(w.violations.map((v) => v.kind));
      for (const kind of kinds) {
        if (!summary.has(kind)) {
          const first = w.violations.find((v) => v.kind === kind)!;
          firsts.push(`seed ${seed} step ${first.step} ${kind}: ${first.detail}`);
        }
        summary.set(kind, [...(summary.get(kind) ?? []), seed]);
      }
      if (TRACE) console.log(w.log.join('\n'));
    }
    errors.mockRestore();
    const report = [...summary].map(([kind, at]) => `${kind}: ${at.length} of ${seeds.length} seeds (first ${at.slice(0, 8).join(', ')})`);
    if (report.length > 0) console.log(`profile ${PROFILE}, seeds ${seeds[0]}..${seeds[seeds.length - 1]}, ${STEPS} steps each\n${report.join('\n')}\n${firsts.join('\n')}`);
    expect(report).toEqual([]);
  }, SEEDS > 100 ? SLOW_HANG_MS : HANG_MS);
});
