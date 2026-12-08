/**
 * The compact form Lite ships the catalog's model sidecars in: `scripts/lite-build-plugin.mts` encodes
 * them at build time, and each item's module decodes its own back into the sidecar's ModelSpec objects
 * when the item's model loads, so everything downstream reads the specs the web build reads.
 *
 * Every mesh moves into one shared table and its part keeps the table index (`mesh: number`); a part
 * whose `mesh` is an object passes through as it is. `size` and `pos` are rounded to
 * `PLACEMENT_DECIMALS`; every other field is kept.
 *
 * The table is text: `MESH_TABLE_TAG`, the meshes, then the triangle lists they share, the three
 * sections joined by `#` and the records within each by `|`. A mesh is its vertices quantized to
 * `MESH_STEPS` steps per axis over the unit box (x and z in [-0.5, 0.5], y in [0, 1]), each axis
 * written as every vertex's change from the vertex before, comma-separated; x, y, z and the index of
 * its triangle list are joined by `;`. A triangle list is each corner's change from the same corner of
 * the triangle before. Decimal text deflates smaller than base64 of a binary form, and the package
 * deflates the script; meshes are ordered by triangle list so similar ones fall in one deflate window.
 */
import type { CatalogModel, DeckModelSpec, ModelPart, ModelSpec } from './model-spec';

type Mesh = NonNullable<ModelPart['mesh']>;
type Triangle = Mesh['triangles'][number];
type Vertex = Mesh['vertices'][number];

/** A part as encoded: a mesh it carries is the index of a mesh in the table. */
type EncodedPart = Omit<ModelPart, 'mesh'> & { mesh?: number | Mesh };
type EncodedSpec<S extends ModelSpec> = Omit<S, 'parts'> & { parts: EncodedPart[] };

/** One sidecar as encoded. */
export interface EncodedModel {
  model3d?: EncodedSpec<ModelSpec>;
  deckModel3d?: EncodedSpec<DeckModelSpec>;
  joinParts?: EncodedPart[];
  joinShapes?: CatalogModel['joinShapes'];
}

/** A mesh by its index in the table. */
type MeshLookup = (index: number) => Mesh;

/** Names the format and its version; a table written any other way does not decode. */
const MESH_TABLE_TAG = 'petit-meshes-1';
/** Quantization steps per axis over the unit box (12 bits): a vertex moves at most 1/8190 of its part. */
const MESH_STEPS = 4095;
/** Each axis's lowest value in the unit box, which is one unit wide on every axis. */
const BOX_MIN: Vertex = [-0.5, 0, -0.5];
/** The decimals `size` and `pos` keep, in cells. */
const PLACEMENT_DECIMALS = 4;
/** The sidecar fields that hold a spec; an encoded sidecar holds no other. */
const SPEC_KEYS = ['model3d', 'deckModel3d', 'joinParts', 'joinShapes'] as const;

const integers = (field: string): number[] => (field === '' ? [] : field.split(',').map(Number));
/** Each value's change from the one before, the first's from zero, comma-separated. */
const changes = (values: readonly number[]): string => values.map((v, i) => v - (i > 0 ? values[i - 1]! : 0)).join(',');

/** The table's lookup. A mesh decodes on first use and is shared by every part that uses it, so its
 *  readers leave it unchanged, as they leave a parsed sidecar. */
export function meshTable(text: string): MeshLookup {
  const sections = text.split('#');
  if (sections.length !== 3 || sections[0] !== MESH_TABLE_TAG) throw new Error(`Not a ${MESH_TABLE_TAG} mesh table`);
  const records = sections[1]!.split('|');
  const lists = sections[2]!.split('|');
  const meshes: Mesh[] = [];
  const triangleLists: Triangle[][] = [];
  const triangles = (index: number): Triangle[] => {
    let list = triangleLists[index];
    if (!list) {
      const field = lists[index];
      if (field === undefined) throw new Error(`No triangle list ${index} in the mesh table`);
      const corner = integers(field);
      list = [];
      let a = 0; let b = 0; let c = 0;
      for (let i = 0; i + 2 < corner.length; i += 3) list.push([a += corner[i]!, b += corner[i + 1]!, c += corner[i + 2]!]);
      triangleLists[index] = list;
    }
    return list;
  };
  return (index) => {
    let mesh = meshes[index];
    if (!mesh) {
      const record = records[index];
      if (record === undefined) throw new Error(`No mesh ${index} in the mesh table`);
      const fields = record.split(';');
      const [x, y, z] = BOX_MIN.map((min, k) => {
        let value = 0;
        return integers(fields[k] ?? '').map((change) => (value += change) / MESH_STEPS + min);
      });
      mesh = { vertices: x!.map((vx, i): Vertex => [vx, y![i]!, z![i]!]), triangles: triangles(Number(fields[3])) };
      meshes[index] = mesh;
    }
    return mesh;
  };
}

