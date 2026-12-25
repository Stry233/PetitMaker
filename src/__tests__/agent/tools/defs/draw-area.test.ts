/**
 * A place built from a drawing: draw_area lays the ground, the paving and the things a picture of
 * text marks, completes it by mirroring, repeats it as a tile, and is one undo step.
 */
import { describe, expect, it } from 'vitest';
import { createDefaultRegistry } from '../../../../rules';
import { createExecutor } from '../../../../state/executor';
import { executeToolCall, type AgentToolDeps } from '../../../../agent/tools';
import { groundUnder } from '../../../../agent/tools/reading/serialize';
import { makeState } from '../../../_support/map-state';

const call = (name: string, input: Record<string, unknown>) => ({ id: 't1', name, input });

function world(region: { x: number; y: number }[] = []) {
  const state = makeState(64, 48);
  const exec = createExecutor(state, createDefaultRegistry());
  const deps: AgentToolDeps = { getState: () => state, getExecutor: () => exec, getRegion: () => region };
  const run = async (input: Record<string, unknown>) => executeToolCall(call('draw_area', { reads_as: 'a test drawing', ...input }), deps);
  const at = (id: string) => [...state.objects.values()].filter((o) => o.catalogId === id).map((o) => `${o.position.x},${o.position.y}`).sort();
  const ground = (x: number, y: number) => groundUnder(state, x, y);
  return { state, exec, run, at, ground };
}

