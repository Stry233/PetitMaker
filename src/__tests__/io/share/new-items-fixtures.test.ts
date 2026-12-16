/**
 * Frozen saves and share codes holding items that sit far past the share order's first indices: a rug
 * with a sofa on it, a table with items on its top, decorations on half cells and items on water. Each
 * opens as the map it was written from, every object as the item it was where it stood, and comes back
 * unchanged through both formats again. The fixtures were written once and are never regenerated; a
 * new case is a new entry.
 */
import { describe, expect, it } from 'vitest';
import frozen from '../../fixtures/share/new-items.json';
import { canonicalSha, decodeMapPayload, encodeMapPayload, importPayload, SHARE_META } from '../../_support/share-identity';
import { openSave } from '../../../io/save/open-save';
import { serialize } from '../../../io/save/json-codec';
import { getMapTemplate } from '../../../config/maps';
import { objectElevation } from '../../../state/objects/object-geometry';
import { tableUnder } from '../../../state/objects/table-top';
import type { GridState } from '../../../core/model/types';

interface Standing { item: string; x: number; y: number; rotation: number; elevation: number; table: string | null }
interface FrozenCase { templateId: string; save: unknown; payload: string; canonical: string; standing: Standing[] }
const CASES = Object.entries(frozen.cases as Record<string, FrozenCase>);

/** Each placed object as a person reads it: its item, where it stands, and the table it stands on. */
function standing(state: GridState): Standing[] {
  return [...state.objects.values()].filter((o) => !o.locked)
    .map((o) => ({
      item: o.catalogId, x: o.position.x, y: o.position.y, rotation: o.rotation,
      elevation: objectElevation(state, o), table: tableUnder(state, o)?.obj.catalogId ?? null,
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x || a.item.localeCompare(b.item));
}

const openFrozenSave = (c: FrozenCase): GridState => openSave(JSON.stringify(c.save), getMapTemplate(c.templateId));
const openFrozenCode = async (payload: Uint8Array): Promise<GridState> => importPayload(await decodeMapPayload(payload)).state;

describe('a frozen file holding new items', () => {
  it('covers each kind of item the share order gained late', () => {
    expect(CASES.map(([name]) => name).sort()).toEqual(['half-cell-decoration', 'rug-with-sofa', 'table-with-items', 'water-item']);
    expect(CASES.find(([name]) => name === 'table-with-items')![1].standing.filter((o) => o.table !== null)).toHaveLength(2);
  });

  it.each(CASES)('%s opens from its save as the map it was written from', async (_name, c) => {
    const state = openFrozenSave(c);
    expect(standing(state)).toEqual(c.standing);
    expect(await canonicalSha(state)).toBe(c.canonical);
  });

  it.each(CASES)('%s opens from its share code as the map it was written from', async (_name, c) => {
    const state = await openFrozenCode(Uint8Array.from(Buffer.from(c.payload, 'base64')));
    expect(state.template.id).toBe(c.templateId);
    expect(standing(state)).toEqual(c.standing);
    expect(await canonicalSha(state)).toBe(c.canonical);
  });

  it.each(CASES)('%s comes back unchanged through a save and a share code written now', async (_name, c) => {
    const state = openFrozenSave(c);
    const saved = openSave(serialize(state), state.template);
    expect(standing(saved)).toEqual(c.standing);
    expect(await canonicalSha(saved)).toBe(c.canonical);
    const shared = await openFrozenCode(await encodeMapPayload(state, null, SHARE_META));
    expect(standing(shared)).toEqual(c.standing);
    expect(await canonicalSha(shared)).toBe(c.canonical);
  });
});
