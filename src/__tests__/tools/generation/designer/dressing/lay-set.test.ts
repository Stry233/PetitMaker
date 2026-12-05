// Laying a block's dressing: neighbouring sets keep their mirror lines in step, and a furnished place
// stands on the ground the water left its lot.
import { describe, expect, it } from 'vitest';
import { makeExecutor, makeState, setTerrain } from '../../../../_support/map-state';
import { TerrainType } from '../../../../../core/model/types';
import { rectsOverlap, type Rect } from '../../../../../core/grid/rect';
import { objectRect } from '../../../../../state/object-geometry';
import { getAllItems } from '../../../../../state/catalog';
import { makeCtx } from '../../../../../tools/placement/object';
import { layFirst, setLaying } from '../../../../../tools/generation/designer/dressing/lay-set';
import { furnishPlaces } from '../../../../../tools/generation/designer/dressing/places';
import type { SetPlan } from '../../../../../tools/sets';

/** A one-cell furniture piece, which may stand on half cells. */
const PIECE = getAllItems().find((i) => i.furnishing?.part === 'street-lamp' && i.width === 1 && i.height === 1)!.id;
/** A set three cells across and two deep with one piece on its mirror line. */
const PLAN: SetPlan = { series: null, w: 3, h: 2, pieces: [{ catalogId: PIECE, x: 1, y: 0, rotation: 0 }] };

function laying() {
  const state = makeState(30, 30);
  const exec = makeExecutor(state);
  return setLaying(makeCtx(state, (c) => exec.execute(c), exec.getRegistry(), 1));
}

describe('neighbouring sets', () => {
  const open = () => () => true;

  it('[GEN-31] refuses a set a walk or two behind another whose mirror line is half a cell out of step', () => {
    const l = laying();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10, y: 10 }, axis: 'x' }])).not.toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10.5, y: 13 }, axis: 'x' }])).toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10.5, y: 14 }, axis: 'x' }])).toBeNull();
  });

  it('lays it on the same mirror line, or with a wider walk between', () => {
    const l = laying();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10, y: 10 }, axis: 'x' }])).not.toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10, y: 13 }, axis: 'x' }])).not.toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 16.5, y: 10 }, axis: 'x' }])).not.toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 17, y: 15 }, axis: 'x' }])).not.toBeNull();
  });
});

describe('a furnished place', () => {
  it('[GEN-26] stands on the dry ground of its lot when the water floods the site planned for it', () => {
    const state = makeState(48, 40);
    const exec = makeExecutor(state);
    const place = makeCtx(state, (c) => exec.execute(c), exec.getRegistry(), 7);
    const site: Rect = { x: 18, y: 24, w: 12, h: 8 };
    for (let y = site.y; y < site.y + site.h; y++) for (let x = site.x; x < site.x + site.w; x++) setTerrain(state, x, y, TerrainType.Water, 0);
    const { width: W, height: H } = state.template;
    const dry = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && state.cells[y]![x]!.terrain?.type !== TerrainType.Water;
    const laid = furnishPlaces(setLaying(place), [{
      regionId: 'cafe', kind: 'dining', themes: ['cafe'],
      site: { rect: site, band: { x: 4, y: 12, w: 40, h: 20 }, opens: 'south' },
    }], dry, () => 0, 7);
    expect(laid).toHaveLength(1);
    const pieces = [...state.objects.values()];
    expect(pieces.length).toBeGreaterThan(2);
    for (const o of pieces) expect(rectsOverlap(objectRect(o), site), o.catalogId).toBe(false);
  });
});
