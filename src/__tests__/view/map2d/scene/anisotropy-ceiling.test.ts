/** The context's anisotropy ceiling is read once: Pixi asks it at every upload of an icon's texture,
 *  and a zoom step that uploads a few hundred spent most of its frame waiting on that constant. */
import { describe, expect, it, vi } from 'vitest';
import type * as PIXI from 'pixi.js-legacy';
import { holdAnisotropyCeiling } from '../../../../view/map2d/scene/anisotropy-ceiling';

const CEILING = 0x84ff;
const MAX_TEXTURE_SIZE = 0x0d33;

/** A renderer whose context counts its parameter reads; `ext` false is a context without the extension. */
function renderer(ext = true): { renderer: PIXI.Renderer; reads: ReturnType<typeof vi.fn>; view: EventTarget } {
  const reads = vi.fn((parameter: number) => (parameter === CEILING ? 16 : 4096));
  const view = new EventTarget();
  const anisotropicFiltering = ext ? { MAX_TEXTURE_MAX_ANISOTROPY_EXT: CEILING } : null;
  const made = { gl: { getParameter: reads }, view, context: { extensions: { anisotropicFiltering } } };
  return { renderer: made as unknown as PIXI.Renderer, reads, view };
}

describe('the anisotropy ceiling of the 2D map\'s context', () => {
  it('is read from the context once, however often it is asked', () => {
    const { renderer: r, reads } = renderer();
    holdAnisotropyCeiling(r);
    for (let i = 0; i < 300; i++) expect(r.gl.getParameter(CEILING)).toBe(16);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('leaves every other parameter to the context', () => {
    const { renderer: r, reads } = renderer();
    holdAnisotropyCeiling(r);
    expect(r.gl.getParameter(MAX_TEXTURE_SIZE)).toBe(4096);
    expect(r.gl.getParameter(MAX_TEXTURE_SIZE)).toBe(4096);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('is read again once the context is restored', () => {
    const { renderer: r, reads, view } = renderer();
    holdAnisotropyCeiling(r);
    r.gl.getParameter(CEILING);
    view.dispatchEvent(new Event('webglcontextrestored'));
    r.gl.getParameter(CEILING);
    r.gl.getParameter(CEILING);
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('changes nothing on a context without the extension', () => {
    const { renderer: r, reads } = renderer(false);
    const before = r.gl.getParameter;
    holdAnisotropyCeiling(r);
    expect(r.gl.getParameter).toBe(before);
    expect(reads).not.toHaveBeenCalled();
  });
});
