// Raster-first orchestration tests exercise a rendered PetitGlyph directly. The full PNG and
// composition path is covered separately by e2e.test.ts.
import { describe, it, expect } from 'vitest';
import { buildShareCode, type ShareCode } from '../../../io/share/export';
import { importFromPayload, importFromRaster } from '../../../io/share/import';
import { MAX_MAP_SITE_LINK, decodeMapLinkCode, mapLinkCode, mapLinkFor, mapSiteLinkFor } from '../../../io/share/link';
import { canonicalize, canonicalBytes } from '../../../io/save/canonical';
import { CURRENT_GRID_ROWS, CURRENT_TOP_ROWS, moduleBaseFor } from '../../../io/share/glyph/geometry';
import { planShare, type SharePage } from '../../../io/share/glyph/planner';
import { encodeMapPayload, type ShareCodeMeta } from '../../../io/share/codec/payload';
import { handEditedCase } from './corpus';
import { exportable } from '../../_support/exportable';
import { makeState, setTerrain } from '../../_support/map-state';
import { MAP_TEMPLATES } from '../../../config/maps';
import { TerrainType } from '../../../core/model/types';
import type { AnnotationsState, ZoneNote } from '../../../core/model/annotation/annotations';
import { TALLEST_PAGE } from './composed-png';

const META: ShareCodeMeta = { appVersion: '1.0-test', saveVersion: 3 };

/** A tiny deterministic LCG for seeded noise. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 0xffffffff; };
}

/** Flip `count` scattered pixels within the data region only (below the finder/calibration/header
 *  rows) hard: xor 0x80 on all 3 color channels. */
function tamperDataRegion(code: ShareCode, count: number, seed: number): Uint8Array {
  const out = new Uint8Array(code.rgba);
  const mb = code.height / CURRENT_GRID_ROWS;
  const y0 = Math.ceil(CURRENT_TOP_ROWS * mb);
  const rand = rng(seed);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rand() * code.width);
    const y = y0 + Math.floor(rand() * (code.height - y0));
    const idx = (y * code.width + x) * 4;
    out[idx] = out[idx]! ^ 0x80;
    out[idx + 1] = out[idx + 1]! ^ 0x80;
    out[idx + 2] = out[idx + 2]! ^ 0x80;
  }
  return out;
}

/** `count` zones over a `w` by `h` block, every cell dealt to one of them by chance: annotations a
 *  code has to spend several bits a cell on. */
function dealtZones(count: number, w: number, h: number, seed: number): AnnotationsState {
  const rand = rng(seed);
  const cells: { x: number; y: number }[][] = Array.from({ length: count }, () => []);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) cells[Math.floor(rand() * count)]!.push({ x: 8 + x, y: 8 + y });
  return { items: cells.map((own, z): ZoneNote => ({ kind: 'zone', id: `d${z}`, cells: own, color: '#FF8A7A', tag: null, num: z + 1, size: 'm' })), visible: true, locked: false };
}

/** `count` zones of about `cells` cells each, every cell of a 100-wide band in or out by chance: the
 *  costliest painting there is, about one bit for each cell of the band. */
function scatteredZones(count: number, cells: number, seed: number): AnnotationsState {
  const rand = rng(seed);
  const items: ZoneNote[] = [];
  for (let z = 0; z < count; z++) {
    const own: { x: number; y: number }[] = [];
    for (let i = 0; own.length < cells; i++) if (rand() < 0.5) own.push({ x: 10 + (i % 100), y: 10 + z + Math.floor(i / 100) });
    items.push({ kind: 'zone', id: `z${z}`, cells: own, color: '#FF8A7A', tag: null, num: z + 1, size: 'm' });
  }
  return { items, visible: true, locked: false };
}

/** A title and a description at their greatest lengths, of letters dealt by chance: the notes a
 *  code spends the most on. */
function longNotes(seed: number): { title: string; description: string } {
  const rand = rng(seed);
  const text = (length: number): string => Array.from({ length }, () => String.fromCharCode(0x4e00 + Math.floor(rand() * 0x4000))).join('');
  return { title: text(48), description: text(200) };
}

