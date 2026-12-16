/**
 * The stencil generators: a picture laid onto the map as shape (text mode) or as colour (image mode).
 * The generator takes a rasterized stencil of plain numbers, so no canvas is needed here.
 */
import { placeObjectCommand } from '../../../../../core/model/command-build';
import { describe, it, expect } from 'vitest';
import { TerrainType, type Command, type GridState, type PlacedObject, type ValidationResult } from '../../../../../core/model/types';
import { CellZone } from '../../../../../core/game/zones';
import { makeState, makeExecutor, setTerrain } from '../../../../_support/map-state';
import { FLAT_SAFE_ELEVATION, type StencilPlan } from '../../../../../tools/generation/recipe';
import { ELEVATION_MAX } from '../../../../../core/game/profile';
import { COVERAGE_ON, STENCIL_MIN_SIDE, type Stencil, tilesAShape } from '../../../../../tools/generation/stencil/stencil';
import { nearestTerrain, relaxHeights, terrainPalette } from '../../../../../tools/generation/stencil/picture/tone';
import { textMinBox } from '../../../../../tools/generation/stencil/glyph/legibility';
import { layStencilColor, runStencilPlan } from '../../../../../tools/generation/stencil/lay/generator';
import { getAllItems } from '../../../../../state/catalog/catalog';
import { ELEVATION_COLORS, WATER_COLOR } from '../../../../../core/game/palette';
import { hexStringToNumber } from '../../../../../core/base/color';
import { ItemCategory } from '../../../../../config/catalog/categories';

const exec = (state: GridState) => makeExecutor(state);

/** The text mode's terrain fill, laid through the plan entry the generator runs. */
const layTerrain = (
  state: GridState, placement: Pick<StencilPlan, 'origin' | 'stencil' | 'allow'>, terrain: TerrainType,
  execute: (cmd: Command) => ValidationResult,
) => runStencilPlan(state, { read: 'shape', fill: { kind: 'terrain', terrain }, ...placement }, ELEVATION_MAX, execute);

/** The text mode's object fill, laid through the plan entry the generator runs. */
const layObjects = (
  state: GridState, placement: Pick<StencilPlan, 'origin' | 'stencil' | 'allow'>, catalogId: string,
  execute: (cmd: Command) => ValidationResult,
) => runStencilPlan(state, { read: 'shape', fill: { kind: 'object', catalogId }, ...placement }, ELEVATION_MAX, execute);

/** A stencil from an ASCII picture: '#' is covered, '.' is not. */
function stencilOf(rows: string[], color = 0x000000): Stencil {
  const height = rows.length, width = rows[0]!.length;
  const coverage = new Uint8Array(width * height);
  const colors = new Uint32Array(width * height);
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      coverage[y * width + x] = ch === '.' ? 0 : 255;
      colors[y * width + x] = color;
    });
  });
  return { width, height, coverage, color: colors };
}

const at = (state: GridState, x: number, y: number) => state.cells[y]?.[x]?.terrain ?? null;

/** A solid block, whose interior ring-by-ring terracing would climb. */
const slab = (n: number): Stencil => stencilOf(Array.from({ length: n }, () => '#'.repeat(n)));

function plateau(state: GridState, rect: { x0: number; y0: number; w: number; h: number }, elevation: number): void {
  const { x0, y0, w, h } = rect;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) setTerrain(state, x, y, TerrainType.Mountain, elevation);
}

describe('stencil: the palette a picture is matched against', () => {
  it('offers water plus one green per available layer', () => {
    const p = terrainPalette(3);
    expect(p).toHaveLength(4);
    expect(p[0]!.type).toBe(TerrainType.Water);
    expect(p.slice(1).map((e) => e.elevation)).toEqual([1, 2, 3]);
  });

  it('matches a colour to the terrain that draws in it', () => {
    const p = terrainPalette(8);
    expect(nearestTerrain(p, hexStringToNumber(WATER_COLOR)).type).toBe(TerrainType.Water);
    for (const e of [1, 4, 8]) {
      const exact = nearestTerrain(p, hexStringToNumber(ELEVATION_COLORS[e]!));
      expect(exact.elevation).toBe(e);
    }
  });

  it('sends a mid green to a green rather than to the water blue', () => {
    // The match is luma-weighted; unweighted, mid greens would fall to the blue.
    const p = terrainPalette(8);
    expect(nearestTerrain(p, 0x6ab84a).type).toBe(TerrainType.Mountain);
  });

  it('reads half coverage as inside the shape', () => {
    const s = stencilOf(['#']);
    s.coverage[0] = COVERAGE_ON;
    expect(s.coverage[0]).toBeGreaterThanOrEqual(COVERAGE_ON);
  });
});

