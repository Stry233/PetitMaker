import { describe, expect, it } from 'vitest';
import { CHUNK_SIZE, LANDMARKS, PLANET_PROFILE, ZONES } from '../../../../core/game/profile';
import { ANCHOR_LANDMARK } from '../../../_support/anchor';
import { templateAnchor, planetLandmarkObject } from '../../../../core/model/planet/landmarks';
import { isBuildableZone, isGrassZone, isLandZone, CellZone } from '../../../../core/game/zones';
import { isTrustedPlanet } from '../../../../core/model/planet/planet-validate';
import { readGround, type GroundReading } from '../../../../pipelines/planet-scan/ground/classify';
import { inlandWater } from '../../../../pipelines/planet-scan/ground/inland-water';
import { GRASS, SAND, SEA } from '../../../../pipelines/planet-scan/ground/color';
import { evidenceGrid } from '../../../../pipelines/planet-scan/ground/evidence';
import { detectLandmarks } from '../../../../pipelines/planet-scan/ground/landmark';
import { shiftGrass } from '../../../../pipelines/planet-scan/ground/grass-shift';
import { SCAN_PROFILE } from '../../../../pipelines/planet-scan/model/profile';
import { scannedPlanet } from '../../../../pipelines/planet-scan/to-template';
import { coastCoverage } from '../../../../pipelines/planet-scan/ground/review';
import { SHORE_MODEL, type ShoreModel } from '../../../../pipelines/planet-scan/ground/shore-model';
import { groundUnderRim } from '../../../../core/model/planet/shore';
import { enterPlanetSession, leavePlanetSession } from '../../../../editor/operations/planet-session';
import { newMap } from '../../../../editor/operations/map';
import { editorPort } from '../../../../editor/live/context';
import { useEditorStore } from '../../../../state/store';
import { sessionCut } from '../../../_support/planet-session';
import { ScanError } from '../../../../pipelines/planet-scan/model/errors';
import { islandScene, PLAZA_AT, SAND_NOTCH, SHADOW_NOTCH, testLattice, twoLawnScene, type CellRect } from './ground-synthetic';
import { at, cellsOf, islandScans, scan, truth, W, H, type Run } from './_ground-scan';

const { withPlaza, withoutPlaza } = islandScans();

describe('reading the ground of a synthetic scan', () => {
  it('reproduces the grass exactly, under builds and the landmark too', () => {
    for (const run of [withPlaza, withoutPlaza]) {
      const { cols, rows, ground } = run.reading;
      const wrong: string[] = [];
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if ((ground[r * cols + c] === GRASS) !== (truth(run, c, r) === GRASS)) wrong.push(`${c},${r}`);
        }
      }
      expect(wrong).toEqual([]);
    }
  });

  it('keeps land errors within two cells of the coast and drops sand not connected to the grass', () => {
    const run = withoutPlaza;
    const { cols, rows, ground } = run.reading;
    const { cellX0, cellY0 } = run.ev.grid;
    for (let y = 10; y < 15; y++) for (let x = 96; x < 103; x++) expect(ground[(y - cellY0) * cols + x - cellX0]).toBe(SEA);
    const far: string[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const land = ground[r * cols + c] !== SEA;
        const t = truth(run, c, r);
        if (land === (t !== SEA) || (t === SAND && x(c, r))) continue;
        // The synthetic beach is not the game's, which the shore model learned, so the coast may be
        // off by up to two cells here.
        let coast = false;
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) if ((truth(run, c + dx, r + dy) !== SEA) !== (t !== SEA)) coast = true;
        if (!coast) far.push(`${c + cellX0},${r + cellY0}:${t}>${ground[r * cols + c]}`);
      }
    }
    function x(c: number, r: number) {
      return c + cellX0 >= 96 && c + cellX0 < 103 && r + cellY0 >= 10 && r + cellY0 < 15;
    }
    expect(far).toEqual([]);
  });

  it('flags the grass hidden under a build on the edge as inferred, and few cells besides', () => {
    const run = withoutPlaza;
    const { cols, inferred } = run.reading;
    const { cellX0, cellY0 } = run.ev.grid;
    for (let y = 40; y < 46; y++) for (let x = 79; x < 82; x++) expect(inferred[(y - cellY0) * cols + x - cellX0]).toBe(1);
    const flagged = inferred.reduce((n, v) => n + v, 0);
    // The edge build (18 cells), the inner build (12) and stray coast cells.
    expect(flagged).toBeLessThan(60);
  });

  it('marks cells no frame saw as unseen', () => {
    const { unseen, cols } = withoutPlaza.reading;
    expect(unseen[0]).toBe(1);
    const { cellX0, cellY0 } = withoutPlaza.ev.grid;
    expect(unseen[(48 - cellY0) * cols + 56 - cellX0]).toBe(0);
  });
});

