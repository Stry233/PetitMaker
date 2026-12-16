// @vitest-environment jsdom
/**
 * The region a job was ordered under, across a reload: the page is closed over a held job and a new
 * one reads the saved session, as a browser does, and the job is continued there.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { createDefaultRegistry } from '../../../rules';
import { makeTemplate } from '../../_support/map-state';
import { useEditorStore } from '../../../state/store';
import { regionOf } from '../../../state/editing/region';
import { readPref, writePref } from '../../../platform/storage/prefs';
import { useAgentConnection, type ArmedConnection } from '../../../agent/connection/connection-store';
import { append, createLog, eventsOf } from '../../../agent/core/log';
import { deriveView } from '../../../agent/core/view/project-view';
import type { SessionEvent } from '../../../agent/core/types';
import { createRunner } from '../../../agent/exec/runner';
import { createRunnerHost, type PanelRunner } from '../../../agent/exec/runner-host';
import { saveLog } from '../../../agent/session/persist';
import { useAgentSession } from '../../../agent/session/session-store';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import type { Scripted } from '../../_support/agent/scripted-connect';

vi.mock('../../../agent/providers/connect', async (real) => (await import('../../_support/agent/scripted-connect')).scriptedConnect(await real()));
// The order's words pass the export text check before any provider reads them; here it allows all.
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: async () => ({ allowed: true }),
}));

const s = () => useEditorStore.getState();
const session = () => useAgentSession.getState();

type ToolResult = Extract<SessionEvent, { kind: 'toolResult' }>;

async function flush(): Promise<void> {
  for (let i = 0; i < 100; i++) await Promise.resolve();
}

const textTurn = (text: string): ScriptedTurn => ({ events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] });
/** One turn painting a mountain under the square of three cells whose first corner is (`at`, `at`). */
const paintAt = (callId: string, at: number): ScriptedTurn => {
  const args = { shape: 'rect', x1: at, y1: at, x2: at + 2, y2: at + 2, terrain: 'mountain', elevation: 1 };
  return { events: [{ t: 'done', stop: 'tool-calls', final: [{ callId, name: 'paint_terrain', args, rawArgs: JSON.stringify(args) }] }] };
};

/** The region the user paints: the cells from (2,2) to (11,11). */
const REGION = Array.from({ length: 100 }, (_, i) => ({ x: 2 + (i % 10), y: 2 + Math.floor(i / 10) }));
/** A region as a brush leaves it, with gaps in its rows. */
const RAGGED = REGION.filter((c) => (c.x * 3 + c.y) % 5 !== 0);
const INSIDE = 4;
const OUTSIDE = 20;

const ARMED: ArmedConnection = { providerId: 'claude', apiKey: 'test-key', model: 'scripted-model', oversight: 'yolo' };

let closePage = () => {};

/** The panel's runner on the open page, its provider answering with `turns`. */
function openPanel(turns: ScriptedTurn[]): PanelRunner {
  const adapter = createScriptedAdapter(turns);
  const host = createRunnerHost((cfg) => createRunner(Object.assign(cfg, { scripted: adapter } satisfies Scripted)));
  const runner = host.runner({ armed: ARMED, model: ARMED.model, connected: false, executor: s().commandExecutor, uiLocale: 'en' })!;
  closePage = host.attach();
  return runner;
}

/** A page load: the map opens anew, with no region painted on it, and the saved session is read. */
function reload(): void {
  closePage();
  const saved = readPref('agentLogV3');
  session().clearSession();
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
  writePref('agentLogV3', saved);
  session().hydrate();
}

/** Orders a job that paints inside the region and is stopped by the user before its next turn ends. */
async function orderAndHold(): Promise<void> {
  let runner: PanelRunner | undefined;
  runner = openPanel([paintAt('first', INSIDE), () => { runner!.stop(); return [{ t: 'done', stop: 'stop' }]; }]);
  runner.send('Raise a hill');
  await flush();
  expect(deriveView(session().log).held).toEqual({ why: 'stopped' });
  saveLog(session().log);
}

const resultOf = (callId: string): ToolResult | undefined =>
  eventsOf(session().log).find((e): e is ToolResult => e.kind === 'toolResult' && e.callId === callId);
const mountainAt = (at: number): boolean => s().gridState!.cells[at]![at]!.terrain !== null;

beforeEach(() => {
  localStorage.clear();
  session().clearSession();
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
  s().setRegion([], 'agent');
  useAgentConnection.getState().connectKey('claude', 'sk-ant-test');
});

afterEach(() => { closePage(); closePage = () => {}; });

describe('the region a job was ordered under stays with the job', () => {
  spec('ASST-11', 'a job continued after a reload is still refused an edit outside its region', async () => {
    s().setRegion(REGION, 'agent');
    await orderAndHold();
    expect(resultOf('first')).toMatchObject({ isError: false });

    reload();
    const runner = openPanel([paintAt('strays', OUTSIDE), paintAt('within', INSIDE + 4), textTurn('Done.')]);
    runner.resume();
    await flush();

    expect(resultOf('strays')).toMatchObject({ isError: true, detail: { regionBlocked: true } });
    expect(mountainAt(OUTSIDE)).toBe(false);
    expect(resultOf('within')).toMatchObject({ isError: false });
  });

  spec('ASST-11', 'after a reload the held job\'s region is the assistant\'s region again, on the map and in the panel', async () => {
    s().setRegion(RAGGED, 'agent');
    await orderAndHold();

    reload();
    openPanel([]);

    expect(regionOf(s(), 'agent')).toEqual(RAGGED);
    expect(deriveView(session().log).current?.region).toMatchObject({ count: RAGGED.length, x1: 2, y1: 2, x2: 11, y2: 11 });
  });

  spec('ASST-11', 'a job keeps its region when the region is cleared while it is held', async () => {
    s().setRegion(REGION, 'agent');
    await orderAndHold();
    closePage();
    s().setRegion([], 'agent');

    const runner = openPanel([paintAt('strays', OUTSIDE), textTurn('Done.')]);
    runner.resume();
    await flush();

    expect(resultOf('strays')).toMatchObject({ isError: true, detail: { regionBlocked: true } });
  });

  spec('ASST-11', 'a job ordered with no region edits the whole map after a reload, and no region appears', async () => {
    await orderAndHold();

    reload();
    const runner = openPanel([paintAt('anywhere', OUTSIDE), textTurn('Done.')]);
    runner.resume();
    await flush();

    expect(resultOf('anywhere')).toMatchObject({ isError: false });
    expect(mountainAt(OUTSIDE)).toBe(true);
    expect(regionOf(s(), 'agent')).toEqual([]);
    expect(deriveView(session().log).jobs.at(-1)?.region).toBeUndefined();
  });

  spec('ASST-11', 'a held job saved without its region\'s cells, as earlier versions saved it, is continued with no region', async () => {
    const stored = createLog();
    append(stored, { kind: 'order', text: 'Raise a hill', mapContext: '', mapId: 'test', region: { count: 100, x1: 2, y1: 2, x2: 11, y2: 11 } });
    append(stored, { kind: 'paused' });
    saveLog(stored);

    reload();
    const runner = openPanel([paintAt('anywhere', OUTSIDE), textTurn('Done.')]);
    expect(regionOf(s(), 'agent')).toEqual([]);
    runner.resume();
    await flush();

    expect(resultOf('anywhere')).toMatchObject({ isError: false });
  });
});
