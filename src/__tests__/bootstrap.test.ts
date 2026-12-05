// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.resetModules(); vi.doUnmock('../main'); });

it('reports a failed dynamic entry through the classic boot guard', async () => {
  vi.doMock('../main', () => { throw new Error('Entry unavailable'); });
  const failed = vi.fn();
  window.addEventListener('petit:boot-failed', failed);
  try {
    await import('../bootstrap');
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce());
  } finally { window.removeEventListener('petit:boot-failed', failed); }
});
