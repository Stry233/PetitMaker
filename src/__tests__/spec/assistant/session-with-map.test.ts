// @vitest-environment jsdom
/** The assistant's record of a session kept with the saved map it was made on, where maps are
 *  records of their own: it comes back with its map and no other map shows it. */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { act } from '@testing-library/react';
import { spec } from '../../_support/spec';
import { takeMap, tabWorld, type TabWorld, type WorldTab } from '../../_support/tab-world';
import { storedSave, workingMap } from '../../_support/stored-maps';
import { useEditorStore } from '../../../state/store';
import { installEditorSession } from '../../../editor/session/install';
import { __setRestoreOffer, acceptRestoreOffer, declineRestoreOffer, openStoredMap, restoreOffer } from '../../../editor/opening/restore';
import { openTabMap } from '../../../editor/opening/tab-start';
import { publishChosenSurfaces } from '../../../editor/opening/visitor-engaged';
import { switchPlanet } from '../../../editor/opening/planet-switch';
import { autosave } from '../../../editor/live/autosave';
import { editorPort } from '../../../editor/live/context';
import { __setLiveMaps, liveMaps, liveTabMap } from '../../../editor/live/tab-map';
import { newMap } from '../../../editor/operations';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { createTabMap } from '../../../io/storage/maps/tab-map';
import { runCommand } from '../../../editor/commands/run';
import { memoryMapBackend, type MapBackend } from '../../../io/storage/maps/map-backend';
import { PREFS } from '../../../platform/storage/prefs';
import { useAgentSession, watchRestoredSession } from '../../../agent/boot';
import { append, createLog, eventsOf } from '../../../agent/core/log';
import { deriveView } from '../../../agent/core/view/project-view';
import { serializeLog } from '../../../agent/session/log-codec';
import { clearJobs } from '../../../agent/panel/verbs';
import { mapFacts } from '../../../io/storage/maps/map-facts';
import { conversationForFile } from '../../../agent/session/carried';
import { commitImport } from '../../../editor/opening/import-flow';
import { inspectImportFile } from '../../../io/import/file';
import { serialize } from '../../../io/save/json-codec';
import { cancelRepair, finishRepair, repairAutomatically, repairByHand, repairOncePlanned, repairTheRest } from '../../../editor/opening/landmark-repair';
import { mapConversation } from '../../../editor/live/map-conversation';
import { readPref } from '../../../platform/storage/prefs';
import { houseInGems } from '../files/_files';
import { logOrder, storedOrders } from '../../_support/agent/session-log';
import { paintMountain, settleAutosaveThenDebounce } from '../../_support/autosave-steps';

const store = () => useEditorStore.getState();
const session = () => useAgentSession.getState();
let backend: MapBackend;
let world: TabWorld;
let stops: (() => void)[] = [];

/** A finished job ordered with `text`, as the session records it. */
/** The orders the session on screen holds. */
const orders = (): string[] => eventsOf(session().log).flatMap((event) => (event.kind === 'order' ? [event.text] : []));
/** The orders stored with map `id`. */
/** Lets the map's save and then the session's, which follows a map's first save, come due and end. */
/** Starts the editor in `tab`, as a page load does: an empty session, the start's empty map, and
 *  the tab's start, which stands the saved map it finds on offer. */
async function start(tab: WorldTab | null): Promise<void> {
  for (const stop of stops.splice(0)) stop();
  autosave.clear();
  __setRestoreOffer(null);
  // With no tab the browser keeps one map, in the slot every release wrote.
  if (tab) __setLiveMaps(createMapLibrary(backend), tab.ports); else __setLiveMaps();
  session().clearSession();
  useEditorStore.getState().setModal('maps', false);
  newMap(editorPort, 'hexia');
  // Declining the offer clears the session on the page, as the app's root wires it.
  stops = [installEditorSession({ frameFlashMs: 0, onRestoreDeclined: () => session().clearSession() }), watchRestoredSession()];
  await act(async () => { await openTabMap(); });
}

