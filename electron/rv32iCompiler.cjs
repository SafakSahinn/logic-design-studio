// The C / C++ compiler of the RV32I template (v2.0 step C-3b): clang + ld.lld with the files of toolchain/rv32i.
//
// Security boundary. Compiling does not go through the generic ToolRunner (toolRunner.cjs): the page sends only
// source files and one optimization level from a short list. Every clang flag comes from toolchain/rv32i/build.json
// (buildArgs below), the sources are written into a fresh temporary folder, and only the linked ELF comes back.
//
// clang lookup order (findClang):
//   1. <resourcesPath>/llvm/bin           the trimmed LLVM the installer ships (step C-3d)
//   2. settings.toolPaths.clang           absolute path to clang(.exe), set by the app, not by the page
//   3. settings.toolSearchDirs[]          the folders the other native tools use
//   4. PATH
//   5. the usual LLVM install folders     C:\Program Files\LLVM\bin, /usr/bin, ...
// A clang counts only with ld.lld in the same folder: -fuse-ld=lld looks there first.
//
// No Electron dependency: tests/rv32i-c and tests/rv32i-cc load this file in plain Node.
'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isSafeRelativePath } = require('./pathRules.cjs');
const { killTree } = require('./processTree.cjs');
const { parseDiagnostics, cleanText } = require('./ccDiagnostics.cjs');

const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';

/** The optimization levels the page may pick; anything else is refused */
const OPTIMIZATIONS = ['-O0', '-O1', '-O2', '-Os'];

/** Source files clang compiles, and headers it only includes. Any other name is refused. */
const COMPILED_RE = /\.(c|cc|cpp|cxx|s)$/i;
const HEADER_RE = /\.(h|hh|hpp|hxx|inc)$/i;
const CXX_RE = /\.(cc|cpp|cxx)$/i;

const BASE_LIMITS = {
  files: 64,
  fileBytes: 1024 * 1024,
  inputBytes: 4 * 1024 * 1024,
  elfBytes: 16 * 1024 * 1024,
  logBytes: 1024 * 1024, // per stream (stdout, stderr)
  defaultTimeoutMs: 60 * 1000,
  timeoutMs: 5 * 60 * 1000, // ceiling for a requested timeout
  probeTimeoutMs: 15 * 1000,
};

/** The usual LLVM install folders, searched after PATH */
const INSTALL_DIRS = IS_WIN
  ? [path.join(process.env.ProgramFiles || 'C:\\Program Files', 'LLVM', 'bin'), 'C:\\Program Files\\LLVM\\bin']
  : ['/usr/bin', '/usr/local/bin', '/opt/homebrew/opt/llvm/bin', '/usr/local/opt/llvm/bin'];

const failure = (kind, message, extra) => ({ ok: false, error: { kind, message }, log: '', diagnostics: [], ...extra });

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** Absolute folders only, trimmed, without repeats (case-blind on Windows) */
function uniqueDirs(dirs) {
  const seen = new Set();
  const out = [];
  for (const d of dirs) {
    if (typeof d !== 'string' || d.trim() === '' || !path.isAbsolute(d.trim())) continue;
    const dir = path.resolve(d.trim());
    const key = IS_WIN ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(dir);
  }
  return out;
}

/**
 * Where clang may be, in lookup order: [{ exe, source }]. source names the step (bundled, setting, search-dir,
 * path, install).
 */
function clangCandidates({ settings = {}, resourcesPath, env = process.env } = {}) {
  const list = [];
  if (typeof resourcesPath === 'string' && resourcesPath) list.push({ exe: path.join(resourcesPath, 'llvm', 'bin', `clang${EXE}`), source: 'bundled' });
  const fixed = settings.toolPaths && settings.toolPaths.clang;
  if (typeof fixed === 'string' && path.isAbsolute(fixed)) list.push({ exe: fixed, source: 'setting' });
  const pathKey = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  const groups = [
    ['search-dir', Array.isArray(settings.toolSearchDirs) ? settings.toolSearchDirs : []],
    ['path', String(env[pathKey] || '').split(path.delimiter)],
    ['install', INSTALL_DIRS],
  ];
  for (const [source, dirs] of groups) for (const d of uniqueDirs(dirs)) list.push({ exe: path.join(d, `clang${EXE}`), source });
  return list;
}

