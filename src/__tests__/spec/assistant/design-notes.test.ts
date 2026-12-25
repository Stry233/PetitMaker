// @vitest-environment jsdom
/**
 * Design notes on the assistant's side: the notes the app makes of a map's record with no request to
 * a model, and the notes a shared map brought, which the receiver's model reads with each order
 * until they are removed, and only once the text check approved them.
 */
import { afterEach, beforeEach, describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { createDefaultRegistry } from '../../../rules';
import { makeTemplate } from '../../_support/map-state';
import { useEditorStore } from '../../../state/store';
import { __resetTextVerdicts, shownDesignNotes } from '../../../state/text-check/text-verdicts';
import { __resetTriedDesignNotes, reviewDesignNotes } from '../../../editor/review/background';
import { runCommand } from '../../../editor/commands/run';
import type { DesignNotes } from '../../../core/model/design-notes';
import { useAgentConnection, type ArmedConnection } from '../../../agent/connection/connection-store';
import { append, eventsOf } from '../../../agent/core/log';
import { sessionDesignNotes } from '../../../agent/boot';
import { deriveView } from '../../../agent/core/view/project-view';
import type { AdapterRequest } from '../../../agent/core/adapter';
import { createRunner } from '../../../agent/exec/runner';
import { createRunnerHost, type PanelRunner } from '../../../agent/exec/runner-host';
import { serializeLog } from '../../../agent/session/log-codec';
import { saveLog } from '../../../agent/session/persist';
import { readPref, writePref } from '../../../platform/storage/prefs';
import { createGridState } from '../../../core/model/planet/template';
import { editorPort } from '../../../editor/live/context';
import { useAgentSession } from '../../../agent/session/session-store';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import type { Scripted } from '../../_support/agent/scripted-connect';

vi.mock('../../../agent/providers/connect', async (real) => (await import('../../_support/agent/scripted-connect')).scriptedConnect(await real()));
// The check here refuses a text that holds the word it is told to refuse and allows every other.
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: async (parts: { field: string; text: string }[]) => {
    const refused = parts.filter((part) => part.text.includes('UNWELCOME'));
    return refused.length > 0 ? { allowed: false, reason: 'content', fields: refused.map((part) => part.field) } : { allowed: true };
  },
}));

const s = () => useEditorStore.getState();
const session = () => useAgentSession.getState();

async function flush(): Promise<void> {
  for (let i = 0; i < 100; i++) await Promise.resolve();
}

const textTurn = (text: string): ScriptedTurn => ({ events: [{ t: 'text', delta: text }, { t: 'done', stop: 'stop' }] });
/** One turn painting a mountain under the square of three cells whose first corner is (`at`, `at`). */
const paintAt = (callId: string, at: number): ScriptedTurn => {
  const args = { shape: 'rect', x1: at, y1: at, x2: at + 2, y2: at + 2, terrain: 'mountain', elevation: 1 };
  return { events: [{ t: 'done', stop: 'tool-calls', final: [{ callId, name: 'paint_terrain', args, rawArgs: JSON.stringify(args) }] }] };
};

const ARMED: ArmedConnection = { providerId: 'claude', apiKey: 'test-key', model: 'scripted-model', oversight: 'yolo' };

let closePage = () => {};
let requests: AdapterRequest[] = [];

/** The panel's runner on the open page, its provider answering with `turns`. */
function openPanel(turns: ScriptedTurn[]): PanelRunner {
  const adapter = createScriptedAdapter(turns);
  requests = adapter.requests;
  const host = createRunnerHost((cfg) => createRunner(Object.assign(cfg, { scripted: adapter } satisfies Scripted)));
  const runner = host.runner({ armed: ARMED, model: ARMED.model, connected: false, executor: s().commandExecutor, uiLocale: 'en' })!;
  closePage = host.attach();
  return runner;
}

/** Everything a request says to the model, as one text. */
const said = (request: AdapterRequest): string => JSON.stringify(request.messages);
/** The notes the app makes of the session on screen for the open map. */
const made = (): DesignNotes | undefined => sessionDesignNotes(session(), s().gridState!.template.id);

