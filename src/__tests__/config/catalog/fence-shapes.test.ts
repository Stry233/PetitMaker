import { describe, expect, it } from 'vitest';
import type { CatalogModel, ModelPart } from '../../../config/catalog/model-spec';
import { decodeModel, encodeModels, meshTable } from '../../../config/catalog/model-codec';
import { loadModels } from '../../../config/catalog/models';
import { fenceShapesOf } from '../../../core/model/catalog/fence-joins';
import { joinFamily, joinReach } from '../../../core/model/catalog/traits';
import { getKnownItems } from '../../../state/catalog/catalog';
import { getJoinShape } from '../../../view/map3d/models/registry';

/** The largest change the Lite form allows any number: a quantized vertex's half step is less. */
const NUMBER_ERROR = 1 / 4095;

/** Whether `b` is `a` with every number within `NUMBER_ERROR` and no field added or lost. */
function close(a: unknown, b: unknown): boolean {
  if (typeof a === 'number') return typeof b === 'number' && Math.abs(a - b) < NUMBER_ERROR;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => close(v, b[i]));
  if (a && typeof a === 'object') {
    if (!b || typeof b !== 'object') return false;
    const keys = Object.keys(a).sort();
    return keys.join() === Object.keys(b).sort().join() && keys.every((k) => close((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
  }
  return a === b;
}

const post: ModelPart = { shape: 'box', size: [0.1, 0.8, 0.1], pos: [0.4500004, 0, 0], color: '#5a4030' };
const rail: ModelPart = { shape: 'box', size: [1, 0.08, 0.06], pos: [0, 0.512345, 0], color: '#6b4c38' };
const cap: ModelPart = {
  shape: 'mesh', size: [0.2, 0.1, 0.2], pos: [0, 0.8, 0], color: '#7a5a44',
  mesh: { vertices: [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.123456, 1, 0.5], [-0.25, 0.333333, 0.5]], triangles: [[0, 2, 1], [0, 3, 2]] },
};
const fence: CatalogModel = {
  model3d: { heightInLayers: 0.63, parts: [post, rail, cap] },
  joinParts: [{ ...rail, size: [0.5, 0.08, 0.06], pos: [0.25, 0.5, 0] }, { ...rail, size: [0.06, 0.08, 0.5], pos: [0, 0.5, 0.25], rotY: 90 }],
  joinShapes: { corner: { parts: [0, 3, 4, 2] }, straight: { parts: [0, 1, 2] } },
};

/** `models` through the Lite form: encoded, carried as JSON text as a Lite module carries them, decoded. */
function throughLite(models: CatalogModel[]): CatalogModel[] {
  const { table, models: bodies } = encodeModels(models);
  const meshes = meshTable(table);
  return bodies.map((body) => decodeModel(JSON.parse(JSON.stringify(body)) as typeof body, meshes));
}

describe("a fence's joined shapes in its sidecar", () => {
  it('reach a Lite build as the sidecar holds them', () => {
    const [decoded] = throughLite([fence]);
    expect(close(fence, decoded)).toBe(true);
  });

  it('are all there for every member of a join family', async () => {
    const members = getKnownItems().filter((item) => joinFamily(item) !== undefined);
    await loadModels(members.map((item) => item.id));
    const lacking = members.filter((item) => !fenceShapesOf(joinReach(item)!).every((shape) => {
      const parts = getJoinShape(item.id, shape)?.parts;
      return parts && parts.length > 0 && parts.every(Boolean);
    }));
    expect(members.length).toBeGreaterThan(0);
    expect(lacking.map((item) => item.id)).toEqual([]);
  });

  it('leave a sidecar without them as it was', () => {
    const plain: CatalogModel = { model3d: { parts: [post, cap] } };
    const [decoded] = throughLite([plain]);
    expect(Object.keys(decoded!)).toEqual(['model3d']);
    expect(close(plain, decoded)).toBe(true);
  });
});
