import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { CellZone } from '../../../core/game/zones';
import { TerrainType } from '../../../core/model/types';
import { createExcelMap, excelMapRange } from '../../../io/export/excel-map';
import { makeState, setTerrain, setZone } from '../../_support/map-state';

const words = {
  title: 'Terrain', legend: 'Legend', land: 'Land', beach: 'Beach', water: 'Water', waterfall: 'Waterfall', boundary: 'Boundary',
  boundaryLine: 'Chunk boundaries',
};

describe('Excel map export', () => {
  it('resolves inclusive map chunk names against the template origin', () => {
    const { template } = makeState(24, 24);
    template.chunkGrid = { origin: { x: -3, y: -5 }, columns: 3, rows: 2 };
    expect(excelMapRange(template, ' b2 ', 'a1')).toEqual({ x: -3, y: -5, width: 32, height: 32 });
    expect(excelMapRange(template, '', '')).toEqual({ x: -3, y: -5, width: 48, height: 32 });
    expect(excelMapRange(template, 'A4', 'B2')).toBeNull();
  });

  it('exports the highest structural surfaces and marks both outer and internal chunk boundaries', async () => {
    const state = makeState(48, 32);
    setTerrain(state, 16, 1, TerrainType.Water, 4);
    setTerrain(state, 17, 1, TerrainType.Mountain, 4);
    setTerrain(state, 15, 1, TerrainType.Mountain, 4);
    setTerrain(state, 16, 0, TerrainType.Water, 4);
    setTerrain(state, 18, 1, TerrainType.Water, 7);
    setTerrain(state, 19, 1, TerrainType.Mountain, 9);
    state.cells[1]![19]!.terrain!.corners = ['square', 'square', 'fan', 'tri-SE'];
    state.cells[1]![20]!.terrain = { type: TerrainType.Mountain, elevation: 9, patchOnly: true, patchBase: 2 };
    setZone(state, 21, 1, CellZone.Beach);
    const frame = excelMapRange(state.template, 'A2', 'A3')!;
    const blob = createExcelMap(state, frame, words);
    const parts = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const read = (path: string) => strFromU8(parts[path]!);
    expect(read('xl/workbook.xml').match(/<sheet /g)).toHaveLength(1);
    const sheet = read('xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<sheetFormatPr defaultRowHeight="27" defaultColWidth="5.14" customHeight="1"/>');
    expect(sheet).not.toMatch(/<col |<row [^>]* ht=/);
    expect(sheet).toContain('<c r="A3" s="23" t="inlineStr"><is><t>▼5</t>');
    expect(sheet).toContain('<c r="B3" s="10"><v>5</v>');
    expect(sheet).toContain('<c r="C3" s="22"><v>8</v>');
    expect(sheet).toContain('<c r="D3" s="20"><v>10</v>');
    expect(sheet).toContain('<c r="E3" s="6"><v>3</v>');
    expect(sheet).toContain('<c r="F3" s="24" t="inlineStr"><is><t></t>');
    expect(sheet).toContain('<c r="Q3" s="3"><v>1</v>');
    expect(sheet).toContain('<c r="AG3" s="23" t="inlineStr"><is><t></t>');
    expect(sheet).toContain('<c r="B18" s="3"><v>1</v>');
    expect(sheet).toContain('<c r="AI1" s="0" t="inlineStr"><is><t>Legend</t>');
    expect(sheet).toContain('<c r="AR2" s="20"><v>10</v></c><c r="AS2" s="0" t="inlineStr"><is><t>Land</t>');
    expect(sheet).toContain('<c r="AI3" s="22" t="inlineStr"><is><t>▲</t>');
    expect(sheet).toContain('<c r="AL3" s="22" t="inlineStr"><is><t>◀</t></is></c><c r="AM3" s="0" t="inlineStr"><is><t>Waterfall</t>');
    expect(sheet).toContain('<c r="AI4" s="22" t="inlineStr"><is><t></t>');
    expect(sheet).toContain('<c r="AI5" s="24" t="inlineStr"><is><t></t>');
    expect(sheet).not.toContain('◢');
    const styles = read('xl/styles.xml');
    for (const side of ['left', 'right', 'top', 'bottom']) expect(styles).toContain(`<${side} style="thick">`);

    const filled = createExcelMap(state, frame, words, { fillWater: true });
    const filledSheet = strFromU8(unzipSync(new Uint8Array(await filled.arrayBuffer()))['xl/worksheets/sheet1.xml']!);
    expect(filledSheet).toContain('<c r="A3" s="11"><v>5</v>');
    expect(filledSheet).toContain('<c r="C3" s="16"><v>8</v>');
    expect(filledSheet).toContain('<c r="AG3" s="23" t="inlineStr"><is><t></t>');
    expect(state.cells[1]![16]!.terrain).toMatchObject({ type: TerrainType.Water, elevation: 4 });
  });

  it('hides chunk boundaries or alternates whole-cell borders from each vertex', async () => {
    const state = makeState(21, 32);
    state.template.chunkGrid = { origin: { x: -3, y: -5 }, columns: 3, rows: 3 };
    const frame = excelMapRange(state.template, 'B2', 'C3')!;
    for (const boundaryMode of ['none', 'grid-dash'] as const) {
      const blob = createExcelMap(state, frame, words, { boundaryMode });
      const parts = unzipSync(new Uint8Array(await blob.arrayBuffer()));
      const sheet = strFromU8(parts['xl/worksheets/sheet1.xml']!);
      const borders = [...sheet.matchAll(/<c r="([A-Z]+\d+)" s="(\d+)"/g)]
        .filter(match => Number(match[2]) % 2 === 1).map(match => match[1]);
      expect(parts['xl/drawings/drawing1.xml']).toBeUndefined();
      if (boundaryMode === 'none') {
        expect(borders).toEqual([]);
        expect(sheet).not.toContain('Boundary');
      } else {
        expect(borders).toEqual(expect.arrayContaining(['A2', 'C2', 'A4', 'Q2', 'Q18', 'S18', 'AG34', 'AG32']));
        for (const ref of ['B2', 'A3', 'C4', 'P18', 'R18', 'Q17', 'Q19', 'AF34', 'AG33']) {
          expect(borders).not.toContain(ref);
        }
      }
    }
  });

  it('anchors editable dashed line shapes to the centers of chunk vertices in a cropped sheet', async () => {
    const state = makeState(48, 32);
    const frame = excelMapRange(state.template, 'A2', 'B3')!;
    const blob = createExcelMap(state, frame, words, { boundaryMode: 'dash' });
    const parts = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const read = (path: string) => strFromU8(parts[path]!);
    const sheet = read('xl/worksheets/sheet1.xml');
    expect(sheet).toContain('<drawing r:id="rId1"/>');
    expect(sheet).toContain('<t>Chunk boundaries</t>');
    expect(sheet).not.toContain('<t>Boundary</t>');
    expect([...sheet.matchAll(/<c [^>]* s="(\d+)"/g)].every(match => Number(match[1]) % 2 === 0)).toBe(true);
    expect(read('[Content_Types].xml')).toContain('PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"');
    expect(read('xl/worksheets/_rels/sheet1.xml.rels')).toContain('/drawing" Target="../drawings/drawing1.xml"');
    const drawing = read('xl/drawings/drawing1.xml');
    const shapes = [...drawing.matchAll(/<xdr:twoCellAnchor>([\s\S]*?)<\/xdr:twoCellAnchor>/g)];
    expect(shapes).toHaveLength(7);
    const markers = shapes.map(([, shape]) => {
      expect(shape).toContain('<xdr:cxnSp>');
      expect(shape).toContain('<a:srgbClr val="B8B8B8"/>');
      expect(shape).toContain('<a:prstDash val="dash"/>');
      return [...shape!.matchAll(/<xdr:col>(\d+)<\/xdr:col><xdr:colOff>(\d+)<\/xdr:colOff><xdr:row>(\d+)<\/xdr:row><xdr:rowOff>(\d+)<\/xdr:rowOff>/g)]
        .map(match => match.slice(1).map(Number));
    });
    const center = (col: number, row: number) => [col, 171450, row, 171450];
    expect(markers).toEqual([
      ...[0, 16, 32].map(col => [center(col, 1), center(col, 33)]),
      ...[1, 17, 33].map(row => [center(0, row), center(32, row)]),
      [[34, 34290, 5, 171450], [34, 308610, 5, 171450]],
    ]);
  });
});
