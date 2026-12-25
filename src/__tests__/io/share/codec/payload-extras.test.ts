/**
 * The optional records after a map payload's frame (`payload-extras.ts`), which carry design notes:
 * a payload without them is its frame alone, a reader that takes no extras reads the frame as it
 * always did, and nothing a hostile writer puts there costs the map or throws anything but a refusal.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { getMapTemplate } from '../../../../config/maps';
import type { DesignNotes } from '../../../../core/model/design-notes';
import { createGridState } from '../../../../core/model/planet/template';
import type { GridState } from '../../../../core/model/types';
import { ImportError } from '../../../../io/save/admission/import-error';
import { canonicalBytes } from '../../../../io/save/canonical';
import { buildShareCode, importFromPayload, importFromRaster } from '../../../../io/share';
import { designNotesRecord } from '../../../../io/share/codec/design-notes-record';
import { decodeMapPayload, encodeMapPayload, __setMixFrame, type DecodedMapPayload } from '../../../../io/share/codec/payload';
import { EXTRA_DESIGN_NOTES, splitExtras, withExtras } from '../../../../io/share/codec/payload-extras';
import { CompressionMethod, deflate } from '../../../../io/share/codec/zlib';
import { fitNotesLast } from '../../../../io/share/notes-last';
import { withDesignNotes } from '../../../../io/export/exportable';
import { exportable } from '../../../_support/exportable';
import { corpusCases, handEditedCase } from '../corpus';

const META = { appVersion: 'test', saveVersion: 3, createdAt: '2026-01-01T00:00:00.000Z' };
const NOTES: DesignNotes = { jobs: [
  { order: '在选区里建一个带喷泉的小公园。', summary: '公园建好了：\n- 中间是喷泉\n- 南边留了入口' },
  { order: 'Lay a path to the south gate.', summary: 'The path is laid: packed earth, two cells wide.' },
] };

const noted = (state: GridState, notes: DesignNotes = NOTES): GridState => ({ ...state, designNotes: notes });
const mapOf = async (payload: Uint8Array): Promise<string> => Buffer.from(canonicalBytes((await decodeMapPayload(payload)).canonical)).toString('base64');
const deflated = (bytes: Uint8Array): Promise<Uint8Array> => deflate(bytes, CompressionMethod.DeflateRaw);

/** `body` with the footer a writer gives `records` bytes long of it, whatever those bytes hold. */
function sealed(body: Uint8Array, records: number, wrong = false): Uint8Array {
  const hash = createHash('sha256').update(body).digest().subarray(0, 8);
  if (wrong) hash[0]! ^= 1;
  return Uint8Array.from([...body, records & 0xff, records >>> 8, ...hash, 0x58, 0x52]);
}

/** A map's plain payload and, after it, the padding and `records` under a true footer. */
async function withRecords(state: GridState, records: Uint8Array): Promise<{ plain: Uint8Array; payload: Uint8Array }> {
  const plain = await encodeMapPayload(state, null, META);
  // The padding of a payload this build wrote with one record, which is the frame's reach.
  const written = await encodeMapPayload(noted(state), null, META);
  const { frame } = await splitExtras(written);
  return { plain, payload: sealed(Uint8Array.from([...frame, ...records]), records.length) };
}

const record = (id: number, bytes: Uint8Array): Uint8Array => Uint8Array.from([id, bytes.length & 0xff, bytes.length >>> 8, ...bytes]);

afterEach(() => __setMixFrame(true));

