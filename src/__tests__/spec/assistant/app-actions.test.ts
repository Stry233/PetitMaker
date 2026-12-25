import { afterEach, beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { useEditorStore } from '../../../state/store';
import { createDefaultRegistry } from '../../../rules';
import { makeTemplate } from '../../_support/map-state';
import { agentSessionPort } from '../../../agent/exec/session-port';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { createExecutor } from '../../../agent/exec/executor';
import { buildMapContext, executeToolCall, wireSchemas, type AgentToolDeps } from '../../../agent/tools';
import { createScriptedAdapter } from '../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf, type SessionLog } from '../../../agent/core/log';
import { pendingGate } from '../../../agent/core/loop/input/gates';
import type { Oversight } from '../../../agent/core/types';
import { runJob } from '../../../agent/core/loop/loop';
import { listCommands, runCommand, type Command, type CommandEffect, type CommandInfo } from '../../../editor/commands/run';
import { translate } from '../../../i18n/context';
import { paintTerrainCommand } from '../../../core/model/command-build';
import { TerrainType } from '../../../core/model/types';

const s = () => useEditorStore.getState();

async function flush(): Promise<void> {
  for (let i = 0; i < 100; i++) await Promise.resolve();
}

const EFFECTS = ['answer', 'change', 'outward', 'destroy'] as const satisfies readonly CommandEffect[];

/** One command over the app per effect and one that changes the map, each recording that it ran. */
function probes(ran: string[]): Command[] {
  const probe = (name: string, effect: CommandEffect, target: Command['target']): Command => ({
    id: `probe.${name}`, effect, target, description: `A ${name} probe.`, labelKey: 'modal.settings_title', args: [],
    invoke: () => { ran.push(name); return 'done'; },
  });
  return [...EFFECTS.map((effect) => probe(effect, effect, 'app')), probe('map', 'change', 'map')];
}

/** The live dependencies over `commands` in the editor's place. */
function depsOver(commands: Command[]): AgentToolDeps {
  return {
    ...makeToolDeps({ vision: false, session: agentSessionPort }),
    listAppActions: () => listCommands(commands),
    runAppAction: (id, args) => runCommand(id, args, undefined, commands),
  };
}

let stop: AbortController;
beforeEach(() => {
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
  s().setRegion([], 'agent');
  stop = new AbortController();
});
afterEach(() => stop.abort());

/** Runs one job whose only call is `run_app_action` with `input`, until it settles or waits at a gate. */
async function order(deps: AgentToolDeps, oversight: Oversight, input: Record<string, unknown>): Promise<SessionLog> {
  const adapter = createScriptedAdapter([
    { events: [{ t: 'done', stop: 'tool-calls', final: [{ callId: 'c1', name: 'run_app_action', args: input, rawArgs: JSON.stringify(input) }] }] },
    { events: [{ t: 'text', delta: 'Done.' }, { t: 'done', stop: 'stop' }] },
  ]);
  const log = createLog();
  append(log, { kind: 'order', text: 'Do it', mapContext: buildMapContext(s().gridState!, [], deps) });
  void runJob(log, {
    adapter, model: 'scripted-model', system: 'system', tools: wireSchemas(), executor: createExecutor(deps),
    oversight, sameModel: true, signal: stop.signal, undoStackSize: () => deps.getExecutor().historyDepth(), sleep: async () => {},
  });
  await flush();
  return log;
}

/** What a job may ever run, as the requirements state it: a command over the app that destroys no
 *  stored work and takes nothing off the map's history (ASST-33), and of the saved maps only one
 *  that answers (ASST-34). */
const jobMayRun = (command: CommandInfo): boolean => command.target === 'app' && command.effect !== 'destroy' && !command.rewinds
  && (command.effect === 'answer' || !command.id.startsWith('maps.'));

describe('app actions and approval', () => {
  const ASKED = {
    answer: [],
    change: ['strict'],
    outward: ['strict', 'checkpoint'],
  } as const satisfies Partial<Record<CommandEffect, readonly Oversight[]>>;

  for (const level of ['answer', 'change', 'outward'] as const) {
    for (const oversight of ['strict', 'checkpoint', 'yolo'] as const) {
      const asks = (ASKED[level] as readonly Oversight[]).includes(oversight);
      spec('ASST-33', `${level === 'outward' ? 'an' : 'a'} ${level === 'answer' ? 'answering' : level} action ${asks ? 'asks first' : 'runs unasked'} under ${oversight}`, async () => {
        const ran: string[] = [];
        const log = await order(depsOver(probes(ran)), oversight, { id: `probe.${level}` });
        expect(pendingGate(log) !== undefined).toBe(asks);
        expect(ran).toEqual(asks ? [] : [level]);
      });
    }
  }

  for (const name of ['destroy', 'map'] as const) {
    spec('ASST-31', `a command that ${name === 'map' ? 'edits the map' : 'destroys stored work'} is neither listed nor run, and asks nothing`, async () => {
      const ran: string[] = [];
      const deps = depsOver(probes(ran));
      const listed = await createExecutor(deps).execute({ callId: 'l', name: 'list_app_actions', args: {} });
      expect((JSON.parse(listed.content) as { id: string }[]).map((row) => row.id)).toEqual(['probe.answer', 'probe.change', 'probe.outward']);
      const log = await order(deps, 'strict', { id: `probe.${name}` });
      expect(pendingGate(log)).toBeUndefined();
      expect(eventsOf(log).find((e) => e.kind === 'toolResult')).toMatchObject({ isError: true });
      expect(ran).toEqual([]);
    });
  }

  spec('ASST-31', 'the keyboard\'s map-editing commands are not offered: Undo is refused and the history stands', async () => {
    const deps = makeToolDeps({ vision: false, session: agentSessionPort });
    const listed = await createExecutor(deps).execute({ callId: 'l', name: 'list_app_actions', args: {} });
    const ids = (JSON.parse(listed.content) as { id: string }[]).map((row) => row.id);
    for (const id of ['history.undo', 'history.redo', 'selection.delete', 'selection.paste', 'tool.brush']) expect(ids, id).not.toContain(id);
    const depth = deps.getExecutor().historyDepth();
    const log = await order(deps, 'yolo', { id: 'history.undo' });
    expect(eventsOf(log).find((e) => e.kind === 'toolResult')).toMatchObject({ isError: true });
    expect(deps.getExecutor().historyDepth()).toBe(depth);
  });

  spec('ASST-33', 'an action the page cannot run at the moment it is asked about asks as it would when it can, so it never runs unasked', async () => {
    const ran: string[] = [];
    const base = depsOver(probes(ran));
    // The page lacks the action when the question is decided and has it by the time the call runs.
    let listed = 0;
    const deps: AgentToolDeps = {
      ...base,
      listAppActions: () => base.listAppActions!().map((row) => (row.id === 'probe.change' ? { ...row, offered: listed++ > 0 } : row)),
    };
    const log = await order(deps, 'strict', { id: 'probe.change' });
    expect(pendingGate(log)).toBeDefined();
    expect(ran).toEqual([]);
  });

  spec('ASST-79', 'an argument is one of the names the actions declare, and a name the language gives every object is none', async () => {
    const seen: Record<string, unknown>[] = [];
    const deps: AgentToolDeps = {
      ...makeToolDeps({ vision: false, session: agentSessionPort }),
      runAppAction: async (_id, args) => { seen.push(args); return { ok: true, result: 'done' }; },
    };
    const executor = createExecutor(deps);
    const nested = JSON.parse('{"__proto__": {"on": true}, "constructor": "x"}') as Record<string, unknown>;
    await executor.execute({ callId: 'p', name: 'run_app_action', args: { id: 'overlay.chunks', args: nested } });
    await executor.execute({ callId: 'q', name: 'run_app_action', args: { id: 'overlay.chunks', constructor: 'x', toString: 'y', hasOwnProperty: 'z' } });
    expect(seen).toHaveLength(2);
    // Nothing a call names becomes what the arguments inherit from: each is an argument of its own, for the command to refuse.
    expect(Object.getPrototypeOf(seen[0])).toBeNull();
    expect(seen[0]!.on).toBeUndefined();
    expect(Object.keys(seen[0]!).sort()).toEqual(['__proto__', 'constructor']);
    expect(Object.keys(seen[1]!)).toEqual([]);
  });

  spec('ASST-33', 'an id the table lacks is refused without a question, even under Strict', async () => {
    const deps = makeToolDeps({ vision: false, session: agentSessionPort });
    const log = await order(deps, 'strict', { id: 'settings.erase_everything' });
    expect(pendingGate(log)).toBeUndefined();
    expect(eventsOf(log).find((e) => e.kind === 'toolResult')).toMatchObject({ isError: true });
  });

  spec('ASST-33', 'a setting change is no edit of the map: no undo step, no job checkpoint, no write stamp', async () => {
    const deps = makeToolDeps({ vision: false, session: agentSessionPort });
    const depth = deps.getExecutor().historyDepth();
    const on = !s().showChunkBounds;
    const log = await order(deps, 'yolo', { id: 'overlay.chunks', args: { on } });
    expect(s().showChunkBounds).toBe(on);
    expect(deps.getExecutor().historyDepth()).toBe(depth);
    const events = eventsOf(log);
    expect(events.filter((e) => e.kind === 'checkpoint')).toEqual([]);
    expect(events.find((e) => e.kind === 'toolResult')).toMatchObject({ isError: false, write: false });
    expect(events.some((e) => e.kind === 'jobEnd' && e.outcome === 'done')).toBe(true);
  });

  spec('ASST-17', 'the question names the setting and its value as the interface does', async () => {
    const deps = makeToolDeps({ vision: false, session: agentSessionPort });
    for (const input of [{ id: 'overlay.grid', args: { value: 'off' } }, { id: 'overlay.grid', value: 'off' }]) {
      const log = await order(deps, 'strict', input);
      const summary = pendingGate(log)!.summary;
      expect(summary).toContain(translate('agent.verb_run_app_action'));
      expect(summary).toContain(translate('shortcut.toggle_grid'));
      expect(summary).toContain(translate('modal.settings_grid_off'));
      expect(summary).not.toMatch(/run_app_action|overlay\.grid|[{}]/);
      stop.abort();
      stop = new AbortController();
    }
  });

  spec('ASST-79', 'an argument given beside the action\'s id runs the action with it, as one nested under args does', async () => {
    const executor = createExecutor(makeToolDeps({ vision: false, session: agentSessionPort }));
    const shown = (): boolean => s().gridState!.annotations?.visible !== false;
    const beside = await executor.execute({ callId: 'a', name: 'run_app_action', args: { id: 'view.annotations', on: false } });
    expect(beside.isError, beside.content).toBe(false);
    expect(shown()).toBe(false);
    const nested = await executor.execute({ callId: 'b', name: 'run_app_action', args: { id: 'view.annotations', args: { on: true } } });
    expect(nested.isError, nested.content).toBe(false);
    expect(shown()).toBe(true);
  });

  spec('ASST-79', 'every argument of every action a job may run is declared by name beside the id, with the kinds the actions give it', async () => {
    const declared = wireSchemas().find((schema) => schema.name === 'run_app_action')!.parameters.properties as Record<string, { type: string | string[] }>;
    const lacking: string[] = [];
    for (const command of listCommands().filter(jobMayRun)) {
      for (const arg of command.args) {
        const kind = arg.kind === 'enum' ? 'string' : arg.kind;
        // A name several actions give different kinds is carried as text.
        const type = declared[arg.name]?.type ?? [];
        if (arg.name === 'id' || !(type.includes(kind) || type.includes('string'))) lacking.push(`${command.id} ${arg.name}`);
      }
    }
    expect(lacking).toEqual([]);
    expect(declared.id).toEqual({ type: 'string', description: 'The action id from list_app_actions.' });
  });

  spec('ASST-79', 'a call that fills every declared argument runs as the call that names only its own', async () => {
    const executor = createExecutor(makeToolDeps({ vision: false, session: agentSessionPort }));
    const declared = wireSchemas().find((schema) => schema.name === 'run_app_action')!.parameters.properties as Record<string, { type: string | string[] }>;
    const before = s().showLayerNumbers;
    for (const [n, filler] of [null, { boolean: false, number: 0, string: '' }].entries()) {
      const filled = Object.fromEntries(Object.entries(declared).map(([name, { type }]) => [name, filler === null ? null : filler[type[0] as 'boolean' | 'number' | 'string']]));
      const ran = await executor.execute({ callId: `f${n}`, name: 'run_app_action', args: { ...filled, id: 'view.annotations', on: n === 1 } });
      expect(ran.isError, ran.content).toBe(false);
      expect(s().gridState!.annotations?.visible !== false).toBe(n === 1);
    }
    expect(s().showLayerNumbers).toBe(before);
    const plain = await executor.execute({ callId: 'e', name: 'run_app_action', args: { id: 'app.export_image', preset: 'plain', shots: 0, index: 0 } });
    expect(plain.isError, plain.content).toBe(false);
    s().setModal('share', false);
  });

  spec('ASST-79', 'a number sent as text, under a name other actions give text, sets the number', async () => {
    const executor = createExecutor(makeToolDeps({ vision: false, session: agentSessionPort }));
    const zoom = (value: unknown) => executor.execute({ callId: 'z', name: 'run_app_action', args: { id: 'settings.interface_zoom', value } });
    const before = s().uiZoom;
    await zoom(before === 1 ? 1.25 : 1);
    const asNumber = s().uiZoom;
    expect(asNumber).not.toBe(before);
    await zoom(before);
    const asText = await zoom(before === 1 ? '1.25' : '1');
    expect(asText.isError, asText.content).toBe(false);
    expect(s().uiZoom).toBe(asNumber);
    await zoom(before);
  });

  spec('ASST-79', 'an argument the action does not take, given with a value that says something, is refused by name', async () => {
    const executor = createExecutor(makeToolDeps({ vision: false, session: agentSessionPort }));
    const refused = await executor.execute({ callId: 'r', name: 'run_app_action', args: { id: 'overlay.chunks', on: true, window: 'settings' } });
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain('window is not an argument of overlay.chunks');
    expect(s().showChunkBounds).toBe(false);
  });

  spec('ASST-31', 'the assistant lists the app actions with their effects and present values, and a helper is offered neither tool', async () => {
    const deps = makeToolDeps({ vision: false, session: agentSessionPort });
    const listed = await createExecutor(deps).execute({ callId: 'l', name: 'list_app_actions', args: {} });
    const rows = JSON.parse(listed.content) as { id: string; effect: string; current?: unknown }[];
    // A command that carries a file beside the call is an outside agent's alone (ASST-138).
    const offered = listCommands().filter((command) => command.offered && jobMayRun(command) && !command.handsFile);
    expect(rows.map((row) => row.id)).toEqual(offered.map((command) => command.id));
    for (const id of ['settings.language', 'window.open', 'app.export_image', 'camera.fit']) expect(rows.map((row) => row.id), id).toContain(id);
    // Nothing that deletes stored work, nothing that can take the map's history back, and of the saved maps nothing but reading them (ASST-34).
    for (const id of ['app.reset_local_data', 'keymap.reset', 'tour.start', 'maps.rename', 'maps.duplicate', 'maps.download', 'maps.delete']) expect(rows.map((row) => row.id), id).not.toContain(id);
    for (const id of ['maps.library', 'maps.list']) expect(rows.map((row) => row.id), id).toContain(id);
    expect(rows.find((row) => row.id === 'overlay.chunks')).toMatchObject({ effect: 'change', current: s().showChunkBounds });
    const helper = wireSchemas({ subagent: true }).map((schema) => schema.name);
    expect(helper).not.toContain('list_app_actions');
    expect(helper).not.toContain('run_app_action');
  });

  spec('ASST-31', 'an app action that takes a step off the map\'s history, whatever it declares, is reported as an error and never passed over', async () => {
    const base = makeToolDeps({ vision: false, session: agentSessionPort });
    const painted = await executeToolCall({ id: 'p', name: 'paint_terrain', input: { shape: 'rect', x1: 2, y1: 2, x2: 4, y2: 4, terrain: 'water', elevation: 0 } }, base);
    expect(painted.isError, painted.content).toBe(false);
    const quiet: Command = {
      id: 'probe.quiet', effect: 'change', target: 'app', description: 'A probe that leaves the map alone.', labelKey: 'modal.settings_title', args: [],
      invoke: () => 'done',
    };
    const rewinding: Command = { ...quiet, id: 'probe.rewinding', invoke: () => { base.getExecutor().undo(); return 'done'; } };
    const deps = { ...depsOver([quiet, rewinding]), takenBack: new Map() };
    const kept = await executeToolCall({ id: 'q', name: 'run_app_action', input: { id: 'probe.quiet' } }, deps);
    expect(kept.isError, kept.content).toBe(false);
    const lost = await executeToolCall({ id: 'r', name: 'run_app_action', input: { id: 'probe.rewinding' } }, deps);
    expect(lost.isError).toBe(true);
    expect(lost.content).toContain('probe.rewinding took 1 step off the map\'s history');
    // The step it took off is back for the next two: one that adds a step, one that tries an edit and takes it back, which only changes what can be redone.
    base.getExecutor().redo();
    const paint = (x: number) => paintTerrainCommand([{ x, y: 20 }], TerrainType.Water, 0);
    const adding: Command = { ...quiet, id: 'probe.adding', invoke: () => { base.getExecutor().execute(paint(20)); return 'done'; } };
    const redoing: Command = { ...quiet, id: 'probe.redoing', invoke: () => { base.getExecutor().execute(paint(21)); base.getExecutor().undo(); return 'done'; } };
    const more = { ...depsOver([quiet, adding, redoing]), takenBack: new Map() };
    const added = await executeToolCall({ id: 's', name: 'run_app_action', input: { id: 'probe.adding' } }, more);
    expect(added.isError).toBe(true);
    expect(added.content).toContain('probe.adding added 1 step to the map\'s history');
    base.getExecutor().undo();
    expect(base.getExecutor().canRedo()).toBe(true);
    const emptied = await executeToolCall({ id: 't', name: 'run_app_action', input: { id: 'probe.redoing' } }, more);
    expect(emptied.isError).toBe(true);
    expect(emptied.content).toContain('probe.redoing changed what the map\'s history can redo');
    expect((await executeToolCall({ id: 'u', name: 'run_app_action', input: { id: 'probe.quiet' } }, more)).isError).toBe(false);
  });

  spec('ASST-31', 'an export is prepared and left for the user: the window opens and the result says it waits for them', async () => {
    const deps = makeToolDeps({ vision: false, session: agentSessionPort });
    const result = await createExecutor(deps).execute({ callId: 'e', name: 'run_app_action', args: { id: 'app.export_image', args: { preset: 'plain' } } });
    expect(result.isError).toBe(false);
    expect(result.content).toMatch(/confirm/);
    expect(s().modals.share).toBe(true);
    s().setModal('share', false);
  });

  spec('ASST-31', 'a window opens and closes, and What\'s this is set on and off rather than switched', async () => {
    const executor = createExecutor(makeToolDeps({ vision: false, session: agentSessionPort }));
    const act = (id: string, args: Record<string, unknown>) => executor.execute({ callId: id, name: 'run_app_action', args: { id, args } });
    await act('window.open', { window: 'settings' });
    expect(s().modals.settings).toBe(true);
    expect((await act('window.close', { window: 'settings' })).isError).toBe(false);
    expect(s().modals.settings).toBe(false);
    for (const on of [true, true, false, false]) {
      await act('app.whats_this', { on });
      expect(s().whatsThis).toBe(on);
    }
  });
});
