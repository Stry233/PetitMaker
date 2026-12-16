/** The segmentation lexicon loads on first need; a load that failed, as a dropped chunk fetch does,
 *  is tried again by the next caller, so the text check comes back without a reload. */
import { expect, it, vi } from 'vitest';

const fetches = vi.hoisted(() => ({ count: 0, failing: 1 }));

vi.mock('../../../../assets/moderation/lexicon-index.json', () => {
  fetches.count++;
  if (fetches.failing-- > 0) throw new Error('chunk fetch failed');
  return { default: { version: 1, logTotal: Math.log(1000), groups: {} } };
});

const { lexiconLoaded, loadLexicon } = await import('../../../../pipelines/moderation/text/match/segmenter');

it('loads the lexicon on the next try after a load that failed', async () => {
  const outcome = (): Promise<string> => loadLexicon().then(() => 'loaded', () => 'failed');
  expect(await outcome()).toBe('failed');
  expect(lexiconLoaded()).toBe(false);
  expect(await outcome()).toBe('loaded');
  expect(lexiconLoaded()).toBe(true);
  expect(fetches.count).toBe(2);
  await loadLexicon();
  expect(fetches.count).toBe(2);
});
