// @vitest-environment jsdom
/**
 * A visitor's save written before the plaza moved, opened through the import path: the repair is
 * asked before anything opens, repairs automatically in one undo step, or by hand, where only
 * the beds under the plaza take presses and each one counts as repaired once the placement rules
 * accept it where it stands; Cancel brings back the map that was open before.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withStandingClock } from '../../_support/standing-clock';
import { inspectImportFile } from '../../../io/import/file';
import { commitImport } from '../../../editor/opening/import-flow';
import {
  cancelRepair, exportUnrepaired, finishRepair, installRepairWatch, openThroughRepair, repairAutomatically, repairByHand, repairTheRest,
} from '../../../editor/opening/landmark-repair';
import { newMap } from '../../../editor/operations';
import { editorPort } from '../../../editor/live/context';
import { moveGroup } from '../../../tools/objects';
import { removeObjectCommand } from '../../../core/model/command-build';
import { createDefaultRegistry } from '../../../rules';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { useEditorStore } from '../../../state/store';
import { mapLookOnly } from '../../../state/display/scene-view';
import { pressAndAwait, runCommand } from '../../../editor/commands/run';
import { RUN } from '../../../editor/commands/commands';
import { REPAIR_LANDING, refuse } from '../../../editor/commands/types';
import { changePlanet } from '../../../editor/opening/planet-switch';
import { PREFS } from '../../../platform/storage/prefs';
import { readRestorableAutosave } from '../../../io/storage/autosave';
import { restoreSession } from '../../../editor/opening/restore';
import { pointerTarget } from '../../../view/interaction/press/pointer-target';
import { mapPoint } from '../../../core/grid/grids';
import { objectRect } from '../../../state/objects/object-geometry';
import { templateAnchor } from '../../../core/model/planet/landmarks';
import { createGridState } from '../../../core/model/planet/template';
import { TerrainType } from '../../../core/model/types';
import { decodeSave, serialize } from '../../../io/save/json-codec';
import { parseSave } from '../../../io/save/parse';
import { getMapTemplate } from '../../../config/maps';
import { stackedSave } from '../../_support/stored-maps';
import { MAP_PRESETS } from '../../../config/maps/presets';

const FILE = join(__dirname, '..', '..', 'fixtures', 'saves', 'hexia-plaza-frame-1.5.557.json.gz');
/** A map written by the last build that made every road shape, seven of its tiles holding a retired one. */
const RETIRED_ROADS = join(__dirname, '..', '..', 'fixtures', 'saves', 'road-cuts-retired.json');
const store = () => useEditorStore.getState();
const ruleIds = () => createDefaultRegistry().validatePostStroke(store().gridState!).map((v) => v.ruleId);

let toasts: string[] = [];
let stops: (() => void)[] = [];
beforeEach(() => {
  newMap(editorPort, 'hexia');
  toasts = [];
  stops = [setToastPresenter((text) => { toasts.push(text); }), installRepairWatch()];
});
afterEach(() => {
  if (store().repairSession) cancelRepair();
  for (const stop of stops) stop();
  vi.restoreAllMocks();
});

/** The choice being asked. */
const choose = () => {
  const session = store().repairSession;
  if (session?.phase !== 'choose') throw new Error('no choice is asked');
  return session;
};

/** A clock that moves 60 ms at each of its first forty readings and then stands: the plan asked for
 *  next does not end within its first slice, whatever the machine's speed, and ends a few slices on. */
function slowPlans(): void {
  let reads = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => Math.min(++reads, 40) * 60);
}

/** The hand repair under way. */
const hand = () => {
  const session = store().repairSession;
  if (session?.phase !== 'hand') throw new Error('no hand repair');
  return session;
};

/** The hand repair's count re-reads once a frame after an edit, so the test waits for it. */
async function leftBecomes(n: number): Promise<void> {
  await vi.waitFor(() => expect(hand().left).toHaveLength(n));
}

async function importSave(): Promise<void> {
  await importText(gunzipSync(readFileSync(FILE)).toString('utf8'));
}

