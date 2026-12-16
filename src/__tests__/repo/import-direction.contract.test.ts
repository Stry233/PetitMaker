/**
 * A module imports from its own layer or one below it, in the order of `scripts/layers.mts:LAYERS`.
 * dependency-cruiser holds the rules `_support/layer-rules.ts` builds from that order: no import
 * joins a pair in `APART_LAYERS`, and no import points up, type-only imports included: a type a
 * lower layer needs is declared where that layer may read it, and the higher layer reads it there.
 * Root entry files and `src/lite/` rank above every layer, and a path `LEAF_RANKS` names ranks with
 * the lower layer it gives.
 *
 * `state` sits below `tools`, so the layer rules allow a tool to import the store; but a store read
 * mid-stroke is a hidden argument that can differ between the cursor probe and the click. Tools get
 * the store's facts, toasts and held keys through `ToolContext` (`editor/session/tool-wiring.ts`),
 * which two more rules hold. `state/catalog/catalog`, `state/objects/object-index` and `state/objects/object-geometry` are
 * pure, not the store.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import type { ICruiseResult } from 'dependency-cruiser';
import { SRC, subfolders } from '../_support/source-graph';
import { cruiseLayers, describeViolations, layerOfPath } from '../_support/layer-rules';
import { LAYER_RANK, type Layer } from '../../../scripts/layers.mts';

let result: ICruiseResult;
beforeAll(async () => {
  result = await cruiseLayers();
});

describe('layer rules', () => {
  it('src/ breaks no layer rule', () => {
    // A cruise that resolved nothing would break no rule either.
    expect(result.summary.totalCruised).toBeGreaterThan(1000);
    expect(describeViolations(result)).toEqual([]);
  });

  it('ranks a leaf path with the layer it is given', () => {
    // Paths no file holds, so this test names no source.
    expect(layerOfPath('src/i18n/keys.tsx')).toBe('config');
    expect(layerOfPath('src/i18n/locales/help/xx.ts')).toBe('config');
    expect(layerOfPath('src/i18n/keyring.ts')).toBe('i18n');
    expect(layerOfPath('src/xx.ts')).toBe('entry');
    expect(layerOfPath('src/lite/xx.ts')).toBe('entry');
  });
});

/** The top-level folders of `src/` that are not layers: the Lite entry and the tests. */
const NON_LAYER_FOLDERS: ReadonlySet<string> = new Set(['lite', '__tests__']);

describe('top-level src folders are layers', () => {
  it('every top-level folder of src/ is ranked in LAYERS or is a named exception', () => {
    expect(subfolders(SRC).filter((name) => !NON_LAYER_FOLDERS.has(name) && !LAYER_RANK.has(name as Layer))).toEqual([]);
  });
});
