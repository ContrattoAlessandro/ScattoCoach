import type { EngineStatus, WorkerMethods, WorkerReply, WorkerRequest } from './protocol';

type Method = keyof WorkerMethods;
type Args<M extends Method> = Parameters<WorkerMethods[M]> extends [] ? [] : [args: Parameters<WorkerMethods[M]>[0], transfer?: Transferable[]];

export interface PlanProgress {
  done: number;
  total: number;
  label: string;
}

const INITIAL: EngineStatus = { phase: 'checking', device: null, missing: 0, progress: 0, loaded: [], fallback: null, error: null };

/** Parla con il worker: una sola istanza per tutta l'app, creata al primo uso. */
class EngineClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private readonly statusListeners = new Set<() => void>();
  private readonly progressListeners = new Set<(progress: PlanProgress) => void>();
  private current: EngineStatus = INITIAL;

  readonly subscribe = (listener: () => void) => {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  };

  readonly status = () => this.current;

  onPlanProgress(listener: (progress: PlanProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  call<M extends Method>(method: M, ...[args, transfer]: Args<M>): Promise<ReturnType<WorkerMethods[M]>> {
    const worker = this.open();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      worker.postMessage({ id, method, args } as WorkerRequest, transfer ?? []);
    });
  }

  private open(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'scattocoach-ai' });
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if ('event' in data) {
        if (data.event === 'status') {
          this.current = data.status;
          for (const listener of this.statusListeners) listener();
        } else for (const listener of this.progressListeners) listener(data);
        return;
      }
      const waiting = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.ok) waiting?.resolve(data.result);
      else waiting?.reject(new Error(data.error));
    };
    worker.onerror = (event) => this.fail(event.message || 'Il motore si è fermato');
    this.worker = worker;
    return worker;
  }

  /** Riparte da zero: serve quando la GPU viene tolta all'app (es. dopo un passaggio in background). */
  async restart(forceCpu: boolean): Promise<void> {
    this.fail('Riavvio del motore');
    this.current = { ...INITIAL, phase: 'loading' };
    for (const listener of this.statusListeners) listener();
    await this.call('check', { forceCpu });
    await this.call('load');
  }

  private fail(message: string): void {
    this.current = { ...this.current, phase: 'failed', error: message };
    for (const { reject } of this.pending.values()) reject(new Error(message));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    for (const listener of this.statusListeners) listener();
  }
}

export const engineClient = new EngineClient();
