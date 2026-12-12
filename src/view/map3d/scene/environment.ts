/** The 3D view's sky, fog colour, lights and shadow frustum. */
import * as THREE from 'three';
import { USES_LIGHT_PICTURE } from '../../../platform/build/edition';
import { maxRenderScale } from '../../../platform/device/device-quality';
import type { MapBounds } from '../camera/controls';

const SKY_TOP = '#cfe9fb';   // soft sky blue
export const HORIZON = '#dfeede';   // pale green-cream haze where land meets sky (also the fog colour)

/** A vertical sky→horizon gradient as a scene-background texture. */
function gradientTexture(top: string, bottom: string): THREE.Texture {
  const cnv = document.createElement('canvas');
  cnv.width = 2; cnv.height = 256;
  const ctx = cnv.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2, 256);
  const tex = new THREE.CanvasTexture(cnv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** The sky as a scene background; the caller owns its disposal. */
export function skyBackground(): THREE.Texture {
  return gradientTexture(SKY_TOP, HORIZON);
}

// The scene's daylight. Three divides every light by pi on Lambert surfaces, so a face's colour is its albedo times
// (hemisphere + sun x ramp) / pi: a top face in full sun gets 1.0, showing its albedo as the 2D map paints it.
/** Hemisphere sky colour (sRGB) and intensity: an upward face gets 0.222 of its albedo from the sky. */
const SKY = { color: 0xffffff, intensity: 0.696 };
/** Hemisphere ground colour, linear sRGB: a downward face gets 0.124 of the sky's light, a wall their mean. */
const GROUND_LINEAR: readonly [number, number, number] = [0.1145, 0.1288, 0.0989];
/** The sun's colour (sRGB) and intensity: a face gets 0.778 of its albedo from the sun times the ramp. */
const SUN = { color: 0xfff6e6, intensity: 2.632 };
/** The ramp's floor, a share of the sun (0 to 1): a face turned from the sun still gets this much of it. */
const SHADE_SHARE = 1 / 2;
/** A share of the sun (0 to 1): a face in a cast shadow still gets this much of it. A face both turned from the sun
 *  and in a shadow gets the smaller of the two shares, never their product. */
const SHADOW_SHARE = 2 / 3;
/** Half-Lambert (0 facing away, 1 facing the sun) where the ramp leaves its floor and where it reaches full sun. */
const RAMP_SPAN = [1 / 3, 2 / 3] as const;

const RAMP_DOT = 'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );';
const RAMP_SHADOW = 'directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow(';

/** Gives every Lambert surface on the page the scene's soft ramp in place of the plain cosine, with the cast shadow
 *  taking the sun down to its own share; three compiles a program from these chunks at its first use, so this runs
 *  before the first frame, and a second call changes nothing. */
function softenLambert(): void {
  const chunks = THREE.ShaderChunk;
  const [shade, shadowShare, from, to] = [SHADE_SHARE, SHADOW_SHARE, ...RAMP_SPAN].map((v) => v.toFixed(4));
  const rampTerm = `${shade} + ( 1.0 - ${shade} ) * smoothstep( ${from}, ${to}, 0.5 * dot( geometryNormal, directLight.direction ) + 0.5 )`;
  const ramp = `float dotNL = ${rampTerm};`;
  chunks.lights_lambert_pars_fragment = chunks.lights_lambert_pars_fragment.replace(RAMP_DOT, ramp);
  // The directional light's shadow line; RE_Direct then multiplies by the ramp, so the light takes min / ramp.
  const line = chunks.lights_fragment_begin.split('\n').find((l) => l.includes(RAMP_SHADOW) && l.includes('directionalShadowMap'));
  if (line) {
    const lit = line.slice(line.indexOf('getShadow('), line.lastIndexOf(':')).trim();
    chunks.lights_fragment_begin = chunks.lights_fragment_begin.replace(line, `\t\t{ float sunRamp = ${rampTerm}; `
      + `float sunCast = ( directLight.visible && receiveShadow ) ? ${shadowShare} + ( 1.0 - ${shadowShare} ) * ${lit} : 1.0; `
      + 'directLight.color *= min( sunRamp, sunCast ) / sunRamp; }');
  }
  // A three release that rewords either line would otherwise leave the plain cosine in place without a word.
  if (import.meta.env.DEV && !(chunks.lights_lambert_pars_fragment.includes(ramp) && chunks.lights_fragment_begin.includes('min( sunRamp, sunCast )'))) {
    throw new Error('The soft ramp did not reach three\'s Lambert shader');
  }
}

/** Adds the hemisphere fill and the sun to `scene`; returns the sun, which casts the shadows. */
export function addLights(scene: THREE.Scene): THREE.DirectionalLight {
  softenLambert();
  const ground = new THREE.Color().setRGB(...GROUND_LINEAR, THREE.LinearSRGBColorSpace);
  const hemi = new THREE.HemisphereLight(SKY.color, ground, SKY.intensity);
  const sun = new THREE.DirectionalLight(SUN.color, SUN.intensity);
  sun.position.set(6, 12, 8);
  scene.add(hemi, sun);
  return sun;
}

/** Configures the sun to cast soft shadows across the whole map (ortho frustum sized to the bounds). */
export function setupShadows(scene: THREE.Scene, sun: THREE.DirectionalLight, b: MapBounds): void {
  sun.castShadow = true;
  const r = Math.max(b.halfX, b.halfZ) * 1.25 + 2;
  sun.position.set((b.centerX ?? 0) + r * 0.7, r * 1.6 + b.maxY, (b.centerZ ?? 0) + r * 0.55);
  sun.target.position.set(b.centerX ?? 0, 0, b.centerZ ?? 0);
  scene.add(sun.target);
  const cam = sun.shadow.camera as THREE.OrthographicCamera;
  cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
  cam.near = 0.5; cam.far = r * 4 + b.maxY * 2;
  cam.updateProjectionMatrix();
  // The shadow map spans the whole map, so a small object gets few texels and its contact reads as
  // a vague, slightly-detached blob (the object looks to float). The map is frozen after the first
  // frame (autoUpdate off), so a bigger map is a one-time cost — use 4096² on capable devices for a
  // crisper contact; low-end stays 2048². normalBias pins the shadow to the object's base (kills the
  // peter-pan gap between object and shadow that reads as floating).
  const shadowRes = USES_LIGHT_PICTURE ? 1024 : maxRenderScale() >= 2 ? 4096 : 2048;
  sun.shadow.mapSize.set(shadowRes, shadowRes);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
}
