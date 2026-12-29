// Runs the gate builder in its worker (worker.ts). One build at a time; cancel terminates the worker (the next build
// starts a fresh one). Errors come back as GateBuildError with the GateSynthError's name, code, params and line.
// A worker that cannot start (Vite's dev server puts React Refresh, which needs window, into a worker importing .tsx
// parts; the simulation worker falls back the same way) makes this and every later build run in place, on the page.
import type { GateBuild, GateBuildOptions } from '../gatesynth/build';
import type { StoredNetlist } from '../hdl/types';
import type { BuildFailure, BuildReply } from './protocol';

export class GateBuildError extends Error {
  readonly code: string | undefined;
  readonly params: Record<string, string | number>;
  readonly line: number | undefined;
  constructor(f: BuildFailure) {
    super(f.message);
    this.name = f.name;
    this.code = f.code;
    this.params = f.params ?? {};
    this.line = f.line;
  }
}

let worker: Worker | null = null;
let nextId = 0;
let workerBroken = false;
/** The current worker has answered once: it started */
let startedOnce = false;

/** The build on the page's thread (the builder loaded on first use) */
async function buildInPlace(stored: StoredNetlist, options: GateBuildOptions): Promise<GateBuild> {
  const { storedToGates } = await import('../gatesynth');
  try {
    return storedToGates(stored, options);
  } catch (e) {
    const x = e as Error & { code?: string; params?: Record<string, string | number>; line?: number };
    throw x?.name === 'GateSynthError' ? new GateBuildError({ name: x.name, message: x.message, code: x.code, params: x.params, line: x.line }) : e;
  }
}

function stop(): void {
  worker?.terminate();
  worker = null;
  startedOnce = false;
}

export function buildInWorker(stored: StoredNetlist, options: GateBuildOptions, signal?: AbortSignal): Promise<GateBuild> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
    if (workerBroken || typeof Worker === 'undefined') return void buildInPlace(stored, options).then(resolve, reject);
    worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'lds-gate-builder' });
    const w = worker;
    const id = ++nextId;
    let answered = startedOnce;
    const done = () => {
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };
    const onMessage = (e: MessageEvent<BuildReply>) => {
      if ('ready' in e.data) {
        answered = startedOnce = true;
        return;
      }
      if (e.data.id !== id) return;
      done();
      if (e.data.ok) resolve(e.data.build);
      else reject(new GateBuildError(e.data.error));
    };
    const onError = (e: ErrorEvent) => {
      done();
      stop();
      // (a worker that never said it was ready did not start: build here; one that stopped while building failed)
      if (!answered) {
        workerBroken = true;
        console.warn(`The gate builder worker did not start (${e.message}); building on the page`);
        void buildInPlace(stored, options).then(resolve, reject);
      } else reject(new Error(e.message || 'The gate builder worker stopped'));
    };
    const onAbort = () => {
      done();
      stop();
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    signal?.addEventListener('abort', onAbort);
    w.postMessage({ id, stored, options });
  });
}
