// @vitest-environment jsdom
/** The picture made for an order in the page: which files give none, and what the current view frames in 2D. */
import { afterEach, describe, expect, it } from 'vitest';
import { ORDER_PICTURE_MAX_MB, pictureFromFile, pictureOfView } from '../../../agent/exec/order-picture';
import { host } from '../../../editor/host/host';
import { useEditorStore } from '../../../state/store';
import type { MapRenderer } from '../../../view/map2d/scene/map-renderer';
import { setMapRenderer } from '../../../view/map2d/scene/renderer-registry';
import { makeState } from '../../_support/map-state';

afterEach(() => { setMapRenderer(null); });

describe('a file chosen as an order\'s picture', () => {
  it('[ASST-128] gives none when it is not a PNG, JPEG or WebP, or is larger than the size its line gives', async () => {
    expect(await pictureFromFile(new File(['GIF89a'], 'moving.gif', { type: 'image/gif' }))).toEqual({ fault: 'type' });
    expect(await pictureFromFile({ type: 'image/png', size: ORDER_PICTURE_MAX_MB * 1024 * 1024 + 1 } as Blob)).toEqual({ fault: 'size' });
  });
});

describe('the current view as an order\'s picture', () => {
  it('[ASST-128] is none where no view stands to read', async () => {
    expect(await pictureOfView()).toBeNull();
  });

  it('[ASST-128] frames, in 2D, the cells the window shows, kept to the map', () => {
    useEditorStore.setState({ gridState: makeState(20, 12), viewMode: '2d' });
    const asked: unknown[] = [];
    const canvas = document.createElement('canvas');
    // A view that shows 100 px a cell, its top left corner standing at cell (3, 2).
    setMapRenderer({
      viewport: { screenToPoint: (x: number, y: number) => ({ x: 3 + x / 100, y: 2 + y / 100 }) },
      capture: (options: unknown) => { asked.push(options); return canvas; },
    } as unknown as MapRenderer);

    expect(host.captureView(1024)).toBe(canvas);
    const right = Math.min(19, Math.ceil(3 + window.innerWidth / 100) - 1), bottom = Math.min(11, Math.ceil(2 + window.innerHeight / 100) - 1);
    expect(asked).toEqual([{ maxPx: 1024, rect: { x1: 3, y1: 2, x2: right, y2: bottom } }]);
  });
});
