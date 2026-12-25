/** A Share Image of a range of load regions: its code opens as a new map holding only that range. */
import { describe, expect } from 'vitest';
import { spec } from '../../_support/spec';
import { pictureRange } from '../../../editor/export/picture/picture-range';
import { rangeLabels, wholeMapLabels } from '../../../io/export/run/excel-map';
import { TerrainType, rect, world } from '../_world';
import { importCode, seen, shareCode } from './_files';

describe('share picture of a range', () => {
  spec('FILE-46', 'a picture of a range carries a code that opens as the map holding only that range', async () => {
    const w = world();
    const at = w.openGround(26, 6);
    if (!w.stroke(rect(at, 3, 3), TerrainType.Mountain, 1).ok) throw new Error('the mountain was refused');
    const far = w.place('tree-apple', at.x + 22, at.y + 1);
    if (!far.ok) throw new Error('the far tree was refused');
    const labels = rangeLabels(w.state.template, { x: at.x, y: at.y, width: 1, height: 1 })!;
    const ranged = pictureRange(w.state, { part: true, ...labels });
    if (ranged.kind !== 'range') throw new Error('the labels name no range');

    const opened = await importCode(await shareCode(ranged.range.map));
    if (!opened.ok || opened.kind !== 'map') throw new Error('the code did not open as a map');
    expect(seen(opened.state)).toBe(seen(ranged.range.map));
    expect(opened.state.cells[at.y]![at.x]!.terrain).toMatchObject({ type: TerrainType.Mountain, elevation: 1 });
    const tree = w.state.objects.get(far.id!)!;
    const sameTree = (o: typeof tree) => o.catalogId === tree.catalogId && o.position.x === tree.position.x && o.position.y === tree.position.y;
    expect([...opened.state.objects.values()].some(sameTree)).toBe(false);
  });

  spec('FILE-46', 'the whole map chosen is a picture of the whole map whatever the labels hold', () => {
    const w = world();
    expect(pictureRange(w.state, { part: false, from: '', to: '' })).toEqual({ kind: 'whole' });
    expect(pictureRange(w.state, { part: false, from: 'Z9', to: 'A1' })).toEqual({ kind: 'whole' });
  });

  spec('FILE-46', 'a part chosen needs both labels: one left empty or naming no region is refused', () => {
    const w = world();
    expect(pictureRange(w.state, { part: true, from: '', to: '' })).toEqual({ kind: 'invalid' });
    expect(pictureRange(w.state, { part: true, from: 'A1', to: '' })).toEqual({ kind: 'invalid' });
    expect(pictureRange(w.state, { part: true, from: '', to: 'A1' })).toEqual({ kind: 'invalid' });
    expect(pictureRange(w.state, { part: true, from: 'Z9', to: 'A1' })).toEqual({ kind: 'invalid' });
    expect(pictureRange(w.state, { part: true, ...wholeMapLabels(w.state.template) }).kind).toBe('range');
  });
});
