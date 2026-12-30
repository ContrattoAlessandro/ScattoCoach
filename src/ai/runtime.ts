import type * as Ort from 'onnxruntime-web';
import asyncifyWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import cpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import jspiWasm from 'onnxruntime-web/ort-wasm-simd-threaded.jspi.wasm?url';
import modelList from './data/models.json';
import { fetchStored, missingBytes, pruneStored, type StoredFile } from './modelStore';
import type { ModelKey, Runner, TensorInput, TensorOutput } from './runner';
import { widenModel } from './widen';

export type Backend = 'webgpu' | 'cpu';

export interface DeviceInfo {
  backend: Backend;
  /** La GPU sa calcolare a 16 bit: modelli piu' veloci. */
  half: boolean;
  name: string;
}

/** Tre versioni del motore: la piu' leggera adatta al telefono (dimensioni di onnxruntime-web 1.31.1). */
const RUNTIMES = {
  jspi: { url: jspiWasm, bytes: 17920659 },
  asyncify: { url: asyncifyWasm, bytes: 28747738 },
  cpu: { url: cpuWasm, bytes: 14848852 },
} as const satisfies Record<string, StoredFile>;
type RuntimeKind = keyof typeof RUNTIMES;

export type FileKey = ModelKey | 'positions';

export function modelFile(key: FileKey): StoredFile {
  const { file, bytes, version } = modelList[key];
  return { url: `${import.meta.env.BASE_URL}models/${file}?v=${version}`, bytes };
}

interface GpuAdapterLike {
  features: { has(name: string): boolean };
  info?: { vendor?: string; architecture?: string; description?: string; isFallbackAdapter?: boolean };
}

export async function detectDevice(forceCpu = false): Promise<DeviceInfo> {
  const cpu: DeviceInfo = { backend: 'cpu', half: false, name: 'processore' };
  const gpu = (navigator as { gpu?: { requestAdapter(options?: object): Promise<GpuAdapterLike | null> } }).gpu;
  if (forceCpu || !gpu) return cpu;
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter || adapter.info?.isFallbackAdapter) return cpu;
    const { vendor, architecture, description } = adapter.info ?? {};
    return {
      backend: 'webgpu',
      half: adapter.features.has('shader-f16'),
      name: description || [vendor, architecture].filter(Boolean).join(' ') || 'GPU',
    };
  } catch {
    return cpu;
  }
}

function runtimeKind(device: DeviceInfo): RuntimeKind {
  if (device.backend === 'cpu') return 'cpu';
  return 'Suspending' in WebAssembly && 'promising' in WebAssembly ? 'jspi' : 'asyncify';
}

const FILE_KEYS: readonly FileKey[] = ['judge', 'positions', 'scene', 'faces', 'depth'];

export function requiredFiles(device: DeviceInfo): StoredFile[] {
  return [RUNTIMES[runtimeKind(device)], ...FILE_KEYS.map(modelFile)];
}

export const bytesToDownload = (device: DeviceInfo) => missingBytes(requiredFiles(device));

export interface EngineTiming {
  runs: number;
  /** Media mobile in millisecondi. */
  average: number;
}

/** Sessioni onnxruntime per i quattro modelli, eseguite una alla volta. */
export class Engine implements Runner {
  readonly device: DeviceInfo;
  readonly timings: Partial<Record<ModelKey, EngineTiming>> = {};
  private readonly ort: typeof Ort;
  private readonly sessions = new Map<ModelKey, Ort.InferenceSession>();
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(ort: typeof Ort, device: DeviceInfo) {
    this.ort = ort;
    this.device = device;
  }

  static async create(device: DeviceInfo, onProgress?: (loadedBytes: number) => void): Promise<Engine> {
    const kind = runtimeKind(device);
    const wasm = await fetchStored(RUNTIMES[kind], onProgress);
    const ort: typeof Ort =
      kind === 'jspi'
        ? await import('onnxruntime-web/jspi')
        : kind === 'asyncify'
          ? await import('onnxruntime-web/webgpu')
          : await import('onnxruntime-web/wasm');
    ort.env.logLevel = 'error';
    ort.env.wasm.wasmBinary = wasm;
    // GitHub Pages non permette la memoria condivisa: un solo thread.
    ort.env.wasm.numThreads = 1;
    void pruneStored(requiredFiles(device).map((file) => file.url));
    return new Engine(ort, device);
  }

  has(model: ModelKey): boolean {
    return this.sessions.has(model);
  }

  /** Libera la memoria della GPU prima di riprovare con un'altra configurazione. */
  async release(): Promise<void> {
    const open = [...this.sessions.values()];
    this.sessions.clear();
    await this.enqueue(() => Promise.allSettled(open.map((session) => session.release())));
  }

  async load(model: ModelKey, bytes: Uint8Array): Promise<void> {
    // YuNet e' minuscolo: sulla CPU e' piu' rapido che preparare decine di passaggi GPU.
    const onGpu = this.device.backend === 'webgpu' && model !== 'faces';
    const data = onGpu && this.device.half ? bytes : widenModel(bytes);
    const session = await this.enqueue(() =>
      this.ort.InferenceSession.create(data, {
        executionProviders: [onGpu ? 'webgpu' : 'wasm'],
        graphOptimizationLevel: 'all',
        logSeverityLevel: 3,
      }),
    );
    this.sessions.set(model, session);
  }

  run(model: ModelKey, feeds: Record<string, TensorInput>, fetches: readonly string[]): Promise<Record<string, TensorOutput>> {
    return this.enqueue(async () => {
      const session = this.sessions.get(model);
      if (!session) throw new Error(`Modello ${model} non pronto`);
      const inputs: Record<string, Ort.Tensor> = {};
      for (const [name, { data, dims }] of Object.entries(feeds)) {
        inputs[name] =
          data instanceof BigInt64Array
            ? new this.ort.Tensor('int64', data, dims)
            : new this.ort.Tensor('float32', data, dims);
      }
      const start = performance.now();
      const result = await session.run(inputs, [...fetches]);
      this.record(model, performance.now() - start);
      const out: Record<string, TensorOutput> = {};
      for (const name of fetches) {
        const tensor = result[name];
        out[name] = { data: tensor.data as Float32Array, dims: tensor.dims };
      }
      return out;
    });
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private record(model: ModelKey, elapsed: number): void {
    const known = this.timings[model];
    this.timings[model] = known
      ? { runs: known.runs + 1, average: known.runs < 2 ? elapsed : known.average * 0.8 + elapsed * 0.2 }
      : { runs: 1, average: elapsed };
  }
}
