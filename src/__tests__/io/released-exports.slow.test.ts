/**
 * Every export a released version could write imports into the current version: the whole corpus of
 * `fixtures/compat/<release>/`, maps each release built with its own code and exported through its own
 * paths (JSON with every section, minimal JSON, the share-code payload, glyph images and the autosave
 * record), with the digest that release itself read back from each one (`_support/released-exports.ts`
 * reads and checks them). `spec/files/released-exports.test.ts` reads one export of every kind on every push.
 */
import { writeFileSync } from 'node:fs';
import { afterAll, describe, it } from 'vitest';
import { expectAsReleased, manifestOf, readExports, releases, holdCompatClock, type Observed } from '../_support/released-exports';

const observedLog: Record<string, Record<string, Observed>> = {};

holdCompatClock();

afterAll(() => {
  const out = process.env.PETIT_COMPAT_OBSERVE;
  if (out) writeFileSync(out, JSON.stringify(observedLog, null, 1));
});

describe.each(releases)('exports from release %s', (release) => {
  const cases = manifestOf(release).cases.map((c) => [c.id, c] as const);

  it.each(cases)('[FILE-09] %s imports as the release read it', async (_id, entry) => {
    const readings = await readExports(release, entry);
    for (const [kind, , observed] of readings) (observedLog[`${release}/${entry.id}`] ??= {})[kind] = observed;
    if (process.env.PETIT_COMPAT_OBSERVE) return;
    expectAsReleased(release, entry, readings);
  });
});
