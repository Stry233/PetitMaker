/*
 * The main roads' furniture: on both kerbs of the trunk streets and round the plaza's apron, a pair
 * of benches facing the street with a lamp either side (a `terminal` set's core and light rings),
 * one every `PITCH` cells, counted from the plaza's middle, so the two kerbs of a street mirror each
 * other and the ring round the plaza is symmetric about its axes; a pair a side street or a door
 * keeps off its beat stands a cell or two along, and a beat no pair fits takes its lamp alone. One series lines every main road,
 * and a kerb with its pair takes no other lamp.
 */
import { fnv1a32 } from '../../../../../core/base/hash';
import { DIR_OFFSETS, type Direction } from '../../../../../core/grid/directions';
import { flatIndex } from '../../../../../core/grid/rect';
import type { MacroCoord } from '../../../../../core/model/types';
import { STREET_FURNISHING } from '../../../../../config/catalog/furnishing';
import { composeSet, type SetPlan } from '../../../../sets/compose';
import { composeLight } from '../../../../sets/light';
import type { SetRing } from '../../../../sets/recipes';
import { kerbFacing, layFirst, pavedIn, type SetLaying, type SetTry } from './lay-set';

/** Cells between two bench pairs along one kerb: a pair and a few cells of open kerb between. */
const PITCH = 11;
/** How far a pair may stand off its beat along the kerb, nearest first. */
const SHIFTS = [0, -1, 1, -2, 2] as const;
/** A pair's benches and its lamps; the street needs no markers. */
const PAIR_RINGS: readonly SetRing[] = ['core', 'light'];
const PAIR_SALT = 0x9e0a5d;

/** The main road a kerb cell faces, read off `mainRoads`: the one paved side it has, when that side
 *  is a main road; null for any other cell. */
export function mainRoadKerb(laying: SetLaying, mainRoads: ReadonlySet<number>) {
  const kerb = kerbFacing(laying.place);
  const W = laying.place.state.template.width;
  return (x: number, y: number): Direction | null => {
    const d = kerb(x, y);
    return d && mainRoads.has(flatIndex(x + DIR_OFFSETS[d].dx, y + DIR_OFFSETS[d].dy, W)) ? d : null;
  };
}

/** The main roads: their cells as flat indices, and the plaza's middle their beats count from. */
interface MainRoads {
  cells: ReadonlySet<number>;
  hub: MacroCoord;
}

/** Lay a bench pair on the main roads' kerbs every `PITCH` cells from their hub, or a lamp where none
 *  fits, on cells `open` accepts at the kerb's own tier (`tierAt`); how many beats are furnished. */
export function furnishMainRoads(
  laying: SetLaying, open: (x: number, y: number) => boolean, tierAt: (x: number, y: number) => number,
  { cells, hub }: MainRoads, seed: number,
): number {
  const { width: W, height: H } = laying.place.state.template;
  const kerb = mainRoadKerb(laying, cells);
  const paved = pavedIn(laying.place);
  const nearWalk = (x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) if (x + dx >= 0 && x + dx < W && laying.walks.has(flatIndex(x + dx, y + dy, W))) return true;
    }
    return false;
  };
  const plans = new Map<Direction, SetPlan[]>();
  const plansFor = (toward: Direction): SetPlan[] => {
    if (!plans.has(toward)) {
      plans.set(toward, composeSet({
        kind: 'terminal', opens: toward, themes: STREET_FURNISHING, rings: PAIR_RINGS, seed: fnv1a32('main-road', seed ^ PAIR_SALT),
      }));
    }
    return plans.get(toward)!;
  };
  const lamps = new Map<Direction, SetPlan | null>();
  const lampFor = (toward: Direction): SetPlan | null => {
    if (!lamps.has(toward)) lamps.set(toward, composeLight({ opens: toward, themes: STREET_FURNISHING, seed: fnv1a32('main-road', seed ^ PAIR_SALT) }));
    return lamps.get(toward)!;
  };
  let count = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!open(x, y)) continue;
      const toward = kerb(x, y);
      if (!toward) continue;
      const across = toward === 'north' || toward === 'south';
      if ((((across ? x - hub.x : y - hub.y) % PITCH) + PITCH) % PITCH !== 0) continue;
      const tier = tierAt(x, y);
      const { dx, dy } = DIR_OFFSETS[toward];
      // Every cell of a pair stands on the kerb, so its lamps light the street, and a cell further
      // from other furniture than the walk round it, so a pair never reads as part of a yard or of
      // the pair round a corner.
      const level = (cx: number, cy: number): boolean => open(cx, cy) && tierAt(cx, cy) === tier
        && paved(cx + dx, cy + dy) && !nearWalk(cx, cy);
      // On the beat first, then a cell or two off it where a side street or a door holds the beat.
      const tries: SetTry[] = plansFor(toward).flatMap((plan) => SHIFTS.map((d) => {
        const at = onKerb(plan, x, y, toward);
        return { plan, at: across ? { x: at.x + d, y: at.y } : { x: at.x, y: at.y + d }, axis: across ? 'x' as const : 'y' as const };
      }));
      // A beat no pair fits keeps its light: the pair's lamp alone on the kerb cell.
      const lamp = lampFor(toward);
      if (layFirst(laying, () => level, lamp ? [...tries, { plan: lamp, at: { x, y } }] : tries)) count++;
    }
  }
  return count;
}

/** Where `plan`'s frame stands with its middle on the kerb cell (x, y) and its open side along the
 *  kerb, toward the street. */
function onKerb(plan: SetPlan, x: number, y: number, toward: Direction): MacroCoord {
  const midX = x - Math.floor(plan.w / 2), midY = y - Math.floor(plan.h / 2);
  if (toward === 'south') return { x: midX, y: y - plan.h + 1 };
  if (toward === 'north') return { x: midX, y };
  if (toward === 'east') return { x: x - plan.w + 1, y: midY };
  return { x, y: midY };
}
