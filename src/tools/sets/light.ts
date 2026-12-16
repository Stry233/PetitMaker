/*
 * The lamp a street is lit by: one street lamp of a series of the themes asked for, or a floor lamp
 * where none of the themes has a street lamp, one cell across so it stands on a kerb cell, turned to
 * face the street. It is a one-piece plan, laid as a set is.
 */
import { makeRng } from '../../core/base/rng';
import type { Direction } from '../../core/grid/directions';
import type { FurnishingPart } from '../../core/model/catalog/furnishing';
import type { FurnishingTheme } from '../../config/catalog/furnishing';
import { turnPlan, type SetPlan } from './compose';
import { chooseSeries, pieceTiers } from './pick';

/** What a street's lamp is asked for: the side it faces, the themes it comes from, and its seed. */
interface LightRequest {
  readonly opens: Direction;
  readonly themes: readonly FurnishingTheme[];
  readonly seed: number;
}

/** The parts a street's lamp is drawn from, in the order it prefers them. */
const LAMPS: readonly FurnishingPart[] = ['street-lamp', 'floor-lamp'];

/** The lamp for `request`, from its series where the series has one a cell across; null when no lamp
 *  of the themes is. */
export function composeLight(request: LightRequest): SetPlan | null {
  const rng = makeRng(request.seed);
  for (const part of LAMPS) {
    const series = chooseSeries([[part]], request.themes, [], rng);
    const tier = pieceTiers([part], { series, themes: request.themes })
      .map((t) => t.filter((i) => i.width === 1 && i.height === 1)).find((t) => t.length > 0);
    if (tier) return turnPlan({ series, w: 1, h: 1, pieces: [{ catalogId: rng.pick(tier).id, x: 0, y: 0, rotation: 0 }] }, request.opens);
  }
  return null;
}