describe('a scan that saw the west coast only at its frames\' edge', () => {
  // The westmost frames stop with the sea past the island's west coast (column 18) within an eighth
  // of a frame of their left side: that sea falls only in the frames' blurred margin, however many
  // frames pass over it.
  const westX = testLattice(37.3, 81.9).cellToTile(18, 0, { x: 0, y: 0 }).x;
  const thin = scan(islandScene(), (p) => p.x >= westX - 0.12 * W);

  it('reports the planet as partly covered', () => {
    expect(coastCoverage(thin.reading)).toBeLessThan(SCAN_PROFILE.import.fullCoast);
  });

  it('reports a scan past the whole coast as fully covered', () => {
    expect(coastCoverage(withoutPlaza.reading)).toBeGreaterThanOrEqual(SCAN_PROFILE.import.fullCoast);
  });
});

describe('a scan that stops on grass short of its coast', () => {
  // The frames reach only partway into the north lawn, whose grass runs off the scan's top edge and
  // which the cut gives to the sea: nearly a third of the grass the scan saw lies there.
  const run = scan(twoLawnScene(), (p, all) => {
    const ys = all.map((q) => q.y);
    const top = Math.min(...ys);
    return p.y >= top + 0.2 * (Math.max(...ys) - top);
  });

  it('keeps the island it covered voting grass, not sea', () => {
    const { sub, points } = run.ev;
    const { cols, rows } = run.reading;
    const lawn: number[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (r + run.ev.grid.cellY0 >= 44 && truth(run, c, r) === GRASS) lawn.push((r * sub + (sub >> 1)) * points.width + c * sub + (sub >> 1));
      }
    }
    expect(lawn.length).toBeGreaterThan(2000);
    expect(lawn.filter((i) => points.sea[i]! > 0.5)).toEqual([]);
  });
});

