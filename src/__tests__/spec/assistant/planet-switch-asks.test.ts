// @vitest-environment jsdom
/** A job that moves the map to another planet waits for the user's answer under every oversight
 *  level and after the rest of the job was approved, since the switch discards the undo history. */
import { beforeEach, describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { MAP_LIST } from '../../../config/maps';
import { agentSessionPort } from '../../../agent/exec/session-port';
import { makeToolDeps } from '../../../agent/exec/tool-deps';
import { createExecutor } from '../../../agent/exec/executor';
import { wireSchemas } from '../../../agent/tools';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import { append, createLog, eventsOf, type SessionLog } from '../../../agent/core/log';
import { answerGate, pendingGate } from '../../../agent/core/loop/input/gates';
import { runJob } from '../../../agent/core/loop/loop';
import type { Oversight } from '../../../agent/core/types';
import { newMap } from '../../../editor/operations';
import { editorPort } from '../../../editor/live/context';
import { autosave } from '../../../editor/live/autosave';
import { __setLiveMaps } from '../../../editor/live/tab-map';
import { listCommands } from '../../../editor/commands/run';
import { createMapLibrary } from '../../../io/storage/maps/map-library';
import { memoryMapBackend } from '../../../io/storage/maps/map-backend';
import { tabWorld } from '../../_support/tab-world';
import { translate } from '../../../i18n/context';
import { placeObjectCommand } from '../../../core/model/command-build';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { useEditorStore } from '../../../state/store';
import { candidateObject } from '../../../tools/objects';

const s = () => useEditorStore.getState();
const here = MAP_LIST[0]!;
const other = MAP_LIST[1]!;

async function flush(): Promise<void> {
  for (let i = 0; i < 100; i++) await Promise.resolve();
}

const toolTurn = (calls: { callId: string; name: string; args: Record<string, unknown> }[]): ScriptedTurn =>
  ({ events: [{ t: 'done', stop: 'tool-calls', final: calls.map((c) => ({ ...c, rawArgs: JSON.stringify(c.args) })) }] });
const textTurn = (text: string): ScriptedTurn => ({ events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] });
const SWITCH = { callId: 'sw', name: 'run_app_action', args: { id: 'planets.switch', planet: other.id } };
const TREE = { callId: 'tr', name: 'place_object', args: { catalogId: 'tree-apple', x: 44, y: 26 } };

beforeEach(() => {
  localStorage.clear();
  newMap(editorPort, here.id);
  s().setRegion([], 'agent');
  const tree = candidateObject(getCatalogItem('tree-apple')!, { x: 38, y: 26 }, 0, s().gridState!, { id: 'tree' });
  expect(s().commandExecutor!.execute(placeObjectCommand(tree)).success).toBe(true);
});

/** A job on the open map under `oversight`, run up to its first wait. */
async function start(turns: ScriptedTurn[], oversight: Oversight): Promise<{ log: SessionLog; done: Promise<unknown> }> {
  const log = createLog();
  append(log, { kind: 'order', text: 'Move the map to the other planet', mapContext: '' });
  const done = runJob(log, {
    adapter: createScriptedAdapter(turns), model: 'scripted-model', system: 'system', tools: wireSchemas(),
    executor: createExecutor(makeToolDeps({ vision: false, session: agentSessionPort })),
    oversight, sameModel: true, signal: new AbortController().signal, undoStackSize: () => s().commandExecutor!.historyDepth(), sleep: async () => {},
  });
  await flush();
  return { log, done };
}

