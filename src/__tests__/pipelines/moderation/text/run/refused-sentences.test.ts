/** A refused text names what the on-device check refuses in it, as the user wrote it. A web address,
 *  which the check refuses in any text, stands in for a finding, so no restricted word is needed. */
import { expect, it } from 'vitest';
import { refusedSentences } from '../../../../../pipelines/moderation';

it('names the one sentence of a refused text that the check refuses on its own', async () => {
  const text = '在东边海湾建一个小渔港。码头旁边放三四间木屋，参考 example.com 上的样子。\nAdd two lamps by the pier. See www.example.org for the rest!';
  expect(await refusedSentences('description', text, new AbortController().signal))
    .toEqual(['码头旁边放三四间木屋，参考 example.com 上的样子。', 'See www.example.org for the rest!']);
});
