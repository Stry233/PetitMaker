// @vitest-environment jsdom
/**
 * FILE-52 over randomized sequences: the editor's tab and one or two other tabs take maps from one
 * another while the editor's tab enters and leaves the planet editor and a repair by hand, edits,
 * and opens other maps. After every sequence no tab is stuck (each edits, or stands frozen and takes
 * its map back), nothing a frozen tab was asked changed what it shows, no two tabs hold one map, and
 * each stored map holds what the tab that last held it stored.
 * FREEZE_SEEDS and FREEZE_STEPS widen a run; FREEZE_SEED=<n> FREEZE_TRACE=1 fails with one seed's steps.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeMap, tabWorld, type TabWorld } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { HANG_MS } from '../../_support/limits';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, acceptRestoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { __resetMapsShown } from '../../../editor/opening/map-library';
import { cancelRepair } from '../../../editor/opening/landmark-repair';
import { stopPlanetEditing } from '../../../editor/planet/planet-editing';
import { host } from '../../../editor/host/host';
import { autosave } from '../../../editor/live/autosave';
import { runCommand } from '../../../editor/commands/run';
import { mapRevisionOf } from '../../../core/model/grid-model';
import { makeRng } from '../../../core/base/rng';
import { CommandType, TerrainType, type MacroCoord } from '../../../core/model/types';
import { CellZone } from '../../../core/game/zones';
import { readStoredSave } from '../../../io/storage/stored-save';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { createMapLibrary, type MapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { createTabMap, type TabMap } from '../../../io/storage/maps/tab-map';
import { PREFS } from '../../../platform/storage/prefs';
import { houseInGems } from './_files';

vi.mock('../../../pipelines/moderation/text/run/reviewer', async (original) => ({
  ...(await original<typeof import('../../../pipelines/moderation/text/run/reviewer')>()),
  reviewText: vi.fn(async () => ({ allowed: true })),
}));

const SEEDS = Number(process.env.FREEZE_SEEDS ?? 10);
const STEPS = Number(process.env.FREEZE_STEPS ?? 40);
const ONLY = process.env.FREEZE_SEED ? Number(process.env.FREEZE_SEED) : null;
const TRACE = process.env.FREEZE_TRACE === '1';

const store = () => useEditorStore.getState();
const mine = () => liveTabMap().state();
const island: MacroCoord[] = [];
for (let y = 100; y < 120; y++) for (let x = 100; x < 130; x++) island.push({ x, y });

/** Another tab's page: its own reading of the stored maps and its binding. */
interface Other { maps: MapLibrary; tab: TabMap }

let backend: MapBackend;
let world: TabWorld;
let stop = (): void => {};
let restore = (): void => {};

/** Lets every wait of a take-over and every owed save come due and end. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(Math.max(AUTOSAVE_DEBOUNCE_MS, 2000));
  await autosave.settled();
  await vi.advanceTimersByTimeAsync(0);
}

/** What the editor's tab shows, as far as a frozen tab must keep it. */
const shown = () => {
  const s = store();
  const behind = s.planetSession?.parked.gridState ?? null;
  const steps = s.commandExecutor?.historyDepth();
  return [s.gridState, mapRevisionOf(s.gridState), steps, behind, s.repairSession?.phase ?? null, s.gridState?.notes?.title] as const;
};

