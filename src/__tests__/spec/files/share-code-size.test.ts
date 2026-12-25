/** FILE-50: a map takes about half the room in a share code, in a picture and in a link alike. */
import { afterEach, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { spec } from '../../_support/spec';
import { exportable } from '../../_support/exportable';
import { readMapSave } from '../../../io/import/file';
import { canonicalBytes, canonicalize } from '../../../io/save/canonical';
import { importFromPayload, mapLinkCode, mapLinkFor } from '../../../io/share';
import { decodeMapLinkCode } from '../../../io/share/link';
import { decodeMapPayload, encodeMapPayload, __setMixFrame } from '../../../io/share/codec/payload';
import { createGridState } from '../../../core/model/planet/template';
import { getMapTemplate } from '../../../config/maps';
import type { GridState } from '../../../core/model/types';

const META = { appVersion: '2.5.900', saveVersion: 3, createdAt: '2026-12-22T00:00:00.000Z' };
const RELEASED = join(__dirname, '..', '..', 'fixtures', 'compat', '2.5.860');
const released = (file: string): GridState => readMapSave(gunzipSync(readFileSync(join(RELEASED, file))).toString('utf8')).loaded.state;

/** The code as releases up to 2.5 wrote it. */
async function before(state: GridState): Promise<Uint8Array> {
  __setMixFrame(false);
  return encodeMapPayload(state, null, META).finally(() => __setMixFrame(true));
}

afterEach(() => __setMixFrame(true));

spec('FILE-50', 'a generated planet takes well under two thirds of the code it took, and opens exactly', async () => {
  for (const file of ['hexia-designed-13-r70.json-min.json.gz', 'tafa-designed-11-r0.json-min.json.gz']) {
    const state = released(file);
    const code = await encodeMapPayload(state, null, META);
    expect(code.length, file).toBeLessThan((await before(state)).length * 0.66);
    expect(canonicalBytes((await decodeMapPayload(code)).canonical)).toEqual(canonicalBytes(canonicalize(state)));
  }
});

spec('FILE-50', 'an empty planet takes 40 bytes', async () => {
  expect((await encodeMapPayload(createGridState(getMapTemplate('hexia')), null, META)).length).toBeLessThanOrEqual(40);
});

spec('FILE-50', 'a map link carries the same code, shorter by as much, and opens as the map', async () => {
  const state = released('hexia-designed-13-r70.json-min.json.gz');
  const path = await mapLinkFor('/toy', exportable(state), null, META);
  expect(path).not.toBeNull();
  const bytes = decodeMapLinkCode(mapLinkCode(path!.slice(path!.indexOf('?')))!);
  expect(bytes).toEqual(await encodeMapPayload(exportable(state), null, META));
  expect(path!.length).toBeLessThan(((await before(state)).length * 4) / 3 * 0.66);
  const opened = await importFromPayload(bytes!);
  expect(opened).toMatchObject({ ok: true, kind: 'map' });
  if (opened.ok && opened.kind === 'map') expect(canonicalBytes(canonicalize(opened.state))).toEqual(canonicalBytes(canonicalize(state)));
});
