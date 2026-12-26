// The in-browser C / C++ compiler of the RV32I template (v2.0 step C-7): clang + ld.lld 23.1.7 built for
// WebAssembly (CrispLLVM's emscripten build, see scripts/fetch-web-clang.mjs), driven with the same flags as the
// desktop app (electron/rv32iCompiler.cjs, both read toolchain/rv32i/build.json).
//
// The desktop app runs the clang driver once and lets it start ld.lld. A WebAssembly clang cannot start another
// program, so this file runs the steps the driver would run, each in a fresh tool instance:
//   1. every source: clang <common> <target flags> <cxx if any C++ source> <optimization> -I<toolchain> -c <file> -o <obj>
//      (.S files in two steps, -E and then -x assembler: the driver would start its second job as a process)
//   2. ld.lld -Bstatic -m elf32lriscv -X -T <linker script> <-Wl, flags of common> <objects> -o program.elf
//      (the command line clang 23.1.7 gives ld.lld for --target=riscv32-unknown-elf -nostdlib, see clang -###)
// For the same sources and level the ELF matches the desktop one byte for byte (tests/rv32i-web-cc).
//
// No browser or Node dependency: worker.ts runs it in a Web Worker, tests/rv32i-web-cc in plain Node.
import { isSafeRelativePath } from '../registry';
import type { Rv32iCompileResult } from '../rv32iCompile';
import { cleanText, parseDiagnostics, type RunPaths } from './diagnostics';

/**
 * A build target of toolchain/rv32i/build.json: its clang flags (-march), and optionally its own linker script /
 * runtime, and include folders (relative to toolchain/rv32i, searched after it: FreeRTOS's headers)
 */
export interface Rv32iBuildTarget {
  flags: string[];
  linkerScript?: string;
  runtime?: string[];
  includes?: string[];
}

/** toolchain/rv32i/build.json */
export interface Rv32iBuildSpec {
  common: string[];
  targets?: Record<string, Rv32iBuildTarget>;
  defaultTarget?: string;
  cxx: string[];
  optimization: string;
  linkerScript: string;
  runtime: string[];
  headers?: string[];
}

/**
 * The flags, linker script, runtime and include folders of a target (resolveTarget in electron/rv32iCompiler.cjs);
 * target undefined means defaultTarget. null for an unknown target name.
 */
export function resolveRv32iTarget(build: Rv32iBuildSpec, target: string | undefined): { flags: string[]; linkerScript: string; runtime: string[]; includes: string[] } | null {
  if (!build.targets) return target === undefined ? { flags: [], linkerScript: build.linkerScript, runtime: build.runtime, includes: [] } : null;
  const name = target ?? build.defaultTarget;
  if (name === undefined || !Object.hasOwn(build.targets, name)) return null;
  const t = build.targets[name];
  return { flags: t.flags, linkerScript: t.linkerScript ?? build.linkerScript, runtime: t.runtime ?? build.runtime, includes: t.includes ?? [] };
}

/** Every toolchain/rv32i file the build names, for all targets: runtime, headers, linker scripts */
export function rv32iToolchainFileNames(build: Rv32iBuildSpec): string[] {
  const names = new Set([...build.runtime, ...(build.headers ?? []), build.linkerScript]);
  for (const t of Object.values(build.targets ?? {})) {
    for (const f of t.runtime ?? []) names.add(f);
    if (t.linkerScript) names.add(t.linkerScript);
  }
  return [...names];
}

/** The include folders of every target ("freertos/include", ...): every file in them is a header the build may use */
export function rv32iToolchainIncludeDirs(build: Rv32iBuildSpec): string[] {
  return [...new Set(Object.values(build.targets ?? {}).flatMap((t) => t.includes ?? []))];
}

/**
 * Whether the toolchain file `name` (a path relative to toolchain/rv32i, "/" between folders) belongs in the
 * compiler's file system: named by the build, or directly in an include folder of a target
 */
export function rv32iToolchainWants(build: Rv32iBuildSpec, name: string): boolean {
  if (rv32iToolchainFileNames(build).includes(name)) return true;
  const slash = name.lastIndexOf('/');
  return slash > 0 && rv32iToolchainIncludeDirs(build).includes(name.slice(0, slash)) && /\.(h|hh|hpp|inc)$/i.test(name);
}

/** The part of an emscripten module the steps use */
export interface EmscriptenTool {
  callMain(args: string[]): number;
  FS: {
    mkdirTree(path: string): void;
    writeFile(path: string, data: string | Uint8Array): void;
    readFile(path: string): Uint8Array;
    chdir(path: string): void;
  };
}

