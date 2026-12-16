// Laying a block's dressing: neighbouring sets keep their mirror lines in step, a furnished place
// stands on the ground the water left its lot, and a place of every kind lands whole and mirrored or
// not at all, within furniture's share of the load.
import { describe, expect, it } from 'vitest';
import { makeExecutor, makeState, setTerrain } from '../../../../../_support/map-state';
import { TerrainType } from '../../../../../../core/model/types';
import { rectsOverlap, type Rect } from '../../../../../../core/grid/rect';
import { objectRect } from '../../../../../../state/objects/object-geometry';
import { getAllItems, getCatalogItem, itemRole } from '../../../../../../state/catalog/catalog';
import { chunkShares, placedLoad } from '../../../../../../state/map/map-stats';
import { CHUNK_LOAD_LIMIT } from '../../../../../../core/game/profile';
import { FURNISHING_THEMES, type FurnishingTheme } from '../../../../../../config/catalog/furnishing';
import { makeCtx, tryDecorate } from '../../../../../../tools/placement/object';
import { layFirst, setLaying } from '../../../../../../tools/generation/designer/dressing/furniture/lay-set';
import { furnishPlaces } from '../../../../../../tools/generation/designer/dressing/furniture/places';
import { composeSet, SET_KINDS, setSymmetry, type SetKind, type SetPlan } from '../../../../../../tools/sets';
import { mirroredInOutline } from '../../../../../_support/sets';

/** A one-cell furniture piece, which may stand on half cells. */
const PIECE = getAllItems().find((i) => i.furnishing?.part === 'street-lamp' && i.width === 1 && i.height === 1)!.id;
/** A set three cells across and two deep with one piece on its mirror line. */
const PLAN: SetPlan = { series: null, w: 3, h: 2, pieces: [{ catalogId: PIECE, x: 1, y: 0, rotation: 0 }] };

function laying() {
  const state = makeState(30, 30);
  const exec = makeExecutor(state);
  return setLaying(makeCtx(state, (c) => exec.execute(c), exec.getRegistry(), 1));
}

describe('neighbouring sets', () => {
  const open = () => () => true;

  it('[GEN-31] refuses a set a walk or two behind another whose mirror line is half a cell out of step', () => {
    const l = laying();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10, y: 10 }, axis: 'x' }])).not.toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10.5, y: 13 }, axis: 'x' }])).toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10.5, y: 14 }, axis: 'x' }])).toBeNull();
  });

  it('lays it on the same mirror line, or with a wider walk between', () => {
    const l = laying();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10, y: 10 }, axis: 'x' }])).not.toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 10, y: 13 }, axis: 'x' }])).not.toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 16.5, y: 10 }, axis: 'x' }])).not.toBeNull();
    expect(layFirst(l, open, [{ plan: PLAN, at: { x: 17, y: 15 }, axis: 'x' }])).not.toBeNull();
  });
});

describe('a furnished place', () => {
  it('[GEN-26] stands on the dry ground of its lot when the water floods the site planned for it', () => {
    const state = makeState(48, 40);
    const exec = makeExecutor(state);
    const place = makeCtx(state, (c) => exec.execute(c), exec.getRegistry(), 7);
    const site: Rect = { x: 18, y: 24, w: 12, h: 8 };
    for (let y = site.y; y < site.y + site.h; y++) for (let x = site.x; x < site.x + site.w; x++) setTerrain(state, x, y, TerrainType.Water, 0);
    const { width: W, height: H } = state.template;
    const dry = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < W && y < H && state.cells[y]![x]!.terrain?.type !== TerrainType.Water;
    const laid = furnishPlaces(setLaying(place), [{
      regionId: 'cafe', kinds: ['dining'], themes: ['cafe'],
      site: { rect: site, band: { x: 4, y: 12, w: 40, h: 20 }, opens: 'south' },
    }], dry, () => 0, 7);
    expect(laid).toHaveLength(1);
    const pieces = [...state.objects.values()];
    expect(pieces.length).toBeGreaterThan(2);
    for (const o of pieces) expect(rectsOverlap(objectRect(o), site), o.catalogId).toBe(false);
  });
});

/** A map with its placement, open everywhere. */
function openMap(w = 48, h = 40) {
  const state = makeState(w, h);
  const exec = makeExecutor(state);
  return { state, place: makeCtx(state, (c) => exec.execute(c), exec.getRegistry(), 7) };
}

/** The first theme a `kind` set composes from. */
const themeFor = (kind: SetKind): FurnishingTheme => FURNISHING_THEMES.find((t) => composeSet({ kind, opens: 'south', themes: [t], seed: 1 }).length > 0)!;

const asPieces = (state: ReturnType<typeof makeState>) =>
  [...state.objects.values()].map((o) => ({ catalogId: o.catalogId, x: o.position.x, y: o.position.y, rotation: o.rotation }));

