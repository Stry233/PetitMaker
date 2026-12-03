/** A street's lamp composed on the real catalog: one street lamp a cell across for every theme and side. */
import { describe, expect, it } from 'vitest';
import { DIRECTIONS } from '../../../core/grid/directions';
import type { FurnishingTheme } from '../../../config/catalog/furnishing';
import { getCatalogItem } from '../../../state/catalog';
import { composeLight } from '../../../tools/sets';

const THEMES: readonly FurnishingTheme[] = ['garden', 'street', 'cafe', 'seaside', 'camp', 'harvest', 'study', 'play', 'home', 'snow'];

describe('composeLight', () => {
  it('draws one street lamp a cell across for every theme, seed and side', () => {
    for (const theme of THEMES) {
      for (const opens of DIRECTIONS) {
        for (let seed = 0; seed < 12; seed++) {
          const lamp = composeLight({ opens, themes: [theme], seed });
          expect(lamp, `${theme} ${opens} ${seed}`).not.toBeNull();
          expect(lamp!.pieces).toHaveLength(1);
          const item = getCatalogItem(lamp!.pieces[0]!.catalogId)!;
          expect([item.width, item.height, lamp!.w, lamp!.h]).toEqual([1, 1, 1, 1]);
          expect(item.furnishing!.part).toBe('street-lamp');
        }
      }
    }
  });
});
