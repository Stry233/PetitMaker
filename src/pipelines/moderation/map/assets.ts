/**
 * Every file the map check loads besides its code, named once for the check itself and for the
 * page's prefetch: the model, the OCR data and the OCR engine under the site's moderation folder
 * (content-hashed in web builds, so the host caches it as immutable), and the image backend's
 * binaries Vite emits as hashed assets. URL imports only: nothing here loads a runtime.
 */
import tfWasm from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url';
import tfSimd from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url';
import tfThreaded from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-threaded-simd.wasm?url';
import { OCR_CORE_DIR, OCR_WORKER_FILE, ocrCoreBinary, ocrCoreLoader } from './ocr-core';

/** The image classifier's backend binaries, by the names the backend asks for. */
export const TF_WASM_PATHS = {
  'tfjs-backend-wasm.wasm': tfWasm,
  'tfjs-backend-wasm-simd.wasm': tfSimd,
  'tfjs-backend-wasm-threaded-simd.wasm': tfThreaded,
} as const;

/** The OCR engine in the moderation folder at `base` for a WebAssembly engine with SIMD, or without
 *  it: the worker script, the loader it imports and the binary the loader fetches. */
export function ocrEngineUrls(base: string, simd: boolean): { worker: string; core: string; binary: string } {
  const at = (file: string) => new URL(`${OCR_CORE_DIR}${file}`, base).href;
  return { worker: at(OCR_WORKER_FILE), core: at(ocrCoreLoader(simd)), binary: at(ocrCoreBinary(simd)) };
}

/** OCR languages, in the order the engine reads them. */
export const OCR_LANGUAGES = ['eng', 'chi_sim', 'chi_tra'] as const;

export const NSFW_MODEL = 'nsfw/model.json';
/** Every file under the moderation folder the check reads; `nsfw/model.json` names its weights. */
export const MAP_CHECK_DATA = [NSFW_MODEL, 'nsfw/weights.bin', ...OCR_LANGUAGES.map((lang) => `ocr/${lang}.traineddata.gz`)];

/** The moderation folder's absolute URL. */
export function mapCheckAssetBase(): string {
  const dir = typeof __PETIT_MODERATION_DIR__ === 'string' ? __PETIT_MODERATION_DIR__ : 'moderation/';
  return new URL(`${import.meta.env.BASE_URL}${dir}`, location.origin).href;
}

/** The binaries the map check fetches in this browser: the image backend without threads (the page is not
 *  cross-origin isolated) and one OCR engine. */
export function mapCheckRuntimeUrls(simd: boolean): string[] {
  const ocr = ocrEngineUrls(mapCheckAssetBase(), simd);
  return [simd ? tfSimd : tfWasm, ocr.worker, ocr.core, ocr.binary];
}
