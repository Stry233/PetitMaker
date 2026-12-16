/**
 * The role each stop of a movement line plays, drawn by how far along the walk and how high it stands.
 */
import { flatIndex } from '../../../../core/grid/rect';
import { type Rng, weightedIndex } from '../../../../core/base/rng';
import { lerpClamped } from '../../../../core/base/math';
import type { MacroCoord } from '../../../../core/model/types';
import { compositionPeak, type CompositionPlan } from './composition';
import { familyOf, stopThemes, type StopRole, type ThemeId } from '../themes';
import type { MovementStop } from './movement-line';

/**
 * The roles a stop may take, and what each one is worth along the walk.
 *
 * `near` and `far` are the weights at the plaza end and at the far end; `high` is what standing on
 * raised ground adds. So the market crowds the plaza, the gardens hold the middle, the waterside and
 * the climb belong to the outer half, and the look-out is worth most at the top of the composition.
 * Every role keeps a nonzero weight everywhere: a weight of zero is a stop no seed can ever draw.
 */
const STOP_ROLES: ReadonlyArray<{
  role: StopRole;
  /** The themes a stop of this role is met as (`themes.ts:stopThemes`). */
  themes: readonly ThemeId[];
  near: number; far: number; high: number;
}> = ([
  { role: 'market', near: 3.0, far: 0.2, high: 0.1 },
  { role: 'garden', near: 1.4, far: 1.0, high: 0.4 },
  { role: 'waterside', near: 0.4, far: 1.5, high: 0.4 },
  { role: 'climb', near: 0.1, far: 1.0, high: 2.2 },
  { role: 'lookout', near: 0.05, far: 1.4, high: 1.8 },
] as const).map((r) => ({ ...r, themes: stopThemes(r.role) }));

/** The role and theme each stop is met as: a weighted draw over the library, conditioned on how far
 *  along the walk the stop stands and how high its ground is. The ends are fixed — the walk leaves
 *  the plaza through a market and finishes at a look-out. */
export function assignRoles(
  anchors: readonly { plate: number; at: MacroCoord }[], tiers: Int8Array,
  composition: CompositionPlan, W: number, rng: Rng,
): MovementStop[] {
  const peak = Math.max(1, compositionPeak(composition).tier);
  const last = anchors.length - 1;
  return anchors.map((anchor, index) => {
    const tier = tiers[flatIndex(anchor.at.x, anchor.at.y, W)] ?? 0;
    const t = last > 0 ? index / last : 1;
    const high = tier / peak;
    // The two ends are the walk's own: it leaves the plaza through a market and finishes at a
    // look-out. A look-out drawn halfway along is a view the walk turns its back on, so the role is
    // the terminus's alone and the draw between the ends picks from the rest.
    const forced = index === last ? 'lookout' : index === 0 && last > 0 ? 'market' : null;
    const entry = forced
      ? STOP_ROLES.find((s) => s.role === forced)!
      : drawRole(rng, t, high);
    const theme = rng.pick(entry.themes);
    return {
      index, at: anchor.at, tier, plate: anchor.plate,
      role: entry.role, themeId: theme, family: familyOf(theme),
      // Every other stop is drawn big, so the walk alternates a set piece with a quieter block
      // rather than running past the same block size all the way out.
      setPiece: index % 2 === 0,
    };
  });
}

function drawRole(rng: Rng, t: number, high: number): (typeof STOP_ROLES)[number] {
  const pool = STOP_ROLES.filter((s) => s.role !== 'lookout');
  return pool[weightedIndex(rng, pool.map((s) => Math.max(0.01, lerpClamped(s.near, s.far, t) + s.high * high)))]!;
}
