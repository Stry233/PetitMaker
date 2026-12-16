import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { hasModelBody, loadedModel, loadModels, missingModels, modelSidecarIds } from '../../../config/catalog/models';
import { CATEGORIES } from '../../../config/catalog/categories';
import { getCatalogItem, getKnownItems, landmarkItem } from '../../../state/catalog/catalog';
import { walkFiles } from '../../_support/source-graph';

const CATALOG_DIR = resolve(__dirname, '../../../config/catalog');

const jsonFiles = (dir: string): string[] => walkFiles(dir, { accept: /\.json$/ });

const files = jsonFiles(CATALOG_DIR);
const sidecars = files.filter((f) => f.endsWith('.model.json'));
const records = files.filter((f) => !f.endsWith('.model.json'));

const anchorSidecar = join(CATALOG_DIR, 'landmark.model.json');
const idOfSidecar = (f: string): string =>
  f === anchorSidecar ? landmarkItem().id : relative(CATALOG_DIR, f).split('/').pop()!.replace(/\.model\.json$/, '');

describe('the catalog model table', () => {
  it('knows which items have a model from file names alone', () => {
    expect(sidecars).toContain(anchorSidecar);
    expect(modelSidecarIds().sort()).toEqual(sidecars.map(idOfSidecar).sort());
    for (const f of sidecars) expect(hasModelBody(idOfSidecar(f)), f).toBe(f !== anchorSidecar);
    expect(missingModels(['no-such-item'])).toEqual([]);
  });

  it('fetches each sidecar under the id of the item beside it, once', async () => {
    const some = modelSidecarIds().slice(0, 3);
    await Promise.all([loadModels(some), loadModels(some)]);
    expect(missingModels(some)).toEqual([]);
    const first = loadedModel(some[0]!);
    await loadModels(some);
    expect(loadedModel(some[0]!)).toBe(first);
    await loadModels(modelSidecarIds());
    for (const f of sidecars) expect(loadedModel(idOfSidecar(f)), f).toEqual(JSON.parse(readFileSync(f, 'utf8')) as unknown);
  });

  it('names only items the catalog knows', () => {
    for (const id of modelSidecarIds()) expect(getCatalogItem(id), id).toBeDefined();
  });

  it('keeps every model out of the item records the boot catalog and the workers parse', () => {
    for (const f of records) {
      const record = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
      expect(Object.keys(record).filter((k) => k === 'model3d' || k === 'deckModel3d'), f).toEqual([]);
    }
  });

  it('gives every item placed one by one a model or deck parts, and no brush surface either', async () => {
    await loadModels(modelSidecarIds());
    const placed = new Set<string>(CATEGORIES.filter((c) => c.placement).map((c) => c.id));
    const missing = getKnownItems().filter(
      (i) => placed.has(i.category) && !loadedModel(i.id)?.model3d && !loadedModel(i.id)?.deckModel3d,
    ).map((i) => i.id);
    const surfaces = getKnownItems().filter((i) => !placed.has(i.category) && loadedModel(i.id)).map((i) => i.id);
    expect({ missing, surfaces }).toEqual({ missing: [], surfaces: [] });
    expect(loadedModel(landmarkItem().id)?.deckModel3d).toBeDefined();
  });

  it('answers a body model from file names as the fetched sidecar does', async () => {
    await loadModels(modelSidecarIds());
    for (const id of modelSidecarIds()) expect(hasModelBody(id), id).toBe(loadedModel(id)?.model3d !== undefined);
  });
});