describe('the scanned planet template', () => {
  it('is a trusted planet whose grass, plaza and chunks follow the scan', () => {
    const run = withPlaza;
    const read = detectLandmarks(run.ev, run.reading);
    const plaza = read.find((l) => l.id === ANCHOR_LANDMARK.id);
    const planet = scannedPlanet(run.reading, read, 'Scanned');
    const t = planet.template;
    expect(isTrustedPlanet(t)).toBe(true);
    expect(planet.plaza).toEqual({ detected: true, confidence: plaza!.confidence, rotationInferred: true });
    expect(t.width % CHUNK_SIZE).toBe(0);
    expect(t.chunkGrid).toEqual({ origin: { x: 0, y: 0 }, columns: t.width / CHUNK_SIZE, rows: t.height / CHUNK_SIZE });
    // The template's cell (0, 0) is a lattice cell on a chunk line: the land starts in lattice chunk 1.
    const x0 = 16;
    const y0 = 16;
    expect(templateAnchor(t)!).toMatchObject({ x: PLAZA_AT.x - x0, y: PLAZA_AT.y - y0, width: ANCHOR_LANDMARK.width, height: ANCHOR_LANDMARK.height });
    const ground = groundUnderRim(t.zones, planet.rimSand);
    for (let y = 0; y < t.height; y++) {
      for (let x = 0; x < t.width; x++) {
        const s = run.scene.ground[(y + y0) * run.scene.cols + x + x0]!;
        expect(isGrassZone(t.zones[y]![x]!)).toBe(s === GRASS);
        if (s === GRASS) continue;
        // The rim keeps the ground under it; the coast may differ by a cell.
        expect(t.zones[y]![x] === CellZone.Boundary || !isGrassZone(ground[y]![x]!)).toBe(true);
      }
    }
    const inferredUnderPlaza = planet.inferred.filter((i) => {
      const x = i % t.width;
      const y = Math.floor(i / t.width);
      const anchor = templateAnchor(t)!;
      return x >= anchor.x && x < anchor.x + anchor.width && y >= anchor.y && y < anchor.y + anchor.height;
    });
    expect(inferredUnderPlaza).toEqual([]);
    expect(planet.inferred.length).toBeGreaterThan(0);
    expect(ground.flat().filter(isLandZone).length).toBeGreaterThan(0);
  });

  it('places a missing landmark on the grass centre and flags it', () => {
    const planet = scannedPlanet(withoutPlaza.reading, []);
    const t = planet.template;
    expect(isTrustedPlanet(t)).toBe(true);
    expect(planet.plaza).toEqual({ detected: false, confidence: 0, rotationInferred: true });
    expect(templateAnchor(t)!.width).toBe(ANCHOR_LANDMARK.width);
    for (let y = templateAnchor(t)!.y; y < templateAnchor(t)!.y + templateAnchor(t)!.height; y++) {
      for (let x = templateAnchor(t)!.x; x < templateAnchor(t)!.x + templateAnchor(t)!.width; x++) expect(isGrassZone(t.zones[y]![x]!)).toBe(true);
    }
    // Near the island's centre (56, 48) in lattice cells, 16 cells before the template's origin.
    expect(Math.abs(templateAnchor(t)!.x + templateAnchor(t)!.width / 2 - 40)).toBeLessThanOrEqual(3);
    expect(Math.abs(templateAnchor(t)!.y + templateAnchor(t)!.height / 2 - 32)).toBeLessThanOrEqual(3);
  });
});

describe('the build-texture guard', () => {
  it('keeps a sand notch and a shadowed sand notch beside the grass as sand', () => {
    for (const r of [SAND_NOTCH, SHADOW_NOTCH]) for (const [x, y] of cellsOf(r)) expect(withoutPlaza.reading.ground[at(withoutPlaza, x, y)]).toBe(SAND);
  });

  it('is what keeps them: without it the blob and the profile turn them to grass', () => {
    const guard = { ...SCAN_PROFILE.ground, blobTexture: 0, profileTexture: 0, localSand: { ...SCAN_PROFILE.ground.localSand, grassVote: 0, distance: 0 } };
    const unguarded = readGround(withoutPlaza.ev, undefined, guard);
    for (const r of [SAND_NOTCH, SHADOW_NOTCH]) for (const [x, y] of cellsOf(r)) expect(unguarded.ground[at(withoutPlaza, x, y)]).toBe(GRASS);
  });
});

