// v5 compiled gate islands: the kernel's wasm builder (kernel/island/builder.ts) inside the simulation worker.
// The worker has no IPC, so a build goes through the page: the worker posts the request (islandWasm), the page asks
// the desktop app (window.ldsIsland, electron/preload.cjs -> electron/islandWasm.cjs) and posts the bytes back,
// transferred. The page first says that it can build (islandWasmHost); without that (the web) the worker registers no
// builder and the islands stay on their JS backend.
import { setIslandWasmBuilder, type IslandWasmRequest } from '../kernel/island/builder';
import { setKernelIsland } from '../kernel/island/flag';
import type { FromWorker, IslandWasmFromWorker, IslandWasmToWorker, ToWorker } from './protocol';

/** A request the page has not answered after this long resolves to no wasm (ms) */
const ANSWER_MS = 3 * 60 * 1000;

// ---- the worker's side

const waiting = new Map<number, (bytes: Uint8Array | undefined) => void>();
let nextId = 0;

/**
 * The worker's handling of a page message: true when it was one of the island's (worker.ts then passes it no
 * further). post sends to the page.
 */
export function islandWasmInWorker(m: ToWorker | IslandWasmToWorker, post: (m: IslandWasmFromWorker) => void): m is IslandWasmToWorker {
  if (m.type === 'islandWasmHost') {
    setIslandWasmBuilder(
      ({ key, source }: IslandWasmRequest) =>
        new Promise<Uint8Array | undefined>((resolve) => {
          const id = ++nextId;
          const timer = setTimeout(() => settle(id, undefined), ANSWER_MS);
          waiting.set(id, (bytes) => {
            clearTimeout(timer);
            resolve(bytes);
          });
          post({ type: 'islandWasm', id, key, source });
        }),
    );
    return true;
  }
  if (m.type === 'islandKernel') {
    setKernelIsland(m.on);
    return true;
  }
  if (m.type === 'islandWasm') {
    settle(m.id, m.bytes ? new Uint8Array(m.bytes) : undefined);
    return true;
  }
  return false;
}

function settle(id: number, bytes: Uint8Array | undefined): void {
  const done = waiting.get(id);
  if (!done) return;
  waiting.delete(id);
  done(bytes);
}

// ---- the page's side

interface IslandBuildResult {
  ok: boolean;
  wasm?: Uint8Array;
  cached?: boolean;
  error?: { kind: string; message: string };
  log?: string;
}
interface LdsIslandBridge {
  buildWasm(req: IslandWasmRequest): Promise<IslandBuildResult>;
}

const bridge = (): LdsIslandBridge | undefined =>
  typeof window === 'undefined' ? undefined : (window as unknown as { ldsIsland?: LdsIslandBridge }).ldsIsland;

/** Tells a new worker that the page can build islands' wasm, when it can (the desktop app) */
export function offerIslandWasm(worker: Worker): void {
  if (bridge()) worker.postMessage({ type: 'islandWasmHost' } satisfies IslandWasmToWorker);
}

/** The page's handling of a worker message: true when it was an island's build request (answered asynchronously) */
export function islandWasmOnPage(worker: Worker, m: FromWorker | IslandWasmFromWorker): m is IslandWasmFromWorker {
  if (m.type !== 'islandWasm') return false;
  const req = m;
  const answer = (bytes: Uint8Array | undefined) => {
    // A buffer of its own, to transfer (the bytes may be a view into a larger one)
    const buf = bytes && bytes.byteLength > 0 ? bytes.slice().buffer : null;
    worker.postMessage({ type: 'islandWasm', id: req.id, bytes: buf } satisfies IslandWasmToWorker, buf ? [buf] : []);
  };
  const b = bridge();
  if (!b) {
    answer(undefined);
    return true;
  }
  b.buildWasm({ key: req.key, source: req.source }).then(
    (r) => {
      if (!r?.ok || !r.wasm) console.warn('island wasm build failed:', r?.error?.kind, r?.error?.message, r?.log ?? '');
      answer(r?.ok ? r.wasm : undefined);
    },
    (err) => {
      console.warn('island wasm build failed:', err);
      answer(undefined);
    },
  );
  return true;
}
