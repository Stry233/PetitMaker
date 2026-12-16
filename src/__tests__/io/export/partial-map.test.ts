/** A map holding only a range of load regions: what stands wholly inside, the planet as it starts outside. */
import { describe, expect, it } from 'vitest';
import { createGridState } from '../../../core/model/planet/template';
import { partialMap } from '../../../io/export/partial-map';
import { objectRect } from '../../../state/objects/object-geometry';
import { TerrainType, rect, world } from '../../spec/_world';
import { exportJson, preview, seen } from '../../spec/files/_files';
import { createDefaultRegistry } from '../../../rules';
import { isLegalMap } from '../../../rules/legality';
import { createExecutor } from '../../../state/executor';
import { defaultConfig } from '../../../tools/generation/recipe';
import { generateWith } from '../../_support/generation';
import { makeRng } from '../../../core/base/rng';
import { mapChunkAxes } from '../../../core/grid/map-chunks';
import { rangeOnMap } from '../../../core/grid/capture-frame';

/** A mountain inside the range and one outside, a tree inside, a house across its east edge, a zone
 *  note inside and a text note outside, under a title. */
function rangedMap() {
  const w = world();
  const at = w.openGround(26, 12);
  if (!w.stroke(rect(at, 4, 4), TerrainType.Mountain, 1).ok) throw new Error('the inside mountain was refused');
  if (!w.stroke(rect({ x: at.x + 22, y: at.y }, 3, 3), TerrainType.Mountain, 1).ok) throw new Error('the outside mountain was refused');
  const tree = w.place('tree-apple', at.x + 6, at.y + 2);
  const house = w.place('building-myhouse', at.x + 12, at.y + 4);
  if (!tree.ok || !house.ok) throw new Error('a placement was refused');
  const r = objectRect(w.state.objects.get(house.id!)!);
  w.sandbox.addNote({ kind: 'zone', id: 'zone-in', cells: rect({ x: at.x + 6, y: at.y + 6 }, 2, 1), color: '#FF8A7A', tag: null, num: 1, size: 'm' });
  w.sandbox.addNote({ kind: 'chip', id: 'chip-out', x: at.x + 23, y: at.y + 8, color: '#FFB347', tag: 'plaza', size: 'm' });
  w.state.notes = { title: 'Orchard', description: 'By the hill' };
  const frame = { x: at.x - 1, y: at.y - 1, width: Math.floor(r.x + r.w / 2) - (at.x - 1), height: 12 };
  return { w, at, frame, treeId: tree.id!, houseId: house.id! };
}

describe('partial map', () => {
  it('keeps what stands wholly inside the range and leaves the planet as it starts outside', () => {
    const { w, at, frame, treeId, houseId } = rangedMap();
    const partial = partialMap(w.state, frame);
    const fresh = createGridState(w.state.template);
    expect(partial.cells[at.y]![at.x]!.terrain).toEqual(w.state.cells[at.y]![at.x]!.terrain);
    expect(partial.cells[at.y]![at.x + 22]!.terrain).toEqual(fresh.cells[at.y]![at.x + 22]!.terrain);
    const has = (id: string) => {
      const { catalogId, position } = w.state.objects.get(id)!;
      return [...partial.objects.values()].some((o) => o.catalogId === catalogId && o.position.x === position.x && o.position.y === position.y);
    };
    expect(has(treeId)).toBe(true);
    expect(has(houseId)).toBe(false);
    for (const id of fresh.objects.keys()) expect(partial.objects.has(id)).toBe(true);
    expect(partial.annotations?.items.map((n) => n.id)).toEqual(['zone-in']);
    expect(partial.notes).toEqual({ title: 'Orchard', description: 'By the hill' });
  });

  it('keeps the origin record of what it holds alone', () => {
    const { w, at, frame, treeId, houseId } = rangedMap();
    const live = w.state.provenance;
    if (!live?.cellTaint[at.y]?.[at.x + 22] || !live.objectTaint.has(houseId)) throw new Error('the live map records no origin outside the range');
    const record = partialMap(w.state, frame).provenance!;
    expect(record.cellTaint[at.y]![at.x]).toEqual(live.cellTaint[at.y]![at.x]);
    expect(record.cellTaint[at.y]![at.x + 22]).toBeNull();
    expect(record.objectTaint.has(treeId)).toBe(true);
    expect(record.objectTaint.has(houseId)).toBe(false);
  });

  it('opens from its map file as the same map', async () => {
    const { w, frame } = rangedMap();
    const partial = partialMap(w.state, frame);
    const { preview: opened } = await preview(exportJson(partial, ['annotations', 'notes']));
    expect(seen(opened.state)).toBe(seen(partial));
    expect(opened.state.annotations?.items).toEqual(partial.annotations!.items);
  });

  it('opens legal for any range of a generated map, whatever the range cuts through', () => {
    const rules = createDefaultRegistry();
    for (const seed of [11, 23]) {
      const w = world();
      const exec = createExecutor(w.state, rules);
      exec.transaction({ silent: true }, () => { generateWith(w.state, exec, defaultConfig('designed', { maxElevation: 8, seed })); });
      exec.beginStroke().commit();
      expect(isLegalMap(w.state, rules)).toBe(true);
      const { columns, rows } = mapChunkAxes(w.state.template);
      const rng = makeRng(seed);
      const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rng.float() * xs.length)]!;
      for (let i = 0; i < 6; i++) {
        const [c0, c1] = [pick(columns), pick(columns)].sort((a, b) => a.start - b.start);
        const [r0, r1] = [pick(rows), pick(rows)].sort((a, b) => a.start - b.start);
        const cells = rangeOnMap(w.state.template, { x: c0!.start, y: r0!.start, width: c1!.end - c0!.start, height: r1!.end - r0!.start });
        if (!cells) continue;
        expect(isLegalMap(partialMap(w.state, cells), rules), JSON.stringify({ seed, cells })).toBe(true);
      }
    }
  });
});
