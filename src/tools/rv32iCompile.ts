// The C / C++ compiler of the RV32I template (v2.0 step C-3b): clang + ld.lld in the desktop app, reached through
// window.ldsCc (electron/preload.cjs -> electron/rv32iCompiler.cjs). The web edition (step C-7) runs the same
// clang version built for WebAssembly in a Worker (src/tools/rv32iClang): it downloads once, with the user's
// agreement (webCompilerNeedsConsent), and gives the same results and diagnostics.
// The page sends only the sources, an optimization level and a target name; every clang flag comes from
// toolchain/rv32i/build.json, in both editions.
import { compileWithWebClang, grantWebClangConsent, webClangConsented, webClangStatus, webClangSupported, WEB_CLANG_DISPLAY_NAME, WEB_CLANG_DOWNLOAD_MB, type WebCompileProgress } from './rv32iClang/web';

export type { WebCompileProgress };

/** The optimization levels the desktop app accepts (OPTIMIZATIONS in electron/rv32iCompiler.cjs) */
export type Rv32iOptimization = '-O0' | '-O1' | '-O2' | '-Os';

export const RV32I_OPTIMIZATIONS: readonly Rv32iOptimization[] = ['-O0', '-O1', '-O2', '-Os'];

/**
 * The build targets of toolchain/rv32i/build.json: rv32i (plain RV32I, the default: the v3 template and most
 * samples), t (LDS-M profile T: RV32I + Zicsr + Zifencei, both layers), t-m (profile T with M: the fast core only),
 * t-freertos / t-m-freertos (t / t-m with FreeRTOS-Kernel built into the program, toolchain/rv32i/freertos), t-rom (t
 * with .rodata in the ROM, for the template's ROM data port option: toolchain/rv32i/lds-rom.ld) and v
 * (profile V, the OS machine: RV32IMA in RAM at 0x8000_0000).
 * See docs/design/lds-m-profile.md sections 2 and 8.
 */
export type Rv32iTarget = 'rv32i' | 't' | 't-m' | 't-freertos' | 't-m-freertos' | 't-rom' | 'v';

export const RV32I_TARGETS: readonly Rv32iTarget[] = ['rv32i', 't', 't-m', 't-freertos', 't-m-freertos', 't-rom', 'v'];

/**
 * Why compiling is not available: no clang, a clang without ld.lld, or no toolchain/rv32i folder (desktop); the
 * site does not serve the WebAssembly compiler (no-web); a browser without the compiler's needs (no-desktop)
 */
export type Rv32iCompilerMissing = 'no-clang' | 'no-lld' | 'no-toolchain' | 'no-desktop' | 'no-web';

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
  /** The targets of toolchain/rv32i/build.json, the default first */
  targets?: readonly Rv32iTarget[];
  /** The target used when a request names none */
  defaultTarget?: Rv32iTarget;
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
  /** The build target (default: build.json defaultTarget) */
  target?: Rv32iTarget;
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
  compile(req: { runId: string; files: Record<string, string | Uint8Array>; optimization?: string; target?: string; timeoutMs?: number }): Promise<Rv32iCompileResult>;
  cancel(runId: string): Promise<boolean>;
}

function bridge(): LdsCcBridge | null {
  if (typeof window === 'undefined') return null;
  const b = (window as unknown as { ldsCc?: LdsCcBridge }).ldsCc;
  return b && typeof b.compile === 'function' ? b : null;
}

/** The compiler of this edition: the desktop app's bridge, else the WebAssembly one when the browser can run it */
const inBrowser = (): boolean => bridge() === null && webClangSupported();

/** Whether this edition has a C / C++ compiler at all (rv32iCompilerStatus says whether it is ready) */
export const rv32iCompileSupported = (): boolean => bridge() !== null || webClangSupported();

/** true in the web edition: compiling runs in the browser */
export const rv32iCompileInBrowser = (): boolean => inBrowser();

export async function rv32iCompilerStatus(): Promise<Rv32iCompilerStatus> {
  const b = bridge();
  if (b) return b.probe();
  return inBrowser() ? webClangStatus() : { available: false, reason: 'no-desktop', optimizations: [] };
}

/** What the download agreement asks about, when the web compiler has not been agreed to yet; else null */
export function webCompilerNeedsConsent(): { displayName: string; downloadMB: number } | null {
  return inBrowser() && !webClangConsented() ? { displayName: WEB_CLANG_DISPLAY_NAME, downloadMB: WEB_CLANG_DOWNLOAD_MB } : null;
}

export const grantWebCompilerConsent = (): void => grantWebClangConsent();

let runCounter = 0;

/**
 * Compiles a program for the RV32I template. signal cancels it (the clang process tree, or the web edition's
 * Worker, is stopped). onProgress reports the web edition's download and steps. Never throws for a failed compile:
 * look at ok, error and diagnostics.
 */
export async function compileRv32i(req: Rv32iCompileRequest, signal?: AbortSignal, onProgress?: (p: WebCompileProgress) => void): Promise<Rv32iCompileResult> {
  const b = bridge();
  if (!b && inBrowser()) {
    if (!webClangConsented()) return { ok: false, log: '', diagnostics: [], error: { kind: 'no-clang', message: 'The compiler download was not agreed to' } };
    return compileWithWebClang(req, signal, onProgress);
  }
  if (!b) return { ok: false, log: '', diagnostics: [], error: { kind: 'no-clang', message: 'Compiling C / C++ needs the desktop app' } };
  if (signal?.aborted) return { ok: false, log: '', diagnostics: [], error: { kind: 'cancelled', message: 'Cancelled' } };
  const runId = `cc-${Date.now().toString(36)}-${++runCounter}`;
  const onAbort = () => void b.cancel(runId);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    return await b.compile({ runId, files: req.files, optimization: req.optimization, target: req.target, timeoutMs: req.timeoutMs });
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
