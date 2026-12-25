/**
 * Random orders of what happens to one stored map between the tabs of a browser: edits, a page that
 * hides and dies or is frozen with its save in the journal alone, a page the browser is closing
 * that journals its last save after another tab took the map, a save of a later build that an
 * earlier build's tab cannot read, a take-over, a start, a rename from another tab, a store that
 * refuses a write or two, local storage with no room, a frozen tab's late answer. After every
 * sequence, once the store has room and a tab that reads everything starts, the record holds the
 * newest edit that reached the record or the journal, and the journal holds nothing more.
 */
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTabMap, TAKE_OVER_WAIT_MS, type TabMap, type TabPorts } from '../../../../io/storage/maps/tab-map';
import { createMapLibrary, type MapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../io/storage/stored-save';
import { runs, steps } from '../../../_support/property';
import { storedSave, workingMap } from '../../../_support/stored-maps';
import { tabWorld, type TabWorld, type WorldTab } from '../../../_support/tab-world';

const STEPS = [
  'edit', 'hide-die', 'hide-die-unstored', 'hide-die-later-build', 'hide-freeze', 'die', 'leave', 'leaver-hide',
  'take', 'start', 'take-earlier-build', 'start-earlier-build', 'rename', 'refuse', 'crowd', 'thaw',
] as const;
type Step = typeof STEPS[number];

/** A tab of the app over the browser's one store. */
interface Sim {
  tab: TabMap;
  maps: MapLibrary;
  page: WorldTab;
  /** Its place among the tabs opened: a tab that takes the map after another has the higher one. */
  rank: number;
  frozen: boolean;
  /** Its database commits nothing more, as a page being closed. */
  never: boolean;
  /** Its database answers a save only once `answer` is called, as a frozen page hears it late. */
  late: boolean;
  answer: () => void;
}

/** The map as its `n`th edit left it; the edit's number travels in the description, which a rename keeps. */
const edited = (n: number): [string, ReturnType<typeof mapFacts>] => {
  const state = workingMap('Harbour');
  state.notes = { title: 'Harbour', description: `edit ${n}` };
  return [storedSave(state), mapFacts(state)];
};
const editOf = (save: string | null | undefined): number | undefined => {
  const told = save ? readStoredSave(save)?.state.notes?.description : undefined;
  return told === undefined ? undefined : Number(told.slice('edit '.length));
};
const leaving = { immediate: true, worthy: true };

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => vi.useRealTimers());

