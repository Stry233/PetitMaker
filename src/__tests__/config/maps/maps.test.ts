import { describe, it, expect } from 'vitest';
import { getMapTemplate, DEFAULT_MAP } from '../../../config/maps';
import { mapChunkAxes } from '../../../core/grid/map-chunks';
import { LANDMARKS } from '../../../core/game/profile';
import { CellZone, isBuildableZone } from '../../../core/game/zones';
import { deriveBoundary, groundUnderRim } from '../../../core/model/planet/shore';
import { hasOriginalTerrain, planetTerrain } from '../../../core/model/planet/template';
import { TerrainType } from '../../../core/model/types';

describe('getMapTemplate', () => {
  it('resolves a registered id to its own template', () => {
    expect(getMapTemplate('tafa').id).toBe('tafa');
  });

  it('falls back to the default for an Object.prototype key', () => {
    expect(getMapTemplate('__proto__')).toBe(DEFAULT_MAP);
    expect(getMapTemplate('toString')).toBe(DEFAULT_MAP);
    expect(getMapTemplate('constructor')).toBe(DEFAULT_MAP);
  });

  it.each(['hexia', 'tafa'])('%s retains its reference chunk borders within the cropped map', (id) => {
    const template = getMapTemplate(id);
    const { columns, rows } = mapChunkAxes(template);
    expect([template.width, template.height]).toEqual([169, 140]);
    expect(columns).toHaveLength(13);
    expect(rows).toHaveLength(12);
    expect(columns.map((span) => span.start).filter((x) => x > 0 && x < template.width)).toEqual([1, 17, 33, 49, 65, 81, 97, 113, 129, 145, 161]);
    expect(rows.map((span) => span.start).filter((y) => y > 0 && y < template.height)).toEqual([9, 25, 41, 57, 73, 89, 105, 121, 137]);
  });

  it.each(['hexia', 'tafa'])('%s lays every landmark at the footprint the planet profile gives custom planets', (id) => {
    const t = getMapTemplate(id);
    expect(t.landmarks.map((l) => l.id)).toEqual(LANDMARKS.map((l) => l.id));
    for (const l of t.landmarks) {
      const spec = LANDMARKS.find((s) => s.id === l.id)!;
      expect({ width: l.width, height: l.height }).toEqual({ width: spec.width, height: spec.height });
    }
  });
});

// Tafa's ground where the game's edit-mode outline and grass edges moved it off the layout sheet, in
// the template frame as `x,y:zone`.
const TAFA_COAST = [
  // A: west inner edge
  '16,12:4 16,13:4 16,14:4 16,15:4 16,16:4 16,17:4 16,18:4 16,19:4 16,20:4 16,21:4 16,22:4 16,23:4',
  // B: west inner edge
  '13,91:2 13,92:2 14,92:2 13,93:2 14,93:2 13,94:2 14,94:2 13,95:2 14,95:2 13,96:2 14,96:2 15,96:2 14,97:2 15,97:2 14,98:2 15,98:2 14,99:2 15,99:2 14,100:2 15,100:2 14,101:2 15,101:2 14,102:2 14,103:2 14,104:2 14,105:2 14,106:2',
  // C: west inner edge
  '14,36:4 14,37:4 14,38:4 14,39:4 14,40:4 14,41:4 14,42:4 14,43:4 14,44:4 14,45:4 14,46:4 14,47:4 14,48:4',
  // D: south inner pockets
  '28,123:4 29,123:4 30,123:4 43,123:2 44,123:2 45,123:2 46,123:2 47,123:2 29,124:1 30,124:4 31,124:4 32,124:4 48,124:4 49,124:4 50,124:4 51,124:4 52,124:4 50,125:1 51,125:1 52,125:4 53,125:4 54,125:4 55,125:4 56,125:4',
  // E: south inner edge
  '101,125:4 102,125:4 103,125:4 102,126:1 103,126:4 104,126:4 105,126:4 106,126:4',
  // F: north inner edge
  '69,6:4 70,6:4 71,6:4 72,6:4 73,6:4 74,6:4 75,6:4',
  // K: south shore
  '50,136:0 53,136:0 50,137:0 53,137:0 54,137:0 50,138:0 50,139:0 54,136:0',
  // M: south-west shore
  '3,130:0 3,132:0 4,134:0 5,135:0 6,135:0 7,135:0 8,135:0 7,136:0',
  // N1: north-west shore
  '38,1:1 39,1:1 40,1:1',
  // N2: north shore
  '134,0:1 81,1:1 82,1:1 83,1:1 84,1:1 85,1:1 128,1:1 129,1:1 130,1:1 131,1:1 134,1:1 135,1:1 135,0:1',
  // R: east shore
  '162,94:0',
  // G: north inner edge, sand under the rim by the game's own ground (2026-11-28)
  '31,6:4 32,6:4 33,6:4',
  // J: east inner edge
  '154,29:2',
  // H: north tongue shore
  '108,1:0 109,1:0 110,1:0 111,1:0 113,0:1 114,0:1 115,0:1 114,1:1 115,1:1',
].join(' ').split(' ');

