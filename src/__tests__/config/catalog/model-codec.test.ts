import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { decodeModel, encodeModels, meshTable } from '../../../config/catalog/model-codec';
import type { CatalogModel, ModelPart, ModelSpec } from '../../../config/catalog/model-spec';
import { walkFiles } from '../../_support/source-graph';

const CATALOG_DIR = resolve(__dirname, '../../../config/catalog');
/** A quantized vertex may move half a step of the unit box's 4095 on each axis. */
const VERTEX_ERROR = 0.5 / 4095 + 1e-12;
/** `size` and `pos` keep four decimals. */
const PLACEMENT_ERROR = 0.5e-4 + 1e-12;

/** Encodes, then decodes as Lite does: the table and each body travel as JSON text in the script. */
function roundTrip(models: CatalogModel[]): { decoded: CatalogModel[]; table: string } {
  const { table, models: encoded } = encodeModels(models);
  const mesh = meshTable(JSON.parse(JSON.stringify(table)) as string);
  return { decoded: encoded.map((body) => decodeModel(JSON.parse(JSON.stringify(body)) as typeof body, mesh)), table };
}

/** Every way `after` differs from `before` beyond the codec's bounds, and the largest vertex error. */
function differences(before: CatalogModel, after: CatalogModel): { problems: string[]; vertexError: number } {
  const problems: string[] = [];
  let vertexError = 0;
  const keys = (o: object): string[] => Object.keys(o).sort();
  if (keys(before).join() !== keys(after).join()) problems.push(`sidecar keys ${keys(after).join()}`);
  for (const key of ['model3d', 'deckModel3d'] as const) {
    const a: ModelSpec | undefined = before[key];
    const b: ModelSpec | undefined = after[key];
    if (!a || !b) continue;
    const { parts: aParts, ...aRest } = a;
    const { parts: bParts, ...bRest } = b;
    if (JSON.stringify(aRest) !== JSON.stringify(bRest)) problems.push(`${key} fields`);
    if (aParts.length !== bParts.length) { problems.push(`${key} part count`); continue; }
    aParts.forEach((p: ModelPart, i) => {
      const q = bParts[i]!;
      const at = `${key}.parts[${i}]`;
      if (keys(p).join() !== keys(q).join()) problems.push(`${at} keys`);
      for (const field of ['size', 'pos'] as const) {
        if (p[field].some((v, k) => !(Math.abs(v - q[field][k]!) <= PLACEMENT_ERROR))) problems.push(`${at}.${field}`);
      }
      const { size: _s, pos: _p, mesh: pMesh, ...pRest } = p;
      const { size: _t, pos: _q, mesh: qMesh, ...qRest } = q;
      if (JSON.stringify(pRest) !== JSON.stringify(qRest)) problems.push(`${at} fields`);
      if (!pMesh || !qMesh) { if (pMesh || qMesh) problems.push(`${at}.mesh`); return; }
      if (JSON.stringify(pMesh.triangles) !== JSON.stringify(qMesh.triangles)) problems.push(`${at}.mesh.triangles`);
      if (pMesh.vertices.length !== qMesh.vertices.length) { problems.push(`${at}.mesh.vertices count`); return; }
      pMesh.vertices.forEach((v, j) => v.forEach((c, k) => {
        const error = Math.abs(c - qMesh.vertices[j]![k]!);
        if (!(error <= VERTEX_ERROR)) problems.push(`${at}.mesh.vertices[${j}][${k}]`);
        vertexError = Math.max(vertexError, error);
      }));
    });
  }
  return { problems, vertexError };
}

describe("Lite's model sidecar encoding", () => {
  it('gives every sidecar back within the bounds', () => {
    const files = walkFiles(CATALOG_DIR, { accept: /\.model\.json$/ }).sort();
    expect(files.length).toBeGreaterThan(0);
    const models = files.map((f) => JSON.parse(readFileSync(f, 'utf8')) as CatalogModel);
    const { decoded } = roundTrip(models);
    let vertexError = 0;
    const problems: string[] = [];
    models.forEach((model, i) => {
      const found = differences(model, decoded[i]!);
      vertexError = Math.max(vertexError, found.vertexError);
      problems.push(...found.problems.slice(0, 3).map((p) => `${files[i]}: ${p}`));
    });
    expect(problems).toEqual([]);
    expect(vertexError).toBeLessThan(1 / 4095);
  });

  it('shares one mesh among the parts that use it and keeps every other part as authored', () => {
    const square = { vertices: [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 1, 0.5], [0.25, 0.123456, 0.5]], triangles: [[0, 1, 2], [0, 2, 3]] } as NonNullable<ModelPart['mesh']>;
    const sheet: ModelPart = { shape: 'mesh', size: [1.234567, 0.5, 2], pos: [0, 0.000049, -0.33333333], color: '#c98a5a', rotY: 33.333333, mesh: square };
    const post: ModelPart = { shape: 'cylinder', size: [0.1, 1, 0.1], pos: [0.2, 0, 0.2], color: '#5a3a2a', seg: 6, taper: 0.6, fullOnly: true, proximityGroup: false };
    const models: CatalogModel[] = [
      { model3d: { parts: [sheet, post], heightInLayers: 1.5, heightScale: 'vertical', fitToFootprint: { mode: 'contain', inset: [0.5, 0], align: [1, 0] } } },
      { deckModel3d: { footprint: [3, 2], parts: [{ ...sheet, color: '#ffffff' }] } },
    ];
    const { decoded, table } = roundTrip(models);
    expect(table.split('#')[1]!.split('|')).toHaveLength(1);
    const [first, second] = decoded;
    expect(first!.model3d!.parts[0]).toMatchObject({ shape: 'mesh', size: [1.2346, 0.5, 2], pos: [0, 0, -0.3333], color: '#c98a5a', rotY: 33.333333 });
    expect(first!.model3d!.parts[0]!.mesh!.triangles).toEqual([[0, 1, 2], [0, 2, 3]]);
    expect(first!.model3d!.parts[0]!.mesh!.vertices[3]![0]).toBeCloseTo(3071 / 4095 - 0.5, 12);
    expect(first!.model3d!.parts[0]!.mesh!.vertices.slice(0, 3)).toEqual([[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 1, 0.5]]);
    expect(first!.model3d!.parts[1]).toEqual(post);
    expect({ ...first!.model3d!, parts: [] }).toEqual({ ...models[0]!.model3d!, parts: [] });
    expect(second!.deckModel3d!.footprint).toEqual([3, 2]);
    expect(second!.deckModel3d!.parts[0]!.mesh).toBe(first!.model3d!.parts[0]!.mesh);
    expect(differences(models[0]!, first!).problems).toEqual([]);
  });

  it('refuses what it cannot carry rather than losing it', () => {
    const outside: CatalogModel = { model3d: { parts: [{ shape: 'mesh', size: [1, 1, 1], pos: [0, 0, 0], color: '#000000', mesh: { vertices: [[0, 1.01, 0]], triangles: [] } }] } };
    expect(() => encodeModels([outside])).toThrow(/outside the unit box/);
    expect(() => encodeModels([{ model3d: { parts: [] }, extra: 1 } as CatalogModel])).toThrow(/extra/);
    expect(() => meshTable('petit-meshes-0##')).toThrow(/Not a/);
  });
});
