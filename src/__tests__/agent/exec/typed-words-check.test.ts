/** The text check of the words a carried conversation holds: all of them are read, however long;
 *  words it refuses and words it could not read to their end are told apart, and neither comes in. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { typedWordsChecked } from '../../../agent/exec/content-check';

const reviewer = vi.hoisted(() => ({ answer: 'allowed' as 'allowed' | 'refused' | 'broken' | 'never' | 'slow', windows: 0, running: false }));
vi.mock('../../../pipelines/moderation/text/run/reviewer', async (importOriginal) => ({
  ...await importOriginal<object>(),
  ReviewWorkerLease: class { dispose() {} },
  reviewText: (_parts: unknown, signal: AbortSignal) => {
    if (reviewer.answer === 'broken') return Promise.reject(new Error('the worker did not load'));
    if (reviewer.answer === 'never') return new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('cancelled'))); });
    if (reviewer.answer === 'slow') {
      reviewer.windows++;
      // As the worker's lease does, a request that arrives while another runs is refused as busy.
      if (reviewer.running) return Promise.reject(new Error('busy'));
      reviewer.running = true;
      return new Promise((resolve, reject) => {
        const answered = setTimeout(() => { reviewer.running = false; resolve({ allowed: true }); }, 40_000);
        signal.addEventListener('abort', () => { reviewer.running = false; clearTimeout(answered); reject(new Error('cancelled')); });
      });
    }
    return Promise.resolve({ allowed: reviewer.answer === 'allowed' });
  },
}));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('the text check of a carried conversation\'s words', () => {
  it('[FILE-68] lets in words it passes and none it refuses', async () => {
    reviewer.answer = 'allowed';
    expect(await typedWordsChecked('a farm by the river')).toBe('allowed');
    reviewer.answer = 'refused';
    expect(await typedWordsChecked('a farm by the river')).toBe('refused');
  });

  it('[FILE-68] reads words of any length through, though the whole takes many times what one part may', async () => {
    reviewer.answer = 'slow';
    reviewer.windows = 0;
    const waiting = typedWordsChecked('a farm by the river. '.repeat(2000));
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(await waiting).toBe('allowed');
    expect(reviewer.windows).toBeGreaterThan(5);
  });

  it('[FILE-69] has a check asked while another runs wait for it, and stops one that is no longer asked about', async () => {
    reviewer.answer = 'slow';
    reviewer.running = false;
    const both = Promise.all([typedWordsChecked('a farm by the river'), typedWordsChecked('add a windmill')]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await both).toEqual(['allowed', 'allowed']);
    const stopped = new AbortController();
    const superseded = typedWordsChecked('a farm by the river', stopped.signal);
    stopped.abort();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await superseded).toBe('unchecked');
    // The check asked after the stopped one runs as any other.
    const next = typedWordsChecked('add a windmill');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await next).toBe('allowed');
  });

  it('[FILE-68] leaves words unchecked, not refused, where a part gets no answer in its time or the check cannot run', async () => {
    reviewer.answer = 'never';
    const waiting = typedWordsChecked('a farm by the river');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await waiting).toBe('unchecked');
    reviewer.answer = 'broken';
    expect(await typedWordsChecked('a farm by the river')).toBe('unchecked');
  });
});
