/* How a member of a join family is shaped, a fence or a fixed piece of its run: its joined directions
 * and the user's turn give one of fifteen canonical shapes, mirrored and turned into place; y grows south. */
import type { Rotation } from '../../base/coords';
import { rotateExits, mirrorExits } from '../../grid/directions';

/** The eight join directions as one mask: the sides N/E/S/W are 1/2/4/8 as `rotateExits` reads them,
 *  and the corners NE/SE/SW/NW are 16/32/64/128, corner bit i lying between side bits i and i + 1. */
export const JOIN = { N: 1, E: 2, S: 4, W: 8, NE: 16, SE: 32, SW: 64, NW: 128 } as const;

export type JoinMask = number;

/** Every shape a joining fence takes, up to quarter turns and a left-right mirror. */
export const FENCE_SHAPES = [
  'lone', 'end', 'side-arm', 'diagonal-end', 'straight', 'corner', 'bend', 'diagonal-straight',
  'diagonal-corner', 'tee', 'corner-diagonal', 'side-two-diagonals', 'diagonal-tee', 'cross', 'diagonal-cross',
] as const;

export type FenceShapeName = typeof FENCE_SHAPES[number];

/** A canonical shape placed: mirrored left to right first when `mirror`, then turned `turns` quarter
 *  turns clockwise on screen. */
export interface FencePose {
  shape: FenceShapeName;
  turns: 0 | 1 | 2 | 3;
  mirror: boolean;
}

const { N, E, S, W, NE, SE, SW, NW } = JOIN;

/** Each shape in its canonical turn: one arm per set direction, `open` the arms that end without a
 *  neighbour; every arm of a shape with two or more joins meets one. */
export const CANONICAL_ARMS: Readonly<Record<FenceShapeName, { arms: JoinMask; open: JoinMask }>> = {
  'lone': { arms: E | W, open: E | W },
  'end': { arms: E | W, open: W },
  'side-arm': { arms: E | W | S, open: E | W },
  'diagonal-end': { arms: NE | SW, open: SW },
  'straight': { arms: E | W, open: 0 },
  'corner': { arms: E | S, open: 0 },
  'bend': { arms: E | SW, open: 0 },
  'diagonal-straight': { arms: NE | SW, open: 0 },
  'diagonal-corner': { arms: SE | SW, open: 0 },
  'tee': { arms: E | S | W, open: 0 },
  'corner-diagonal': { arms: E | S | NW, open: 0 },
  'side-two-diagonals': { arms: E | SW | NW, open: 0 },
  'diagonal-tee': { arms: SE | SW | NW, open: 0 },
  'cross': { arms: N | E | S | W, open: 0 },
  'diagonal-cross': { arms: NE | SE | SW | NW, open: 0 },
};

const SIDES = 15;

/** Where a member of a join family joins: all around it, along its four sides alone, or at the two
 *  ends of its length alone. */
export type JoinReach = 'around' | 'sides' | 'ends';

/** The directions each reach joins in at no turn, a length lying east to west. */
const REACH_JOINS: Readonly<Record<JoinReach, JoinMask>> = { around: SIDES | (SIDES << 4), sides: SIDES, ends: E | W };

/** `mask` mirrored left to right: east and west trade, and so do the corners on each side. */
function mirrorJoins(mask: JoinMask): JoinMask {
  const c = mask >> 4;
  return mirrorExits(mask & SIDES) | ((((c & 1) << 3) | ((c & 8) >> 3) | ((c & 2) << 1) | ((c & 4) >> 1)) << 4);
}

/** `mask` turned clockwise by `turns` quarter turns; sides and corners turn as two rings. */
const turnJoins = (mask: JoinMask, turns: number): JoinMask =>
  rotateExits(mask & SIDES, turns) | (rotateExits(mask >> 4, turns) << 4);

const placed = (mask: JoinMask, turns: number, mirror: boolean): JoinMask =>
  turnJoins(mirror ? mirrorJoins(mask) : mask, turns);

const joinedArms = (shape: FenceShapeName): JoinMask => CANONICAL_ARMS[shape].arms & ~CANONICAL_ARMS[shape].open;

/** The directions a member with `reach` joins in once turned by `rotation`. */
export const reachJoins = (reach: JoinReach, rotation: Rotation): JoinMask => turnJoins(REACH_JOINS[reach], rotation / 90);

/** The direction opposite each one of `mask`. */
export const oppositeJoins = (mask: JoinMask): JoinMask => turnJoins(mask, 2);

/** Every shape a member with `reach` takes: those whose joined arms all lie within it. */
export const fenceShapesOf = (reach: JoinReach): readonly FenceShapeName[] =>
  FENCE_SHAPES.filter((s) => (joinedArms(s) & ~REACH_JOINS[reach]) === 0);

/** The joins that count: a corner is dropped when either side next to it is joined. */
function countedJoins(joined: JoinMask): JoinMask {
  const sides = joined & SIDES;
  const corners = (joined >> 4) & ~(sides | rotateExits(sides, 3)) & SIDES;
  return sides | (corners << 4);
}

const bitCount = (mask: number): number => { let n = 0; for (let m = mask; m; m &= m - 1) n++; return n; };

/** The pose of `shape` whose joined arms are `live`, the turns tried from `fromTurn` on, unmirrored
 *  before mirrored, so the pose stays as near that turn as the joins allow; null when none matches. */
function poseOf(shape: FenceShapeName, live: JoinMask, fromTurn: number): FencePose | null {
  const arms = joinedArms(shape);
  for (let k = 0; k < 4; k++) {
    // Nearest turns first: the given one, a half turn on, then the quarter turns either side.
    const turns = ((fromTurn + [0, 2, 1, 3][k]!) % 4) as FencePose['turns'];
    for (const mirror of [false, true]) if (placed(arms, turns, mirror) === live) return { shape, turns, mirror };
  }
  return null;
}

/** The shapes a fence with two or more counted joins takes. */
const MULTI_JOIN_SHAPES = FENCE_SHAPES.filter((s) => bitCount(joinedArms(s)) > 1);

/**
 * The pose a member takes from the directions it joins and the turn the user gave it. With no join it
 * is `lone` along that turn; with one side joined it keeps the turn's axis, an `end` when the side lies
 * on that axis and a `side-arm` across it; with one corner alone a `diagonal-end` reaching it; with two
 * or more the shape the joins alone give, whatever the turn.
 */
export function fencePose(joined: JoinMask, rotation: Rotation): FencePose {
  const live = countedJoins(joined);
  const turn = (rotation / 90) as FencePose['turns'];
  const n = bitCount(live);
  if (n === 0) return { shape: 'lone', turns: turn, mirror: false };
  if (n === 1) {
    const axis = turn % 2 === 0 ? E | W : N | S;
    const shape: FenceShapeName = live & SIDES ? (live & axis ? 'end' : 'side-arm') : 'diagonal-end';
    return poseOf(shape, live, turn)!;
  }
  for (const shape of MULTI_JOIN_SHAPES) {
    const pose = poseOf(shape, live, 0);
    if (pose) return pose;
  }
  throw new Error(`no fence shape joins ${live}`);
}