describe('a one-cell notch of a straight grass edge', () => {
  // Drawn sharp, the notch takes the edge's contrast from its three grass sides, which the build
  // guard alone reads as a build hiding the edge, and the grass blob closes over it.
  const notch: CellRect = { x: 81, y: 60, w: 1, h: 1 };
  const run = scan(islandScene({ notches: [notch] }), undefined, 0.7);
  const loose = { ...SCAN_PROFILE.ground, localSand: { ...SCAN_PROFILE.ground.localSand, grassVote: 0, distance: 0 } };

  it('stays sand, as its colour shows', () => {
    expect(run.reading.ground[at(run, notch.x, notch.y)]).toBe(SAND);
    expect(run.reading.ground[at(run, notch.x, notch.y - 1)]).toBe(GRASS);
    expect(run.reading.ground[at(run, notch.x, notch.y + 1)]).toBe(GRASS);
  });

  it('is filled without the local sand test', () => {
    expect(readGround(run.ev, undefined, loose).ground[at(run, notch.x, notch.y)]).toBe(GRASS);
  });

  it('leaves the grass under a build on the edge to the inference', () => {
    // The build over the east edge (x 79 to 81, rows 40 to 45) hides grass the inference restores.
    for (let y = 40; y < 46; y++) expect(run.reading.ground[at(run, 81, y)]).toBe(GRASS);
  });
});

describe('the grass edge offset', () => {
  // The scene's own drawing puts its edges a little off the lines, which every reading shares.
  const flat = scan(islandScene(), undefined, undefined, true);
  const moved = scan({ ...islandScene(), grassOffset: { north: 0.15, east: 0 } }, undefined, undefined, true);
  /** The mean row, in cells, where the grass vote read `shift` cells north crosses one half going
   *  `south` through the edge between rows `from` and `to`, over the sample columns of x 40 to 68. */
  const edgeRow = (run: Run, shift: number, from: number, to: number, south: boolean): number => {
    const ev = shiftGrass(run.ev, shift);
    const { width, grass } = ev.points;
    const s = ev.sub;
    let sum = 0, n = 0;
    for (let i = (40 - ev.grid.cellX0) * s; i < (68 - ev.grid.cellX0) * s; i++) {
      for (let j = (from - ev.grid.cellY0) * s; j < (to - ev.grid.cellY0) * s; j++) {
        const a = grass[j * width + i]!, b = grass[(j + 1) * width + i]!;
        if (south ? a >= 0.5 && b < 0.5 : a < 0.5 && b >= 0.5) {
          sum += (j + 0.5 + (0.5 - a) / (b - a)) / s + ev.grid.cellY0;
          n++;
          break;
        }
      }
    }
    return sum / n;
  };
  /** The mean of the north edge's row (row 20) and the south edge's (row 76). */
  const middle = (run: Run, shift = run.reading.grassShift!.shift) => (edgeRow(run, shift, 18, 22, false) + edgeRow(run, shift, 74, 78, true)) / 2;

  it('measures the offset from the north and south edges against the lines', () => {
    expect(moved.reading.grassShift!.measured - flat.reading.grassShift!.measured).toBeCloseTo(0.15, 1);
  });

  it('reads the grass where it lies, whatever its offset', () => {
    // The drawing moves the north edge by the offset and leaves the rows the south edge is read on
    // as they are.
    expect(edgeRow(flat, 0, 18, 22, false) - edgeRow(moved, 0, 18, 22, false)).toBeCloseTo(0.15, 1);
    expect(Math.abs(middle(moved) - middle(flat))).toBeLessThan(0.05);
    expect(shiftGrass(moved.ev, 0)).toBe(moved.ev);
  });

  it('is not read where the east and west edges sit off the lines', () => {
    const off = scan({ ...islandScene(), grassOffset: { north: 0.15, east: 0.3 } }, undefined, undefined, true);
    const offset = off.reading.grassShift!;
    expect(Math.abs(offset.eastShift - flat.reading.grassShift!.eastShift - 0.3)).toBeLessThan(0.1);
    expect(offset.shift).toBe(0);
  });

  it('follows the settings it is given', () => {
    const loose = { ...SCAN_PROFILE.ground, grassShift: { ...SCAN_PROFILE.ground.grassShift, maxShift: 0 } };
    expect(readGround(moved.ev, undefined, loose).grassShift!.shift).toBe(0);
  });
});

