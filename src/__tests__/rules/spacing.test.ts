import { describe, expect, it } from 'vitest';
import { ROTATIONS, type GridState, type PlacedObject, type Rotation } from '../../core/model/types';
import { getRotatedSize } from '../../core/grid/footprint';
import { findTrait, isYoungPlant } from '../../core/model/traits';
import { getCatalogItem, getCatalogByRole } from '../../state/catalog';
import { hasGate } from '../../state/object-geometry';
import { traitPlacementRule } from '../../rules/placement';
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
    for (const item of getCatalogByRole('home').filter(hasGate)) expect(findTrait(item, 'exclusionRadius'), item.id).toEqual({ type: 'exclusionRadius', radius: 1 });
    expect(findTrait(getCatalogItem('other-medium-trading-rack'), 'exclusionRadius')).toBeUndefined();
  });

  it.each(ROTATIONS)('keeps a cell between two houses on every side, the second turned %i degrees', (rotation) => {
    const state = withHouse();
    const { w, h } = getRotatedSize(getCatalogItem(HOUSE)!, rotation);
    // East, west, south and north of the standing house's footprint from (16, 16).
    const sides = (gap: number) => [
      { x: 16 + STANDING.w + gap, y: 16 }, { x: 16 - w - gap, y: 16 }, { x: 16, y: 16 + STANDING.h + gap }, { x: 16, y: 16 - h - gap },
    ];
    for (const p of sides(0)) expect(messages(state, at('n', HOUSE, p.x, p.y, rotation)), `${p.x},${p.y}`).toEqual([['error.house_too_close', 1]]);
    for (const p of sides(1)) expect(messages(state, at('n', HOUSE, p.x, p.y, rotation)), `${p.x},${p.y}`).toEqual([]);
  });

  it.each(ROTATIONS)('counts a diagonal corner as touching, the second house turned %i degrees', (rotation) => {
    const state = withHouse();
    const { w, h } = getRotatedSize(getCatalogItem(HOUSE)!, rotation);
    const corners = (gap: number) => [
      { x: 16 + STANDING.w + gap, y: 16 + STANDING.h + gap }, { x: 16 - w - gap, y: 16 + STANDING.h + gap },
      { x: 16 + STANDING.w + gap, y: 16 - h - gap }, { x: 16 - w - gap, y: 16 - h - gap },
    ];
    for (const p of corners(0)) expect(messages(state, at('n', HOUSE, p.x, p.y, rotation)), `${p.x},${p.y}`).toEqual([['error.house_too_close', 1]]);
    for (const p of corners(1)) expect(messages(state, at('n', HOUSE, p.x, p.y, rotation)), `${p.x},${p.y}`).toEqual([]);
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

  it.each(['facility-shop', 'facility-pavilion'])('keeps a cell between %s and a tree, a house or the other facility', (facility) => {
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
      expect(messages(alone(standing), at('n', neighbour, 16 + w, 16)), neighbour).toEqual([['error.building_too_close', 1]]);
      expect(messages(alone(standing), at('n', neighbour, 17 + w, 16)), neighbour).toEqual([]);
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

  it('[EDIT-99] a sapling stands on every side and corner of another sapling, a grown tree and a house, whichever comes second', () => {
    for (const sapling of saplings) {
      const grown = grownOf(sapling);
      for (const p of AROUND) {
        expect(verdict(sapling.id, sapling.id, p), `${sapling.id} beside itself at ${p.x},${p.y}`).toEqual([]);
        expect(verdict(grown, sapling.id, p), `${sapling.id} beside ${grown} at ${p.x},${p.y}`).toEqual([]);
        expect(verdict(sapling.id, grown, p), `${grown} beside ${sapling.id} at ${p.x},${p.y}`).toEqual([]);
        expect(verdict(grown, grown, p), `${grown} beside itself at ${p.x},${p.y}`).toEqual(['error.too_close_same_kind']);
      }
      const house = getCatalogItem(HOUSE)!;
      expect(verdict(sapling.id, HOUSE, { x: 21, y: 20 }), `${HOUSE} beside ${sapling.id}`).toEqual([]);
      expect(verdict(HOUSE, sapling.id, { x: 20 + house.width, y: 20 }), `${sapling.id} beside ${HOUSE}`).toEqual([]);
    }
  });
});
