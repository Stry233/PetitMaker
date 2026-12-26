// @vitest-environment jsdom
import { afterEach, beforeEach, expect, vi } from 'vitest';

/** A picture's size travels in its stand-in URL, so the image and canvas stand-ins below can read it back. */
const pictureOf = (w: number, h: number): string => `data:image/png;base64,${w}x${h}:${'A'.repeat(Math.round(w * h * CHARS_PER_PIXEL))}`;
/** Characters a 3D picture's PNG takes per pixel once base64-encoded, about what a real one measured. */
const CHARS_PER_PIXEL = 2.2;
const sizeOf = (url: string): { w: number; h: number } => {
  const [w, h] = /^data:image\/png;base64,(\d+)x(\d+):/.exec(url)!.slice(1).map(Number) as [number, number];
  return { w, h };
};

// A 3D scene draws at the screen's pixel ratio: asked for 640 px across on a ratio 2 screen, it gives 1280.
const stills = vi.hoisted(() => ({ ratio: 2, captureMapStills: vi.fn() }));
vi.mock('../../../../view/map3d/capture/stills', async (load) => ({
  ...await load<typeof import('../../../../view/map3d/capture/stills')>(),
  captureMapStills: stills.captureMapStills,
}));

import { spec } from '../../../_support/spec';
import { blueprintThumbs } from '../../../../io/export/run/blueprint-thumbs';
import { BLUEPRINT_THUMB_MAX_CHARS } from '../../../../io/blueprint/format';
import { captureBlueprint } from '../../../../tools/blueprint';
import { scene } from '../../../spec/blueprints/_blueprints';

const restores: (() => void)[] = [];
/** Replaces `key` of `target` for this test. */
function stand(target: object, key: string, descriptor: PropertyDescriptor): void {
  const was = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  restores.push(() => (was ? Object.defineProperty(target, key, was) : delete (target as Record<string, unknown>)[key]));
}

beforeEach(() => {
  stills.captureMapStills.mockImplementation(async (_state: unknown, angles: unknown[], opts: { maxPx: number; aspect: number }) =>
    angles.map(() => pictureOf(opts.maxPx * stills.ratio, Math.round((opts.maxPx * stills.ratio) / opts.aspect))));
  // jsdom decodes no images and draws no canvases: an image reads its size from its URL, and a canvas
  // encodes a picture of its own size. The size is read from the attribute, since jsdom's `src` getter
  // parses the whole data URL of several megabytes again on every read.
  stand(HTMLImageElement.prototype, 'decode', { value: () => Promise.resolve() });
  stand(HTMLImageElement.prototype, 'naturalWidth', { get(this: HTMLImageElement) { return sizeOf(this.getAttribute('src')!).w; } });
  stand(HTMLImageElement.prototype, 'naturalHeight', { get(this: HTMLImageElement) { return sizeOf(this.getAttribute('src')!).h; } });
  stand(HTMLCanvasElement.prototype, 'getContext', { value: () => ({ drawImage: () => {}, imageSmoothingQuality: 'low' }) });
  stand(HTMLCanvasElement.prototype, 'toDataURL', { value(this: HTMLCanvasElement) { return pictureOf(this.width, this.height); } });
});
afterEach(() => { for (const restore of restores.splice(0).reverse()) restore(); });

const sample = () => {
  const sc = scene();
  const out = captureBlueprint(sc.w.state, sc.frame);
  if ('refusal' in out) throw new Error(out.refusal);
  return { body: out.body, template: sc.w.state.template };
};

spec('BLUE-05', 'a blueprint\'s 3D picture drawn on a ratio 2 screen fits the library and is never kept blank', async () => {
  const { body, template } = sample();
  for (const ratio of [1, 2, 3]) {
    stills.ratio = ratio;
    const { lifted } = await blueprintThumbs(body, template, undefined, ['lifted']);
    expect(lifted, `ratio ${ratio}`).not.toBe('');
    expect(lifted.length).toBeLessThanOrEqual(BLUEPRINT_THUMB_MAX_CHARS);
    // The largest picture that fits, whatever the screen.
    expect(sizeOf(lifted).w).toBe(320);
  }
});