/** The notes a shared map brought: two jobs, the newest first. */
const BROUGHT: DesignNotes = {
  jobs: [
    { order: 'Give Safiri a home worth his name.', summary: 'The home stands: a sunset court behind the house and an oasis pool to the south-west.' },
    { order: 'Lay a path to the south gate.', summary: 'A packed-earth path runs from the door to the gate.' },
  ],
};

beforeEach(() => {
  localStorage.clear();
  session().clearSession();
  __resetTextVerdicts();
  __resetTriedDesignNotes();
  s().initMap(makeTemplate(30, 30), createDefaultRegistry());
  s().setRegion([], 'agent');
  useAgentConnection.getState().connectKey('claude', 'sk-ant-test');
});

afterEach(() => { closePage(); closePage = () => {}; });

describe('the design notes the app makes of a map\'s record', () => {
  spec('ASST-134', 'hold each job that built something, its order as typed and the assistant\'s closing words, newest first, and ask no model', async () => {
    const runner = openPanel([paintAt('hill', 4), textTurn('The hill is raised.'), textTurn('A hill is higher ground.'), paintAt('ridge', 12), textTurn('The ridge is laid.')]);
    runner.send('Raise a hill');
    await flush();
    runner.send('What is a hill?');
    await flush();
    runner.send('Add a ridge beside it');
    await flush();
    const asked = requests.length;
    expect(made()).toEqual({ jobs: [
      { order: 'Add a ridge beside it', summary: 'The ridge is laid.' },
      { order: 'Raise a hill', summary: 'The hill is raised.' },
    ] });
    expect(requests.length).toBe(asked);
  });

  spec('ASST-134', 'leave out a job that was taken back and a job made on another map', async () => {
    const runner = openPanel([paintAt('hill', 4), textTurn('The hill is raised.'), paintAt('ridge', 12), textTurn('The ridge is laid.')]);
    runner.send('Raise a hill');
    await flush();
    runner.send('Add a ridge beside it');
    await flush();
    const view = deriveView(session().log);
    const ridge = view.jobs.find((job) => job.orderText === 'Add a ridge beside it')!;
    append(session().log, { kind: 'rewound', orderSeq: ridge.orderSeq, undoIndex: ridge.checkpoints[0]!.undoIndex });
    expect(made()).toEqual({ jobs: [{ order: 'Raise a hill', summary: 'The hill is raised.' }] });
    expect(sessionDesignNotes(session(), 'another-planet')).toBeUndefined();
  });

  spec('ASST-134', 'hold nothing of the record but the orders and the closing words: no reasoning, tool result, provider block or connection stamp', async () => {
    const SECRET = 'sk-FAKESECRET1234567890abcdef';
    const runner = openPanel([paintAt('hill', 4), textTurn('The hill is raised.')]);
    runner.send('Raise a hill');
    await flush();
    // What a record also keeps beside a job's order and closing words.
    append(session().log, { kind: 'order', text: 'Raise another', mapContext: `context ${SECRET}`, mapId: s().gridState!.template.id });
    append(session().log, { kind: 'assistant', parts: [{ kind: 'reasoning', text: `thinking ${SECRET}`, done: true }], stop: 'stop', raw: { block: SECRET }, rawModel: SECRET });
    append(session().log, { kind: 'incident', error: { cls: 'auth', message: SECRET }, on: { provider: 'claude', model: SECRET, keyStamp: 1 } } as never);
    append(session().log, { kind: 'jobEnd', outcome: 'incident' });
    expect(made()).toEqual({ jobs: [{ order: 'Raise a hill', summary: 'The hill is raised.' }] });
    expect(JSON.stringify(made())).not.toContain(SECRET);
  });

  spec('ASST-134', 'a record with no job that built anything makes none', async () => {
    const runner = openPanel([textTurn('A hill is higher ground.')]);
    runner.send('What is a hill?');
    await flush();
    expect(eventsOf(session().log).some((event) => event.kind === 'jobEnd')).toBe(true);
    expect(made()).toBeUndefined();
  });
});

