/**
 * A rule that throws part-way through a tool's stroke leaves the map and the undo stack as they were
 * before that stroke; a Smart Build landing that throws rolls back, and the tool keeps working.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CommandExecutor } from '../../core/commands/command-executor';
import type { NoticeTone } from '../../tools/pointer/runtime/types';
import {
  buildMacroRun, type MacroBuild, type MacroId, type MacroOffThread, type MacroOpts,
} from '../../tools/macros';
import { CellZone } from '../../core/game/zones';
import { __resetCurveSession, getCurveSession } from '../_support/curve-session';
import { CommandType, type Command, type GridState, type PlacedObject } from '../../core/model/types';
import { createDefaultRegistry } from '../../rules/index';
import { deleteGroup } from '../../tools/objects/group-actions';
import { ObjectPlacerTool } from '../../tools/pointer/objects/object-placer';
import { MacroTool } from '../../tools/pointer/macros/macro-tool';
import { HEADLESS_OVERLAY, type HostedToolContext } from '../../tools/pointer/runtime/host';
import { makeState, makeExecutor } from '../_support/map-state';
import { makeToolCtx, objectsByCatalog } from '../_support/tool-ctx';
import { cell, point } from '../_support/grid';

/** A live map whose pre-command rules include one that throws whenever `throws` says so. */
function world(throws: (cmd: Command, state: GridState) => boolean, size = 20) {
  const state = makeState(size, size);
  const registry = createDefaultRegistry();
  registry.register({
    id: 'T-THROW', description: 'A rule this test registers.', phase: 'pre-command', appliesTo: [CommandType.PlaceObject, CommandType.RemoveObject],
    validate: (cmd, s) => { if (throws(cmd, s)) throw new Error('rule fault'); return []; },
  });
  const executor = makeExecutor(state, registry);
  return { state, executor };
}

const house = (id: string, x: number, y: number): PlacedObject => ({ id, catalogId: 'building-cabin', position: { x, y }, rotation: 0, elevation: 0 });

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('a throwing rule', () => {
  it('restores every member of a group delete and adds no undo entry', () => {
    const { state, executor } = world((cmd) => cmd.type === CommandType.RemoveObject && cmd.objectId === 'b');
    state.objects.set('a', house('a', 4, 4));
    state.objects.set('b', house('b', 8, 4));
    expect(() => deleteGroup(executor, state, ['a', 'b'])).toThrow('rule fault');
    expect([...state.objects.keys()].sort()).toEqual(['a', 'b']);
    expect(executor.historyDepth()).toBe(0);
  });

  it('brings back the road the placer stripped when the placement throws', () => {
    let placements = 0;
    const { state, executor } = world((cmd) => cmd.type === CommandType.PlaceObject && cmd.object.catalogId === 'other-medium-trading-rack' && ++placements === 2);
    state.objects.set('road', { id: 'road', catalogId: 'path-overgrown-dirt', position: { x: 5, y: 5 }, rotation: 0, elevation: 0 });
    const ctx = makeToolCtx(state, executor, 1, { armedItem: 'other-medium-trading-rack' });
    expect(() => new ObjectPlacerTool().onPointerDown(cell({ x: 5, y: 5 }), point({ x: 5, y: 5 }), ctx)).toThrow('rule fault');
    expect(placements, 'the probe passed and the placement threw').toBe(2);
    expect(objectsByCatalog(state, 'path-overgrown-dirt')).toHaveLength(1);
    expect(objectsByCatalog(state, 'other-medium-trading-rack')).toHaveLength(0);
    expect(executor.historyDepth()).toBe(0);
  });

  it('ends a planting spray at the faulted burst, keeps the earlier bursts as one step and stops the clock', () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let armed = false;
    let live: GridState | null = null;
    const { state, executor } = world((cmd, s) => armed && s === live && cmd.type === CommandType.PlaceObject, 40);
    live = state;
    const ctx: HostedToolContext = makeToolCtx(state, executor, undefined, {
      armedMacro: 'patch-tree',
      overlay: { ...HEADLESS_OVERLAY, showGhost: vi.fn(), clearGhost: vi.fn() },
    });
    const tool = new MacroTool();
    tool.onActivate();

    tool.onPointerDown(cell({ x: 10, y: 10 }), point({ x: 10, y: 10 }), ctx);
    const planted = state.objects.size;
    expect(planted).toBeGreaterThan(0);
    armed = true;
    vi.advanceTimersByTime(400);
    expect(console.error).toHaveBeenCalledTimes(1);
    armed = false;
    vi.advanceTimersByTime(2000);
    tool.onPointerMove(cell({ x: 20, y: 20 }), point({ x: 20, y: 20 }), ctx);
    tool.onPointerUp(cell({ x: 20, y: 20 }), point({ x: 20, y: 20 }), ctx);
    expect(state.objects.size, 'nothing planted after the fault').toBe(planted);
    expect(executor.historyDepth()).toBe(1);
    executor.undo();
    expect(state.objects.size).toBe(0);
  });
});

