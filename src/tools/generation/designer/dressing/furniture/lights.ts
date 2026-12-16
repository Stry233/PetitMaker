/*
 * The street lighting of the dressing pass: a lamp on the kerb of every street, one every `PITCH`
 * cells along it, the two kerbs of a street staggered by half a pitch, each lamp turned to the street
 * it lights. A kerb is open ground with exactly one paved side; a corner, with two, takes none. A lamp
 * (`tools/sets:composeLight`) is drawn from the themes of the block its kerb stands in, so the lamps
 * along one block match, and from the street's where that block's themes hold no lamp.
 */
import { fnv1a32 } from '../../../../../core/base/hash';
import type { Direction } from '../../../../../core/grid/directions';
import { STREET_FURNISHING, type FurnishingTheme } from '../../../../../config/catalog/furnishing';
import type { SetPlan } from '../../../../sets/compose';
import { composeLight } from '../../../../sets/light';
import { kerbFacing, layFirst, type SetLaying } from './lay-set';

/** Cells between two lamps along one kerb. */
const PITCH = 10;
const LIGHT_SALT = 0x1a3b5;

/** The block a kerb cell stands in, by a key its lamps share, and the themes they are drawn from;
 *  undefined for a kerb of no furnished block. */
export type KerbOwner = (x: number, y: number) => { key: string; themes: readonly FurnishingTheme[] } | undefined;

/** The street's own lamps, for a kerb no block furnishes. */
const STREET = { key: 'street', themes: STREET_FURNISHING } as const;

/** Light the kerbs of the streets `laying` knows, on cells `open` accepts (the dressing pass leaves the
 *  main roads' kerbs out, which their bench pairs light); how many lamps stand. */
export function lightStreets(laying: SetLaying, open: (x: number, y: number) => boolean, ownerAt: KerbOwner, seed: number): number {
  const W = laying.place.state.template.width, H = laying.place.state.template.height;
  const kerb = kerbFacing(laying.place);
  const lamps = new Map<string, SetPlan | null>();
  const lampOf = (owner: { key: string; themes: readonly FurnishingTheme[] }, toward: Direction): SetPlan | null => {
    const key = `${owner.key}:${toward}`;
    if (!lamps.has(key)) lamps.set(key, composeLight({ opens: toward, themes: owner.themes, seed: fnv1a32(`light:${owner.key}`, seed ^ LIGHT_SALT) }));
    return lamps.get(key)!;
  };
  let count = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const toward = kerb(x, y);
      if (!toward || !open(x, y)) continue;
      const along = toward === 'north' || toward === 'south' ? x : y;
      const phase = toward === 'south' || toward === 'east' ? 0 : PITCH / 2;
      if ((along + phase) % PITCH !== 0) continue;
      const owner = ownerAt(x, y);
      const lamp = (owner ? lampOf(owner, toward) : null) ?? lampOf(STREET, toward);
      if (lamp && layFirst(laying, () => open, [{ plan: lamp, at: { x, y } }])) count++;
    }
  }
  return count;
}
