/** The OCR engine's own folder inside the moderation folder. The build copies the engine's worker,
 *  loaders and binaries there from their packages (`scripts/warm-build.mts:ocrCoreFiles`) under their
 *  own names, since the engine looks for its `.wasm` beside the worker script by name; the folder's
 *  hash covers them. */
export const OCR_CORE_DIR = 'ocr-core/';

export const OCR_WORKER_FILE = 'worker.min.js';

const stem = (simd: boolean): string => (simd ? 'tesseract-core-simd-lstm' : 'tesseract-core-lstm');
/** The engine's loader for an engine with WebAssembly SIMD, or without. */
export const ocrCoreLoader = (simd: boolean): string => `${stem(simd)}.js`;
/** The binary that loader fetches. */
export const ocrCoreBinary = (simd: boolean): string => `${stem(simd)}.wasm`;

/** Each file of the folder, by its name there, with the package file it is copied from. */
export const OCR_CORE_SOURCES: Readonly<Record<string, string>> = Object.fromEntries([
  [OCR_WORKER_FILE, 'tesseract.js/dist/worker.min.js'],
  ...[false, true].flatMap((simd) => [ocrCoreLoader(simd), ocrCoreBinary(simd)].map((file) => [file, `tesseract.js-core/${file}`])),
]);