async function importText(text: string): Promise<void> {
  const blob = new Blob([text], { type: 'application/json' });
  const inspection = await inspectImportFile(blob, 'hexia.json');
  if (inspection.status !== 'ready') throw new Error(`inspection ${inspection.status}`);
  withStandingClock(() => commitImport({ inspection, name: 'hexia.json', file: blob }));
}

describe('importing a save written before the plaza moved', () => {
  it('[PLAN-28] asks how to repair it over the open map, the beds taken off the decoded one', async () => {
    const before = store().gridState;
    await importSave();
    const session = store().repairSession!;
    if (session.phase !== 'choose') throw new Error(session.phase);
    expect(store().gridState).toBe(before);
    expect(store().modals.landmarkRepair).toBe(true);
    expect(session.pending.objects.size).toBe(1271 - 90 + 2);
    expect(toasts.some((t) => t.includes('fixed buildings'))).toBe(false);
  });

  it('[PLAN-27, PLAN-29] repairs automatically in one undo step, with no notice after it', async () => {
    await importSave();
    const objects = 1271 - 90 + 2;
    expect(repairAutomatically()).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    expect(store().repairSession).toBeNull();
    expect(store().gridState!.objects.size).toBe(objects + 90);
    expect(ruleIds()).toEqual([]);
    expect(toasts.filter((t) => t.includes('Neighbor Center'))).toEqual([]);
    store().commandExecutor!.undo();
    expect(store().gridState!.objects.size).toBe(objects);
  });

  it('[PLAN-30] repairs by hand: only the objects against the rules take presses, each is repaired once it stands legally, and Finish ends it', async () => {
    await importSave();
    repairByHand();
    const state = store().gridState!;
    expect(hand().phase).toBe('hand');
    expect(hand().left).toHaveLength(90);
    // A press on the plaza over a bed lands on the bed; one on the plaza alone lands on nothing.
    const bed = state.objects.get(hand().left[0]!)!;
    const r = objectRect(bed);
    expect(pointerTarget(state, mapPoint({ x: r.x + 0.5, y: r.y + 0.5 })).hit?.id).toBe(bed.id);
    const plaza = templateAnchor(state.template)!;
    expect(pointerTarget(state, mapPoint({ x: plaza.x + plaza.width / 2, y: plaza.y + plaza.height / 2 })).hit).toBeNull();
    store().setEditMode({ mode: 'mountain' });
    expect(store().editMode.mode).toBeNull();

    // A bed moved to where its plan puts it is repaired; undo makes it a problem again.
    const plan = hand().report.plan.moves.find((m) => m.id === bed.id)!;
    const to = plan.proposal.kind === 'group-shift' ? plan.proposal.to.position : null;
    expect(moveGroup(store().commandExecutor!, state, [bed.id], { dx: to!.x - bed.position.x, dy: to!.y - bed.position.y }).moved).toBe(1);
    await leftBecomes(89);
    expect(finishRepair()).toBe(false);
    store().commandExecutor!.undo();
    await leftBecomes(90);

    expect(await repairTheRest()).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    await leftBecomes(0);
    expect(finishRepair()).toBe(true);
    expect(store().repairSession).toBeNull();
    expect(store().gridState!.unsettled).toBeUndefined();
    expect(ruleIds()).toEqual([]);
  });

  it('[PLAN-28] asks the same on a resumed session', async () => {
    localStorage.setItem(PREFS.autosave.key, gunzipSync(readFileSync(FILE)).toString('utf8'));
    const offer = readRestorableAutosave()!;
    const before = store().gridState;
    restoreSession(offer);
    expect(store().repairSession?.phase).toBe('choose');
    expect(store().gridState).toBe(before);
    cancelRepair();
    expect(store().gridState).toBe(before);
  });

  it('[PLAN-28] asks too when the only change is terrain of the map under the plaza, and not for a map with none', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    const a = templateAnchor(state.template)!;
    const cell = state.cells[Math.floor(a.y) + 3]![Math.floor(a.x) + 3]!;
    cell.terrain = { type: TerrainType.Mountain, elevation: 3 };
    await importText(serialize(state));
    expect(store().repairSession?.phase).toBe('choose');
    expect(store().repairSession!.report.objects).toEqual([]);
    expect(store().repairSession!.report.terrain.some((t) => t.before !== null)).toBe(true);
    cancelRepair();
    await importText(serialize(createGridState(getMapTemplate('hexia'))));
    expect(store().repairSession).toBeNull();
    expect(store().modals.landmarkRepair).toBe(false);
  });

  /** The cells of the fixture's seven tiles that hold a retired shape. */
  const RETIRED = [[102, 70], [106, 70], [110, 70], [103, 74], [107, 74], [110, 79], [103, 82]] as const;

  it('[PLAN-28, EDIT-20] asks once for a map whose only change is road shapes the editor no longer makes, opens them whole, and not for a map with none', async () => {
    const open = store().gridState;
    await importText(readFileSync(RETIRED_ROADS, 'utf8'));
    expect(store().repairSession?.phase).toBe('choose');
    expect(store().modals.landmarkRepair).toBe(true);
    expect(store().gridState, 'the open map stays until the visitor chooses').toBe(open);
    const report = store().repairSession!.report;
    expect([report.objects.length, report.terrain.length, report.cuts.length]).toEqual([0, 0, 7]);
    expect(repairByHand(), 'cuts alone have no hand repair').toBe(false);
    expect(repairAutomatically()).toEqual({ moved: 0, removed: 0, unplanned: 0 });
    expect(store().repairSession).toBeNull();
    expect(store().modals.landmarkRepair).toBe(false);
    const state = store().gridState!;
    expect(state).not.toBe(open);
    const cut = (x: number, y: number) => [...state.objects.values()].find((o) => o.position.x === x && o.position.y === y)?.corners;
    for (const [x, y] of [[102, 70], [106, 70], [110, 70], [103, 74], [107, 74], [110, 79], [103, 82]] as const) expect(cut(x, y), `${x},${y}`).toBeUndefined();
    expect(cut(111, 74), 'a shape still made stays').toEqual(['square', 'square', 'square', 'fan']);
    expect(store().commandExecutor!.historyDepth(), 'the repair of cuts alone leaves no undo step').toBe(0);
    expect(toasts).toEqual(['Map imported']);
    // The map as it now stands opens without a question.
    await importText(serialize(state));
    expect(store().repairSession).toBeNull();
    expect(store().modals.landmarkRepair).toBe(false);
    expect(toasts).toEqual(['Map imported', 'Map imported']);
  });

  it('[PLAN-28, PLAN-30] offers the hand repair for a map that mixes objects to place with changes that leave nothing to place, and makes those changes whichever repair is chosen', async () => {
    // The fixture as its file holds it, seven road tiles in a retired shape, with a tree where the plaza stands.
    const state = decodeSave(parseSave(JSON.parse(readFileSync(RETIRED_ROADS, 'utf8'))));
    const a = templateAnchor(state.template)!;
    const tree = { id: 'under-plaza', catalogId: 'tree-apple', position: { x: Math.floor(a.x) + 2, y: Math.floor(a.y) + 2 }, rotation: 0 as const, elevation: 0 };
    state.objects.set(tree.id, tree);
    const text = serialize(state);
    const tileAt = (x: number, y: number) => [...store().gridState!.objects.values()].find((o) => o.position.x === x && o.position.y === y);
    const whole = (): boolean => RETIRED.every(([x, y]) => tileAt(x, y)?.corners === undefined);

    await importText(text);
    const report = store().repairSession!.report;
    expect([report.objects.length, report.cuts.length]).toEqual([1, 7]);
    expect(repairByHand(), 'the tree can be placed by hand').toBe(true);
    expect(hand().left, 'only the tree is left to place').toEqual([tree.id]);
    expect(store().gridState!.objects.get(tree.id)?.position, 'where the file had it').toEqual(tree.position);
    expect(whole(), 'the road tiles are whole without being asked for').toBe(true);
    cancelRepair();

    await importText(text);
    repairAutomatically();
    expect(store().repairSession).toBeNull();
    expect(whole()).toBe(true);
  });

  it('[PLAN-31] cancels back to the map that was open before', async () => {
    const before = store().gridState;
    await importSave();
    repairByHand();
    cancelRepair();
    expect(store().repairSession).toBeNull();
    expect(store().gridState).toBe(before);
  });

  it('[PLAN-31] cancels at the choice, leaving the open map', async () => {
    const before = store().gridState;
    await importSave();
    cancelRepair();
    expect(store().repairSession).toBeNull();
    expect(store().modals.landmarkRepair).toBe(false);
    expect(store().gridState).toBe(before);
  });

  it('[PLAN-30] offers no hand repair where the repair moves no objects', async () => {
    const state = createGridState(getMapTemplate('hexia'));
    const a = templateAnchor(state.template)!;
    state.cells[Math.floor(a.y) + 3]![Math.floor(a.x) + 3]!.terrain = { type: TerrainType.Mountain, elevation: 3 };
    const before = store().gridState;
    await importText(serialize(state));
    expect(repairByHand()).toBe(false);
    expect(store().repairSession?.phase).toBe('choose');
    expect(store().gridState).toBe(before);
  });
});