/**
 * The first clang with ld.lld beside it: { exe, lld, source } or null. lldMissing tells the caller that a clang
 * was found without ld.lld (an LLVM install without lld), for a clearer message.
 */
function findClang(options) {
  let lldMissing = null;
  for (const c of clangCandidates(options)) {
    // Only real executables: on Windows a .bat/.cmd would need a shell, which is never used here
    if (IS_WIN && path.extname(c.exe).toLowerCase() !== '.exe') continue;
    if (!isFile(c.exe)) continue;
    const lld = path.join(path.dirname(c.exe), `ld.lld${EXE}`);
    if (!isFile(lld)) {
      if (!lldMissing) lldMissing = c.exe;
      continue;
    }
    return { exe: c.exe, lld, source: c.source };
  }
  return lldMissing ? { exe: null, lldMissing } : null;
}

/**
 * The folder of crt0.S, the linker script and build.json. Packaged: <resourcesPath>/toolchain/rv32i (an
 * extraResources entry, step C-3d; clang cannot read inside app.asar). Development: the repo's toolchain/rv32i.
 */
function toolchainDirCandidates({ resourcesPath, packaged } = {}) {
  const list = [];
  if (typeof resourcesPath === 'string' && resourcesPath) list.push(path.join(resourcesPath, 'toolchain', 'rv32i'));
  if (!packaged) list.push(path.resolve(__dirname, '..', 'toolchain', 'rv32i'));
  return list;
}

function findToolchainDir(options) {
  return toolchainDirCandidates(options).find((d) => isFile(path.join(d, 'build.json'))) || null;
}

/** Reads and checks build.json: { common, targets? ({ flags, linkerScript?, runtime?, includes? }), defaultTarget?, cxx, optimization, linkerScript, runtime, headers } */
function readBuild(toolchainDir) {
  const build = JSON.parse(fs.readFileSync(path.join(toolchainDir, 'build.json'), 'utf8'));
  const strings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');
  if (!strings(build.common) || !strings(build.cxx) || !strings(build.runtime) || typeof build.linkerScript !== 'string' || typeof build.optimization !== 'string') {
    throw new Error('toolchain/rv32i/build.json is malformed');
  }
  if (build.targets !== undefined) {
    const targets = build.targets && typeof build.targets === 'object' && !Array.isArray(build.targets) ? Object.values(build.targets) : null;
    const goodTarget = (t) =>
      t && typeof t === 'object' && strings(t.flags) && (t.linkerScript === undefined || typeof t.linkerScript === 'string') && (t.runtime === undefined || strings(t.runtime)) &&
      (t.includes === undefined || strings(t.includes));
    if (!targets || targets.length === 0 || !targets.every(goodTarget) || typeof build.defaultTarget !== 'string' || !Object.hasOwn(build.targets, build.defaultTarget)) {
      throw new Error('toolchain/rv32i/build.json is malformed');
    }
  }
  return build;
}

/** The target names of build.json, the default first ([] for a build.json without targets) */
function buildTargets(build) {
  if (!build.targets) return [];
  return [build.defaultTarget, ...Object.keys(build.targets).filter((t) => t !== build.defaultTarget)];
}

/**
 * The flags, linker script, runtime and include folders of a target (build.json "targets"); target undefined means
 * defaultTarget. null for an unknown target name.
 */
function resolveTarget(build, target) {
  if (!build.targets) return target === undefined ? { flags: [], linkerScript: build.linkerScript, runtime: build.runtime, includes: [] } : null;
  const name = target === undefined ? build.defaultTarget : target;
  if (typeof name !== 'string' || !Object.hasOwn(build.targets, name)) return null;
  const t = build.targets[name];
  return { flags: t.flags, linkerScript: t.linkerScript ?? build.linkerScript, runtime: t.runtime ?? build.runtime, includes: t.includes ?? [] };
}

