// The C / C++ compiler of the RV32I template (v2.0 step C-3b): clang + ld.lld in the desktop app, reached through
// window.ldsCc (electron/preload.cjs -> electron/rv32iCompiler.cjs). The web build has no compiler: there,
// rv32iCompileSupported() is false and the page offers loading a ready ELF and the assembler instead.
// The page sends only the sources and an optimization level; the main process builds every clang flag from
// toolchain/rv32i/build.json.

/** The optimization levels the desktop app accepts (OPTIMIZATIONS in electron/rv32iCompiler.cjs) */
export type Rv32iOptimization = '-O0' | '-O1' | '-O2' | '-Os';

export const RV32I_OPTIMIZATIONS: readonly Rv32iOptimization[] = ['-O0', '-O1', '-O2', '-Os'];

/** Why compiling is not available: no clang, a clang without ld.lld, or no toolchain/rv32i folder */
export type Rv32iCompilerMissing = 'no-clang' | 'no-lld' | 'no-toolchain' | 'no-desktop';

export interface Rv32iCompilerStatus {
  available: boolean;
  reason?: Rv32iCompilerMissing;
  /** The clang that compiles (or, with reason no-lld, the one found without ld.lld) */
  clang?: string;
  /** Where clang was found: bundled, setting, search-dir, path or install */
  source?: string;
  version?: string;
  optimizations: readonly Rv32iOptimization[];
  /** The level of toolchain/rv32i/build.json, used when a request names none */
  default?: Rv32iOptimization;
}

export interface Rv32iDiagnostic {
  /** The user's file name ("lib/sum.c"), "toolchain/rv32i/lds.h" for a toolchain header, or null (no place) */
  file: string | null;
  line: number | null;
  col: number | null;
  severity: 'error' | 'warning' | 'note';
  message: string;
  tool: 'clang' | 'ld.lld';
  /** In a toolchain file, not one of the user's */
  system?: boolean;
  /** The include chain, outermost first */
  includedFrom?: { file: string; line: number }[];
  /** The other places of an ld.lld message (a duplicate symbol's second definition) */
  related?: { file: string; line: number | null }[];
}

export type Rv32iCompileErrorKind = 'bad-request' | 'no-clang' | 'no-toolchain' | 'cancelled' | 'timeout' | 'output-limit' | 'internal';

export interface Rv32iCompileRequest {
  /** Source and header names (relative, with folders) to their text or bytes */
  files: Record<string, string | Uint8Array>;
  optimization?: Rv32iOptimization;
  timeoutMs?: number;
}

export interface Rv32iCompileResult {
  /** true: elf holds the linked program (warnings may still be in diagnostics) */
  ok: boolean;
  elf?: Uint8Array;
  /** clang's and ld.lld's output, with the temporary folders cut out */
  log: string;
  diagnostics: Rv32iDiagnostic[];
  /** Set when the compile did not run to the end; without it, ok: false means the program has errors */
  error?: { kind: Rv32iCompileErrorKind; message: string };
  durationMs?: number;
}

/** The bridge exposed by electron/preload.cjs */
interface LdsCcBridge {
  probe(): Promise<Rv32iCompilerStatus>;
  compile(req: { runId: string; files: Record<string, string | Uint8Array>; optimization?: string; timeoutMs?: number }): Promise<Rv32iCompileResult>;
  cancel(runId: string): Promise<boolean>;
}

function bridge(): LdsCcBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as { ldsCc?: LdsCcBridge }).ldsCc;
  return b && typeof b.compile === 'function' ? b : null;
}

/** Compiling runs only in the desktop app */
export const rv32iCompileSupported = (): boolean => bridge() !== null;

export async function rv32iCompilerStatus(): Promise<Rv32iCompilerStatus> {
  const b = bridge();
  return b ? b.probe() : { available: false, reason: 'no-desktop', optimizations: [] };
}

let runCounter = 0;

/**
 * Compiles a program for the RV32I template. signal cancels it (the clang process tree is stopped). Never throws for
 * a failed compile: look at ok, error and diagnostics.
 */
export async function compileRv32i(req: Rv32iCompileRequest, signal?: AbortSignal): Promise<Rv32iCompileResult> {
  const b = bridge();
  if (!b) return { ok: false, log: '', diagnostics: [], error: { kind: 'no-clang', message: 'Compiling C / C++ needs the desktop app' } };
  if (signal?.aborted) return { ok: false, log: '', diagnostics: [], error: { kind: 'cancelled', message: 'Cancelled' } };
  const runId = `cc-${Date.now().toString(36)}-${++runCounter}`;
  const onAbort = () => void b.cancel(runId);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await b.compile({ runId, files: req.files, optimization: req.optimization, timeoutMs: req.timeoutMs });
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
