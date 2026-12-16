/**
 * A job's place is what its picture shows and where a press on the picture takes the map: the cells
 * the job changed and that still stand, whatever its calls named and whatever the user painted.
 */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { createDefaultRegistry } from '../../../rules';
import { makeState } from '../../_support/map-state';
import { createExecutor as createCommandExecutor } from '../../../state/executor';
import { getPlacedObjectSize } from '../../../state/objects/object-geometry';
import { createExecutor } from '../../../agent/exec/executor';
import type { DelegateOpts } from '../../../agent/exec/hand-over';
import { TOOL_FACTS, wireSchemas, type AgentToolDeps } from '../../../agent/tools';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf, type SessionLog } from '../../../agent/core/log';
import { runJob } from '../../../agent/core/loop/loop';
import { deriveView } from '../../../agent/core/view/project-view';
import { helperOf } from '../../../agent/core/view/helper-view';
import { deserializeLog, serializeLog } from '../../../agent/session/log-codec';
import { jobFootprint, type CellBox } from '../../../agent/panel';
import type { MacroCoord } from '../../../core/model/types';

const SIZE = 40;
const TREE = 'tree-ginkgo';

const toolTurn = (...calls: { callId: string; name: string; args: Record<string, unknown> }[]): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: calls.map((c) => ({ ...c, rawArgs: JSON.stringify(c.args) })) }] });
const textTurn = (text: string): ScriptedTurn => ({ events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] });

const tree = (callId: string, x: number, y: number) => ({ callId, name: 'place_object', args: { catalogId: TREE, x, y } });
const hill = (callId: string, x: number, y: number) => ({ callId, name: 'draw_area', args: { x, y, reads_as: 'a hill', rows: ['111', '111', '111'] } });
const undo = (callId: string) => ({ callId, name: 'undo', args: { steps: 1 } });

function world(region: MacroCoord[] = []) {
  const state = makeState(SIZE, SIZE);
  const exec = createCommandExecutor(state, createDefaultRegistry());
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => region, undoFloor: () => 0 };
  return { state, exec, deps };
}

/** One job run to its end on `w`: the lead's turns, and a helper's where the lead briefs one. */
async function job(w: ReturnType<typeof world>, turns: ScriptedTurn[], opts: { helper?: ScriptedTurn[]; region?: MacroCoord[] } = {}): Promise<SessionLog> {
  const log = createLog();
  const signal = new AbortController().signal;
  const delegate: DelegateOpts | undefined = opts.helper
    ? { adapter: createScriptedAdapter(opts.helper), model: 'scripted-model', system: 'helper', oversight: 'yolo', signal, log }
    : undefined;
  const bounds = opts.region && { count: opts.region.length, x1: 0, y1: 0, x2: SIZE - 1, y2: SIZE - 1 };
  append(log, { kind: 'order', text: 'Plant a tree', mapContext: '', ...(bounds ? { region: bounds } : {}) });
  await runJob(log, {
    adapter: createScriptedAdapter(turns), model: 'scripted-model', system: 'system', tools: wireSchemas(),
    executor: createExecutor(w.deps, delegate ? { delegate } : undefined),
    oversight: 'yolo', sameModel: true, signal, undoStackSize: () => w.exec.historyDepth(), sleep: async () => {},
  });
  return log;
}

/** The place the panel pictures for the log's job. */
function place(log: SessionLog): CellBox | undefined {
  const view = deriveView(log, { facts: TOOL_FACTS });
  return jobFootprint(view.current ?? view.jobs[view.jobs.length - 1]!);
}

/** The cells the tree whose anchor is (x, y) covers, as a box. */
function treeBox(w: ReturnType<typeof world>, x: number, y: number): CellBox {
  const planted = [...w.state.objects.values()].find((o) => o.catalogId === TREE && o.position.x === x && o.position.y === y)!;
  const size = getPlacedObjectSize(planted);
  return { origin: { x, y }, width: size.w, height: size.h };
}

const holds = (box: CellBox | undefined, x: number, y: number): boolean =>
  box !== undefined && x >= box.origin.x && y >= box.origin.y && x < box.origin.x + box.width && y < box.origin.y + box.height;

const resultOf = (log: SessionLog, callId: string) =>
  eventsOf(log).find((e): e is Extract<typeof e, { kind: 'toolResult' }> => e.kind === 'toolResult' && e.callId === callId)!;