describe('a map payload and its optional records', () => {
  it('a payload without design notes is its frame alone, and one with them begins with that frame byte for byte', async () => {
    for (const mix of [true, false]) {
      __setMixFrame(mix);
      for (const { name, state } of await corpusCases()) {
        const plain = await encodeMapPayload(state, null, META);
        const carried = await encodeMapPayload(noted(state), null, META);
        expect((await splitExtras(plain)).frame, name).toBe(plain);
        expect((await splitExtras(carried)).records.has(EXTRA_DESIGN_NOTES), name).toBe(true);
        expect(Buffer.from(carried.subarray(0, plain.length)).equals(Buffer.from(plain)), name).toBe(true);
        const read = await decodeMapPayload(carried);
        expect(read.designNotes, name).toEqual(NOTES);
        expect(Buffer.from(canonicalBytes(read.canonical)).toString('base64'), name).toBe(await mapOf(plain));
      }
    }
  });

  it('a reader that takes no extras reads the same map, whatever bytes stand after the frame\'s padding', async () => {
    for (const mix of [true, false]) {
      __setMixFrame(mix);
      for (const { name, state } of await corpusCases()) {
        const plain = await encodeMapPayload(state, null, META);
        const carried = await encodeMapPayload(noted(state), null, META);
        // A footer whose hash is wrong is no extras, so the whole payload is read as the frame: what a reader without this layer does.
        const unread = carried.slice();
        unread[unread.length - 3]! ^= 0xff;
        expect((await splitExtras(unread)).frame, name).toBe(unread);
        expect(await mapOf(unread), name).toBe(await mapOf(plain));
        const { frame } = await splitExtras(carried);
        const loud = Uint8Array.from([...frame, ...new Uint8Array(96).fill(0xff)]);
        expect(await mapOf(loud), name).toBe(await mapOf(plain));
        expect((await decodeMapPayload(loud)).designNotes, name).toBeUndefined();
      }
    }
  });

  it('skips a record it does not know and takes the first of an id that stands twice', async () => {
    const state = handEditedCase();
    const first = await deflated(designNotesRecord(NOTES));
    const second = await deflated(designNotesRecord({ jobs: [{ order: 'another', summary: 'record' }] }));
    const { plain, payload } = await withRecords(state, Uint8Array.from([
      ...record(200, Uint8Array.of(1, 2, 3)), ...record(EXTRA_DESIGN_NOTES, first), ...record(77, new Uint8Array(0)), ...record(EXTRA_DESIGN_NOTES, second),
    ]));
    const read = await decodeMapPayload(payload);
    expect(read.designNotes).toEqual(NOTES);
    expect(await mapOf(payload)).toBe(await mapOf(plain));
    expect([...(await splitExtras(payload)).records.keys()].sort((a, b) => a - b)).toEqual([EXTRA_DESIGN_NOTES, 77, 200]);
  });

  it('opens the map without notes for every hostile set of records, and throws nothing', async () => {
    const state = handEditedCase();
    const good = await deflated(designNotesRecord(NOTES));
    const hostile: [string, Uint8Array][] = [
      ['a length past the records\' end', Uint8Array.from([EXTRA_DESIGN_NOTES, 0xff, 0xff, ...good])],
      ['a record cut inside its head', Uint8Array.from([EXTRA_DESIGN_NOTES, 4])],
      ['bytes that are no deflate stream', record(EXTRA_DESIGN_NOTES, new Uint8Array(40).fill(0xa5))],
      ['notes that inflate past their bound', record(EXTRA_DESIGN_NOTES, await deflated(new Uint8Array(9000).fill(0x61)))],
      ['notes that inflate past their ratio', record(EXTRA_DESIGN_NOTES, await deflated(new Uint8Array(4 * 1024 * 1024)))],
      ['an empty notes record', record(EXTRA_DESIGN_NOTES, new Uint8Array(0))],
    ];
    for (const [what, records] of hostile) {
      const { plain, payload } = await withRecords(state, records);
      const read = await decodeMapPayload(payload);
      expect(read.designNotes, what).toBeUndefined();
      expect(Buffer.from(canonicalBytes(read.canonical)).toString('base64'), what).toBe(await mapOf(plain));
      expect(await importFromPayload(payload), what).toMatchObject({ ok: true, kind: 'map' });
    }
  });

  it('takes a footer that is cut, lies about its length or carries a wrong hash for no extras', async () => {
    const state = handEditedCase();
    const plain = await encodeMapPayload(state, null, META);
    const carried = await encodeMapPayload(noted(state), null, META);
    const { frame } = await splitExtras(carried);
    const cases: [string, Uint8Array][] = [
      ['a footer cut by a byte', carried.subarray(0, carried.length - 1)],
      ['a footer cut to its magic', Uint8Array.from([...frame, 0x58, 0x52])],
      ['a wrong hash', sealed(carried.subarray(0, carried.length - 12), carried.length - 12 - frame.length, true)],
      ['a length that reaches into the frame\'s first bytes', sealed(carried.subarray(0, carried.length - 12), carried.length - 12 - 2)],
      ['a length longer than the payload', sealed(carried.subarray(0, carried.length - 12), 0xffff)],
    ];
    for (const [what, payload] of cases) {
      const outcome: DecodedMapPayload | Error = await decodeMapPayload(payload).then((read) => read, (error: Error) => error);
      if (outcome instanceof Error) {
        // A refusal is clean: the reader's own error, never a fault.
        expect(outcome, what).toBeInstanceOf(ImportError);
        continue;
      }
      expect(outcome.designNotes, what).toBeUndefined();
      expect(Buffer.from(canonicalBytes(outcome.canonical)).toString('base64'), what).toBe(await mapOf(plain));
    }
  });

  it('refuses records that outgrow their length fields as it writes', async () => {
    const frame = await encodeMapPayload(handEditedCase(), null, META);
    await expect(withExtras(frame, frame.length, [[1, new Uint8Array(0x10000)]])).rejects.toThrow();
    await expect(withExtras(frame, frame.length, [[1, new Uint8Array(0x9000)], [2, new Uint8Array(0x9000)]])).rejects.toThrow();
    expect(await withExtras(frame, frame.length, [])).toBe(frame);
  });
});

