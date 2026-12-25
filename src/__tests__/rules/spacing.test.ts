import { describe, expect, it } from 'vitest';
import { ROTATIONS, type GridState, type PlacedObject, type Rotation } from '../../core/model/types';
import { getRotatedSize } from '../../core/grid/footprint';
import { findTrait, isYoungPlant } from '../../core/model/catalog/traits';
import { getAllItems, getCatalogItem, getCatalogByRole, itemRole } from '../../state/catalog/catalog';
import { hasGate } from '../../state/objects/object-geometry';
import { traitPlacementRule } from '../../rules/placement/placement';
import { createDefaultRegistry } from '../../rules/index';
import { makeState, placeCmd } from '../_support/map-state';

const HOUSE = 'building-forest-cabin';
const TREE = 'tree-apple';
const at = (id: string, catalogId: string, x: number, y: number, rotation: Rotation = 0): PlacedObject =>
  ({ id, catalogId, position: { x, y }, rotation, elevation: 0 });

/** The standing house's unturned footprint. */
const STANDING = getRotatedSize(getCatalogItem(HOUSE)!, 0);

/** A 40 x 40 grass map with a house standing at (16, 16), unturned. */
function withHouse(): GridState {
  const state = makeState(40, 40);
  state.objects.set('h', at('h', HOUSE, 16, 16));
  return state;
}

const messages = (state: GridState, obj: PlacedObject) =>
  traitPlacementRule.validate(placeCmd(obj), state).map((e) => [e.message, e.messageParams?.n]);