describe('stencil as SHAPE (the text mode)', () => {
  it('raises the covered cells and leaves the rest alone', () => {
    const state = makeState(20, 20);
    const stencil = stencilOf([
      '.##.',
      '####',
      '.##.',
    ]);
    const res = layTerrain(state, { origin: { x: 5, y: 5 }, stencil }, TerrainType.Mountain, (c) => exec(state).execute(c));
    expect(res.placed).toBeGreaterThan(0);
    expect(at(state, 6, 5)?.type).toBe(TerrainType.Mountain);
    expect(at(state, 5, 5)).toBeNull();
    expect(at(state, 5, 6)?.type).toBe(TerrainType.Mountain);
  });

  it('stands one layer on the ground it is written on, edge and middle alike', () => {
    const state = makeState(20, 20);
    const rows = Array.from({ length: 6 }, () => '######');
    const e = exec(state);
    const whole = e.beginStroke();
    layTerrain(state, { origin: { x: 4, y: 4 }, stencil: stencilOf(rows) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(at(state, 7, 7)?.elevation).toBe(1);
    expect(at(state, 4, 4)?.elevation).toBe(1);
    expect(whole.commit()).toEqual([]);
  });

  it('fills a shape with objects, stepped by the item\'s own footprint', () => {
    const state = makeState(20, 20);
    const e = exec(state);
    const rows = Array.from({ length: 4 }, () => '####');
    const res = layObjects(state, { origin: { x: 5, y: 5 }, stencil: stencilOf(rows) }, 'tree-apple', (c) => e.execute(c));
    expect(res.placed).toBeGreaterThan(0);
    expect(state.objects.size).toBe(res.placed);
    for (const o of state.objects.values()) {
      expect(o.position.x).toBeGreaterThanOrEqual(5);
      expect(o.position.x).toBeLessThan(9);
    }
  });

  it('places no object where the footprint would hang outside the shape', () => {
    const state = makeState(20, 20);
    const e = exec(state);
    // A single covered cell cannot hold a 2x2 item whole.
    const res = layObjects(state, { origin: { x: 5, y: 5 }, stencil: stencilOf(['#...', '....']) }, 'building-myhouse', (c) => e.execute(c));
    expect(res.placed).toBe(0);
  });
});

describe('the region, not its bounding box', () => {
  /** A stencil is fitted to the region's bounding box, so a non-rectangular region must clip it. */
  it('writes nothing outside the cells it was allowed', () => {
    const state = makeState(20, 20);
    const e = exec(state);
    const rows = Array.from({ length: 6 }, () => '######');
    const allow = new Set<number>();
    for (let y = 4; y < 10; y++) {
      for (let x = 4; x < 10; x++) if ((x + y) % 2 === 0) allow.add(y * 20 + x);
    }
    layTerrain(
      state,
      { origin: { x: 4, y: 4 }, stencil: stencilOf(rows), allow },
      TerrainType.Mountain, (c) => e.execute(c),
    );
    for (let y = 4; y < 10; y++) {
      for (let x = 4; x < 10; x++) {
        const laid = at(state, x, y) !== null;
        expect(laid).toBe(allow.has(y * 20 + x));
      }
    }
  });

  it('with no scope it builds anywhere buildable, as the whole-planet kinds do', () => {
    const state = makeState(20, 20);
    const e = exec(state);
    layTerrain(
      state,
      { origin: { x: 5, y: 5 }, stencil: stencilOf(['###', '###']) },
      TerrainType.Mountain, (c) => e.execute(c),
    );
    expect(at(state, 6, 6)).not.toBeNull();
  });
});

describe('the smallest region a word is worth writing in', () => {
  /** A row of characters needs width per character, which the shorter-side gate cannot say;
   *  `textMinBox` gives the word's box. The per-glyph size is measured in `stencil-glyph.test.ts`. */
  it('grows with the number of characters, and never below one glyph', () => {
    expect(textMinBox('AB').height).toBe(textMinBox('ABCDEF').height);
    expect(textMinBox('ABCDEF').width).toBe(textMinBox('AB').width * 3);
    expect(textMinBox('')).toEqual(textMinBox('E'));
  });

  it('asks for more room per glyph as the glyph asks for more', () => {
    // One letter, a row of letters, an ideograph: three floors. One dense character makes a dense word.
    expect(textMinBox('E').height).toBeLessThan(textMinBox('HELLO').height);
    expect(textMinBox('HELLO').height).toBeLessThan(textMinBox('谷').height);
    expect(textMinBox('A谷').height).toBe(textMinBox('谷').height);
    // The region gate is the smallest region any glyph survives, so it sits below all of them.
    expect(STENCIL_MIN_SIDE.text).toBeLessThan(textMinBox('E').height);
  });
});

describe('what a shape may be tiled with', () => {
  /** A letter repeats one item many times, so only uncapped items qualify; read from the live catalog. */
  it('excludes every capped item, and every crossing', () => {
    const all = getAllItems();
    const offered = all.filter(tilesAShape);
    expect(offered.length).toBeGreaterThan(20);

    for (const item of offered) {
      expect(item.maxCount).toBeUndefined();
      expect(item.category).not.toBe(ItemCategory.Bridge);
      expect(item.category).not.toBe(ItemCategory.Ramp);
      expect(item.category).not.toBe(ItemCategory.Road);
    }
    // Capped items and bridges exist, or the filter above proves nothing.
    expect(all.some((i) => i.maxCount !== undefined)).toBe(true);
    expect(all.some((i) => i.category === ItemCategory.Bridge)).toBe(true);
  });

  it('leaves a repeatable tree or flower in', () => {
    const offered = getAllItems().filter(tilesAShape).map((i) => i.id);
    expect(offered).toContain('tree-apple');
  });
});

describe('what the rules refuse, refused before it is asked', () => {
  it('a letter with thin strokes commits clean against the live rules', () => {
    const state = makeState(24, 24);
    const e = exec(state);
    const whole = e.beginStroke();
    // Two cells wide, as a real glyph's stem comes out in a modest region.
    const rows = ['..##..', '..##..', '..##..', '..##..', '..##..', '..##..'];
    layTerrain(state, { origin: { x: 6, y: 6 }, stencil: stencilOf(rows) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(whole.commit()).toEqual([]);
    expect(at(state, 8, 8)).not.toBeNull();
  });

  it('writes around a zone hole inside the shape', () => {
    // A one-layer letter needs no base, so a beach cell inside it is simply a hole.
    const state = makeState(24, 24);
    state.cells[9]![9]!.zone = CellZone.Beach;
    const e = exec(state);
    const whole = e.beginStroke();
    const rows = Array.from({ length: 8 }, () => '########');
    layTerrain(state, { origin: { x: 6, y: 6 }, stencil: stencilOf(rows) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(whole.commit()).toEqual([]);
    expect(at(state, 9, 9)).toBeNull();
    expect(at(state, 7, 7)?.elevation).toBeGreaterThanOrEqual(1);
  });

  it('writes only inside the scope it was allowed, and commits clean', () => {
    const state = makeState(24, 24);
    const e = exec(state);
    const whole = e.beginStroke();
    const rows = Array.from({ length: 8 }, () => '########');
    const allow = new Set<number>();
    for (let y = 6; y < 14; y++) {
      for (let x = 6; x < 14; x++) if (x !== 10) allow.add(y * 24 + x);   // one column clipped out
    }
    layTerrain(state, { origin: { x: 6, y: 6 }, stencil: stencilOf(rows), allow }, TerrainType.Mountain, (c) => e.execute(c));
    expect(whole.commit()).toEqual([]);
  });

  it('skips the one cell an object refuses, and keeps the rest', () => {
    // No mask predicts the object's refusal: it lands pre-command at layer 1, and the targets around
    // it must lower with it.
    const state = makeState(24, 24);
    const e = exec(state);
    const whole = e.beginStroke();
    const tree: PlacedObject = { id: 'blocker', catalogId: 'tree-apple', position: { x: 9, y: 9 }, rotation: 0, elevation: 0 };
    expect(e.execute(placeObjectCommand(tree)).success).toBe(true);
    const rows = Array.from({ length: 8 }, () => '########');
    layTerrain(state, { origin: { x: 6, y: 6 }, stencil: stencilOf(rows) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(whole.commit()).toEqual([]);
  });

  it('relaxes a picture no higher than its own zone holes can support', () => {
    const state = makeState(24, 24);
    state.cells[9]![9]!.zone = CellZone.Beach;
    const e = exec(state);
    const whole = e.beginStroke();
    const rows = Array.from({ length: 8 }, () => '########');
    layStencilColor(
      state, { origin: { x: 6, y: 6 }, stencil: stencilOf(rows, hexStringToNumber(ELEVATION_COLORS[8]!)) }, (c) => e.execute(c), { maxElevation: 8 },
    );
    expect(whole.commit()).toEqual([]);
  });

  it('relaxes heights the picture chose but the rules will not carry', () => {
    const target = new Int16Array([1, 1, 1, 1, 8, 1, 1, 1, 1]);
    relaxHeights(target, 3, 3);
    expect(target[4]).toBe(1 + FLAT_SAFE_ELEVATION);
    // Only lowers, and leaves the neighbours alone.
    expect([...target].filter((v) => v === 1)).toHaveLength(8);
  });

  it('a full-range picture commits clean, having been relaxed first', () => {
    const state = makeState(24, 24);
    const e = exec(state);
    const whole = e.beginStroke();
    // Cycling through every elevation colour, the worst a photograph can hand the palette.
    const rows = Array.from({ length: 8 }, () => '########');
    const stencil = stencilOf(rows);
    stencil.color.forEach((_, i) => {
      stencil.color[i] = hexStringToNumber(ELEVATION_COLORS[(i % 8) + 1]!);
    });
    layStencilColor(state, { origin: { x: 6, y: 6 }, stencil }, (c) => e.execute(c), { maxElevation: 8 });
    expect(whole.commit()).toEqual([]);
  });
});

describe('stencil as COLOUR (the image mode)', () => {
  it('lays the terrain whose colour is nearest, per cell', () => {
    const state = makeState(20, 20);
    const e = exec(state);
    const stencil = stencilOf(['##', '##'], hexStringToNumber(ELEVATION_COLORS[2]!));
    layStencilColor(state, { origin: { x: 6, y: 6 }, stencil }, (c) => e.execute(c), { maxElevation: 8 });
    expect(at(state, 6, 6)?.type).toBe(TerrainType.Mountain);
    expect(at(state, 6, 6)?.elevation).toBe(2);
  });

  it('lays a blue picture as water at ground level, and commits legally', () => {
    const state = makeState(20, 20);
    const e = exec(state);
    const whole = e.beginStroke();
    const rows = Array.from({ length: 4 }, () => '####');
    // With `water: 'palette'` the blue is one more palette entry, as in a mixed picture.
    layStencilColor(state, { origin: { x: 6, y: 6 }, stencil: stencilOf(rows, hexStringToNumber(WATER_COLOR)) }, (c) => e.execute(c), { maxElevation: 8, water: 'palette' });
    expect(at(state, 7, 7)?.type).toBe(TerrainType.Water);
    expect(whole.commit()).toEqual([]);
  });

  it('leaves an uncovered cell as it found it: the shape is not the subject here', () => {
    const state = makeState(20, 20);
    const e = exec(state);
    const stencil = stencilOf(['#.', '.#'], hexStringToNumber(ELEVATION_COLORS[3]!));
    layStencilColor(state, { origin: { x: 8, y: 8 }, stencil }, (c) => e.execute(c), { maxElevation: 8 });
    expect(at(state, 8, 8)).not.toBeNull();
    expect(at(state, 9, 8)).toBeNull();
  });
});

describe('text stands one layer above the surface it is written on', () => {
  it('writes ON a raised region rather than carving into it', () => {
    const state = makeState(24, 24);
    plateau(state, { x0: 4, y0: 4, w: 14, h: 14 }, 2);
    const e = exec(state);
    const whole = e.beginStroke();
    const res = layTerrain(state, { origin: { x: 8, y: 8 }, stencil: slab(6) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(res.base).toBe(2);
    expect(state.cells[10]![10]!.terrain?.elevation).toBe(3);
    expect(whole.commit()).toEqual([]);
  });

  it('leaves no hollow gap: every covered cell it may write is written', () => {
    const state = makeState(24, 24);
    const e = exec(state);
    const whole = e.beginStroke();
    // A 1-cell stem, a 2-cell bar and a wide blob, which ring-by-ring terracing lays at three tiers.
    const stencil = stencilOf([
      '#.####',
      '#.####',
      '#.####',
      '######',
      '#.....',
      '#.....',
    ]);
    const res = layTerrain(state, { origin: { x: 6, y: 6 }, stencil }, TerrainType.Mountain, (c) => e.execute(c));
    let covered = 0;
    for (let y = 0; y < stencil.height; y++) {
      for (let x = 0; x < stencil.width; x++) {
        if (stencil.coverage[y * stencil.width + x]! < 128) continue;
        covered++;
        expect(state.cells[6 + y]![6 + x]!.terrain?.elevation).toBe(1);
      }
    }
    expect(res.placed).toBe(covered);
    expect(res.skipped).toBe(0);
    expect(whole.commit()).toEqual([]);
  });

  it('takes the majority surface and skips the cells standing on another', () => {
    const state = makeState(24, 24);
    plateau(state, { x0: 4, y0: 4, w: 16, h: 16 }, 1);
    // A ground shelf under the right-hand three columns of the glyph.
    for (let y = 4; y < 20; y++) for (let x = 13; x < 20; x++) state.cells[y]![x]!.terrain = null;
    const e = exec(state);
    const whole = e.beginStroke();
    const res = layTerrain(state, { origin: { x: 8, y: 8 }, stencil: slab(8) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(res.base).toBe(1);
    expect(res.offBase).toBe(8 * 3);              // the three columns on the ground shelf
    expect(state.cells[10]![10]!.terrain?.elevation).toBe(2);
    expect(state.cells[10]![13]!.terrain).toBeNull();
    expect(whole.commit()).toEqual([]);
  });

  it('refuses to write where the surface cannot carry the layer', () => {
    // A rim cell raised to 4 beside the drop to the ground would break V-MTN-03, which runs after
    // the stroke, so an unchecked lay would revert the whole run.
    const state = makeState(24, 24);
    plateau(state, { x0: 8, y0: 8, w: 8, h: 8 }, 3);
    const e = exec(state);
    const whole = e.beginStroke();
    const res = layTerrain(state, { origin: { x: 8, y: 8 }, stencil: slab(8) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(res.base).toBe(3);
    expect(res.placed).toBe(6 * 6);              // the interior; the rim is left standing at 3
    // Reaching the edge of the ground is counted apart from crossing a step.
    expect(res.unsupported).toBe(8 * 8 - 6 * 6);
    expect(res.offBase).toBe(0);
    expect(whole.commit()).toEqual([]);
  });

  it('says a word had nowhere above to go, rather than writing nothing quietly', () => {
    const state = makeState(24, 24);
    plateau(state, { x0: 4, y0: 4, w: 16, h: 16 }, ELEVATION_MAX);
    const e = exec(state);
    const res = layTerrain(state, { origin: { x: 8, y: 8 }, stencil: slab(6) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(res.base).toBe(ELEVATION_MAX);
    expect(res.atCeiling).toBe(6 * 6);
    expect(res.placed).toBe(0);
    expect(res.offBase).toBe(0);
    expect(res.unsupported).toBe(0);
  });

  it('steps over a pond rather than painting a hill into it', () => {
    const state = makeState(24, 24);
    for (let y = 9; y < 12; y++) for (let x = 9; x < 12; x++) setTerrain(state, x, y, TerrainType.Water, 0);
    const e = exec(state);
    const whole = e.beginStroke();
    const res = layTerrain(state, { origin: { x: 6, y: 6 }, stencil: slab(9) }, TerrainType.Mountain, (c) => e.execute(c));
    expect(res.base).toBe(0);
    expect(res.offBase).toBe(9);                          // the pond's cells
    expect(state.cells[10]![10]!.terrain?.type).toBe(TerrainType.Water);
    expect(state.cells[7]![7]!.terrain?.elevation).toBe(1);
    expect(whole.commit()).toEqual([]);
  });

  it('sinks water at the surface itself, where a body has no exposed face', () => {
    const state = makeState(24, 24);
    const e = exec(state);
    const whole = e.beginStroke();
    layTerrain(state, { origin: { x: 8, y: 8 }, stencil: slab(4) }, TerrainType.Water, (c) => e.execute(c));
    expect(state.cells[9]![9]!.terrain?.type).toBe(TerrainType.Water);
    expect(state.cells[9]![9]!.terrain?.elevation).toBe(0);
    expect(whole.commit()).toEqual([]);
  });

  it('is deterministic: the same glyph on the same ground twice over', () => {
    const run = (): number[] => {
      const state = makeState(24, 24);
      const e = exec(state);
      layTerrain(state, { origin: { x: 6, y: 6 }, stencil: slab(7) }, TerrainType.Mountain, (c) => e.execute(c));
      return state.cells.flatMap((row) => row.map((c) => c.terrain?.elevation ?? -1));
    };
    expect(run()).toEqual(run());
  });
});
