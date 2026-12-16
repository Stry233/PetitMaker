/** Where a synthetic scan reads the coast station, and when the planet leaves it off (`_ground-scan.ts`). */
import { describe, expect, it } from 'vitest';
import { CHUNK_SIZE, LANDMARKS, PLANET_PROFILE } from '../../../../core/game/profile';
import { ANCHOR_LANDMARK } from '../../../_support/anchor';
import { isTrustedPlanet } from '../../../../core/model/planet/planet-validate';
import { GRASS, SAND, SEA } from '../../../../pipelines/planet-scan/ground/color';
import { detectLandmarks } from '../../../../pipelines/planet-scan/ground/landmark';
import { scannedPlanet } from '../../../../pipelines/planet-scan/to-template';
import { coastScene } from './ground-synthetic';
import { at, islandScans, onGrid, scan, type Run } from './_ground-scan';

const { withPlaza, withoutPlaza } = islandScans();

describe('the station', () => {
  const station = LANDMARKS.find((l) => l.ground === 'coast')!;
  const stationOf = (run: Run) => detectLandmarks(run.ev, run.reading).find((l) => l.id === station.id);
  const structure = station.structure!;
  /** The coast with the station's deck drawn as its recorded structure for a footprint at (x, y):
   *  its body only, which starts 5.6 cells in, south of the gangway. The deck's north edge is not
   *  read, and a deck drawn up to this beach would read as land. */
  const recordedDeck = (x: number, y: number, north = 5.6) => coastScene({
    x: x + structure.west, y: y + north, w: station.width - structure.west - structure.east, h: station.height - north - structure.south,
  });
  // A deck two cells inside the footprint's sides, unlike the recorded structure, reaching past its south edge.
  const deckUnder = (x: number) => coastScene({ x: x + 2, y: 65, w: station.width - 4, h: 20 });

  it.each([[41.5, 58], [63, 58.5]])('is laid by its recorded structure at (%s, %s)', (x, y) => {
    const run = scan(recordedDeck(x, y));
    expect(stationOf(run)).toMatchObject({ ...onGrid(run, x, y), placedBy: 'structure' });
  });

  it.each([41.5, 63])('falls back to the contrast fit and says so over a deck of another size, at x %s', (x) => {
    const run = scan(deckUnder(x));
    expect(run.reading.ground[at(run, Math.ceil(x) + 6, 70)]).toBe(SEA);
    const p = stationOf(run)!;
    expect(p.placedBy).toBe('contrast');
    expect(p.x).toBe(x - run.ev.grid.cellX0);
    // The contrast fit stands as far south as the ground allows: the footprint's first half row on
    // the last row read as land under its columns.
    const { cols, rows, ground } = run.reading;
    const reads = (r: number, g: number) => {
      for (let c = Math.floor(p.x); c < Math.ceil(p.x + station.width); c++) if (ground[r * cols + c] === g) return true;
      return false;
    };
    const lastGrass = Array.from({ length: rows }, (_, r) => r).filter((r) => reads(r, GRASS)).pop()!;
    const firstSea = Array.from({ length: rows }, (_, r) => r).find((r) => r > lastGrass && reads(r, SEA))!;
    expect(p.y).toBe(firstSea - 0.5);
    // The coast scene's beach ends at row 62; the reading's coast lies within two cells of it.
    expect(Math.abs(firstSea + run.ev.grid.cellY0 - 62)).toBeLessThanOrEqual(2);
  });

  it('is not read on a plain coast, nor on an island scan without one', () => {
    expect(stationOf(scan(coastScene(null)))).toBeUndefined();
    expect(stationOf(withPlaza)).toBeUndefined();
  });

  it('stands on the scanned planet, which widens to hold it', () => {
    const plain = scannedPlanet(scan(coastScene(null)).reading, []);
    const run = scan(deckUnder(41.5));
    const planet = scannedPlanet(run.reading, detectLandmarks(run.ev, run.reading));
    expect(isTrustedPlanet(planet.template)).toBe(true);
    expect(planet.template.landmarks.map((l) => l.id)).toContain(station.id);
    expect(planet.unplaced).not.toContain(station.id);
    expect(planet.template.height).toBeGreaterThan(plain.template.height);
    expect(planet.template.id).not.toBe(plain.template.id);
    const read = stationOf(run)!;
    expect(planet.template.landmarks.find((l) => l.id === station.id)).toMatchObject({ x: read.x - planet.frame.x0, y: read.y - planet.frame.y0 });
  });

  it('is left off, and reported, when it would widen the frame past the largest planet', () => {
    // Grass spanning the largest planet's chunks across, with a station read past its east end.
    const cols = (PLANET_PROFILE.maxChunks + 2) * CHUNK_SIZE;
    const ground = new Uint8Array(cols * 64);
    for (let y = 20; y < 40; y++) for (let x = CHUNK_SIZE; x < (PLANET_PROFILE.maxChunks + 1) * CHUNK_SIZE; x++) ground[y * cols + x] = GRASS;
    const reading = { cols, rows: 64, ground, inferred: new Uint8Array(cols * 64), unseen: new Uint8Array(cols * 64), readings: withoutPlaza.reading.readings };
    const without = scannedPlanet(reading, []);
    expect(without.frame.cols).toBe(PLANET_PROFILE.maxChunks);
    const past = { id: station.id, x: (PLANET_PROFILE.maxChunks + 1) * CHUNK_SIZE + 2, y: 30, confidence: 1, placedBy: 'structure' as const };
    const planet = scannedPlanet(reading, [past]);
    expect(planet.frame.cols).toBe(PLANET_PROFILE.maxChunks);
    expect(planet.template.landmarks.map((l) => l.id)).not.toContain(station.id);
    expect(planet.unplaced).toContain(station.id);
    expect(planet.tooFar).toEqual([station.id]);
    expect(planet.template.id).toBe(without.template.id);
    expect(without.tooFar).toEqual([]);
    expect(planet.blocked).toEqual([]);
  });

  describe('where the planet cannot hold it', () => {
    // Grass with sand round it on open sea, and the plaza read at its centre.
    const cols = 4 * CHUNK_SIZE, rows = 4 * CHUNK_SIZE;
    const ground = new Uint8Array(cols * rows);
    const rim = (x: number, y: number) => x < 12 || x >= cols - 12 || y < 12 || y >= rows - 12;
    for (let y = 8; y < rows - 8; y++) for (let x = 8; x < cols - 8; x++) ground[y * cols + x] = rim(x, y) ? SAND : GRASS;
    const reading = { cols, rows, ground, inferred: new Uint8Array(cols * rows), unseen: new Uint8Array(cols * rows), readings: withoutPlaza.reading.readings };
    const plaza = { id: ANCHOR_LANDMARK.id, x: 30, y: 30, confidence: 1, placedBy: 'contrast' as const };
    const without = scannedPlanet(reading, [plaza]);

    it.each([
      ['across the plaza', { x: 32, y: 34 }],
      ['inland, on grass', { x: 14, y: 14 }],
    ])('is left off and reported when read %s', (_, at) => {
      const planet = scannedPlanet(reading, [plaza, { id: station.id, ...at, confidence: 1, placedBy: 'structure' as const }]);
      expect(isTrustedPlanet(planet.template)).toBe(true);
      expect(planet.template.landmarks.map((l) => l.id)).toEqual([ANCHOR_LANDMARK.id]);
      expect(planet.blocked).toEqual([station.id]);
      expect(planet.tooFar).toEqual([]);
      expect(planet.unplaced).toContain(station.id);
      expect(planet.template.id).toBe(without.template.id);
    });
  });
});
