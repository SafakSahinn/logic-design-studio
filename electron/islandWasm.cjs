// v5 compiled gate islands: the desktop builder of an island's WebAssembly (see src/kernel/island/builder.ts).
//
// The kernel generates a freestanding C file for an island (no headers, no libc); the sim worker asks the page, the
// page asks this module over IPC (lds-island:build-wasm), and the bytes go back the same way. Building is
//   clang --target=wasm32 -O2 -nostdlib -c island.c -o island.o
//   ld.lld -flavor wasm --no-entry --export-dynamic island.o -o island.wasm
// with the clang findClang (rv32iCompiler.cjs) finds, in a fresh temporary folder, asynchronously, with a time limit.
//
// Cache: <cacheDir>/<key>-<sha256 of the source, 16 hex>.wasm, the newest CACHE_FILES kept. The page's key alone
// does not name the file: a wrong or colliding key can never bring back the wasm of another source. Requests for the
// same file while it builds share that build.
//
// Security boundary: only a short hex key and the C text cross from the page; every flag is fixed here, and the
// source is compiled freestanding (-nostdlib, no include path is given), so nothing but the source itself is read.
//
// No Electron dependency: tests/v5-island-wasm loads this file in plain Node.
'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { killTree } = require('./processTree.cjs');
const { findClang } = require('./rv32iCompiler.cjs');

const BASE_LIMITS = {
  sourceBytes: 16 * 1024 * 1024,
  wasmBytes: 64 * 1024 * 1024,
  logBytes: 256 * 1024, // per stream (stdout, stderr)
  timeoutMs: 2 * 60 * 1000, // for clang and ld.lld together
  cacheFiles: 16,
};

/** The page's cache key: hex, short (src/kernel/island/builder.ts sourceKey gives 17 to 23 digits) */
const KEY_RE = /^[0-9a-f]{8,64}$/;

const failure = (kind, message, log) => ({ ok: false, error: { kind, message }, ...(log ? { log } : {}) });

/** Runs exe; resolves { exitCode, stdout, stderr, timedOut, overflow, spawnError? } (never rejects) */
function execute(exe, args, cwd, { deadline, logBytes }) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (['TMP', 'TEMP', 'TMPDIR'].includes(k.toUpperCase())) delete env[k];
    env.TMP = env.TEMP = env.TMPDIR = cwd;
    let child;
    try {
      child = spawn(exe, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ spawnError: String(err && err.message ? err.message : err) });
      return;
    }
    const out = { stdout: [], stderr: [], bytes: { stdout: 0, stderr: 0 } };
    let overflow = false;
    let timedOut = false;
    const collect = (stream) => (chunk) => {
      if (overflow) return;
      out.bytes[stream] += chunk.length;
      if (out.bytes[stream] > logBytes) {
        overflow = true;
        killTree(child);
        return;
      }
      out[stream].push(chunk);
    };
    child.stdout.on('data', collect('stdout'));
    child.stderr.on('data', collect('stderr'));
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, Math.max(1, deadline - Date.now()));
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ...result,
        stdout: Buffer.concat(out.stdout).toString('utf8'),
        stderr: Buffer.concat(out.stderr).toString('utf8'),
        overflow,
        timedOut,
      });
    };
    child.on('error', (err) => finish({ spawnError: String(err && err.message ? err.message : err) }));
    child.on('close', (code) => finish({ exitCode: code === null ? -1 : code }));
  });
}

/**
 * The builder. Options:
 *   cacheDir       where built wasm files are kept (main.cjs: userData/island-wasm)
 *   readSettings   () => the app settings (toolPaths.clang, toolSearchDirs), as for the RV32I compiler
 *   resourcesPath  packaged app: the folder with llvm/bin (the bundled clang and ld.lld)
 *   searchDirs     folders searched before the settings' ones (development: the repo's build/llvm/bin)
 *   limits         test-only overrides of BASE_LIMITS
 * build({ key, source }) resolves { ok: true, wasm: Uint8Array, cached } or { ok: false, error: { kind, message },
 * log? }; kind is 'bad-request', 'no-clang', 'no-lld', 'compile', 'link', 'timeout', 'output-limit' or 'internal'.
 */