describe('draw_area', () => {
  it('lays water, paving and plants from one drawing, as one undo step', async () => {
    const { state, exec, run, at, ground } = world();
    const depth = exec.historyDepth();
    const done = await run({
      x: 10, y: 10,
      rows: [
        'ppppppppp',
        'p.......p',
        'p.~~~~~.p',
        'p.~~~~~.p',
        'p.~~~~~.p',
        'p.......p',
        'pppppppFp',
      ],
      legend: ['p=path-garden-stone', 'F=flower-rose'],
    });
    expect(done.isError, done.content).toBe(false);
    expect(at('path-garden-stone')).toHaveLength(27);
    expect(at('flower-rose')).toEqual(['17,16']);
    expect(ground(14, 13)).toEqual({ kind: 'water', elevation: 0 });
    expect(exec.historyDepth()).toBe(depth + 1);
    exec.undo();
    expect(state.objects.size).toBe(0);
    expect(ground(14, 13).kind).toBe('bare');
  });

  it('draws ground at a scale, each character a square of cells, and refuses things at a scale', async () => {
    const { run, ground, at } = world();
    const done = await run({ x: 10, y: 10, scale: 3, rows: ['11', '1.'] });
    expect(done.isError, done.content).toBe(false);
    expect(ground(11, 11)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(15, 12)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(11, 15)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(15, 15).kind).toBe('bare');
    const things = await run({ x: 30, y: 10, scale: 2, rows: ['1T'], legend: ['T=tree-apple'] });
    expect(things.isError).toBe(true);
    expect(at('tree-apple')).toEqual([]);
  });

  it('reads a run written as mark{count}, so a long row needs no counting by hand', async () => {
    const { run, ground } = world();
    const done = await run({ x: 10, y: 20, rows: ['1{6}.{4}', '1{2}.{8}'] });
    expect(done.isError, done.content).toBe(false);
    expect(ground(15, 20)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(18, 20).kind).toBe('bare');
    expect(ground(11, 21)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(18, 21).kind).toBe('bare');
  });

  it('pads rows short of the area with cells left as they are, and says which', async () => {
    const { run, ground } = world();
    const done = await run({ x: 10, y: 30, x2: 14, y2: 33, rows: ['1111', '1111', '11111'] });
    expect(done.isError, done.content).toBe(false);
    expect(done.content).toContain('Drew 5x4 cells at (10,30)-(14,33)');
    expect(done.content).toContain('rows 1 and 2 were 1 short and were padded on the right');
    expect(done.content).toContain('1 row was missing and was added blank at the bottom');
    expect(ground(13, 30)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(14, 30)).not.toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(14, 32)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(10, 33)).not.toEqual({ kind: 'mountain', elevation: 1 });
  });

  it('crops a row longer than the area, and pads ragged rows to the longest where no area is named', async () => {
    const { run, ground } = world();
    const long = await run({ x: 10, y: 30, x2: 12, rows: ['111', '1111', '111'] });
    expect(long.isError, long.content).toBe(false);
    expect(long.content).toContain('row 2 was 1 long and was cropped on the right');
    expect(ground(12, 31)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(13, 31)).not.toEqual({ kind: 'mountain', elevation: 1 });
    const ragged = await run({ x: 30, y: 30, rows: ['111', '1'] });
    expect(ragged.isError, ragged.content).toBe(false);
    expect(ragged.content).toContain('row 2 was 2 short and was padded on the right');
    expect(ground(32, 30)).toEqual({ kind: 'mountain', elevation: 1 });
  });

  it('refuses a drawing far off the area named, naming the area its rows fit', async () => {
    const { exec, run, ground } = world();
    const depth = exec.historyDepth();
    const done = await run({ x: 10, y: 30, x2: 29, y2: 31, rows: ['1111', '1111'] });
    expect(done.isError).toBe(true);
    expect(done.content).toContain('(10,30)-(13,31)');
    expect(ground(10, 30).kind).toBe('bare');
    expect(exec.historyDepth()).toBe(depth);
  });

  it('gives a tree drawn inside water its own islet', async () => {
    const { run, at, ground } = world();
    const done = await run({ x: 20, y: 20, rows: ['~~~~~', '~~T~~', '~~~~~'], legend: ['T=tree-apple'] });
    expect(done.isError, done.content).toBe(false);
    expect(at('tree-apple')).toEqual(['22,21']);
    expect(ground(22, 21).kind).toBe('bare');
    expect(ground(20, 20)).toEqual({ kind: 'water', elevation: 0 });
    expect(ground(24, 22)).toEqual({ kind: 'water', elevation: 0 });
  });

  it('mirrors a quarter into a whole that matches on both axes', async () => {
    const { run, at } = world();
    const done = await run({ x: 10, y: 10, rows: ['T.F', '...', 'F.~'], legend: ['T=tree-apple', 'F=flower-rose'], mirror: 'xy' });
    expect(done.isError, done.content).toBe(false);
    expect(at('tree-apple')).toEqual(['10,10', '10,14', '14,10', '14,14']);
    expect(at('flower-rose')).toEqual(['10,12', '12,10', '12,14', '14,12']);
  });

  it('doubles the seam for an even size', async () => {
    const { run, at } = world();
    const done = await run({ x: 10, y: 10, rows: ['T.'], legend: ['T=tree-apple'], mirror: 'x', seam: 'doubled' });
    expect(done.isError, done.content).toBe(false);
    expect(at('tree-apple')).toEqual(['10,10', '13,10']);
  });

  it('completes a half to the size of the area named, sharing the middle only when the size is odd', async () => {
    const { run, at } = world();
    const odd = await run({ x: 10, y: 10, x2: 14, rows: ['T.F'], legend: ['T=tree-apple', 'F=flower-rose'], mirror: 'x' });
    expect(odd.isError, odd.content).toBe(false);
    expect(at('flower-rose')).toEqual(['12,10']);
    const even = await run({ x: 10, y: 20, x2: 15, rows: ['T.F'], legend: ['T=tree-apple', 'F=flower-rose'], mirror: 'x' });
    expect(even.isError, even.content).toBe(false);
    expect(at('flower-rose')).toEqual(['12,10', '12,20', '13,20']);
    const short = await run({ x: 10, y: 30, x2: 20, rows: ['T.F'], legend: ['T=tree-apple', 'F=flower-rose'], mirror: 'x' });
    expect(short.isError).toBe(true);
    expect(short.content).toContain('they fit (10,30)-(14,30)');
    expect(at('tree-apple')).toHaveLength(4);
  });

  it('repeats the drawing as a tile with a gap', async () => {
    const { run, at } = world();
    const done = await run({ x: 10, y: 10, rows: ['T..'], legend: ['T=tree-apple'], repeatX: 3, repeatY: 2, gapY: 2 });
    expect(done.isError, done.content).toBe(false);
    expect(at('tree-apple')).toEqual(['10,10', '10,13', '13,10', '13,13', '16,10', '16,13']);
  });

  it('raises ground by its digit and stands a marked thing on it', async () => {
    const { run, at, ground } = world();
    const done = await run({ x: 10, y: 10, rows: ['22222', '22t22', '22222'], legend: ['t=2+tree-apple'] });
    expect(done.isError, done.content).toBe(false);
    expect(ground(12, 11)).toEqual({ kind: 'mountain', elevation: 2 });
    expect(at('tree-apple')).toEqual(['12,11']);
  });

  it('sinks a pool drawn on raised ground into that ground', async () => {
    const { run, ground } = world();
    const done = await run({ x: 10, y: 10, rows: ['1111111', '1111111', '11~~~11', '11~~~11', '1111111', '1111111'] });
    expect(done.isError, done.content).toBe(false);
    expect(ground(13, 12)).toEqual({ kind: 'water', elevation: 1 });
    expect(ground(10, 10)).toEqual({ kind: 'mountain', elevation: 1 });
  });

  it('keeps the shape of the figure where two kinds of ground meet', async () => {
    const { run, ground } = world();
    // A canal one mark wide through a terrace, and a letter stroke of land one mark wide in a lake.
    const canal = await run({ x: 10, y: 10, rows: ['1111111', '1111111', '1~~~~~1', '1111111', '1111111'] });
    expect(canal.isError, canal.content).toBe(false);
    expect(ground(13, 12)).toEqual({ kind: 'water', elevation: 1 });
    const stroke = await run({ x: 30, y: 10, rows: ['~~~~~~~', '~~~~~~~', '~~000~~', '~~~~~~~', '~~~~~~~'] });
    expect(stroke.isError, stroke.content).toBe(false);
    expect(ground(33, 12).kind).toBe('bare');
    expect(ground(33, 10)).toEqual({ kind: 'water', elevation: 0 });
  });

  it('stands a thing with no level of its own on the ground drawn around it', async () => {
    const { run, at, ground } = world();
    const done = await run({ x: 10, y: 10, rows: ['11111', '11T11', '1ppp1', '11111'], legend: ['T=tree-apple', 'p=path-garden-stone'] });
    expect(done.isError, done.content).toBe(false);
    expect(at('tree-apple')).toEqual(['12,11']);
    expect(ground(12, 11)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(ground(12, 12)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(at('path-garden-stone')).toHaveLength(3);
  });

  it('stands a larger building from one mark at its top-left cell, or from a block of its size', async () => {
    const { state, run } = world();
    const one = await run({ x: 6, y: 6, rows: ['h.....', '......', '......', '......'], legend: ['h=building-forest-cabin'] });
    expect(one.isError, one.content).toBe(false);
    const block = await run({ x: 30, y: 6, rows: ['wwwww', 'wwwww', 'wwwww', 'wwwww'], legend: ['w=building-wave-cabin'] });
    expect(block.isError, block.content).toBe(false);
    const homes = [...state.objects.values()].filter((o) => o.catalogId.startsWith('building-'));
    expect(homes.map((o) => `${o.catalogId} ${o.position.x},${o.position.y}`).sort()).toEqual(['building-forest-cabin 6,6', 'building-wave-cabin 30,6']);
  });

  it('draws nothing when the drawing leaves the region it may edit', async () => {
    const region = [];
    for (let y = 10; y <= 20; y++) for (let x = 10; x <= 20; x++) region.push({ x, y });
    const { state, run } = world(region);
    const done = await run({ x: 18, y: 10, rows: ['TTTTT'.replace(/T/g, 'F')], legend: ['F=flower-rose'] });
    expect(done.isError).toBe(true);
    expect(done.content).toMatch(/outside the region/);
    expect(state.objects.size).toBe(0);
  });

  it('skips what is already there, and replaces it only when asked', async () => {
    const { run, at } = world();
    await run({ x: 10, y: 10, rows: ['F.F'], legend: ['F=flower-rose'] });
    const again = await run({ x: 10, y: 10, rows: ['FTF'], legend: ['F=flower-rose', 'T=tree-apple'] });
    expect(again.content).toMatch(/already there/);
    expect(at('flower-rose')).toHaveLength(2);
    const swapped = await run({ x: 10, y: 10, rows: ['D.D'], legend: ['D=flower-daisy'], replace: true });
    expect(swapped.isError, swapped.content).toBe(false);
    expect(at('flower-rose')).toHaveLength(0);
    expect(at('flower-daisy')).toHaveLength(2);
  });

  it('lets the legend use a letter that a map read uses for something else', async () => {
    const { run, at } = world();
    const done = await run({ x: 10, y: 10, rows: ['PoP'], legend: ['P=path-garden-stone', 'o=flower-rose'] });
    expect(done.isError, done.content).toBe(false);
    expect(at('path-garden-stone')).toHaveLength(2);
    expect(at('flower-rose')).toEqual(['11,10']);
  });

  it('turns a mirrored print to face the other way', async () => {
    const { state, run } = world();
    const done = await run({ x: 10, y: 10, rows: ['c..'], legend: ['c=print-field-corner'], mirror: 'x', seam: 'doubled' });
    expect(done.isError, done.content).toBe(false);
    const corners = [...state.objects.values()].filter((o) => o.catalogId === 'print-field-corner');
    expect(corners).toHaveLength(2);
    expect(new Set(corners.map((o) => o.rotation)).size).toBe(2);
  });

  it('fits mirrored copies laid side by side to the area named', async () => {
    const { run, at } = world();
    const done = await run({ x: 10, y: 10, x2: 29, rows: ['F....'], legend: ['F=flower-rose'], mirror: 'x', repeatX: 2 });
    expect(done.isError, done.content).toBe(false);
    expect(at('flower-rose')).toEqual(['10,10', '19,10', '20,10', '29,10']);
  });

  it('says what was already as drawn, and changes nothing the second time', async () => {
    const { exec, run } = world();
    const rows = ['111', '1~1', '111'];
    expect((await run({ x: 10, y: 10, rows })).isError).toBe(false);
    const depth = exec.historyDepth();
    const again = await run({ x: 10, y: 10, rows });
    expect(again.isError, again.content).toBe(false);
    expect(again.content).toMatch(/already as drawn/);
    expect(again.content).not.toMatch(/raised ground on/);
    expect(exec.historyDepth()).toBe(depth);
  });

  it('replace leaves paving under a ground-only mark and names a larger thing it removes', async () => {
    const { run, at } = world();
    await run({ x: 10, y: 10, rows: ['ppp'], legend: ['p=path-garden-stone'] });
    const ground = await run({ x: 10, y: 10, rows: ['000'], replace: true });
    expect(ground.isError, ground.content).toBe(false);
    expect(at('path-garden-stone')).toHaveLength(3);
    await run({ x: 30, y: 10, rows: ['h'], legend: ['h=building-forest-cabin'] });
    const over = await run({ x: 30, y: 10, rows: ['F'], legend: ['F=flower-rose'], replace: true });
    expect(over.content).toMatch(/building-forest-cabin at \(30,10\)/);
    expect(at('building-forest-cabin')).toHaveLength(0);
  });

  it('does not take a thing facing another way for the thing drawn', async () => {
    const { state, run } = world();
    await run({ x: 10, y: 10, rows: ['s'], legend: ['s=other-medium-trading-rack'] });
    const turned = await run({ x: 10, y: 10, rows: ['s'], legend: ['s=other-medium-trading-rack@90'] });
    expect(turned.content).not.toMatch(/already there/);
    expect(turned.content).toMatch(/facing 0/);
    const swapped = await run({ x: 10, y: 10, rows: ['s'], legend: ['s=other-medium-trading-rack@90'], replace: true });
    expect(swapped.isError, swapped.content).toBe(false);
    expect([...state.objects.values()].filter((o) => o.catalogId === 'other-medium-trading-rack').map((o) => o.rotation)).toEqual([90]);
  });

  it('raises the level drawn under a building\'s own footprint, where the building then stands', async () => {
    const { run, ground, at } = world();
    // The platform reaches no further than the footprint: a house asks no level ground past it.
    const done = await run({ x: 10, y: 10, rows: ['h1111', '11111', '11111', '11111'], legend: ['h=building-forest-cabin'] });
    expect(ground(12, 12)).toEqual({ kind: 'mountain', elevation: 1 });
    expect(done.content).toMatch(/h building-forest-cabin: 1\/1/);
    expect(at('building-forest-cabin')).toEqual(['10,10']);
  });

  it('names an undefined mark instead of guessing', async () => {
    const { run } = world();
    const done = await run({ x: 10, y: 10, rows: ['QQ'], legend: [] });
    expect(done.isError).toBe(true);
    expect(done.content).toMatch(/"Q"/);
  });

  describe('layers', () => {
    const legend = ['p=path-garden-stone', 'R=flower-rose', 'D=flower-daisy'];
    /** A garden of four nested rectangles: a path ring two wide, a ring of two flowers alternating, a raised bank and a pool. */
    const gardenLayers = [
      { shape: 'ring', x1: 10, y1: 10, x2: 25, y2: 23, width: 2, mark: 'p' },
      { shape: 'ring', x1: 12, y1: 12, x2: 23, y2: 21, mark: 'R', alt: 'D' },
      { shape: 'ring', x1: 13, y1: 13, x2: 22, y2: 20, mark: '1' },
      { shape: 'rect', x1: 14, y1: 14, x2: 21, y2: 19, mark: '~' },
    ];
    const gardenRows = [
      'pppppppppppppppp',
      'pppppppppppppppp',
      'ppRDRDRDRDRDRDpp',
      'ppD1111111111Rpp',
      'ppR1~~~~~~~~1Dpp',
      'ppD1~~~~~~~~1Rpp',
      'ppR1~~~~~~~~1Dpp',
      'ppD1~~~~~~~~1Rpp',
      'ppR1~~~~~~~~1Dpp',
      'ppD1~~~~~~~~1Rpp',
      'ppR1111111111Dpp',
      'ppDRDRDRDRDRDRpp',
      'pppppppppppppppp',
      'pppppppppppppppp',
    ];

    it('lands a garden of nested rings the same as the equivalent rows', async () => {
      const byRows = world(), byLayers = world();
      const rows = await byRows.run({ x: 10, y: 10, rows: gardenRows, legend });
      const layers = await byLayers.run({ layers: gardenLayers, legend });
      expect(layers.isError, layers.content).toBe(false);
      expect(layers.content).toBe(rows.content);      for (const id of ['path-garden-stone', 'flower-rose', 'flower-daisy']) expect(byLayers.at(id)).toEqual(byRows.at(id));
      for (let y = 9; y <= 24; y++) for (let x = 9; x <= 26; x++) expect(byLayers.ground(x, y)).toEqual(byRows.ground(x, y));
      expect(byLayers.exec.historyDepth()).toBe(byRows.exec.historyDepth());
    });

    it('alternates two marks cell by cell, so a bed of two species needs no counting', async () => {
      const { run, at } = world();
      const done = await run({ layers: [{ shape: 'rect', x1: 30, y1: 10, x2: 33, y2: 11, mark: 'R', alt: 'D' }], legend });
      expect(done.isError, done.content).toBe(false);
      expect(at('flower-rose')).toEqual(['30,10', '31,11', '32,10', '33,11']);
      expect(at('flower-daisy')).toEqual(['30,11', '31,10', '32,11', '33,10']);
    });

    it('paints later layers over earlier ones', async () => {
      const { run, at } = world();
      const done = await run({ layers: [
        { shape: 'rect', x1: 30, y1: 20, x2: 33, y2: 22, mark: 'R' },
        { shape: 'rect', x1: 31, y1: 21, x2: 32, y2: 21, mark: 'D' },
      ], legend });
      expect(done.isError, done.content).toBe(false);
      expect(at('flower-daisy')).toEqual(['31,21', '32,21']);
      expect(at('flower-rose')).toHaveLength(10);
    });

    it('sets a mark on every n-th cell and leaves the rest, and fills a circle round its centre', async () => {
      const { run, at } = world();
      const done = await run({ layers: [
        { shape: 'circle', cx: 50, cy: 30, rx: 2, mark: 'R' },
        { shape: 'rect', x1: 40, y1: 10, x2: 48, y2: 14, every: 4, mark: 'T' },
      ], legend: [...legend, 'T=tree-apple'] });
      expect(done.isError, done.content).toBe(false);
      expect(at('tree-apple')).toEqual(['40,10', '40,14', '44,10', '44,14', '48,10', '48,14']);
      const round = at('flower-rose');
      expect(round).toHaveLength(21);
      expect(round).toEqual(expect.arrayContaining(['50,28', '48,30', '52,30', '50,32', '51,31']));
      expect(round).not.toContain('48,28');
      expect(round).not.toContain('52,32');
    });

    it('mirrors the layers about the centre of the area', async () => {
      const { run, at } = world();
      const done = await run({ x: 10, y: 40, x2: 20, y2: 40, mirror: 'x', layers: [{ shape: 'rect', x1: 10, y1: 40, x2: 11, y2: 40, mark: 'R' }], legend });
      expect(done.isError, done.content).toBe(false);
      expect(at('flower-rose')).toEqual(['10,40', '11,40', '19,40', '20,40']);
    });

    it('refuses layers that leave the region or use an undefined mark, as rows are refused', async () => {
      const region = [];
      for (let y = 10; y <= 20; y++) for (let x = 10; x <= 20; x++) region.push({ x, y });
      const { state, run } = world(region);
      const out = await run({ layers: [{ shape: 'rect', x1: 18, y1: 10, x2: 22, y2: 10, mark: 'R' }], legend });
      expect(out.isError).toBe(true);
      expect(out.content).toMatch(/outside the region/);
      const unknown = await run({ layers: [{ shape: 'ring', x1: 10, y1: 10, x2: 14, y2: 14, mark: 'Q' }], legend });
      expect(unknown.isError).toBe(true);
      expect(unknown.content).toMatch(/layer 1.*"Q"/);
      expect(state.objects.size).toBe(0);
    });
  });
});
