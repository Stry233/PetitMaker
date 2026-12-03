/** Furniture sets composed on the real catalog: every candidate is mirrored, stands in its room with no
 *  two pieces sharing ground but rugs and what stands on a table, keeps its pieces on the half-cell
 *  grid, turns its seats toward what they serve, and drops whole rings down to its core. */
import { describe, expect, it } from 'vitest';
import { makeRng } from '../../../core/base/rng';
import { DIR_OFFSETS, DIRECTIONS } from '../../../core/grid/directions';
import { isRug, isTable, standsOn } from '../../../core/model/traits';
import type { FurnishingPart } from '../../../core/model/furnishing';
import type { FurnishingTheme } from '../../../config/catalog/furnishing';
import { getCatalogItem } from '../../../state/catalog';
import { hasHalfStep } from '../../../state/object-geometry';
import { composeSet, mirrorPlan, type SetKind, type SetPiece, type SetPlan, type SetRequest } from '../../../tools/sets';
import { centreOf, FRONT, mirroredAbout, pieceRect } from '../../_support/sets';

const KINDS: readonly SetKind[] = ['dining', 'lounge', 'picnic', 'overlook', 'centrepiece', 'terminal', 'house-front', 'harvest'];
const THEMES: readonly FurnishingTheme[] = ['garden', 'street', 'cafe', 'seaside', 'camp', 'harvest', 'study', 'play', 'home', 'snow'];
/** The piece each kind's seats face, for the kinds whose seats face in. */
const FOCAL: Partial<Record<SetKind, readonly FurnishingPart[]>> = {
  dining: ['table'], lounge: ['low-table'], picnic: ['low-table'], centrepiece: ['fountain', 'statue', 'rockery'],
};
const SEATS: readonly FurnishingPart[] = ['seat', 'bench', 'lounger', 'swing'];

const partOf = (p: SetPiece): FurnishingPart => getCatalogItem(p.catalogId)!.furnishing!.part;

/** Requests drawn from one seed: every kind and facing, rooms from tight to roomy. */
function requests(seed: number, count: number): SetRequest[] {
  const rng = makeRng(seed);
  return Array.from({ length: count }, (_, i): SetRequest => ({
    kind: KINDS[i % KINDS.length]!,
    room: { w: 3 + rng.int(10), h: 3 + rng.int(10) },
    opens: rng.pick(DIRECTIONS),
    themes: [rng.pick(THEMES), rng.pick(THEMES)],
    seed: rng.int(1 << 30),
  }));
}

const within = (a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean =>
  a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The pieces of `plan` standing on one of its tables. */
const ridersOf = (plan: SetPlan): SetPiece[] => plan.pieces.filter((p) => standsOn(getCatalogItem(p.catalogId), 'table')
  && plan.pieces.some((t) => t !== p && isTable(getCatalogItem(t.catalogId)) && within(pieceRect(p), pieceRect(t))));

/** The lines `request`'s set is mirrored about in its own frame. */
const axesOf = (request: SetRequest): ('x' | 'y')[] =>
  (request.kind === 'centrepiece' ? ['x', 'y'] : request.opens === 'north' || request.opens === 'south' ? ['x'] : ['y']);

/** What is wrong with `plan` as `request` asked for it, or an empty list. */
function faults(plan: SetPlan, request: SetRequest): string[] {
  const out: string[] = [];
  for (const axis of axesOf(request)) if (!mirroredAbout(plan.pieces, axis, axis === 'x' ? plan.w : plan.h)) out.push(`not mirrored about ${axis}`);
  const room = request.room ?? { w: Infinity, h: Infinity };
  if (plan.w > room.w || plan.h > room.h || !Number.isInteger(plan.w) || !Number.isInteger(plan.h)) out.push(`frame ${plan.w}x${plan.h}`);
  const frame = { x: 0, y: 0, w: plan.w, h: plan.h };
  const riders = new Set(ridersOf(plan));
  plan.pieces.forEach((p, i) => {
    const item = getCatalogItem(p.catalogId)!;
    const r = pieceRect(p);
    if (!within(r, frame)) out.push(`${p.catalogId} leaves the frame`);
    if (!Number.isInteger(p.x * 2) || !Number.isInteger(p.y * 2)) out.push(`${p.catalogId} off the half grid`);
    if ((!Number.isInteger(p.x) || !Number.isInteger(p.y)) && !hasHalfStep(item)) out.push(`${p.catalogId} on a half cell`);
    if (riders.has(p) || isRug(item)) return;
    plan.pieces.forEach((q, j) => {
      if (j <= i || riders.has(q) || isRug(getCatalogItem(q.catalogId))) return;
      if (overlap(r, pieceRect(q))) out.push(`${p.catalogId} overlaps ${q.catalogId}`);
    });
  });
  return out;
}

/** The seats of `plan` that do not face what they serve: the focal piece for a kind whose seats face
 *  in, the side the set opens to for any other. */
function misfacing(plan: SetPlan, request: SetRequest): string[] {
  const seats = plan.pieces.filter((p) => SEATS.includes(partOf(p)));
  const focalParts = FOCAL[request.kind];
  const middle = { x: plan.w / 2, y: plan.h / 2 };
  const focal = focalParts && plan.pieces.filter((p) => focalParts.includes(partOf(p)))
    .sort((a, b) => Math.hypot(centreOf(a).x - middle.x, centreOf(a).y - middle.y) - Math.hypot(centreOf(b).x - middle.x, centreOf(b).y - middle.y))[0];
  const out = DIR_OFFSETS[request.opens];
  return seats.filter((s) => {
    const f = FRONT[s.rotation];
    if (!focal) return f.x !== out.dx || f.y !== out.dy;
    const to = { x: centreOf(focal).x - centreOf(s).x, y: centreOf(focal).y - centreOf(s).y };
    return f.x * to.x + f.y * to.y <= 0;
  }).map((s) => `${s.catalogId}@${s.x},${s.y}:${s.rotation}`);
}

/** How many of each item-and-turn `plan` holds. */
function tally(plan: SetPlan): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of plan.pieces) out.set(`${p.catalogId}:${p.rotation}`, (out.get(`${p.catalogId}:${p.rotation}`) ?? 0) + 1);
  return out;
}

