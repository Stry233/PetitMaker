/** The frozen payloads that carry design notes after their frame (`fixtures/share/payload-extras.json`)
 *  open as they were recorded, notes and all: a change to the optional records' layout, to their footer,
 *  to the padding a frame is given or to the notes' record reads them without their notes or as other
 *  content, and fails here. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import fixture from '../../../fixtures/share/payload-extras.json';
import { decodeMapPayload } from '../../../../io/share/codec/payload';
import { importFromPayload } from '../../../../io/share';

/** What a payload opens as, as the fixture's writer digests it. */
async function reading(bytes: Uint8Array): Promise<{ digest: string; objects: number; jobs: number }> {
  const { canonical, provenance, generation, annotations, notes, footprints, designNotes, templateHash, catalogHash } = await decodeMapPayload(bytes);
  const text = JSON.stringify({
    canonical, provenance, generation: generation ?? null, annotations: annotations ?? null, notes: notes ?? null,
    footprints: footprints ?? null, designNotes: designNotes ?? null, templateHash, catalogHash,
  });
  return { digest: createHash('sha256').update(text).digest('hex'), objects: canonical.objects.length, jobs: designNotes?.jobs.length ?? 0 };
}

describe('frozen payloads with design notes', () => {
  it.each(Object.entries(fixture.cases))('%s opens as recorded, with its design notes', async (_name, recorded) => {
    const bytes = Uint8Array.from(Buffer.from(recorded.payload, 'base64'));
    expect(bytes[2]).toBe(recorded.frame);
    expect(bytes.length).toBe(recorded.bytes);
    expect(await reading(bytes)).toEqual({ digest: recorded.reading, objects: recorded.objects, jobs: recorded.jobs });
    const opened = await importFromPayload(bytes);
    expect(opened).toMatchObject({ ok: true, kind: 'map' });
    expect(opened.ok && opened.kind === 'map' && opened.state.designNotes?.jobs.length).toBe(recorded.jobs);
  });
});
