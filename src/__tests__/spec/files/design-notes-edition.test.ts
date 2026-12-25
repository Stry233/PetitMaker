/**
 * Design notes in an edition without the assistant: a file, a code or a link that brings them opens as
 * the same map and keeps none of them.
 */
import { describe, expect, vi } from 'vitest';
import { spec } from '../../_support/spec';
import { exportable } from '../../_support/exportable';
import type { DesignNotes } from '../../../core/model/design-notes';
import { withDesignNotes } from '../../../io/export/exportable';
import { inspectMapLink, readMapSave } from '../../../io/import/file';
import { CURRENT_VERSION } from '../../../io/save/format';
import { carrying, serializeWithSections } from '../../../io/save/sections';
import { buildShareCode, importFromRaster, mapLinkCode, mapSiteLinkFor } from '../../../io/share';
import { builtMap, seen } from './_files';

vi.mock('../../../platform/build/edition', async (original) => ({ ...await original<typeof import('../../../platform/build/edition')>(), SUPPORTS_ASSISTANT: false }));

const META = { appVersion: 'test', saveVersion: CURRENT_VERSION, createdAt: '2026-01-01T00:00:00.000Z' };
const SITE = 'https://petitmaker.example';
const NOTES: DesignNotes = { jobs: [{ order: 'A pond under the hill, with a fall into it.', summary: 'The pond is dug and the fall runs into it.' }] };

describe('design notes in an edition without the assistant', () => {
  spec('FILE-71', 'a map file that brings them opens as the same map and keeps none', () => {
    const w = builtMap();
    const file = JSON.parse(serializeWithSections(exportable(w.state), { carry: carrying('annotations'), pretty: false })) as { designNotes?: unknown; manifest?: unknown };
    file.designNotes = NOTES;
    delete file.manifest;
    const opened = readMapSave(JSON.stringify(file)).loaded.state;
    expect(opened.designNotes).toBeUndefined();
    expect(seen(opened)).toBe(seen(w.state));
  });

  spec('FILE-71', 'a share picture\'s code and a map link that bring them open as the same map and keep none', async () => {
    const w = builtMap();
    const noted = withDesignNotes(exportable(w.state), NOTES);
    const plain = await buildShareCode(exportable(w.state), null, META, 1600);
    const code = await buildShareCode(noted, null, META, 1600);
    // The code holds the notes: it is longer than the same map's code without them.
    expect(code!.payloadLen).toBeGreaterThan(plain!.payloadLen);
    const fromCode = await importFromRaster(code!.rgba, code!.width, code!.height);
    if (!fromCode.ok || fromCode.kind !== 'map') throw new Error('the code did not open as a map');
    expect(fromCode.state.designNotes).toBeUndefined();
    expect(seen(fromCode.state)).toBe(seen(w.state));
    const link = new URL((await mapSiteLinkFor(SITE, noted, null, META))!);
    const fromLink = await inspectMapLink(mapLinkCode(link.search, link.hash)!);
    if (fromLink.status !== 'ready') throw new Error(`link refused: ${fromLink.status}`);
    expect(fromLink.preview.state.designNotes).toBeUndefined();
    expect(seen(fromLink.preview.state)).toBe(seen(w.state));
  });
});