/** Loads the editor in `tab` and resumes the saved map on offer, where one is. */
async function load(tab: WorldTab | null): Promise<void> {
  await start(tab);
  await act(async () => { await acceptRestoreOffer(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(PREFS.newMapStart.key, 'original');
  vi.useFakeTimers();
  publishChosenSurfaces(false);
  backend = memoryMapBackend();
  world = tabWorld();
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  autosave.clear();
  __setRestoreOffer(null);
  __setLiveMaps();
  session().clearSession();
  vi.useRealTimers();
  localStorage.clear();
});

describe('the assistant\'s record and the map it was made on', () => {
  spec('ASST-26', 'comes back when its map is opened again', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    logOrder('a farm by the river');
    await settleAutosaveThenDebounce();
    const id = liveTabMap().state().id!;
    expect(await storedOrders(backend, id)).toEqual(['a farm by the river']);

    tab.close();
    await load(world.open(tab.ports.session.get()));
    expect(orders()).toEqual(['a farm by the river']);
  });

  spec('ASST-26', 'stays stored with a saved map that is on offer or declined, and arrives with the map once it is resumed', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    logOrder('a farm by the river');
    await settleAutosaveThenDebounce();
    const id = liveTabMap().state().id!;
    tab.close();

    // The next visit stands the map on offer over a fresh map, whose session is empty.
    const visit = world.open(tab.ports.session.get());
    await start(visit);
    expect(restoreOffer()).not.toBeNull();
    expect(orders()).toEqual([]);
    act(() => { declineRestoreOffer(); });
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual([]);
    expect(await storedOrders(backend, id), 'declining leaves the map its conversation').toEqual(['a farm by the river']);
    visit.close();

    await start(world.open(visit.ports.session.get()));
    expect(orders()).toEqual([]);
    await act(async () => { expect(await acceptRestoreOffer()).toBe(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(liveTabMap().state()).toEqual({ id, status: 'own' });
    expect(orders()).toEqual(['a farm by the river']);
  });

  spec('ASST-26', 'stays with the map the tab leaves as it stood then, and goes on with the new map', async () => {
    await load(world.open());
    paintMountain(30);
    logOrder('a farm by the river');
    await settleAutosaveThenDebounce();
    const kept = liveTabMap().state().id!;

    act(() => { switchPlanet('tafa', 'flat'); });
    expect(orders()).toEqual(['a farm by the river']);
    paintMountain(40);
    logOrder('a pier');
    await settleAutosaveThenDebounce();
    const made = liveTabMap().state().id!;
    expect(made).not.toBe(kept);
    expect(await storedOrders(backend, kept)).toEqual(['a farm by the river']);
    expect(await storedOrders(backend, made)).toEqual(['a farm by the river', 'a pier']);
  });

  spec('ASST-133', 'a conversation a map file brought is stored with the opened map and comes back with it, and the map the tab left keeps its own', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    logOrder('a farm by the river');
    await settleAutosaveThenDebounce();
    const left = liveTabMap().state().id!;

    const sender = createLog();
    append(sender, { kind: 'order', text: 'a lighthouse on the cape', mapContext: '', mapId: 'hexia' });
    append(sender, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    const file = { ...JSON.parse(serialize(store().gridState!)) as object, conversation: conversationForFile(sender, 'hexia') };
    // The file is read on the browser's own timers, which stand still here until they are advanced.
    const reading = inspectImportFile(new Blob([JSON.stringify(file)], { type: 'application/json' }), 'cape.json');
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
    const inspection = await reading;
    if (inspection.status !== 'ready') throw new Error(`import refused the file: ${inspection.status}`);
    act(() => { expect(commitImport({ inspection, name: 'cape.json' }, { conversation: 'bring' })).toBe(true); });
    expect(orders()).toEqual(['a lighthouse on the cape']);
    await settleAutosaveThenDebounce();
    const opened = liveTabMap().state().id!;
    expect(opened).not.toBe(left);
    expect(await storedOrders(backend, opened)).toEqual(['a lighthouse on the cape']);
    expect(await storedOrders(backend, left)).toEqual(['a farm by the river']);

    tab.close();
    await load(world.open(tab.ports.session.get()));
    expect(liveTabMap().state().id).toBe(opened);
    expect(orders()).toEqual(['a lighthouse on the cape']);
  });

  spec('ASST-26', 'a record cleared after the tab went on to a new map is cleared from the map it left too, and does not come back with it', async () => {
    await load(world.open());
    paintMountain(30);
    logOrder('a surprise for my sister');
    logOrder('a path to the pier');
    await settleAutosaveThenDebounce();
    const left = liveTabMap().state().id!;
    act(() => { switchPlanet('tafa', 'flat'); });
    paintMountain(40);
    logOrder('a mill on the hill');
    await settleAutosaveThenDebounce();
    expect(await storedOrders(backend, left)).toEqual(['a surprise for my sister', 'a path to the pier']);

    // One record's own Clear, then Clear past jobs for the rest.
    const first = eventsOf(session().log).find((event) => event.kind === 'order')!.seq;
    act(() => { session().clearRecord(first); });
    await settleAutosaveThenDebounce();
    expect(await storedOrders(backend, left)).toEqual(['a path to the pier']);
    act(() => { clearJobs(); });
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual([]);
    expect(await storedOrders(backend, left)).toEqual([]);

    await act(async () => { expect(await openStoredMap(left)).toBe('opened'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(orders()).toEqual([]);
  });

  spec('ASST-26', 'a record cleared while another tab has the left map open stays in that map\'s copy, which is that tab\'s to write', async () => {
    await load(world.open());
    paintMountain(30);
    logOrder('a surprise for my sister');
    await settleAutosaveThenDebounce();
    const left = liveTabMap().state().id!;
    act(() => { switchPlanet('tafa', 'flat'); });
    paintMountain(40);
    await settleAutosaveThenDebounce();
    // Another tab opens the map this one left.
    const other = world.open();
    const theirs = createTabMap(createMapLibrary(backend), other.ports);
    await takeMap(theirs, left);
    act(() => { clearJobs(); });
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual([]);
    expect(await storedOrders(backend, left)).toEqual(['a surprise for my sister']);
    expect(theirs.state()).toEqual({ id: left, status: 'own' });
  });

  spec('ASST-26', 'a record cleared is cleared from every map that keeps a copy, though what one of them keeps cannot be read', async () => {
    const memory = backend;
    let unread: string | null = null;
    backend = { ...memory, attachment: (id, name) => (id === unread ? Promise.reject(new Error('the read failed')) : memory.attachment(id, name)) };
    await load(world.open());
    paintMountain(30);
    logOrder('a surprise for my sister');
    await settleAutosaveThenDebounce();
    const first = liveTabMap().state().id!;
    act(() => { switchPlanet('tafa', 'flat'); });
    paintMountain(40);
    logOrder('a mill on the hill');
    await settleAutosaveThenDebounce();
    const second = liveTabMap().state().id!;
    act(() => { switchPlanet('hexia', 'flat'); });
    paintMountain(50);
    await settleAutosaveThenDebounce();
    expect(await storedOrders(backend, first)).toEqual(['a surprise for my sister']);
    expect(await storedOrders(backend, second)).toEqual(['a surprise for my sister', 'a mill on the hill']);

    // The map left last is listed first, and its copy cannot be read as the record is cleared.
    unread = second;
    act(() => { clearJobs(); });
    await settleAutosaveThenDebounce();
    unread = null;
    expect(await storedOrders(backend, first)).toEqual([]);
  });

  spec('ASST-26', 'clearing a record holds no map that keeps no copy of it: another tab opens such a map meanwhile', async () => {
    const memory = backend;
    let slow: string | null = null;
    let answer = (): void => {};
    const asked = new Promise<void>((resolve) => { answer = resolve; });
    backend = { ...memory, attachment: async (id, name) => { if (id === slow) await asked; return memory.attachment(id, name); } };
    await load(world.open());
    paintMountain(30);
    logOrder('a surprise for my sister');
    await settleAutosaveThenDebounce();
    // A map made in another visit, which keeps nothing of this session, and is slow to be read.
    const other = workingMap('Orchard');
    const made = await createMapLibrary(memory).create(storedSave(other), mapFacts(other));
    slow = made.id;
    act(() => { clearJobs(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const theirs = createTabMap(createMapLibrary(memory), world.open().ports);
    expect(await theirs.reserve(made.id)).toBe('reserved');
    answer();
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual([]);
    theirs.dispose();
  });

  spec('ASST-26', 'clearing records leaves another map\'s own record alone, whatever its orders\' places in the log', async () => {
    await load(world.open());
    paintMountain(30);
    logOrder('a surprise for my sister');
    await settleAutosaveThenDebounce();
    // A map with a record of its own, made in another visit: its first order stands at the same place in its log.
    const other = workingMap('Orchard');
    const made = await createMapLibrary(backend).create(storedSave(other), mapFacts(other));
    const theirs = createLog(() => 1_000);
    append(theirs, { kind: 'order', text: 'an orchard of its own', mapContext: '' });
    append(theirs, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    await backend.setAttachment(made.id, 'assistant-log', serializeLog(theirs));
    expect(eventsOf(theirs)[0]!.seq).toBe(eventsOf(session().log).find((event) => event.kind === 'order')!.seq);
    act(() => { clearJobs(); });
    await settleAutosaveThenDebounce();
    expect(await storedOrders(backend, made.id)).toEqual(['an orchard of its own']);
  });

  spec('ASST-26', 'gives way to the record of a stored map opened in the tab, and is found again with its own map', async () => {
    await load(world.open());
    paintMountain(30);
    logOrder('a farm by the river');
    await settleAutosaveThenDebounce();
    const first = liveTabMap().state().id!;
    act(() => { switchPlanet('tafa', 'flat'); });
    paintMountain(40);
    logOrder('a pier');
    await settleAutosaveThenDebounce();
    const second = liveTabMap().state().id!;

    await act(async () => { await openStoredMap(first); });
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual(['a farm by the river']);
    await act(async () => { await openStoredMap(second); });
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual(['a farm by the river', 'a pier']);
  });

  spec('ASST-26', 'is stored with its map once that map is first saved', async () => {
    await load(world.open());
    logOrder('a mill on the hill');
    paintMountain(30);
    await settleAutosaveThenDebounce();
    expect(await storedOrders(backend, liveTabMap().state().id!)).toEqual(['a mill on the hill']);
    expect((await backend.entries()).length, 'one record: the conversation made none of its own').toBe(1);
  });

  spec('ASST-26', 'a conversation on a map nothing was drawn on makes that map\'s record and comes back after a reload', async () => {
    const tab = world.open();
    await load(tab);
    logOrder('where should the harbour go?');
    await settleAutosaveThenDebounce();
    const id = liveTabMap().state().id;
    expect(id, 'the map has a record once something is kept with it').toBeTruthy();
    expect(await storedOrders(backend, id!)).toEqual(['where should the harbour go?']);
    await load(tab);
    expect(liveTabMap().state()).toEqual({ id, status: 'own' });
    expect(orders()).toEqual(['where should the harbour go?']);
  });

  spec('ASST-12', 'a job a reload interrupted comes back held with the map it was working on', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    act(() => { append(session().log, { kind: 'order', text: 'a long job', mapContext: '' }); });
    await settleAutosaveThenDebounce();
    tab.close();

    await load(world.open(tab.ports.session.get()));
    expect(deriveView(session().log).held).toEqual({ why: 'stopped', by: 'reload' });
  });

  spec('ASST-125', 'a job whose loop has not left as another tab takes the map is stored as the take-over stopped it, and comes back so', async () => {
    const tab = world.open();
    await load(tab);
    paintMountain(30);
    act(() => { append(session().log, { kind: 'order', text: 'a long job', mapContext: '' }); });
    await settleAutosaveThenDebounce();
    const id = liveTabMap().state().id!;
    const stored = async (): Promise<{ kind: string; by?: string }[]> => (JSON.parse((await backend.attachment(id, 'assistant-log'))!) as { events: { kind: string; by?: string }[] }).events;
    expect((await stored()).at(-1)!.kind, 'the job is running').toBe('order');

    // The stop is ordered as the other tab asks for the map; the job's loop has not left by the time the tab lets go.
    act(() => { session().stopOrdered('map-taken'); });
    const other = createTabMap(createMapLibrary(backend), world.open().ports);
    await act(async () => { await takeMap(other, id); });
    expect(liveTabMap().state().status).toBe('paused');
    expect((await stored()).at(-1)).toMatchObject({ kind: 'paused', by: 'map-taken' });
    expect(eventsOf(session().log).at(-1)!.kind, 'the loop has still not left').toBe('order');

    // The loop leaves later, in the paused tab, where nothing is stored; the tab then takes its map back.
    act(() => { append(session().log, { kind: 'paused', by: 'map-taken' }); });
    await act(async () => { expect((await runCommand('maps.take_over', { map: id })).ok).toBe(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(liveTabMap().state()).toEqual({ id, status: 'own' });
    expect(deriveView(session().log).held, 'not a job a reload cut').toEqual({ why: 'stopped', by: 'map-taken' });
    expect(eventsOf(session().log).filter((event) => event.kind === 'paused')).toHaveLength(1);
    other.dispose();
  });

  spec('FILE-51', 'the assistant\'s session an earlier version saved comes back with the map that version saved', async () => {
    const earlier = createLog();
    append(earlier, { kind: 'order', text: 'ordered in an earlier version', mapContext: '' });
    append(earlier, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    localStorage.setItem(PREFS.autosave.key, storedSave(workingMap('Saved by an earlier version')));
    localStorage.setItem(PREFS.agentLogV3.key, serializeLog(earlier));
    await load(world.open());
    expect(orders()).toEqual(['ordered in an earlier version']);
    expect(localStorage.getItem(PREFS.agentLogV3.key)).toBeNull();
  });

  spec('FILE-69', 'counts none of the jobs in a session an earlier version stored as the open map\'s, and counts those given after', async () => {
    // As v2.5.882 stored it: no place its map's orders count from, each order naming its planet alone.
    const earlier = createLog();
    append(earlier, { kind: 'order', text: 'EARLIER-ORDER given on some map of this planet', mapContext: '', mapId: 'hexia' });
    append(earlier, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    localStorage.setItem(PREFS.autosave.key, storedSave(workingMap('Saved by an earlier version')));
    localStorage.setItem(PREFS.agentLogV3.key, serializeLog(earlier));
    const tab = world.open();
    await load(tab);
    expect(store().gridState!.template.id).toBe('hexia');
    expect(orders()).toEqual(['EARLIER-ORDER given on some map of this planet']);
    expect(mapConversation()!.holds()).toBe(false);
    expect(mapConversation()!.unplaced()).toBe(true);
    expect(inFile()).toEqual([]);
    orderHere('NEW-ORDER a pier');
    expect(inFile()).toEqual(['NEW-ORDER a pier']);
    // The place is kept: the same holds after the session is stored and read again.
    await settleAutosaveThenDebounce();
    tab.close();
    await load(world.open(tab.ports.session.get()));
    expect(orders()).toEqual(['EARLIER-ORDER given on some map of this planet', 'NEW-ORDER a pier']);
    expect(inFile()).toEqual(['NEW-ORDER a pier']);
    expect(mapConversation()!.unplaced()).toBe(true);
  });

  spec('FILE-69', 'the jobs of a session an earlier version stored are the earlier map\'s once the tab takes a new map, before and after a reload', async () => {
    const earlier = createLog();
    append(earlier, { kind: 'order', text: 'EARLIER-ORDER given on some map of this planet', mapContext: '', mapId: 'hexia' });
    append(earlier, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    localStorage.setItem(PREFS.autosave.key, storedSave(workingMap('Saved by an earlier version')));
    localStorage.setItem(PREFS.agentLogV3.key, serializeLog(earlier));
    const tab = world.open();
    await load(tab);
    expect(mapConversation()!.unplaced()).toBe(true);
    act(() => { newMap(editorPort, 'hexia'); });
    expect(orders()).toEqual(['EARLIER-ORDER given on some map of this planet']);
    expect(mapConversation()!.unplaced()).toBe(false);
    expect(mapConversation()!.holds()).toBe(false);
    // The session is stored with the new map once it goes on there.
    paintMountain(30);
    orderHere('NEW-MAP-ORDER a pier');
    await settleAutosaveThenDebounce();
    tab.close();
    await load(world.open(tab.ports.session.get()));
    expect(orders()).toEqual(['EARLIER-ORDER given on some map of this planet', 'NEW-MAP-ORDER a pier']);
    expect(mapConversation()!.unplaced()).toBe(false);
    expect(inFile()).toEqual(['NEW-MAP-ORDER a pier']);
  });

  spec('FILE-69', 'a cancelled hand repair brings back the map whose jobs an earlier version stored, and they are of an unknown map again', async () => {
    const earlier = createLog();
    append(earlier, { kind: 'order', text: 'EARLIER-ORDER given on some map of this planet', mapContext: '', mapId: 'hexia' });
    append(earlier, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    localStorage.setItem(PREFS.autosave.key, storedSave(workingMap('Saved by an earlier version')));
    localStorage.setItem(PREFS.agentLogV3.key, serializeLog(earlier));
    await load(world.open());
    expect(mapConversation()!.unplaced()).toBe(true);
    const { inspection, restore } = await fileNeedingRepair('THE-FILE-ORDER a lighthouse');
    try {
      act(() => { expect(commitImport({ inspection, name: 'file.json' }, { conversation: 'bring' })).toBe(true); });
      act(() => { expect(repairByHand()).toBe(true); });
      await settleAutosaveThenDebounce();
      expect(mapConversation()!.unplaced()).toBe(false);
      act(() => { cancelRepair(); });
      await settleAutosaveThenDebounce();
      expect(orders()).toEqual(['EARLIER-ORDER given on some map of this planet']);
      expect(mapConversation()!.unplaced()).toBe(true);
    } finally { restore(); }
  });

  /** A finished job ordered with `text` on the open map, as the runner records it. */
  function orderHere(text: string): void {
    act(() => {
      append(session().log, { kind: 'order', text, mapContext: 'MAP-CONTEXT', mapId: store().gridState!.template.id });
      append(session().log, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    });
  }
  /** The orders a file of the open map would carry. */
  const inFile = (): string[] => ((mapConversation()!.current() as { events: { kind: string; text?: string }[] } | null)?.events ?? [])
    .flatMap((e) => (e.kind === 'order' ? [e.text!] : []));
  const ordersOf = (raw: string | null): string[] => (raw === null ? [] : (JSON.parse(raw) as { events: { kind: string; text?: string }[] }).events.flatMap((e) => (e.kind === 'order' ? [e.text!] : [])));
  /** A map file that needs the landmark repair, carrying a sender's conversation of one order; `restore` puts the planet back. */
  async function fileNeedingRepair(text: string) {
    const { w, grow } = houseInGems();
    const sender = createLog();
    append(sender, { kind: 'order', text, mapContext: '', mapId: w.state.template.id });
    append(sender, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
    const file = JSON.stringify({ ...JSON.parse(serialize(w.state)) as object, conversation: conversationForFile(sender, w.state.template.id) });
    const restore = grow();
    const reading = inspectImportFile(new Blob([file], { type: 'application/json' }), 'file.json');
    await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
    const inspection = await reading;
    if (inspection.status !== 'ready') throw new Error(`import refused the file: ${inspection.status}`);
    return { inspection, restore };
  }

  spec('ASST-133', 'two files opened one right after the other each keep their conversation with their own map', async () => {
    await load(world.open());
    paintMountain(30);
    orderHere('MY-OWN-ORDER a farm by the river');
    await settleAutosaveThenDebounce();
    const first = liveTabMap().state().id!;
    const files: Extract<Awaited<ReturnType<typeof inspectImportFile>>, { status: 'ready' }>[] = [];
    for (const text of ['FILE-A-ORDER a lighthouse', 'FILE-B-ORDER a harbour']) {
      const { w } = houseInGems();
      const sender = createLog();
      append(sender, { kind: 'order', text, mapContext: '', mapId: w.state.template.id });
      append(sender, { kind: 'jobEnd', outcome: 'done', summary: 'Done.' });
      const file = JSON.stringify({ ...JSON.parse(serialize(w.state)) as object, conversation: conversationForFile(sender, w.state.template.id) });
      const reading = inspectImportFile(new Blob([file], { type: 'application/json' }), 'file.json');
      await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
      const inspection = await reading;
      if (inspection.status !== 'ready') throw new Error(`import refused the file: ${inspection.status}`);
      files.push(inspection);
    }
    // No time passes between the two: the second is confirmed before the first map's save came due.
    act(() => { expect(commitImport({ inspection: files[0]!, name: 'a.json' }, { conversation: 'bring' })).toBe(true); });
    act(() => { expect(commitImport({ inspection: files[1]!, name: 'b.json' }, { conversation: 'bring' })).toBe(true); });
    await settleAutosaveThenDebounce();
    await settleAutosaveThenDebounce();
    expect(orders()).toEqual(['FILE-B-ORDER a harbour']);
    const stored = await Promise.all((await backend.entries()).map(([id]) => storedOrders(backend, id)));
    expect(stored.map((held) => held.join()).sort()).toEqual(['FILE-A-ORDER a lighthouse', 'FILE-B-ORDER a harbour', 'MY-OWN-ORDER a farm by the river']);
    expect(await storedOrders(backend, first)).toEqual(['MY-OWN-ORDER a farm by the river']);
  });

  spec('ASST-26', 'a session begun on a map not yet saved is stored with that map when the tab takes another map at once', async () => {
    await load(world.open());
    const planet = store().gridState!.template.id;
    orderHere('FIRST-MAP-ORDER a mill');
    // No time passes: the session's save and the map's first save are both still owed.
    act(() => { switchPlanet('tafa', 'flat'); });
    expect(store().gridState!.template.id).not.toBe(planet);
    await settleAutosaveThenDebounce();
    await settleAutosaveThenDebounce();
    const left = (await backend.entries()).filter(([, entry]) => (entry as { templateId: string }).templateId === planet);
    expect(await Promise.all(left.map(([id]) => storedOrders(backend, id))), 'the map the order was given on, stored as the tab left it').toEqual([['FIRST-MAP-ORDER a mill']]);
  });

  for (const kept of ['each map as a record', 'one map'] as const) {
    const tabOf = () => (kept === 'one map' ? null : world.open());

    spec('ASST-133', `a cancelled hand repair leaves the conversation on screen and in storage as it was, where the browser keeps ${kept}`, async () => {
      await load(tabOf());
      paintMountain(30);
      orderHere('MY-OWN-ORDER a farm by the river');
      await settleAutosaveThenDebounce();
      const first = liveTabMap().state().id!;
      const stored = async () => (liveMaps().kind === 'one' ? ordersOf(readPref('agentLogV3')) : storedOrders(backend, first));
      const records = (await backend.entries()).length;
      expect(await stored()).toEqual(['MY-OWN-ORDER a farm by the river']);
      const { inspection, restore } = await fileNeedingRepair('THE-FILE-ORDER a lighthouse');
      try {
        act(() => { expect(commitImport({ inspection, name: 'file.json' }, { conversation: 'bring' })).toBe(true); });
        act(() => { expect(repairByHand()).toBe(true); });
        await settleAutosaveThenDebounce();
        expect(orders()).toEqual(['MY-OWN-ORDER a farm by the river']);
        expect((await backend.entries()).length).toBe(records);
        act(() => { cancelRepair(); });
        await settleAutosaveThenDebounce();
        expect(orders()).toEqual(['MY-OWN-ORDER a farm by the river']);
        expect(await stored()).toEqual(['MY-OWN-ORDER a farm by the river']);
        expect((await backend.entries()).length).toBe(records);
        expect(inFile()).toEqual(['MY-OWN-ORDER a farm by the river']);
      } finally { restore(); }
    });

    spec('ASST-133', `comes in once the repair is done, by hand or automatically, where the browser keeps ${kept}`, async () => {
      for (const how of ['hand', 'automatic', 'automatic, landing between frames'] as const) {
        await load(tabOf());
        paintMountain(30);
        orderHere('MY-OWN-ORDER a farm by the river');
        await settleAutosaveThenDebounce();
        const { inspection, restore } = await fileNeedingRepair('THE-FILE-ORDER a lighthouse');
        try {
          act(() => { expect(commitImport({ inspection, name: 'file.json' }, { conversation: 'bring' })).toBe(true); });
          if (how === 'automatic') act(() => { repairAutomatically(); });
          else if (how === 'automatic, landing between frames') {
            // The map opens while its repair still asks and lands its plan; it has no way back from there.
            let landed: ReturnType<typeof repairOncePlanned> = null;
            act(() => { landed = repairOncePlanned(); });
            await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
            await landed;
            expect(store().repairSession, 'the repair has landed').toBeNull();
          } else {
            act(() => { expect(repairByHand()).toBe(true); });
            expect(orders()).toEqual(['MY-OWN-ORDER a farm by the river']);
            act(() => { repairTheRest(); });
            await vi.waitFor(() => {
              const repair = store().repairSession;
              expect(repair?.phase === 'hand' ? repair.left : null).toEqual([]);
            });
            act(() => { expect(finishRepair()).toBe(true); });
          }
          // Where the browser keeps one map, the file's jobs follow the session on screen; else they take its place.
          expect(orders(), how).toEqual(kept === 'one map' ? ['MY-OWN-ORDER a farm by the river', 'THE-FILE-ORDER a lighthouse'] : ['THE-FILE-ORDER a lighthouse']);
          await settleAutosaveThenDebounce();
        } finally { restore(); }
      }
    });

    spec('FILE-69', `a map the tab comes to hold carries none of the jobs given on the map before it, where the browser keeps ${kept}`, async () => {
      const ways: Record<string, () => Promise<void> | void> = {
        'New map': () => { act(() => { newMap(editorPort, 'hexia'); }); },
        'Change Planet': () => { act(() => { switchPlanet('tafa', 'flat'); }); },
        'an opened file': async () => {
          const reading = inspectImportFile(new Blob([serialize(store().gridState!)], { type: 'application/json' }), 'plain.json');
          await act(async () => { await vi.advanceTimersByTimeAsync(AUTOSAVE_DEBOUNCE_MS); });
          const inspection = await reading;
          if (inspection.status !== 'ready') throw new Error('the plain file did not read');
          act(() => { expect(commitImport({ inspection, name: 'plain.json' })).toBe(true); });
        },
      };
      for (const [way, go] of Object.entries(ways)) {
        // Each way starts in a browser that holds nothing yet.
        backend = memoryMapBackend();
        world = tabWorld();
        localStorage.clear();
        localStorage.setItem(PREFS.newMapStart.key, 'original');
        const tab = tabOf();
        await load(tab);
        paintMountain(30);
        orderHere(`FIRST-MAP-ORDER before ${way}`);
        await settleAutosaveThenDebounce();
        expect(inFile(), way).toEqual([`FIRST-MAP-ORDER before ${way}`]);

        await go();
        expect(orders(), way).toEqual([`FIRST-MAP-ORDER before ${way}`]);
        expect(mapConversation()!.holds(), way).toBe(false);
        expect(inFile(), way).toEqual([]);
        paintMountain(40);
        orderHere(`SECOND-MAP-ORDER after ${way}`);
        await settleAutosaveThenDebounce();
        expect(inFile(), way).toEqual([`SECOND-MAP-ORDER after ${way}`]);
        expect(JSON.stringify(mapConversation()!.current()), way).not.toContain('MAP-CONTEXT');

        // A reload reads the session stored with the map, and the file still holds the map's own jobs alone.
        // Where the browser keeps one map, the session is read again from the slot, as a reload reads it.
        if (tab) {
          tab.close();
          await load(world.open(tab.ports.session.get()));
        } else {
          await settleAutosaveThenDebounce();
          act(() => { session().hydrate(); });
        }
        expect(orders(), way).toEqual([`FIRST-MAP-ORDER before ${way}`, `SECOND-MAP-ORDER after ${way}`]);
        expect(inFile(), way).toEqual([`SECOND-MAP-ORDER after ${way}`]);
        if (tab) tab.close();
      }
    });
  }
});
