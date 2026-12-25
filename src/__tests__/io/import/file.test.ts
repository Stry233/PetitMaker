// @vitest-environment jsdom
import { prepareOwnImageReceipt } from '../../../io/storage/own-image-receipts';
import { captureImageAttribution } from '../../../io/save/sections/image-attribution';
// Routing + outcome-shape coverage for the shared file-import routine (ImportModal's
// picker/drop-zone and the window-level drag-drop overlay both call this; see
// src/io/import/file.ts). Drives the JSON path with a real serialize()/deserialize() round
// trip and stubs the raster path (createImageBitmap has no jsdom implementation, and a
// synthetic image carries no real share code), matching the pattern in
// __tests__/ui/chrome/modals/import/import-modal.test.tsx.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { importFile, inspectImportFile, type ImportFileDeps } from '../../../io/import/file';
import { MAX_IMPORT_BYTES } from '../../../io/save/admission/limits';
import { serialize } from '../../../io/save/json-codec';
import { CURRENT_VERSION } from '../../../io/save/format';
import { PLANET_FILE_FORMAT } from '../../../io/save/planet-codec';
import { jsonFile } from '../../_support/json-file';
import { TerrainType, type GridState } from '../../../core/model/types';
import { setTerrain } from '../../_support/map-state';
import { createGrid } from '../../../core/model/grid-model';
import { getMapTemplate } from '../../../config/maps';
import type { ImportResult as RasterImportResult } from '../../../io/share';

// deserialize() resolves the save's templateId against the real catalog (config/maps), so a
// round-trippable fixture must use a real template: the shared `_helpers.makeState()` template
// (id 'test') would silently fall back to the default map and mismatch on cell count.
function makeState(): GridState {
  const template = getMapTemplate(undefined);
  return { template, cells: createGrid(template), objects: new Map(), objectsVersion: 0, cellsVersion: 0, lockedLayers: new Set() };
}

vi.mock('../../../io/share', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../io/share')>();
  return { ...actual, importFromRaster: vi.fn() };
});
import { encodeBlueprintPayload, importFromPayload, importFromRaster } from '../../../io/share';
import { stubCanvasContext } from '../../_support/canvas-context';
import { buildPng } from '../share/raster/png-writer';

function makeDeps(): ImportFileDeps & { loadMap: ReturnType<typeof vi.fn> } {
  const loadMap = vi.fn();
  return {
    loadMap,
    getSectionDeps: () => ({
      executor: null,
      state: makeState(),
      setLayerLocked: vi.fn(),
      setCamera: vi.fn(),
    }),
  };
}