describe('tafa coast', () => {
  it('lays the ground the game shows at its corrected shores', () => {
    const { zones } = getMapTemplate('tafa');
    const read = TAFA_COAST.map((cell) => {
      const [x, y] = cell.split(':')[0]!.split(',').map(Number);
      return `${x},${y}:${zones[y!]![x!]}`;
    });
    expect(read).toEqual(TAFA_COAST);
    expect(TAFA_COAST).toHaveLength(137);
  });

  it('keeps its rim and the ground under it as the shore rule derives them, sand beside every rim cell', () => {
    const { zones } = getMapTemplate('tafa');
    const ground = groundUnderRim(zones);
    expect(deriveBoundary(ground)).toEqual(zones);
    const rimOverSea = zones.flatMap((row, y) => row.flatMap((z, x) => (z === CellZone.Boundary && ground[y]![x] === CellZone.Void ? [`${x},${y}`] : [])));
    expect(rimOverSea).toEqual([]);
  });
});

// Every cell whose ground the game corrected on 2026-11-28, in the template frame as [x, y, zone
// before, zone after]; the rim moves with the grass it is derived from.
type Changed = readonly (readonly [x: number, y: number, before: number, after: number])[];
const HEXIA_CHANGED: Changed = [[6, 34, 1, 0]];
const TAFA_CHANGED: Changed = [[109, 2, 4, 1], [110, 2, 4, 0], [111, 2, 4, 1], [112, 2, 4, 1], [109, 3, 4, 1], [110, 3, 2, 4], [111, 3, 2, 4],
  [118, 3, 4, 1], [110, 4, 2, 4], [117, 4, 2, 4], [30, 5, 4, 1], [31, 5, 4, 1], [32, 5, 4, 1], [33, 5, 4, 1], [34, 5, 4, 1], [75, 5, 4, 1],
  [105, 5, 4, 1], [31, 6, 2, 4], [32, 6, 2, 4], [33, 6, 2, 4], [76, 6, 2, 4], [105, 6, 4, 1], [106, 6, 2, 4], [106, 7, 2, 4], [6, 34, 1, 0],
  [3, 131, 1, 0], [47, 136, 1, 0], [48, 136, 1, 0], [49, 136, 1, 0], [33, 137, 1, 0], [48, 137, 1, 0], [49, 137, 1, 0], [51, 137, 1, 0],
  [52, 137, 1, 0], [48, 138, 1, 0], [49, 138, 1, 0], [51, 138, 1, 0], [52, 138, 1, 0]];

// The cells [x, y] beside a step of Tafa's shore that lie past the game's buildable ground: two on the
// north tongue, one on the west shore, five on the east.
const TAFA_SHORE_STEPS = [[116, 4], [117, 5], [15, 49], [153, 79], [153, 80], [153, 81], [153, 82], [153, 83]] as const;

describe('the built-in planets against the game', () => {
  it.each([['hexia', HEXIA_CHANGED], ['tafa', TAFA_CHANGED]] as const)('[PLAN-36] %s holds the game\'s ground on the corrected cells', (id, cells) => {
    const t = getMapTemplate(id);
    for (const [x, y, , after] of cells) expect(t.zones[y]![x], `${x},${y}`).toBe(after);
  });

  it('[PLAN-36] tafa offers no ground past the game\'s where its shore steps', () => {
    const { zones } = getMapTemplate('tafa');
    const offered = TAFA_SHORE_STEPS.filter(([x, y]) => isBuildableZone(zones[y]![x]!)).map(([x, y]) => `${x},${y}`);
    expect(offered).toEqual([]);
  });

  it('keeps the signatures their saves and share codes record', () => {
    expect(getMapTemplate('hexia').signature).toBe(3695399512);
    expect(getMapTemplate('tafa').signature).toBe(3856410696);
  });

  it.each([['hexia', 872], ['tafa', 755]] as const)('[PLAN-36] %s starts from the game\'s terrain: hills, %i cells of water and cut corners', (id, water) => {
    const plane = planetTerrain(getMapTemplate(id));
    expect(plane.filter((c) => c?.type === TerrainType.Water)).toHaveLength(water);
    expect(plane.some((c) => c?.type === TerrainType.Mountain && c.elevation >= 5)).toBe(true);
    expect(plane.some((c) => c?.corners && !c.patchOnly)).toBe(true);
    expect(plane.some((c) => c?.patchOnly)).toBe(true);
    expect(hasOriginalTerrain(getMapTemplate(id))).toBe(true);
  });
});
