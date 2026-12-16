/** What a working job's status says, read from its log alone. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { answerGate, askGate } from '../../../agent/core/loop/input/gates';
import { append, createLog, type SessionLog } from '../../../agent/core/log';
import { turnCount } from '../../../agent/core/loop/job/governor';
import { timeWorked } from '../../../agent/core/view/job-readings';
import { runJob, type LoopDeps } from '../../../agent/core/loop/loop';
import { derivePhase, deriveView } from '../../../agent/core/view/project-view';
import { createScriptedAdapter } from '../../_support/agent/scripted-adapter';
import { stubFacts } from '../../_support/tool-facts';
import type { Part, StopReason } from '../../../agent/core/types';
import { translateFor } from '../../../i18n/context';
import type { Translate } from '../../../i18n/keys';
import { joinList } from '../../../i18n/locale-info';
import { fmtClock } from '../../../ui/agent/derive/clock';
import { statusOf } from '../../../ui/agent/derive/status';
import { processNote, stepsLine } from '../../../ui/agent/derive/steps';

const call = (callId: string, name = 'draw_area'): Part => ({ kind: 'tool', callId, name, input: {}, argsDone: true });

/** A log whose clock the test moves. */
function clockedLog(): { log: SessionLog; clock: { at: number } } {
  const clock = { at: 1_000 };
  return { log: createLog(() => clock.at), clock };
}

function turn(log: SessionLog, parts: Part[], stop: StopReason = 'tool-calls'): number {
  return append(log, { kind: 'assistant', parts, stop }).seq;
}

function result(log: SessionLog, callId: string, name = 'draw_area'): void {
  append(log, { kind: 'toolResult', callId, name, content: 'ok', isError: false, write: true });
}

describe('the status of a working job', () => {
  spec('ASST-64', 'reads executing from a committed turn until every call of it has returned', () => {
    const { log } = clockedLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    expect(deriveView(log).phase).toBe('thinking');

    turn(log, [call('a'), call('b')]);
    expect(deriveView(log).phase).toBe('executing');
    result(log, 'a');
    expect(deriveView(log).phase).toBe('executing');
    result(log, 'b');
    expect(deriveView(log).phase).toBe('thinking');
    expect(derivePhase(log)).toBe('thinking');
  });

  spec('ASST-64', 'reads a call the user declined as returned, and an open question as waiting on the user', () => {
    const { log } = clockedLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    const seq = turn(log, [call('a')]);
    const gateId = askGate(log, { scope: 'tool', callId: 'a', turnSeq: seq, summary: 'Draw a hill' });
    expect(deriveView(log).phase).toBe('gated');
    answerGate(log, gateId, 'skip');
    expect(deriveView(log).phase).toBe('thinking');
  });

  spec('ASST-64', 'reads a reply still arriving as streaming, a call in it included, and a cut turn as running nothing', () => {
    const { log } = clockedLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    const arriving: Part = { kind: 'tool', callId: 'a', name: 'draw_area', input: {}, rawInput: '{"x":', argsDone: false };
    expect(deriveView(log, { live: [{ kind: 'reasoning', text: 'hm', done: false }] }).phase).toBe('thinking');
    expect(deriveView(log, { live: [arriving] }).phase).toBe('streaming');
    expect(deriveView(log, { live: [{ kind: 'text', text: 'On it', done: false }] }).phase).toBe('streaming');

    turn(log, [call('a')], 'aborted');
    expect(deriveView(log).phase).toBe('thinking');
  });

  spec('ASST-64', 'says the working word while a call runs and the writing word while its arguments arrive', () => {
    const t: Translate = (key, params) => translateFor('en', key, params);
    const word = (live?: Part[]): string => statusOf(deriveView(log, live ? { live } : {}), { connected: true }, 1_000, 1_000, t).word;
    const { log } = clockedLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    expect(word([{ kind: 'tool', callId: 'a', name: 'draw_area', input: {}, rawInput: '{"x":', argsDone: false }])).toBe(t('agent.status_writing'));

    turn(log, [call('a')]);
    expect(word()).toBe(t('agent.status_executing'));
  });

  spec('ASST-64', 'reads the same from a log that ends mid-step', () => {
    const { log } = clockedLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    turn(log, [call('a', 'delegate_task')]);
    const replayed = createLog();
    for (const e of log.events) replayed.events.push(e);
    expect(derivePhase(replayed)).toBe('executing');
    expect(deriveView(replayed).phase).toBe('executing');
  });
});

describe('what a working job said', () => {
  const said = (text: string, done = true): Part => ({ kind: 'text', text, done });

  spec('ASST-65', 'keeps the latest sentence while its calls run and after they return, until a newer one arrives', () => {
    const { log } = clockedLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    expect(deriveView(log).current?.says).toBeUndefined();

    expect(deriveView(log, { live: [said('The quay first', false)] }).current).toMatchObject({ says: 'The quay first', saysStreaming: true });
    turn(log, [said('The quay first.'), call('a')]);
    expect(deriveView(log).current?.says).toBe('The quay first.');
    expect(deriveView(log).current?.saysStreaming).toBeUndefined();
    result(log, 'a');
    expect(deriveView(log).current?.says).toBe('The quay first.');

    // A turn that says nothing leaves the sentence; one still arriving replaces it as it comes.
    turn(log, [call('b')]);
    expect(deriveView(log).current?.says).toBe('The quay first.');
    expect(deriveView(log, { live: [said('', false)] }).current?.says).toBe('The quay first.');
    expect(deriveView(log, { live: [said('Then the', false)] }).current?.says).toBe('Then the');
    result(log, 'b');
    turn(log, [said('Then the houses.'), call('c')]);
    expect(deriveView(log).current?.says).toBe('Then the houses.');
  });

  spec('ASST-65', 'keeps the sentence on a job that is held', () => {
    const { log } = clockedLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    turn(log, [said('The quay first.'), call('a')]);
    result(log, 'a');
    append(log, { kind: 'jobEnd', outcome: 'aborted' });
    const view = deriveView(log);
    expect(view.jobs[view.jobs.length - 1]?.says).toBe('The quay first.');
  });
});

