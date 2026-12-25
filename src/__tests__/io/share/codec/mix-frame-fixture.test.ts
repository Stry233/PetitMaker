/** The frozen frame 10 codes (`fixtures/share/map-frame-10.json`) open as they were recorded: a change to
 *  a decision site, a context, a table, a rate, a text sample or the field order of frame 10 reads them as
 *  damaged or as other content, and fails here. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import fixture from '../../../fixtures/share/map-frame-10.json';
import { decodeMapPayload } from '../../../../io/share/codec/payload';
import { importFromPayload } from '../../../../io/share';

/** What a code opens as, as the fixture's writer digests it. */
async function reading(bytes: Uint8Array): Promise<{ digest: string; objects: number }> {
  const { canonical, provenance, generation, annotations, notes, footprints, templateHash, catalogHash } = await decodeMapPayload(bytes);
  const text = JSON.stringify({
    canonical, provenance, generation: generation ?? null, annotations: annotations ?? null, notes: notes ?? null,
    footprints: footprints ?? null, templateHash, catalogHash,
  });
  return { digest: createHash('sha256').update(text).digest('hex'), objects: canonical.objects.length };
}

describe('frozen frame 10 codes', () => {
  it.each(Object.entries(fixture.cases))('%s opens as recorded', async (_name, recorded) => {
    const bytes = Uint8Array.from(Buffer.from(recorded.payload, 'base64'));
    expect(bytes[2]).toBe(fixture.frame);
    expect(bytes.length).toBe(recorded.bytes);
    expect(await reading(bytes)).toEqual({ digest: recorded.reading, objects: recorded.objects });
    expect(await importFromPayload(bytes)).toMatchObject({ ok: true, kind: 'map' });
  });
});