describe('exclusionRadius between houses, facilities and trees', () => {
  it('every house carries the trees\' spacing mechanism, at one cell', () => {
    for (const item of getCatalogByRole('home').filter(hasGate)) expect(findTrait(item, 'exclusionRadius')?.radius, item.id).toBe(1);
    expect(findTrait(getCatalogItem('other-medium-trading-rack'), 'exclusionRadius')).toBeUndefined();
  });

  it.each(ROTATIONS)('takes a house against another on every side, the second turned %i degrees', (rotation) => {
    const state = withHouse();
    const { w, h } = getRotatedSize(getCatalogItem(HOUSE)!, rotation);
    // East, west, south (the standing house's door side) and north (its back) of its footprint from (16, 16).
    const sides = [{ x: 16 + STANDING.w, y: 16 }, { x: 16 - w, y: 16 }, { x: 16, y: 16 + STANDING.h }, { x: 16, y: 16 - h }];
    for (const p of sides) expect(messages(state, at('n', HOUSE, p.x, p.y, rotation)), `${p.x},${p.y}`).toEqual([]);
  });

  it.each(ROTATIONS)('takes a house at another\'s corner, the second turned %i degrees', (rotation) => {
    const state = withHouse();
    const { w, h } = getRotatedSize(getCatalogItem(HOUSE)!, rotation);
    const corners = [
      { x: 16 + STANDING.w, y: 16 + STANDING.h }, { x: 16 - w, y: 16 + STANDING.h }, { x: 16 + STANDING.w, y: 16 - h }, { x: 16 - w, y: 16 - h },
    ];
    for (const p of corners) expect(messages(state, at('n', HOUSE, p.x, p.y, rotation)), `${p.x},${p.y}`).toEqual([]);
  });

  it('takes every house, Glenn\'s Goods and the Omni-Gallery against one another, whichever comes second', () => {
    const buildings = [...getCatalogByRole('home').filter(hasGate), getCatalogItem('facility-shop')!, getCatalogItem('facility-pavilion')!];
    for (const standing of buildings) {
      for (const placed of buildings) {
        if (placed === standing) continue;
        const state = makeState(40, 40);
        state.objects.set('a', at('a', standing.id, 16, 16));
        const refusals = createDefaultRegistry().validatePreCommand(placeCmd(at('b', placed.id, 16 + standing.width, 16)), state).map((e) => e.message);
        expect(refusals, `${placed.id} against ${standing.id}`).toEqual([]);
      }
    }
  });

  it.each(ROTATIONS)('keeps a cell between a house turned %i degrees and a tree, whichever comes second', (rotation) => {
    const { w, h } = getRotatedSize(getCatalogItem(HOUSE)!, rotation);
    const house = at('h', HOUSE, 16, 16, rotation);
    const touching = [
      { x: 16 + w, y: 16 }, { x: 15, y: 16 + h - 1 }, { x: 16, y: 16 + h }, { x: 16 + w - 1, y: 15 }, { x: 16 + w, y: 16 + h }, { x: 15, y: 15 },
    ];
    const clear = [{ x: 17 + w, y: 16 }, { x: 14, y: 16 }, { x: 16, y: 17 + h }, { x: 16, y: 14 }, { x: 17 + w, y: 17 + h }, { x: 14, y: 14 }];
    for (const t of touching) {
      const state = makeState(40, 40);
      state.objects.set('h', house);
      expect(messages(state, at('t', TREE, t.x, t.y)), `tree at ${t.x},${t.y}`).toEqual([['error.house_tree_too_close', 1]]);
      const planted = makeState(40, 40);
      planted.objects.set('t', at('t', TREE, t.x, t.y));
      expect(messages(planted, house), `house beside the tree at ${t.x},${t.y}`).toEqual([['error.house_tree_too_close', 1]]);
    }
    for (const t of clear) {
      const state = makeState(40, 40);
      state.objects.set('h', house);
      expect(messages(state, at('t', TREE, t.x, t.y)), `tree at ${t.x},${t.y}`).toEqual([]);
    }
  });

  it('leaves trees spaced as before, and flowers and stalls free beside a house', () => {
    const state = withHouse();
    state.objects.set('t', at('t', TREE, 30, 30));
    expect(messages(state, at('t2', TREE, 31, 31))).toEqual([['error.too_close_same_kind', 1]]);
    expect(messages(state, at('t2', TREE, 32, 30))).toEqual([]);
    const flower = getCatalogByRole('groundcover')[0]!.id;
    expect(messages(state, at('f', flower, 16 + STANDING.w, 16))).toEqual([]);
    expect(messages(state, at('s', 'other-medium-trading-rack', 16 + STANDING.w, 16))).toEqual([]);
  });

  it.each(['facility-shop', 'facility-pavilion'])('keeps a cell between %s and a tree, and none from a house or the other facility', (facility) => {
    const { width: w, height: h } = getCatalogItem(facility)!;
    const standing = at('f', facility, 16, 16);
    const touching = [
      { x: 16 + w, y: 16 }, { x: 15, y: 16 + h - 1 }, { x: 16, y: 16 + h }, { x: 16 + w - 1, y: 15 }, { x: 16 + w, y: 16 + h }, { x: 15, y: 15 },
    ];
    const clear = [{ x: 17 + w, y: 16 }, { x: 14, y: 16 }, { x: 16, y: 17 + h }, { x: 16, y: 14 }, { x: 17 + w, y: 17 + h }, { x: 14, y: 14 }];
    const alone = (o: PlacedObject) => { const s = makeState(40, 40); s.objects.set(o.id, o); return s; };
    for (const t of touching) {
      expect(messages(alone(standing), at('t', TREE, t.x, t.y)), `tree at ${t.x},${t.y}`).toEqual([['error.building_tree_too_close', 1]]);
      expect(messages(alone(at('t', TREE, t.x, t.y)), standing), `${facility} beside the tree at ${t.x},${t.y}`).toEqual([['error.building_tree_too_close', 1]]);
    }
    for (const t of clear) expect(messages(alone(standing), at('t', TREE, t.x, t.y)), `tree at ${t.x},${t.y}`).toEqual([]);
    const other = facility === 'facility-shop' ? 'facility-pavilion' : 'facility-shop';
    for (const neighbour of [HOUSE, other]) {
      expect(messages(alone(standing), at('n', neighbour, 16 + w, 16)), neighbour).toEqual([]);
      expect(messages(alone(standing), at('n', neighbour, 16 + w, 16 + h)), `${neighbour} at the corner`).toEqual([]);
    }
  });

  it('moving a house onto its own spot is not spacing against itself', () => {
    const state = withHouse();
    expect(createDefaultRegistry().validatePreCommand(placeCmd(at('h', HOUSE, 16, 16)), state).filter((e) => e.ruleId === 'V-PLACE-TRAIT')).toEqual([]);
  });
});

