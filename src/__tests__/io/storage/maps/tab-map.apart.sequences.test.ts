/**
 * Random orders of what happens to one stored map while the browser refuses to store its newest
 * save, which a closed page left in the journal: a tab that asks for the map, from a start or by
 * taking it from the tab that has it (`takeToOpen`), opens a copy of that newest save as a map of
 * its own (`TabMap.apart`); three tabs may ask at once, a page may die at any step of the copy or
 * between a save's local and database journal writes, local storage fills and empties, the
 * journal's database copy answers a task later and refuses writes and deletions while the store
 * does, and the store takes writes again or not. While the store refuses, a tab that asks for the
 * map no tab holds gets its newest save on screen wherever a carrier of the journal takes the copy;
 * once it takes writes again and a tab starts, every edit any carrier kept is in a record, and the
 * journal holds nothing more. A save holds every edit made on the screen it was made from.
 */
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTabMap, TAKE_OVER_WAIT_MS, type TabMap, type TabPorts } from '../../../../io/storage/maps/tab-map';
import { createMapLibrary, type MapLibrary } from '../../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../../io/storage/maps/map-facts';
import { readStoredSave } from '../../../../io/storage/stored-save';
import { runs, steps } from '../../../_support/property';
import { storedSave, workingMap } from '../../../_support/stored-maps';
import { tabWorld, type TabWorld, type WorldTab } from '../../../_support/tab-world';

const STEPS = ['edit', 'hide-die-unstored', 'hide-die-between', 'die', 'start', 'take', 'start-three', 'start-three-clear', 'die-in-apart-1',
  'die-in-apart-2', 'die-in-apart-3', 'die-in-apart-4', 'refuse', 'refuse-full', 'unreach', 'accept', 'fill', 'empty', 'slow', 'quick',
  'freeze-take', 'thaw', 'claims-refused', 'claims-unreached', 'claims-taken', 'talk', 'hide-talk-die'] as const;
type Step = typeof STEPS[number];

/** A tab's page: `dieIn`, the step of the journal's database inside `apart` it dies at; `dieAt`,
 *  set as `apart` begins; `screen`, the edits its map on screen holds. */
interface Sim {
  tab: TabMap; maps: MapLibrary; page: WorldTab; never: boolean; dead: boolean; ops: number; dieIn: number | null; dieAt: number | null; screen: number[];
  /** What the assistant's session of its map holds: the turns said in it, each a number. */
  talk: number[];
}
/** The name the assistant's session is kept with a map under. */
const SESSION = 'assistant-log';
const turnsOf = (text: string | null | undefined): number[] => (text ? text.split(' ').map(Number) : []);

const edited = (edits: readonly number[]): [string, ReturnType<typeof mapFacts>] => {
  const state = workingMap('Harbour');
  state.notes = { title: 'Harbour', description: edits.join(' ') };
  return [storedSave(state), mapFacts(state)];
};
const editsOf = (save: string | null | undefined): number[] => {
  const told = save ? readStoredSave(save)?.state.notes?.description : undefined;
  return told ? told.split(' ').map(Number) : [];
};
const never = <T,>(): Promise<T> => new Promise<T>(() => {});
/** What the journal's database copy takes to answer while it is slow, in ms, in turn. */
const LATE = [TAKE_OVER_WAIT_MS + 100, 0, 3, TAKE_OVER_WAIT_MS / 2, 0, TAKE_OVER_WAIT_MS * 2];

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); });
afterEach(() => vi.useRealTimers());

