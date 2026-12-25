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
/** The road at `AT` and the cells that join it: on one side, on two adjacent sides (`bend`), or none. */
const JOINED = {
  W: [AT, { x: 4, y: 5 }], E: [AT, { x: 6, y: 5 }], N: [AT, { x: 5, y: 4 }], S: [AT, { x: 5, y: 6 }],
  bend: [{ x: 4, y: 5 }, AT, { x: 5, y: 4 }], alone: [AT],
} as const;
type Join = keyof typeof JOINED;
/** The corners away from the joined side, the only ones an end tile's shapes cut. */
const FAR: Record<'W' | 'E' | 'N' | 'S', readonly CornerPos[]> = { W: ['TR', 'BR'], E: ['TL', 'BL'], N: ['BL', 'BR'], S: ['TL', 'TR'] };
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
  return `${cut.join('+')} ${els.some((e) => e.kind === 'arc') ? 'round' : 'straight'}`;
}

/** Every shape the pointer's corner tool leaves on the road at `AT`, by what is drawn, with the corners it stores for it. */
async function pointerShapes(join: Join): Promise<Map<string, string[]>> {
  const world = new SandboxWorld(undefined, { base: makeState(12, 12) });
  await executeToolCall(call('build_road', { catalogId: ROAD, cells: JOINED[join], smooth: 'off' }), depsOn(world.state, world.executor));
  world.pick({ tool: ToolType.EdgeCut });
  const shapes = new Map<string, string[]>();
  for (let press = 0; press < 4; press++) {
    world.click({ x: AT.x + 0.5, y: AT.y + 0.5 });
    shapes.set(drawn(world.state), [...stored(world.state)]);
  }
  return shapes;
}

const RULE = 'A road tile is cut only at the end of a run (a fan on one of its two far corners) or where the road turns (a fan or a tri on its outer corner).';

describe('trim_corner on a road', () => {
  for (const join of ['W', 'E', 'N', 'S'] as const) {
    it(`rounds the far corner it names on a road joined on its ${join}, as the pointer's corner tool stores it`, async () => {
      const pointer = await pointerShapes(join);
      for (const corner of FAR[join]) {
        const { state, deps } = await mapWith(join);
        const result = await trim(deps, corner, 'fan');
        expect(result.isError, `${corner}: ${result.content}`).toBe(false);
        expect(drawn(state), corner).toBe(`${corner} round`);
        expect(stored(state), corner).toEqual(pointer.get(`${corner} round`));
      }
    });

    it(`refuses a straight cut, and any cut on the joined side, of a road joined on its ${join}`, async () => {
      const takes = `This tile takes one of: ${[...(await pointerShapes(join)).keys()].filter((shape) => shape !== 'whole').map((shape) => shape.replace('round', 'fan')).join(', ')}.`;
      for (const [corner, style] of [...FAR[join].map((c) => [c, 'tri'] as const), ...CORNER_POS.filter((c) => !FAR[join].includes(c)).map((c) => [c, 'fan'] as const)]) {
        const { state, deps } = await mapWith(join);
        const result = await trim(deps, corner, style);
        expect(result.isError, `${corner} ${style}`).toBe(true);
        expect(result.content).toBe(`The road tile at (5,5) takes no ${style} at ${corner}. ${RULE} ${takes}`);
        expect(stored(state)).toEqual(SQUARE);
      }
    });
  }

  it('cuts the outer corner of a tile where the road turns, round or straight, and no other corner', async () => {
    const pointer = await pointerShapes('bend');
    for (const [style, shape] of [['fan', 'round'], ['tri', 'straight']] as const) {
      const { state, deps } = await mapWith('bend');
      expect((await trim(deps, 'BR', style)).isError, style).toBe(false);
      expect(drawn(state), style).toBe(`BR ${shape}`);
      expect(stored(state), style).toEqual(pointer.get(`BR ${shape}`));
    }
    for (const corner of ['TL', 'TR', 'BL'] as const) {
      const { state, deps } = await mapWith('bend');
      const result = await trim(deps, corner, 'fan');
      expect(result.content).toBe(`The road tile at (5,5) takes no fan at ${corner}. ${RULE} This tile takes one of: BR fan, BR tri.`);
      expect(stored(state)).toEqual(SQUARE);
    }
  });

  it('leaves a road standing alone whole whatever is asked', async () => {
    for (const corner of CORNER_POS) {
      for (const style of ['fan', 'tri'] as const) {
        const { state, deps } = await mapWith('alone');
        const result = await trim(deps, corner, style);
        expect(result.isError, `${corner} ${style}`).toBe(true);
        expect(result.content).toBe(
          `The road tile at (5,5) takes no ${style} at ${corner}. ${RULE}`
          + ' It stands alone or is joined to its own surface on opposite sides or on three, and such a tile stays whole.',
        );
        expect(stored(state)).toEqual(SQUARE);
      }
    }
  });

  it('holds one cut at most: a second far corner takes the cut from the first, and square on the cut corner makes the tile whole', async () => {
    const { state, deps } = await mapWith('E');
    expect((await trim(deps, 'TL', 'fan')).isError).toBe(false);
    expect((await trim(deps, 'BL', 'fan')).isError).toBe(false);
    expect(drawn(state)).toBe('BL round');
    expect((await trim(deps, 'TL', 'square')).isError).toBe(false);
    expect(drawn(state), 'square on the corner that is not cut changes nothing').toBe('BL round');
    expect((await trim(deps, 'BL', 'square')).isError).toBe(false);
    expect(drawn(state)).toBe('whole');
  });

  it('refuses the empty style, which is no shape of a road tile', async () => {
    const { state, deps } = await mapWith('W');
    const result = await trim(deps, 'TR', 'empty');
    expect(result.isError).toBe(true);
    expect(result.content).toBe("A road tile has no 'empty' corner: it is cut round or straight, or stands whole. To take the tile at (5,5) away, use remove_object.");
    expect(stored(state)).toEqual(SQUARE);
  });
});