/**
 * The clang command line, the only place it is built (the app and tests/rv32i-c both use it):
 *   <common> <target flags> <cxx if any C++ source> <optimization> -I<toolchain> -I<toolchain>/<include>... -T <linker script>
 *   <runtime...> <sources...> -o <output>
 * sources: the files clang compiles (not headers), as paths clang can open from its working folder.
 * target: a name of build.json "targets" (default: defaultTarget); an unknown one throws.
 */
function buildArgs(build, { toolchainDir, sources, optimization, output, target }) {
  const t = resolveTarget(build, target);
  if (!t) throw new Error(`Unknown target: ${target}`);
  const cxx = sources.some((s) => CXX_RE.test(s));
  return [
    ...build.common,
    ...t.flags,
    ...(cxx ? build.cxx : []),
    optimization || build.optimization,
    `-I${toolchainDir}`,
    ...t.includes.map((d) => `-I${path.join(toolchainDir, d)}`),
    '-T',
    path.join(toolchainDir, t.linkerScript),
    ...t.runtime.map((f) => path.join(toolchainDir, f)),
    ...sources,
    '-o',
    output,
  ];
}

/**
 * createRv32iCompiler({ readSettings, resourcesPath, packaged, limits })
 *   readSettings  () => the app settings (toolPaths, toolSearchDirs); optional
 *   resourcesPath process.resourcesPath in the app; omitted in tests
 *   packaged      app.isPackaged: the repo's toolchain folder is not used then
 *   limits        test-only overrides of BASE_LIMITS
 */
