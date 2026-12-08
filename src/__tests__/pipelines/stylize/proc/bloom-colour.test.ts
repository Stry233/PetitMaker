// @vitest-environment jsdom
/** A procedural take draws each flower in its model's bloom colour, so the same map paints the same picture on every re-open, even after a model fetch failed once. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderProcPackAsync } from '../../../../pipelines/stylize/proc/render';
import { makeObject, makeState } from '../../../_support/map-state';
import { stubCanvasContext } from '../../../_support/canvas-context';

const chunk = vi.hoisted(() => ({ failNext: false }));
vi.mock('../../../../config/catalog/models', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../../config/catalog/models')>();
  return {
    ...real,
    loadModels: (ids: Iterable<string>) => {
      if (!chunk.failNext) return real.loadModels(ids);
      chunk.failNext = false;
      return Promise.reject(new Error('chunk failed to load'));
    },
  };
});

const FLOWER = 'flower-adonis-red';

/** A 2D context that records the fill colour of every circle the pack fills. */
function recordingContext(): { context: object; circleFills: string[] } {
  const circleFills: string[] = [];
  let pendingArc = false;
  const state: Record<string, unknown> = { fillStyle: '#000000' };
  const imageData = (w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(Math.max(1, w * h * 4)) });
  const gradient = { addColorStop: () => {} };
  const known: Record<string, unknown> = {
    getImageData: (_x: number, _y: number, w: number, h: number) => imageData(w, h),
    createImageData: (w: number, h: number) => imageData(w, h),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    measureText: () => ({ width: 0 }),
    arc: () => { pendingArc = true; },
    beginPath: () => { pendingArc = false; },
    fill: () => { if (pendingArc) circleFills.push(String(state.fillStyle)); },
  };
  const context = new Proxy(state, {
    get: (target, prop: string) => (prop in known ? known[prop] : prop in target ? target[prop] : () => {}),
    set: (target, prop: string, value) => { target[prop] = value; return true; },
  });
  return { context, circleFills };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('the aquarelle base', () => {
  it('draws a flower in its bloom colour once its model arrives after a failed fetch', async () => {
    const state = makeState(8, 8);
    state.objects.set('f', { ...makeObject(FLOWER, 3, 3), id: 'f' });
    const request = { state, packId: 'aquarelle', maxPx: 400, seed: 1 };

    const failed = recordingContext();
    stubCanvasContext(failed.context);
    chunk.failNext = true;
    await renderProcPackAsync(request);
    vi.restoreAllMocks();

    const loaded = recordingContext();
    stubCanvasContext(loaded.context);
    await renderProcPackAsync(request);

    expect(failed.circleFills).toHaveLength(1);
    expect(loaded.circleFills).toHaveLength(1);
    expect(loaded.circleFills[0]).not.toBe(failed.circleFills[0]);
  });
});