/** A page on which a code holds `fits` bytes and not `tooMany`: the taller the page, the less its code holds. */
function pageBetween(fits: number, tooMany: number): SharePage {
  const moduleBase = moduleBaseFor(1600)!;
  for (let rest = 0; rest <= 12_000; rest += 10) {
    const page = { width: 1600, rest };
    if (planShare(fits, moduleBase, page) && !planShare(tooMany, moduleBase, page)) return page;
  }
  throw new Error(`no page holds ${fits} bytes and not ${tooMany}`);
}

/** A zone's cells as sorted keys, whatever order it lists them in; false for any other note. */
const cellKeysOf = (note: AnnotationsState['items'][number]): string[] | false => note.kind === 'zone' && note.cells.map((c) => `${c.x},${c.y}`).sort();

describe('PetitGlyph raster-first import/export', () => {
  it('[FILE-21] a map with large painted zones fits a code and opens with every zone\'s cells', async () => {
    const state = handEditedCase();
    state.annotations = scatteredZones(6, 1500, 11);

    const code = await buildShareCode(exportable(state), null, META, 1600);
    const result = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(result).toMatchObject({ ok: true, kind: 'map' });
    if (!result.ok || result.kind !== 'map') return;
    expect(result.state.annotations?.items.map(cellKeysOf)).toEqual(state.annotations.items.map(cellKeysOf));
    expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));
  });

  it('[UI-72] a link holds a map with large painted zones, which opens with every zone\'s cells', async () => {
    const state = handEditedCase();
    state.annotations = scatteredZones(6, 1500, 11);

    const path = await mapLinkFor('/toy', exportable(state), null, META);
    expect(path).not.toBeNull();
    const payload = decodeMapLinkCode(mapLinkCode(new URL(path!, 'https://example.test').search)!);
    const result = await importFromPayload(payload!);
    expect(result).toMatchObject({ ok: true, kind: 'map' });
    if (!result.ok || result.kind !== 'map') return;
    expect(result.state.annotations?.items.map(cellKeysOf)).toEqual(state.annotations.items.map(cellKeysOf));
  });

  it('[FILE-24] names the annotations as what does not fit only where the map fits a code without them', async () => {
    const planned = handEditedCase();
    // Zones that share no cell: each cell of a 150 by 120 block falls to one of 200 by chance.
    planned.annotations = dealtZones(200, 150, 120, 5);
    await expect(buildShareCode(exportable(planned), null, META, 1600, TALLEST_PAGE)).rejects.toMatchObject({ name: 'ShareTooLargeError', annotationsOnly: true });

    // Terrain no code holds, with or without the one zone on it.
    const noise = makeState(256, 256);
    MAP_TEMPLATES[noise.template.id] = noise.template;
    const rand = rng(3);
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) setTerrain(noise, x, y, rand() < 0.5 ? TerrainType.Mountain : TerrainType.Water, Math.floor(rand() * 6));
    }
    noise.annotations = scatteredZones(1, 200, 9);
    await expect(buildShareCode(exportable(noise), null, META, 1600, TALLEST_PAGE)).rejects.toMatchObject({ name: 'ShareTooLargeError', annotationsOnly: false });
  });

  it('[FILE-24] leaves the title and description out of a code that holds the map only without them, and says so', async () => {
    const state = handEditedCase();
    state.notes = longNotes(21);
    const bare = await encodeMapPayload(exportable({ ...state, notes: undefined }), null, META);
    const whole = await encodeMapPayload(exportable(state), null, META);

    const code = await buildShareCode(exportable(state), null, META, 1600, pageBetween(bare.length, whole.length));
    expect(code!.notesOmitted).toBe(true);
    const result = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(result).toMatchObject({ ok: true, kind: 'map' });
    if (!result.ok || result.kind !== 'map') return;
    expect(result.state.notes?.title).toBeFalsy();
    expect(result.state.notes?.description).toBeFalsy();
    expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));

    // On a page with room for them the same map's code carries them.
    const roomy = await buildShareCode(exportable(state), null, META, 1600);
    expect(roomy!.notesOmitted).toBe(false);
    const read = await importFromRaster(roomy!.rgba, roomy!.width, roomy!.height);
    expect(read.ok && read.kind === 'map' && read.state.notes).toEqual(state.notes);
  });

  it.each([
    ['in a path a container shares', 8000, '/toy', mapLinkFor],
    ['to the app\'s own site', MAX_MAP_SITE_LINK, 'https://example.test', mapSiteLinkFor],
  ] as const)('a link %s that holds the map only without its title and description carries the map without them', async (_where, limit, lead, linkFor) => {
    const state = handEditedCase();
    state.notes = longNotes(22);
    const opened = async (link: string | null) => {
      const carried = link!.slice(link!.search(/[?#]/));
      const result = await importFromPayload(decodeMapLinkCode(mapLinkCode(carried.startsWith('?') ? carried : '', carried.startsWith('#') ? carried : '')!)!);
      if (!result.ok || result.kind !== 'map') throw new Error('the link opened as no map');
      return result.state;
    };
    // What stands before the code made so long that the map's code alone runs exactly to the link's limit.
    const bare = await linkFor(lead, exportable({ ...state, notes: undefined }), null, META);
    const long = lead.padEnd(lead.length + limit - bare!.length, 'y');

    const link = await linkFor(long, exportable(state), null, META);
    expect(link).toHaveLength(limit);
    const map = await opened(link);
    expect(map.notes?.title).toBeFalsy();
    expect(map.notes?.description).toBeFalsy();
    expect(canonicalBytes(canonicalize(map))).toEqual(canonicalBytes(canonicalize(state)));

    // A shorter lead leaves them room.
    expect((await opened(await linkFor(lead, exportable(state), null, META))).notes).toEqual(state.notes);
  });

  it('buildShareCode → importFromRaster round-trips a hand-edited corpus map exactly', async () => {
    const state = handEditedCase();

    const code = await buildShareCode(exportable(state), null, META, 1600);
    expect(code).not.toBeNull();

    const result = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== 'map') return;
    expect(result.warnings).toEqual([]);
    expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));
  });

  it('drops a decoded generation note that is not a generation config', async () => {
    const state = handEditedCase();
    const forged = { ...state, generation: { algorithm: 'island', seed: 'not-a-number' } as never };

    const code = await buildShareCode(exportable(forged), null, META, 1600);
    expect(code).not.toBeNull();

    const result = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(result.ok).toBe(true);
    if (!result.ok || result.kind !== 'map') return;
    expect(result.state.generation).toBeUndefined();
  });

  it('a blank (no-code) raster fails with no-payload', async () => {
    const width = 400, height = 150;
    const rgba = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      rgba[i * 4] = 0xf0; rgba[i * 4 + 1] = 0xf0; rgba[i * 4 + 2] = 0xeb; rgba[i * 4 + 3] = 255;
    }
    const result = await importFromRaster(rgba, width, height);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('no-payload');
  });

  it('tampering ~40 scattered data-region pixels never yields a wrong canonical', async () => {
    const state = handEditedCase();
    const code = await buildShareCode(exportable(state), null, META, 1600);
    expect(code).not.toBeNull();

    const tampered = tamperDataRegion(code!, 40, 0xC0FFEE);
    const result = await importFromRaster(tampered, code!.width, code!.height);
    expect(result.ok && result.kind).not.toBe('blueprints');
    if (result.ok && result.kind === 'map') {
      // RS/hash self-correction: the recovered canonical must be identical to the original, never
      // a plausible-but-different map.
      expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));
    } else {
      // Uncorrectable: readGlyph rejects before decodeMapPayload's hash gate (no-payload) or after
      // it (corrupt, decode-failed), and never returns a different map.
      expect(['no-payload', 'corrupt', 'decode-failed']).toContain(!result.ok && result.error.code);
    }
  });
});