function createRv32iCompiler({ readSettings, resourcesPath, packaged = false, limits } = {}) {
  const LIMITS = { ...BASE_LIMITS, ...(limits && typeof limits === 'object' ? limits : {}) };
  const settingsNow = () => (typeof readSettings === 'function' && readSettings()) || {};
  const running = new Map(); // run id -> { child, cancelled }
  let probeCache = null;

  /**
   * Runs exe; resolves when it exits (never rejects). tmpDir takes clang's intermediate object files, so they go
   * with the run folder even when the run is cancelled.
   */
  function execute(exe, args, cwd, { timeoutMs, runId, tmpDir }) {
    return new Promise((resolve) => {
      const env = { ...process.env };
      const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
      env[key] = [path.dirname(exe), env[key] || ''].join(path.delimiter);
      if (tmpDir) {
        for (const k of Object.keys(env)) if (['TMP', 'TEMP', 'TMPDIR'].includes(k.toUpperCase())) delete env[k];
        env.TMP = env.TEMP = env.TMPDIR = tmpDir;
      }
      let child;
      try {
        child = spawn(exe, args, { cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        resolve({ spawnError: String(err && err.message ? err.message : err) });
        return;
      }
      const entry = running.get(runId) || { cancelled: false };
      entry.child = child;
      if (runId) running.set(runId, entry);
      if (entry.cancelled) killTree(child);

      const out = { stdout: [], stderr: [], bytes: { stdout: 0, stderr: 0 } };
      let overflow = false;
      let timedOut = false;
      const collect = (stream) => (chunk) => {
        if (overflow) return;
        out.bytes[stream] += chunk.length;
        if (out.bytes[stream] > LIMITS.logBytes) {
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
      }, timeoutMs);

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
          cancelled: entry.cancelled,
        });
      };
      child.on('error', (err) => finish({ spawnError: String(err && err.message ? err.message : err) }));
      child.on('close', (code) => finish({ exitCode: code === null ? -1 : code }));
    });
  }

  /**
   * Whether compiling works here: { available, clang?, version?, source?, toolchain?, optimizations, default, targets,
   * defaultTarget, reason? }.
   * reason: 'no-clang', 'no-lld' (a clang without ld.lld) or 'no-toolchain'. Only a success is remembered.
   */
  async function probe() {
    if (probeCache) return probeCache;
    const base = { available: false, optimizations: OPTIMIZATIONS };
    const toolchainDir = findToolchainDir({ resourcesPath, packaged });
    if (!toolchainDir) return { ...base, reason: 'no-toolchain' };
    let build;
    try {
      build = readBuild(toolchainDir);
    } catch {
      return { ...base, reason: 'no-toolchain' };
    }
    const found = findClang({ settings: settingsNow(), resourcesPath });
    if (!found) return { ...base, reason: 'no-clang' };
    if (!found.exe) return { ...base, reason: 'no-lld', clang: found.lldMissing };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lds-cc-probe-'));
    try {
      const r = await execute(found.exe, ['--version'], tmp, { timeoutMs: LIMITS.probeTimeoutMs });
      if (r.spawnError || r.timedOut || r.exitCode !== 0) return { ...base, reason: 'no-clang', clang: found.exe };
      const version = `${r.stdout}\n${r.stderr}`.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '');
      probeCache = {
        available: true,
        clang: found.exe,
        source: found.source,
        version: version ? version.slice(0, 200) : undefined,
        toolchain: toolchainDir,
        optimizations: OPTIMIZATIONS,
        default: build.optimization,
        targets: buildTargets(build),
        defaultTarget: build.defaultTarget,
      };
      return probeCache;
    } finally {
      fs.rm(tmp, { recursive: true, force: true }, () => {});
    }
  }

  /** Forgets the probe result (after the settings change) */
  function resetProbe() {
    probeCache = null;
  }

  /**
   * compile({ runId, files: { name: text | Uint8Array }, optimization?, target?, timeoutMs? })
   *   -> { ok: true, elf: Uint8Array, log, diagnostics, durationMs }
   *   -> { ok: false, log, diagnostics, error?: { kind, message } }
   * Without error, ok: false means the program did not compile or link: the log and diagnostics say why.
   * error.kind: bad-request, no-clang, no-toolchain, cancelled, timeout, output-limit, internal.
   */
  async function compile(req) {
    // --- validate everything the page sent ---
    if (!req || typeof req !== 'object') return failure('bad-request', 'Missing request');
    const { runId, files } = req;
    if (typeof runId !== 'string' || runId.length === 0 || runId.length > 100) return failure('bad-request', 'Bad run id');
    if (running.has(runId)) return failure('bad-request', 'Run id already in use');
    const optimization = req.optimization === undefined ? undefined : req.optimization;
    if (optimization !== undefined && !OPTIMIZATIONS.includes(optimization)) return failure('bad-request', 'Unknown optimization level');
    const target = req.target === undefined ? undefined : req.target;
    if (target !== undefined && (typeof target !== 'string' || !/^[a-z0-9-]{1,32}$/.test(target))) return failure('bad-request', 'Unknown target');
    const entries = files && typeof files === 'object' && !Array.isArray(files) ? Object.entries(files) : [];
    if (entries.length === 0) return failure('bad-request', 'No source files');
    if (entries.length > LIMITS.files) return failure('bad-request', 'Too many files');
    let inputBytes = 0;
    const names = new Set();
    for (const [name, data] of entries) {
      if (!isSafeRelativePath(name)) return failure('bad-request', `Unsafe file name: ${name}`);
      if (!COMPILED_RE.test(name) && !HEADER_RE.test(name)) return failure('bad-request', `Not a C / C++ source or header: ${name}`);
      // Windows and macOS file names ignore case: a.c and A.c would be one file
      const key = name.replace(/\\/g, '/').toLowerCase();
      if (names.has(key)) return failure('bad-request', `Duplicate file name: ${name}`);
      names.add(key);
      if (typeof data !== 'string' && !(data instanceof Uint8Array)) return failure('bad-request', `Bad file data: ${name}`);
      const size = typeof data === 'string' ? Buffer.byteLength(data) : data.length;
      if (size > LIMITS.fileBytes) return failure('bad-request', `File too large: ${name}`);
      inputBytes += size;
    }
    if (inputBytes > LIMITS.inputBytes) return failure('bad-request', 'Source files too large');
    const sources = entries.map(([name]) => name.replace(/\\/g, '/')).filter((n) => COMPILED_RE.test(n));
    if (sources.length === 0) return failure('bad-request', 'No file to compile (only headers)');
    const timeoutMs = Number.isFinite(req.timeoutMs) && req.timeoutMs > 0 ? Math.min(req.timeoutMs, LIMITS.timeoutMs) : LIMITS.defaultTimeoutMs;

    // The run id is held from here on, so a cancel during the lookup is not lost
    const entry = { cancelled: false, child: null };
    running.set(runId, entry);
    const started = Date.now();
    let dir = null;
    try {
      const toolchainDir = findToolchainDir({ resourcesPath, packaged });
      if (!toolchainDir) return failure('no-toolchain', 'The RV32I toolchain folder (toolchain/rv32i) is missing');
      const build = readBuild(toolchainDir);
      if (!resolveTarget(build, target)) return failure('bad-request', 'Unknown target');
      const found = findClang({ settings: settingsNow(), resourcesPath });
      if (!found || !found.exe) return failure('no-clang', found ? `ld.lld is missing next to ${found.lldMissing}` : 'clang was not found');

      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lds-cc-'));
      const srcDir = path.join(dir, 'src');
      const outDir = path.join(dir, 'out');
      const tmpDir = path.join(dir, 'tmp');
      for (const d of [srcDir, outDir, tmpDir]) fs.mkdirSync(d);
      for (const [name, data] of entries) {
        const full = path.resolve(srcDir, name);
        if (!full.startsWith(srcDir + path.sep)) return failure('bad-request', `Unsafe file name: ${name}`);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, typeof data === 'string' ? data : Buffer.from(data));
      }
      if (entry.cancelled) return failure('cancelled', 'Cancelled');

      const output = path.join(outDir, 'program.elf');
      // Relative source names from the source folder: clang's messages then name the user's own files
      const args = buildArgs(build, { toolchainDir, sources, optimization, output, target });
      const r = await execute(found.exe, args, srcDir, { timeoutMs, runId, tmpDir });
      // The log and the diagnostics name the user's files, not the run folder (ccDiagnostics.cjs)
      const raw = `${r.stdout}${r.stderr}`.replace(/\r\n/g, '\n').trim();
      const paths = { srcDir, tmpDir, toolchainDir };
      const extra = { log: cleanText(raw, paths), diagnostics: parseDiagnostics(raw, paths), durationMs: Date.now() - started };
      if (r.cancelled) return failure('cancelled', 'Cancelled', extra);
      if (r.timedOut) return failure('timeout', `Stopped after ${timeoutMs} ms`, extra);
      if (r.overflow) return failure('output-limit', 'Too much compiler output', extra);
      if (r.spawnError) return failure('internal', r.spawnError, extra);
      if (r.exitCode !== 0 || !isFile(output)) return { ok: false, ...extra };
      if (fs.statSync(output).size > LIMITS.elfBytes) return failure('output-limit', 'The ELF file is too large', extra);
      return { ok: true, elf: new Uint8Array(fs.readFileSync(output)), ...extra };
    } catch (err) {
      return failure('internal', String(err && err.message ? err.message : err));
    } finally {
      running.delete(runId);
      if (dir) fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }, () => {});
    }
  }

  function cancel(runId) {
    const entry = running.get(runId);
    if (!entry) return false;
    entry.cancelled = true;
    killTree(entry.child);
    return true;
  }

  function cancelAll() {
    for (const id of [...running.keys()]) cancel(id);
  }

  return { probe, resetProbe, compile, cancel, cancelAll };
}

module.exports = {
  createRv32iCompiler,
  buildArgs,
  buildTargets,
  readBuild,
  resolveTarget,
  findClang,
  clangCandidates,
  findToolchainDir,
  OPTIMIZATIONS,
};
