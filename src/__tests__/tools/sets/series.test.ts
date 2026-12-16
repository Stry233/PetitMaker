/**
 * A set holds to one series of the game: every piece its series has comes from it, and a part the
 * series lacks is filled with a plain piece, a piece of no series, before any piece of another series.
 */
import { describe, expect, it } from 'vitest';
import { composeSet, SET_KINDS } from '../../../tools/sets';
import { FURNISHING_THEMES } from '../../../config/catalog/furnishing';
import type { CatalogEntry } from '../../../config/catalog/catalog-entry';
import { getCatalogItem, getPlaceableWhere } from '../../../state/catalog/catalog';

const seriesOf = (id: string): string | undefined => getCatalogItem(id)!.furnishing!.series;

/** Which of an item's sides end on a half cell, in either order: a set lays its pieces mirrored on a
 *  half-cell grid, so only a piece whose sides end alike can stand where another stood. */
const halves = (i: CatalogEntry): string => [i.width, i.height].map((s) => Number.isInteger(s)).sort().join();

/** Whether the catalog offers a set a piece of `drawn`'s part from `series` or of no series, able to
 *  stand where `drawn` stands. */
const offered = (drawn: CatalogEntry, series: string | null): boolean =>
  getPlaceableWhere((i) => i.furnishing?.part === drawn.furnishing!.part && (i.furnishing.series === undefined || i.furnishing.series === series)
    && halves(i) === halves(drawn)).length > 0;

describe('a set holds to one series', () => {
  it('lays a cafe dining set with no piece of a series but its own', () => {
    const plan = composeSet({ kind: 'dining', opens: 'south', themes: ['cafe'], seed: 7 })[0]!;
    const drawn = new Set(plan.pieces.map((p) => seriesOf(p.catalogId)).filter((s) => s !== undefined));
    expect([...drawn]).toEqual([plan.series]);
  });

  it('lays no piece whose load is unknown, which the map\'s load would leave out', () => {
    for (const theme of FURNISHING_THEMES) {
      for (const kind of SET_KINDS) {
        for (const seed of [1, 7, 23, 101]) {
          for (const plan of composeSet({ kind, opens: 'south', themes: [theme], seed })) {
            for (const p of plan.pieces) expect(getCatalogItem(p.catalogId)!.loadUnknown, `${kind} of ${theme}: ${p.catalogId}`).toBeFalsy();
          }
        }
      }
    }
  });

  it('draws a piece of another series only for a part neither its series nor the plain pieces have in a size that stands there, in every kind and theme', () => {
    for (const theme of FURNISHING_THEMES) {
      for (const kind of SET_KINDS) {
        for (const plan of composeSet({ kind, opens: 'south', themes: [theme], seed: 7 }).slice(0, 1)) {
          for (const p of plan.pieces) {
            const from = seriesOf(p.catalogId);
            if (from === undefined || from === plan.series) continue;
            expect(offered(getCatalogItem(p.catalogId)!, plan.series), `${kind} of ${theme}: ${p.catalogId} beside ${plan.series ?? 'no series'}`).toBe(false);
          }
        }
      }
    }
  });
});
