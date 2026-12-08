/*
 * The inference worker: one request in (a model URL and an RGB tensor), the steps it reaches on the
 * way, then one answer (the stylized tensor). Sessions are kept per model URL, so a second take of
 * the same style pays no load. The runtime is onnxruntime-web. Where the worker has a WebGPU adapter
 * it runs the WebGPU backend (the asyncify build, 25.7 MB, just under the static hosts' 25 MiB
 * per-file limit); everywhere else, and whenever WebGPU fails to load or run a model, the
 * single-threaded WASM build is the floor (the page is not cross-origin isolated, so there are no
 * threads). Every binary ships with the app and is addressed by URL, which keeps the runtime inside
 * `script-src 'self'`. The worker fetches the runtime's binary (gzip-compressed in a web build) and the
 * weights itself, so it can count their bytes, and hands the runtime bytes rather than addresses.
 */
import { workerScope, type Keyed } from '../../../platform/async/worker-client';
import { ASSET_SIZES_FILE, assetSizeKey, type AssetSizes } from '../../../platform/build/asset-sizes';
import { siteUrl } from '../../../platform/build/site-root';
import { concatBytes } from '../../../core/base/bytes';
import { neuralBackend } from './backend';
import { ORT_FILES, type NeuralBackend } from './runtime-files';
import { runtimeBinary } from './binary';

export type { NeuralBackend } from './runtime-files';
type Ort = typeof import('onnxruntime-web');
type Session = import('onnxruntime-web').InferenceSession;
type Backend = NeuralBackend;
type Runtime = { ort: Ort; backend: Backend };
/** A small inference's time, in ms, and its input's size in pixels. */
type Calibration = { ms: number; pixels: number };
/** A model URL and an RGB tensor of `width` by `height`, the tensor transferred. `calibrate` asks a
 *  session this request opens to time one small inference, for a page with no measured time yet. */
export type NeuralRequest = { modelUrl: string; width: number; height: number; data: Float32Array; calibrate: boolean };
/** A step the worker has reached for a request before its answer: fetching the runtime's binary and
 *  the weights, `loaded` of `total` bytes (null where neither the replies nor the build's size
 *  manifest give the length); opening the session; drawing on `backend`, with the calibration
 *  inference where this request's session ran one. */
export type NeuralProgress =
  | { step: 'download'; loaded: number; total: number | null }
  | { step: 'load' }
  | { step: 'draw'; backend: Backend; calibration?: Calibration };
/** The answer: the stylized tensor, transferred, with the backend that ran it and why WebGPU was
 *  not used. */
export type NeuralAnswer = { ok: true; data: Float32Array; width: number; height: number; backend: Backend; gpuError?: string } | { ok: false; error: string };
export type NeuralReply = NeuralProgress | NeuralAnswer;

const scope = workerScope<Keyed<NeuralRequest>, Keyed<NeuralReply>>();
type Report = (progress: NeuralProgress) => void;

const runtimes = new Map<Backend, Promise<Runtime>>();
/** The backends whose runtime has started, which reads its binary once. */
const started = new Set<Backend>();
/** Why WebGPU was not used, when it was not: for the harness, and for a bug report. */
let gpuError: string | undefined;
type Opened = { session: Session; runtime: Runtime; calibration?: Calibration };
const sessions = new Map<string, Promise<Opened>>();

/** The calibration input's edge, in pixels: about a thirty-sixth of a 1536 square's work. */
const CALIBRATION_EDGE = 256;
/** How often a download reports its bytes, in ms. */
const BYTES_EVERY_MS = 100;

/** Errors only. The runtime's warnings describe its own choices (it keeps shape arithmetic on the
 *  CPU beside a GPU session by design) and each arrives with a full stack, which is noise for anyone
 *  with the console open. */
function quiet(ort: Ort): void {
  ort.env.logLevel = 'error';
}

