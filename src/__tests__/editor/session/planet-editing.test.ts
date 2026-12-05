// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MAP_LIST } from '../../../config/maps';
import { runCommand } from '../../../editor/commands/run';
import { PLANET_NAME_MAX } from '../../../io/save/planet-codec';
import { useEditorStore } from '../../../state/store';
import { newMap } from '../../../editor/operations/map';
import { editorPort } from '../../../editor/session/context';
import { host } from '../../../editor/host/host';
import { readRestorableAutosave } from '../../../io/storage/autosave';
import { AUTOSAVE_DEBOUNCE_MS } from '../../../io/storage/facts';
import { autosave } from '../../../editor/session/autosave';
import { listPlanets, savePlanet, settlePlanetName, shownAs } from '../../../io/storage/planet-library';
import { defaultPlanetName, shownPlanetName } from '../../../editor/session/planet-names';
import { PREFS } from '../../../platform/storage/prefs';
import { CommandType, TerrainType, type MacroCoord } from '../../../core/model/types';
import { CellZone, type GroundZone } from '../../../core/game/zones';
import { finishPlanetEditing, sessionPlanetName, startPlanetEditing as start, stopPlanetEditing, whenAssistantJobRuns } from '../../../editor/session/planet-editing';
import { planetFixture } from '../../_support/planet';

const review = vi.hoisted(() => ({ refused: new Set<string>() }));
vi.mock('../../../pipelines/moderation/text/reviewer', async (original) => ({
  ...(await original<typeof import('../../../pipelines/moderation/text/reviewer')>()),
  reviewText: vi.fn(async (parts: readonly { text: string }[]) => ({ allowed: !parts.some((p) => review.refused.has(p.text)) })),
}));

const store = () => useEditorStore.getState();
const startPlanetEditing = (source: Parameters<typeof start>[0]): boolean => start(source, false);

function paint(cells: MacroCoord[], ground = true): void {
  store().commandExecutor!.execute(ground
    ? { type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation: 0, ground: CellZone.Grass }
    : { type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation: 1 });
}

function paintGround(cells: MacroCoord[], ground: GroundZone): void {
  store().commandExecutor!.execute({ type: CommandType.PaintTerrain, cells, terrainType: TerrainType.Mountain, elevation: 0, ground });
}

function rect(x0: number, y0: number, w: number, h: number): MacroCoord[] {
  const cells: MacroCoord[] = [];
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) cells.push({ x, y });
  return cells;
}

function island(): MacroCoord[] {
  const cells: MacroCoord[] = [];
  for (let y = 100; y < 140; y++) for (let x = 100; x < 150; x++) cells.push({ x, y });
  return cells;
}

