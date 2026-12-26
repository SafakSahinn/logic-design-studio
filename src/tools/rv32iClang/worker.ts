// The Worker of the in-browser RV32I compiler (v2.0 step C-7): downloads clang + ld.lld once, checks every file
// against the hashes of pack.json, keeps the compiled WebAssembly modules for the next compiles and runs core.ts.
// web.ts stops it (terminate) to cancel a compile or end one that runs past its time limit.
/// <reference lib="webworker" />
import { bindModule, compileRv32iWithClang, rv32iToolchainFileNames, rv32iToolchainWants, type ClangTools, type EmscriptenFactory, type Rv32iToolchain } from './core';
import type { CompileMessage, WorkerMessage } from './protocol';
import buildSpec from '../../../toolchain/rv32i/build.json';

// Only Vite bundles this file (the Node tests read toolchain/rv32i from disk), so import.meta.glob is fine here.
// The folders too: the FreeRTOS targets build toolchain/rv32i/freertos/... with the program.
const TOOLCHAIN_PREFIX = '../../../toolchain/rv32i/';
const toolchainTexts = import.meta.glob<string>(['../../../toolchain/rv32i/**/*', '!**/*.md', '!**/LICENSE*'], { query: '?raw', import: 'default', eager: true });

/** The toolchain/rv32i files the build uses, by their path in toolchain/rv32i */
function toolchain(): Rv32iToolchain {
  const build = buildSpec as Rv32iToolchain['build'];
  const byName = Object.fromEntries(Object.entries(toolchainTexts).map(([p, text]) => [p.slice(TOOLCHAIN_PREFIX.length), text]));
  const files: Record<string, string> = {};
  for (const name of rv32iToolchainFileNames(build)) {
    if (typeof byName[name] !== 'string') throw new Error(`toolchain/rv32i/${name} is missing from the bundle`);
    files[name] = byName[name];
  }
  for (const [name, text] of Object.entries(byName)) if (rv32iToolchainWants(build, name)) files[name] = text;
  return { build, files };
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;
const post = (m: WorkerMessage) => ctx.postMessage(m);

class PackError extends Error {
  readonly kind: 'download' | 'integrity';
  constructor(kind: 'download' | 'integrity', message: string) {
    super(message);
    this.kind = kind;
  }
}

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** The files of the pack, each checked once: from Cache Storage when an earlier visit stored them, else downloaded */
async function loadFiles(msg: CompileMessage): Promise<Record<string, Uint8Array>> {
  const names = Object.keys(msg.pins);
  const total = names.reduce((s, n) => s + msg.pins[n].bytes, 0);
  const progress: Record<string, number> = {};
  const report = () => post({ type: 'download', id: msg.id, loaded: Object.values(progress).reduce((s, n) => s + n, 0), total });
  let cache: Cache | null = null;
  try {
    cache = msg.cacheName && typeof caches !== 'undefined' ? await caches.open(msg.cacheName) : null;
  } catch {
    cache = null; // storage refused (private mode): download every time
  }

  const one = async (name: string): Promise<[string, Uint8Array]> => {
    const pin = msg.pins[name];
    const url = new URL(name, msg.baseUrl).href;
    const check = async (bytes: Uint8Array) => bytes.length === pin.bytes && hex(await crypto.subtle.digest('SHA-256', bytes as BufferSource)) === pin.sha256;
    const cached = cache ? await cache.match(url) : undefined;
    if (cached) {
      const bytes = new Uint8Array(await cached.arrayBuffer());
      if (await check(bytes)) {
        progress[name] = pin.bytes;
        report();
        return [name, bytes];
      }
      await cache?.delete(url);
    }
    let res: Response;
    try {
      res = await fetch(url);
    } catch (e) {
      throw new PackError('download', `${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (!res.ok || !res.body) throw new PackError('download', `${name}: HTTP ${res.status}`);
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      progress[name] = Math.min(got, pin.bytes);
      report();
    }
    const bytes = new Uint8Array(got);
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    if (!(await check(bytes))) throw new PackError('integrity', `${name}: the file does not match its pinned SHA-256`);
    try {
      await cache?.put(url, new Response(bytes as BodyInit, { headers: { 'Content-Type': res.headers.get('Content-Type') ?? 'application/octet-stream' } }));
    } catch {
      /* quota: the next visit downloads again */
    }
    return [name, bytes];
  };
  return Object.fromEntries(await Promise.all(names.map(one)));
}

async function importModule(code: Uint8Array): Promise<EmscriptenFactory> {
  const url = URL.createObjectURL(new Blob([code as BlobPart], { type: 'text/javascript' }));
  try {
    return ((await import(/* @vite-ignore */ url)) as { default: EmscriptenFactory }).default;
  } finally {
    URL.revokeObjectURL(url);
  }
}

let tools: Promise<ClangTools> | null = null;

async function loadTools(msg: CompileMessage): Promise<ClangTools> {
  const f = await loadFiles(msg);
  const [clangFactory, lldFactory, clangModule, lldModule] = await Promise.all([
    importModule(f['clang.mjs']),
    importModule(f['lld.mjs']),
    WebAssembly.compile(f['clang.wasm'] as BufferSource),
    WebAssembly.compile(f['lld.wasm'] as BufferSource),
  ]);
  return {
    clang: bindModule(clangFactory, clangModule),
    lld: bindModule(lldFactory, lldModule),
    resource: JSON.parse(new TextDecoder().decode(f['resource.json'])) as Record<string, string>,
  };
}

ctx.onmessage = async (e: MessageEvent<CompileMessage>) => {
  const msg = e.data;
  if (msg?.type !== 'compile') return;
  try {
    tools ??= loadTools(msg);
    let ready: ClangTools;
    try {
      ready = await tools;
    } catch (err) {
      tools = null; // the next compile tries again
      throw err;
    }
    const result = await compileRv32iWithClang(ready, toolchain(), { files: msg.files, optimization: msg.optimization, target: msg.target }, {
      onStep: (s) => post({ type: 'step', id: msg.id, ...s }),
    });
    post({ type: 'done', id: msg.id, result });
  } catch (err) {
    const kind = err instanceof PackError ? err.kind : 'internal';
    post({ type: 'failed', id: msg.id, kind, message: err instanceof Error ? err.message : String(err) });
  }
};
