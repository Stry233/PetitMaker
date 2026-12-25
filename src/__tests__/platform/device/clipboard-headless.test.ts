/** Outside a page there is no clipboard and no copy command: a copy answers false and throws nothing. */
import { expect, it } from 'vitest';
import { copyText } from '../../../platform/device/clipboard';

it('answers false for a text copy outside a page', async () => {
  expect(typeof document).toBe('undefined');
  await expect(copyText('petitmaker')).resolves.toBe(false);
});