describe('importFile routing', () => {
  afterEach(() => vi.clearAllMocks());

  it('inspects a file without installing it, and commits it on request', async () => {
    const state = makeState();
    setTerrain(state, 50, 50, TerrainType.Mountain, 1);
    state.notes = { title: 'River garden', description: 'three homes' };
    const inspection = await inspectImportFile(jsonFile(serialize(state)), 'map.json');
    expect(inspection.status).toBe('ready');
    if (inspection.status !== 'ready') return;
    expect(inspection.preview.source).toBe('json');
    expect(inspection.preview.notes).toEqual(state.notes);
    expect(inspection.preview.state.cells[50]![50]!.terrain?.type).toBe(TerrainType.Mountain);
    const deps = makeDeps();
    expect(deps.loadMap).not.toHaveBeenCalled();
    const outcome = inspection.commit(deps);
    expect(deps.loadMap).toHaveBeenCalledWith(inspection.preview.state);
    expect(outcome).toEqual({ status: 'imported', source: 'json', warnings: [], notes: state.notes });
  });

  it('reports an unreadable file from the inspection alone', async () => {
    expect(await inspectImportFile(jsonFile('{not json'), 'map.json')).toEqual({ status: 'failed', code: 'malformed', source: 'json' });
    expect(await inspectImportFile(new File(['x'], 'notes.txt', { type: 'text/plain' }), 'notes.txt')).toEqual({ status: 'unsupported' });
  });

  it('reads a file as the import classifier names it, so a planet file is no map', async () => {
    const planet = jsonFile(JSON.stringify({ format: PLANET_FILE_FORMAT, version: 2 }));
    expect(await inspectImportFile(planet, 'bay.json')).toEqual({ status: 'unsupported' });
  });

  it('reports a save from a newer build by its code', async () => {
    const future = JSON.parse(serialize(makeState())) as { version: number };
    future.version = CURRENT_VERSION + 1;
    expect(await inspectImportFile(jsonFile(JSON.stringify(future)), 'map.json')).toEqual({ status: 'failed', code: 'future-version', source: 'json' });
  });

  it('logs a failure no reader raised as an import error', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(importFromRaster).mockRejectedValue(new TypeError('decoder bug'));
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2, height: 2 } as unknown as ImageBitmap));
    stubCanvasContext({ drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(2 * 2 * 4) }) });
    expect(await inspectImportFile(new File(['x'], 'map.png', { type: 'image/png' }), 'map.png')).toEqual({ status: 'failed', source: 'raster' });
    expect(error).toHaveBeenCalledWith('[import] unexpected failure', expect.any(TypeError));
    error.mockRestore();
    vi.unstubAllGlobals();
  });

  it('routes a .json-named file to the JSON path by extension', async () => {
    const state = makeState();
    setTerrain(state, 50, 50, TerrainType.Mountain, 1);
    state.notes = { title: 'River garden' };
    const deps = makeDeps();
    const outcome = await importFile(jsonFile(serialize(state)), 'map.json', deps);
    expect(outcome).toEqual({ status: 'imported', source: 'json', warnings: [], notes: { title: 'River garden' } });
    expect(deps.loadMap).toHaveBeenCalledTimes(1);
    // No registry: `deps.loadMap` (editor/operations/map.ts:loadMap in production) builds its own
    // default one, so importFile must not build a second, discarded RuleRegistry to hand it.
    expect(deps.loadMap.mock.calls[0]).toHaveLength(1);
  });

  it('routes an extensionless file with application/json MIME to the JSON path', async () => {
    const state = makeState();
    const deps = makeDeps();
    const outcome = await importFile(jsonFile(serialize(state), 'application/json'), 'upload', deps);
    expect(outcome.status).toBe('imported');
    expect(deps.loadMap).toHaveBeenCalledTimes(1);
  });

  it('reports a dropped optional section without failing the import', async () => {
    const raw = JSON.parse(serialize(makeState())) as Record<string, unknown>;
    raw.session = { v: 2 }; // wrong schema version -> applyOptionalSections drops it
    const deps = makeDeps();
    const outcome = await importFile(jsonFile(JSON.stringify(raw)), 'map.json', deps);
    expect(outcome).toEqual({
      status: 'imported',
      source: 'json',
      warnings: [{ kind: 'dropped-section', section: 'session' }],
    });
  });

  it('flags a tampered export as modified but still imports it', async () => {
    const raw = JSON.parse(serialize(makeState())) as Record<string, unknown>;
    raw.manifest = { integrity: 'not-the-real-checksum' };
    const deps = makeDeps();
    const outcome = await importFile(jsonFile(JSON.stringify(raw)), 'map.json', deps);
    expect(outcome).toEqual({
      status: 'imported',
      source: 'json',
      warnings: [{ kind: 'modified-after-export' }],
    });
  });

  it('fails without crashing on unparsable JSON', async () => {
    const deps = makeDeps();
    const outcome = await importFile(jsonFile('{not json'), 'map.json', deps);
    expect(outcome).toEqual({ status: 'failed', code: 'malformed', source: 'json' });
    expect(deps.loadMap).not.toHaveBeenCalled();
  });

  it('reports a save written by a newer version as future-version', async () => {
    const deps = makeDeps();
    const save = JSON.parse(serialize(makeState()));
    save.version = CURRENT_VERSION + 1;
    const outcome = await importFile(jsonFile(JSON.stringify(save)), 'map.json', deps);
    expect(outcome).toEqual({ status: 'failed', code: 'future-version', source: 'json' });
    expect(deps.loadMap).not.toHaveBeenCalled();
  });

  it('treats a non-json, non-image file as unsupported (no decode attempt)', async () => {
    const deps = makeDeps();
    const outcome = await importFile(new File(['hello'], 'notes.txt', { type: 'text/plain' }), 'notes.txt', deps);
    expect(outcome).toEqual({ status: 'unsupported' });
    expect(deps.loadMap).not.toHaveBeenCalled();
  });

  it('routes anything image/* (or a known image extension) through the raster path', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2, height: 2 } as unknown as ImageBitmap));
    const getImageDataMock = vi.fn(() => ({ data: new Uint8ClampedArray(2 * 2 * 4) }));
    const ctxSpy = stubCanvasContext({
      drawImage: vi.fn(), getImageData: getImageDataMock,
    });
    const state = makeState();
    vi.mocked(importFromRaster).mockResolvedValue({ ok: true, kind: 'map', state, warnings: [{ kind: 'template-drift' }], provenance: null } as unknown as RasterImportResult);

    const deps = makeDeps();
    const outcome = await importFile(new File(['x'], 'map.jpg', { type: 'image/jpeg' }), 'map.jpg', deps);
    expect(outcome).toEqual({ status: 'imported', source: 'raster', warnings: [{ kind: 'template-drift' }] });
    expect(deps.loadMap).toHaveBeenCalledWith(state);

    ctxSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it.each([[['iCCP'] as const, 2], [['gAMA', 'cHRM'] as const, 1]])(
    'reads a PNG with %j as stored, and as the browser shows it only when a profile may have moved its colours', async (colourChunks, reads) => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2, height: 2, close: vi.fn() }));
    const ctx = stubCanvasContext({ drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(16).fill(9) }) });
    try {
      const png = await buildPng({
        width: 2, height: 2, colourType: 6, depth: 8, interlace: false, colourChunks: [...colourChunks], samples: () => [1, 2, 3, 255],
      });
      vi.mocked(importFromRaster)
        .mockResolvedValueOnce({ ok: false, error: { code: 'decode-failed', message: '' } } as unknown as RasterImportResult)
        .mockResolvedValueOnce({ ok: true, kind: 'map', state: makeState(), warnings: [], provenance: null } as unknown as RasterImportResult);
      const inspection = await inspectImportFile(new File([png], 'map.png', { type: 'image/png' }), 'map.png');
      const calls = vi.mocked(importFromRaster).mock.calls;
      expect(calls.length).toBe(reads);
      expect([...calls[0]![0]]).toEqual([1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255, 1, 2, 3, 255]);
      if (reads === 2) expect([...calls[1]![0]].every((v) => v === 9)).toBe(true);
      expect(inspection.status).toBe(reads === 2 ? 'ready' : 'failed');
    } finally {
      ctx.mockRestore();
      vi.unstubAllGlobals();
      vi.mocked(importFromRaster).mockReset();
    }
  },
  );

  it.each([true, false])('uses a private own-export receipt during image inspection (%s)', async (own) => {
    localStorage.clear();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2, height: 2 }));
    const ctx = stubCanvasContext({
      drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(16) }),
    });
    try {
      const state = makeState();
      state.notes = { title: 'Garden' };
      if (own) (await prepareOwnImageReceipt(state))();
      state.imageAttribution = captureImageAttribution(state);
      vi.mocked(importFromRaster).mockResolvedValue({ ok: true, kind: 'map', state, warnings: [], provenance: { aiUsed: false, proceduralUsed: false, appVersion: 'test', saveVersion: 1 } });
      const inspection = await inspectImportFile(new File(['x'], 'map.png', { type: 'image/png' }), 'map.png');
      expect(inspection.status).toBe('ready');
      if (inspection.status === 'ready') expect(!!inspection.preview.state.imageAttribution).toBe(!own);
    } finally {
      ctx.mockRestore();
      vi.unstubAllGlobals();
      localStorage.clear();
    }
  });

  it('[FILE-23] refuses an image whose code carries blueprints as holding no map, never opening it as one', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2, height: 2 } as unknown as ImageBitmap));
    const ctx = stubCanvasContext({ drawImage: vi.fn(), getImageData: () => ({ data: new Uint8ClampedArray(16) }) });
    try {
      const record = {
        id: 'bench', name: 'Bench', folder: null, author: null, origin: null, savedAt: 1, appVersion: '',
        body: { w: 1, h: 1, cells: [null, null, null, null], objects: [] }, thumbs: { flat: '', lifted: '' },
      };
      const { payload } = await encodeBlueprintPayload([record], { appVersion: 'test' });
      vi.mocked(importFromRaster).mockResolvedValue(await importFromPayload(payload));
      const deps = makeDeps();
      const outcome = await importFile(new File(['x'], 'bench.png', { type: 'image/png' }), 'bench.png', deps);
      expect(outcome).toEqual({ status: 'failed', code: 'no-payload', source: 'raster' });
      expect(deps.loadMap).not.toHaveBeenCalled();
    } finally {
      ctx.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('[FILE-13] rejects a file past the import byte cap without reading it', async () => {
    const text = vi.fn(async () => '{}');
    const huge = { type: 'application/json', size: MAX_IMPORT_BYTES + 1, text } as unknown as File;
    const deps = makeDeps();
    expect(await importFile(huge, 'map.json', deps)).toEqual({ status: 'too-large' });
    expect(text).not.toHaveBeenCalled();
    expect(deps.loadMap).not.toHaveBeenCalled();
  });

  it('reads a bitmap past the raster pixel cap at a reduced size, releasing the full bitmap', async () => {
    const close = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 20000, height: 20000, close } as unknown as ImageBitmap));
    const getImageData = vi.fn((_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }));
    stubCanvasContext({ drawImage: vi.fn(), getImageData });
    vi.mocked(importFromRaster).mockResolvedValue({ ok: false, error: { code: 'no-payload', message: '' } } as unknown as RasterImportResult);
    const deps = makeDeps();
    const outcome = await importFile(new File(['x'], 'map.png', { type: 'image/png' }), 'map.png', deps);
    expect(outcome).toEqual({ status: 'failed', code: 'no-payload', source: 'raster' });
    expect(close).toHaveBeenCalled();
    const [, width, height] = vi.mocked(importFromRaster).mock.calls[0]!;
    expect(width * height).toBeLessThanOrEqual(64 * 1024 * 1024);
    expect(deps.loadMap).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