describe('a repair whose plan is still being made when the question opens', () => {
  const objects = 1271 - 90 + 2;

  it('[PLAN-39] asks at once over the untouched map, says the plan is being made, and repairs as the plan made at once would', async () => {
    slowPlans();
    const before = store().gridState;
    await importSave();
    const { planning } = choose();
    expect(planning).toBeDefined();
    expect(store().modals.landmarkRepair).toBe(true);
    expect(store().gridState).toBe(before);
    await planning!.ended;
    expect(choose().planning).toBeUndefined();
    expect(store().gridState).toBe(before);
    expect(repairAutomatically()).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    expect(store().gridState!.objects.size).toBe(objects + 90);
    expect(ruleIds()).toEqual([]);
  });

  it('[PLAN-31, PLAN-39] is cancelled while the plan is being made: the open map stays and nothing arrives afterwards', async () => {
    slowPlans();
    const before = store().gridState;
    await importSave();
    const { planning } = choose();
    cancelRepair();
    await planning!.ended;
    expect(store().repairSession).toBeNull();
    expect(store().modals.landmarkRepair).toBe(false);
    expect(store().gridState).toBe(before);
  });

  it('[PLAN-39] lands the automatic repair once, however often it was asked while the plan was being made', async () => {
    slowPlans();
    await importSave();
    expect(choose().planning).toBeDefined();
    const [first, second] = await Promise.all([
      runCommand('repair.apply', { how: 'automatic' }), runCommand('repair.apply', { how: 'automatic' }),
    ]);
    expect([first.ok, second.ok]).toEqual([true, false]);
    expect(store().repairSession).toBeNull();
    expect(store().gridState!.objects.size).toBe(objects + 90);
    expect(store().commandExecutor!.historyDepth()).toBe(1);
    expect(ruleIds()).toEqual([]);
  });

  it('[PLAN-39] opens the hand repair at once, without the plan', async () => {
    slowPlans();
    await importSave();
    expect(choose().planning).toBeDefined();
    expect(repairByHand()).toBe(true);
    expect(hand().left).toHaveLength(90);
  });

  it('[PLAN-39] repairs the rest once its plan is made, a second press joining the first, and plans again for a map edited meanwhile', async () => {
    await importSave();
    repairByHand();
    const state = store().gridState!;
    slowPlans();
    const first = repairTheRest();
    expect(first).toBeInstanceOf(Promise);
    expect(hand().resting).toBeDefined();
    expect(repairTheRest()).toBe(first);
    // An edit while the plan is being made: one bed deleted by hand.
    const gone = hand().left[0]!;
    expect(store().commandExecutor!.execute(removeObjectCommand({ id: gone })).success).toBe(true);
    expect(await first).toEqual({ moved: 89, removed: 0, unplanned: 0 });
    expect(state.objects.has(gone)).toBe(false);
    expect(hand().resting).toBeUndefined();
    await leftBecomes(0);
    expect(finishRepair()).toBe(true);
    expect(ruleIds()).toEqual([]);
  });

  it('[PLAN-31, PLAN-39] drops the rest being planned when the hand repair is cancelled', async () => {
    const before = store().gridState;
    await importSave();
    repairByHand();
    slowPlans();
    const rest = repairTheRest();
    cancelRepair();
    expect(await rest).toBeNull();
    expect(store().repairSession).toBeNull();
    expect(store().gridState).toBe(before);
  });
});