describe('composeSet', () => {
  const composed = requests(20261201, 240).map((request) => ({ request, plans: composeSet(request) }));

  it('composes some set of every kind', () => {
    for (const kind of KINDS) expect(composed.some(({ request, plans }) => request.kind === kind && plans.length > 0), kind).toBe(true);
  });

  it('offers only candidates that are mirrored, in their room and on the half-cell grid', () => {
    const found = composed.flatMap(({ request, plans }) => plans.flatMap((plan) => faults(plan, request).map((f) => `${request.kind}/${request.seed}: ${f}`)));
    expect(found).toEqual([]);
  });

  it('turns every seat toward the piece it serves, or out of the open side, a house front\'s away from the door', () => {
    const found = composed.flatMap(({ request, plans }) => plans.flatMap((plan) => misfacing(plan, request).map((f) => `${request.kind} ${request.opens}: ${f}`)));
    expect(found).toEqual([]);
    expect(composed.some(({ request, plans }) => request.kind === 'house-front' && plans.length > 0)).toBe(true);
  });

  it('drops whole pieces from each candidate to the next, ending at a core that needs nothing on its tables', () => {
    for (const { plans } of composed) {
      for (const [i, plan] of plans.entries()) {
        const next = plans[i + 1];
        if (!next) {
          expect(ridersOf(plan)).toEqual([]);
          continue;
        }
        expect(next.pieces.length).toBeLessThan(plan.pieces.length);
        expect(next.series).toBe(plan.series);
        const held = tally(plan);
        for (const [key, n] of tally(next)) expect(n, key).toBeLessThanOrEqual(held.get(key) ?? 0);
      }
    }
  });

  it('gives the same candidates for the same request', () => {
    for (const { request, plans } of composed.slice(0, 40)) expect(composeSet(request)).toEqual(plans);
  });

  it('gives the same candidates when it is named the series it draws unnamed', () => {
    let named = 0;
    for (const { request, plans } of composed.slice(0, 80)) {
      const series = plans[0]?.series;
      if (!series) continue;
      named++;
      expect(composeSet({ ...request, series }), `${request.kind} ${series}`).toEqual(plans);
    }
    expect(named).toBeGreaterThan(0);
  });

  it('offers nothing where the room cannot hold the core', () => {
    for (const kind of KINDS) expect(composeSet({ kind, room: { w: 1, h: 1 }, opens: 'south', themes: ['garden'], seed: 1 })).toEqual([]);
  });

  it('mirrors a plan into its own image across its frame', () => {
    for (const { request, plans } of composed.slice(0, 60)) {
      for (const plan of plans) {
        const axis = request.opens === 'east' || request.opens === 'west' ? 'h' : 'v';
        const both = [...plan.pieces, ...mirrorPlan(plan, axis).pieces.map((p) => (axis === 'v' ? { ...p, x: p.x + plan.w } : { ...p, y: p.y + plan.h }))];
        expect(mirroredAbout(both, axis === 'v' ? 'x' : 'y', axis === 'v' ? 2 * plan.w : 2 * plan.h), request.kind).toBe(true);
      }
    }
  });
});
