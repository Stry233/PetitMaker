import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetSizeKey } from '../../../../platform/build/asset-sizes';
import { ORT_FILES } from '../../../../pipelines/stylize/neural/runtime-files';

const mocks = vi.hoisted(() => {
  const inputs: { dispose: ReturnType<typeof vi.fn> }[] = [];
  const gpuCreate = vi.fn();
  const wasmCreate = vi.fn();
  const runtime = (create: typeof gpuCreate) => ({
    env: { wasm: {}, logLevel: 'warning' },
    InferenceSession: { create },
    Tensor: class {
      dispose = vi.fn();
      constructor() { inputs.push(this); }
    },
  });
  return { inputs, gpuCreate, wasmCreate, runtime };
});

vi.mock('onnxruntime-web/webgpu', () => mocks.runtime(mocks.gpuCreate));
vi.mock('onnxruntime-web', () => mocks.runtime(mocks.wasmCreate));

const scope = { onmessage: null as ((event: MessageEvent) => Promise<void>) | null, postMessage: vi.fn() };

/** What the stubbed network serves: a file's size, and the headers it answers with. */
const MODEL_BYTES = 400;
const RUNTIME_BYTES = 1400;
let replies: (url: string) => { bytes: number; headers?: Record<string, string> };
let manifest: Record<string, number>;
function serve(url: string): Response {
  if (url.endsWith('asset-sizes.json')) return new Response(JSON.stringify(manifest));
  const { bytes, headers } = replies(url);
  return new Response(new Uint8Array(bytes), { headers: headers ?? { 'content-length': String(bytes) } });
}

function session() {
  const data = new Float32Array([0.2, 0.4, 0.6]);
  const output = { dims: [1, 3, 1, 1], getData: vi.fn().mockResolvedValue(data), dispose: vi.fn() };
  return {
    inputNames: ['input'], outputNames: ['output'],
    run: vi.fn().mockResolvedValue({ output }), release: vi.fn().mockResolvedValue(undefined),
    output, data,
  };
}

async function request(id = 1, calibrate = false) {
  await scope.onmessage!(new MessageEvent('message', {
    data: { id, modelUrl: '/style.onnx', width: 8, height: 8, data: new Float32Array(3 * 8 * 8), calibrate },
  }));
  return scope.postMessage.mock.calls[scope.postMessage.mock.calls.length - 1]![0];
}

/** Every message posted for request `id`, in order. */
const posted = (id: number) => scope.postMessage.mock.calls.map((call) => call[0]).filter((m) => m.id === id);
/** The steps request `id` reported, each run of one step once, then how it ended. */
const steps = (id: number) => posted(id).map((m) => m.step ?? (m.ok ? 'answer' : 'failed'))
  .filter((step: string, i: number, all: string[]) => step !== all[i - 1]);

beforeEach(async () => {
  vi.resetModules();
  mocks.gpuCreate.mockReset();
  mocks.wasmCreate.mockReset();
  mocks.inputs.length = 0;
  scope.postMessage.mockClear();
  vi.stubGlobal('self', scope);
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({}) } });
  replies = (url) => ({ bytes: url.endsWith('.onnx') ? MODEL_BYTES : RUNTIME_BYTES });
  manifest = {};
  vi.stubGlobal('fetch', vi.fn(async (url: string) => serve(url)));
  await import('../../../../pipelines/stylize/neural/neural.worker');
});
afterEach(() => vi.unstubAllGlobals());