describe('what is left out where a code or a link cannot hold everything', () => {
  /** Design notes of four jobs whose text deflates little. */
  const LONG: DesignNotes = { jobs: Array.from({ length: 4 }, (_, job) => ({
    order: `order ${job}`,
    summary: Array.from({ length: 220 }, (_, i) => ((i * 2654435761 + job * 40503) >>> 7).toString(36)).join(' ').slice(0, 480),
  })) };
  /** A page so tall that only the largest modules of the one ribbon keep their line: a code of at most 446 bytes. */
  const TALL = { width: 1600, rest: 6000 };

  it('fits the map whole, else without its design notes, else without its title and description too', async () => {
    const state = withDesignNotes(exportable({ ...createGridState(getMapTemplate('hexia')), notes: { title: 'T' } }), NOTES);
    const fits = (rule: (of: GridState) => boolean) =>
      fitNotesLast(state, async (of) => (rule(of) ? [of.designNotes !== undefined, of.notes !== undefined] : null));
    expect(await fits(() => true)).toEqual({ fitted: [true, true], notesOmitted: false, designNotesOmitted: false });
    expect(await fits((of) => !of.designNotes)).toEqual({ fitted: [false, true], notesOmitted: false, designNotesOmitted: true });
    expect(await fits((of) => !of.designNotes && !of.notes)).toEqual({ fitted: [false, false], notesOmitted: true, designNotesOmitted: true });
    expect(await fits(() => false)).toEqual({ fitted: null, notesOmitted: true, designNotesOmitted: true });
  });

  it('a code too small for the design notes leaves them out, says so, and opens as the map with its title', async () => {
    const state = withDesignNotes(exportable({ ...createGridState(getMapTemplate('hexia')), notes: { title: 'Pond' } }), LONG);
    const code = await buildShareCode(state, null, META, 1600, TALL);
    expect(code).toMatchObject({ designNotesOmitted: true, notesOmitted: false });
    const opened = await importFromRaster(code!.rgba, code!.width, code!.height);
    if (!opened.ok || opened.kind !== 'map') throw new Error('the code did not open as a map');
    expect(opened.state.designNotes).toBeUndefined();
    expect(opened.state.notes).toEqual({ title: 'Pond' });
  });

  it('a code too small for the title and description as well leaves both out and still opens as the map', async () => {
    const description = Array.from({ length: 200 }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20000))).join('');
    const state = withDesignNotes(exportable({ ...createGridState(getMapTemplate('hexia')), notes: { title: 'Pond', description } }), LONG);
    const code = await buildShareCode(state, null, META, 1600, TALL);
    expect(code).toMatchObject({ designNotesOmitted: true, notesOmitted: true });
    const opened = await importFromRaster(code!.rgba, code!.width, code!.height);
    if (!opened.ok || opened.kind !== 'map') throw new Error('the code did not open as a map');
    expect(opened.state.designNotes).toBeUndefined();
    expect(opened.state.notes).toBeUndefined();
  });

  it('a code with room carries the notes and says nothing was left out', async () => {
    const state = withDesignNotes(exportable({ ...createGridState(getMapTemplate('hexia')), notes: { title: 'Pond' } }), LONG);
    const code = await buildShareCode(state, null, META, 1600, { width: 1600, rest: 1404 });
    expect(code).toMatchObject({ designNotesOmitted: false, notesOmitted: false });
    const opened = await importFromRaster(code!.rgba, code!.width, code!.height);
    expect(opened.ok && opened.kind === 'map' && opened.state.designNotes?.jobs.length).toBe(4);
  });
});
