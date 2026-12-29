// The C / C++ program of the RV32I template (v2.0 step C-3c-1): its source files, the open tab and the optimization
// level. It is saved inside the circuit file (the top-level `rv32iProgram` field of the project JSON) and compiled by
// src/tools/rv32iCompile.ts in the desktop app.
//
// Every change to the program goes through rv32iProgramReducer, and every change to its file list through
// withFiles(), so the editor window, loading a project and the external-editor sync (C-3c-4) all obey the same rules.
// The name rules and the limits are the ones electron/rv32iCompiler.cjs enforces, so a program that passes
// programProblems() is never refused there as a bad request.
import type { Rv32iOptimization, Rv32iTarget } from '../tools/rv32iCompile';
import { RV32I_OPTIMIZATIONS, RV32I_TARGETS } from '../tools/rv32iCompile';
import { isSafeRelativePath } from '../tools/registry';

export interface Rv32iProgramFile {
  /** A relative name with "/" between folders: "main.c", "lib/sum.c" */
  name: string;
  text: string;
}

export interface Rv32iProgram {
  files: Rv32iProgramFile[];
  /** The name of the open tab, or null when there is no file */
  active: string | null;
  optimization: Rv32iOptimization;
  /** The build target (toolchain/rv32i/build.json); absent: its default, plain RV32I. A sample may set it (the
   * preemptive and FreeRTOS samples need the CSR instructions of profile T). */
  target?: Rv32iTarget;
}

/** Same as BASE_LIMITS in electron/rv32iCompiler.cjs */
export const RV32I_PROGRAM_LIMITS = {
  files: 64,
  fileBytes: 1024 * 1024,
  totalBytes: 4 * 1024 * 1024,
  nameLength: 260,
} as const;

export const RV32I_DEFAULT_OPTIMIZATION: Rv32iOptimization = '-O2';

/** Same as COMPILED_RE / HEADER_RE / CXX_RE in electron/rv32iCompiler.cjs */
const COMPILED_RE = /\.(c|cc|cpp|cxx|s)$/i;
const HEADER_RE = /\.(h|hh|hpp|hxx|inc)$/i;
const CXX_RE = /\.(cc|cpp|cxx)$/i;
/** One folder or file name: letters, digits, _ . + - (no spaces, so every shell and editor handles it) */
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9_.+-]*$/;
/** The toolchain headers (toolchain/rv32i/build.json "headers"): a user file of the same name would hide them */
const RESERVED = new Set(['lds.h', 'string.h', 'g3d.h', 'uart.h', 'vga_text.h', 'tilesprite.h', 'gpu2d.h', 'xform3d.h', 'lds_task.h', 'lds_preempt.h']);

export const isCompiledName = (name: string): boolean => COMPILED_RE.test(name);
export const isHeaderName = (name: string): boolean => HEADER_RE.test(name);
export const isCxxName = (name: string): boolean => CXX_RE.test(name);

/** Names compare without case: Windows and macOS would make a.c and A.c one file */
export const nameKey = (name: string): string => name.toLowerCase();

/** "lib\\sum.c" -> "lib/sum.c", surrounding spaces dropped */
export const normalizeName = (name: string): string => name.trim().replace(/\\/g, '/');

const utf8 = new TextEncoder();
export const textBytes = (text: string): number => utf8.encode(text).length;

export type Rv32iProgramProblemCode =
  | 'name.empty'
  | 'name.unsafe'
  | 'name.chars'
  | 'name.extension'
  | 'name.reserved'
  | 'name.duplicate'
  | 'limit.files'
  | 'limit.fileBytes'
  | 'limit.totalBytes'
  | 'noSource';

/** A rule the program breaks; code is a key of the rv32iProgram namespace ("problem.<code>"), params its values */
export interface Rv32iProgramProblem {
  code: Rv32iProgramProblemCode;
  file?: string;
  params?: Record<string, string | number>;
}

/**
 * Why `name` cannot be a file of `program` (null when it can). `except` is the file being renamed, which the
 * duplicate check skips.
 */
export function checkFileName(program: Rv32iProgram, rawName: string, except?: string): Rv32iProgramProblem | null {
  const name = normalizeName(rawName);
  if (name === '') return { code: 'name.empty' };
  if (name.length > RV32I_PROGRAM_LIMITS.nameLength || !isSafeRelativePath(name)) return { code: 'name.unsafe', file: name };
  if (!name.split('/').every((s) => SEGMENT_RE.test(s))) return { code: 'name.chars', file: name };
  if (!isCompiledName(name) && !isHeaderName(name)) return { code: 'name.extension', file: name };
  if (RESERVED.has(nameKey(name))) return { code: 'name.reserved', file: name };
  const key = nameKey(name);
  const skip = except !== undefined ? nameKey(except) : null;
  if (program.files.some((f) => nameKey(f.name) === key && nameKey(f.name) !== skip)) return { code: 'name.duplicate', file: name };
  return null;
}

