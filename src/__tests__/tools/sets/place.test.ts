/** Furnished places composed on the real catalog: every candidate is mirrored about the place's axis,
 *  stands in its room with no two pieces sharing ground but rugs and what stands on a table, lays no
 *  lamp, repeats one set, and runs from the whole place down to one set. */
import { describe, expect, it } from 'vitest';
import { makeRng } from '../../../core/base/rng';
import { DIRECTIONS } from '../../../core/grid/directions';
import { isRug, standsOn } from '../../../core/model/traits';
import type { FurnishingTheme } from '../../../config/catalog/furnishing';
import { getCatalogItem } from '../../../state/catalog';
import { composePlace, type PlaceRequest, type SetKind, type SetPlan } from '../../../tools/sets';
import { mirroredAbout, pieceRect } from '../../_support/sets';

const KINDS: readonly SetKind[] = ['dining', 'lounge', 'picnic', 'overlook', 'centrepiece', 'harvest'];
const THEMES: readonly FurnishingTheme[] = ['garden', 'street', 'cafe', 'seaside', 'camp', 'harvest', 'study', 'play', 'home'];

function requests(seed: number, count: number): PlaceRequest[] {
  const rng = makeRng(seed);
  return Array.from({ length: count }, (_, i): PlaceRequest => ({
    kind: KINDS[i % KINDS.length]!,
    room: { w: 4 + rng.int(10), h: 4 + rng.int(10) },
    opens: rng.pick(DIRECTIONS),
    themes: [rng.pick(THEMES), rng.pick(THEMES)],
    seed: rng.int(1 << 30),
  }));
}

const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const shares = (p: SetPlan['pieces'][number]): boolean => {
  const item = getCatalogItem(p.catalogId)!;
  return isRug(item) || standsOn(item, 'table');
};

/** What is wrong with `plan` as `request` asked for it, or an empty list. */
function faults(plan: SetPlan, request: PlaceRequest): string[] {
  const out: string[] = [];
  const across = request.opens === 'north' || request.opens === 'south';
  if (!mirroredAbout(plan.pieces, across ? 'x' : 'y', across ? plan.w : plan.h)) out.push('not mirrored about its axis');
  if (plan.w > request.room.w || plan.h > request.room.h) out.push(`frame ${plan.w}x${plan.h}`);
  plan.pieces.forEach((p, i) => {
    const r = pieceRect(p);
    if (r.x < 0 || r.y < 0 || r.x + r.w > plan.w || r.y + r.h > plan.h) out.push(`${p.catalogId} leaves the frame`);
    if (['street-lamp', 'floor-lamp'].includes(getCatalogItem(p.catalogId)!.furnishing!.part)) out.push(`${p.catalogId} is a lamp`);
    if (shares(p)) return;
    plan.pieces.forEach((q, j) => {
      if (j > i && !shares(q) && overlap(r, pieceRect(q))) out.push(`${p.catalogId} overlaps ${q.catalogId}`);
    });
  });
  return out;
}

describe('composePlace', () => {
  const composed = requests(20261202, 180).map((request) => ({ request, plans: composePlace(request) }));

  it('composes some place of every kind', () => {
    for (const kind of KINDS) expect(composed.some(({ request, plans }) => request.kind === kind && plans.length > 0), kind).toBe(true);
  });

  it('offers only candidates that are mirrored, in their room and free of lamps', () => {
    const found = composed.flatMap(({ request, plans }) => plans.flatMap((plan) => faults(plan, request).map((f) => `${request.kind}/${request.seed}: ${f}`)));
    expect(found).toEqual([]);
  });

  it('repeats one set across a roomy place, and offers smaller places after it', () => {
    const terrace = composePlace({ kind: 'dining', room: { w: 12, h: 8 }, opens: 'south', themes: ['cafe'], seed: 7 });
    const tables = (plan: SetPlan): number => plan.pieces.filter((p) => getCatalogItem(p.catalogId)!.furnishing!.part === 'table').length;
    expect(tables(terrace[0]!)).toBe(4);
    expect(tables(terrace[terrace.length - 1]!)).toBe(1);
    for (const [i, plan] of terrace.entries()) if (i > 0) expect(tables(plan)).toBeLessThanOrEqual(tables(terrace[i - 1]!));
    expect(new Set(terrace.map((p) => p.series)).size).toBe(1);
  });

  it('lays a set built round a piece larger than a table once, never as a copy beside itself', () => {
    let large = 0;
    for (const { plans } of composed) {
      for (const plan of plans) {
        const count = new Map<string, number>();
        for (const p of plan.pieces) {
          const item = getCatalogItem(p.catalogId)!;
          const r = pieceRect(p);
          if (!isRug(item) && r.w * r.h > 4) count.set(p.catalogId, (count.get(p.catalogId) ?? 0) + 1);
        }
        if (count.size > 0) large++;
        for (const [id, n] of count) expect(n, id).toBeLessThanOrEqual(2);
      }
    }
    expect(large).toBeGreaterThan(0);
  });

  it('gives the same candidates for the same request', () => {
    for (const { request, plans } of composed.slice(0, 30)) expect(composePlace(request)).toEqual(plans);
  });
});