describe('the progress of a working job', () => {
  spec('ASST-67', 'counts the turn in progress against the allowance the loop ends the job by', async () => {
    const { log } = clockedLog();
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    expect(deriveView(log, { turns: 3 }).turn).toEqual({ n: 1, of: 3 });
    turn(log, [call('a')]);
    expect(deriveView(log, { turns: 3 }).turn).toEqual({ n: 1, of: 3 });
    result(log, 'a');
    expect(deriveView(log, { turns: 3 }).turn).toEqual({ n: 2, of: 3 });
    expect(deriveView(log).turn).toEqual({ n: 2, of: turnCount(log).allowance });

    const calls = (callId: string) => ({ events: [{ t: 'done' as const, stop: 'tool-calls' as const, final: [{ callId, name: 'draw_area', args: {}, rawArgs: '{}' }] }] });
    const adapter = createScriptedAdapter([calls('b'), calls('c'), calls('d')]);
    const seen: (number | undefined)[] = [];
    const deps: LoopDeps = {
      adapter, model: 'scripted-model', system: '', tools: [], oversight: 'yolo', sameModel: true, maxTurns: 3,
      executor: {
        async execute() { seen.push(deriveView(log, { turns: 3 }).turn?.n); return { content: 'ok', isError: false }; },
        facts: stubFacts(), describe: (c) => c.name,
      },
      signal: new AbortController().signal, undoStackSize: () => 0, sleep: async () => {},
    };
    expect(await runJob(log, deps)).toBe('capped');
    // The job had one turn behind it, so its allowance of three ends it after two more.
    expect(seen).toEqual([2]);
    expect(turnCount(log, 3)).toEqual({ used: 3, allowance: 3, left: 0 });
    expect(deriveView(log).turn).toBeUndefined();
  });

  spec('ASST-67', 'says the time worked and how many edits the job has made so far', () => {
    const t: Translate = (key, params) => translateFor('en', key, params);
    const { log, clock } = clockedLog();
    const fact = (): string | undefined => statusOf(deriveView(log), { connected: true }, clock.at, clock.at, t).fact;
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    clock.at += 10_000;
    const time = fmtClock(10)!;
    expect(fact()).toBe(t('agent.status_worked_no_edits', { time }));

    turn(log, [call('a')]);
    append(log, { kind: 'toolResult', callId: 'a', name: 'draw_area', content: 'ok', isError: false, write: true, detail: { cells: 3 } });
    expect(fact()).toBe(t('agent.status_worked_edits', { time, n: 3 }));
  });

  spec('ASST-67', 'says the turn out of the allowance over the steps and beside the record while the job is in hand', () => {
    const t: Translate = (key, params) => translateFor('en', key, params);
    const join = (parts: readonly string[]): string => joinList('en', parts.filter((part) => part !== ''), { conjunction: false });
    const { log } = clockedLog();
    const allowance = 37;
    const read = () => {
      const view = deriveView(log, { turns: allowance });
      const job = view.current ?? view.jobs[view.jobs.length - 1]!;
      return { steps: stepsLine(job, view.turn, t, join), note: processNote(job, view.turn, t, join) };
    };
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    const first = t('agent.helper_turn', { n: 1, m: allowance });
    expect(read()).toEqual({ steps: first, note: first });

    turn(log, [call('a')]);
    result(log, 'a');
    const second = t('agent.steps_on_turn', { n: 2, m: allowance, steps: t('agent.dc_steps', { n: 1 }) });
    expect(read()).toEqual({ steps: second, note: second });

    append(log, { kind: 'paused' });
    expect(read()).toEqual({ steps: second, note: second });

    append(log, { kind: 'jobEnd', outcome: 'capped' });
    const ended = read();
    expect(ended.steps).toContain(t('agent.dc_steps', { n: 1 }));
    expect(ended.steps).not.toContain(String(allowance));
    expect(ended.note).not.toContain(String(allowance));
  });

  spec('ASST-67', 'counts time worked without the wait on an answer', () => {
    const { log, clock } = clockedLog();
    const at = (seconds: number) => { clock.at = 1_000 + seconds * 1_000; };
    append(log, { kind: 'order', text: 'build', mapContext: '' });
    at(10);
    const seq = turn(log, [call('a')]);
    at(12);
    const gateId = askGate(log, { scope: 'tool', callId: 'a', turnSeq: seq, summary: 'Draw a hill' });
    expect(deriveView(log).current!.worked).toEqual({ ms: 12_000 });
    at(60);
    answerGate(log, gateId, 'allow');
    at(61);
    result(log, 'a');
    const working = deriveView(log).current!;
    expect(working.worked).toEqual({ ms: 13_000, since: clock.at });
    expect(timeWorked(working, clock.at + 9_000)).toBe(22_000);

    at(70);
    append(log, { kind: 'jobEnd', outcome: 'aborted' });
    expect(deriveView(log).jobs[0]!.worked).toEqual({ ms: 22_000 });
  });
});
