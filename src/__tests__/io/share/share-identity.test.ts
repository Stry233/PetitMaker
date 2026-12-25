/**
 * Frozen share codes and saves keep their maps: each opens as its pinned canonical digest, which moves
 * only with a documented change to how a map reads (an item standing at a changed footprint, a retired
 * item read as its replacement). A catalog change updates only the catalog signature on re-export;
 * every other payload byte stays fixed. A code whose map the current rules repair opens repaired, and
 * one holding a retired item opens with its replacement; the re-export of either opens as that map.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import pinned from '../../fixtures/share/share-identity.json';
import {
  SAVE_FIXTURES, SHARE_META, canonicalSha, decodeMapPayload, encodeMapPayload, hex, importPayload, loadSaveFixture,
} from '../../_support/share-identity';
import { templateHash } from '../../../io/save/canonical';
import { __setMixFrame } from '../../../io/share/codec/payload';
import { catalogHash } from '../../../io/save/records/catalog-signature';
import { serialize } from '../../../io/save/json-codec';
import { deserialize } from '../../_support/save-file';
import { importDriftWarnings } from '../../../io/share/validate';
import { MAP_LIST } from '../../../config/maps';
import { setToastPresenter } from '../../../platform/channels/toast-bus';
import { RETIRED_CATALOG_IDS } from '../../../config/catalog/retired-ids';

/** `opened`: the save file's map once its automatic repair has landed, where that differs from
 *  the map its share code was written from. */
interface PinnedCase { payload: string; canonical: string; templateId: string; opened?: string }
const CASES = Object.entries(pinned.cases as Record<string, PinnedCase>);
const CURRENT_CATALOG_HASH = 1020305887;

beforeAll(() => setToastPresenter(() => {}));

describe('recorded identities', () => {
  it('signs the catalog as it stands', () => {
    expect(catalogHash()).toBe(CURRENT_CATALOG_HASH);
  });

  it.each(MAP_LIST.map((t) => [t.id, t] as const))('signs built-in planet %s as it always has', (id, t) => {
    expect(templateHash(t)).toBe((pinned.templateHashes as Record<string, number>)[id]);
  });
});

describe('a recorded share code', () => {
  it.each(CASES)('%s preserves its map and updates only the catalog signature on re-export', async (_name, c) => {
    const bytes = Uint8Array.from(Buffer.from(c.payload, 'base64'));
    const dec = await decodeMapPayload(bytes);
    const { state, repaired } = importPayload(dec);
    expect(state.template.id).toBe(c.templateId);
    expect(dec.catalogHash).toBe(pinned.catalogHash);
    expect(importDriftWarnings(state.template, dec)).toEqual([{ kind: 'catalog-drift' }]);
    expect(await canonicalSha(state)).toBe(c.canonical);
    expect(await canonicalSha(deserialize(serialize(state), state.template))).toBe(c.canonical);
    // The code as written today opens as the same map; the byte comparison below holds the earlier
    // frames, which the writer still writes for a map frame 10 refuses.
    const current = importPayload(await decodeMapPayload(await encodeMapPayload(state, null, SHARE_META)));
    expect(await canonicalSha(current.state)).toBe(c.canonical);
    __setMixFrame(false);
    const exported = await encodeMapPayload(state, null, SHARE_META).finally(() => __setMixFrame(true));
    expect(importDriftWarnings(state.template, await decodeMapPayload(exported))).toEqual([]);
    // A code whose map the current rules repair re-exports the repaired map, which opens unchanged; a
    // code holding a retired item re-exports its replacement, at another index of the share order.
    if (repaired || dec.canonical.objects.some((o) => Object.hasOwn(RETIRED_CATALOG_IDS, o.catalogId))) {
      const again = importPayload(await decodeMapPayload(exported));
      expect(again.repaired).toBe(false);
      expect(await canonicalSha(again.state)).toBe(c.canonical);
      return;
    }
    // Five header bytes precede the length-prefixed template id and its four-byte signature.
    const signatureOffset = 10 + bytes[5]!;
    const expected = bytes.slice();
    expect(new DataView(expected.buffer).getUint32(signatureOffset, true)).toBe(pinned.catalogHash);
    new DataView(expected.buffer).setUint32(signatureOffset, CURRENT_CATALOG_HASH, true);
    expect(hex(exported)).toBe(hex(expected));
  });
});

describe('a retired item', () => {
  // Generated planets placed the small trading rack while it was filed with the houses.
  it('opens the small trading rack a recorded code holds as the medium one in its place, and keeps it through a save', async () => {
    const racks = (objects: readonly { catalogId: string; x?: number; y?: number; position?: { x: number; y: number } }[], id: string) =>
      objects.filter((o) => o.catalogId === id).map((o) => o.position ?? { x: o.x!, y: o.y! }).sort((a, b) => a.x - b.x || a.y - b.y);
    const generated = CASES.filter(([name]) => name.endsWith('/designed-4'));
    expect(generated.length).toBeGreaterThan(0);
    for (const [name, c] of generated) {
      const dec = await decodeMapPayload(Uint8Array.from(Buffer.from(c.payload, 'base64')));
      const coded = racks(dec.canonical.objects, 'building-stall');
      expect(coded.length, name).toBeGreaterThan(0);
      const { state } = importPayload(dec);
      expect(racks([...state.objects.values()], 'other-medium-trading-rack'), name).toEqual(coded);
      expect(racks([...deserialize(serialize(state), state.template).objects.values()], 'other-medium-trading-rack'), name).toEqual(coded);
    }
  });
});

describe('a save fixture', () => {
  it.each(SAVE_FIXTURES)('%s loads to the map it always has', async (name) => {
    const pin = (pinned.cases as Record<string, PinnedCase>)[`save/${name}`]!;
    expect(await canonicalSha(loadSaveFixture(name))).toBe(pin.opened ?? pin.canonical);
  });
});