function createIslandWasmBuilder({ cacheDir, readSettings, resourcesPath, searchDirs = [], limits } = {}) {
  const LIMITS = { ...BASE_LIMITS, ...(limits && typeof limits === 'object' ? limits : {}) };
  const inflight = new Map(); // cache file name -> Promise of the result

  function tools() {
    const settings = (typeof readSettings === 'function' && readSettings()) || {};
    const dirs = [...searchDirs, ...(Array.isArray(settings.toolSearchDirs) ? settings.toolSearchDirs : [])];
    return findClang({ settings: { ...settings, toolSearchDirs: dirs }, resourcesPath });
  }

  /** Keeps the newest LIMITS.cacheFiles wasm files of the cache */
  async function trimCache() {
    try {
      const names = (await fs.promises.readdir(cacheDir)).filter((n) => n.endsWith('.wasm'));
      if (names.length <= LIMITS.cacheFiles) return;
      const stats = await Promise.all(
        names.map(async (n) => {
          try {
            return { n, t: (await fs.promises.stat(path.join(cacheDir, n))).mtimeMs };
          } catch {
            return { n, t: 0 };
          }
        }),
      );
      stats.sort((a, b) => b.t - a.t);
      for (const { n } of stats.slice(LIMITS.cacheFiles)) await fs.promises.rm(path.join(cacheDir, n), { force: true });
    } catch {
      /* a cache that cannot be trimmed only grows */
    }
  }

  async function readCached(file) {
    try {
      const bytes = await fs.promises.readFile(file);
      if (!WebAssembly.validate(bytes)) return undefined;
      const now = new Date();
      await fs.promises.utimes(file, now, now).catch(() => {}); // the newest use is kept longest
      return new Uint8Array(bytes);
    } catch {
      return undefined;
    }
  }

  async function compileAndLink(source, file) {
    const found = tools();
    if (!found) return failure('no-clang', 'clang was not found');
    if (!found.exe) return failure('no-lld', `ld.lld is missing next to ${found.lldMissing}`);
    const deadline = Date.now() + LIMITS.timeoutMs;
    let dir;
    try {
      dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'lds-island-'));
      const c = path.join(dir, 'island.c');
      const o = path.join(dir, 'island.o');
      const w = path.join(dir, 'island.wasm');
      await fs.promises.writeFile(c, source, 'utf8');
      const steps = [
        ['compile', found.exe, ['--target=wasm32', '-O2', '-nostdlib', '-c', c, '-o', o]],
        ['link', found.lld, ['-flavor', 'wasm', '--no-entry', '--export-dynamic', o, '-o', w]],
      ];
      for (const [kind, exe, args] of steps) {
        const r = await execute(exe, args, dir, { deadline, logBytes: LIMITS.logBytes });
        const log = `${r.stdout}${r.stderr}`.trim();
        if (r.spawnError) return failure('internal', r.spawnError);
        if (r.timedOut) return failure('timeout', `${kind === 'compile' ? 'clang' : 'ld.lld'} took longer than ${LIMITS.timeoutMs} ms`, log);
        if (r.overflow) return failure(kind, 'too much output', log);
        if (r.exitCode !== 0) return failure(kind, `${kind === 'compile' ? 'clang' : 'ld.lld'} exited with ${r.exitCode}`, log);
      }
      const size = (await fs.promises.stat(w)).size;
      if (size > LIMITS.wasmBytes) return failure('output-limit', 'The wasm file is too large');
      const bytes = await fs.promises.readFile(w);
      if (!WebAssembly.validate(bytes)) return failure('link', 'ld.lld wrote an invalid wasm file');
      // Into the cache through a temporary name: a reader never sees half a file
      try {
        await fs.promises.mkdir(cacheDir, { recursive: true });
        const part = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.part`;
        await fs.promises.writeFile(part, bytes);
        await fs.promises.rename(part, file).catch(async () => {
          await fs.promises.rm(part, { force: true });
        });
        await trimCache();
      } catch {
        /* no cache: the bytes still go back */
      }
      return { ok: true, wasm: new Uint8Array(bytes), cached: false };
    } catch (err) {
      return failure('internal', String(err && err.message ? err.message : err));
    } finally {
      if (dir) fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
    }
  }

  async function build(req) {
    const key = req && req.key;
    const source = req && req.source;
    if (typeof key !== 'string' || !KEY_RE.test(key)) return failure('bad-request', 'The key must be 8 to 64 lowercase hex digits');
    if (typeof source !== 'string' || source.length === 0) return failure('bad-request', 'The source must be a non-empty string');
    if (Buffer.byteLength(source, 'utf8') > LIMITS.sourceBytes) return failure('bad-request', `The source is larger than ${LIMITS.sourceBytes} bytes`);
    if (typeof cacheDir !== 'string' || !path.isAbsolute(cacheDir)) return failure('internal', 'No cache folder');
    const hash = crypto.createHash('sha256').update(source, 'utf8').digest('hex').slice(0, 16);
    const name = `${key}-${hash}.wasm`;
    const file = path.join(cacheDir, name);
    const running = inflight.get(name);
    if (running) return running;
    const job = (async () => {
      const cached = await readCached(file);
      if (cached) return { ok: true, wasm: cached, cached: true };
      return compileAndLink(source, file);
    })();
    inflight.set(name, job);
    try {
      return await job;
    } finally {
      inflight.delete(name);
    }
  }

  return { build };
}

module.exports = { createIslandWasmBuilder, KEY_RE, BASE_LIMITS };