describe('a job that moves the map to another planet', () => {
  for (const oversight of ['strict', 'checkpoint', 'yolo'] as const) {
    spec('ASST-34', `waits for the user's answer under ${oversight}, the map and its undo history standing meanwhile`, async () => {
      const open = s().gridState;
      const job = await start([toolTurn([SWITCH]), textTurn('Moved.')], oversight);
      expect(pendingGate(job.log)).toMatchObject({ scope: 'tool', callId: 'sw' });
      expect(s().gridState).toBe(open);
      expect(s().commandExecutor!.historyDepth()).toBe(1);
      answerGate(job.log, pendingGate(job.log)!.gateId, 'skip');
      await job.done;
    });
  }

  spec('ASST-34', 'leaves the map and its undo history as they stood when the user declines under Autopilot', async () => {
    const open = s().gridState;
    const job = await start([toolTurn([SWITCH]), textTurn('Left as it was.')], 'yolo');
    answerGate(job.log, pendingGate(job.log)!.gateId, 'skip');
    expect(await job.done).toBe('done');
    expect(s().gridState).toBe(open);
    expect(s().gridState!.template.id).toBe(here.id);
    expect(s().commandExecutor!.canUndo()).toBe(true);
    expect(s().commandExecutor!.historyDepth()).toBe(1);
  });

  spec('ASST-34', 'moves the map once the user approves under Autopilot', async () => {
    const job = await start([toolTurn([SWITCH]), textTurn('Moved.')], 'yolo');
    answerGate(job.log, pendingGate(job.log)!.gateId, 'allow');
    expect(await job.done).toBe('done');
    expect(s().gridState!.template.id).toBe(other.id);
    expect(s().commandExecutor!.canUndo()).toBe(false);
  });

  spec('ASST-34', 'still waits after the user approved the rest of the job', async () => {
    const open = s().gridState;
    const job = await start([toolTurn([TREE]), toolTurn([SWITCH]), textTurn('Moved.')], 'strict');
    expect(pendingGate(job.log)).toMatchObject({ callId: 'tr' });
    answerGate(job.log, pendingGate(job.log)!.gateId, 'allow-rest');
    await flush();
    expect(pendingGate(job.log)).toMatchObject({ scope: 'tool', callId: 'sw' });
    expect(s().gridState).toBe(open);
    // Its question cannot be answered by approving the rest, which the edit's question offered.
    const asked = eventsOf(job.log).flatMap((e) => (e.kind === 'gateAsked' ? [[e.callId, e.offersRest === true]] : []));
    expect(asked).toEqual([['tr', true], ['sw', false]]);
    answerGate(job.log, pendingGate(job.log)!.gateId, 'skip');
    expect(await job.done).toBe('done');
    expect(s().gridState!.template.id).toBe(here.id);
  });

  spec('ASST-34', 'asks in words that say the undo history is discarded, where the browser keeps one map', async () => {
    const job = await start([toolTurn([SWITCH]), textTurn('Moved.')], 'yolo');
    expect(pendingGate(job.log)!.summary).toContain(translate('agent.dc_history_discarded'));
    answerGate(job.log, pendingGate(job.log)!.gateId, 'skip');
    await job.done;
  });

  spec('ASST-34', 'asks in words that say the open map stays in Maps, where the browser keeps each map, and answers the same', async () => {
    __setLiveMaps(createMapLibrary(memoryMapBackend()), tabWorld().open().ports);
    try {
      const job = await start([toolTurn([SWITCH]), textTurn('Moved.')], 'yolo');
      const asked = pendingGate(job.log)!.summary;
      expect(asked).toContain(translate('agent.dc_left_map_kept'));
      expect(asked).not.toContain(translate('agent.dc_history_discarded'));
      answerGate(job.log, pendingGate(job.log)!.gateId, 'allow');
      await job.done;
      const told = eventsOf(job.log).flatMap((e) => (e.kind === 'toolResult' && e.callId === 'sw' ? [e.content] : [])).join(' ');
      expect(told).toContain('stays in Maps');
      expect(told).not.toContain('discarded');
    } finally {
      autosave.clear();
      __setLiveMaps();
    }
  });

  spec('ASST-34', 'is offered no action on the maps this browser keeps beyond reading them', async () => {
    __setLiveMaps(createMapLibrary(memoryMapBackend()), tabWorld().open().ports);
    try {
      const deps = { ...makeToolDeps({ vision: false, session: agentSessionPort }), listAppActions: () => listCommands() };
      const listed = await createExecutor(deps).execute({ callId: 'l', name: 'list_app_actions', args: {} });
      const ids = (JSON.parse(listed.content) as { id: string }[]).map((row) => row.id);
      expect(ids.filter((id) => id.startsWith('maps.'))).toEqual(['maps.library', 'maps.list']);
      expect(ids).toContain('planets.switch');
      for (const id of ['maps.rename', 'maps.duplicate', 'maps.open_in_tab', 'maps.download', 'maps.open', 'maps.delete']) {
        const ran = await createExecutor(deps).execute({ callId: id, name: 'run_app_action', args: { id, map: 'any' } });
        expect(ran.isError, id).toBe(true);
      }
    } finally {
      autosave.clear();
      __setLiveMaps();
    }
  });
});
