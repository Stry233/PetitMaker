import type { TextField } from '../policy';
import type { ReviewWorkerLease } from './reviewer';
import { reviewLongText } from './review-windows';

/** Marks that end a sentence wherever they stand; a full stop ends one only before a space or the end. */
const SENTENCE_END = new Set(['。', '！', '？', '!', '?', '；', ';', '…']);
/** Closing quotes and brackets that stay with the sentence they close. */
const CLOSERS = new Set(['"', '\'', '”', '’', '」', '』', '）', ')', ']', '】', '》']);

/** The [start, end) ranges of `text`'s sentences, each without its surrounding white space. */
function sentenceRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  const close = (start: number, end: number): void => {
    let a = start;
    let b = end;
    while (a < b && /\s/u.test(text[a]!)) a++;
    while (b > a && /\s/u.test(text[b - 1]!)) b--;
    if (b > a) ranges.push([a, b]);
  };
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === '\n') { close(start, i); start = i + 1; continue; }
    const ends = SENTENCE_END.has(c) || (c === '.' && (i + 1 === text.length || /\s/u.test(text[i + 1]!)));
    if (!ends) continue;
    let end = i + 1;
    while (end < text.length && (SENTENCE_END.has(text[end]!) || text[end] === '.' || CLOSERS.has(text[end]!))) end++;
    close(start, end);
    start = end;
    i = end - 1;
  }
  close(start, text.length);
  return ranges;
}

/**
 * What of a refused `text` the check refuses on its own, as written: each sentence it refuses alone,
 * else each run of neighbouring sentences it refuses only as a pair, else nothing. Pairs catch a
 * finding that crosses a sentence's end; a finding that needs more context names nothing.
 */
export async function refusedSentences(field: TextField, text: string, signal: AbortSignal, lease?: ReviewWorkerLease): Promise<string[]> {
  const ranges = sentenceRanges(text);
  const refused = async ([start, end]: [number, number]): Promise<boolean> =>
    !(await reviewLongText(field, text.slice(start, end), signal, lease)).allowed;
  const alone: string[] = [];
  for (const range of ranges) if (await refused(range)) alone.push(text.slice(range[0], range[1]));
  if (alone.length > 0) return alone;
  const runs: [number, number][] = [];
  for (let i = 0; i + 1 < ranges.length; i++) {
    const pair: [number, number] = [ranges[i]![0], ranges[i + 1]![1]];
    if (!await refused(pair)) continue;
    const last = runs[runs.length - 1];
    // A pair sharing a sentence with the one before it joins that run.
    if (last && last[1] >= pair[0]) last[1] = pair[1];
    else runs.push(pair);
  }
  return runs.map(([start, end]) => text.slice(start, end));
}
