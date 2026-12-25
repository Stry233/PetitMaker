import { afterEach, beforeAll, describe, it, expect, vi } from 'vitest';
import { EventBus } from '../../../core/commands/event-bus';
import { createDefaultRegistry } from '../../../rules';
import type { EditorEvents } from '../../../state/editing/events';
import { makeState } from '../../_support/map-state';
import type { AgentToolDeps } from '../../../agent/tools';
import { createExecutor } from '../../../agent/exec/executor';
import type { DelegateOpts } from '../../../agent/exec/hand-over';
import { jobLoopDeps } from '../../../agent/exec/job-deps';
import { wireSchemas } from '../../../agent/tools';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import { loadScriptEngine, reachWait } from '../../_support/agent/script-engine';
import { append, createLog, eventsOf } from '../../../agent/core/log';
import type { SessionLog } from '../../../agent/core/log';
import { answerGate } from '../../../agent/core/loop/input/gates';
import { runJob, type LoopDeps } from '../../../agent/core/loop/loop';
import { deriveView } from '../../../agent/core/view/project-view';
import { retainedWrite } from '../../../agent/core/tool-result';
import { SUBAGENT_MAX_TURNS } from '../../../agent/core/loop/job/governor';
import { helperOf, helperView, type HelperSource } from '../../../agent/core/view/helper-view';
import type { HelperView } from '../../../agent/panel';
import { deserializeLog, serializeLog } from '../../../agent/session/log-codec';
import { helperInterrupted, helperResult, type HelperReport } from '../../../agent/core/loop/request/nudges';
import { executeToolCall, TOOL_FACTS } from '../../../agent/tools';
import { jobFootprint } from '../../../agent/tools/geometry';
import { describeToolSubject } from '../../../agent/tools/describe';
import { toolVerbKey } from '../../../agent/tools/labels';
import { translate } from '../../../i18n/context';
import type { SessionEvent, StreamEvent, Oversight } from '../../../agent/core/types';
import { createExecutor as createCommandExecutor } from '../../../state/executor';
import { SKILLS } from '../../../agent/skills';
import { buildSystemPrompt, districtSystemPrompt, helperSystemPrompt } from '../../../agent/prompts';
import { SKILL_TOKENS, TOOL_LIMITS } from '../../../agent/tools/defaults';
import { TOOL_NAMES } from '../../../agent/tools/names';
import { regionTokens } from '../../../agent/tools/reading/serialize';
import { fillTokens } from '../../../core/base/text';

/** Drains the microtask queue: scripted turns resolve through promise chains alone (no timers), so
 *  fifty `await`s run a child job up to its next blocking wait (an open gate). A script's kit work
 *  yields to timers, so a case that runs one waits with `reachWait`. */
async function flush(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

function textTurn(text: string): ScriptedTurn {
  return { events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] };
}
function toolTurn(calls: { callId: string; name: string; args?: Record<string, unknown> }[]): ScriptedTurn {
  return {
    events: [{
      t: 'done', stop: 'tool-calls',
      final: calls.map((c) => ({ callId: c.callId, name: c.name, args: c.args, rawArgs: JSON.stringify(c.args ?? {}) })),
    }],
  };
}

function setup(region: { x: number; y: number }[] = []) {
  const state = makeState(20, 20);
  const bus = new EventBus<EditorEvents>();
  const exec = createCommandExecutor(state, createDefaultRegistry(), bus);
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => region };
  return { state, exec, deps };
}

/** A minimal valid brief over the whole test map, with any field replaced. */
function brief(over: Record<string, unknown> = {}): Record<string, unknown> {
  return { label: 'hill', x1: 0, y1: 0, x2: 19, y2: 19, goal: 'raise a hill', ...over };
}

const WHOLE = { x1: 0, y1: 0, x2: 19, y2: 19 };

/** A skill's body as load_skill fills it from the skill source. */
const skillText = (name: string): string => fillTokens(SKILLS[name]!.body, SKILL_TOKENS).trim();

/** The text of a request's first message. */
const firstText = (messages: readonly { role: string; text?: string }[]): string => messages[0]?.text ?? '';

/** The result text of a helper whose run the harness measured as `fields`. */
function resultOf(fields: Partial<HelperReport> & Pick<HelperReport, 'status' | 'report'>): string {
  return helperResult({ label: 'hill', bounds: WHOLE, landed: 0, refused: 0, objects: 0, terrain: 0, ...fields });
}

/** A helper raising the ground under a rectangle one level, as a drawing. */
const paint = (callId: string, x1: number, y1: number, x2: number, y2: number) =>
  ({ callId, name: 'draw_area', args: { x: x1, y: y1, reads_as: 'a hill', rows: Array.from({ length: y2 - y1 + 1 }, () => '1'.repeat(x2 - x1 + 1)) } });

const mountainAt = (state: ReturnType<typeof makeState>, x: number, y: number): boolean => state.cells[y]![x]!.terrain !== null;

/** How many cells inside `b` rest on terrain, wholly or in part: a cell rests on the ground from its own index to the next. */
function terrainIn(state: ReturnType<typeof makeState>, b: { x1: number; y1: number; x2: number; y2: number }): number {
  const raised = (x: number, y: number): boolean => Boolean(state.cells[y]?.[x]?.terrain);
  let n = 0;
  for (let y = b.y1; y <= b.y2; y++) for (let x = b.x1; x <= b.x2; x++) {
    if (raised(x, y) || raised(x + 1, y) || raised(x, y + 1) || raised(x + 1, y + 1)) n++;
  }
  return n;
}

/** A `DelegateOpts` wired to a fresh parent log + a supplied scripted child adapter. */
function makeDelegate(
  turns: ScriptedTurn[],
  opts: { oversight?: Oversight; parentLog?: SessionLog; signal?: AbortSignal; capabilities?: DelegateOpts['capabilities'] } = {},
): DelegateOpts & { adapter: ReturnType<typeof createScriptedAdapter> } {
  const adapter = createScriptedAdapter(turns);
  return {
    adapter,
    model: 'scripted-model',
    ...(opts.capabilities ? { capabilities: opts.capabilities } : {}),
    system: 'you are a helper',
    oversight: opts.oversight ?? 'yolo',
    signal: opts.signal ?? new AbortController().signal,
    log: opts.parentLog ?? createLog(),
  };
}

/** A parent job's `LoopDeps` on the real executor, so `delegate_task` reaches the scripted child
 *  adapter through `opts.delegate` as the runner wires it live. */
function parentDeps(
  deps: AgentToolDeps, parentTurns: ScriptedTurn[], delegate: DelegateOpts,
): LoopDeps & { adapter: ReturnType<typeof createScriptedAdapter> } {
  const adapter = createScriptedAdapter(parentTurns);
  return {
    adapter,
    model: 'scripted-model',
    system: 'you are the lead',
    tools: wireSchemas(),
    executor: createExecutor(deps, { delegate }),
    oversight: 'yolo',
    sameModel: true,
    signal: new AbortController().signal,
    undoStackSize: () => deps.getExecutor().historyDepth(),
  };
}

beforeAll(loadScriptEngine);