describe('a shaded beach', () => {
  // A beach slope facing away from the light reads dark. With a shore model that calls every cell
  // sea, the beach still stands where it lies deeper than the beach reach.
  const allSea: ShoreModel = { features: SHORE_MODEL.features, predict: () => 0 };
  const beach: CellRect = { x: 38, y: 76, w: 32, h: 8 };
  const run = scan(islandScene({ sand: [beach] }));

  it('keeps land deeper inside the observed coast than the drawn beach reaches', () => {
    const reading = readGround(run.ev, allSea);
    // The synthetic beach is drawn to the land's edge, so the observed coast lies on the scene's.
    const reach = SCAN_PROFILE.ground.beachReach - 1;
    const { ground, cols } = run.scene;
    const deep = cellsOf(beach).filter(([x, y]) => {
      for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) if (ground[(y + dy) * cols + x + dx] === SEA) return false;
      return true;
    });
    expect(deep.length).toBeGreaterThan(0);
    expect(deep.filter(([x, y]) => reading.ground[at(run, x, y)] === SEA)).toEqual([]);
  });
});

describe('inland water', () => {
  // Only grass takes terrain and builds, so water standing inland lies on grass, whether the grass
  // closes round it or a beach opens beside it.
  const inside: CellRect = { x: 50, y: 50, w: 8, h: 6 };
  const onBeach: CellRect = { x: 72, y: 64, w: 8, h: 8 };
  const run = scan(islandScene({ water: [inside, onBeach], sand: [{ x: 66, y: 72, w: 20, h: 10 }] }));

  it('rests on grass being the only buildable zone', () => {
    const zones = Object.keys(ZONES).map(Number) as CellZone[];
    const grass = zones.filter((z) => isGrassZone(z));
    expect(grass.length).toBeGreaterThan(0);
    expect(zones.filter((z) => isBuildableZone(z))).toEqual(grass);
  });

  it('reads the grass under water the grass encloses', () => {
    for (const [x, y] of cellsOf(inside)) expect(run.reading.ground[at(run, x, y)]).toBe(GRASS);
  });

  it('reads the grass under water that opens onto the beach, and flags it inferred', () => {
    for (const [x, y] of cellsOf(onBeach)) {
      expect(run.reading.ground[at(run, x, y)]).toBe(GRASS);
      expect(run.reading.inferred[at(run, x, y)]).toBe(1);
    }
  });
});

describe('water the open sea does not reach', () => {
  // A raised top's face drawn dark over the beach reads as water in a strip narrower than a pond.
  const face: CellRect = { x: 72, y: 72, w: 9, h: 1 };
  const pond: CellRect = { x: 50, y: 50, w: 8, h: 6 };
  const run = scan(islandScene({ water: [face, pond] }));
  const water = inlandWater(run.ev);
  const movedAt = ([x, y]: readonly [number, number]) => {
    const i = at(run, x, y), { cols } = run.ev.grid, { sub, points } = run.ev;
    return water.moved[(Math.floor(i / cols) * sub + (sub >> 1)) * points.width + (i % cols) * sub + (sub >> 1)]!;
  };

  it('is read as grass in a body wider than a face', () => {
    for (const c of cellsOf(pond)) expect(movedAt(c)).toBeGreaterThan(0.5);
  });

  it('keeps its vote in a strip as narrow as a face', () => {
    for (const c of cellsOf(face)) expect(movedAt(c)).toBe(0);
  });

  it('leaves the open sea alone', () => {
    const { ground, cols } = run.scene;
    const sea = cellsOf({ x: 0, y: 0, w: cols, h: 10 }).filter(([x, y]) => ground[y * cols + x] === SEA);
    for (const c of sea) expect(movedAt(c)).toBe(0);
  });
});

