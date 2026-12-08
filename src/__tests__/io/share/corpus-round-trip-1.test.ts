/** Part 1 of 4 of the share corpus: every corpus map survives the full composed-PNG round trip
 *  exactly, from `buildShareCode` through a PNG to `importFromRaster`. */
import { expect, it } from 'vitest';
import { buildShareCode, importFromRaster } from '../../../io/share';
import { canonicalBytes, canonicalize } from '../../../io/save/canonical';
import { decodePng, encodePng } from '../../_support/png-raster';
import { exportable } from '../../_support/exportable';
import { shardOf } from '../../_support/shard';
import { corpusCases } from './corpus';
import { META, inComposition } from './composed-png';

const cases = shardOf(await corpusCases(), 1, 4).map((c) => [c.name, c.state] as const);

it.each(cases)('%s survives the composed-PNG round trip exactly', async (_name, state) => {
  const code = await buildShareCode(exportable(state), null, META, 1600);
  expect(code).not.toBeNull();
  const comp = inComposition(code!);
  const decoded = await decodePng(await encodePng({ width: comp.width, height: comp.height, data: comp.rgba }));
  const result = await importFromRaster(decoded.data, decoded.width, decoded.height);
  expect(result.ok).toBe(true);
  if (!result.ok || result.kind !== 'map') return;
  expect(result.warnings).toEqual([]);
  expect(canonicalBytes(canonicalize(result.state))).toEqual(canonicalBytes(canonicalize(state)));
});