describe('the design notes are made only of jobs given on the map the tab holds', () => {
  /** A job that builds, ordered with `text` and closed with `summary`, on the map on screen. */
  async function built(text: string, summary: string, at: number): Promise<void> {
    const runner = openPanel([paintAt(`call-${at}`, at), textTurn(summary)]);
    runner.send(text);
    await flush();
    closePage();
    closePage = () => {};
  }
  /** A page load where the browser keeps one map: the map opens anew and the stored session is read. */
  function reload(): void {
    const saved = readPref('agentLogV3');
    session().clearSession();
    s().initMap(makeTemplate(30, 30), createDefaultRegistry());
    writePref('agentLogV3', saved);
    session().hydrate();
  }

  spec('ASST-134', 'a map imported into the tab on the same planet is offered nothing of the orders given on the map before it', async () => {
    await built('Build a house for my girlfriend Mira on a hill', 'The house for Mira stands on the hill.', 4);
    expect(made()?.jobs.length).toBe(1);

    const friend = createGridState(s().gridState!.template);
    // The editor tells the session as the tab takes a new map (`boot.ts:watchRestoredSession`).
    session().goOnWithNewMap();
    editorPort.installLoaded(friend, createDefaultRegistry());
    await flush();
    expect(s().gridState).toBe(friend);
    expect(made()).toBeUndefined();
    expect(JSON.stringify(made() ?? null)).not.toContain('Mira');

    // The friend's map gets notes of the jobs given on it alone.
    await built('Add a pond', 'The pond is dug.', 12);
    expect(made()).toEqual({ jobs: [{ order: 'Add a pond', summary: 'The pond is dug.' }] });
  });

  spec('ASST-134', 'a new map on the same planet is offered nothing of the map before, also after a reload', async () => {
    await built('Raise a hill', 'The hill is raised.', 4);
    session().storeOwed();
    const before = JSON.parse(readPref('agentLogV3')!) as { since: number; nextSeq: number };
    expect(before.since).toBe(1);
    session().goOnWithNewMap();
    s().initMap(makeTemplate(30, 30), createDefaultRegistry());
    expect(made()).toBeUndefined();
    // The browser keeps one map here: the session went on and is stored again with where the new map's orders begin.
    session().storeOwed();
    const after = JSON.parse(readPref('agentLogV3')!) as { since: number; nextSeq: number };
    expect(after.since).toBe(after.nextSeq);
    reload();
    expect(eventsOf(session().log).some((event) => event.kind === 'order')).toBe(true);
    expect(made()).toBeUndefined();
  });

  spec('ASST-134', 'a reload on the same map keeps its notes', async () => {
    await built('Raise a hill', 'The hill is raised.', 4);
    saveLog(session().log);
    reload();
    expect(made()).toEqual({ jobs: [{ order: 'Raise a hill', summary: 'The hill is raised.' }] });
  });

  spec('ASST-134', 'a conversation stored before the app kept where a map\'s orders begin makes no notes', async () => {
    await built('Raise a hill', 'The hill is raised.', 4);
    const stored = JSON.parse(serializeLog(session().log)) as Record<string, unknown>;
    delete stored.since;
    writePref('agentLogV3', JSON.stringify(stored));
    session().clearSession();
    s().initMap(makeTemplate(30, 30), createDefaultRegistry());
    writePref('agentLogV3', JSON.stringify(stored));
    session().hydrate();
    expect(eventsOf(session().log).some((event) => event.kind === 'order')).toBe(true);
    expect(made()).toBeUndefined();
  });

  spec('ASST-134', 'the map a tab goes back to, as a cancelled hand repair does, has its notes again', async () => {
    await built('Raise a hill', 'The hill is raised.', 4);
    const first = s().gridState!;
    session().goOnWithNewMap();
    s().loadMap(createGridState(first.template), createDefaultRegistry());
    expect(made()).toBeUndefined();
    session().backOnMapLeft();
    s().loadMap(first, createDefaultRegistry());
    expect(made()).toEqual({ jobs: [{ order: 'Raise a hill', summary: 'The hill is raised.' }] });
  });
});

