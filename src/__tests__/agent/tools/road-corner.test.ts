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
        for (const [style, shape] of [['fan', 'round'], ['tri', 'straight']] as const) {
          const { state, deps } = await mapWith(join);
          const result = await trim(deps, corner, style);
          expect(result.isError, `${corner} ${style}: ${result.content}`).toBe(false);
          expect(drawn(state), `${corner} ${style}`).toBe(`${corner} ${shape}`);
          expect(stored(state), `${corner} ${style}`).toEqual(pointer.get(`${corner} ${shape}`));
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

  it('cuts any corner of a road standing alone, turning it as the pointer tool does', async () => {
    const pointer = await pointerShapes('alone');
    for (const corner of CORNER_POS) {
      for (const [style, shape] of [['fan', 'round'], ['tri', 'straight']] as const) {
        const { state, deps } = await mapWith('alone');
        expect((await trim(deps, corner, style)).isError).toBe(false);
        expect(drawn(state), `${corner} ${style}`).toBe(`${corner} ${shape}`);
      }
    }
    // Every shape the pointer tool reaches on a lone road is one the tool can be asked for.
    for (const shape of pointer.keys()) expect(shape).toMatch(/^(whole|(TL|TR|BL|BR) (round|straight)|(TL\+TR|TL\+BL|TR\+BR|BL\+BR) wedge)$/);
  });

  it('rounds both far corners into the wedge and squares one of them again', async () => {
    const { state, deps } = await mapWith('E');
    expect((await trim(deps, 'TL', 'fan')).isError).toBe(false);
    expect((await trim(deps, 'BL', 'fan')).isError).toBe(false);
    expect(drawn(state)).toBe('TL+BL wedge');
    expect(stored(state)).toEqual((await pointerShapes('E')).get('TL+BL wedge'));
    expect((await trim(deps, 'TL', 'square')).isError).toBe(false);
    expect(drawn(state)).toBe('BL round');
    expect((await trim(deps, 'BL', 'square')).isError).toBe(false);
    expect(drawn(state)).toBe('whole');
  });

  it('refuses a cut no road shape has, says what lands instead and leaves the road as it was', async () => {
    const { state, deps } = await mapWith('N');
    expect((await trim(deps, 'BL', 'tri')).isError).toBe(false);
    const before = [...stored(state)];
    // A straight cut takes the whole cell, so it stands beside no other cut.
    for (const style of ['fan', 'tri'] as const) {
      const result = await trim(deps, 'BR', style);
      expect(result.isError, style).toBe(true);
      expect(result.content).toBe(
        `A road cell takes one cut, or a fan on both corners of one side, so BR of (5,5) cannot be cut to ${style} beside its cut at BL (tri).`
        + ` What lands on this road as it is: BL fan. To cut BR to ${style}, trim BL to square first.`,
      );
      expect(stored(state)).toEqual(before);
    }
    // Both ways the refusal names land: the cut corner takes another shape, and the other corner is cut once that one is square.
    expect((await trim(deps, 'BL', 'fan')).isError).toBe(false);
    expect(drawn(state)).toBe('BL round');
    expect((await trim(deps, 'BL', 'square')).isError).toBe(false);
    expect((await trim(deps, 'BR', 'tri')).isError).toBe(false);
    expect(drawn(state)).toBe('BR straight');
  });

  it('names no request that lands where the wedge leaves none, and every one a lone road takes', async () => {
    const wedge = await mapWith('E');
    await trim(wedge.deps, 'TL', 'fan');
    await trim(wedge.deps, 'BL', 'fan');
    expect((await trim(wedge.deps, 'TL', 'tri')).content).toBe(
      'A road cell takes one cut, or a fan on both corners of one side, so TL of (5,5) cannot be cut to tri beside its cut at BL (fan).'
      + ' To cut TL to tri, trim BL to square first.',
    );
    const lone = await mapWith('alone');
    await trim(lone.deps, 'TR', 'fan');
    const refused = await trim(lone.deps, 'BL', 'fan');
    expect(refused.content).toBe(
      'A road cell takes one cut, or a fan on both corners of one side, so BL of (5,5) cannot be cut to fan beside its cut at TR (fan).'
      + ' What lands on this road as it is: TL fan, TR tri, BR fan. To cut BL to fan, trim TR to square first.',
    );
    for (const [corner, style] of [['TL', 'fan'], ['TR', 'tri'], ['BR', 'fan']] as const) {
      const { deps } = await mapWith('alone');
      await trim(deps, 'TR', 'fan');
      expect((await trim(deps, corner, style)).isError, `${corner} ${style}`).toBe(false);
    }
  });
});
