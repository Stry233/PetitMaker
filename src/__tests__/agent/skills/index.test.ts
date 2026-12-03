/**
 * The skill library contract. A skill is picked from name+description alone
 * (progressive disclosure: only those sit in the tool surface), so descriptions
 * must be one short line. A body is followed verbatim by the model, so every
 * tool or catalog id it names must exist.
 */
import { describe, expect, it } from 'vitest';
import { SKILLS } from '../../../agent/skills';
import { executeToolCall, wireSchemas, type AgentToolDeps } from '../../../agent/tools';
import { getAllItems, getCatalogItem } from '../../../state/catalog';

const TOOL_NAMES = new Set(wireSchemas().map((t) => t.name));
/** Non-tool snake_case wire names a body may legitimately use. */
const WIRE_NAMES = new Set(['map_context']);

describe('skill metadata shape', () => {
  it('every skill has kind, title, description and body', () => {
    for (const [name, s] of Object.entries(SKILLS)) {
      expect(['method', 'style'], `${name} kind`).toContain(s.kind);
      expect(s.title.trim().length, `${name} title`).toBeGreaterThan(0);
      expect(s.description.trim().length, `${name} description`).toBeGreaterThan(0);
      expect(s.body.trim().length, `${name} body`).toBeGreaterThan(200);
    }
  });

  it('skill names are load_skill-friendly kebab-case', () => {
    for (const name of Object.keys(SKILLS)) {
      expect(name).toMatch(/^[a-z]+(-[a-z]+)*$/);
    }
  });

  it('descriptions are one line and short enough to scan in the catalogue', () => {
    for (const [name, s] of Object.entries(SKILLS)) {
      expect(s.description, `${name} description has a newline`).not.toContain('\n');
      expect(s.description.length, `${name} description length`).toBeLessThanOrEqual(160);
    }
  });

  it('bodies stay small enough to load mid-job', () => {
    for (const [name, s] of Object.entries(SKILLS)) {
      expect(s.body.length, `${name} body length`).toBeLessThanOrEqual(5000);
    }
  });

  it('list_skills names every skill under its kind header', async () => {
    const out = (await executeToolCall({ id: 'l', name: 'list_skills', input: {} }, {} as AgentToolDeps)).content;
    expect(out).toContain('METHOD skills');
    // A kind with no skill prints no header.
    expect(out.includes('STYLE set pieces')).toBe(Object.values(SKILLS).some((s) => s.kind === 'style'));
    for (const [name, s] of Object.entries(SKILLS)) {
      expect(out, name).toContain(`- ${name}: ${s.description}`);
    }
  });
});

describe('skill bodies name only real things', () => {
  it('every snake_case token in a body or description is a registered tool name', () => {
    for (const [name, s] of Object.entries(SKILLS)) {
      const tokens = `${s.description}\n${s.body}`.match(/\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/g) ?? [];
      for (const tok of tokens) {
        expect(TOOL_NAMES.has(tok) || WIRE_NAMES.has(tok), `${name} names "${tok}"`).toBe(true);
      }
    }
  });

  it('every catalog-shaped id in a body resolves in the catalog', () => {
    const idRe = /\b(?:tree|flower|plant|shrub|path|bridge|ramp|building|facility)-[a-z][a-z0-9-]*\b/g;
    for (const [name, s] of Object.entries(SKILLS)) {
      for (const id of s.body.match(idRe) ?? []) {
        expect(getCatalogItem(id), `${name} names catalog id "${id}"`).toBeTruthy();
      }
    }
  });

  it('no body names set dressing the catalog cannot build', () => {
    // A noun no catalog item's name holds has no item to place, so skill prose must not promise
    // that the Agent can place it.
    const nouns = [['jetty', 'jetties'], ['pier', 'piers'], ['fountain', 'fountains'], ['lantern', 'lanterns'], ['fence', 'fences'], ['statue', 'statues'], ['gazebo', 'gazebos'], ['dock', 'docks']];
    const named = (noun: string): boolean => getAllItems().some((i) => new RegExp(`\\b${noun}\\b`, 'i').test(i.name.en));
    const ghosts = nouns.filter(([one]) => !named(one!)).flat();
    // With every noun named by an item there is nothing to find, and an empty pattern matches anything.
    if (ghosts.length === 0) return;
    const ghost = new RegExp(`\\b(${ghosts.join('|')})\\b`, 'i');
    for (const [name, s] of Object.entries(SKILLS)) {
      const hit = `${s.description}\n${s.body}`.match(ghost);
      expect(hit, `${name} names "${hit?.[0]}"`).toBeNull();
    }
  });

});