describe('ground under a place-bound tint', () => {
  // Some places light grass and sea alike into a colour in the sea's hue band. The island's north
  // (grass and sea) and a stretch of sea off the south coast share one tint, read as grass inside
  // the beach and as sea outside it.
  const north: CellRect = { x: 0, y: 0, w: 112, h: 46 };
  const shallows: CellRect = { x: 30, y: 84, w: 50, h: 8 };
  const scene = islandScene({ tinted: [north, shallows] });
  const run = scan(scene);
  const cells = (r: CellRect, kind: number) => cellsOf(r).filter(([x, y]) => scene.ground[y * scene.cols + x] === kind);

  it('is voted sea by the palette', () => {
    const { sub, points } = run.ev;
    const centre = (x: number, y: number) => {
      const i = at(run, x, y), cols = run.ev.grid.cols;
      return ((Math.floor(i / cols) * sub + (sub >> 1)) * points.width) + (i % cols) * sub + (sub >> 1);
    };
    const grass = cells(north, GRASS);
    expect(grass.filter(([x, y]) => points.sea[centre(x, y)]! > 0.5).length).toBeGreaterThan(grass.length * 0.8);
  });

  it('reads the tinted grass as grass', () => {
    const grass = cells(north, GRASS);
    expect(grass.length).toBeGreaterThan(500);
    expect(grass.filter(([x, y]) => run.reading.ground[at(run, x, y)] !== GRASS)).toEqual([]);
  });

  it('reads the tinted shallows open to the sea as sea', () => {
    const sea = cells(shallows, SEA);
    expect(sea.length).toBeGreaterThan(300);
    expect(sea.filter(([x, y]) => run.reading.ground[at(run, x, y)] !== SEA)).toEqual([]);
  });

  // The coast is read from the votes alone, which blend across the beach's edge by the colours on its
  // two sides, so the tinted sea moves a few coast cells either way.
  it('reads the coast as well as the untinted scan, within a twentieth', () => {
    const wrongSea = (r: Run) => {
      let n = 0;
      for (let i = 0; i < r.reading.ground.length; i++) {
        const g = r.ev.grid;
        if ((r.reading.ground[i] === SEA) !== (truth(r, i % g.cols, Math.floor(i / g.cols)) === SEA)) n++;
      }
      return n;
    };
    expect(wrongSea(run)).toBeLessThanOrEqual(Math.ceil(wrongSea(withoutPlaza) * 1.05));
  });
});

describe('a planet drawn in other colours', () => {
  // The clusters are named by where they lie and the shore model reads colours between the
  // recording's own surfaces, so the island reads alike with its channels turned (grass blue, sea
  // pink) and inverted: the grass cell for cell, the coast within a few cells.
  it.each([
    ['with its channels turned', (c: readonly number[]) => [c[2]!, c[0]!, c[1]!]],
    ['inverted', (c: readonly number[]) => c.map((v) => 255 - v)],
  ])('reads the same ground %s', (_name, recolour) => {
    const other = scan(islandScene(), undefined, undefined, false, recolour);
    const { ground } = withoutPlaza.reading;
    let grass = 0, land = 0;
    for (let i = 0; i < ground.length; i++) {
      if ((ground[i] === GRASS) !== (other.reading.ground[i] === GRASS)) grass++;
      if ((ground[i] === SEA) !== (other.reading.ground[i] === SEA)) land++;
    }
    expect(grass).toBe(0);
    expect(land).toBeLessThan(0.005 * ground.length);
  });
});

describe('a partial scan', () => {
  it('still makes a planet and reports the cells no frame saw', () => {
    const run = scan(islandScene(), (p, all) => {
      const maxX = Math.max(...all.map((q) => q.x));
      const maxY = Math.max(...all.map((q) => q.y));
      return !(p.x === maxX && p.y >= maxY - 60);
    });
    const planet = scannedPlanet(run.reading, []);
    expect(isTrustedPlanet(planet.template)).toBe(true);
    expect(planet.unseen.length).toBeGreaterThan(0);
    expect(planet.unseen.length).toBeLessThan(planet.template.width * planet.template.height);
    expect(planet.unseen.length).toBeGreaterThan(scannedPlanet(withoutPlaza.reading, []).unseen.length);
  });
});