async function run(list: readonly Step[]): Promise<void> {
  let refusing: 'refused' | 'full' | 'unavailable' | null = null;
  /** How the store answers a claim of a record: taking it, refusing it for want of room, or not reached. */
  let claiming: 'taken' | 'refused' | 'unreached' = 'taken';
  /** Tabs the browser froze, the oldest first, each of which another tab may have taken its map from. */
  const frozen: Sim[] = [];
  /** Whether the journal's database copy answers slowly: each answer then takes the next of
   *  `LATE` in turn, some longer than a tab asked to let a map go is given to answer. */
  let slow = false;
  let answers = 0;
  const deepTakes = (): number => (slow ? LATE[answers++ % LATE.length]! : 0);
  const backend = memoryMapBackend(() => refusing);
  const world: TabWorld = tabWorld({ tasks: true });
  let filled = false;
  const deep = new Map<string, string>();
  const sims: Sim[] = [];
  /** One step of the database's copy, a task later: refused while the store refuses, and never
   *  answered once the page is dead, which a page that dies on its `dieAt`-th step is from there. */
  const deepStep = <T,>(sim: Sim, work: () => T): Promise<T> => {
    if (sim.dead) return never();
    if (sim.dieAt !== null && ++sim.ops >= sim.dieAt) {
      sim.dead = true;
      sim.page.close();
      return never();
    }
    return new Promise<T>((resolve) => { setTimeout(() => resolve(work()), deepTakes()); });
  };
  const open = (): Sim => {
    const sim = { never: false, dead: false, ops: 0, dieIn: null, dieAt: null, screen: [], talk: [] } as unknown as Sim;
    sim.page = world.open();
    const ports: TabPorts = {
      ...sim.page.ports,
      journal: {
        ...sim.page.ports.journal,
        set: (key, text) => !sim.dead && sim.page.ports.journal.set(key, text),
        remove: (key) => { if (!sim.dead) sim.page.ports.journal.remove(key); },
      },
      deepJournal: {
        set: (key, text) => deepStep(sim, () => {
          if (refusing) return false;
          deep.set(key, text);
          return true;
        }),
        remove: (key) => deepStep(sim, () => {
          if (refusing) return false;
          deep.delete(key);
          return true;
        }),
        all: () => deepStep(sim, () => [...deep].map(([key, text]) => ({ key, text }))),
      },
    };
    sim.maps = createMapLibrary({
      ...backend,
      put: (...args) => (sim.never ? never() : backend.put(...args)),
      claim: (id) => (claiming === 'taken' ? backend.claim(id) : Promise.resolve(claiming === 'refused' ? 'full' as const : 'unavailable' as const)),
    });
    sim.tab = createTabMap(sim.maps, ports);
    // As the editor does: a tab asked to let its map go, whose asker did not take it, has it back.
    sim.tab.onReturned(() => { const { id: own } = sim.tab.state(); if (own) void sim.tab.takeBack(own); });
    sims.push(sim);
    return sim;
  };
  /** Runs `work` while the page's timers move on, as its tasks need; a dead page's never ends, and
   *  is left once `sim` died. */
  const drive = async <T,>(work: Promise<T>, sim?: Sim): Promise<T | undefined> => {
    let done = false;
    let value: T | undefined;
    void work.then((got) => { done = true; value = got; }, () => { done = true; });
    for (let i = 0; i < 2000 && !done && !sim?.dead; i++) await vi.advanceTimersByTimeAsync(5);
    return value;
  };
  const rest = async (): Promise<void> => { for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(0); };
  const close = (sim: Sim): void => { if (!sim.dead) sim.page.close(); sim.dead = true; sims.splice(sims.indexOf(sim), 1); };

  const first = open();
  const { id } = (await drive(first.maps.create(...edited([0]))))!;
  close(first);
  const newestOf = (edits: readonly number[]): number => Math.max(-1, ...edits);
  /** The newest edit the journal holds of the original map, under any binding's key. */
  const pendingOfOriginal = (): number => newestOf([...world.journal(), ...deep]
    .filter(([key]) => key.split(/[@/]/)[0] === id && !key.includes('/'))
    .flatMap(([, text]) => { try { return editsOf((JSON.parse(text) as { save?: string }).save); } catch { return []; } }));
  // Set inside `ask` as well, which the loop's narrowing does not see.
  let holder = null as Sim | null;
  let made = 0;
  /** The edits a record or a carrier of the journal took. */
  const reached = new Set<number>([0]);
  /** The turns of the session a store or a carrier of the journal took. */
  const said = new Set<number>();
  /** The session of `sim`'s map as it opens it, as the assistant reads it. */
  const listen = async (sim: Sim): Promise<void> => { sim.talk = turnsOf(await drive(Promise.resolve(sim.tab.kept(SESSION)), sim)); };
  /** Says turn `made` in `sim`'s session and keeps it: what that answered. */
  const talk = (sim: Sim, immediate = false): ReturnType<TabMap['keep']> => {
    sim.talk = [...sim.talk, ++made];
    return sim.tab.keep(SESSION, sim.talk.join(' '), immediate);
  };
  /** Makes edit `made` on `sim`'s screen and saves it: what that save answered. */
  const edit = (sim: Sim, how?: { immediate: true; worthy: true }): ReturnType<TabMap['write']> => {
    sim.screen = [...sim.screen, ++made];
    return sim.tab.write(...edited(sim.screen), how);
  };
  /** A tab that starts and asks for the map, from the library (`reserve`) or taking it from the tab
   *  that has it (`takeToOpen`), and opens its newest save apart where the store refuses to take it
   *  in; dying at its `dieAt`-th step of the journal's database inside `apart`. */
  const ask = async (sim: Sim, alone = true, taking = false): Promise<void> => {
    await drive(sim.tab.start(null, true), sim);
    if (sim.dead) return;
    const pending = pendingOfOriginal();
    const how = taking ? await drive(sim.tab.takeToOpen(id), sim) : await drive(sim.tab.reserve(id), sim);
    if (sim.dead) return;
    if (how === 'reserved' || how === 'taken') {
      const read = await drive(sim.maps.read(id), sim);
      if (read && typeof read !== 'string' && (await drive(sim.tab.bind(id), sim)) === 'bound') {
        sim.screen = editsOf(read.save);
        await listen(sim);
        holder = sim;
      } else sim.tab.unreserve();
      return;
    }
    if (how !== 'unready') return;
    const fits = !filled;
    // A page that dies inside the move counts the database's steps from here.
    sim.ops = 0;
    sim.dieAt = sim.dieIn;
    const apart = await drive(sim.tab.apart(id), sim);
    if (sim.dead) return;
    // It dies inside the copy or not at all.
    sim.dieAt = null;
    if (!apart) {
      // Neither carrier took the copy, the database refusing as the store does, or another tab
      // asking at once held the map: nothing was made.
      if (alone) expect(fits, `${list.join(', ')}: the newest content opens apart where local storage has room`).toBe(false);
      return;
    }
    if (alone) expect(newestOf(editsOf(apart.save)), `${list.join(', ')}: the newest content`).toBe(pending);
    expect(await drive(sim.tab.bind(apart.id), sim)).toBe('bound');
    sim.screen = editsOf(apart.save);
    await listen(sim);
    holder = sim;
    await drive(Promise.resolve(sim.tab.write(...edited(sim.screen))), sim);
  };
  /** A page that has the map journals edit `made` as it is hidden and dies: after the database's
   *  copy took it, or (`between`) after local storage did and before the database's copy. */
  const hideAndDie = async (sim: Sim, between: boolean): Promise<void> => {
    sim.never = true;
    if (between) {
      sim.ops = 0;
      sim.dieAt = 1;
    }
    void edit(sim, { immediate: true, worthy: true });
    if (!filled || (!refusing && !between)) reached.add(made);
    // Once the database's copy answered, however slowly.
    if (!between) await vi.advanceTimersByTimeAsync(slow ? Math.max(...LATE) + 10 : 0);
    await rest();
    close(sim);
  };
  for (const step of list) {
    if (holder && (!sims.includes(holder) || holder.dead || frozen.includes(holder) || holder.tab.state().status !== 'own')) holder = null;
    if (step === 'edit' && holder) {
      // A save answered `paused` by the tab that holds the map is one the store shut out unasked.
      const how = await drive(Promise.resolve(edit(holder)));
      if (how === 'stored' || how === 'paused') reached.add(made);
    } else if ((step === 'hide-die-unstored' || step === 'hide-die-between') && holder) {
      await hideAndDie(holder, step === 'hide-die-between');
      holder = null;
    } else if (step === 'talk' && holder) {
      if ((await drive(Promise.resolve(talk(holder)))) === 'stored') said.add(made);
    } else if (step === 'hide-talk-die' && holder) {
      // The session is kept as the page hides, before the map's save, as the editor does.
      holder.never = true;
      void talk(holder, true);
      if (!filled) said.add(made);
      await hideAndDie(holder, false);
      holder = null;
    } else if (step === 'die' && holder) {
      close(holder);
      holder = null;
    } else if (step === 'start' && !holder) {
      const next = open();
      await ask(next);
      if (holder !== next) close(next);
      await rest();
    } else if (step === 'take') {
      // Taken from the tab that has it, as a card of the map open in another tab does.
      const had = holder;
      const next = open();
      await ask(next, !had, true);
      if (holder !== next) close(next);
      await rest();
    } else if ((step === 'start-three' || step === 'start-three-clear') && !holder) {
      // The store takes writes again while the three ask, after the database's first answer.
      if (step === 'start-three-clear') setTimeout(() => { refusing = null; }, slow ? TAKE_OVER_WAIT_MS : 2);
      const three = [open(), open(), open()];
      await Promise.all(three.map((sim, i) => ask(sim, false, i === 1)));
      for (const sim of three) if (holder !== sim) close(sim);
      await rest();
    } else if (step.startsWith('die-in-apart-') && !holder) {
      const next = open();
      next.dieIn = Number(step.slice('die-in-apart-'.length));
      await ask(next);
      if (holder !== next) close(next);
      await rest();
    } else if (step === 'refuse' || step === 'refuse-full' || step === 'unreach') {
      refusing = step === 'refuse' ? 'refused' : step === 'refuse-full' ? 'full' : 'unavailable';
    } else if (step === 'slow' || step === 'quick') {
      slow = step === 'slow';
    } else if (step === 'accept') {
      refusing = null;
    } else if (step === 'freeze-take' && holder) {
      // The browser freezes the tab that has the map, and another tab takes it from that tab.
      const was = holder;
      const map = was.tab.state().id!;
      was.page.freeze();
      frozen.push(was);
      holder = null;
      const next = open();
      await drive(next.tab.start(null, true), next);
      const how = await drive(next.tab.takeToOpen(map), next);
      const read = how === 'taken' ? await drive(next.maps.read(map), next) : undefined;
      if (read && typeof read !== 'string' && (await drive(next.tab.bind(map), next)) === 'bound') {
        next.screen = editsOf(read.save);
        await listen(next);
        holder = next;
      } else {
        next.tab.unreserve();
        close(next);
      }
      await rest();
    } else if (step === 'thaw' && frozen.length > 0) {
      // Its page hides as it thaws, with an edit made before it learns whether its map was taken:
      // where it was, the map takes that edit only where the tab that took it has not saved it since.
      const sim = frozen.shift()!;
      sim.screen = [...sim.screen, ++made];
      const wrote = Promise.resolve(sim.tab.write(...edited(sim.screen), { immediate: true, worthy: true }));
      sim.page.thaw();
      const how = await drive(wrote, sim);
      await rest();
      if (how === 'stored' || (sim.tab.state().status === 'own' && (!filled || !refusing))) reached.add(made);
      close(sim);
    } else if (step === 'claims-refused' || step === 'claims-unreached' || step === 'claims-taken') {
      claiming = step === 'claims-refused' ? 'refused' : step === 'claims-unreached' ? 'unreached' : 'taken';
    } else if (step === 'fill' || step === 'empty') {
      filled = step === 'fill';
      world.fill(filled);
    }
  }

  refusing = null;
  claiming = 'taken';
  for (const sim of frozen.splice(0)) sim.page.thaw();
  slow = false;
  filled = false;
  world.fill(false);
  for (const sim of [...sims]) close(sim);
  await rest();
  await drive(open().tab.start());
  await rest();
  const records = await Promise.all((await backend.entries()).map(async ([each]) => editsOf(await backend.save(each))));
  const kept = new Set(records.flat());
  const sessions = await Promise.all((await backend.entries()).map(async ([each]) => turnsOf(await backend.attachment(each, SESSION))));
  const heard = new Set(sessions.flat());
  expect({
    lost: [...reached].filter((each) => !kept.has(each)),
    unheard: [...said].filter((each) => !heard.has(each)),
    journal: world.journal().map(([key]) => key),
    deep: [...deep.keys()],
  }, list.join(', ')).toEqual({ lost: [], unheard: [], journal: [], deep: [] });
}