/** The sidecar `encoded` was encoded from, its meshes taken from `mesh`. */
export function decodeModel(encoded: EncodedModel, mesh: MeshLookup): CatalogModel {
  const parts = (list: readonly EncodedPart[]): ModelPart[] =>
    list.map((part) => (typeof part.mesh === 'number' ? { ...part, mesh: mesh(part.mesh) } : part as ModelPart));
  const out: { -readonly [K in keyof CatalogModel]: CatalogModel[K] } = {};
  if (encoded.model3d) out.model3d = { ...encoded.model3d, parts: parts(encoded.model3d.parts) };
  if (encoded.deckModel3d) out.deckModel3d = { ...encoded.deckModel3d, parts: parts(encoded.deckModel3d.parts) };
  if (encoded.joinParts) out.joinParts = parts(encoded.joinParts);
  if (encoded.joinShapes) out.joinShapes = encoded.joinShapes;
  return out;
}

/** Encodes `models` into one mesh table and each model's encoded body, in the order given. Throws on a
 *  sidecar field the format does not carry or a vertex outside the unit box, so nothing is lost silently.
 *  Like the decoder it uses nothing past ES2017, so the module holds Lite's baseline whatever a bundle keeps. */
export function encodeModels(models: readonly CatalogModel[]): { table: string; models: EncodedModel[] } {
  const scale = 10 ** PLACEMENT_DECIMALS;
  const round = (values: readonly number[]): [number, number, number] => {
    const [x, y, z] = values.map((v) => Math.round(v * scale) / scale);
    return [x!, y!, z!];
  };
  const lists = new Map<string, number>();
  /** Each distinct mesh, keyed by its record, with the parts that use it. */
  const entries = new Map<string, { first: number; list: number; parts: EncodedPart[] }>();
  const encodePart = (part: ModelPart): EncodedPart => {
    const out: EncodedPart = { ...part, size: round(part.size), pos: round(part.pos) };
    if (!part.mesh) return out;
    const axes = BOX_MIN.map((min, k) => changes(part.mesh!.vertices.map((v) => {
      const q = Math.round((v[k]! - min) * MESH_STEPS);
      if (!(q >= 0 && q <= MESH_STEPS)) throw new Error(`A mesh vertex lies outside the unit box: ${JSON.stringify(v)}`);
      return q;
    })));
    const corners: number[] = [];
    part.mesh.triangles.forEach((t, i) => { for (let j = 0; j < 3; j++) corners.push(t[j]! - (i > 0 ? part.mesh!.triangles[i - 1]![j]! : 0)); });
    const triangleList = corners.join(',');
    let list = lists.get(triangleList);
    if (list === undefined) lists.set(triangleList, list = lists.size);
    const record = `${axes.join(';')};${list}`;
    let entry = entries.get(record);
    if (!entry) entries.set(record, entry = { first: entries.size, list, parts: [] });
    entry.parts.push(out);
    return out;
  };
  const encodeSpec = <S extends ModelSpec>(spec: S): EncodedSpec<S> => ({ ...spec, parts: spec.parts.map(encodePart) });
  const encoded = models.map((model): EncodedModel => {
    const other = Object.keys(model).filter((key) => !(SPEC_KEYS as readonly string[]).includes(key));
    if (other.length > 0) throw new Error(`A model sidecar carries fields the Lite form does not: ${other.join(', ')}`);
    const out: EncodedModel = {};
    if (model.model3d) out.model3d = encodeSpec(model.model3d);
    if (model.deckModel3d) out.deckModel3d = encodeSpec(model.deckModel3d);
    if (model.joinParts) out.joinParts = model.joinParts.map(encodePart);
    if (model.joinShapes) out.joinShapes = model.joinShapes;
    return out;
  });
  const records = [...entries].sort(([, a], [, b]) => a.list - b.list || a.first - b.first);
  records.forEach(([, entry], index) => { for (const part of entry.parts) part.mesh = index; });
  return { table: [MESH_TABLE_TAG, records.map(([record]) => record).join('|'), [...lists.keys()].join('|')].join('#'), models: encoded };
}
