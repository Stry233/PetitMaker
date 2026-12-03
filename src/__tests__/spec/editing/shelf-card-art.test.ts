/**
 * The object shelf draws every item's picture by one rule (`object-shelf.ts:cardIconSize`): the same
 * area for every shape, a little more for a longer footprint, and never past the card's inner square.
 * The shapes are real icons' as shipped; sizes are in the card's design units.
 */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { CARD, cardIconSize } from '../../../ui/shell/bars/objects/object-shelf';

const area = ({ w, h }: { w: number; h: number }): number => w * h;
/** The area every one-cell drawing covers: a square picture standing the icon box's height. */
const EVEN = CARD.icon.h ** 2;

describe('shelf card art', () => {
  spec('EDIT-88', 'a stool, a floor lamp and a wide bench of one cell cover the same area', () => {
    for (const [w, h] of [[271, 321], [240, 320], [321, 232]] as const) expect(area(cardIconSize(w, h, 1)) / EVEN).toBeCloseTo(1, 9);
  });

  spec('EDIT-88', 'a longer footprint covers a little more, at most a tenth wider', () => {
    const bed = (cells: number) => Math.sqrt(area(cardIconSize(308, 320, cells)) / EVEN);
    expect(bed(0.5)).toBeCloseTo(1, 9);
    expect(bed(2.5)).toBeCloseTo(2.5 ** 0.1, 9);
    expect(bed(3)).toBeCloseTo(1.1, 9);
    // A landmark in the planet editor's row, which a planet sizes, has no footprint of its own.
    expect(cardIconSize(308, 320, Number.NaN)).toEqual(cardIconSize(308, 320, 1));
    // A five-cell house covers no more than a three-cell item.
    expect(Math.sqrt(area(cardIconSize(525, 431, 5)) / EVEN)).toBeCloseTo(1.1, 9);
  });

  spec('EDIT-88', "a tall streetlamp, a divider and a long bridge stay inside the card's inner square", () => {
    const lamp = cardIconSize(145, 320, 1), divider = cardIconSize(115, 320, 1), bridge = cardIconSize(718, 398, 2);
    expect(lamp.h).toBeCloseTo(CARD.icon.w, 9);
    expect(divider.h).toBeCloseTo(CARD.icon.w, 9);
    expect(bridge.w).toBeCloseTo(CARD.icon.w, 9);
    for (const s of [lamp, divider, bridge]) expect(area(s)).toBeLessThan(EVEN * 1.07);
  });
});