describe('a block whose lot cannot carry its kind of place', () => {
  it('[GEN-26] lays the next kind its theme offers', () => {
    // Open ground one cell deep along the street: a desk and the seat before it need two.
    const site = { rect: { x: 18, y: 24, w: 12, h: 8 }, band: { x: 18, y: 24, w: 12, h: 8 }, opens: 'south' as const };
    const strip = (_x: number, y: number): boolean => y === site.rect.y + site.rect.h - 1;
    const ask = (kinds: SetKind[]) => [{ regionId: 'r', kinds, themes: ['garden', 'study'] as FurnishingTheme[], site }];
    const alone = openMap();
    expect(furnishPlaces(setLaying(alone.place), ask(['study']), strip, () => 0, 7)).toHaveLength(0);
    const { state, place } = openMap();
    expect(furnishPlaces(setLaying(place), ask(['study', 'flower-row']), strip, () => 0, 7)).toHaveLength(1);
    const parts = new Set([...state.objects.values()].map((o) => getCatalogItem(o.catalogId)!.furnishing!.part));
    expect(parts.has('desk')).toBe(false);
    expect(parts.has('planter')).toBe(true);
  });
});

describe('a place of every kind', () => {
  const site = { rect: { x: 18, y: 24, w: 12, h: 8 }, band: { x: 18, y: 24, w: 12, h: 8 }, opens: 'south' as const };

  for (const kind of SET_KINDS) {
    it(`[GEN-27] lays a ${kind} place mirrored about its axis, and a ${kind} set as its recipe says whichever way it opens`, () => {
      const theme = themeFor(kind);
      expect(theme, kind).toBeDefined();
      const { state, place } = openMap();
      expect(furnishPlaces(setLaying(place), [{ regionId: 'r', kinds: [kind], themes: [theme], site }], () => true, () => 0, 7)).toHaveLength(1);
      expect(state.objects.size).toBeGreaterThan(1);
      expect(mirroredInOutline(asPieces(state), 'x'), kind).toBe(true);
      for (const opens of ['south', 'north', 'east', 'west'] as const) {
        const across = opens === 'south' || opens === 'north' ? 'x' : 'y';
        for (const plan of composeSet({ kind, opens, themes: [theme], seed: 3 })) {
          const pieces = plan.pieces;
          expect(mirroredInOutline(pieces, across), `${kind} ${opens}`).toBe(true);
          if (setSymmetry(kind) === 'four') expect(mirroredInOutline(pieces, across === 'x' ? 'y' : 'x'), `${kind} ${opens}`).toBe(true);
        }
      }
    });

    it(`[GEN-28] lays a ${kind} set whole or leaves nothing of it where one piece cannot stand`, () => {
      const plan = composeSet({ kind, opens: 'south', themes: [themeFor(kind)], seed: 1 })[0]!;
      const { state, place } = openMap();
      // A flower under the last piece the set lays, so every piece before it stands first.
      const last = plan.pieces[plan.pieces.length - 1]!;
      const flower = getAllItems().find((i) => itemRole(i) === 'groundcover' && i.width === 1 && i.height === 1)!;
      const blocker = tryDecorate(place, flower.id, 10 + Math.floor(last.x), 10 + Math.floor(last.y));
      expect(blocker).not.toBeNull();
      expect(layFirst(setLaying(place), () => () => true, [{ plan, at: { x: 10, y: 10 }, axis: 'x' }])).toBeNull();
      expect([...state.objects.values()].map((o) => o.catalogId)).toEqual([flower.id]);
      const fresh = openMap();
      expect(layFirst(setLaying(fresh.place), () => () => true, [{ plan, at: { x: 10, y: 10 }, axis: 'x' }])).toHaveLength(plan.pieces.length);
    });

    it(`[GEN-25] keeps ${kind} places to furniture's share of every region's load`, () => {
      const { state, place } = openMap(64, 40);
      const at = (k: number) => ({ x: 2 + (k % 3) * 20, y: 4 + Math.floor(k / 3) * 18 });
      const asks = [0, 1, 2, 3, 4, 5].map((k) => ({
        regionId: `r${k}`, kinds: [kind], themes: [themeFor(kind)],
        site: { rect: { ...at(k), w: 12, h: 8 }, band: { ...at(k), w: 18, h: 14 }, opens: 'south' as const },
      }));
      expect(furnishPlaces(setLaying(place), asks, () => true, () => 0, 7).length).toBeGreaterThan(0);
      const load = new Map<string, number>();
      for (const o of state.objects.values()) {
        if (itemRole(getCatalogItem(o.catalogId)) !== 'decor') continue;
        for (const { key, share } of chunkShares(o, state.template)) load.set(key, (load.get(key) ?? 0) + placedLoad(o) * share);
      }
      for (const [key, value] of load) expect(value, `${kind} ${key}`).toBeLessThanOrEqual(0.3 * CHUNK_LOAD_LIMIT + 1e-6);
    });
  }
});
