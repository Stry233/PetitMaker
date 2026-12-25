import * as THREE from 'three';
import { applyDepthRank } from './depth-rank';
import { releaseOnUpload } from './upload-release';

const FADE_START = 3.0;
const FADE_END = 0.95;

/**
 * How one scene's faded materials read distance. The free view fades a whole object by how near
 * the camera is to it, between `uFadeRange`'s two distances. A view that stands inside the scene
 * fades by the fragment instead: `uFadeMode` 1 dissolves only what is nearly at the lens; 2 also
 * opens a tube along the line from the camera to `uFadeMark` (in view space), `uFadeTube.x` cells
 * wide and soft out to `.y`, ending `.z` before the mark, so what stands between gives way and
 * what stands beside or beyond stays whole.
 */
export interface ProximityFade {
  readonly uniforms: Record<'uFadeMode' | 'uFadeRange' | 'uFadeMark' | 'uFadeTube', THREE.IUniform>;
  /** The fade as the free view reads it. */
  byObject(): void;
  /** The fade of a view that stands inside the scene: a thing begins to dissolve `start` cells
   *  from the lens and is gone at `end`; with `mark` (a point in view space), what stands between
   *  the camera and it gives way too. */
  atLens(end: number, start: number, mark?: THREE.Vector3): void;
}

/** A scene's own fade, reading distance as the free view does. */
export function createProximityFade(): ProximityFade {
  const mode = { value: 0 }, range = { value: new THREE.Vector2(FADE_END, FADE_START) }, mark = { value: new THREE.Vector3(0, 0, -1) };
  return {
    uniforms: { uFadeMode: mode, uFadeRange: range, uFadeMark: mark, uFadeTube: { value: new THREE.Vector3(1, 1.6, 0.3) } },
    byObject() {
      mode.value = 0;
      range.value.set(FADE_END, FADE_START);
    },
    atLens(end, start, at) {
      mode.value = at ? 2 : 1;
      range.value.set(end, start);
      if (at) mark.value.copy(at);
    },
  };
}

/** Parts in one fade group discard the same screen pixels, keeping their interiors hidden. The
 *  objects' materials are the faded ones, so the same shader gives ranked faces their depth.
 *  `fade` is the scene's own, which every faded material of that scene reads. */
export function addProximityFade(mat: THREE.Material, fade: ProximityFade): void {
  mat.onBeforeCompile = (shader) => {
    applyDepthRank(shader);
    Object.assign(shader.uniforms, fade.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vFadeDist;\nvarying vec3 vFadeView;\nattribute vec4 aObjFade;')
      .replace('#include <project_vertex>', [
        '#include <project_vertex>',
        '\tvFadeView = mvPosition.xyz;',
        '\t#ifdef USE_INSTANCING',
        '\t\tvec3 fadeOrigin = ( modelViewMatrix * instanceMatrix * vec4( aObjFade.xyz, 1.0 ) ).xyz;',
        '\t\tfloat fadeScale = max( length( instanceMatrix[0].xyz ), max( length( instanceMatrix[1].xyz ), length( instanceMatrix[2].xyz ) ) );',
        '\t#else',
        '\t\tvec3 fadeOrigin = ( modelViewMatrix * vec4( aObjFade.xyz, 1.0 ) ).xyz;',
        '\t\tfloat fadeScale = max( length( modelMatrix[0].xyz ), max( length( modelMatrix[1].xyz ), length( modelMatrix[2].xyz ) ) );',
        '\t#endif',
        // PERSISTENT_GROUND: a negative radius never fades.
        '\tvFadeDist = ( aObjFade.w < 0.0 ) ? 1e6 : length( fadeOrigin ) - aObjFade.w * fadeScale;',
      ].join('\n'));
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vFadeDist;\nvarying vec3 vFadeView;\nuniform float uFadeMode;\nuniform vec2 uFadeRange;\nuniform vec3 uFadeMark;\nuniform vec3 uFadeTube;')
      .replace('#include <clipping_planes_fragment>', [
        'float fadeK = smoothstep( uFadeRange.x, uFadeRange.y, uFadeMode < 0.5 ? vFadeDist : length( vFadeView ) );',
        'if ( uFadeMode > 1.5 ) {',
        '\tfloat fadeReach = length( uFadeMark );',
        '\tvec3 fadeAxis = uFadeMark / max( fadeReach, 1e-4 );',
        '\tfloat fadeAlong = dot( vFadeView, fadeAxis );',
        '\tfloat fadeOff = length( vFadeView - fadeAxis * fadeAlong );',
        '\tfloat fadeTube = ( 1.0 - smoothstep( uFadeTube.x, uFadeTube.y, fadeOff ) ) * ( 1.0 - smoothstep( fadeReach - uFadeTube.z - 0.2, fadeReach - uFadeTube.z, fadeAlong ) ) * step( 0.0, fadeAlong );',
        '\tfadeK = min( fadeK, 1.0 - fadeTube );',
        '}',
        'if ( fadeK < 0.999 ) {',
        // interleaved-gradient noise: a stable per-pixel ordered dither
        '\tfloat fadeDither = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );',
        '\tif ( fadeK <= fadeDither ) discard;',
        '}',
        '#include <clipping_planes_fragment>',
      ].join('\n'));
  };
}


/** The fade radius of a vertex on a persistent ground surface. A floor the camera stands over never
 *  dissolves; the camera's ground clearance keeps the camera out of it instead. */
export const PERSISTENT_GROUND = -1;

/** Mark every vertex of a flat ground surface as persistent ground. */
export function markPersistentGround(geo: THREE.BufferGeometry): void {
  const count = geo.getAttribute('position').count;
  const data = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) data[i * 4 + 3] = PERSISTENT_GROUND;
  geo.setAttribute('aObjFade', new THREE.BufferAttribute(data, 4));
}

/** Unpartitioned objects share one origin and radius across all their vertices. */
export function ensureFadeRadius(geo: THREE.BufferGeometry): void {
  if (geo.getAttribute('aObjFade')) return;
  const pos = geo.getAttribute('position');
  if (!pos) return;
  let maxR = 0;
  for (let i = 0; i < pos.count; i++) {
    const d = Math.hypot(pos.getX(i), pos.getY(i), pos.getZ(i));
    if (d > maxR) maxR = d;
  }
  const data = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) data[i * 4 + 3] = maxR;
  const fade = new THREE.BufferAttribute(data, 4);
  geo.setAttribute('aObjFade', fade);
  releaseOnUpload(fade);
}
