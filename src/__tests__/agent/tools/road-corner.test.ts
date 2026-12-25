import { describe, it, expect } from 'vitest';
import { EventBus } from '../../../core/commands/event-bus';
import { createDefaultRegistry } from '../../../rules';
import { type EditorEvents } from '../../../state/editing/events';
import { ToolType } from '../../../state/editing/vocabulary';
import { makeState } from '../../_support/map-state';
import { executeToolCall, type AgentToolDeps } from '../../../agent/tools';
import { createExecutor } from '../../../state/executor';
import { roadLookup } from '../../../state/objects/object-index';
import { roadCellShape } from '../../../core/domain/edge-cut/road-cut-states';
import { roadBodyElements } from '../../../view/shared/road/shape';
import { CORNER_POS, type CornerPos } from '../../../core/model/corners';
import type { GridState } from '../../../core/model/types';
import { SandboxWorld } from '../../../editor/sandbox/demo-world';

const ROAD = 'path-overgrown-dirt';
const AT = { x: 5, y: 5 };
/** The road at `AT` and the cell that joins it on each side; `alone` has none. */
const JOINED = {
  W: [AT, { x: 4, y: 5 }], E: [AT, { x: 6, y: 5 }], N: [AT, { x: 5, y: 4 }], S: [AT, { x: 5, y: 6 }], alone: [AT],
} as const;
type Join = keyof typeof JOINED;
/** The corners away from the joined side, the only ones a joined road's shapes cut. */
const FAR: Record<Exclude<Join, 'alone'>, readonly CornerPos[]> = { W: ['TR', 'BR'], E: ['TL', 'BL'], N: ['BL', 'BR'], S: ['TL', 'TR'] };
const SQUARE = ['square', 'square', 'square', 'square'];

const call = (name: string, input: Record<string, unknown>) => ({ id: 't1', name, input });

function depsOn(state: GridState, executor = createExecutor(state, createDefaultRegistry(), new EventBus<EditorEvents>())): AgentToolDeps {
  return { getState: () => state, getExecutor: () => executor, getRegion: () => [], takenBack: new Map() };
}

async function mapWith(join: Join): Promise<{ state: GridState; deps: AgentToolDeps }> {
  const state = makeState(12, 12);
  const deps = depsOn(state);
  expect((await executeToolCall(call('build_road', { catalogId: ROAD, cells: JOINED[join], smooth: 'off' }), deps)).isError).toBe(false);
  return { state, deps };
}

const trim = (deps: AgentToolDeps, corner: CornerPos, style: string) =>
  executeToolCall(call('trim_corner', { ...AT, corner, style, layer: 'road' }), deps);

const stored = (state: GridState) => roadLookup(state)(AT.x, AT.y)?.corners ?? SQUARE;

/** What the road surface draws of the cell at `AT`: the corners of the cell its outline leaves out, and whether a curve bounds it. */
function drawn(state: GridState): string {
  const els = roadBodyElements(roadCellShape(roadLookup(state), roadLookup(state)(AT.x, AT.y)!), { x: 0, y: 0, w: 1, h: 1 });
  const ends = new Set(els.flatMap((e) => [e.a, e.b]).map(([u, v]) => `${u},${v}`));
  const point: Record<CornerPos, string> = { TL: '0,0', TR: '1,0', BL: '0,1', BR: '1,1' };
  const cut = CORNER_POS.filter((c) => !ends.has(point[c]));
  if (cut.length === 0) return 'whole';
  return `${cut.join('+')} ${els.some((e) => e.kind === 'arc') ? 'round' : cut.length === 2 ? 'wedge' : 'straight'}`;
}

/** Every shape the pointer's corner tool leaves on the road at `AT`, by what is drawn, with the corners it stores for it. */
async function pointerShapes(join: Join): Promise<Map<string, string[]>> {
  const world = new SandboxWorld(undefined, { base: makeState(12, 12) });
  await executeToolCall(call('build_road', { catalogId: ROAD, cells: JOINED[join], smooth: 'off' }), depsOn(world.state, world.executor));
  world.pick({ tool: ToolType.EdgeCut });
  const shapes = new Map<string, string[]>();
  for (let press = 0; press < 24; press++) {
    world.click({ x: AT.x + 0.5, y: AT.y + 0.5 });
    shapes.set(drawn(world.state), [...stored(world.state)]);
  }
  return shapes;
}

describe('trim_corner on a road', () => {
  for (const join of ['W', 'E', 'N', 'S'] as const) {
    it(`cuts the corner it names on a road joined on its ${join}, as the pointer's corner tool stores it`, async () => {
      const pointer = await pointerShapes(join);
      for (const corner of FAR[join]) {
        for (const [style, shape] of [['fan', 'round']] as const) {
          const { state, deps } = await mapWith(join);
          const result = await trim(deps, corner, style);
          expect(result.isError, `${corner} ${style}: ${result.content}`).toBe(false);
          expect(drawn(state), `${corner} ${style}`).toBe(`${corner} ${shape}`);
          if (style === 'fan') expect(stored(state), `${corner} ${style}`).toEqual(pointer.get(`${corner} ${shape}`));
        }
      }
    });

    it(`keeps the corners on the joined side of a road joined on its ${join} square`, async () => {
      for (const corner of CORNER_POS.filter((c) => !FAR[join].includes(c))) {
        const { state, deps } = await mapWith(join);
        const result = await trim(deps, corner, 'fan');
        expect(result.isError).toBe(true);
        expect(result.content).toMatch(/structurally locked/);
        expect(stored(state)).toEqual(SQUARE);
      }
    });
  }

  it('refuses to cut a road standing alone', async () => {
    for (const corner of CORNER_POS) {
      for (const style of ['fan', 'tri'] as const) {
        const { state, deps } = await mapWith('alone');
        expect((await trim(deps, corner, style)).isError).toBe(true);
        expect(drawn(state)).toBe('whole');
      }
    }
  });

  it('refuses endpoint straight cuts and a second rounded corner', async () => {
    const { state, deps } = await mapWith('E');
    expect((await trim(deps, 'TL', 'tri')).isError).toBe(true);
    expect((await trim(deps, 'TL', 'fan')).isError).toBe(false);
    expect((await trim(deps, 'BL', 'fan')).isError).toBe(true);
    expect(drawn(state)).toBe('TL round');
    expect((await trim(deps, 'TL', 'square')).isError).toBe(false);
    expect(drawn(state)).toBe('whole');
  });
});
