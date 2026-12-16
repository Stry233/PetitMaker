/**
 * What stands at a centre and how a place entered from four sides is laid out: a focus in a group, and a cross of
 * walks with four quarters alike. Each runs through the tool the assistant calls.
 */
import { describe, expect } from 'vitest';
import { createDefaultRegistry } from '../../../rules';
import { createExecutor as createCommandExecutor } from '../../../state/executor';
import { createExecutor } from '../../../agent/exec/executor';
import type { AgentToolDeps } from '../../../agent/tools';
import { getCatalogItem } from '../../../state/catalog/catalog';
import { getPlacedObjectSize } from '../../../state/objects/object-geometry';
import { makeState } from '../../_support/map-state';
import { spec } from '../../_support/spec';

interface Box { x1: number; y1: number; x2: number; y2: number }

function world(box: Box) {
  const state = makeState(64, 64);
  const commands = createCommandExecutor(state, createDefaultRegistry());
  const region: { x: number; y: number }[] = [];
  for (let y = box.y1; y <= box.y2; y++) for (let x = box.x1; x <= box.x2; x++) region.push({ x, y });
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => commands, getRegion: () => region, interfaceLanguage: () => 'en' };
  const agent = createExecutor(deps);
  let n = 0;
  const run = async (code: string) => agent.execute({ name: 'run_script', args: { code }, callId: `t${n++}` } as never);
  /** What each cell of the selection holds, paving and thing, as one mark a cell. */
  const marks = (): Map<string, string> => {
    const out = new Map<string, string>();
    for (const o of state.objects.values()) {
      const { w, h } = getPlacedObjectSize(o);
      for (let dy = 0; dy < Math.ceil(h); dy++) {
        for (let dx = 0; dx < Math.ceil(w); dx++) {
          const k = `${Math.floor(o.position.x) + dx},${Math.floor(o.position.y) + dy}`;
          out.set(k, `${out.get(k) ?? ''}|${o.catalogId}`);
        }
      }
    }
    return out;
  };
  const things = (category: string) => [...state.objects.values()].filter((o) => getCatalogItem(o.catalogId)?.category === category);
  return { run, marks, things, state };
}

describe('a centre and a place entered from four sides', () => {
  spec('ASST-100', 'the focus of a floor stands in a group, with the same planting at the four corners about it', async () => {
    const w = world({ x1: 10, y1: 10, x2: 30, y2: 30 });
    const done = await w.run('S.c = court(region.inset(1), { open: ["south", "north"] }); const f = find("fountain")[0]; const made = centred(f.id, S.c); print(made.text); print(made.ok ? "stood" : "failed");');
    expect(done.content).toContain('stood');
    const near = w.things('flora').filter((o) => Math.abs(o.position.x - 20) <= 2 && Math.abs(o.position.y - 20) <= 2);
    expect(near).toHaveLength(4);
    expect(new Set(near.map((o) => o.catalogId)).size).toBe(1);
    // The four are images of one another across both middle lines of the floor.
    const at = new Set(near.map((o) => `${o.position.x},${o.position.y}`));
    expect(near.every((o) => at.has(`${40 - o.position.x},${o.position.y}`) && at.has(`${o.position.x},${40 - o.position.y}`))).toBe(true);
  });

  spec('ASST-100', 'a place entered from four sides has a walk from each side to its centre and four quarters alike', async () => {
    const box = { x1: 10, y1: 10, x2: 28, y2: 30 };
    const w = world(box);
    const done = await w.run('S.x = cross(region); print(S.x.ok ? "built" : "failed", S.x.quarters.length, S.x.gates.length); print(S.x.text);');
    expect(done.content).toContain('built 4 4');
    const marks = w.marks();
    // Paving reaches the middle of every side.
    for (const [x, y] of [[19, 10], [19, 30], [10, 20], [28, 20]] as const) expect(marks.get(`${x},${y}`) ?? '', `${x},${y}`).toContain('path-');
    // Every cell reads the same as its image across both middle lines.
    let off = 0;
    for (let y = box.y1; y <= box.y2; y++) {
      for (let x = box.x1; x <= box.x2; x++) {
        const here = marks.get(`${x},${y}`) ?? '';
        if (here !== (marks.get(`${box.x1 + box.x2 - x},${y}`) ?? '') || here !== (marks.get(`${x},${box.y1 + box.y2 - y}`) ?? '')) off++;
      }
    }
    expect(off, done.content).toBe(0);
  });
});
