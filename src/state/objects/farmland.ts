/**
 * Farmland and the crops on it. Each cell of farmland is one farm plot of the map's limit
 * (`GridState.farmPlotLimit`); a crop stands only on farmland, and where one lands without any it lays
 * its own (`crop.lays`), which leaves with it, while farmland laid first stays. Which farmland a crop
 * laid is told by its item alone, so no file carries a mark for it.
 */
import { cropLays, isCrop, isFarmland } from '../../core/model/catalog/traits';
import type { GridState, PlacedObject } from '../../core/model/types';
import { cellKey } from '../../core/grid/rect';
import { getCatalogItem, getKnownItems } from '../catalog/catalog';
import { getObjectIndex } from './object-index';

/** Every farmland item the catalog knows, offered or laid by crops alone. */
const knownFarmland = (): string[] => getKnownItems().filter(isFarmland).map((i) => i.id);

/** The farmland items crops lay, which leave with their crop. */
export const cropLaidFarmland = (): ReadonlySet<string> => new Set(getKnownItems().flatMap((i) => (isCrop(i) ? [cropLays(i)!] : [])));

/** The farm plots the map holds: its cells of farmland. */
export function farmPlotsUsed(state: GridState): number {
  const counts = getObjectIndex(state).countByCatalog;
  return knownFarmland().reduce((sum, id) => sum + (counts.get(id) ?? 0), 0);
}

/** The farmland on the cell `at`, or undefined. */
export function farmlandAt(state: GridState, at: { x: number; y: number }): PlacedObject | undefined {
  const coating = getObjectIndex(state).roadByCell.get(cellKey(at.x, at.y));
  return coating && isFarmland(getCatalogItem(coating.catalogId)) ? coating : undefined;
}

/** The crop standing on the cell `at`, or undefined. */
export function cropAt(state: GridState, at: { x: number; y: number }): PlacedObject | undefined {
  return getObjectIndex(state).byCell.get(cellKey(at.x, at.y))
    ?.find((e) => isCrop(e.item) && e.obj.position.x === at.x && e.obj.position.y === at.y)?.obj;
}

/** The crops on the map with no farmland under them: those an open stroke placed, before its commit lays theirs. */
export function cropsAwaitingFarmland(state: GridState, except?: string): number {
  let n = 0;
  for (const e of getObjectIndex(state).entries) if (isCrop(e.item) && e.obj.id !== except && !farmlandAt(state, e.obj.position)) n++;
  return n;
}

/** Whether `farmland` was laid by a crop, and so leaves when no crop stands on it. */
export const laidByCrop = (farmland: Pick<PlacedObject, 'catalogId'>): boolean => cropLaidFarmland().has(farmland.catalogId);