describe('Export first pressed while the plan is being made', () => {
  it('[PLAN-31, PLAN-39] writes its file when the notice is confirmed after the plan arrived', async () => {
    const downloaded = vi.spyOn(await import('../../../io/export/download'), 'downloadBlob').mockImplementation(() => {});
    slowPlans();
    await importSave();
    const { planning } = choose();
    const wrote = await exportUnrepaired({ confirmNotice: async () => { await planning!.ended; return true; } });
    expect(choose().planning).toBeUndefined();
    expect(wrote).toBe(true);
    expect(downloaded).toHaveBeenCalledTimes(1);
    expect(store().modals.landmarkRepair).toBe(true);
  });
});

describe('a repair whose plan lands in more than one slice', () => {
  const objects = 1271 - 90 + 2;

  it('[PLAN-39] opens the map at the press and lands the plan between frames: the map takes no edit and the choice no answer until it has landed, as one undo step', async () => {
    await importSave();
    slowPlans();
    const pressed = runCommand('repair.apply', { how: 'automatic' });
    const session = choose();
    expect(session.landing).toBeDefined();
    expect(store().gridState).toBe(session.pending);
    expect(store().gridState!.objects.size).toBeLessThan(objects + 90);
    expect(mapLookOnly(store())).toBe(true);
    expect(store().commandExecutor!.heldOpen()).toBe(true);
    expect((await runCommand('repair.cancel')).ok).toBe(false);
    expect((await runCommand('repair.apply', { how: 'by_hand' })).ok).toBe(false);
    expect(await exportUnrepaired({ confirmNotice: async () => true })).toBe(false);
    expect((await pressed).ok).toBe(true);
    expect(store().repairSession).toBeNull();
    expect(mapLookOnly(store())).toBe(false);
    expect(store().commandExecutor!.heldOpen()).toBe(false);
    expect(store().gridState!.objects.size).toBe(objects + 90);
    expect(store().commandExecutor!.historyDepth()).toBe(1);
    expect(ruleIds()).toEqual([]);
    store().commandExecutor!.undo();
    expect(store().gridState!.objects.size).toBe(objects);
  });

  it('[PLAN-39] lands what is left at once when the repair is ended before it has landed', async () => {
    await importSave();
    slowPlans();
    void runCommand('repair.apply', { how: 'automatic' });
    expect(choose().landing).toBeDefined();
    expect(repairAutomatically()).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    expect(store().repairSession).toBeNull();
    expect(store().gridState!.objects.size).toBe(objects + 90);
    expect(store().commandExecutor!.historyDepth()).toBe(1);
  });

  it('[PLAN-39] lands what is left before another map opens in its place, so the map that is left is whole', async () => {
    await importSave();
    slowPlans();
    void runCommand('repair.apply', { how: 'automatic' });
    const repaired = choose().pending;
    expect(choose().landing).toBeDefined();
    let leftWith = -1;
    const next = createGridState(getMapTemplate('hexia'));
    openThroughRepair(undefined, next, () => {
      leftWith = repaired.objects.size;
      store().loadMap(next, createDefaultRegistry());
    }, { kind: 'map', state: next });
    expect(leftWith).toBe(objects + 90);
    expect(store().gridState).toBe(next);
  });

  it('[PLAN-39] refuses a caller that would replace the map or write it out until the repair has landed', async () => {
    await importSave();
    slowPlans();
    const pressed = runCommand('repair.apply', { how: 'automatic' });
    expect(choose().landing).toBeDefined();
    const asked: [string, Record<string, unknown>][] = [
      ['planets.switch', { planet: 'tafa' }], ['maps.open', { map: 'any' }], ['maps.open_preset', { preset: MAP_PRESETS[0]!.id }],
      ['app.export_json', {}], ['app.export_image', {}], ['window.open', { window: 'share' }],
    ];
    for (const [id, args] of asked) expect(await runCommand(id, args)).toEqual(refuse(REPAIR_LANDING));
    expect((await pressed).ok).toBe(true);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(store().gridState!.template.id).toBe('hexia');
    expect(store().gridState!.objects.size).toBe(objects + 90);
    expect(store().modals.share).toBe(false);
  });

  it('[PLAN-39] lands what is left before a press of the player\'s opens a window that writes the map out', async () => {
    await importSave();
    slowPlans();
    const pressed = runCommand('repair.apply', { how: 'automatic' });
    expect(choose().landing).toBeDefined();
    expect((await pressAndAwait('window.open', { window: 'share', section: 'keep' })).ok).toBe(true);
    expect(store().modals.share).toBe(true);
    expect(store().repairSession).toBeNull();
    expect(store().gridState!.objects.size).toBe(objects + 90);
    expect(store().commandExecutor!.historyDepth()).toBe(1);
    expect((await pressed).ok).toBe(true);
    store().setModal('share', false);
  });

  it('[PLAN-39] lands what is left before a key opens a window that writes the map out', async () => {
    await importSave();
    slowPlans();
    const pressed = runCommand('repair.apply', { how: 'automatic' });
    expect(choose().landing).toBeDefined();
    RUN['app.export_image']({ toggleMenu: () => {} });
    expect(store().modals.share).toBe(true);
    expect(store().repairSession).toBeNull();
    expect(store().gridState!.objects.size).toBe(objects + 90);
    expect((await pressed).ok).toBe(true);
    store().setModal('share', false);
  });

  it('[PLAN-39] lands what is left before the planet window carries the build to another planet', async () => {
    // The clock stands while the plan is made, so it is made at once; from the press on every reading
    // moves it 60 ms, so each of the landing's slices lands one step and it outlasts a frame.
    let at = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => at);
    await importText(stackedSave());
    at = 1;
    vi.spyOn(performance, 'now').mockImplementation(() => (at += 60));
    const pressed = runCommand('repair.apply', { how: 'automatic' });
    const repaired = choose().pending;
    expect(choose().landing).toBeDefined();
    const carried = await new Promise<number>((resolve) => {
      changePlanet('hexia', 'carry', (end) => { resolve(end && end !== 'failed' ? end.moved.objects + end.dropped.objects : -1); });
    });
    expect((await pressed).ok).toBe(true);
    expect(carried).toBe([...repaired.objects.values()].filter((o) => !o.locked).length);
  });

  it('[PLAN-39] lands the rest of a hand repair between frames, the map taking no edit meanwhile', async () => {
    await importSave();
    repairByHand();
    const before = store().gridState!.objects.size;
    await leftBecomes(90);
    // The clock stands while the plan is made and moves 60 ms a reading once the first object has
    // landed, so the plan is made at once and the landing's first slice runs out.
    const state = store().gridState!;
    const first = hand().report.objects[0]!.object;
    let at = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => {
      const now = state.objects.get(first.id)?.position;
      if (now && (now.x !== first.position.x || now.y !== first.position.y)) at += 60;
      return at;
    });
    const rest = repairTheRest();
    expect(rest).toBeInstanceOf(Promise);
    expect(hand().landing).toBeDefined();
    expect(mapLookOnly(store())).toBe(true);
    expect(finishRepair()).toBe(false);
    expect(await rest).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    expect(hand().landing).toBeUndefined();
    expect(hand().resting).toBeUndefined();
    expect(store().gridState!.objects.size).toBe(before);
    await leftBecomes(0);
    expect(finishRepair()).toBe(true);
  });

  it('[PLAN-39] waits out a press held on the map before the rest lands, so the press taking its stroke back takes none of the repair', async () => {
    await importSave();
    repairByHand();
    const state = store().gridState!;
    const ex = store().commandExecutor!;
    const where = () => JSON.stringify(hand().report.objects.map((o) => state.objects.get(o.object.id)?.position ?? null));
    const saved = where();
    const release = ex.watchGesture(() => true);
    const rest = repairTheRest();
    expect(rest).toBeInstanceOf(Promise);
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(where()).toBe(saved);
    release();
    expect(await rest).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    expect(where()).not.toBe(saved);
  });
});