/** Makes a fresh instance of a tool (an emscripten MODULARIZE factory, with instantiateWasm bound by the caller) */
export type ToolFactory = (options: Record<string, unknown>) => Promise<EmscriptenTool>;

/** An emscripten MODULARIZE factory as the tool's .mjs file exports it */
export type EmscriptenFactory = (options: Record<string, unknown>) => Promise<EmscriptenTool>;

/**
 * A ToolFactory whose instances share one compiled WebAssembly module: compiling clang.wasm (60 MB) takes far
 * longer than instantiating it, and every step needs a fresh instance (emscripten's main runs once).
 */
export function bindModule(factory: EmscriptenFactory, module: WebAssembly.Module): ToolFactory {
  return (options) =>
    new Promise<EmscriptenTool>((resolve, reject) => {
      factory({
        ...options,
        instantiateWasm(imports: WebAssembly.Imports, done: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void) {
          // A failed instantiation would otherwise leave the factory's promise pending for ever
          WebAssembly.instantiate(module, imports).then((instance) => done(instance, module), reject);
          return {};
        },
      }).then(resolve, reject);
    });
}

export interface ClangTools {
  clang: ToolFactory;
  lld: ToolFactory;
  /** clang's resource headers (stddef.h, stdint.h, ...): path under include/ -> contents */
  resource: Record<string, string | Uint8Array>;
}

export interface Rv32iToolchain {
  build: Rv32iBuildSpec;
  /** The files of toolchain/rv32i the build uses (rv32iToolchainWants: runtime, headers, linker script, the headers of
   * the targets' include folders): path relative to toolchain/rv32i -> contents */
  files: Record<string, string | Uint8Array>;
}

export interface CompileRequest {
  files: Record<string, string | Uint8Array>;
  optimization?: string;
  /** A target of build.json (default: its defaultTarget) */
  target?: string;
}

export interface CompileHooks {
  /** Called before each step with the file it works on ("main.c", or "program.elf" for the link) */
  onStep?: (step: { tool: 'clang' | 'ld.lld'; file: string; index: number; total: number }) => void;
}

/** Same as OPTIMIZATIONS / COMPILED_RE / HEADER_RE / CXX_RE / BASE_LIMITS in electron/rv32iCompiler.cjs. Only type
 * imports from ../rv32iCompile: worker.ts bundles this file, and a value import would pull the page side in. */
const OPTIMIZATIONS = ['-O0', '-O1', '-O2', '-Os'];
const COMPILED_RE = /\.(c|cc|cpp|cxx|s)$/i;
const HEADER_RE = /\.(h|hh|hpp|hxx|inc)$/i;
const CXX_RE = /\.(cc|cpp|cxx)$/i;
const PREPROCESSED_ASM_RE = /\.S$/; // upper case: assembly that goes through the preprocessor
export const RV32I_WEB_LIMITS = {
  files: 64,
  fileBytes: 1024 * 1024,
  inputBytes: 4 * 1024 * 1024,
  elfBytes: 16 * 1024 * 1024,
  logBytes: 1024 * 1024,
};

/** Where the steps see the files. The names never reach the user: diagnostics.ts maps them back. */
const ROOT = '/lds';
const SRC = `${ROOT}/src`;
const TMP = `${ROOT}/tmp`;
const TOOLCHAIN = `${ROOT}/toolchain/rv32i`;
const RESOURCE = '/resource';
const PATHS: RunPaths = { srcDir: SRC, tmpDir: TMP, toolchainDir: TOOLCHAIN, isWin: false };

const failure = (kind: NonNullable<Rv32iCompileResult['error']>['kind'], message: string, extra?: Partial<Rv32iCompileResult>): Rv32iCompileResult => ({
  ok: false,
  error: { kind, message },
  log: '',
  diagnostics: [],
  ...extra,
});

const byteLength = (data: string | Uint8Array) => (typeof data === 'string' ? new TextEncoder().encode(data).length : data.length);

/** The ld.lld arguments of build.common: -Wl,a,b -> a b (the other common flags are clang's) */
function linkerFlags(common: readonly string[]): string[] {
  return common.filter((f) => f.startsWith('-Wl,')).flatMap((f) => f.slice(4).split(','));
}

