// @vitest-environment jsdom
/**
 * The blueprint files already in players' hands. `fixtures/blueprint-files/released.json.gz` holds
 * one set of blueprints as every build that could export a blueprint file wrote it before files
 * carried a manifest, each file written by that build's own code in every variant its export offered,
 * with what the reader read from it then; `manifest.json.gz` holds the same from the writer that
 * ended a file with its manifest in the earlier shapes.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { translateFor } from '../../../i18n/context';
import { decodeBlueprints, type BlueprintRecord } from '../../../io/blueprint';
import { readBlueprintFile } from '../../../editor/editing/blueprint';
import { routeImport } from '../../../editor/session/import-flow';
import { blueprintEditor } from '../blueprints/_blueprints';

interface Reading { records: BlueprintRecord[]; unfiled: string; integrity?: string }
interface Fixture {
  writers: { name: string; published: boolean; files: Record<string, { text: string; reading: Reading | { error: string } }> }[];
}

const fixture = <T,>(name: string): T => JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '..', '..', 'fixtures', 'blueprint-files', name))).toString('utf8')) as T;
const released = fixture<Fixture>('released.json.gz');
const sinceManifest = fixture<Fixture>('manifest.json.gz');

const editor = blueprintEditor();
const ROUTING = { map: 'read', planet: 'card', video: 'card', unknown: 'read' } as const;
/** A reading as a fixture holds one: what JSON keeps of it. */
const asJson = (v: unknown): unknown => JSON.parse(JSON.stringify(v));
const read = (text: string): Reading => {
  const file = decodeBlueprints(text);
  if ('error' in file) throw new Error(file.error);
  return file;
};

describe('blueprint files written before files carried a manifest', () => {
  it('holds every published release that exported blueprint files, the version 1 writer and the last writer before the manifest', () => {
    expect(released.writers.map((w) => w.name)).toEqual(['version-1', '2.1.1178', '2.1.1185', '2.2.1053', '2.2.1219', '2.3.568', '2.3.584', '2.3.622', 'before-manifest']);
    expect(released.writers.filter((w) => !w.published).map((w) => w.name)).toEqual(['version-1', 'before-manifest']);
  });

  const files = released.writers.flatMap((w) => Object.entries(w.files).map(([variant, file]) => [w.name, variant, file] as const));

  it.each(files)('[FILE-09] the file %s wrote (%s) opens to the same blueprints as before, with no warning', (_writer, _variant, file) => {
    expect(JSON.parse(file.text).manifest).toBeUndefined();
    expect('error' in file.reading).toBe(false);
    expect(asJson(read(file.text))).toEqual({ ...file.reading, integrity: 'absent' });
    const received = readBlueprintFile(file.text);
    expect('refusal' in received ? received.refusal : received.warnings).toEqual([]);
  });

  it.each(released.writers.map((w) => [w.name, Object.values(w.files)[0]!] as const))('[FILE-06] dropping a file %s wrote says only how many blueprints it added', async (_writer, file) => {
    const count = (file.reading as Reading).records.length;
    await routeImport(new File([file.text], 'plots.blueprint.json', { type: 'application/json' }), 'plots.blueprint.json', ROUTING);
    expect(editor.toasts()).toEqual([translateFor('en', 'blueprint.imported', { n: count })]);
    expect(editor.lib().records()).toHaveLength(count);
  });
});

describe('blueprint files written with a manifest in the earlier shapes', () => {
  const files = sinceManifest.writers.flatMap((w) => Object.entries(w.files).map(([variant, file]) => [w.name, variant, file] as const));

  it.each(files)('[FILE-09] the file %s wrote (%s) opens to the same blueprints as before, its integrity code still matching', (_writer, _variant, file) => {
    expect((file.reading as Reading).integrity).toBe('ok');
    expect(asJson(read(file.text))).toEqual(file.reading);
    const received = readBlueprintFile(file.text);
    expect('refusal' in received ? received.refusal : received.warnings).toEqual([]);
  });

  it('[FILE-06] dropping such a file says only how many blueprints it added', async () => {
    const file = Object.values(sinceManifest.writers[0]!.files)[0]!;
    const count = (file.reading as Reading).records.length;
    await routeImport(new File([file.text], 'plots.blueprint.json', { type: 'application/json' }), 'plots.blueprint.json', ROUTING);
    expect(editor.toasts()).toEqual([translateFor('en', 'blueprint.imported', { n: count })]);
    expect(editor.lib().records()).toHaveLength(count);
  });
});