describe('a map that needs a repair, loaded with no map open', () => {
  /** Opens the fixture with no map open, its plan still being made aside; the map it opened. */
  async function openUnplanned() {
    const blob = new Blob([gunzipSync(readFileSync(FILE)).toString('utf8')], { type: 'application/json' });
    const inspection = await inspectImportFile(blob, 'hexia.json');
    if (inspection.status !== 'ready') throw new Error(`inspection ${inspection.status}`);
    const { report, state } = inspection.preview;
    useEditorStore.setState({ gridState: null });
    slowPlans();
    openThroughRepair(report, state, () => { store().loadMap(state, createDefaultRegistry()); }, { kind: 'map', state });
    expect(choose().landing).toBeDefined();
    return state;
  }

  it('[PLAN-39] is repaired whole when another map opens while its plan is being made, and the map that opens takes edits', async () => {
    const state = await openUnplanned();
    const waiting = choose().landing!;
    const next = createGridState(getMapTemplate('hexia'));
    openThroughRepair(undefined, next, () => { store().loadMap(next, createDefaultRegistry()); }, { kind: 'map', state: next });
    // The plan is waited for, not made on the calling thread.
    expect(state.objects.size).toBe(1271 - 90 + 2);
    expect(await waiting.landed).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(state.objects.size).toBe(1271 + 2);
    expect(store().gridState).toBe(next);
    expect(store().repairSession).toBeNull();
    expect(mapLookOnly(store())).toBe(false);
  });


  it('[PLAN-39] opens at once, takes no edit until its plan is made and has landed, and is not planned on the calling thread', async () => {
    const blob = new Blob([gunzipSync(readFileSync(FILE)).toString('utf8')], { type: 'application/json' });
    const inspection = await inspectImportFile(blob, 'hexia.json');
    if (inspection.status !== 'ready') throw new Error(`inspection ${inspection.status}`);
    const { report, state } = inspection.preview;
    useEditorStore.setState({ gridState: null });
    slowPlans();
    openThroughRepair(report, state, () => { store().loadMap(state, createDefaultRegistry()); }, { kind: 'map', state });
    expect(store().gridState).toBe(state);
    const session = choose();
    expect(session.landing).toBeDefined();
    expect(store().modals.landmarkRepair).toBe(false);
    expect(mapLookOnly(store())).toBe(true);
    expect(state.objects.size).toBe(1271 - 90 + 2);
    expect(await session.landing!.landed).toEqual({ moved: 90, removed: 0, unplanned: 0 });
    expect(store().repairSession).toBeNull();
    expect(state.objects.size).toBe(1271 + 2);
    expect(ruleIds()).toEqual([]);
  });

  it('[PLAN-39] waits for its plan, made aside, before a press of the player\'s opens a window that writes the map out', async () => {
    const state = await openUnplanned();
    const pressed = pressAndAwait('window.open', { window: 'share', section: 'keep' });
    expect(state.objects.size).toBe(1271 - 90 + 2);
    expect(store().modals.share).toBe(false);
    expect((await pressed).ok).toBe(true);
    expect(store().modals.share).toBe(true);
    expect(store().repairSession).toBeNull();
    expect(state.objects.size).toBe(1271 + 2);
    store().setModal('share', false);
  });

  it('[PLAN-39] waits for its plan, made aside, before a key opens a window that writes the map out', async () => {
    const state = await openUnplanned();
    const landed = choose().landing!.landed;
    RUN['app.export_image']({ toggleMenu: () => {} });
    expect(state.objects.size).toBe(1271 - 90 + 2);
    expect(store().modals.share).toBe(false);
    await landed;
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(store().modals.share).toBe(true);
    expect(store().repairSession).toBeNull();
    expect(state.objects.size).toBe(1271 + 2);
    store().setModal('share', false);
  });

  it('[PLAN-39] waits for its plan, made aside, before the planet window carries the build to another planet', async () => {
    const state = await openUnplanned();
    const carried = new Promise<number>((resolve) => {
      changePlanet('tafa', 'carry', (end) => { resolve(end && end !== 'failed' ? end.moved.objects + end.dropped.objects : -1); });
    });
    expect(state.objects.size).toBe(1271 - 90 + 2);
    expect(await carried).toBe([...state.objects.values()].filter((o) => !o.locked).length);
    expect(store().repairSession).toBeNull();
  });
});
