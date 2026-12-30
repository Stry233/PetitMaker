/**
 * The layers' tints on the ground: every level face of a material that lies on a layer's height takes
 * that layer's colour in the shader. The height alone names the layer, so an edited chunk is tinted as
 * it is meshed, and switching the tints is one uniform write.
 */
import * as THREE from 'three';
import { LAYER_TINTS, TINT_ALPHA } from '../../shared/terrain/number-look';
import { LAYER_HEIGHT } from '../geometry/coords';

/** How far over its layer a face still belongs to it, in cells: a road lies a hair over the ground. */
const OVER = 0.06;

export type LayerTint = { value: number };
/** The tints' one switch, 0 or 1, read by every material that carries them. */
export const createLayerTint = (): LayerTint => ({ value: 0 });

const TINTS = { value: LAYER_TINTS.map((hex) => new THREE.Color(hex)) };

/** Adds the tints to `mat`, under whatever its own shader edits draw over its lit colour. */
export function addLayerTint(mat: THREE.Material, tint: LayerTint): void {
  const inner = mat.onBeforeCompile, programKey = mat.customProgramCacheKey();
  mat.onBeforeCompile = (shader, renderer) => {
    inner.call(mat, shader, renderer);
    shader.uniforms.uLayerTint = tint;
    shader.uniforms.uLayerTints = TINTS;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTintW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvTintW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vTintW;\nuniform float uLayerTint;\nuniform vec3 uLayerTints[ ${LAYER_TINTS.length} ];`)
      .replace('#include <opaque_fragment>', [
        '#include <opaque_fragment>',
        'if ( uLayerTint > 0.0 ) {',
        '\tvec3 tintFace = normalize( cross( dFdx( vTintW ), dFdy( vTintW ) ) );',
        `\tfloat tintLayer = floor( vTintW.y / ${LAYER_HEIGHT.toFixed(3)} + 0.01 );`,
        `\tif ( tintFace.y > 0.5 && tintLayer >= 1.0 && vTintW.y - tintLayer * ${LAYER_HEIGHT.toFixed(3)} < ${OVER.toFixed(3)} ) {`,
        `\t\tgl_FragColor.rgb = mix( gl_FragColor.rgb, uLayerTints[ int( min( tintLayer, ${LAYER_TINTS.length.toFixed(1)} ) ) - 1 ], ${TINT_ALPHA} * uLayerTint );`,
        '\t}',
        '}',
      ].join('\n'));
  };
  mat.customProgramCacheKey = () => `${programKey}|layer-tint`;
}