describe('planet editing', () => {
  beforeEach(() => { localStorage.clear(); newMap(editorPort, 'hexia'); });
  afterEach(() => { stopPlanetEditing({ discard: true }); host.camera.takeQueued(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('a failed entry resumes autosave over the parked map', () => {
    const grid = store().gridState!;
    const original = store().setPlanetMaterial;
    useEditorStore.setState({ setPlanetMaterial: () => { throw new Error('install'); } });
    try {
      expect(() => startPlanetEditing(null)).toThrow('install');
    } finally {
      useEditorStore.setState({ setPlanetMaterial: original });
    }
    expect(store().planetSession).toBeNull();
    expect(store().gridState).toBe(grid);
    expect(autosave.isSuspended()).toBe(false);
  });

  it('a save pending at entry is flushed with the parked map', () => {
    vi.useFakeTimers();
    paint([{ x: 80, y: 40 }], false);
    const grid = store().gridState!;
    autosave.schedule(grid);
    expect(localStorage.getItem(PREFS.autosave.key)).toBeNull();
    startPlanetEditing(null);
    expect(autosave.isSuspended()).toBe(true);
    const flushed = localStorage.getItem(PREFS.autosave.key);
    expect(flushed).not.toBeNull();
    expect(readRestorableAutosave()!.state.template.id).toBe(grid.template.id);
    expect(readRestorableAutosave()!.state.cells[40]![80]!.terrain?.elevation).toBe(1);

    paint(island());
    autosave.schedule(store().gridState!);
    vi.advanceTimersByTime(AUTOSAVE_DEBOUNCE_MS * 2);
    expect(localStorage.getItem(PREFS.autosave.key)).toBe(flushed);

    stopPlanetEditing({ discard: true });
    expect(autosave.isSuspended()).toBe(false);
    expect(store().gridState).toBe(grid);
  });

  it('resumes autosave when entering fails', () => {
    vi.spyOn(host.camera, 'get2d').mockImplementation(() => { throw new Error('no view'); });
    expect(() => startPlanetEditing(null)).toThrow('no view');
    expect(store().planetSession).toBeNull();
    expect(autosave.isSuspended()).toBe(false);
  });

  it('resumes autosave when leaving fails', () => {
    startPlanetEditing(null);
    vi.spyOn(store(), 'restoreParkedEditor').mockImplementation(() => { throw new Error('broken'); });
    expect(() => stopPlanetEditing({ discard: true })).toThrow('broken');
    expect(autosave.isSuspended()).toBe(false);
    vi.restoreAllMocks();
    stopPlanetEditing({ discard: true });
  });

  it('[PLAN-18] leaving a session with edits keeps it unless told to discard', () => {
    const grid = store().gridState;
    startPlanetEditing(null);
    expect(stopPlanetEditing()).toBe(true);
    expect(store().gridState).toBe(grid);

    startPlanetEditing(null);
    paint(island());
    const canvas = store().gridState;
    expect(stopPlanetEditing()).toBe(false);
    expect(store().planetSession).not.toBeNull();
    expect(store().gridState).toBe(canvas);
    expect(autosave.isSuspended()).toBe(true);
    expect(stopPlanetEditing({ discard: true })).toBe(true);
    expect(store().planetSession).toBeNull();
    expect(store().gridState).toBe(grid);
  });

  it('[PLAN-18] a planet read from a recording is not left unsaved without the discard word', () => {
    startPlanetEditing({ template: planetFixture(), review: { cells: [], landmark: false } });
    expect(stopPlanetEditing()).toBe(false);
    expect(store().planetSession).not.toBeNull();
  });

  it('[PLAN-09, PLAN-17] finish saves the cropped planet and leaves the map untouched', () => {
    const grid = store().gridState;
    const executor = store().commandExecutor;
    startPlanetEditing(null);
    paint(island());
    const r = finishPlanetEditing('Bay', false);
    expect(r.ok).toBe(true);
    const planets = listPlanets();
    expect(planets).toHaveLength(1);
    expect(planets[0]!.name).toBe('Bay');
    expect(planets[0]!.template.width % 16).toBe(0);
    expect(planets[0]!.template.id.startsWith('custom-')).toBe(true);
    if (r.ok) expect(r.entry.entryId).toBe(planets[0]!.entryId);
    expect(store().gridState).toBe(grid);
    expect(store().commandExecutor).toBe(executor);
    expect(store().planetSession).toBeNull();
    expect(autosave.isSuspended()).toBe(false);
  });

  it('[PLAN-17] finish replaces the planet being edited, or adds a copy', () => {
    const saved = savePlanet('Bay', planetFixture());
    if (!saved.ok) throw new Error('fixture save failed');
    startPlanetEditing(saved.entry);
    paint(island());
    expect(finishPlanetEditing('Cove', false).ok).toBe(true);
    expect(listPlanets().map((e) => [e.entryId, e.name])).toEqual([[saved.entry.entryId, 'Cove']]);

    startPlanetEditing(listPlanets()[0]!);
    expect(finishPlanetEditing('Cove copy', true).ok).toBe(true);
    expect(listPlanets().map((e) => e.name)).toEqual(['Cove', 'Cove copy']);
  });

  it('[PLAN-17] finish refuses a planet with no ground and stays in the session', () => {
    startPlanetEditing(null);
    expect(finishPlanetEditing('Bay', false)).toEqual({ ok: false, reason: 'empty' });
    expect(store().planetSession).not.toBeNull();
    expect(autosave.isSuspended()).toBe(true);
  });

  it('[PLAN-22] keeps an unchecked name through a save under its default name, and shows it once the check approves', () => {
    const saved = savePlanet('Harbour', planetFixture(), { nameReviewed: false });
    if (!saved.ok) throw new Error('fixture save failed');
    const fallback = defaultPlanetName('en', 0);
    startPlanetEditing(shownAs(saved.entry, fallback));
    expect(store().planetSession).toMatchObject({ entryId: saved.entry.entryId, name: 'Harbour', nameReviewed: false });
    expect(sessionPlanetName()).toBe(fallback);
    paint(island());
    expect(finishPlanetEditing(fallback, false).ok).toBe(true);
    expect(listPlanets().map((e) => [e.entryId, e.name, e.nameReviewed])).toEqual([[saved.entry.entryId, 'Harbour', false]]);
    expect(settlePlanetName(saved.entry.entryId, 'Harbour', null)).toBe(true);
    expect(shownPlanetName(listPlanets()[0]!.template, 'en')).toBe('Harbour');
  });

  it('[PLAN-22] shows an unchecked name in the session once the check approves it, and saves a typed name as checked', () => {
    const saved = savePlanet('Harbour', planetFixture(), { nameReviewed: false });
    if (!saved.ok) throw new Error('fixture save failed');
    startPlanetEditing(saved.entry);
    expect(store().gridState!.template.name.en).toBe('');
    settlePlanetName(saved.entry.entryId, 'Harbour', null);
    expect(sessionPlanetName()).toBe('Harbour');
    expect(finishPlanetEditing('Cove', false).ok).toBe(true);
    expect(listPlanets().map((e) => [e.name, e.nameReviewed])).toEqual([['Cove', true]]);
  });

  it('keeps the sand painted under the rim through Done and reopening', () => {
    startPlanetEditing(null);
    paint(rect(100, 100, 20, 20));
    // A one-cell sand ring against the grass lies wholly under the rim.
    const ring = rect(99, 99, 22, 22).filter(({ x, y }) => x === 99 || x === 120 || y === 99 || y === 120);
    paintGround(ring, CellZone.Beach);
    // A rim over sea with sand beyond it on the right.
    paint(rect(100, 125, 20, 3));
    paintGround(rect(100, 129, 20, 1), CellZone.Beach);
    expect(finishPlanetEditing('Bay', false).ok).toBe(true);

    startPlanetEditing(listPlanets()[0]!);
    const cells = store().gridState!.cells;
    const gy = cells.findIndex((row) => row.some((c) => c.zone === CellZone.Grass));
    const gx = cells[gy]!.findIndex((c) => c.zone === CellZone.Grass);
    const erase = (cells: MacroCoord[]) => store().commandExecutor!.execute({ type: CommandType.EraseTerrain, cells, ground: CellZone.Void });
    erase(rect(gx, gy, 1, 20));
    expect(store().gridState!.cells[gy + 10]![gx - 1]!.zone).toBe(CellZone.Beach);
    erase(rect(gx, gy + 27, 20, 1));
    expect(store().gridState!.cells[gy + 28]![gx + 10]!.zone).toBe(CellZone.Void);
    expect(store().gridState!.cells[gy + 29]![gx + 10]!.zone).toBe(CellZone.Beach);
  });

  it('[PLAN-17] a save the library cannot hold keeps the session open', () => {
    startPlanetEditing(null);
    paint(island());
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(finishPlanetEditing('Bay', false)).toEqual({ ok: false, reason: 'quota' });
    expect(store().planetSession).not.toBeNull();
    expect(autosave.isSuspended()).toBe(true);
  });
});

describe('the planet editor by command', () => {
  let harbour: string;
  const ran = async (id: string, args: Record<string, unknown> = {}): Promise<void> => {
    expect(await runCommand(id, args), `${id} ${JSON.stringify(args)}`).toMatchObject({ ok: true });
  };
  const refused = async (id: string, args: Record<string, unknown> = {}): Promise<void> => {
    expect(await runCommand(id, args), `${id} ${JSON.stringify(args)}`).toMatchObject({ ok: false });
  };

  beforeEach(() => {
    localStorage.clear();
    review.refused.clear();
    newMap(editorPort, MAP_LIST[0]!.id);
    const made = savePlanet('Harbour', planetFixture(), { nameReviewed: true });
    if (!made.ok) throw new Error('fixture save failed');
    harbour = made.entry.entryId;
    store().setTourRunning(false);
    store().setModal('newProject', true);
  });
  afterEach(() => {
    stopPlanetEditing({ discard: true });
    host.camera.takeQueued();
    store().setModal('newProject', false);
  });

  it('[PLAN-09] planet.edit opens a saved planet or a new one and closes Change planet, as Edit shape and New planet do', async () => {
    const map = store().gridState;
    await ran('planet.edit', { planet: harbour });
    expect(store().planetSession).toMatchObject({ entryId: harbour, name: 'Harbour' });
    expect(store().modals.newProject).toBe(false);
    await ran('planet.leave');
    expect(store().gridState).toBe(map);
    expect(store().modals.newProject, 'leaving comes back to Change planet').toBe(true);

    await ran('planet.edit');
    expect(store().planetSession).toMatchObject({ entryId: null });
  });

  it('[PLAN-09] planet.edit opens nothing for a built-in or unknown planet, over the welcome tips, an assistant job or a planet already open', async () => {
    const map = store().gridState;
    await refused('planet.edit', { planet: MAP_LIST[1]!.id });
    await refused('planet.edit', { planet: 'no-such-planet' });
    store().setTourRunning(true);
    await refused('planet.edit');
    store().setTourRunning(false);
    const release = whenAssistantJobRuns(() => true);
    await refused('planet.edit', { planet: harbour });
    release();
    expect(store().planetSession).toBeNull();
    expect(store().gridState).toBe(map);
    expect(store().modals.newProject, 'a refusal leaves the window standing').toBe(true);

    await ran('planet.edit');
    const canvas = store().gridState;
    await refused('planet.edit', { planet: harbour });
    expect(store().gridState).toBe(canvas);
  });

  it('[PLAN-17, PLAN-22] planet.finish saves nothing under a blank, overlong or refused name and keeps the planet open', async () => {
    review.refused.add('Refused planet');
    await ran('planet.edit');
    paint(island());
    const canvas = store().gridState;
    await refused('planet.finish', { name: '   ' });
    await refused('planet.finish', { name: 'x'.repeat(PLANET_NAME_MAX + 1) });
    await refused('planet.finish', { name: 'Refused planet' });
    expect(store().planetSession).not.toBeNull();
    expect(store().gridState).toBe(canvas);
    expect(listPlanets().map((e) => [e.name, e.nameReviewed])).toEqual([['Harbour', true]]);
  });
});
