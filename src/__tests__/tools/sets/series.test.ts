/**
 * A set holds to one series of the game: every piece its series has comes from it, and a part the
 * series lacks is filled with a plain piece, a piece of no series, before any piece of another series.
 */
import { describe, expect, it } from 'vitest';
import { composeSet, SET_KINDS } from '../../../tools/sets';
import { FURNISHING_THEMES } from '../../../config/catalog/furnishing';
import type { FurnishingPart } from '../../../core/model/furnishing';
import { getCatalogItem, getPlaceableWhere } from '../../../state/catalog';

const seriesOf = (id: string): string | undefined => getCatalogItem(id)!.furnishing!.series;
const partOf = (id: string): FurnishingPart => getCatalogItem(id)!.furnishing!.part;

/** Whether the catalog offers a set a piece of `part` from `series` or of no series. */
const offered = (part: FurnishingPart, series: string | null): boolean =>
  getPlaceableWhere((i) => i.furnishing?.part === part && (i.furnishing.series === undefined || i.furnishing.series === series)).length > 0;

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

  it('draws a piece of another series only for a part neither its series nor the plain pieces have, in every kind and theme', () => {
    for (const theme of FURNISHING_THEMES) {
      for (const kind of SET_KINDS) {
        for (const plan of composeSet({ kind, opens: 'south', themes: [theme], seed: 7 }).slice(0, 1)) {
          for (const p of plan.pieces) {
            const from = seriesOf(p.catalogId);
            if (from === undefined || from === plan.series) continue;
            expect(offered(partOf(p.catalogId), plan.series), `${kind} of ${theme}: ${p.catalogId} beside ${plan.series ?? 'no series'}`).toBe(false);
          }
        }
      }
    }
  });
});
