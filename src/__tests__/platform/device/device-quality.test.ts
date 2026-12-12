// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

type Quality = typeof import('../../../platform/device/device-quality');

interface Device { ratio: number; cores: number; renderer: string; width?: number; height?: number }

const PHONE = { width: 390, height: 844 };
const HARDWARE = 'ANGLE (Apple, Apple M2, OpenGL 4.1)';
const SOFTWARE = 'Google SwiftShader';

/** The quality module as a build with these defines evaluates it, on a device of this screen, processor and graphics. */
async function quality(build: { lite: boolean; host?: string }, device: Device): Promise<Quality> {
  vi.resetModules();
  vi.stubGlobal('__PETIT_LITE__', build.lite);
  vi.stubGlobal('__PETIT_LITE_HOST__', build.host);
  vi.stubEnv('PETIT_LITE_HOST', '');
  vi.stubGlobal('devicePixelRatio', device.ratio);
  vi.stubGlobal('innerWidth', device.width ?? PHONE.width);
  vi.stubGlobal('innerHeight', device.height ?? PHONE.height);
  vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockReturnValue(device.cores);
  const RENDERER = 1, UNIFORMS = 2;
  const gl = {
    RENDERER, MAX_FRAGMENT_UNIFORM_VECTORS: UNIFORMS,
    getExtension: () => null,
    getParameter: (name: number) => (name === RENDERER ? device.renderer : name === UNIFORMS ? 1024 : null),
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as never);
  return import('../../../platform/device/device-quality');
}

const WEB = { lite: false };
const BILIBILI = { lite: true, host: 'bilibili' };
const XHS = { lite: true, host: 'xhs' };

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); vi.resetModules(); localStorage.clear(); });

describe('[UI-93] how sharply each edition draws the map', () => {
  const devices: [string, Device][] = [
    ['a strong phone of three device pixels a point', { ratio: 3, cores: 8, renderer: HARDWARE }],
    ['a phone of few cores', { ratio: 3, cores: 4, renderer: HARDWARE }],
    ['a tablet of two device pixels a point', { ratio: 2, cores: 8, renderer: HARDWARE, width: 1366, height: 1024 }],
    ['a desktop screen of one device pixel a point', { ratio: 1, cores: 8, renderer: HARDWARE, width: 1440, height: 900 }],
    ['a device that draws in software', { ratio: 2, cores: 8, renderer: SOFTWARE }],
  ];

  it.each(devices)('draws the Bilibili package as the web edition does on %s', async (_name, device) => {
    const picture = (q: Quality) => ({ map: q.maxRenderScale(), scene: q.maxRenderScale({ width: 390, height: 600, budgetScale: 1 }), quality: q.glQuality() });
    const expected = picture(await quality(WEB, device));
    expect(picture(await quality(BILIBILI, device))).toEqual(expected);
  });

  it('draws the web edition and the Bilibili package at two device pixels a point with full graphics on a strong phone', async () => {
    for (const build of [WEB, BILIBILI]) {
      const q = await quality(build, { ratio: 3, cores: 8, renderer: HARDWARE });
      expect([q.maxRenderScale(), q.glQuality()]).toEqual([2, 'full']);
    }
  });

  it('never raises the Bilibili package above the web edition\'s scale, and lowers it by what the frame budget took', async () => {
    const q = await quality(BILIBILI, { ratio: 3, cores: 8, renderer: HARDWARE });
    expect(q.canIncreaseRenderScale()).toBe(false);
    expect(q.maxRenderScale({ width: 390, height: 600, budgetScale: 1.5 })).toBe(2);
    expect(q.maxRenderScale({ width: 390, height: 600, budgetScale: 0.75 })).toBe(1.5);
  });

  it('keeps the Xiaohongshu package on light graphics at one device pixel a point until the frame budget raises it', async () => {
    const q = await quality(XHS, { ratio: 3, cores: 8, renderer: HARDWARE });
    expect([q.maxRenderScale(), q.glQuality(), q.canIncreaseRenderScale()]).toEqual([1, 'lite', true]);
    expect(q.maxRenderScale({ width: 390, height: 600, budgetScale: 1.5 })).toBe(1.5);
    expect(q.maxRenderScale({ width: 390, height: 600, budgetScale: 4 })).toBe(2);
    // A window of more than a million points starts below one device pixel a point.
    expect(q.maxRenderScale({ width: 1440, height: 900, budgetScale: 1 })).toBeCloseTo(Math.sqrt(1_000_000 / (1440 * 900)), 10);
  });

  it('follows the Settings choice in every edition', async () => {
    for (const build of [WEB, BILIBILI, XHS]) {
      localStorage.setItem('petit-planet-3d-quality', 'lite');
      expect((await quality(build, { ratio: 3, cores: 8, renderer: HARDWARE })).glQuality()).toBe('lite');
      localStorage.setItem('petit-planet-3d-quality', 'full');
      expect((await quality(build, { ratio: 3, cores: 8, renderer: SOFTWARE })).glQuality()).toBe('full');
    }
  });
});