function runtime(backend: Backend): Promise<Runtime> {
  let r = runtimes.get(backend);
  if (!r) {
    r = (async () => {
      if (backend === 'webgpu') {
        const ort = await import('onnxruntime-web/webgpu');
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.wasmPaths = { mjs: ORT_FILES.webgpu.mjs };
        quiet(ort as unknown as Ort);
        return { ort: ort as unknown as Ort, backend };
      }
      const ort = await import('onnxruntime-web');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = { mjs: ORT_FILES.wasm.mjs };
      quiet(ort);
      return { ort, backend };
    })();
    runtimes.set(backend, r);
    r.catch(() => runtimes.delete(backend));
  }
  return r;
}

/** The build's size manifest, read once, and only for a reply that states no plain length. */
let manifest: Promise<AssetSizes> | null = null;
function assetSizes(): Promise<AssetSizes> {
  manifest ??= fetch(siteUrl(ASSET_SIZES_FILE), { cache: 'no-cache' })
    .then((reply) => (reply.ok ? reply.json() as Promise<unknown> : null))
    .then((parsed) => (parsed && typeof parsed === 'object' ? parsed as AssetSizes : {}))
    .catch(() => ({}));
  return manifest;
}

/** The bytes `reply`'s body reads to, or null: a compressed reply's stated length counts its encoded
 *  bytes, so the manifest's size as built stands in for it. */
async function lengthOf(url: string, reply: Response): Promise<number | null> {
  const encoding = reply.headers.get('content-encoding');
  const stated = Number(reply.headers.get('content-length'));
  if ((!encoding || encoding === 'identity') && stated > 0) return stated;
  const built = (await assetSizes())[assetSizeKey(url)];
  return typeof built === 'number' && built > 0 ? built : null;
}

async function readCounted(reply: Response, heard: (bytes: number) => void): Promise<Uint8Array> {
  if (!reply.body) {
    const bytes = new Uint8Array(await reply.arrayBuffer());
    heard(bytes.byteLength);
    return bytes;
  }
  const reader = reply.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      chunks.push(next.value);
      size += next.value.byteLength;
      heard(next.value.byteLength);
    }
  } finally { reader.releaseLock(); }
  return concatBytes(chunks, size);
}

/** Fetches `urls` together, reporting the bytes read across them all: the total stands once every
 *  reply's length is known. */
async function download(urls: readonly string[], report: Report): Promise<Uint8Array[]> {
  const replies = await Promise.all(urls.map(async (url) => {
    const reply = await fetch(url);
    if (!reply.ok) throw new Error(`${url} answered ${reply.status}`);
    return reply;
  }));
  const lengths = await Promise.all(replies.map((reply, i) => lengthOf(urls[i]!, reply)));
  const total = lengths.every((n) => n !== null) ? lengths.reduce<number>((sum, n) => sum + n!, 0) : null;
  let loaded = 0;
  let told = -Infinity;
  const tell = (force: boolean) => {
    const now = performance.now();
    if (!force && now - told < BYTES_EVERY_MS) return;
    told = now;
    report({ step: 'download', loaded: total === null ? loaded : Math.min(loaded, total), total });
  };
  tell(true);
  const bodies = await Promise.all(replies.map((reply) => readCounted(reply, (bytes) => { loaded += bytes; tell(false); })));
  tell(true);
  return bodies;
}

/** Times one inference on a small grey input, after a first one that carries a session's one-time
 *  costs (WebGPU compiles its kernels on a session's first run). */
async function calibrate(opened: Opened): Promise<Calibration> {
  const n = CALIBRATION_EDGE;
  const input = new Float32Array(3 * n * n).fill(0.5);
  await infer(opened, input, n, n);
  const at = performance.now();
  await infer(opened, input, n, n);
  return { ms: performance.now() - at, pixels: n * n };
}

