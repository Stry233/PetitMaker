import { describe, expect, it } from 'vitest';
import { PROTOCOL } from '../../../agent/core/protocol';
import { createToolHost } from '../../../agent/exec/tool-host';
import { buildSystemPrompt } from '../../../agent/prompts';
import { SKILLS } from '../../../agent/skills';
import { buildMapContext, executeToolCall, TOOL_NAMES, TOOLS, type AgentToolDeps } from '../../../agent/tools';
import { toJsonSchema } from '../../../agent/tools/schema';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor } from '../../../state/executor';
import { makeState } from '../../_support/map-state';

/** A host over a detached map, wiring `extra` beside the map and its executor. */
function hostWith(extra: Partial<AgentToolDeps> = {}) {
  const state = makeState(24, 24);
  const rules = createDefaultRegistry();
  const executor = createExecutor(state, rules);
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => executor, getRegion: () => [], takenBack: new Map(), ...extra };
  let calls = 0;
  return { state, rules, deps, host: createToolHost({ deps, rules, execute: (call) => executeToolCall({ id: `test-${++calls}`, ...call }, deps) }) };
}

const names = async (host: ReturnType<typeof hostWith>['host']) => (await host.tools()).map((tool) => tool.name);

/** The tools that have no answer without the page: its rendered map, its selection, its commands, its notes' editing. */
const PAGE_TOOLS = ['view_map', 'get_selection', 'list_app_actions', 'run_app_action', 'set_annotation', 'remove_annotation'];

describe('a tool host', () => {
  it('[ASST-101] offers a host without the page every tool but the page\'s and the loop\'s own, as the registry words them', async () => {
    const { host } = hostWith();
    const offered = await host.tools();
    const left = [...Object.values(PROTOCOL), ...PAGE_TOOLS];
    expect(offered.map((tool) => tool.name)).toEqual(TOOL_NAMES.filter((name) => !left.includes(name)));
    for (const tool of offered) {
      const spec = TOOLS[tool.name as keyof typeof TOOLS];
      expect(tool.description).toBe(spec.description);
      expect(tool.parameters).toEqual(toJsonSchema(spec.input));
    }
    expect(offered.filter((tool) => tool.readOnly).map((tool) => tool.name)).toContain('inspect_region');
    expect(offered.filter((tool) => tool.readOnly).map((tool) => tool.name)).not.toContain('paint_terrain');
    expect(offered.find((tool) => tool.name === 'run_script')?.readOnly).toBe(false);
  });

  it('[ASST-101] offers each of the page\'s tools once the host wires what it needs, and never one the loop answers', async () => {
    expect(await names(hostWith({ snapshot: async () => null }).host)).toContain('view_map');
    expect(await names(hostWith({ getSelectedBlock: () => null }).host)).toContain('get_selection');
    const commands = await names(hostWith({ listAppActions: () => [] }).host);
    expect(commands).toContain('list_app_actions');
    expect(commands).not.toContain('run_app_action');
    const all = await names(hostWith({
      snapshot: async () => null, getSelectedBlock: () => null, listAppActions: () => [],
      runAppAction: async () => ({ ok: true }) as never, editAnnotations: () => true,
    }).host);
    expect(all).toEqual(TOOL_NAMES.filter((name) => !(Object.values(PROTOCOL) as string[]).includes(name)));
  });

  it('[ASST-101] answers a tool it does not offer as the assistant is answered for an unknown tool, and runs none', async () => {
    const { host, state } = hostWith();
    for (const name of ['view_map', PROTOCOL.plan, 'no_such_tool']) {
      expect(await host.call(name, {})).toEqual({ content: `Unknown tool "${name}".`, isError: true });
    }
    expect(state.objects.size).toBe(0);
  });

  it('[ASST-103] gives the rules, traits, catalogue and script kit as the assistant\'s own prompt holds them', async () => {
    const { host, rules } = hostWith();
    const prompt = buildSystemPrompt(rules);
    const listed = (await host.resources()).map((resource) => resource.uri);
    for (const part of ['rules', 'traits', 'catalog', 'script']) {
      const uri = `petitmaker://guide/${part}`;
      expect(listed).toContain(uri);
      const text = await host.read(uri);
      expect(text!.length).toBeGreaterThan(200);
      expect(prompt).toContain(text);
    }
  });

  it('[ASST-103] gives each skill as load_skill answers it, the list as list_skills does, and the map as an order opens with it', async () => {
    const { host, state, deps } = hostWith();
    const listed = (await host.resources()).map((resource) => resource.uri);
    for (const name of Object.keys(SKILLS)) {
      expect(listed).toContain(`petitmaker://skills/${name}`);
      expect(await host.read(`petitmaker://skills/${name}`)).toBe((await host.call('load_skill', { name })).content);
    }
    expect(await host.read('petitmaker://skills')).toBe((await host.call('list_skills', {})).content);
    await host.call('paint_terrain', { shape: 'rect', x1: 4, y1: 4, x2: 8, y2: 8, terrain: 'mountain', elevation: 1 });
    expect(await host.read('petitmaker://map')).toBe(buildMapContext(state, [], deps));
    expect(await host.read('petitmaker://skills/no-such-skill')).toBeUndefined();
    expect(await host.read('file:///etc/hosts')).toBeUndefined();
  });
});