describe('a map whose newest save the browser refuses to store', () => {
  it('[FILE-51] opens a copy of that save apart while the refusal lasts, and ends with every edit kept in a record', async () => {
    await fc.assert(fc.asyncProperty(steps(fc.constantFrom<Step>(...STEPS), 10), run), runs(150));
  });

  it('[FILE-51] ends so on orders where the refusal clears, a page dies inside the copy or between its journal writes, three tabs ask at once or local storage is full', async () => {
    await run(['start', 'hide-die-unstored', 'refuse', 'start', 'accept', 'edit', 'die', 'start']);
    await run(['start', 'hide-die-unstored', 'refuse-full', 'start', 'hide-die-unstored', 'accept', 'start']);
    await run(['start', 'edit', 'hide-die-unstored', 'refuse', 'start', 'die', 'accept', 'start', 'edit']);
    for (const dying of ['die-in-apart-1', 'die-in-apart-2', 'die-in-apart-3', 'die-in-apart-4'] as const) {
      await run(['start', 'hide-die-unstored', 'refuse', dying, 'start', 'accept', 'start']);
    }
    await run(['start', 'hide-die-between', 'refuse', 'take', 'hide-die-between', 'take', 'accept', 'start']);
    await run(['start', 'hide-die-unstored', 'refuse', 'start-three', 'die', 'start-three', 'accept', 'start']);
    await run(['start', 'edit', 'refuse', 'take', 'edit', 'hide-die-unstored', 'start-three', 'accept', 'take']);
    await run(['start', 'hide-die-unstored', 'fill', 'refuse-full', 'start', 'empty', 'start', 'accept', 'start']);
    await run(['start', 'hide-die-unstored', 'refuse', 'slow', 'start-three', 'quick', 'accept', 'start']);
    await run(['start', 'hide-die-unstored', 'refuse', 'slow', 'start-three-clear', 'edit', 'start']);
    await run(['start', 'refuse', 'hide-die-unstored', 'start-three', 'hide-die-unstored']);
    await run(['start', 'hide-die-unstored', 'unreach', 'start', 'accept', 'edit', 'start']);
    await run(['start', 'edit', 'refuse-full', 'claims-refused', 'freeze-take', 'edit', 'accept', 'thaw', 'claims-taken', 'edit']);
    await run(['start', 'edit', 'refuse-full', 'claims-refused', 'freeze-take', 'hide-die-unstored', 'thaw', 'accept', 'claims-taken', 'start']);
    await run(['start', 'edit', 'claims-unreached', 'freeze-take', 'thaw', 'edit', 'claims-taken', 'hide-die-between', 'start']);
    await run(['start', 'edit', 'refuse-full', 'claims-refused', 'freeze-take', 'edit', 'accept', 'claims-taken', 'thaw', 'edit']);
    await run(['claims-refused', 'die-in-apart-3', 'freeze-take', 'hide-die-between', 'thaw']);
    await run(['refuse', 'die-in-apart-3', 'hide-die-unstored', 'die-in-apart-4', 'hide-talk-die']);
    await run(['unreach', 'die-in-apart-2', 'hide-talk-die', 'start-three', 'hide-talk-die']);
  });
});