describe('the design notes a shared map brought', () => {
  spec('ASST-135', 'are sent to the model with each order as quoted material, and with no order once they are removed', async () => {
    s().gridState!.designNotes = BROUGHT;
    await reviewDesignNotes();
    const runner = openPanel([textTurn('Noted.'), textTurn('Noted again.'), textTurn('Noted once more.')]);

    runner.send('Add a pond');
    await flush();
    expect(said(requests[0]!)).toContain('DESIGN NOTES');
    expect(said(requests[0]!)).toContain('Give Safiri a home worth his name.');
    expect(said(requests[0]!)).toContain('A packed-earth path runs from the door to the gate.');
    // The notes stand inside the order's quoted map context, never as words of the user's own.
    const order = requests[0]!.messages.find((message) => message.role === 'user' && message.text.includes('Add a pond'))!;
    expect(order.role === 'user' && order.text.indexOf('DESIGN NOTES')).toBeLessThan(order.role === 'user' ? order.text.indexOf('</map_context>') : 0);

    runner.send('Add a second pond');
    await flush();
    expect(said(requests[1]!)).toContain('Give Safiri a home worth his name.');

    expect((await runCommand('map.design_notes_remove')).ok).toBe(true);
    expect(s().gridState!.designNotes).toBeUndefined();
    runner.send('Add a third pond');
    await flush();
    expect(said(requests[2]!)).not.toContain('Give Safiri a home worth his name.');
    expect(said(requests[2]!)).not.toContain('DESIGN NOTES');
  });

  spec('ASST-135', 'are in every request of a job once, and never in the stored conversation', async () => {
    s().gridState!.designNotes = BROUGHT;
    await reviewDesignNotes();
    const runner = openPanel([paintAt('hill', 4), textTurn('The hill is raised.')]);
    runner.send('Raise a hill');
    await flush();
    expect(requests.length).toBe(2);
    for (const request of requests) expect(said(request).split('DESIGN NOTES').length - 1).toBe(1);
    // What the browser keeps of the conversation holds no word of them: removing them leaves none behind.
    expect(serializeLog(session().log)).not.toContain('Give Safiri a home worth his name.');
    expect(JSON.stringify(eventsOf(session().log))).not.toContain('DESIGN NOTES');
  });

  spec('ASST-135', 'a job held and continued after they were removed sends none', async () => {
    s().gridState!.designNotes = BROUGHT;
    await reviewDesignNotes();
    let runner: PanelRunner | undefined;
    runner = openPanel([paintAt('hill', 4), () => { runner!.stop(); return [{ t: 'done', stop: 'stop' }]; }, textTurn('The hill is raised.')]);
    runner.send('Raise a hill');
    await flush();
    expect(deriveView(session().log).held).toEqual({ why: 'stopped' });
    expect(said(requests[0]!)).toContain('Give Safiri a home worth his name.');

    expect((await runCommand('map.design_notes_remove')).ok).toBe(true);
    runner.resume();
    await flush();
    const after = requests[requests.length - 1]!;
    expect(requests.length).toBeGreaterThan(2);
    expect(said(after)).toContain('Raise a hill');
    expect(said(after)).not.toContain('DESIGN NOTES');
    expect(said(after)).not.toContain('Give Safiri a home worth his name.');
  });

  spec('ASST-135', 'are neither shown nor sent before the text check has approved them, nor once it refused one of their texts', async () => {
    s().gridState!.designNotes = BROUGHT;
    const runner = openPanel([textTurn('Noted.'), textTurn('Noted again.')]);
    expect(shownDesignNotes(s().gridState)).toBeNull();
    runner.send('Add a pond');
    await flush();
    expect(said(requests[0]!)).not.toContain('DESIGN NOTES');

    s().gridState!.designNotes = { jobs: [BROUGHT.jobs[0]!, { order: 'An UNWELCOME order', summary: 'Done.' }] };
    await reviewDesignNotes();
    expect(shownDesignNotes(s().gridState)).toBeNull();
    runner.send('Add a second pond');
    await flush();
    expect(said(requests[1]!)).not.toContain('DESIGN NOTES');
    expect(said(requests[1]!)).not.toContain('Give Safiri a home worth his name.');
  });
});
