// The web edition's RV32I compiler (v2.0 step C-7), the page side: rv32iCompile.ts uses it when there is no
// desktop bridge. clang + ld.lld (WebAssembly, see scripts/fetch-web-clang.mjs) are served next to the page in
// rv32i-clang/ and run in a Worker (worker.ts), whose bundle carries the toolchain/rv32i files.
//
// Downloading (about 34 MB) needs the user's agreement once, like the FPGA tools (ToolDownloadDialog). The
// checked files are kept in Cache Storage, so later visits do not download them again.
import type { Rv32iCompileResult, Rv32iCompilerStatus, Rv32iOptimization, Rv32iTarget } from '../rv32iCompile';
import pack from './pack.json';
import type { CompileMessage, WorkerMessage } from './protocol';
import buildSpec from '../../../toolchain/rv32i/build.json';

/** About what the first compile downloads (the files are served compressed) */
export const WEB_CLANG_DOWNLOAD_MB = pack.downloadMB;
export const WEB_CLANG_DISPLAY_NAME = `clang ${pack.llvm} (WebAssembly)`;

const CONSENT_KEY = 'lds.rv32iClang.consent';
const CACHE_NAME = `lds-rv32i-clang-${pack.release}`;
const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000; // the first compile includes the download
const MAX_TIMEOUT_MS = 5 * 60 * 1000;

const baseUrl = () => new URL(`${import.meta.env.BASE_URL}rv32i-clang/`, document.baseURI).href;

/** The browser can run it: Workers, WebAssembly and Web Crypto (a secure context) */
export function webClangSupported(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && !!globalThis.crypto?.subtle;
}

/** Whether the user agreed to the download (remembered for this release) */
export function webClangConsented(): boolean {
  try {
    return localStorage.getItem(CONSENT_KEY) === pack.release;
  } catch {
    return false;
  }
}

export function grantWebClangConsent(): void {
  try {
    localStorage.setItem(CONSENT_KEY, pack.release);
  } catch {
    /* private mode: asked again next time */
  }
}

/** Whether the compiler is served here: reads rv32i-clang/index.json (a few hundred bytes, never the tools) */
export async function webClangStatus(): Promise<Rv32iCompilerStatus> {
  const targets = [buildSpec.defaultTarget, ...Object.keys(buildSpec.targets).filter((t) => t !== buildSpec.defaultTarget)] as Rv32iTarget[];
  const base = {
    optimizations: ['-O0', '-O1', '-O2', '-Os'] as Rv32iOptimization[],
    default: buildSpec.optimization as Rv32iOptimization,
    targets,
    defaultTarget: buildSpec.defaultTarget as Rv32iTarget,
  };
  if (!webClangSupported()) return { available: false, reason: 'no-desktop', ...base };
  try {
    const res = await fetch(new URL('index.json', baseUrl()), { cache: 'no-cache' });
    const index = res.ok ? ((await res.json()) as { release?: string }) : null;
    if (index?.release !== pack.release) return { available: false, reason: 'no-web', ...base };
  } catch {
    return { available: false, reason: 'no-web', ...base };
  }
  return { available: true, clang: WEB_CLANG_DISPLAY_NAME, source: 'web', version: `clang version ${pack.llvm} (WebAssembly)`, ...base };
}

export interface WebCompileProgress {
  phase: 'download' | 'compile';
  /** download: bytes so far and in all; compile: step index and steps in all */
  done: number;
  total: number;
  file?: string;
}

let worker: Worker | null = null;
let nextId = 0;

function freshWorker(): Worker {
  worker ??= new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'lds-rv32i-clang' });
  return worker;
}

function stopWorker(): void {
  worker?.terminate();
  worker = null;
}

/** Compiles in the Worker. Same result shape as the desktop app; cancel and the time limit stop the Worker. */
export function compileWithWebClang(
  req: { files: Record<string, string | Uint8Array>; optimization?: Rv32iOptimization; target?: Rv32iTarget; timeoutMs?: number },
  signal?: AbortSignal,
  onProgress?: (p: WebCompileProgress) => void,
): Promise<Rv32iCompileResult> {
  const fail = (kind: NonNullable<Rv32iCompileResult['error']>['kind'], message: string): Rv32iCompileResult => ({ ok: false, log: '', diagnostics: [], error: { kind, message } });
  if (signal?.aborted) return Promise.resolve(fail('cancelled', 'Cancelled'));
  const started = Date.now();
  const timeoutMs = Number.isFinite(req.timeoutMs) && (req.timeoutMs as number) > 0 ? Math.min(req.timeoutMs as number, MAX_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
  return new Promise((resolve) => {
    const w = freshWorker();
    const id = ++nextId;
    let settled = false;
    const finish = (r: Rv32iCompileResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      w.removeEventListener('message', onMessage);
      w.removeEventListener('error', onError);
      resolve(r);
    };
    const onAbort = () => {
      stopWorker();
      finish(fail('cancelled', 'Cancelled'));
    };
    const timer = setTimeout(() => {
      stopWorker();
      finish(fail('timeout', `Stopped after ${timeoutMs} ms`));
    }, timeoutMs);
    const onError = (e: ErrorEvent) => {
      stopWorker();
      finish(fail('internal', e.message || 'The compiler worker stopped'));
    };
    const onMessage = (e: MessageEvent<WorkerMessage>) => {
      const m = e.data;
      if (m.id !== id) return;
      if (m.type === 'download') onProgress?.({ phase: 'download', done: m.loaded, total: m.total });
      else if (m.type === 'step') onProgress?.({ phase: 'compile', done: m.index, total: m.total, file: m.file });
      else if (m.type === 'done') finish({ ...m.result, durationMs: Date.now() - started });
      else {
        // A Worker that failed to load the tools is dropped, so the next compile starts clean
        stopWorker();
        finish(fail(m.kind === 'internal' ? 'internal' : 'no-clang', m.message));
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    w.addEventListener('message', onMessage);
    w.addEventListener('error', onError);
    const msg: CompileMessage = {
      type: 'compile',
      id,
      baseUrl: baseUrl(),
      pins: pack.files,
      cacheName: CACHE_NAME,
      files: req.files,
      optimization: req.optimization,
      target: req.target,
    };
    w.postMessage(msg);
  });
}