describe('the place of a job', () => {
  spec('ASST-61', 'is the cells its landed edit changed, not the far place a refused edit named', async () => {
    const w = world();
    // The second tree is called onto the first, which the rules refuse; the third names a cell off the map.
    const log = await job(w, [toolTurn(tree('a', 5, 5)), toolTurn(tree('b', 5, 5), tree('c', 300, 300)), textTurn('Planted.')]);

    expect(resultOf(log, 'a').isError).toBe(false);
    expect(resultOf(log, 'b').isError).toBe(true);
    expect(resultOf(log, 'c').isError).toBe(true);
    expect(place(log)).toEqual(treeBox(w, 5, 5));
  });

  spec('ASST-61', 'is the cells changed inside a painted selection, not the selection', async () => {
    const region: MacroCoord[] = [];
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) region.push({ x, y });
    const w = world(region);
    const log = await job(w, [toolTurn(tree('a', 20, 12)), textTurn('Planted.')], { region });

    expect(place(log)).toEqual(treeBox(w, 20, 12));
  });

  spec('ASST-61', 'leaves out an edit the assistant undid', async () => {
    const w = world();
    const log = await job(w, [toolTurn(tree('a', 5, 5)), toolTurn(tree('b', 30, 30)), toolTurn(undo('u')), textTurn('Planted one.')]);

    expect(w.state.objects.size).toBe(1);
    expect(place(log)).toEqual(treeBox(w, 5, 5));
  });

  spec('ASST-61', 'is no place once the user took the job back', async () => {
    const w = world();
    const log = await job(w, [toolTurn(tree('a', 5, 5)), textTurn('Planted.')]);
    const order = eventsOf(log).find((e) => e.kind === 'order')!;
    w.exec.undoEdit();
    append(log, { kind: 'rewound', orderSeq: order.seq, undoIndex: 0 });

    expect(place(log)).toBeUndefined();
  });

  spec('ASST-61', 'covers the raised ground of a drawing and nothing a look at the map named', async () => {
    const w = world();
    const look = { callId: 'r', name: 'inspect_region', args: { x1: 0, y1: 0, x2: SIZE - 1, y2: SIZE - 1 } };
    const log = await job(w, [toolTurn(look, hill('h', 10, 10)), textTurn('Raised.')]);
    const box = place(log)!;

    for (const [x, y] of [[10, 10], [12, 12]] as const) expect(holds(box, x, y)).toBe(true);
    // A cell rests on the ground half a cell around it, so the changed ground reaches one cell past the drawing at most.
    expect(box.width).toBeLessThanOrEqual(5);
    expect(box.height).toBeLessThanOrEqual(5);
  });

  spec('ASST-61', 'takes in what a helper built, not the area the helper was given', async () => {
    const w = world();
    const brief = { callId: 'd', name: 'delegate_task', args: { label: 'hill', x1: 0, y1: 0, x2: 19, y2: 19, goal: 'raise a hill' } };
    const log = await job(w, [toolTurn(tree('a', 30, 30)), toolTurn(brief), textTurn('Done.')], {
      helper: [toolTurn(hill('h', 4, 4)), textTurn('Raised a hill at the corner.')],
    });
    const box = place(log)!;

    expect(helperOf(deriveView(log, { facts: TOOL_FACTS }).jobs[0]!.ops.find((op) => op.callId === 'd')!, {})).toBeDefined();
    expect(holds(box, 4, 4) && holds(box, 6, 6) && holds(box, 30, 30)).toBe(true);
    // The brief reached from cell 0; the hill starts at cell 4, and the ground under it one cell before.
    expect(box.origin.x).toBeGreaterThanOrEqual(3);
    expect(box.origin.y).toBeGreaterThanOrEqual(3);
  });

  spec('ASST-61', 'reads the same from a session saved and opened again', async () => {
    const w = world();
    const log = await job(w, [toolTurn(tree('a', 5, 5), tree('b', 300, 300)), toolTurn(tree('c', 30, 30)), toolTurn(undo('u')), textTurn('Planted.')]);
    const opened = deserializeLog(serializeLog(log))!;

    expect(place(opened)).toEqual(treeBox(w, 5, 5));
  });

  spec('ASST-61', 'falls back, for a session saved before places were measured, to the cells its landed edits named', async () => {
    const w = world();
    const log = await job(w, [toolTurn(tree('a', 5, 5), tree('b', 300, 300)), textTurn('Planted.')]);
    // Such a session's results carry neither what the call changed nor where the history stood.
    const stored = JSON.parse(serializeLog(log)) as { events: { detail?: Record<string, unknown> }[] };
    for (const e of stored.events) { delete e.detail?.changed; delete e.detail?.history; }
    const opened = deserializeLog(JSON.stringify(stored))!;

    expect(opened).not.toBeNull();
    expect(place(opened)).toEqual({ origin: { x: 5, y: 5 }, width: 1, height: 1 });
  });
});
