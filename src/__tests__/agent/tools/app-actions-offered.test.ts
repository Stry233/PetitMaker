/**
 * The assistant is shown only the app actions this page can run: a command its browser, device or
 * edition lacks (`Command.offered`) is neither listed nor run.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { listCommands, runCommand, type Command } from '../../../editor/commands/run';
import { executeToolCall, type AgentToolDeps } from '../../../agent/tools';
import { makeState } from '../../_support/map-state';

function depsOver(table: Command[]): AgentToolDeps {
  const state = makeState(10, 10);
  const exec = createExecutor(state, createDefaultRegistry());
  return {
    getState: () => state, getExecutor: () => exec, getRegion: () => [],
    listAppActions: () => listCommands(table),
    runAppAction: (id, args) => runCommand(id, args, undefined, table),
  };
}

describe('app actions on a page that lacks one', () => {
  const ran: string[] = [];
  const probe = (name: string, offered?: Command['offered']): Command => ({
    id: `probe.${name}`, effect: 'outward', target: 'app', description: `A ${name} probe.`, labelKey: 'modal.settings_title', args: [],
    ...(offered ? { offered } : {}),
    invoke: () => { ran.push(name); return 'done'; },
  });
  const table = [probe('here'), probe('away', { now: () => false })];

  it('lists only the actions the page can run', async () => {
    const listed = await executeToolCall({ id: 'l', name: 'list_app_actions', input: {} }, depsOver(table));
    expect(listed.isError, listed.content).toBe(false);
    expect((JSON.parse(listed.content) as { id: string }[]).map((a) => a.id)).toEqual(['probe.here']);
  });

  it('refuses to run an action the page cannot run, saying so', async () => {
    const done = await executeToolCall({ id: 'r', name: 'run_app_action', input: { id: 'probe.away' } }, depsOver(table));
    expect(done.isError).toBe(true);
    expect(done.content).toMatch(/cannot run on this page/);
    expect(ran).not.toContain('away');
  });
});