describe('scans that make no planet', () => {
  /** A reading of `cols` x `rows` cells whose grass is `grass`. */
  const reading = (cols: number, rows: number, grass: (x: number, y: number) => boolean): GroundReading => {
    const ground = new Uint8Array(cols * rows);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) ground[y * cols + x] = grass(x, y) ? GRASS : SEA;
    return { cols, rows, ground, inferred: new Uint8Array(cols * rows), unseen: new Uint8Array(cols * rows), readings: withoutPlaza.reading.readings };
  };

  it('refuse a scan without grass', () => {
    expect(() => scannedPlanet(reading(64, 64, () => false), [])).toThrow(ScanError);
    expect(() => scannedPlanet(reading(64, 64, () => false), [])).toThrow(expect.objectContaining({ reason: 'no-ground' }));
  });

  it('refuse land wider than the largest planet', () => {
    const wide = (PLANET_PROFILE.maxChunks + 1) * CHUNK_SIZE;
    expect(() => scannedPlanet(reading(wide + 32, 64, (x, y) => x >= 16 && x < 16 + wide && y >= 20 && y < 40), [])).toThrow(
      expect.objectContaining({ reason: 'too-large' }),
    );
  });

  it('refuse a scan whose frames span more than the evidence grid holds', () => {
    const lattice = testLattice(0, 0);
    const far = (SCAN_PROFILE.evidence.maxChunks + 1) * SCAN_PROFILE.chunk.width;
    expect(() => evidenceGrid(lattice, [{ x: 0, y: 0 }, { x: far, y: 0 }], W, H)).toThrow(expect.objectContaining({ reason: 'too-large' }));
  });

  it('make a planet without a landmark when no footprint fits on the grass', () => {
    const planet = scannedPlanet(reading(64, 64, (x, y) => x >= 20 && x < 30 && y >= 20 && y < 30), []);
    expect(planet.plaza).toBeNull();
    expect(templateAnchor(planet.template)).toBeUndefined();
    expect(isTrustedPlanet(planet.template)).toBe(true);
  });

  it('leave every landmark it did not read or lay for the person to place', () => {
    const none = scannedPlanet(reading(64, 64, (x, y) => x >= 20 && x < 30 && y >= 20 && y < 30), []);
    expect(none.unplaced).toEqual(LANDMARKS.filter((l) => l.editorPlaceable).map((l) => l.id));
    const run = withPlaza;
    const planet = scannedPlanet(run.reading, detectLandmarks(run.ev, run.reading));
    expect(planet.unplaced).toEqual(LANDMARKS.filter((l) => l.editorPlaceable && !l.anchor).map((l) => l.id));
    expect(detectLandmarks(run.ev, run.reading).map((l) => l.id)).toEqual([ANCHOR_LANDMARK.id]);
  });
});

it('gives a scanned planet the id the planet editor gives the same ground', () => {
  const planet = scannedPlanet(withoutPlaza.reading, []);
  const { cols, rows } = withoutPlaza.reading;
  newMap(editorPort, 'hexia');
  enterPlanetSession(editorPort, null);
  try {
    // The same ground on the planet editor's blank canvas, cell for cell from its corner.
    const canvas = useEditorStore.getState().gridState!;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      const g = withoutPlaza.reading.ground[y * cols + x];
      canvas.cells[y]![x]!.zone = g === GRASS ? CellZone.Grass : g === SAND ? CellZone.Beach : CellZone.Void;
    }
    const p = templateAnchor(planet.template)!;
    const landmark = planetLandmarkObject(ANCHOR_LANDMARK, { x: p.x + planet.frame.x0, y: p.y + planet.frame.y0 }, 0);
    canvas.objects.set(landmark.id, landmark);
    expect(sessionCut()!.template.id).toBe(planet.template.id);
  } finally {
    leavePlanetSession(editorPort);
  }
});