const SIZE = 40;
const SHORE = 3;

/** The live editor the runner builds against, set per test. */
let liveMap: { state: GridState; executor: CommandExecutor } | null = null;
/** Builds asked for and not yet answered, in order. */
let waiting: (() => void)[] = [];
/** Every toast the tool posted, in order. */
let toasts: { text: string; type: NoticeTone }[] = [];
const notify = (text: string, type: NoticeTone): void => { toasts.push({ text, type }); };
let errorSpy: ReturnType<typeof vi.spyOn>;

/** The off-thread runner every test's macro context carries: it builds when `flush` answers. */
const offThread: MacroOffThread = {
  preview: null,
  build: (state: GridState, id: MacroId, opts: MacroOpts): Promise<MacroBuild | null> => new Promise((resolve) => {
    waiting.push(() => {
      const executor = liveMap!.executor;
      resolve(buildMacroRun({ state, executor, registry: executor.getRegistry() }, id, opts));
    });
  }),
};

/** Answer every build the tool asks for until it stops asking, then let its queue settle. The
 *  request itself arrives a microtask late, so a synchronous sweep of `waiting` would find it
 *  empty. */
async function flush(): Promise<void> {
  for (let round = 0; round < 8; round++) {
    await new Promise((r) => { setTimeout(r, 0); });
    const answer = waiting;
    waiting = [];
    for (const a of answer) a();
  }
  await new Promise((r) => { setTimeout(r, 0); });
}

/** An open, flat, buildable map with a sea border. */
function makeMap(): { state: GridState; executor: CommandExecutor } {
  const state = makeState(SIZE, SIZE);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (x < SHORE || y < SHORE || x >= SIZE - SHORE || y >= SIZE - SHORE) state.cells[y]![x]!.zone = CellZone.Void;
    }
  }
  const executor = makeExecutor(state);
  return { state, executor };
}

/**
 * The live executor with its stroke commit, bare or through a transaction, throwing for the first `faults` landings: a rule or
 * executor fault, the one thing `landMacroRun` rethrows rather than reporting. Everything else
 * delegates, so the rollback it performs on the way out is the real one.
 */
