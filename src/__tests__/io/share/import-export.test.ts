// Raster-first orchestration tests exercise a rendered PetitGlyph directly. The full PNG and
// composition path is covered separately by e2e.test.ts.
import { describe, it, expect } from 'vitest';
import { buildShareCode, type ShareCode } from '../../../io/share/export';
import { importFromRaster } from '../../../io/share/import';
import { canonicalize, canonicalBytes } from '../../../io/save/canonical';
import { CURRENT_GRID_ROWS, CURRENT_TOP_ROWS } from '../../../io/share/glyph/geometry';
import type { ShareCodeMeta } from '../../../io/share/codec/payload';
import { handEditedCase } from './corpus';
import { exportable } from '../../_support/exportable';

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

describe('PetitGlyph raster-first import/export', () => {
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