async function open(modelUrl: string, backend: Backend, report: Report, calibrated: boolean): Promise<Opened> {
  const binary = started.has(backend) ? [] : [ORT_FILES[backend].wasm];
  const [rt, files] = await Promise.all([runtime(backend), download([...binary, modelUrl], report)]);
  report({ step: 'load' });
  const wasm = rt.ort.env.wasm as { wasmBinary?: Uint8Array };
  if (binary.length > 0) wasm.wasmBinary = await runtimeBinary(files[0]!);
  let session: Session;
  try {
    session = await rt.ort.InferenceSession.create(files[files.length - 1]!, { executionProviders: [backend] });
  } finally { delete wasm.wasmBinary; }
  started.add(backend);
  const opened: Opened = { session, runtime: rt };
  if (!calibrated) return opened;
  try {
    return { ...opened, calibration: await calibrate(opened) };
  } catch (err) {
    // A session that cannot run the model is released before another backend allocates one.
    await session.release();
    throw err;
  }
}

function cacheSession(modelUrl: string, promise: Promise<Opened>) {
  sessions.set(modelUrl, promise);
  void promise.catch(() => {
    if (sessions.get(modelUrl) === promise) sessions.delete(modelUrl);
  });
  return promise;
}

/** The style's session, and whether this request opened it, which makes its calibration this
 *  request's to report. */
function session(modelUrl: string, report: Report, calibrated: boolean): { opened: Promise<Opened>; fresh: boolean } {
  const s = sessions.get(modelUrl);
  if (s) return { opened: s, fresh: false };
  const opened = (async () => {
    if (await neuralBackend() === 'webgpu') {
      try { return await open(modelUrl, 'webgpu', report, calibrated); } catch (err) { gpuError = err instanceof Error ? err.message : String(err); }
    } else {
      gpuError = 'no WebGPU adapter in the worker';
    }
    return open(modelUrl, 'wasm', report, calibrated);
  })();
  void cacheSession(modelUrl, opened);
  return { opened, fresh: true };
}

async function infer({ session: sess, runtime: rt }: Opened, data: Float32Array, width: number, height: number) {
  const input = new rt.ort.Tensor('float32', data, [1, 3, height, width]);
  let result: import('onnxruntime-web').InferenceSession.ReturnType | undefined;
  try {
    result = await sess.run({ [sess.inputNames[0]!]: input });
    const out = result[sess.outputNames[0]!]!;
    const [, , h, w] = out.dims as number[];
    return { data: (await out.getData()) as Float32Array, width: w!, height: h!, backend: rt.backend };
  } finally {
    input.dispose();
    for (const tensor of Object.values(result ?? {})) tensor.dispose();
  }
}

async function draw({ opened, fresh }: ReturnType<typeof session>, report: Report, data: Float32Array, width: number, height: number) {
  const ready = await opened;
  report({ step: 'draw', backend: ready.runtime.backend, ...(fresh && ready.calibration ? { calibration: ready.calibration } : {}) });
  return infer(ready, data, width, height);
}

scope.listen(async ({ id, modelUrl, width, height, data, calibrate: calibrated }) => {
  const report: Report = (progress) => scope.post({ id, ...progress });
  try {
    let r: Awaited<ReturnType<typeof infer>>;
    try {
      r = await draw(session(modelUrl, report, calibrated), report, data, width, height);
    } catch (err) {
      // A WebGPU session that opened but cannot run this model (an unsupported op, a lost device)
      // is replaced by a WASM one, once; a WASM failure is the answer.
      const cur = await sessions.get(modelUrl)?.catch(() => null);
      if (!cur || cur.runtime.backend === 'wasm') throw err;
      gpuError = err instanceof Error ? err.message : String(err);
      sessions.delete(modelUrl);
      // Release GPU allocations before the fallback creates another model session.
      await cur.session.release();
      const fallback = cacheSession(modelUrl, open(modelUrl, 'wasm', report, calibrated));
      r = await draw({ opened: fallback, fresh: true }, report, data, width, height);
    }
    scope.post({ id, ok: true, ...r, ...(gpuError ? { gpuError } : {}) }, [r.data.buffer]);
  } catch (err) {
    scope.post({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});