function faulty(real: CommandExecutor, faults: { left: number }): CommandExecutor {
  return new Proxy(real, {
    get(target, prop) {
      if (prop === 'commitStroke' && faults.left > 0) {
        return (): never => { faults.left -= 1; throw new Error('commit fault'); };
      }
      if (prop === 'transaction') {
        const open: CommandExecutor['transaction'] = (opts, body) => target.transaction(opts, (tx) => body({
          ...tx,
          commit: (o) => {
            if (faults.left > 0) { faults.left -= 1; throw new Error('commit fault'); }
            return tx.commit(o);
          },
        }));
        return open;
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as CommandExecutor;
}

/** How much terrain stands on the map: what a raise adds and a rollback takes back. */
const raised = (state: GridState): number =>
  state.cells.flat().filter((c) => c.terrain !== null).length;

describe('a macro landing that throws', () => {
  beforeEach(() => {
    waiting = [];
    toasts = [];
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { errorSpy.mockRestore(); liveMap = null; __resetCurveSession(); });

  it('leaves the map alone, says the press built nothing, and lets the next press build', async () => {
    const { state, executor } = makeMap();
    liveMap = { state, executor };
    const faults = { left: 1 };
    const ctx = makeToolCtx(state, executor, 1, {
      armedMacro: 'raise', notify,
      macroContext: { state, executor: faulty(executor, faults), registry: executor.getRegistry(), offThread },
    });
    const tool = new MacroTool();
    tool.onActivate();

    tool.onPointerDown(cell({ x: 20, y: 20 }), point({ x: 20, y: 20 }), ctx);
    tool.onPointerUp(cell({ x: 24, y: 24 }), point({ x: 24, y: 24 }), ctx);
    await flush();

    expect(faults.left, 'the fault was reached').toBe(0);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(raised(state), 'the faulted landing took its own work back').toBe(0);

    tool.onPointerDown(cell({ x: 20, y: 20 }), point({ x: 20, y: 20 }), ctx);
    tool.onPointerUp(cell({ x: 24, y: 24 }), point({ x: 24, y: 24 }), ctx);
    await flush();

    expect(raised(state), 'the next press still builds').toBeGreaterThan(0);
    expect(toasts.map((t) => t.text), 'the press that built nothing is reported').toContain('smart.terrain_blocked');
  });

  it('lets a held planting whose burst faulted settle, and keeps planting after it', async () => {
    const { state, executor } = makeMap();
    liveMap = { state, executor };
    const faults = { left: 1 };
    const ctx = makeToolCtx(state, executor, 1, {
      armedMacro: 'patch-tree', notify,
      macroContext: { state, executor: faulty(executor, faults), registry: executor.getRegistry(), offThread },
    });
    const tool = new MacroTool();
    tool.onActivate();

    // The hold's one burst faults, and the release is waiting on it: without the burst's own
    // bookkeeping the hold never settles and the clock, which sprays only at zero, never fires again.
    tool.onPointerDown(cell({ x: 20, y: 20 }), point({ x: 20, y: 20 }), ctx);
    tool.onPointerUp(cell({ x: 20, y: 20 }), point({ x: 20, y: 20 }), ctx);
    await flush();

    expect(faults.left).toBe(0);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(state.objects.size, 'the faulted burst planted nothing').toBe(0);
    expect(toasts.map((t) => t.text), 'a hold that grew nothing is reported once').toEqual(['smart.empty']);

    tool.onPointerDown(cell({ x: 12, y: 12 }), point({ x: 12, y: 12 }), ctx);
    tool.onPointerUp(cell({ x: 12, y: 12 }), point({ x: 12, y: 12 }), ctx);
    await flush();

    expect(state.objects.size, 'the next hold plants').toBeGreaterThan(0);
  });

  it('opens no marks over a route that was never laid, and the next link still lays', async () => {
    const { state, executor } = makeMap();
    liveMap = { state, executor };
    const faults = { left: 1 };
    const ctx = makeToolCtx(state, executor, 1, {
      armedMacro: 'road-link', notify,
      macroContext: { state, executor: faulty(executor, faults), registry: executor.getRegistry(), offThread },
    });
    const tool = new MacroTool();
    tool.onActivate();

    tool.onPointerDown(cell({ x: 10, y: 10 }), point({ x: 10, y: 10 }), ctx);
    tool.onPointerUp(cell({ x: 30, y: 10 }), point({ x: 30, y: 10 }), ctx);
    await flush();

    expect(faults.left).toBe(0);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(state.objects.size, 'the faulted commit paved nothing').toBe(0);
    expect(getCurveSession(), 'and nothing offers to nudge a route the map does not have').toBeNull();
    expect(toasts.map((t) => t.text), 'the commit reports its own refusal').toContain('smart.empty_link');

    tool.onPointerDown(cell({ x: 10, y: 20 }), point({ x: 10, y: 20 }), ctx);
    tool.onPointerUp(cell({ x: 30, y: 20 }), point({ x: 30, y: 20 }), ctx);
    await flush();

    expect(state.objects.size, 'the next link lays').toBeGreaterThan(0);
    expect(getCurveSession(), 'with its own marks standing').not.toBeNull();
  });
});