async function run(seed: number, others: number): Promise<string[]> {
  const rand = makeRng(seed).float;
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
  const trace: string[] = [];
  const faults: string[] = [];
  const fault = (what: string): void => { faults.push(`seed ${seed}, step ${trace.length}: ${what}\n  ${trace.slice(-8).join('\n  ')}`); };

  backend = memoryMapBackend();
  world = tabWorld();
  const seedLibrary = createMapLibrary(backend);
  const keep = async (title: string, state = workingMap(title)): Promise<string> => {
    state.notes = { title };
    return (await seedLibrary.create(storedSave(state), mapFacts(state))).id;
  };
  /** What each stored map should hold: the title its last holder stored. */
  const expected = new Map<string, string>();
  const plain = [await keep('A0'), await keep('B0')];
  expected.set(plain[0]!, 'A0');
  expected.set(plain[1]!, 'B0');
  const gems = [await keep('G0', houseInGems().w.state), await keep('H0', houseInGems().w.state)];
  expected.set(gems[0]!, 'G0');
  expected.set(gems[1]!, 'H0');
  const ids = [...plain, ...gems];

  __setLiveMaps(createMapLibrary(backend), world.open().ports);
  __resetMapsShown();
  newMap(editorPort, 'hexia');
  stop = installEditorSession({ frameFlashMs: 0 });
  store().finishTour();
  // The page stands the newest saved map on offer, and the visitor resumes it.
  await openTabMap();
  await acceptRestoreOffer();
  await settle();
  cancelRepair();

  const tabs: Other[] = Array.from({ length: others }, () => {
    const maps = createMapLibrary(backend);
    return { maps, tab: createTabMap(maps, world.open().ports) };
  });
  let tag = 0;

  /** The editor's tab stored what it shows, where it shows a map of its own outside a session. */
  const noteEditorStored = (): void => {
    const { id, status } = mine();
    const s = store();
    if (status === 'own' && id !== null && !s.planetSession && !s.repairSession && s.gridState?.notes?.title) expected.set(id, s.gridState.notes.title);
  };

  const editorSteps = {
    edit: async () => {
      const title = `E${++tag}`;
      return (await runCommand('map.notes', { title })).ok;
    },
    planetEnter: async () => {
      if (!(await runCommand('planet.edit')).ok) return false;
      const ground = { type: CommandType.PaintTerrain, cells: island, terrainType: TerrainType.Mountain, elevation: 0, ground: CellZone.Grass } as const;
      store().commandExecutor!.execute(ground);
      return true;
    },
    planetLeave: async () => (await runCommand('planet.leave', { discard: true })).ok,
    planetFinish: async () => (await runCommand('planet.finish', { name: `Planet ${++tag}` })).ok,
    repairOpen: async () => {
      const opened = await runCommand('maps.open', { map: pick(gems) });
      if (store().repairSession?.phase !== 'choose') return opened.ok;
      return (await runCommand('repair.apply', { how: rand() < 0.75 ? 'by_hand' : 'automatic' })).ok;
    },
    repairCancel: async () => (await runCommand('repair.cancel')).ok,
    repairFinish: async () => (await runCommand('repair.rest')).ok && (await runCommand('repair.finish')).ok,
    resume: async () => (await runCommand('maps.resume')).ok,
    open: async () => (await runCommand('maps.open', { map: pick(plain) })).ok,
    takeOver: async () => (await runCommand('maps.take_over', { map: pick(ids) })).ok,
  } as const;
  /** The editor's steps as often as each is drawn: the sessions' starts and Edit here most. */
  const EDITOR_STEPS = (Object.keys(editorSteps) as (keyof typeof editorSteps)[]).flatMap((name) => (
    name === 'planetEnter' || name === 'repairOpen' || name === 'resume' ? [name, name, name] : name === 'edit' ? [name, name] : [name]));
  /** The steps a frozen tab must refuse, changing nothing it shows. */
  const refusedFrozen = new Set<keyof typeof editorSteps>(['edit', 'planetEnter', 'planetLeave', 'planetFinish', 'repairFinish']);

  const otherSteps = {
    take: async (other: Other) => {
      // Most often the map the editor's tab has, whatever that tab is in the middle of.
      const held = mine().id;
      const id = held !== null && rand() < 0.7 ? held : pick(ids);
      const how = await takeMap(other.tab, id);
      if (how === 'bound') await other.maps.read(id);
      return how === 'bound';
    },
    save: async (other: Other) => {
      const { id, status } = other.tab.state();
      if (status !== 'own' || id === null) return false;
      const title = `O${++tag}`;
      const state = workingMap(title);
      const how = await other.tab.write(storedSave(state), mapFacts(state));
      if (how === 'stored') expected.set(id, title);
      return how === 'stored';
    },
    release: async (other: Other) => { other.tab.release(); return true; },
  } as const;

  const holders = (): void => {
    for (const id of ids) {
      const own = [mine(), ...tabs.map((other) => other.tab.state())].filter((state) => state.status === 'own' && state.id === id).length;
      if (own > 1) fault(`${own} tabs hold map ${id}`);
    }
  };

  for (let step = 0; step < STEPS; step++) {
    const onEditor = rand() < 0.6;
    if (onEditor) {
      const name = pick(EDITOR_STEPS);
      const frozen = mine().status === 'paused';
      const before = shown();
      const running = editorSteps[name]();
      await settle();
      const ok = await running;
      trace.push(`editor ${name} -> ${ok} (${mine().status}${store().planetSession ? ', planet' : ''}${store().repairSession ? `, repair ${store().repairSession!.phase}` : ''})`);
      if (frozen && refusedFrozen.has(name)) {
        if (ok) fault(`${name} ran in a frozen tab`);
        const after = shown();
        if (after.some((value, i) => value !== before[i])) fault(`${name} changed what a frozen tab shows`);
      }
    } else {
      const which = Math.floor(rand() * tabs.length);
      const name = pick(['take', 'take', 'take', 'save', 'save', 'release'] as const);
      const running = otherSteps[name](tabs[which]!);
      await settle();
      const ok = await running;
      trace.push(`tab ${which + 2} ${name} -> ${ok} (${tabs[which]!.tab.state().status}; editor ${mine().status})`);
    }
    await settle();
    noteEditorStored();
    holders();
  }

  // No tab is stuck: the editor's takes its map back, ends what it is in and edits.
  if (mine().status === 'paused') {
    const running = runCommand('maps.resume');
    await settle();
    if (!(await running).ok || mine().status === 'paused') fault('the frozen editor did not take its map back');
    trace.push(`editor resume at the end (${mine().status})`);
  }
  if (store().planetSession && !(await runCommand('planet.leave', { discard: true })).ok) fault('the planet editor could not be left');
  if (store().repairSession && !(await runCommand('repair.cancel')).ok) fault('the repair could not be cancelled');
  await settle();
  if (store().planetSession || store().repairSession) fault('a session still holds the map');
  const last = `E${++tag}`;
  if (!(await runCommand('map.notes', { title: last })).ok) fault('the editor could not edit its map');
  await settle();
  noteEditorStored();
  if (mine().status !== 'own') fault(`the editor's edit made no map of its own (${mine().status})`);
  // Each other tab that stands frozen takes its map back, from the editor's tab too.
  for (const [i, other] of tabs.entries()) {
    const { id, status } = other.tab.state();
    if (status !== 'paused' || id === null) continue;
    const running = takeMap(other.tab, id);
    await settle();
    if ((await running) !== 'bound') fault(`tab ${i + 2} did not take its map back`);
    holders();
  }
  if (mine().status === 'paused') {
    const running = runCommand('maps.resume');
    await settle();
    if (!(await running).ok || mine().status === 'paused') fault('the editor, frozen again, did not take its map back');
  }
  await settle();
  holders();
  // Each stored map holds what the tab that last held it stored.
  for (const [id, title] of expected) {
    const save = await backend.save(id);
    const held = save === null ? null : readStoredSave(save)?.state.notes?.title;
    if (held !== title) fault(`map ${id} holds ${JSON.stringify(held)}, and its last holder stored ${JSON.stringify(title)}`);
  }
  // The run's reporter keeps the console quiet, so a traced seed fails with its steps as the message.
  if (TRACE) faults.push(`seed ${seed}, ${others + 1} tabs\n  ${trace.join('\n  ')}`);

  for (const other of tabs) other.tab.dispose();
  cancelRepair();
  stopPlanetEditing({ discard: true });
  host.camera.takeQueued();
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  return faults;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  // The gem maps' house grew since they were stored, so opening one asks for a repair.
  restore = houseInGems().grow();
});
afterEach(() => {
  restore();
  cancelRepair();
  stopPlanetEditing({ discard: true });
  stop();
  stop = () => {};
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  __resetMapsShown();
  for (const id of ['maps', 'landmarkRepair', 'newProject'] as const) store().setModal(id, false);
  vi.useRealTimers();
  localStorage.clear();
});

describe('take-overs interleaved with the planet editor, a repair by hand and edits', () => {
  for (const others of [1, 2]) {
    it(`[FILE-52] leaves no tab stuck and every map as its last holder stored it, over ${others + 1} tabs`, async () => {
      const seeds = ONLY !== null ? [ONLY] : Array.from({ length: SEEDS }, (_, i) => 1 + i + others * 100);
      const faults: string[] = [];
      for (const seed of seeds) faults.push(...await run(seed, others));
      expect(faults.slice(0, 6).join('\n\n')).toBe('');
    }, HANG_MS);
  }
});
