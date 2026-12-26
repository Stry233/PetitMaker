import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { MAP_CHECK_DATA, NSFW_MODEL, ocrEngineUrls } from '../../../../pipelines/moderation/map/assets';
import { OCR_CORE_SOURCES } from '../../../../pipelines/moderation/map/ocr-core';
import { posix, walkFiles } from '../../../_support/source-graph';

const FOLDER = resolve(__dirname, '../../../../../public/moderation');

const files = (dir: string): string[] => walkFiles(dir, { accept: /./ }).map((path) => posix(relative(FOLDER, path)));

describe('the map check data', () => {
  it('names every model and OCR file in the moderation folder, so the prefetch misses none', () => {
    const shipped = files(FOLDER).filter((file) => file !== 'provenance.json').sort();
    expect([...MAP_CHECK_DATA].sort()).toEqual(shipped);
  });

  it('lists the weights the model manifest names', () => {
    const manifest = JSON.parse(readFileSync(join(FOLDER, NSFW_MODEL), 'utf8')) as { weightsManifest: { paths: string[] }[] };
    const weights = manifest.weightsManifest.flatMap((group) => group.paths).map((path) => `nsfw/${path}`);
    for (const path of weights) expect(MAP_CHECK_DATA).toContain(path);
  });
});

describe('the OCR engine files', () => {
  const modules = resolve(__dirname, '../../../../../node_modules');

  it.each([true, false])('keeps the binary the loader asks for beside the worker, under that name (SIMD %s)', (simd) => {
    const { worker, core, binary } = ocrEngineUrls('https://app.example/moderation/abc/', simd);
    const folder = (url: string) => url.slice(0, url.lastIndexOf('/') + 1);
    expect(folder(binary)).toBe(folder(worker));
    const name = (url: string) => url.slice(url.lastIndexOf('/') + 1);
    const loader = readFileSync(join(modules, OCR_CORE_SOURCES[name(core)]!), 'utf8');
    expect(loader).toContain(`"${name(binary)}"`);
    for (const url of [worker, core, binary]) expect(OCR_CORE_SOURCES[name(url)]).toBeDefined();
  });
});