async function run(list: readonly Step[]): Promise<void> {
  const backend = memoryMapBackend();
  const world: TabWorld = tabWorld();
  /** The journal's copy in the database, which takes an entry where local storage has no room. */
  const deep = new Map<string, string>();
  /** The saves a later build wrote, which a tab of an earlier build cannot read. */
  const later = new Set<string>();
  /** The tab that made each edit. */
  const makers = new Map<number, Sim>();
  /** How many of the store's next saves find no room. */
  let refusals = 0;
  const room: MapBackend = { ...backend, put: (...args) => (refusals > 0 ? (refusals--, 'full') : backend.put(...args)) };
  const sims: Sim[] = [];
  let opened = 0;
  const open = (earlierBuild = false): Sim => {
    let answer = (): void => {};
    const gate = new Promise<void>((through) => { answer = through; });
    const sim: Sim = { rank: ++opened, frozen: false, never: false, late: false, answer } as Sim;
    const over: MapBackend = {
      ...room,
      put: (...args) => (sim.never ? new Promise<never>(() => {}) : sim.late ? gate.then(() => room.put(...args)) : room.put(...args)),
    };
    sim.page = world.open();
    const ports: TabPorts = {
      ...sim.page.ports,
      deepJournal: {
        set: async (key, text) => { deep.set(key, text); return true; },
        remove: async (key) => { deep.delete(key); return true; },
        all: async () => [...deep].map(([key, text]) => ({ key, text })),
      },
    };
    sim.maps = createMapLibrary(over, earlierBuild ? { reader: (save) => (later.has(save) ? null : readStoredSave(save)) } : {});
    sim.tab = createTabMap(sim.maps, ports);
    // As the editor does: a tab whose map came back to it goes on with it.
    sim.tab.onReturned(() => { void sim.tab.takeBack(sim.tab.state().id!); });
    sims.push(sim);
    return sim;
  };
  const rest = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0); await vi.advanceTimersByTimeAsync(0); };
  const close = (sim: Sim): void => { sim.page.close(); sims.splice(sims.indexOf(sim), 1); };

  const first = open();
  const { id } = await first.maps.create(...edited(0));
  makers.set(0, first);
  close(first);
  /** The tab that has the map, the tab the browser is closing, and the newest edit that reached the record or the journal. */
  let holder: Sim | null = null;
  let leaver: Sim | null = null;
  let made = 0;
  let reached = 0;
  /** The place of the tab that last gave the map another title, which is a save of the map by that tab. */
  let retitledBy = 0;
  const own = (sim: Sim | null | undefined): sim is Sim => !!sim && sims.includes(sim) && sim.tab.state().id === id && sim.tab.state().status === 'own';
  /** The edit a journal entry holds. */
  const journaledEdit = (text: string): number | undefined => {
    try { return editOf((JSON.parse(text) as { save?: string }).save); } catch { return undefined; }
  };
  /** The edits the journal's carriers hold, each binding's under its own key. */
  const carried = (): (number | undefined)[] => [...world.journal(), ...deep].filter(([key]) => key.split('@')[0] === id).map(([, text]) => journaledEdit(text));
  /** Whether the record or a carrier of the journal holds a save of a tab that took the map after `sim`. */
  const overtaken = async (sim: Sim): Promise<boolean> => {
    const held = [editOf(await backend.save(id)), ...carried()];
    return retitledBy > sim.rank || held.some((n) => n !== undefined && (makers.get(n)?.rank ?? 0) > sim.rank);
  };
  const edit = (by: Sim, laterBuild = false): [string, ReturnType<typeof mapFacts>] => {
    const save = edited(++made);
    makers.set(made, by);
    if (laterBuild) later.add(save[0]);
    return save;
  };
  /** `sim` takes the map as an opening does: held for it, read, bound. */
  const taken = async (sim: Sim, held: Promise<unknown>): Promise<boolean> => {
    await vi.advanceTimersByTimeAsync(TAKE_OVER_WAIT_MS);
    await held;
    if (sim.tab.opening() !== id) return false;
    const read = await sim.maps.read(id);
    return typeof read !== 'string' && (await sim.tab.bind(id)) === 'bound';
  };

  for (const step of list) {
    if (!own(holder)) holder = null;
    const live = holder !== null && !holder.frozen ? holder : null;
    if (step === 'edit' && live) {
      if ((await live.tab.write(...edit(live))) === 'stored') reached = made;
    } else if ((step === 'hide-die' || step === 'hide-die-unstored' || step === 'hide-die-later-build' || step === 'hide-freeze') && live) {
      live.never = step === 'hide-die-unstored' || step === 'hide-die-later-build';
      live.late = step === 'hide-freeze';
      void live.tab.write(...edit(live, step === 'hide-die-later-build'), leaving);
      reached = made;
      if (step === 'hide-freeze') {
        live.page.freeze();
        live.frozen = true;
      } else {
        await rest();
        close(live);
        holder = null;
      }
    } else if (step === 'die' && holder) {
      close(holder);
      holder = null;
    } else if (step === 'leave' && live && !leaver) {
      // The browser begins to close the tab: its locks go before the page hears that it leaves.
      live.page.leave();
      await rest();
      leaver = live;
      holder = null;
    } else if (step === 'leaver-hide' && leaver) {
      leaver.never = true;
      void leaver.tab.write(...edit(leaver), leaving);
      // A page that let its map go to a tab that asked for it stands paused and journals nothing; and a tab
      // that took the map since and saved it, or left its own save in the journal, has the map's newest edit.
      if (carried().includes(made) && !(await overtaken(leaver))) reached = made;
      close(leaver);
      leaver = null;
    } else if (step === 'take' || step === 'start' || step === 'take-earlier-build' || step === 'start-earlier-build') {
      if (step.startsWith('start') && holder) continue;
      const next = open(step.endsWith('earlier-build'));
      const before = sims.find((sim) => sim === holder);
      const has = await taken(next, holder ? next.tab.takeToOpen(id) : next.tab.start(null, true).then(() => next.tab.reserve(id)));
      await rest();
      if (has) holder = next;
      else {
        close(next);
        // A frozen tab the map was not taken from has it still, and one that let it go has it back.
        holder = before && (before.frozen || own(before)) ? before : null;
      }
    } else if (step === 'rename') {
      const other = open();
      if ((await other.tab.holding(id, () => other.maps.rename(id, `Harbour ${made}`))) === true) retitledBy = other.rank;
      close(other);
    } else if (step === 'refuse') {
      refusals += 1;
    } else if (step === 'crowd') {
      world.fill(true);
    } else if (step === 'thaw') {
      for (const sim of sims.filter((each) => each.frozen)) {
        sim.frozen = false;
        sim.answer();
        sim.page.thaw();
      }
      await rest();
    }
  }

  // The store and local storage have room again, every frozen tab hears its answers, the pages close, and a tab starts.
  refusals = 0;
  world.fill(false);
  for (const sim of [...sims]) {
    sim.answer();
    if (sim.frozen) sim.page.thaw();
  }
  await rest();
  for (const sim of [...sims]) close(sim);
  await open().tab.start();
  await rest();
  expect({ record: editOf(await backend.save(id)), journal: world.journal().map(([key]) => key), deep: [...deep.keys()] }, list.join(', ')).toEqual({ record: reached, journal: [], deep: [] });
}

describe('one map between tabs, in any order of events', () => {
  it('[FILE-51] ends with the newest edit that reached the record or the journal in the record', async () => {
    await fc.assert(fc.asyncProperty(steps(fc.constantFrom<Step>(...STEPS), 12), run), runs(150));
  });

  it('[FILE-51] ends so on the orders that once lost an edit', async () => {
    await run(['start', 'hide-die-unstored', 'refuse', 'refuse', 'start', 'start', 'edit', 'die']);
    await run(['start', 'hide-die-unstored', 'refuse', 'rename', 'start']);
    await run(['start', 'hide-freeze', 'take', 'hide-die-unstored', 'thaw']);
    await run(['start', 'hide-die-later-build', 'start-earlier-build', 'die']);
    await run(['start', 'leave', 'start', 'leaver-hide', 'die']);
    await run(['start', 'refuse', 'hide-die', 'crowd', 'start', 'hide-die-unstored', 'start']);
    await run(['start-earlier-build', 'leave', 'rename', 'start', 'hide-die-unstored', 'leaver-hide']);
    await run(['refuse', 'take', 'hide-die-later-build', 'crowd', 'take-earlier-build', 'hide-die-later-build', 'rename']);
    await run(['take-earlier-build', 'hide-die-later-build', 'take-earlier-build', 'leave', 'start', 'leaver-hide']);
  });
});