describe('neural worker resource ownership', () => {
  it('disposes each take’s tensors while retaining its reusable model session', async () => {
    const gpu = session();
    mocks.gpuCreate.mockResolvedValue(gpu);
    const first = await request();
    expect(first).toMatchObject({ id: 1, ok: true, backend: 'webgpu', data: gpu.data });
    await request(2);
    expect(mocks.gpuCreate).toHaveBeenCalledTimes(1);
    expect(gpu.release).not.toHaveBeenCalled();
    expect(mocks.inputs).toHaveLength(2);
    for (const input of mocks.inputs) expect(input.dispose).toHaveBeenCalledTimes(1);
    expect(gpu.output.dispose).toHaveBeenCalledTimes(2);
    const answer = scope.postMessage.mock.calls.find((call) => call[0].id === 1 && call[0].ok);
    expect(answer![1]).toEqual([gpu.data.buffer]);
    expect(Array.from(first.data)).toEqual(Array.from(gpu.data));
  });

  it('releases a failed GPU session before allocating the CPU fallback', async () => {
    const gpu = session(), wasm = session();
    gpu.run.mockRejectedValue(new Error('device lost'));
    let release!: () => void;
    let releasing!: () => void;
    const released = new Promise<void>((resolve) => { releasing = resolve; });
    gpu.release.mockImplementation(() => { releasing(); return new Promise<void>(resolve => { release = resolve; }); });
    mocks.gpuCreate.mockResolvedValue(gpu);
    mocks.wasmCreate.mockResolvedValue(wasm);
    const pending = request();
    await released;
    expect(gpu.release).toHaveBeenCalledTimes(1);
    expect(mocks.inputs[0]!.dispose).toHaveBeenCalledTimes(1);
    expect(mocks.wasmCreate).not.toHaveBeenCalled();
    release();
    expect(await pending).toMatchObject({ ok: true, backend: 'wasm', gpuError: 'device lost' });
    expect(wasm.output.dispose).toHaveBeenCalledTimes(1);
    await request(2);
    expect(mocks.wasmCreate).toHaveBeenCalledTimes(1);
    expect(gpu.release).toHaveBeenCalledTimes(1);
  });

  it('disposes output tensors when downloading their pixels fails', async () => {
    const gpu = session(), wasm = session();
    gpu.output.getData.mockRejectedValue(new Error('download failed'));
    mocks.gpuCreate.mockResolvedValue(gpu);
    mocks.wasmCreate.mockResolvedValue(wasm);
    expect(await request()).toMatchObject({ ok: true, backend: 'wasm' });
    expect(gpu.output.dispose).toHaveBeenCalledTimes(1);
    expect(gpu.release).toHaveBeenCalledTimes(1);
    for (const input of mocks.inputs) expect(input.dispose).toHaveBeenCalledTimes(1);
  });

  it('allows another attempt after the fallback model fails to load', async () => {
    const gpu = session(), wasm = session();
    gpu.run.mockRejectedValue(new Error('device lost'));
    mocks.gpuCreate.mockResolvedValue(gpu);
    mocks.wasmCreate.mockRejectedValueOnce(new Error('load failed')).mockResolvedValue(wasm);
    expect(await request()).toEqual({ id: 1, ok: false, error: 'load failed' });
    expect(await request(2)).toMatchObject({ id: 2, ok: true, backend: 'wasm' });
    expect(mocks.wasmCreate).toHaveBeenCalledTimes(2);
  });

  it('reports a CPU inference failure and disposes its input without retrying', async () => {
    vi.stubGlobal('navigator', {});
    const wasm = session();
    wasm.run.mockRejectedValue(new Error('cannot run'));
    mocks.wasmCreate.mockResolvedValue(wasm);
    expect(await request()).toEqual({ id: 1, ok: false, error: 'cannot run' });
    expect(wasm.run).toHaveBeenCalledTimes(1);
    expect(mocks.gpuCreate).not.toHaveBeenCalled();
    expect(mocks.inputs[0]!.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('neural worker progress', () => {
  it('reports the runtime and weights by their bytes, the load, then the draw with its calibration on a first take', async () => {
    const gpu = session();
    mocks.gpuCreate.mockResolvedValue(gpu);
    expect(await request(1, true)).toMatchObject({ ok: true, backend: 'webgpu' });
    expect(steps(1)).toEqual(['download', 'load', 'draw', 'answer']);
    const downloads = posted(1).filter((m) => m.step === 'download');
    expect(downloads[0]).toEqual({ id: 1, step: 'download', loaded: 0, total: RUNTIME_BYTES + MODEL_BYTES });
    expect(downloads.at(-1)).toEqual({ id: 1, step: 'download', loaded: RUNTIME_BYTES + MODEL_BYTES, total: RUNTIME_BYTES + MODEL_BYTES });
    const draw = posted(1).find((m) => m.step === 'draw');
    expect(draw).toMatchObject({ backend: 'webgpu', calibration: { pixels: 256 * 256 } });
    expect(draw.calibration.ms).toBeGreaterThanOrEqual(0);
    // A warm-up and the timed calibration run on the small input before the take's own run.
    expect(gpu.run).toHaveBeenCalledTimes(3);
  });

  it('reports only the draw, with no calibration, once the style\'s session stands', async () => {
    mocks.gpuCreate.mockResolvedValue(session());
    await request(1, true);
    await request(2, true);
    expect(steps(2)).toEqual(['draw', 'answer']);
    expect(posted(2).find((m) => m.step === 'draw')).toEqual({ id: 2, step: 'draw', backend: 'webgpu' });
  });

  it('runs no calibration where the page has measured the style already', async () => {
    const gpu = session();
    mocks.gpuCreate.mockResolvedValue(gpu);
    await request(1, false);
    expect(posted(1).find((m) => m.step === 'draw')).toEqual({ id: 1, step: 'draw', backend: 'webgpu' });
    expect(gpu.run).toHaveBeenCalledTimes(1);
  });

  it('reads a compressed reply\'s length from the build\'s size manifest, and states none it cannot find', async () => {
    vi.stubGlobal('navigator', {});
    mocks.wasmCreate.mockResolvedValue(session());
    // A compressed reply's stated length counts its encoded bytes, which the body does not read to.
    replies = (url) => ({ bytes: url.endsWith('.onnx') ? MODEL_BYTES : RUNTIME_BYTES, headers: { 'content-encoding': 'br', 'content-length': '7' } });
    manifest = { 'style.onnx': MODEL_BYTES };
    await request(1);
    expect(posted(1).filter((m) => m.step === 'download').at(-1)).toEqual({ id: 1, step: 'download', loaded: RUNTIME_BYTES + MODEL_BYTES, total: null });

    vi.resetModules();
    manifest = { 'style.onnx': MODEL_BYTES, [assetSizeKey(ORT_FILES.wasm.wasm, '/')]: RUNTIME_BYTES };
    await import('../../../../pipelines/stylize/neural/neural.worker');
    await request(2);
    expect(posted(2).filter((m) => m.step === 'download').at(-1)).toEqual({ id: 2, step: 'download', loaded: RUNTIME_BYTES + MODEL_BYTES, total: RUNTIME_BYTES + MODEL_BYTES });
  });

  it('fails the take when a file will not download', async () => {
    mocks.gpuCreate.mockResolvedValue(session());
    mocks.wasmCreate.mockResolvedValue(session());
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    expect(await request()).toMatchObject({ id: 1, ok: false });
    expect(mocks.gpuCreate).not.toHaveBeenCalled();
  });
});