/** The clang flags of build.common for compiling only (no linker choice, no -Wl, flags) */
function compileFlags(common: readonly string[]): string[] {
  return common.filter((f) => !f.startsWith('-Wl,') && !f.startsWith('-fuse-ld='));
}

interface StepResult {
  exitCode: number;
  output: string;
  files: Record<string, Uint8Array>;
}

/**
 * Runs one tool once in a fresh instance: writes the inputs, calls main with args from cwd, reads the outputs.
 * Never throws for a failing tool: a crash comes back as exit code 134 with the message in the output.
 */
async function runTool(
  factory: ToolFactory,
  argv0: string,
  args: string[],
  inputs: Record<string, string | Uint8Array>,
  outputs: string[],
  cwd: string,
  logLimit: { left: number },
): Promise<StepResult> {
  let output = '';
  const print = (s: string) => {
    if (logLimit.left <= 0) return;
    const line = `${s}\n`;
    logLimit.left -= line.length;
    output += line;
  };
  const mod = await factory({ noInitialRun: true, thisProgram: argv0, print, printErr: print });
  const write = (path: string, data: string | Uint8Array) => {
    const dir = path.split('/').slice(0, -1).join('/');
    if (dir) mod.FS.mkdirTree(dir);
    mod.FS.writeFile(path, data);
  };
  for (const [p, d] of Object.entries(inputs)) write(p, d);
  for (const p of outputs) mod.FS.mkdirTree(p.split('/').slice(0, -1).join('/'));
  mod.FS.mkdirTree(cwd);
  mod.FS.chdir(cwd);
  let exitCode: number;
  try {
    exitCode = mod.callMain(args);
  } catch (e) {
    const status = (e as { status?: unknown } | null)?.status;
    if (typeof status === 'number') exitCode = status;
    else {
      exitCode = 134;
      print(`${argv0}: error: the compiler stopped: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const files: Record<string, Uint8Array> = {};
  for (const p of outputs) {
    try {
      files[p] = mod.FS.readFile(p);
    } catch {
      /* not produced */
    }
  }
  return { exitCode, output, files };
}

/**
 * Compiles and links a program for the RV32I template. Same request checks, result and diagnostics as
 * electron/rv32iCompiler.cjs compile(); cancelling and the time limit belong to the caller (worker.ts).
 */
export async function compileRv32iWithClang(tools: ClangTools, toolchain: Rv32iToolchain, req: CompileRequest, hooks: CompileHooks = {}): Promise<Rv32iCompileResult> {
  const started = Date.now();
  // --- the request checks of electron/rv32iCompiler.cjs ---
  const optimization = req.optimization;
  if (optimization !== undefined && !OPTIMIZATIONS.includes(optimization)) return failure('bad-request', 'Unknown optimization level');
  const entries = req.files && typeof req.files === 'object' && !Array.isArray(req.files) ? Object.entries(req.files) : [];
  if (entries.length === 0) return failure('bad-request', 'No source files');
  if (entries.length > RV32I_WEB_LIMITS.files) return failure('bad-request', 'Too many files');
  let inputBytes = 0;
  const names = new Set<string>();
  for (const [name, data] of entries) {
    if (!isSafeRelativePath(name)) return failure('bad-request', `Unsafe file name: ${name}`);
    if (!COMPILED_RE.test(name) && !HEADER_RE.test(name)) return failure('bad-request', `Not a C / C++ source or header: ${name}`);
    const key = name.replace(/\\/g, '/').toLowerCase();
    if (names.has(key)) return failure('bad-request', `Duplicate file name: ${name}`);
    names.add(key);
    if (typeof data !== 'string' && !(data instanceof Uint8Array)) return failure('bad-request', `Bad file data: ${name}`);
    const size = byteLength(data);
    if (size > RV32I_WEB_LIMITS.fileBytes) return failure('bad-request', `File too large: ${name}`);
    inputBytes += size;
  }
  if (inputBytes > RV32I_WEB_LIMITS.inputBytes) return failure('bad-request', 'Source files too large');
  const sources = entries.map(([name]) => name.replace(/\\/g, '/')).filter((n) => COMPILED_RE.test(n));
  if (sources.length === 0) return failure('bad-request', 'No file to compile (only headers)');

  const { build } = toolchain;
  const target = resolveRv32iTarget(build, req.target);
  if (!target) return failure('bad-request', 'Unknown target');
  // --- the file system every step sees ---
  const inputs: Record<string, string | Uint8Array> = {};
  for (const [name, data] of entries) inputs[`${SRC}/${name.replace(/\\/g, '/')}`] = data;
  for (const [name, data] of Object.entries(toolchain.files)) inputs[`${TOOLCHAIN}/${name}`] = data;
  const clangInputs: Record<string, string | Uint8Array> = { ...inputs };
  for (const [p, d] of Object.entries(tools.resource)) clangInputs[`${RESOURCE}/include/${p}`] = d;

  // The desktop order: runtime first (as absolute toolchain paths), then the user's sources (relative to src)
  const units = [...target.runtime.map((f) => ({ path: `${TOOLCHAIN}/${f}`, label: `${TOOLCHAIN}/${f}` })), ...sources.map((s) => ({ path: s, label: s }))];
  const cxx = sources.some((s) => CXX_RE.test(s));
  const flags = [
    ...compileFlags(build.common),
    ...target.flags,
    ...(cxx ? build.cxx : []),
    optimization || build.optimization,
    // As clang prints when its output is not a terminal (the desktop app reads it through a pipe)
    '-fno-color-diagnostics',
    '-fmessage-length=0',
    '-resource-dir',
    RESOURCE,
    `-I${TOOLCHAIN}`,
    ...target.includes.map((d) => `-I${TOOLCHAIN}/${d}`),
  ];
  const logLimit = { left: RV32I_WEB_LIMITS.logBytes };
  let log = '';
  let failed = false;
  const objects: Record<string, Uint8Array> = {};
  const total = units.length + 1;

  for (const [i, unit] of units.entries()) {
    hooks.onStep?.({ tool: 'clang', file: unit.label, index: i, total });
    const base = unit.path.split('/').pop() as string;
    const obj = `${TMP}/${i}-${base.replace(/\.[^.]+$/, '')}.o`;
    let source = unit.path;
    let extraInputs: Record<string, Uint8Array> = {};
    let asm: string[] = [];
    if (PREPROCESSED_ASM_RE.test(base)) {
      // -E keeps line markers, so a message about the preprocessed file still names the .S file and its line
      const pre = `${TMP}/${i}-${base}.s`;
      const r = await runTool(tools.clang, 'clang', [...flags, '-E', '-x', 'assembler-with-cpp', unit.path, '-o', pre], clangInputs, [pre], SRC, logLimit);
      log += r.output;
      if (r.exitCode !== 0 || !r.files[pre]) {
        failed = true;
        continue;
      }
      source = pre;
      extraInputs = { [pre]: r.files[pre] };
      asm = ['-x', 'assembler'];
    }
    // The desktop driver uses the C flags for its C inputs; a step with assembly alone would warn about them
    if (/\.s$/i.test(base)) asm = ['-Qunused-arguments', ...asm];
    const r = await runTool(tools.clang, 'clang', [...flags, '-c', ...asm, source, '-o', obj], { ...clangInputs, ...extraInputs }, [obj], SRC, logLimit);
    log += r.output;
    if (r.exitCode !== 0 || !r.files[obj]) failed = true;
    else objects[obj] = r.files[obj];
  }
  if (logLimit.left <= 0) return failure('output-limit', 'Too much compiler output', { log: cleanText(log, PATHS).trim(), durationMs: Date.now() - started });

  let elf: Uint8Array | undefined;
  if (!failed) {
    hooks.onStep?.({ tool: 'ld.lld', file: 'program.elf', index: units.length, total });
    const output = `${ROOT}/out/program.elf`;
    const args = ['-Bstatic', '-m', 'elf32lriscv', '-X', '-T', `${TOOLCHAIN}/${target.linkerScript}`, ...linkerFlags(build.common), ...Object.keys(objects), '-o', output];
    const r = await runTool(tools.lld, 'ld.lld', args, { ...inputs, ...objects }, [output], SRC, logLimit);
    log += r.output;
    if (logLimit.left <= 0) return failure('output-limit', 'Too much compiler output', { log: cleanText(log, PATHS).trim(), durationMs: Date.now() - started });
    if (r.exitCode === 0 && r.files[output]) elf = r.files[output];
  }

  const raw = log.replace(/\r\n/g, '\n').trim();
  const extra = { log: cleanText(raw, PATHS), diagnostics: parseDiagnostics(raw, PATHS), durationMs: Date.now() - started };
  if (!elf) return { ok: false, ...extra };
  if (elf.length > RV32I_WEB_LIMITS.elfBytes) return failure('output-limit', 'The ELF file is too large', extra);
  return { ok: true, elf, ...extra };
}