describe('saplings and the trees\' spacing', () => {
  const saplings = getCatalogByRole('canopy').filter(isYoungPlant);
  /** The grown plant of a sapling's species. */
  const grownOf = (sapling: { plant?: { species: string } }): string =>
    getCatalogByRole('canopy').find((i) => !isYoungPlant(i) && i.plant?.species === sapling.plant!.species)!.id;
  /** The eight cells round (20, 20): the four sides and the four corners. */
  const AROUND = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dy) => ({ x: 20 + dx, y: 20 + dy }))).filter((p) => p.x !== 20 || p.y !== 20);
  const verdict = (standing: string, placed: string, p: { x: number; y: number }) => {
    const state = makeState(40, 40);
    state.objects.set('a', at('a', standing, 20, 20));
    return createDefaultRegistry().validatePreCommand(placeCmd(at('b', placed, p.x, p.y)), state).map((e) => e.message);
  };

  it('[EDIT-99] the catalog offers a sapling, each beside a grown tree of its species', () => {
    expect(saplings.length).toBeGreaterThan(0);
    for (const sapling of saplings) expect(getCatalogItem(grownOf(sapling)), sapling.id).toBeDefined();
  });

  it('[EDIT-99] a sapling stands on every side and corner of another sapling and a grown tree, whichever comes second', () => {
    for (const sapling of saplings) {
      const grown = grownOf(sapling);
      for (const p of AROUND) {
        expect(verdict(sapling.id, sapling.id, p), `${sapling.id} beside itself at ${p.x},${p.y}`).toEqual([]);
        expect(verdict(grown, sapling.id, p), `${sapling.id} beside ${grown} at ${p.x},${p.y}`).toEqual([]);
        expect(verdict(sapling.id, grown, p), `${grown} beside ${sapling.id} at ${p.x},${p.y}`).toEqual([]);
        expect(verdict(grown, grown, p), `${grown} beside itself at ${p.x},${p.y}`).toEqual(['error.too_close_same_kind']);
      }
    }
  });

  it.each([
    [HOUSE, 'error.house_tree_too_close'], ['facility-shop', 'error.building_tree_too_close'], ['facility-pavilion', 'error.building_tree_too_close'],
  ])('[EDIT-99] a sapling keeps the cell its grown tree keeps from %s, on every side and corner, whichever comes second', (building, refusal) => {
    const { width: w, height: h } = getCatalogItem(building)!;
    const touching = [
      { x: 20 + w, y: 20 }, { x: 19, y: 20 + h - 1 }, { x: 20, y: 20 + h }, { x: 20 + w - 1, y: 19 }, { x: 20 + w, y: 20 + h }, { x: 19, y: 19 },
    ];
    const clear = [{ x: 21 + w, y: 20 }, { x: 18, y: 20 }, { x: 20, y: 21 + h }, { x: 20, y: 18 }, { x: 21 + w, y: 21 + h }, { x: 18, y: 18 }];
    /** The refusals of `placed` at `p` on a map where only `standing` stands at `q`. */
    const pair = (standing: string, q: { x: number; y: number }, placed: string, p: { x: number; y: number }) => {
      const state = makeState(40, 40);
      state.objects.set('a', at('a', standing, q.x, q.y));
      return createDefaultRegistry().validatePreCommand(placeCmd(at('b', placed, p.x, p.y)), state).map((e) => [e.message, e.messageParams?.n]);
    };
    for (const sapling of saplings) {
      for (const p of touching) {
        expect(pair(building, { x: 20, y: 20 }, sapling.id, p), `${sapling.id} at ${p.x},${p.y}`).toEqual([[refusal, 1]]);
        expect(pair(sapling.id, p, building, { x: 20, y: 20 }), `${building} beside ${sapling.id} at ${p.x},${p.y}`).toEqual([[refusal, 1]]);
        expect(pair(building, { x: 20, y: 20 }, grownOf(sapling), p), `${grownOf(sapling)} at ${p.x},${p.y}`).toEqual([[refusal, 1]]);
      }
      for (const p of clear) {
        expect(pair(building, { x: 20, y: 20 }, sapling.id, p), `${sapling.id} at ${p.x},${p.y}`).toEqual([]);
        expect(pair(sapling.id, p, building, { x: 20, y: 20 }), `${building} a cell from ${sapling.id} at ${p.x},${p.y}`).toEqual([]);
      }
    }
  });

  it('[EDIT-99] a sapling names the roles it keeps its cell from, each one a role of the catalog', () => {
    const roles = new Set(getAllItems().map((i) => itemRole(i)));
    for (const sapling of saplings) {
      const spacing = findTrait(sapling, 'exclusionRadius');
      expect(spacing?.radius, sapling.id).toBe(findTrait(getCatalogItem(grownOf(sapling)), 'exclusionRadius')!.radius);
      expect(spacing?.from?.length, sapling.id).toBeGreaterThan(0);
      for (const role of spacing?.from ?? []) expect(roles.has(role), `${sapling.id} from ${role}`).toBe(true);
      expect(spacing?.from, sapling.id).not.toContain(itemRole(sapling));
    }
  });
});
