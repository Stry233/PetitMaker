import type * as PIXI from 'pixi.js-legacy';

/**
 * Answers Pixi's question for the context's anisotropy ceiling from one reading. Pixi asks it of the
 * context at every upload of a mipmapped texture that sets an anisotropy level, as every icon's does,
 * and a parameter read waits on the graphics process: a zoom step that uploads a few hundred icons
 * spent about 40 ms of its frame on that one constant. A restored context is read again.
 */
export function holdAnisotropyCeiling(renderer: PIXI.Renderer): void {
  const gl = renderer.gl;
  const ext = renderer.context.extensions.anisotropicFiltering;
  if (!ext) return;
  const name = ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT;
  const read = gl.getParameter.bind(gl);
  let ceiling: unknown;
  gl.getParameter = ((parameter: number) => {
    if (parameter !== name) return read(parameter);
    // A lost context answers null, which is never kept.
    ceiling ??= read(parameter);
    return ceiling;
  }) as typeof gl.getParameter;
  (renderer.view as HTMLCanvasElement).addEventListener?.('webglcontextrestored', () => { ceiling = undefined; });
}
