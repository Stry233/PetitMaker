/** A table and items that stand on it, for the length of a test file: the catalog holds no table yet,
 *  so four shipped items take the traits while the file runs and give them back after. Their
 *  footprints and share indices stay their own, so files and share codes carry them as they are. */
import { afterAll, beforeAll } from 'vitest';
import { __setCatalogItem, getCatalogItem } from '../../state/catalog/catalog';
import type { CatalogEntry } from '../../config/catalog/catalog-entry';
import type { PlacementTrait } from '../../core/model/types';

/** A 3 by 2 table. */
export const TABLE = 'decoration-urban-street-blue-container';
/** A 1 by 1 item for the ground or a table. */
export const VASE = 'decoration-harvest-basket';
/** A 2 by 1 item for the ground or a table. */
export const RUNNER = 'decoration-grainharvesters-haystacks';
/** A 1 by 1 item for a table only. */
export const CUP = 'decoration-holiday-bucket';
/** A 1 by 1 item for the ground only. */
export const POST = 'decoration-laneway-signpost';
/** The table's top above the ground it stands on, in cells. */
export const TABLE_TOP = 0.75;

const GROUND: PlacementTrait[] = [
  { type: 'flat' }, { type: 'coatingSupport' }, { type: 'groundZones', onGrass: true, onSand: true, acrossBoundary: false },
];

/** Gives the fixtures their traits before the file's tests and the shipped items back after. */
export function lendTableTraits(): void {
  const originals = new Map<string, CatalogEntry>();
  const take = (id: string, traits: PlacementTrait[]): void => {
    const item = getCatalogItem(id);
    if (!item) throw new Error(`no catalog item ${id}`);
    originals.set(id, item);
    __setCatalogItem({ ...item, traits });
  };
  beforeAll(() => {
    take(TABLE, [...GROUND, { type: 'tableTop', height: TABLE_TOP }]);
    take(VASE, [...GROUND, { type: 'surfaces', on: ['ground', 'table'] }]);
    take(RUNNER, [...GROUND, { type: 'surfaces', on: ['ground', 'table'] }]);
    take(CUP, [{ type: 'flat' }, { type: 'surfaces', on: ['table'] }]);
  });
  afterAll(() => { for (const item of originals.values()) __setCatalogItem(item); });
}