/** Everything that would stop the program from compiling, before clang runs (empty: it can be sent) */
export function programProblems(program: Rv32iProgram): Rv32iProgramProblem[] {
  const problems: Rv32iProgramProblem[] = [];
  const L = RV32I_PROGRAM_LIMITS;
  if (program.files.length > L.files) problems.push({ code: 'limit.files', params: { count: program.files.length, max: L.files } });
  let total = 0;
  const seen = new Set<string>();
  for (const f of program.files) {
    const others: Rv32iProgram = { ...program, files: program.files.filter((g) => g !== f) };
    const bad = checkFileName(others, f.name);
    if (bad && !(bad.code === 'name.duplicate' && seen.has(nameKey(f.name)))) problems.push(bad);
    seen.add(nameKey(f.name));
    const bytes = textBytes(f.text);
    total += bytes;
    if (bytes > L.fileBytes) problems.push({ code: 'limit.fileBytes', file: f.name, params: { max: L.fileBytes } });
  }
  if (total > L.totalBytes) problems.push({ code: 'limit.totalBytes', params: { max: L.totalBytes } });
  if (!program.files.some((f) => isCompiledName(f.name))) problems.push({ code: 'noSource' });
  return problems;
}

/** The files as compileRv32i() takes them */
export const compileFiles = (program: Rv32iProgram): Record<string, string> =>
  Object.fromEntries(program.files.map((f) => [f.name, f.text]));

export const DEFAULT_MAIN_C = `#include "lds.h"

// Writes the first Fibonacci numbers to the terminal and shows the last one on the hex display.
int main(void) {
    unsigned int a = 0, b = 1;
    puts("Hello from RV32I!");
    for (int i = 0; i < 10; i++) {
        print_int((int)a);
        putchar(' ');
        unsigned int next = a + b;
        a = b;
        b = next;
    }
    putchar('\\n');
    out(a);
    return 0;
}
`;

export const defaultProgram = (): Rv32iProgram => ({
  files: [{ name: 'main.c', text: DEFAULT_MAIN_C }],
  active: 'main.c',
  optimization: RV32I_DEFAULT_OPTIMIZATION,
});

/** The text a new file starts with: an include guard for a header, the lds.h include for a source */
export function newFileText(name: string): string {
  if (isHeaderName(name)) {
    const guard = name.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    return `#ifndef ${guard}\n#define ${guard}\n\n#endif\n`;
  }
  if (/\.s$/i.test(name)) return '';
  return '#include "lds.h"\n';
}

/**
 * The one place a file list changes: keeps the first file of each name (case ignored), and moves `active` to a file
 * that exists (the wanted one, else the old one, else the first).
 */
export function withFiles(program: Rv32iProgram, files: readonly Rv32iProgramFile[], active?: string | null): Rv32iProgram {
  const seen = new Set<string>();
  const kept: Rv32iProgramFile[] = [];
  for (const f of files) {
    const key = nameKey(f.name);
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(f);
  }
  const has = (n: string | null | undefined) => n != null && kept.some((f) => f.name === n);
  const next = has(active) ? active! : has(program.active) ? program.active : (kept[0]?.name ?? null);
  return { ...program, files: kept, active: next };
}

export type Rv32iProgramAction =
  | { type: 'add'; name: string; text?: string }
  | { type: 'rename'; from: string; to: string }
  | { type: 'remove'; name: string }
  | { type: 'edit'; name: string; text: string }
  | { type: 'select'; name: string }
  | { type: 'optimization'; value: Rv32iOptimization }
  /** undefined: back to the default target */
  | { type: 'target'; value: Rv32iTarget | undefined }
  /** Files changed outside the editor (C-3c-4): new texts and new files; `removed` names files deleted there */
  | { type: 'sync'; files: readonly Rv32iProgramFile[]; removed?: readonly string[] }
  | { type: 'replace'; program: Rv32iProgram };

/**
 * Applies one change. An action that breaks a rule (a bad or taken name, an unknown file, a limit) returns the same
 * object, so callers can tell a refused action by identity; check it first with checkFileName() to show why.
 */
