// The TensorFlow.js the image check runs, and the one the build hands nsfwjs for `@tensorflow/tfjs`
// (`vite.config.ts:imageCheckTf`): the core with its chained ops, layers for the Keras model, and the
// WASM backend with the CPU and WebGL backends the full package registers, which run the check where
// WASM cannot start. The graph-model converter and the data API, which the check never runs, stay out.
import '@tensorflow/tfjs-core/dist/public/chained_ops/register_all_chained_ops';
import '@tensorflow/tfjs-backend-cpu';
import '@tensorflow/tfjs-backend-webgl';

export * from '@tensorflow/tfjs-core';
export * from '@tensorflow/tfjs-layers';
export { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';

/** nsfwjs reaches for this only to load a graph model; the check's model is a layers model.
 *  @public Reached from nsfwjs through `vite.config.ts:imageCheckTf`. */
export function loadGraphModel(): never {
  throw new Error('The image check loads no graph model');
}
