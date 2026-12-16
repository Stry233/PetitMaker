// @vitest-environment jsdom
/** A model-drawn stylized picture of a range keeps its AI tag inside the part it shows. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureMapBase } from '../../../../io/export/run/composition-assets';
import { composeStylizedBaseMap } from '../../../../io/export/paint/stylized-band';
import { mapChunkAxes } from '../../../../core/grid/map-chunks';
import { world } from '../../../spec/_world';

/** Every canvas gets its own stub context, so a test can ask which canvas a call was drawn on. */
function stubContexts(): Map<HTMLCanvasElement, { fillText: ReturnType<typeof vi.fn> }> {
  const contexts = new Map<HTMLCanvasElement, { fillText: ReturnType<typeof vi.fn> }>();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!contexts.has(this)) {
      contexts.set(this, {
        drawImage: vi.fn(), fillText: vi.fn(), fill: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), arcTo: vi.fn(), arc: vi.fn(),
        closePath: vi.fn(), quadraticCurveTo: vi.fn(), roundRect: vi.fn(), measureText: () => ({ width: 40 }),
      } as never);
    }
    return contexts.get(this) as never;
  });
  return contexts;
}

afterEach(() => { vi.restoreAllMocks(); });

describe('stylized picture of a range', () => {
  it('draws the AI tag on the part the picture shows, inside it', async () => {
    const contexts = stubContexts();
    const map = world().state;
    const { columns, rows } = mapChunkAxes(map.template);
    // The first load region, far from the whole picture's bottom-right corner.
    const cells = { x: columns[0]!.start, y: rows[0]!.start, width: columns[0]!.end - columns[0]!.start, height: rows[0]!.end - rows[0]!.start };
    const picture = document.createElement('canvas');
    picture.width = 1000; picture.height = 1000;
    const base = await captureMapBase({ capture2dImage: () => null, capture2dReady: async () => {} }, {
      px: 1000, grid: false, annotations: false, range: { cells, map },
      stylized: (ink, grid, crop) => composeStylizedBaseMap(picture, ink, 'AI', grid, crop),
    }) as HTMLCanvasElement;
    const tag = contexts.get(base)?.fillText.mock.calls.find(([text]) => text === 'AI');
    expect(tag).toBeDefined();
    const [, x, y] = tag as [string, number, number];
    expect(x).toBeGreaterThanOrEqual(0);
    expect(x).toBeLessThan(base.width);
    expect(y).toBeGreaterThanOrEqual(0);
    expect(y).toBeLessThan(base.height);
  });
});