export function rv32iProgramReducer(program: Rv32iProgram, action: Rv32iProgramAction): Rv32iProgram {
  const find = (name: string) => program.files.findIndex((f) => f.name === name);
  switch (action.type) {
    case 'add': {
      const name = normalizeName(action.name);
      if (checkFileName(program, name)) return program;
      if (program.files.length >= RV32I_PROGRAM_LIMITS.files) return program;
      return withFiles(program, [...program.files, { name, text: action.text ?? newFileText(name) }], name);
    }
    case 'rename': {
      const i = find(action.from);
      const to = normalizeName(action.to);
      if (i < 0 || to === action.from || checkFileName(program, to, action.from)) return program;
      const files = program.files.map((f, j) => (j === i ? { ...f, name: to } : f));
      return withFiles(program, files, program.active === action.from ? to : program.active);
    }
    case 'remove': {
      const i = find(action.name);
      if (i < 0) return program;
      const files = program.files.filter((_, j) => j !== i);
      // The tab next to the removed one opens
      const near = program.active === action.name ? (files[Math.min(i, files.length - 1)]?.name ?? null) : program.active;
      return withFiles(program, files, near);
    }
    case 'edit': {
      const i = find(action.name);
      if (i < 0 || program.files[i].text === action.text) return program;
      return withFiles(program, program.files.map((f, j) => (j === i ? { ...f, text: action.text } : f)));
    }
    case 'select':
      return find(action.name) < 0 || program.active === action.name ? program : { ...program, active: action.name };
    case 'optimization':
      return !RV32I_OPTIMIZATIONS.includes(action.value) || program.optimization === action.value
        ? program
        : { ...program, optimization: action.value };
    case 'target': {
      if (action.value !== undefined && !RV32I_TARGETS.includes(action.value)) return program;
      if (program.target === action.value) return program;
      const next: Rv32iProgram = { files: program.files, active: program.active, optimization: program.optimization };
      return action.value === undefined ? next : { ...next, target: action.value };
    }
    case 'sync': {
      const removed = new Set((action.removed ?? []).map(nameKey));
      let files = program.files.filter((f) => !removed.has(nameKey(f.name)));
      let changed = files.length !== program.files.length;
      for (const raw of action.files) {
        const name = normalizeName(raw.name);
        const at = files.findIndex((f) => nameKey(f.name) === nameKey(name));
        if (at >= 0) {
          if (files[at].text !== raw.text) {
            files = files.map((f, j) => (j === at ? { ...f, text: raw.text } : f));
            changed = true;
          }
        } else if (!checkFileName({ ...program, files }, name) && files.length < RV32I_PROGRAM_LIMITS.files) {
          files = [...files, { name, text: raw.text }];
          changed = true;
        }
      }
      return changed ? withFiles(program, files) : program;
    }
    case 'replace':
      return action.program;
  }
}

/**
 * Reads a saved program (the project JSON's rv32iProgram field). Returns null when there is none. Tolerant: drops
 * entries that are not {name, text} strings, unusable names and repeated names, and falls back to the default
 * optimization; files over the size limits are kept, and programProblems() reports them.
 */
export function parseRv32iProgram(raw: unknown): Rv32iProgram | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { files?: unknown; active?: unknown; optimization?: unknown; target?: unknown };
  if (!Array.isArray(r.files)) return null;
  let program: Rv32iProgram = { files: [], active: null, optimization: RV32I_DEFAULT_OPTIMIZATION };
  for (const f of r.files) {
    if (!f || typeof f !== 'object') continue;
    const { name, text } = f as { name?: unknown; text?: unknown };
    if (typeof name !== 'string' || typeof text !== 'string') continue;
    const n = normalizeName(name);
    if (checkFileName(program, n)) continue;
    program = withFiles(program, [...program.files, { name: n, text }]);
  }
  const optimization = RV32I_OPTIMIZATIONS.find((o) => o === r.optimization) ?? RV32I_DEFAULT_OPTIMIZATION;
  const target = RV32I_TARGETS.find((t) => t === r.target);
  return withFiles({ ...program, optimization, ...(target ? { target } : {}) }, program.files, typeof r.active === 'string' ? r.active : null);
}

/** What the project JSON stores: a plain copy (the target only when one is set) */
export const serializeRv32iProgram = (program: Rv32iProgram): Rv32iProgram => ({
  files: program.files.map((f) => ({ name: f.name, text: f.text })),
  active: program.active,
  optimization: program.optimization,
  ...(program.target ? { target: program.target } : {}),
});

/** "RV32I Template" -> "rv32i_template.elf"; no circuit name -> "program.elf" */
export const elfFileName = (circuitName: string | null | undefined): string => {
  const slug = (circuitName ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_-]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  return `${slug || 'program'}.elf`;
};
