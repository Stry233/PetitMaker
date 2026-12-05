/**
 * Every push reads one export of every kind each released version wrote (JSON with every section,
 * minimal JSON, the share-code payload, a glyph image, the autosave record, a planet file and a
 * blueprint file), from hand-made maps, each held to that release's own reading as
 * `io/released-exports-<n>.test.ts` hold the whole corpus.
 */
import { describe, expect, it } from 'vitest';
import { expectAsReleased, manifestOf, readExports, releases, holdCompatClock } from '../../_support/released-exports';

/** Where each kind of export is read from: the first of hand-placed objects, hand-placed terrain with
 *  cuts and a map on a custom planet that holds the kind. */
const SAMPLE = ['manual-objects', 'manual-terrain-cuts', 'custom-drawn-manual'];

holdCompatClock();

describe.each(releases)('exports from release %s', (release) => {
  const { cases } = manifestOf(release);
  const kinds = [...new Set(cases.flatMap((c) => Object.keys(c.exports)))];
  const sources = kinds.map((kind) => [kind, SAMPLE.map((id) => cases.find((c) => c.id === id)).find((c) => c && kind in c.exports)] as const);

  it('samples every kind of export the release wrote', () => {
    expect(sources.filter(([, c]) => !c).map(([kind]) => kind)).toEqual([]);
  });

  it.each(sources)('[FILE-09] its %s export imports as the release read it', async (kind, entry) => {
    expectAsReleased(release, entry!, await readExports(release, entry!, [kind]));
  });
});
