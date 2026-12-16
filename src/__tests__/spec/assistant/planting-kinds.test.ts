/**
 * What a job plants with: more kinds over more ground, a helper's own trees and flowers on its lead's paving,
 * and a wide planting laid one kind a row or bed. The planting runs through the tool the assistant calls.
 */
import { describe, expect } from 'vitest';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor as createCommandExecutor } from '../../../state/executor';
import { createExecutor } from '../../../agent/exec/executor';
import type { AgentToolDeps } from '../../../agent/tools';
import { drawPlanting, drawShortlist } from '../../../agent/tools/reading/shortlist';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { makeState } from '../../_support/map-state';
import { spec } from '../../_support/spec';

/** A fixed stream of numbers, so a draw is the same every run. */
function stream(seed: number): () => number {
  let a = seed;
  return () => { a = (a * 1664525 + 1013904223) % 4294967296; return a / 4294967296; };
}

function world(shortlist: AgentToolDeps['shortlist']) {
  const state = makeState(64, 64);
  const commands = createCommandExecutor(state, createDefaultRegistry());
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => commands, getRegion: () => [], interfaceLanguage: () => 'en', shortlist };
  const agent = createExecutor(deps);
  let n = 0;
  const run = async (code: string) => agent.execute({ name: 'run_script', args: { code }, callId: `t${n++}` } as never);
  /** The kind of flower or tree on each row of a rectangle, top to bottom; a row of two kinds reads as both. */
  const rows = (x1: number, y1: number, x2: number, y2: number): string[] => {
    const out: string[] = [];
    for (let y = y1; y <= y2; y++) {
      const kinds = new Set<string>();
      for (const o of state.objects.values()) {
        const category = getCatalogItem(o.catalogId)?.category;
        if ((category === 'flora' || category === 'tree') && o.position.y === y && o.position.x >= x1 && o.position.x <= x2) kinds.add(o.catalogId);
      }
      out.push([...kinds].sort().join('+'));
    }
    return out;
  };
  return { run, rows };
}

describe('what a job plants with', () => {
  spec('ASST-98', 'a job over more ground is given more kinds of tree, flower and paving', () => {
    const place = drawShortlist(stream(7), 400), island = drawShortlist(stream(7), 15000);
    expect([place.trees.length, place.flowers.length, place.accents ?? []]).toEqual([2, 3, []]);
    expect(island.trees.length).toBeGreaterThan(place.trees.length);
    expect(island.flowers.length).toBeGreaterThan(place.flowers.length);
    expect(new Set([...island.paving, ...(island.accents ?? [])]).size).toBeGreaterThan(new Set(place.paving).size);
    expect(new Set(island.flowers).size).toBe(island.flowers.length);
  });

  spec('ASST-98', "a helper builds with its lead's paving and with trees and flowers of its own", () => {
    const lead = drawShortlist(stream(3), 15000), taken = new Set<string>();
    const first = drawPlanting(lead, 900, taken, stream(5)), second = drawPlanting(lead, 900, taken, stream(5));
    for (const helper of [first, second]) {
      expect(helper.paving).toEqual(lead.paving);
      expect([...helper.trees, ...helper.flowers].filter((id) => [...lead.trees, ...lead.flowers].includes(id))).toEqual([]);
    }
    expect(first.flowers.filter((id) => second.flowers.includes(id))).toEqual([]);
    expect(first.trees.filter((id) => second.trees.includes(id))).toEqual([]);
  });

  spec('ASST-98', "a wide planting of one of the job's flowers stands in several kinds, one kind a bed", async () => {
    const shortlist = drawShortlist(stream(11), 4000);
    const w = world(shortlist);
    const done = await w.run('const p = plant(R(10, 10, 29, 19), palette.flowers[0]); print(p.ok ? "laid" : "not laid", p.text);');
    expect(done.content).toContain('laid');
    const rows = w.rows(10, 10, 29, 19);
    expect(rows.every((kinds) => kinds !== '' && !kinds.includes('+'))).toBe(true);
    expect(new Set(rows).size).toBeGreaterThanOrEqual(3);
    // No kind runs deeper than a bed of two rows.
    expect(rows.some((kind, i) => i >= 2 && rows[i - 1] === kind && rows[i - 2] === kind)).toBe(false);
  });

  spec('ASST-98', 'kinds named in a list are laid one kind a row, and a kind the order names stays alone', async () => {
    const shortlist = drawShortlist(stream(11), 4000);
    const w = world(shortlist);
    const [a, b] = shortlist.trees;
    await w.run(`print(plant(R(10, 10, 30, 22), ${JSON.stringify([a, b])}, { pattern: 'grid', every: 3 }).text);`);
    const orchard = w.rows(10, 10, 30, 22).filter((kinds) => kinds !== '');
    expect(orchard.every((kinds) => kinds === a || kinds === b)).toBe(true);
    expect(new Set(orchard).size).toBe(2);
    await w.run('print(plant(R(10, 30, 29, 39), palette.flowers[0], { one: true }).text);');
    expect(new Set(w.rows(10, 30, 29, 39))).toEqual(new Set([shortlist.flowers[0]]));
  });
});
