import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultRegistry } from '../../../rules';
import { makeState, makeExecutor } from '../../_support/map-state';
import { createScriptedAdapter, type ScriptedTurn } from '../../_support/agent/scripted-adapter';
import type { Scripted } from '../../_support/agent/scripted-connect';
import { eventsOf } from '../../../agent/core/log';
import { deriveView } from '../../../agent/core/view/project-view';
import type { SessionEvent } from '../../../agent/core/types';
import type { AgentToolDeps } from '../../../agent/tools';
import { useAgentSession } from '../../../agent/session/session-store';
import { createRunner, type RunnerConfig } from '../../../agent/exec/runner';
import { agentSessionPort } from '../../../agent/exec/session-port';

vi.mock('../../../agent/providers/connect', async (real) => (await import('../../_support/agent/scripted-connect')).scriptedConnect(await real()));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: async () => ({ allowed: true }),
}));

const KEEP = "S.kept = 'lantern row'; print('P=' + JSON.stringify(palette) + '=P');";
const READ = "print('S=' + String(S.kept) + '=S'); print('P=' + JSON.stringify(palette) + '=P');";

function script(callId: string, code: string): ScriptedTurn {
  const args = { code };
  return { events: [{ t: 'done', stop: 'tool-calls', final: [{ callId, name: 'run_script', args, rawArgs: JSON.stringify(args) }] }] };
}
const done: ScriptedTurn = { events: [{ t: 'text', delta: 'Done.' }, { t: 'done', stop: 'stop' }] };
const outage: ScriptedTurn = { error: { cls: 'unknown', detail: 'the provider failed' } };

/** One map for every launch, as the editor's open map is. */
function oneMap(): () => AgentToolDeps {
  const state = makeState(20, 20);
  const exec = makeExecutor(state);
  return () => ({ getState: () => state, getExecutor: () => exec, getRegion: () => [] });
}

function config(turns: ScriptedTurn[], makeToolDeps = oneMap()): RunnerConfig & Scripted & { scripted: ReturnType<typeof createScriptedAdapter> } {
  const source = createScriptedAdapter(turns);
  return {
    providerId: 'claude', apiKey: 'test-key', model: 'scripted-model', oversight: 'yolo',
    makeToolDeps, registry: createDefaultRegistry(), session: agentSessionPort,
    scripted: {
      requests: source.requests,
      // The reply draft is a request of its own, kept off the job's scripted turns.
      async *stream(request, signal) {
        if (request.tools.length === 0) yield { t: 'done', stop: 'stop' };
        else yield* source.stream(request, signal);
      },
      listModels: (signal) => source.listModels(signal),
    },
  };
}

async function settled(runner: ReturnType<typeof createRunner>): Promise<void> {
  await vi.waitFor(() => { expect(runner.active()).toBe(false); }, { timeout: 5000 });
}

function results(): string[] {
  return eventsOf(useAgentSession.getState().log)
    .filter((e): e is Extract<SessionEvent, { kind: 'toolResult' }> => e.kind === 'toolResult')
    .map((e) => e.content);
}
const between = (text: string, mark: string): string | undefined => new RegExp(`${mark}=(.*)=${mark}`).exec(text)?.[1];

beforeEach(() => {
  useAgentSession.getState().clearSession();
});

describe('what a job keeps while it is held', () => {
  it.each([
    ['Continue', (runner: ReturnType<typeof createRunner>) => runner.resume()],
    ['a typed note', (runner: ReturnType<typeof createRunner>) => runner.send('carry on with the lanterns')],
  ])('[ASST-56] a job taken on again by %s still has what its scripts kept and the materials drawn for it', async (_how, takeOn) => {
    const runner = createRunner(config([script('s1', KEEP), outage, script('s2', READ), done]));
    runner.send('build a lantern row');
    await settled(runner);
    expect(deriveView(useAgentSession.getState().log).phase).toBe('incident');

    takeOn(runner);
    await settled(runner);

    const [first, second] = results();
    expect(between(second!, 'S')).toBe('lantern row');
    expect(between(second!, 'P')).toBe(between(first!, 'P'));
  });

  it('[ASST-56] a new order starts with nothing an earlier job kept', async () => {
    const runner = createRunner(config([script('s1', KEEP), done, script('s2', READ), done]));
    runner.send('build a lantern row');
    await settled(runner);
    runner.send('now a pond');
    await settled(runner);

    expect(between(results()[1]!, 'S')).toBe('undefined');
  });

  it('[ASST-56] a job continued after a reload is told that what its scripts kept and its materials are gone', async () => {
    const makeToolDeps = oneMap();
    const before = createRunner(config([script('s1', KEEP), outage], makeToolDeps));
    before.send('build a lantern row');
    await settled(before);

    // A reloaded page runs the restored session through a runner that holds nothing of the job.
    const cfg = config([script('s2', READ), done], makeToolDeps);
    const after = createRunner(cfg);
    after.resume();
    await settled(after);

    expect(between(results()[1]!, 'S')).toBe('undefined');
    const told = cfg.scripted.requests[0]!.messages.flatMap((m) => ('text' in m && m.role === 'user' ? [m.text] : [])).join('\n');
    expect(told).toMatch(/reloaded/);
    expect(told).toMatch(/\bS\b.*empty/);
    expect(told).toMatch(/palette\.main/);
  });
});
