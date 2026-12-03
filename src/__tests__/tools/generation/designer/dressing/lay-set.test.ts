// Two sets a walk or two apart, one in line behind the other, share their mirror line or stand further apart.
import { describe, expect, it } from 'vitest';
import { makeExecutor, makeState } from '../../../../_support/map-state';
import { getAllItems } from '../../../../../state/catalog';
import { makeCtx } from '../../../../../tools/placement/object';
import { layFirst, setLaying } from '../../../../../tools/generation/designer/dressing/lay-set';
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