describe('exec/executor: delegate_task', () => {
  it('runs a child job and returns its report inside the harness result', async () => {
    const { deps } = setup();
    // A child that tried no edit is asked nothing more: its first close is the report the parent receives.
    const delegate = makeDelegate([
      textTurn('Nothing was built: the plot at (2,2) already carries a house.'),
    ]);
    const executor = createExecutor(deps, { delegate });

    const r = await executor.execute({ callId: 'd1', name: 'delegate_task', args: brief({ goal: 'build a small house at (2,2)' }) });

    expect(r.isError).toBe(false);
    expect(r.content).toBe(resultOf({ status: 'done', report: 'Nothing was built: the plot at (2,2) already carries a house.' }));
    expect(delegate.adapter.requests).toHaveLength(1);
    // The child sees a fresh order carrying the map context, never the parent's own conversation.
    const req = delegate.adapter.requests[0];
    expect(JSON.stringify(req?.messages)).toContain('build a small house at (2,2)');
  });

  it("the helper's order carries every field of the brief", async () => {
    const { deps } = setup();
    const delegate = makeDelegate([textTurn('Nothing to do.'), textTurn('Nothing to do.')]);
    const executor = createExecutor(deps, { delegate });

    await executor.execute({
      callId: 'd0', name: 'delegate_task',
      args: brief({
        label: 'north grove', x1: 3, y1: 4, x2: 9, y2: 12, goal: 'an oak grove around a clearing',
        include: ['six oaks', 'a bench'], preserve: ['the stone path'], interfaces: 'path enters at (3,8), ground level 1',
        skills: ['furnishing'], done: ['the clearing is reachable'],
      }),
    });

    const order = JSON.stringify(delegate.adapter.requests[0]?.messages);
    for (const said of [
      'north grove', '(3,4)-(9,12)', 'an oak grove around a clearing', 'six oaks', 'a bench', 'the stone path',
      'path enters at (3,8), ground level 1', 'the clearing is reachable',
    ]) expect(order, said).toContain(said);
    expect(delegate.adapter.requests[0]!.system).toContain(skillText('furnishing'));
  });

  it("a helper's first request already holds the skills its brief names and the reading of its bounds", async () => {
    const { state, deps } = setup();
    const delegate = makeDelegate([textTurn('Nothing to do.'), textTurn('Nothing to do.')]);
    await createExecutor(deps, { delegate }).execute({
      callId: 'd0', name: 'delegate_task', args: brief({ x1: 3, y1: 4, x2: 9, y2: 12, skills: ['furnishing', 'terrain-shaping'] }),
    });

    const first = delegate.adapter.requests[0]!;
    for (const name of ['furnishing', 'terrain-shaping']) {
      expect(first.system.split(skillText(name)), name).toHaveLength(2);
    }
    // A skill that sets a place out its own way is given only where the brief names it.
    expect(first.system).not.toContain(skillText('layout-patterns'));
    // The bounds as inspect_region reads them, inside the quoted map context.
    expect(firstText(first.messages)).toContain(JSON.stringify(regionTokens(state, { x1: 3, y1: 4, x2: 9, y2: 12 })).slice(1, -1));
    expect(firstText(first.messages)).toContain('read the map again only where an edit changed it');
  });

  it('a helper and a district lead build a place by the method the lead builds one by', () => {
    const lead = buildSystemPrompt(createDefaultRegistry());
    const method = 'The building run of a place is the whole design in one script.';
    expect(lead.split(method)).toHaveLength(2);
    for (const role of [helperSystemPrompt(lead), districtSystemPrompt(lead)]) {
      expect(role.split(method)).toHaveLength(2);
      // The rest of the lead's workflow reaches past what either is offered.
      expect(role).not.toContain('## Operate the app');
    }
  });

  it("a district lead's first request holds its skills and a summary of bounds too wide for one reading", async () => {
    const state = makeState(80, 60);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const delegate = makeDelegate([textTurn('Nothing to do.'), textTurn('Nothing to do.'), textTurn('Nothing to do.')]);
    await createExecutor(deps, { delegate }).execute({
      callId: 'd0', name: 'delegate_task', args: brief({ label: 'north', x1: 4, y1: 4, x2: 64, y2: 40, goal: 'a district of courts' }),
    });

    const first = delegate.adapter.requests[0]!;
    for (const name of ['plan-on-map', 'figure-landscape']) expect(first.system, name).toContain(skillText(name));
    const text = firstText(first.messages);
    expect(text).toContain('pieces of ground by land level');
    expect(text).toContain('North edge');
    expect(text).toContain('read the map again only where an edit changed it');
  });

  it('refuses a skill name no skill has, before any child job runs', async () => {
    const { deps } = setup();
    const delegate = makeDelegate([textTurn('unused')]);
    const r = await createExecutor(deps, { delegate }).execute({ callId: 'd0', name: 'delegate_task', args: brief({ skills: ['no-such-skill'] }) });
    expect(r.isError).toBe(true);
    expect(delegate.adapter.requests).toHaveLength(0);
  });

  it("the child's write lands ONE undo step on the shared executor, and detail sums its counts", async () => {
    const { exec, deps } = setup();
    const before = exec.historyDepth();
    const delegate = makeDelegate([toolTurn([paint('c1', 2, 2, 4, 4)]), textTurn('Painted the hill.')]);
    const executor = createExecutor(deps, { delegate });

    const r = await executor.execute({ callId: 'd2', name: 'delegate_task', args: brief() });

    expect(r.isError).toBe(false);
    expect(exec.historyDepth()).toBe(before + 1); // one stroke group, on the same executor
    expect(r.detail?.cells).toBeGreaterThan(0);
  });

  it('[ASST-30] refuses a helper write outside its bounds and lands one inside', async () => {
    const { state, deps } = setup();
    const delegate = makeDelegate([
      toolTurn([paint('out', 10, 10, 11, 11)]),
      toolTurn([paint('in', 3, 3, 4, 4)]),
      textTurn('Built inside the bounds.'),
    ]);

    const r = await createExecutor(deps, { delegate }).execute({ callId: 'd', name: 'delegate_task', args: brief({ x1: 2, y1: 2, x2: 6, y2: 6 }) });

    expect(mountainAt(state, 10, 10)).toBe(false);
    expect(mountainAt(state, 3, 3)).toBe(true);
    expect(r.detail?.childOps).toEqual([
      { name: 'draw_area', status: 'error' },
      { name: 'draw_area', status: 'ok' },
    ]);
    // Its map context names the bounds as its selection.
    expect(JSON.stringify(delegate.adapter.requests[0]?.messages)).toContain('25 cells in bbox (2,2)-(6,6)');
  });

  it("[ASST-30] cuts the brief's rectangle to the region the user painted", async () => {
    const painted = Array.from({ length: 100 }, (_, i) => ({ x: i % 10, y: Math.floor(i / 10) }));
    const { state, deps } = setup(painted);
    const delegate = makeDelegate([
      toolTurn([paint('unpainted', 12, 12, 12, 12)]),
      toolTurn([paint('outside-brief', 2, 2, 2, 2)]),
      toolTurn([paint('in', 6, 6, 6, 6)]),
      textTurn('Built inside the painted region.'),
    ]);

    await createExecutor(deps, { delegate }).execute({ callId: 'd', name: 'delegate_task', args: brief({ x1: 5, y1: 5, x2: 15, y2: 15 }) });

    // (12,12) is inside the brief's rectangle and outside what the user painted.
    expect(mountainAt(state, 12, 12)).toBe(false);
    // (2,2) is painted by the user and outside the brief's rectangle.
    expect(mountainAt(state, 2, 2)).toBe(false);
    expect(mountainAt(state, 6, 6)).toBe(true);
    expect(JSON.stringify(delegate.adapter.requests[0]?.messages)).toContain('25 cells in bbox (5,5)-(9,9)');
  });

  it('[ASST-30] refuses bounds that miss the painted region or the map without a model request', async () => {
    const painted = Array.from({ length: 100 }, (_, i) => ({ x: i % 10, y: Math.floor(i / 10) }));
    for (const [region, args] of [
      [painted, brief({ x1: 12, y1: 12, x2: 15, y2: 15 })],
      [[], brief({ x1: 40, y1: 40, x2: 50, y2: 50 })],
    ] as const) {
      const { exec, deps } = setup([...region]);
      const delegate = makeDelegate([toolTurn([paint('c', 13, 13, 13, 13)]), textTurn('unused')]);
      const r = await createExecutor(deps, { delegate }).execute({ callId: 'd', name: 'delegate_task', args });
      expect(r.isError).toBe(true);
      expect(delegate.adapter.requests).toHaveLength(0);
      expect(exec.historyDepth()).toBe(0);
    }
  });

  it("[ASST-30] a helper cannot undo: neither the lead's work nor a step of its own", async () => {
    const { state, exec, deps } = setup();
    const lead = paint('lead', 2, 2, 2, 2);
    await executeToolCall({ id: lead.callId, name: lead.name, input: lead.args }, deps);
    const before = exec.historyDepth();
    const delegate = makeDelegate([
      toolTurn([{ callId: 'u1', name: 'undo', args: { steps: 5 } }]),
      toolTurn([paint('own', 8, 8, 8, 8)]),
      toolTurn([{ callId: 'u2', name: 'undo', args: { steps: 5 } }]),
      textTurn('Raised one cell.'),
      textTurn('Raised one cell.'),
    ]);

    await createExecutor(deps, { delegate }).execute({ callId: 'd', name: 'delegate_task', args: brief() });

    expect(mountainAt(state, 2, 2)).toBe(true);
    expect(mountainAt(state, 8, 8)).toBe(true);
    expect(exec.historyDepth()).toBe(before + 1);
  });

  it('a helper has no undo or redo: a step undone before it started stays undone, and its own step stands', async () => {
    const { state, exec, deps } = setup();
    for (const step of [paint('kept', 2, 2, 2, 2), paint('taken-back', 12, 12, 12, 12)]) {
      await executeToolCall({ id: step.callId, name: step.name, input: step.args }, deps);
    }
    exec.undoEdit();
    const delegate = makeDelegate([
      toolTurn([{ callId: 'r1', name: 'redo', args: { steps: 5 } }]),
      toolTurn([paint('own', 8, 8, 8, 8)]),
      toolTurn([{ callId: 'u1', name: 'undo', args: { steps: 1 } }]),
      toolTurn([{ callId: 'r2', name: 'redo', args: { steps: 5 } }]),
      textTurn('Built one hill.'),
      textTurn('Built one hill.'),
    ]);

    await createExecutor(deps, { delegate }).execute({ callId: 'd', name: 'delegate_task', args: brief() });

    expect(mountainAt(state, 12, 12)).toBe(false);
    expect(mountainAt(state, 8, 8)).toBe(true);
    expect(mountainAt(state, 2, 2)).toBe(true);
  });

  it('caps depth at 1: a scripted child calling delegate_task itself gets the unknown-tool error', async () => {
    const { deps } = setup();
    // A zero-write close after the refusal earns the child's delivery nudge; the close after it is
    // the report the parent receives.
    const delegate = makeDelegate([
      toolTurn([{ callId: 'c1', name: 'delegate_task', args: brief({ label: 'nested' }) }]),
      textTurn('Nested delegation was refused; reporting back.'),
      textTurn('Nothing could be delegated from here, so nothing was built.'),
    ]);
    const executor = createExecutor(deps, { delegate });

    const r = await executor.execute({ callId: 'd3', name: 'delegate_task', args: brief() });

    expect(r.isError).toBe(false);
    // The refused nested call is a write call that did not land.
    expect(r.content).toBe(resultOf({ status: 'partial', refused: 1, report: 'Nothing could be delegated from here, so nothing was built.' }));
    expect(delegate.adapter.requests).toHaveLength(3); // the child continued past the erroring call
    expect(JSON.stringify(delegate.adapter.requests[1]?.messages)).toContain('Unknown tool');
  });

  it("a parent-strict oversight gates the child's write through the mirrored parent gate", async () => {
    const { exec, deps } = setup();
    const before = exec.historyDepth();
    const parentLog = createLog();
    const delegate = makeDelegate(
      [toolTurn([paint('c1', 2, 2, 3, 3)]), textTurn('Painted after approval.')],
      { oversight: 'strict', parentLog },
    );
    const executor = createExecutor(deps, { delegate });

    const resultPromise = executor.execute({ callId: 'd4', name: 'delegate_task', args: brief() });
    await flush();

    // The child's gate asks land on a log nobody sees; only the mirrored copy on the parent log can
    // be answered.
    const mirrored = eventsOf(parentLog).find(
      (e): e is Extract<SessionEvent, { kind: 'gateAsked' }> => e.kind === 'gateAsked',
    );
    expect(mirrored).toBeDefined();
    expect(mirrored?.summary).toContain(translate(toolVerbKey('draw_area')));
    expect(exec.historyDepth()).toBe(before); // nothing has run yet: still waiting on the gate

    answerGate(parentLog, mirrored!.gateId, 'allow');
    await flush();

    const r = await resultPromise;
    expect(r.isError).toBe(false);
    expect(exec.historyDepth()).toBe(before + 1);
  });

  it("[ASST-16] under Checkpoint an approved hand-over covers the helper's wide calls in its area, which ask nothing", async () => {
    const { deps } = setup();
    const parentLog = createLog();
    const delegate = makeDelegate(
      [toolTurn([{ callId: 'c1', name: 'clear_area', args: { x1: 2, y1: 2, x2: 4, y2: 4 } }]), textTurn('Cleared the plot.'), textTurn('Cleared the plot.')],
      { oversight: 'checkpoint', parentLog },
    );
    const loopDeps = { ...parentDeps(deps, [toolTurn([{ callId: 'd', name: 'delegate_task', args: brief() }]), textTurn('Done.'), textTurn('Done.')], delegate), oversight: 'checkpoint' as const };
    append(parentLog, { kind: 'order', text: 'clear the plot', mapContext: '' });
    const asked = () => eventsOf(parentLog).filter((e): e is Extract<SessionEvent, { kind: 'gateAsked' }> => e.kind === 'gateAsked');

    const job = runJob(parentLog, loopDeps);
    await flush();
    expect(asked()).toHaveLength(1);
    answerGate(parentLog, asked()[0]!.gateId, 'allow');
    await flush();
    expect(asked()).toHaveLength(1);

    expect(await job).toBe('done');
    const cleared = eventsOf(parentLog).find((e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult' && e.callId === 'd');
    expect(cleared?.detail?.childOps).toEqual([{ name: 'clear_area', status: 'ok' }]);
  });

  it("[ASST-77] under Strict an edit inside a helper's script asks through the lead's question, as the helper's own edit does", async () => {
    const { exec, deps } = setup();
    const before = exec.historyDepth();
    const parentLog = createLog();
    const hillScript = `tools.draw_area(${JSON.stringify(paint('x', 2, 2, 3, 3).args)});`;
    const delegate = makeDelegate(
      [toolTurn([{ callId: 'c1', name: 'run_script', args: { code: hillScript } }]), textTurn('Painted after approval.')],
      { oversight: 'strict', parentLog },
    );
    const executor = createExecutor(deps, { delegate });

    const resultPromise = executor.execute({ callId: 'd4', name: 'delegate_task', args: brief() });
    await reachWait(parentLog, resultPromise);
    const mirrored = eventsOf(parentLog).find((e): e is Extract<SessionEvent, { kind: 'gateAsked' }> => e.kind === 'gateAsked');
    expect(mirrored?.summary).toContain(translate(toolVerbKey('draw_area')));
    expect(exec.historyDepth()).toBe(before);

    answerGate(parentLog, mirrored!.gateId, 'allow');
    await flush();
    expect((await resultPromise).isError).toBe(false);
    expect(exec.historyDepth()).toBe(before + 1);
  });

  it("[ASST-16] under Checkpoint an approved hand-over covers a clearing inside the helper's script, which asks nothing", async () => {
    const { deps } = setup();
    const parentLog = createLog();
    const delegate = makeDelegate(
      [toolTurn([{ callId: 'c1', name: 'run_script', args: { code: 'tools.clear_area({ x1: 2, y1: 2, x2: 4, y2: 4 });' } }]), textTurn('Cleared the plot.'), textTurn('Cleared the plot.')],
      { oversight: 'checkpoint', parentLog },
    );
    const loopDeps = { ...parentDeps(deps, [toolTurn([{ callId: 'd', name: 'delegate_task', args: brief() }]), textTurn('Done.'), textTurn('Done.')], delegate), oversight: 'checkpoint' as const };
    append(parentLog, { kind: 'order', text: 'clear the plot', mapContext: '' });
    const asked = () => eventsOf(parentLog).filter((e): e is Extract<SessionEvent, { kind: 'gateAsked' }> => e.kind === 'gateAsked');

    const job = runJob(parentLog, loopDeps);
    await reachWait(parentLog, job);
    expect(asked()).toHaveLength(1);
    const handOver = asked()[0]!.gateId;
    answerGate(parentLog, handOver, 'allow');
    // The script's clearing runs on a later turn of the event loop: the job ends, or a second question stands.
    await reachWait(parentLog, job, handOver);
    expect(asked()).toHaveLength(1);
    expect(await job).toBe('done');
  });

  it("[ASST-16] under Checkpoint a district lead's plan stands without a question of its own", async () => {
    const state = makeState(110, 60);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const parentLog = createLog();
    const delegate = makeDelegate(
      [
        toolTurn([{ callId: 'p1', name: 'update_plan', args: { stages: [{ label: 'Ground' }, { label: 'Places' }] } }]),
        textTurn('The district is planned.'), textTurn('The district is planned.'),
      ],
      { oversight: 'checkpoint', parentLog },
    );
    const result = createExecutor(deps, { delegate }).execute({
      callId: 'd9', name: 'delegate_task', args: brief({ label: 'north', x1: 4, y1: 4, x2: 64, y2: 40, goal: 'a district of courts' }),
    });
    await flush();
    expect(eventsOf(parentLog).some((e) => e.kind === 'gateAsked')).toBe(false);
    const r = await result;
    expect(r.detail?.childOps).toEqual([{ name: 'update_plan', status: 'ok' }]);
  });

  it('aborting the parent signal mid-child ends the child and the result reads failed', async () => {
    const { deps } = setup();
    const controller = new AbortController();
    const turns: ScriptedTurn[] = [
      // Aborting before the first event makes the scripted adapter end the turn `stop: 'aborted'`,
      // as a real cancellation mid-stream does.
      () => { controller.abort(); return [{ t: 'text', delta: 'never seen' }, { t: 'done', stop: 'stop' }]; },
    ];
    const delegate = makeDelegate(turns, { signal: controller.signal });
    const executor = createExecutor(deps, { delegate });

    const r = await executor.execute({ callId: 'd5', name: 'delegate_task', args: brief() });

    expect(r.isError).toBe(true);
    expect(r.content.split('\n')).toContain('Status: failed');
  });

  it('a brief with neither goal nor label, or without bounds, is refused before any child job runs', async () => {
    const { deps } = setup();
    const delegate = makeDelegate([textTurn('unused')]);
    const executor = createExecutor(deps, { delegate });
    const { x1: _x1, ...noCorner } = brief();

    for (const args of [brief({ goal: '   ', label: '' }), noCorner, { task: 'raise a hill' }]) {
      const r = await executor.execute({ callId: 'd6', name: 'delegate_task', args });
      expect(r.isError).toBe(true);
    }
    expect(delegate.adapter.requests).toHaveLength(0);
  });

  it('[ASST-30] a job whose region is one district or less briefs no helpers; a job over a larger area does', async () => {
    const state = makeState(120, 100);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    let region: { x: number; y: number }[] = [];
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => region };
    const wiring = (log: SessionLog) => ({
      toolDeps: deps, adapter: createScriptedAdapter([]), model: 'scripted-model', system: 'you are the lead',
      oversight: () => 'yolo' as const, signal: new AbortController().signal, log,
    });
    const offered = (d: LoopDeps): boolean => d.tools.some((t) => t.name === 'delegate_task');
    expect(offered(jobLoopDeps(wiring(createLog())))).toBe(true);
    for (let y = 10; y <= 60; y++) for (let x = 20; x <= 85; x++) region.push({ x, y });
    const district = jobLoopDeps(wiring(createLog()));
    expect(offered(district)).toBe(false);
    const r = await district.executor.execute({ callId: 's1', name: 'delegate_task', args: brief({ x1: 20, y1: 10, x2: 40, y2: 30 }) });
    expect(r.isError).toBe(true);
    region = [];
    for (let y = 0; y <= 90; y++) for (let x = 0; x <= 110; x++) region.push({ x, y });
    expect(offered(jobLoopDeps(wiring(createLog())))).toBe(true);
  });

  it('a brief over an area larger than a district is refused before any child job runs', async () => {
    const state = makeState(120, 60);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const delegate = makeDelegate([textTurn('unused')]);
    const r = await createExecutor(deps, { delegate }).execute({ callId: 'd8', name: 'delegate_task', args: brief({ x1: 4, y1: 4, x2: 94, y2: 30 }) });
    expect(r.isError).toBe(true);
    expect(r.content).toContain('91 by 27');
    expect(delegate.adapter.requests).toHaveLength(0);
  });

  it('[ASST-30] a brief for an area larger than one place runs a district lead, which builds its places itself and briefs no one', async () => {
    const state = makeState(80, 60);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const delegate = makeDelegate([
      toolTurn([{ callId: 'p1', name: 'delegate_task', args: brief({ label: 'court', x1: 10, y1: 10, x2: 30, y2: 30, goal: 'a raised court' }) }]),
      toolTurn([paint('h1', 12, 12, 14, 14)]),
      textTurn('The district is built: one raised court.'),
    ]);
    const r = await createExecutor(deps, { delegate }).execute({
      callId: 'd9', name: 'delegate_task', args: brief({ label: 'north', x1: 4, y1: 4, x2: 64, y2: 40, goal: 'a district of courts' }),
    });
    expect(r.isError, r.content).toBe(false);
    expect(mountainAt(state, 13, 13)).toBe(true);
    expect(delegate.adapter.requests).toHaveLength(3);
    expect(JSON.stringify(delegate.adapter.requests[0]!.messages)).toContain('District brief: north');
    expect(delegate.adapter.requests[0]!.system).toContain('plan-on-map');
    expect(delegate.adapter.requests[0]!.tools.map((t) => t.name)).not.toContain('delegate_task');
    expect(JSON.stringify(delegate.adapter.requests[1]!.messages)).not.toContain('Helper brief');
  });

  it('[ASST-30] a job briefs more than four helpers over its rounds, and a brief past its total is refused before any child job runs', async () => {
    const { deps } = setup();
    const delegate = makeDelegate(Array.from({ length: TOOL_LIMITS.helpersPerJob + 2 }, () => textTurn('Done.')));
    const executor = createExecutor(deps, { delegate });
    expect(TOOL_LIMITS.helpersPerJob).toBeGreaterThan(TOOL_LIMITS.helpersAtOnce);
    for (let i = 0; i < TOOL_LIMITS.helpersPerJob; i++) {
      const r = await executor.execute({ callId: `q${i}`, name: 'delegate_task', args: brief({ label: `p${i}`, x1: i, y1: 0, x2: i, y2: 3 }) });
      expect(r.isError, r.content).toBe(false);
    }
    const asked = delegate.adapter.requests.length;
    const over = await executor.execute({ callId: 'over', name: 'delegate_task', args: brief({ label: 'over', x1: 16, y1: 0, x2: 19, y2: 3 }) });
    expect(over.isError).toBe(true);
    expect(over.content).toMatch(/build the rest yourself/);
    expect(delegate.adapter.requests).toHaveLength(asked);
  });

  it('[ASST-30] a brief that starts no helper uses none of the briefs a job has', async () => {
    const { deps } = setup();
    const delegate = makeDelegate([textTurn('Done.')]);
    const executor = createExecutor(deps, { delegate });
    for (let i = 0; i < TOOL_LIMITS.helpersPerJob + 1; i++) {
      const blank = await executor.execute({ callId: `blank${i}`, name: 'delegate_task', args: brief({ goal: '', label: '' }) });
      expect(blank.isError).toBe(true);
      expect(blank.content).not.toMatch(/build the rest yourself/);
    }
    const whole = await executor.execute({ callId: 'whole', name: 'delegate_task', args: brief() });
    expect(whole.isError, whole.content).toBe(false);
    expect(delegate.adapter.requests).toHaveLength(1);
  });

  it('[ASST-30] at most four helpers work at a time: a fifth briefed beside them is told to come again, and the same brief runs in the next turn', async () => {
    const state = makeState(40, 20);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const parentLog = createLog();
    const delegate = makeDelegate(Array.from({ length: 8 }, () => textTurn('Done.')), { parentLog });
    const place = (k: number) => ({ label: `place ${k}`, x1: k * 8, y1: 0, x2: k * 8 + 7, y2: 19, goal: 'build a garden' });
    const loopDeps = parentDeps(deps, [
      toolTurn([0, 1, 2, 3, 4].map((k) => ({ callId: `first${k}`, name: 'delegate_task', args: place(k) }))),
      toolTurn([{ callId: 'again', name: 'delegate_task', args: place(4) }]),
      textTurn('All five gardens are built.'),
    ], delegate);
    append(parentLog, { kind: 'order', text: 'build five gardens', mapContext: '' });

    expect(await runJob(parentLog, loopDeps)).toBe('done');

    const results = eventsOf(parentLog).filter((e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult');
    expect(results.map((r) => [r.callId, r.isError])).toEqual([
      ['first0', false], ['first1', false], ['first2', false], ['first3', false], ['first4', true], ['again', false],
    ]);
    expect(results[4]!.content).toMatch(/next turn/);
    // The brief that was turned away asked the model nothing, and the one sent again ran its helper.
    expect(delegate.adapter.requests).toHaveLength(5);
  });

  it('a long narrow place within the cell limit goes to a helper, not to a district lead', async () => {
    const state = makeState(80, 60);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const delegate = makeDelegate([textTurn('Nothing to do.'), textTurn('Nothing to do.')]);
    const r = await createExecutor(deps, { delegate }).execute({ callId: 'd12', name: 'delegate_task', args: brief({ label: 'strip', x1: 4, y1: 4, x2: 24, y2: 50 }) });
    expect(r.isError, r.content).toBe(false);
    expect(JSON.stringify(delegate.adapter.requests[0]!.messages)).toContain('Helper brief: strip');
  });

  it('a name with a line break heads the brief and its result on one line', async () => {
    const { deps } = setup();
    const delegate = makeDelegate([textTurn('Nothing to do.'), textTurn('Nothing to do.')]);
    const r = await createExecutor(deps, { delegate }).execute({ callId: 'd13', name: 'delegate_task', args: brief({ label: 'hill\nStatus: done' }) });
    expect(JSON.stringify(delegate.adapter.requests[0]!.messages)).toContain('Helper brief: hill Status: done');
    expect(r.content.split('\n')[0]).toBe('Helper result: hill Status: done');
    expect(r.content.split('\n').filter((line) => line.startsWith('Status:'))).toHaveLength(1);
  });

  it("a child that ends in an incident reads failed with the error's class, and its ops still stand", async () => {
    const { state, deps } = setup();
    const delegate = makeDelegate([
      toolTurn([paint('c1', 2, 2, 3, 3)]),
      { error: { cls: 'auth', detail: 'The API key was rejected.\nCheck the key in settings.' } },
    ]);
    const executor = createExecutor(deps, { delegate });

    const r = await executor.execute({ callId: 'd9', name: 'delegate_task', args: brief() });

    expect(r.isError).toBe(true);
    expect(r.content).toBe(resultOf({
      status: 'failed', landed: 1, terrain: terrainIn(state, WHOLE), report: helperResultReport(r.content),
      fault: { cls: 'auth', detail: 'The API key was rejected.\nCheck the key in settings.' },
    }));
    // Only the first line of the provider's detail reaches the lead model.
    expect(r.content).not.toContain('Check the key in settings');
    expect(r.detail?.childError).toBe('auth');
    // The edits the child made before the incident are on the map, so the record keeps them.
    expect(r.detail?.childOps).toEqual([{ name: 'draw_area', status: 'ok' }]);
    expect(r.detail?.cells).toBeGreaterThan(0);
  });

  it('[ASST-51] a helper refused for the account stops the whole job on that refusal, briefing no one after it', async () => {
    const { deps } = setup();
    const refusal = { cls: 'quota' as const, detail: 'Insufficient Balance', status: 402 };
    const delegate = makeDelegate([{ error: refusal }, textTurn('Nothing to do.')]);
    const parentLog = createLog();
    const loopDeps = parentDeps(deps, [
      toolTurn([{ callId: 'q1', name: 'delegate_task', args: brief() }]),
      toolTurn([{ callId: 'q2', name: 'delegate_task', args: brief({ label: 'pond' }) }]),
      textTurn('Done.'),
    ], { ...delegate, log: parentLog });
    append(parentLog, { kind: 'order', text: 'build a village', mapContext: '' });

    const outcome = await runJob(parentLog, loopDeps);

    expect(outcome).toBe('incident');
    // The lead asks nothing more and briefs no second helper: the same account would refuse them too.
    expect(loopDeps.adapter.requests).toHaveLength(1);
    expect(delegate.adapter.requests).toHaveLength(1);
    const incident = eventsOf(parentLog).find((e) => e.kind === 'incident');
    expect(incident?.kind === 'incident' && incident.error.cls).toBe('quota');
  });

  it('keeps a successful child edit visible when another child stroke rolls back', async () => {
    const { state, deps } = setup();
    const delegate = makeDelegate([
      toolTurn([
        { callId: 'hill', name: 'draw_area', args: { x: 2, y: 2, reads_as: 'a hill', rows: ['1'] } },
        { callId: 'pool', name: 'draw_area', args: { x: 10, y: 10, reads_as: 'a pool', rows: ['w'], legend: ['w=water 1'] } },
      ]),
      textTurn('The hill remains. The pool could not be contained.'),
    ]);
    const result = await createExecutor(deps, { delegate }).execute({ callId: 'mixed', name: 'delegate_task', args: brief() });
    // One cell named is the four pieces of ground it rests on.
    expect(result.detail).toMatchObject({ cells: 4, reverted: true, partialRevert: true });
    expect(retainedWrite({ ...result, write: true })).toBe(true);
    expect(state.cells[2]![2]!.terrain?.elevation).toBe(1);
    expect(state.cells[10]![10]!.terrain).toBeNull();
  });

  it('[ASST-55] a hand-over a job left unstarted at its turn allowance is made when the job is continued, after a reload too', async () => {
    const { deps } = setup();
    const parentLog = createLog();
    const delegate = makeDelegate([textTurn('The hill is raised.')], { parentLog });
    const loopDeps = parentDeps(deps, [textTurn('The helper raised the hill. Anything else?')], delegate);

    append(parentLog, { kind: 'order', text: 'build a village', mapContext: '' });
    append(parentLog, {
      kind: 'assistant', stop: 'tool-calls',
      parts: [{ kind: 'tool', callId: 'd11', name: 'delegate_task', input: brief(), argsDone: true }],
    });
    append(parentLog, { kind: 'jobEnd', outcome: 'capped', undoIndex: 0 });
    expect(deriveView(parentLog).jobs[0]!.ops.map((op) => op.status), 'not started, and still owed').toEqual(['owed']);
    append(parentLog, { kind: 'resumed' });

    expect(await runJob(parentLog, loopDeps)).toBe('done');
    expect(delegate.adapter.requests.length, 'the helper is briefed').toBeGreaterThan(0);
    const result = eventsOf(parentLog).find(
      (e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult' && e.callId === 'd11',
    );
    expect(result?.content).not.toContain('interrupted');
  });

  it('a delegate_task left unresolved by a reload is never re-executed: the resume synthesizes a refusal', async () => {
    const { deps } = setup();
    const parentLog = createLog();
    const delegate = makeDelegate([textTurn('the child must never run')], { parentLog });
    const loopDeps = parentDeps(deps, [textTurn('Understood; I will look at the map first.')], delegate);

    append(parentLog, { kind: 'order', text: 'build a village', mapContext: '' });
    append(parentLog, {
      kind: 'assistant', stop: 'tool-calls',
      parts: [{ kind: 'tool', callId: 'd10', name: 'delegate_task', input: brief(), argsDone: true }],
    });
    append(parentLog, { kind: 'paused' });
    append(parentLog, { kind: 'resumed' });

    const outcome = await runJob(parentLog, loopDeps);

    expect(outcome).toBe('done');
    expect(delegate.adapter.requests).toHaveLength(0); // the child never ran a second time
    const result = eventsOf(parentLog).find(
      (e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult' && e.callId === 'd10',
    );
    expect(result?.isError).toBe(true);
    expect(result?.content).toBe(helperInterrupted());
    // A call that will never run is never put in front of the user for approval either.
    expect(eventsOf(parentLog).some((e) => e.kind === 'gateAsked')).toBe(false);
  });

  it('the reload guard is resume-only: a first-run delegate_task executes as normal', async () => {
    const { deps } = setup();
    const parentLog = createLog();
    const delegate = makeDelegate([
      textTurn('Helper report: the village already stood; nothing needed building.'),
    ], { parentLog });
    const loopDeps = parentDeps(deps, [
      toolTurn([{ callId: 'd11', name: 'delegate_task', args: brief() }]),
      textTurn('The helper is done.'),
    ], delegate);
    append(parentLog, { kind: 'order', text: 'build a village', mapContext: '' });

    const outcome = await runJob(parentLog, loopDeps);

    expect(outcome).toBe('done');
    expect(delegate.adapter.requests).toHaveLength(1);
    const result = eventsOf(parentLog).find(
      (e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult' && e.callId === 'd11',
    );
    expect(result?.isError).toBe(false);
    expect(result?.content).toBe(resultOf({ status: 'done', report: 'Helper report: the village already stood; nothing needed building.' }));
  });

  it('a job that has briefed its helpers is told so in words that name no tool it is not offered', async () => {
    const { deps } = setup();
    const executor = createExecutor(deps, { delegate: makeDelegate([]) });
    for (let k = 0; k < TOOL_LIMITS.helpersPerJob; k++) {
      expect((await executor.execute({ callId: `d${k}`, name: 'delegate_task', args: brief() })).isError).toBe(false);
    }
    const refused = await executor.execute({ callId: 'over', name: 'delegate_task', args: brief() });

    expect(refused.isError).toBe(true);
    const offered = new Set(wireSchemas().map((tool) => tool.name));
    expect(TOOL_NAMES.filter((name) => !offered.has(name) && refused.content.includes(name))).toEqual([]);
  });

  it('with no opts.delegate, delegate_task is an unknown tool', async () => {
    const { deps } = setup();
    const executor = createExecutor(deps);
    const r = await executor.execute({ callId: 'd7', name: 'delegate_task', args: brief() });
    expect(r.isError).toBe(true);
    expect(r.content).toBe('Unknown tool "delegate_task".');
  });
});

/** The helper's closing words as a result carries them: everything after its `Report:` line opens. */
function helperResultReport(content: string): string {
  return content.slice(content.indexOf('\nReport: ') + '\nReport: '.length);
}

describe('exec/executor: what the lead model reads of a helper', () => {
  const BOUNDS = { x1: 2, y1: 2, x2: 8, y2: 8 };

  /** Runs a lead job that hands `BOUNDS` to a helper scripted with `childTurns`, and returns what
   *  the lead's next request carried and the helper's result event. */
  async function handOver(childTurns: ScriptedTurn[]) {
    const { state, deps } = setup();
    const parentLog = createLog();
    const delegate = makeDelegate(childTurns, { parentLog });
    const loopDeps = parentDeps(deps, [
      toolTurn([{ callId: 'd', name: 'delegate_task', args: brief(BOUNDS) }]),
      textTurn('The region is handed over.'),
      textTurn('The region is handed over.'),
    ], delegate);
    append(parentLog, { kind: 'order', text: 'build a village', mapContext: '' });
    await runJob(parentLog, loopDeps);
    const result = eventsOf(parentLog).find(
      (e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult' && e.callId === 'd',
    );
    return { state, result, next: JSON.stringify(loopDeps.adapter.requests[1]?.messages) };
  }

  /** `text` as it reads inside a JSON-serialized request. */
  const inJson = (text: string): string => JSON.stringify(text).slice(1, -1);

  it('[ASST-30] reports done for a helper that settled with every write landed', async () => {
    const { state, result, next } = await handOver([toolTurn([paint('c1', 3, 3, 4, 4)]), textTurn('Raised the hill.'), textTurn('Raised the hill.')]);

    const expected = helperResult({
      label: 'hill', status: 'done', bounds: BOUNDS, landed: 1, refused: 0, objects: 0, terrain: terrainIn(state, BOUNDS),
      report: 'Raised the hill.',
    });
    expect(terrainIn(state, BOUNDS)).toBeGreaterThan(0);
    expect(result).toMatchObject({ content: expected, isError: false });
    expect(next).toContain(inJson(expected));
  });

  it('[ASST-30] reports partial for a helper that settled with a refused write', async () => {
    const { state, result, next } = await handOver([
      toolTurn([paint('in', 3, 3, 4, 4), paint('out', 12, 12, 13, 13)]),
      textTurn('Raised the hill; the second one was out of bounds.'),
      textTurn('Raised the hill; the second one was out of bounds.'),
    ]);

    const expected = helperResult({
      label: 'hill', status: 'partial', bounds: BOUNDS, landed: 1, refused: 1, objects: 0, terrain: terrainIn(state, BOUNDS),
      report: 'Raised the hill; the second one was out of bounds.',
    });
    expect(result).toMatchObject({ content: expected, isError: false });
    expect(next).toContain(inJson(expected));
  });

  it('[ASST-30] reports capped, as a failure, for a helper that ran out of turns', async () => {
    const looks = Array.from({ length: SUBAGENT_MAX_TURNS - 1 }, (_, i) =>
      toolTurn([i === 0 ? paint('c0', 3, 3, 4, 4) : { callId: `c${i}`, name: 'inspect_region', args: { x1: i % 10, y1: 0, x2: 10 + (i % 9), y2: 5 } }]));
    const { state, result, next } = await handOver([...looks, textTurn('Ran out of turns after the hill.')]);

    const expected = helperResult({
      label: 'hill', status: 'capped', bounds: BOUNDS, landed: 1, refused: 0, objects: 0, terrain: terrainIn(state, BOUNDS),
      report: 'Ran out of turns after the hill.',
    });
    expect(result).toMatchObject({ content: expected, isError: true });
    expect(next).toContain(inJson(expected));
  });
});

const raise = (callId: string, x1: number, x2: number) =>
  ({ callId, name: 'draw_area', args: { x: x1, y: 4, reads_as: 'a bed', rows: Array.from({ length: 5 }, () => '1'.repeat(x2 - x1 + 1)) } });

/** Helpers briefed in one turn work at the same time: each starts before another has finished, their
 *  edits reach the map one at a time, and each result is filed against its own call. */
describe('a helper forked from its lead', () => {
  /** A lead on a map wider than a district, wired as the runner wires it, with one script for the lead and its helpers. */
  function forkWorld(turns: ScriptedTurn[], context?: number) {
    const state = makeState(120, 100);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const adapter = createScriptedAdapter(turns);
    const log = createLog();
    const children: SessionLog[] = [];
    const loop = jobLoopDeps({
      toolDeps: deps, adapter, model: 'scripted-model', system: 'you are the lead', oversight: () => 'yolo' as const,
      signal: new AbortController().signal, log, onChildLog: (_label, child) => { children.push(child); },
      ...(context !== undefined ? { capabilities: { context } as NonNullable<LoopDeps['capabilities']> } : {}),
    });
    append(log, { kind: 'order', text: 'build a town', mapContext: 'a wide map' });
    return { state, adapter, log, loop, children };
  }
  const place = { label: 'north court', x1: 10, y1: 10, x2: 30, y2: 30, goal: 'a paved court' };
  const callsOf = (m: { role: string; toolCalls?: { callId: string }[] }): string[] => (m.role === 'assistant' ? (m.toolCalls ?? []).map((c) => c.callId) : []);

  it('[ASST-97] opens with the lead\'s prompt, tools and conversation through the brief, then one order that makes it a helper', async () => {
    const { adapter, log, loop, children } = forkWorld([
      toolTurn([{ callId: 'look', name: 'list_skills' }]),
      toolTurn([{ callId: 'b1', name: 'delegate_task', args: place }, { callId: 'b2', name: 'delegate_task', args: { ...place, label: 'south court', y1: 40, y2: 60 } }]),
      textTurn('North court built.'), textTurn('South court built.'),
      textTurn('Both courts are built.'),
    ]);

    expect(await runJob(log, loop)).toBe('done');

    const [first, second, forkA, forkB, last] = adapter.requests;
    for (const fork of [forkA!, forkB!]) {
      expect(fork.system).toBe(first!.system);
      expect(fork.tools).toEqual(first!.tools);
      // Everything the lead's request that briefed held, unchanged, then the turn that briefed.
      expect(fork.messages.slice(0, second!.messages.length)).toEqual(second!.messages);
      expect(callsOf(fork.messages[second!.messages.length]!)).toEqual(['b1', 'b2']);
    }
    const order = forkA!.messages.at(-1)!;
    expect(order.role === 'user' && order.text).toContain('You are now a helper');
    expect(order.role === 'user' && order.text).toContain('Helper brief: north court');
    // The turn that briefed is answered for the fork: its own brief as its start, the other as not its own.
    const answered = forkA!.messages.at(-2)!;
    expect(answered.role === 'tool' && answered.results.map((r) => [r.callId, r.isError, /yours: you are the helper/.test(r.content)])).toEqual([['b1', false, true], ['b2', false, false]]);
    // The lead's own next request opens with the same messages, so the provider's cached prefix serves both.
    expect(last!.messages.slice(0, second!.messages.length + 1)).toEqual(forkA!.messages.slice(0, second!.messages.length + 1));
    // The fork's log keeps its own events alone, and where in the lead's log it started.
    expect(children).toHaveLength(2);
    expect(eventsOf(children[0]!).map((e) => e.kind)).toEqual(['order', 'assistant', 'jobEnd']);
    const briefed = eventsOf(log).find((e) => e.kind === 'assistant' && e.parts.some((p) => p.kind === 'tool' && p.callId === 'b1'))!;
    expect(eventsOf(children[0]!)[0]).toMatchObject({ kind: 'order', forkedAt: briefed.seq });
  });

  it('[ASST-97] is refused, in words, what only the lead may do, and still edits only inside its place', async () => {
    const { state, adapter, log, loop, children } = forkWorld([
      toolTurn([{ callId: 'b1', name: 'delegate_task', args: place }]),
      toolTurn([
        { callId: 'f1', name: 'delegate_task', args: { ...place, label: 'more' } },
        { callId: 'f2', name: 'undo' },
        { callId: 'f3', name: 'update_plan', args: { stages: [{ label: 'Courts' }] } },
        { callId: 'f4', name: 'ask_user', args: { questions: [{ question: 'Which stone?', answers: ['grey', 'red'] }] } },
        { callId: 'f5', name: 'run_script', args: { code: 'print(raise(R(12, 12, 16, 16), 1).text); print(raise(R(60, 60, 64, 64), 1).text);' } },
      ]),
      textTurn('The court is raised.'),
      textTurn('The court is built.'),
    ]);
    await loadScriptEngine();

    expect(await runJob(log, loop)).toBe('done');

    const results = eventsOf(children[0]!).filter((e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult');
    const said = (callId: string): string => results.find((r) => r.callId === callId)!.content;
    expect(said('f1')).toMatch(/A helper briefs no one/);
    expect(said('f2')).toMatch(/mend the place with your next run/);
    expect(said('f3')).toMatch(/The plan is the lead's/);
    expect(said('f4')).toMatch(/Nothing was asked/);
    expect(results.filter((r) => r.callId !== 'f5').every((r) => r.isError || /Nothing was asked/.test(r.content))).toBe(true);
    // Its own place took the edit; the cells outside it did not.
    expect(mountainAt(state, 14, 14)).toBe(true);
    expect(mountainAt(state, 62, 62)).toBe(false);
    // No plan, question or further helper reached the lead's record or the model.
    expect(eventsOf(log).some((e) => e.kind === 'plan' || e.kind === 'gateAsked')).toBe(false);
    expect(adapter.requests).toHaveLength(4);
  });

  it('[ASST-97] reads what the lead\'s programs kept, and what it keeps itself never reaches the lead', async () => {
    const { log, loop, children } = forkWorld([
      toolTurn([{ callId: 'l1', name: 'run_script', args: { code: 'S.court = R(12, 12, 20, 20); S.count = { places: 1 };' } }]),
      toolTurn([{ callId: 'b1', name: 'delegate_task', args: place }]),
      toolTurn([{ callId: 'f1', name: 'run_script', args: { code: 'print(S.court.w + " wide"); S.count.places = 2; S.mine = true;' } }]),
      textTurn('The court is built.'),
      toolTurn([{ callId: 'l2', name: 'run_script', args: { code: 'print(S.count.places + " " + String(S.mine));' } }]),
      textTurn('Done.'),
    ]);
    await loadScriptEngine();

    expect(await runJob(log, loop)).toBe('done');

    const said = (events: readonly SessionEvent[], callId: string): string => events.find(
      (e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult' && e.callId === callId,
    )!.content;
    expect(said(eventsOf(children[0]!), 'f1')).toContain('9 wide');
    expect(said(eventsOf(log), 'l2')).toContain('1 undefined');
  });

  it('[ASST-97] starts fresh instead where the lead\'s conversation fills over half the context window, and for an area larger than one place', async () => {
    const long = forkWorld([
      toolTurn([{ callId: 'b1', name: 'delegate_task', args: place }]),
      textTurn('North court built.'), textTurn('The court is built.'),
    ], 100_000);
    // About 65,000 tokens of conversation in a window of 100,000: under the point of compaction, over half.
    append(long.log, { kind: 'systemNote', note: 'review', text: 'x '.repeat(130_000) });
    expect(await runJob(long.log, long.loop)).toBe('done');
    expect(long.adapter.requests[1]!.system).not.toBe(long.adapter.requests[0]!.system);
    expect(firstText(long.adapter.requests[1]!.messages)).toContain('Helper brief: north court');

    const wide = forkWorld([
      toolTurn([{ callId: 'b1', name: 'delegate_task', args: { ...place, label: 'north district', x2: 75, y2: 50 } }]),
      textTurn('District built.'), textTurn('The district is built.'),
    ]);
    expect(await runJob(wide.log, wide.loop)).toBe('done');
    expect(wide.adapter.requests[1]!.system).not.toBe(wide.adapter.requests[0]!.system);
    expect(firstText(wide.adapter.requests[1]!.messages)).toContain('District brief: north district');
  });
});

describe('helpers briefed in one turn', () => {
  it('work at the same time, each inside its own bounds', async () => {
    const state = makeState(40, 20);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const parentLog = createLog();
    // One script serves both helpers in the order they ask. Working in turn, the first helper would
    // take both paint turns and be refused the second, which lies in the other's bounds.
    const helpers = createScriptedAdapter([
      toolTurn([raise('a1', 4, 8)]), toolTurn([raise('b1', 26, 30)]),
      textTurn('West terrace raised.'), textTurn('East terrace raised.'), textTurn('West terrace raised.'), textTurn('East terrace raised.'),
    ]);
    const delegate: DelegateOpts = {
      adapter: helpers, model: 'scripted-model', system: 'you are a helper', oversight: 'yolo',
      signal: new AbortController().signal, log: parentLog,
    };
    const lead = createScriptedAdapter([
      toolTurn([
        { callId: 'west', name: 'delegate_task', args: { label: 'west', x1: 0, y1: 0, x2: 18, y2: 19, goal: 'raise a terrace' } },
        { callId: 'east', name: 'delegate_task', args: { label: 'east', x1: 20, y1: 0, x2: 39, y2: 19, goal: 'raise a terrace' } },
      ]),
      textTurn('Both terraces are raised.'),
    ]);
    const loopDeps: LoopDeps = {
      adapter: lead, model: 'scripted-model', system: 'you are the lead', tools: wireSchemas(),
      executor: createExecutor(deps, { delegate }), oversight: 'yolo', sameModel: true,
      signal: new AbortController().signal, undoStackSize: () => exec.historyDepth(),
    };
    append(parentLog, { kind: 'order', text: 'raise two terraces', mapContext: '' });

    expect(await runJob(parentLog, loopDeps)).toBe('done');

    expect(state.cells[6]![6]!.terrain).not.toBeNull();
    expect(state.cells[6]![28]!.terrain).not.toBeNull();
    const results = eventsOf(parentLog).filter((e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult');
    expect(results.map((r) => [r.callId, r.isError])).toEqual([['west', false], ['east', false]]);
    expect(results[0]!.content).toContain('West terrace raised.');
    expect(results[1]!.content).toContain('East terrace raised.');
    // The job's place, which its picture shows, takes in what both helpers changed.
    const place = jobFootprint(deriveView(parentLog).jobs.at(-1)!);
    expect(place && [place.origin.x <= 4, place.origin.x + place.width > 30]).toEqual([true, true]);
  });

  it('[ASST-73] under Strict each ask in turn, and the one left open is still answered after the other', async () => {
    const state = makeState(40, 20);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const parentLog = createLog();
    const helpers = createScriptedAdapter([
      toolTurn([raise('a1', 4, 8)]), toolTurn([raise('b1', 26, 30)]),
      textTurn('West terrace raised.'), textTurn('East terrace raised.'), textTurn('West terrace raised.'), textTurn('East terrace raised.'),
    ]);
    const sources = new Map<string, HelperSource>();
    const delegate: DelegateOpts = {
      adapter: helpers, model: 'scripted-model', system: 'you are a helper', oversight: 'strict',
      signal: new AbortController().signal, log: parentLog,
      onChildProgress: (callId, source) => { sources.set(callId, source); },
    };
    const helperState = (callId: string) => helperView(sources.get(callId)!).state;
    const lead = createScriptedAdapter([
      toolTurn([
        { callId: 'west', name: 'delegate_task', args: { label: 'west', x1: 0, y1: 0, x2: 18, y2: 19, goal: 'raise a terrace' } },
        { callId: 'east', name: 'delegate_task', args: { label: 'east', x1: 20, y1: 0, x2: 39, y2: 19, goal: 'raise a terrace' } },
      ]),
      textTurn('Both terraces are raised.'), textTurn('Both terraces are raised.'),
    ]);
    const loopDeps: LoopDeps = {
      adapter: lead, model: 'scripted-model', system: 'you are the lead', tools: wireSchemas(),
      executor: createExecutor(deps, { delegate }), oversight: 'strict', sameModel: true,
      signal: new AbortController().signal, undoStackSize: () => exec.historyDepth(),
    };
    append(parentLog, { kind: 'order', text: 'raise two terraces', mapContext: '' });
    const settle = async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); };
    const open = () => deriveView(parentLog).gates ?? [];

    const job = runJob(parentLog, loopDeps);
    // The two hand-overs ask one after the other; then both helpers ask at once.
    for (let i = 0; i < 2; i++) {
      await settle();
      answerGate(parentLog, open()[0]!.gateId, 'allow');
    }
    await settle();
    const [west, east] = open();
    expect(open()).toHaveLength(2);
    expect([helperState('west'), helperState('east')]).toEqual(['asking', 'asking']);

    answerGate(parentLog, east!.gateId, 'allow');
    await settle();
    expect(state.cells[6]![28]!.terrain).not.toBeNull();
    expect(state.cells[6]![6]!.terrain).toBeNull();
    expect(deriveView(parentLog).phase).toBe('gated');
    expect(open().map((gate) => gate.gateId)).toEqual([west!.gateId]);
    // The lead's clock stays stopped while a helper's question is still in the queue.
    expect(helperState('west')).toBe('asking');
    expect(helperState('east')).not.toBe('asking');
    expect(deriveView(parentLog).current?.worked.since).toBeUndefined();

    answerGate(parentLog, west!.gateId, 'allow');
    expect(await job).toBe('done');
    expect(state.cells[6]![6]!.terrain).not.toBeNull();
  });

  /** Two hand-overs in one turn and one edit of the lead's own after them, the lead and its helpers under `oversight`. */
  function twoTerraces(oversight: Oversight) {
    const state = makeState(40, 20);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const parentLog = createLog();
    const helpers = createScriptedAdapter([
      toolTurn([raise('a1', 4, 8)]), toolTurn([raise('b1', 26, 30)]),
      textTurn('West terrace raised.'), textTurn('East terrace raised.'), textTurn('West terrace raised.'), textTurn('East terrace raised.'),
    ]);
    const delegate: DelegateOpts = {
      adapter: helpers, model: 'scripted-model', system: 'you are a helper', oversight,
      signal: new AbortController().signal, log: parentLog,
    };
    const lead = createScriptedAdapter([
      toolTurn([
        { callId: 'west', name: 'delegate_task', args: { label: 'west', x1: 0, y1: 0, x2: 18, y2: 19, goal: 'raise a terrace' } },
        { callId: 'east', name: 'delegate_task', args: { label: 'east', x1: 20, y1: 0, x2: 39, y2: 19, goal: 'raise a terrace' } },
      ]),
      toolTurn([raise('mid', 14, 16)]),
      textTurn('Both terraces are raised.'), textTurn('Both terraces are raised.'),
    ]);
    const loopDeps: LoopDeps = {
      adapter: lead, model: 'scripted-model', system: 'you are the lead', tools: wireSchemas(),
      executor: createExecutor(deps, { delegate }), oversight, sameModel: true,
      signal: new AbortController().signal, undoStackSize: () => exec.historyDepth(), sleep: async () => {},
    };
    append(parentLog, { kind: 'order', text: 'raise two terraces', mapContext: '' });
    return {
      job: runJob(parentLog, loopDeps),
      open: () => deriveView(parentLog).gates ?? [],
      asked: () => eventsOf(parentLog).filter((e) => e.kind === 'gateAsked').length,
      answer: (gateId: string, answer: 'allow' | 'allow-rest') => answerGate(parentLog, gateId, answer),
      settle: async () => { for (let i = 0; i < 80; i++) await Promise.resolve(); },
      raised: (x: number) => state.cells[6]![x]!.terrain !== null,
    };
  }

  it('[ASST-76] approving the rest at one helper answers the other and covers what the lead edits after', async () => {
    const run = twoTerraces('strict');
    for (let i = 0; i < 2; i++) {
      await run.settle();
      run.answer(run.open()[0]!.gateId, 'allow');
    }
    await run.settle();
    expect(run.open()).toHaveLength(2);

    run.answer(run.open()[0]!.gateId, 'allow-rest');
    expect(await run.job).toBe('done');
    expect(run.asked()).toBe(4);
    expect([6, 28, 15].map(run.raised)).toEqual([true, true, true]);
  });

  it('[ASST-76] approving the rest at the first hand-over covers the second and both helpers', async () => {
    const run = twoTerraces('strict');
    await run.settle();
    run.answer(run.open()[0]!.gateId, 'allow-rest');
    expect(await run.job).toBe('done');
    expect(run.asked()).toBe(1);
    expect([6, 28, 15].map(run.raised)).toEqual([true, true, true]);
  });

  it('[ASST-12] stop with the job when it is stopped: nothing more is requested or edited, their calls read as interrupted, and the job continues from there', async () => {
    const state = makeState(40, 20);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [] };
    const parentLog = createLog();
    const stop = new AbortController();
    const helpers = createScriptedAdapter([
      // The stop lands while the first helper's turn is arriving.
      () => { stop.abort(); return (toolTurn([raise('a1', 4, 8)]) as { events: StreamEvent[] }).events; },
      toolTurn([raise('b1', 26, 30)]), textTurn('Terrace raised.'), textTurn('Terrace raised.'),
    ]);
    const lead = createScriptedAdapter([
      toolTurn([
        { callId: 'west', name: 'delegate_task', args: { label: 'west', x1: 0, y1: 0, x2: 18, y2: 19, goal: 'raise a terrace' } },
        { callId: 'east', name: 'delegate_task', args: { label: 'east', x1: 20, y1: 0, x2: 39, y2: 19, goal: 'raise a terrace' } },
      ]),
      textTurn('Both terraces are in hand.'),
    ]);
    const sources = new Map<string, HelperSource>();
    const depsOn = (signal: AbortSignal): LoopDeps => ({
      adapter: lead, model: 'scripted-model', system: 'you are the lead', tools: wireSchemas(),
      executor: createExecutor(deps, { delegate: {
        adapter: helpers, model: 'scripted-model', system: 'you are a helper', oversight: 'yolo', signal, log: parentLog,
        onChildProgress: (callId, source) => { sources.set(callId, source); },
      } }),
      oversight: 'yolo', sameModel: true, signal, undoStackSize: () => exec.historyDepth(),
    });
    append(parentLog, { kind: 'order', text: 'raise two terraces', mapContext: '' });

    expect(await runJob(parentLog, depsOn(stop.signal))).toBe('paused');

    expect(lead.requests, 'the lead is not asked again').toHaveLength(1);
    expect(state.cells[6]![6]!.terrain, 'no helper edited the map after the stop').toBeNull();
    expect(state.cells[6]![28]!.terrain).toBeNull();
    const results = eventsOf(parentLog).filter((e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult');
    expect(results.length).toBeGreaterThan(0);
    for (const result of results) expect(result.content, result.callId).toContain('interrupted when the job was stopped');
    expect(eventsOf(parentLog).at(-1)).toMatchObject({ kind: 'paused' });
    expect(helperView(sources.get('west')!).state, 'the helper at work reads as stopped').toBe('stopped');

    append(parentLog, { kind: 'resumed' });
    expect(await runJob(parentLog, depsOn(new AbortController().signal))).toBe('done');
    expect(JSON.stringify(lead.requests.at(-1)!.messages), 'the lead reads that its helpers were cut').toContain('interrupted when the job was stopped');
    expect(eventsOf(parentLog).filter((e) => e.kind === 'order')).toHaveLength(1);
  });
});

/** Every publication of the helpers a `DelegateOpts` runs, read as the panel reads it, by call. */
function watchHelpers(delegate: DelegateOpts): Record<string, HelperView[]> {
  const seen: Record<string, HelperView[]> = {};
  delegate.onChildProgress = (callId, source) => { (seen[callId] ??= []).push(helperView(source)); };
  return seen;
}

function reasoningToolTurn(thought: string, call: { callId: string; name: string; args?: Record<string, unknown> }): ScriptedTurn {
  return {
    events: [
      { t: 'reasoning', delta: thought },
      { t: 'done', stop: 'tool-calls', final: [{ callId: call.callId, name: call.name, args: call.args, rawArgs: JSON.stringify(call.args ?? {}) }] },
    ],
  };
}

describe('a helper as the panel reads it', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('[ASST-68] reads thinking, working and done with its turn, its steps and its reasoning', async () => {
    const { deps } = setup();
    const delegate = makeDelegate([reasoningToolTurn('The hill goes in the corner.', paint('c1', 2, 2, 3, 3)), textTurn('Raised the hill.')]);
    const seen = watchHelpers(delegate);

    await createExecutor(deps, { delegate }).execute({ callId: 'd1', name: 'delegate_task', args: brief({ x2: 9, y2: 9 }) });

    const views = seen.d1!;
    expect(views[0]).toMatchObject({
      label: 'hill', task: 'raise a hill', state: 'thinking', turn: { n: 1, of: SUBAGENT_MAX_TURNS },
      area: { origin: { x: 0, y: 0 }, width: 10, height: 10 }, ops: [],
    });
    expect(views.some((v) => v.state === 'thinking' && v.thought?.live === 'The hill goes in the corner.')).toBe(true);
    const working = views.find((v) => v.state === 'working')!;
    expect(working).toMatchObject({ doing: 'draw_area', turn: { n: 1, of: SUBAGENT_MAX_TURNS } });
    expect(working.ops.map((op) => [op.name, op.status])).toEqual([['draw_area', 'run']]);
    const done = views.at(-1)!;
    expect(done).toMatchObject({ state: 'done', turn: { n: 2, of: SUBAGENT_MAX_TURNS } });
    expect(done.doing).toBeUndefined();
    expect(done.ops.map((op) => [op.name, op.status])).toEqual([['draw_area', 'ok']]);
    expect(done.thought?.marks.map((m) => m.text)).toEqual(['The hill goes in the corner.']);
  });

  it('[ASST-68] reads out of turns, not stopped, for a helper that spent its allowance, in its record too', async () => {
    const { deps } = setup();
    const looks = Array.from({ length: SUBAGENT_MAX_TURNS - 1 }, (_, i) =>
      toolTurn([i === 0 ? paint('c0', 3, 3, 4, 4) : { callId: `c${i}`, name: 'inspect_region', args: { x1: i % 10, y1: 0, x2: 10 + (i % 9), y2: 5 } }]));
    const delegate = makeDelegate([...looks, textTurn('Ran out of turns after the hill.')]);
    const seen = watchHelpers(delegate);

    const result = await createExecutor(deps, { delegate }).execute({ callId: 'd1', name: 'delegate_task', args: brief({ x2: 9, y2: 9 }) });

    expect(seen.d1!.at(-1)).toMatchObject({ state: 'capped', turn: { n: SUBAGENT_MAX_TURNS, of: SUBAGENT_MAX_TURNS } });
    const row = { callId: 'd1', detail: result.detail } as Parameters<typeof helperOf>[0];
    expect(helperOf(row, {})).toMatchObject({ state: 'capped' });
  });

  it('[ASST-68] reads retrying with the attempt and the wait while its request is tried again', async () => {
    vi.useFakeTimers();
    const { deps } = setup();
    const delegate = makeDelegate([{ error: { cls: 'overloaded', detail: 'busy', retryAfterMs: 4_000 } }, textTurn('Nothing to build here, is that right?')]);
    const seen = watchHelpers(delegate);

    const run = createExecutor(deps, { delegate }).execute({ callId: 'd1', name: 'delegate_task', args: brief() });
    await flush();
    expect(seen.d1!.at(-1)).toMatchObject({ state: 'retrying', retry: { attempt: 1, cls: 'overloaded', delayMs: 4_000 }, turn: { n: 1, of: SUBAGENT_MAX_TURNS } });

    await vi.advanceTimersByTimeAsync(4_000);
    await run;
    expect(seen.d1!.at(-1)).toMatchObject({ state: 'done' });
    expect(seen.d1!.at(-1)!.retry).toBeUndefined();
  });

  it('[ASST-68] reads failed with the kind of failure, and a refused key still halts the job', async () => {
    const { deps } = setup();
    const delegate = makeDelegate([{ error: { cls: 'auth', detail: 'key refused' } }]);
    const seen = watchHelpers(delegate);

    const r = await createExecutor(deps, { delegate }).execute({ callId: 'd1', name: 'delegate_task', args: brief() });

    expect(seen.d1!.at(-1)).toMatchObject({ state: 'failed', errorCls: 'auth' });
    expect(r.halt).toMatchObject({ cls: 'auth' });
  });

  it('[ASST-68] reads waiting while another helper\'s step holds the map, and stopped when the job is stopped', async () => {
    const state = makeState(40, 20);
    const exec = createCommandExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>());
    let release!: () => void;
    const held = new Promise<null>((resolve) => { release = () => resolve(null); });
    // The west helper's look at the map holds the map until the test lets it go.
    const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => [], snapshot: () => held };
    const stop = new AbortController();
    const delegate: DelegateOpts = {
      adapter: createScriptedAdapter([toolTurn([{ callId: 'a1', name: 'view_map' }]), toolTurn([raise('b1', 26, 30)])]),
      model: 'scripted-model', system: 'you are a helper', oversight: 'yolo', signal: stop.signal, log: createLog(),
    };
    const seen = watchHelpers(delegate);
    const executor = createExecutor(deps, { delegate });

    const both = Promise.all([
      executor.execute({ callId: 'west', name: 'delegate_task', args: { label: 'west', x1: 0, y1: 0, x2: 18, y2: 19, goal: 'raise a terrace' } }),
      executor.execute({ callId: 'east', name: 'delegate_task', args: { label: 'east', x1: 20, y1: 0, x2: 39, y2: 19, goal: 'raise a terrace' } }),
    ]);
    await flush();
    expect(seen.west!.at(-1)).toMatchObject({ state: 'working', doing: 'view_map' });
    expect(seen.east!.at(-1)).toMatchObject({ state: 'waiting', doing: 'draw_area' });

    stop.abort();
    release();
    await both;
    expect(seen.west!.at(-1)).toMatchObject({ state: 'stopped' });
    expect(seen.east!.at(-1)).toMatchObject({ state: 'stopped' });
    expect(state.cells[6]![28]!.terrain).toBeNull();
  });

  it('[ASST-69] keeps its steps and reasoning on the step that briefed it, through a save, shortened as the job\'s own', async () => {
    const { deps } = setup();
    const long = 'The hill goes in the corner. '.repeat(40).trim();
    const delegate = makeDelegate([reasoningToolTurn(long, paint('c1', 2, 2, 3, 3)), textTurn('Raised the hill.')]);
    const parentLog = createLog();
    append(parentLog, { kind: 'order', text: 'raise a hill', mapContext: '' });
    const lead = parentDeps(deps, [toolTurn([{ callId: 'd1', name: 'delegate_task', args: brief({ x2: 9, y2: 9 }) }]), textTurn('The hill is raised.')], delegate);
    expect(await runJob(parentLog, lead)).toBe('done');

    const stored = serializeLog(parentLog);
    const row = deriveView(deserializeLog(stored)!).jobs[0]!.ops[0]!;
    const helper = helperOf(row, {})!;
    expect(helper).toMatchObject({
      label: 'hill', task: 'raise a hill', state: 'done', turn: { n: 2, of: SUBAGENT_MAX_TURNS },
      area: { origin: { x: 0, y: 0 }, width: 10, height: 10 },
    });
    expect(helper.ops.map((op) => [op.name, op.status, op.input?.reads_as])).toEqual([['draw_area', 'ok', 'a hill']]);
    expect(helper.ops[0]!.summary).toBe(helperOf(deriveView(parentLog).jobs[0]!.ops[0]!, {})!.ops[0]!.summary);
    expect(helper.ops[0]!.summary).not.toBe('');
    // The reasoning is kept as the lead's is: an excerpt with its full length beside it.
    expect(helper.thought?.marks).toMatchObject([{ text: long.slice(0, 240), chars: long.length }]);
    // What only the helper's model read is not kept: its brief as worded for it and its map reading.
    expect(stored).not.toContain('Build this place');
    expect(row.detail!.helper!.events[0]).toMatchObject({ kind: 'order', text: '', mapContext: '' });
  });

  it('[ASST-69] keeps of a step\'s arguments what its row reads, so a large drawing is not stored with the record', async () => {
    const { deps } = setup();
    const rows = Array.from({ length: 12 }, (_, r) => (r % 2 === 0 ? '1'.repeat(14) : '2'.repeat(14)));
    const delegate = makeDelegate([
      toolTurn([{ callId: 'c1', name: 'draw_area', args: { x: 3, y: 4, reads_as: 'a striped hill', rows } }]),
      toolTurn([{ callId: 'c2', name: 'inspect_region', args: { x1: 3, y1: 4, x2: 16, y2: 15 } }]),
      textTurn('Raised the hill.'),
    ]);
    const working = new Map<string, HelperSource>();
    delegate.onChildProgress = (callId, source) => { working.set(callId, source); };
    const parentLog = createLog();
    append(parentLog, { kind: 'order', text: 'raise a hill', mapContext: '' });
    const lead = parentDeps(deps, [toolTurn([{ callId: 'd1', name: 'delegate_task', args: brief() }]), textTurn('The hill is raised.')], delegate);
    expect(await runJob(parentLog, lead)).toBe('done');

    const facts = { access: TOOL_FACTS.access, footprint: TOOL_FACTS.footprint };
    const words = (op: { name: string; input?: Record<string, unknown> }) => describeToolSubject({ name: op.name, input: op.input ?? {} }, (key) => key);
    const atWork = helperView(working.get('d1')!, facts).ops;
    const stored = serializeLog(parentLog);
    const kept = helperOf(deriveView(deserializeLog(stored)!).jobs[0]!.ops[0]!, {}, facts)!.ops;

    expect(atWork[0]!.input, 'the helper at work reads its whole call').toMatchObject({ rows });
    expect(kept.map((op) => [op.name, op.status, words(op), op.footprint])).toEqual(atWork.map((op) => [op.name, op.status, words(op), op.footprint]));
    expect(kept[0]!.footprint).toBeDefined();
    expect(kept[0]!.input).toEqual({ x: 3, y: 4, reads_as: 'a striped hill' });
    expect(kept[1]!.input, 'short arguments are kept whole').toEqual({ x1: 3, y1: 4, x2: 16, y2: 15 });
    expect(stored).not.toContain('1'.repeat(14));
  });
});
