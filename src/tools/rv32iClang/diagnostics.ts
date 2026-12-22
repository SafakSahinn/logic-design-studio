// Reads the messages of clang and ld.lld into the list the RV32I program window shows (v2.0 step C-7): the browser
// copy of electron/ccDiagnostics.cjs, which the desktop app uses. Keep the two in step; tests/rv32i-web-cc compares
// their results on the same compiler output.
//
// Paths are given back as the user's own names: the run's source folder is cut off, the toolchain folder becomes
// "toolchain/rv32i/", and the run's temporary object files keep only their base name.
import type { Rv32iDiagnostic } from '../rv32iCompile';

/** The form the toolchain folder takes in messages and the log */
export const TOOLCHAIN_NAME = 'toolchain/rv32i';

const CLANG_RE = /^(.+?):(\d+):(?:(\d+):)? (fatal error|error|warning|note|remark): (.*)$/;
const DRIVER_RE = /^(?:clang(?:\+\+)?|clang-\d+)(?:\.exe)?: (fatal error|error|warning|note): (.*)$/i;
const LLD_RE = /^(?:ld\.lld|lld|ld)(?:\.exe)?: (error|warning): (.*)$/i;
const INCLUDED_RE = /^(?:In file included from|\s+from) (.+?):(\d+):?$/;
const LLD_LOC_RE = /^>>> (?:referenced by|defined at) (.+?)(?::(\d+))?(?: \((.*)\))?$/;
const GENERATED_RE = /^\d+ (?:errors?|warnings?)(?: and \d+ (?:errors?|warnings?))? generated\.$/;

export interface RunPaths {
  srcDir?: string;
  tmpDir?: string;
  toolchainDir?: string;
  isWin?: boolean;
}

const slash = (p: string) => String(p).replace(/\\/g, '/');

/** Prefix test on slash-normalized paths, case-blind on Windows */
function cut(p: string, dir: string | undefined, isWin: boolean): string | null {
  if (!dir) return null;
  const base = slash(dir).replace(/\/+$/, '') + '/';
  const a = isWin ? p.toLowerCase() : p;
  const b = isWin ? base.toLowerCase() : base;
  return a.startsWith(b) ? p.slice(base.length) : null;
}

/** Absolute run paths -> the names the user knows; system marks a toolchain file */
export function makePathMapper({ srcDir, tmpDir, toolchainDir, isWin = false }: RunPaths = {}) {
  return (raw: string): { file: string; system: boolean } => {
    let p = slash(raw).trim();
    const inSrc = cut(p, srcDir, isWin);
    if (inSrc !== null) return { file: inSrc, system: false };
    const inTool = cut(p, toolchainDir, isWin);
    if (inTool !== null) return { file: `${TOOLCHAIN_NAME}/${inTool}`, system: true };
    const inTmp = cut(p, tmpDir, isWin);
    if (inTmp !== null) return { file: inTmp, system: false };
    while (p.startsWith('./')) p = p.slice(2);
    return { file: p, system: false };
  };
}

/** Replaces the run's absolute folders in free text (the log, a message) with the user's names */
export function cleanText(text: string, { srcDir, tmpDir, toolchainDir, isWin = false }: RunPaths = {}): string {
  let out = String(text);
  const swap = (dir: string | undefined, to: string) => {
    if (!dir) return;
    for (const form of new Set([dir, slash(dir)])) {
      const trimmed = form.replace(/[\\/]+$/, '');
      const esc = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(`${esc}[\\\\/]`, isWin ? 'gi' : 'g'), to);
    }
  };
  swap(toolchainDir, `${TOOLCHAIN_NAME}/`);
  swap(srcDir, '');
  swap(tmpDir, '');
  return out;
}

/** The compiler output as a list of messages (see Rv32iDiagnostic) */
export function parseDiagnostics(log: string, paths: RunPaths = {}): Rv32iDiagnostic[] {
  const mapPath = makePathMapper(paths);
  const clean = (t: string) => cleanText(t, paths);
  const lines = String(log || '').replace(/\r\n?/g, '\n').split('\n');
  const list: Rv32iDiagnostic[] = [];
  let includes: { file: string; line: number }[] = [];
  let lldOpen: Rv32iDiagnostic | null = null; // the ld.lld message whose ">>>" lines come next

  for (const line of lines) {
    if (line.trim() === '' || GENERATED_RE.test(line.trim())) continue;

    const inc = INCLUDED_RE.exec(line);
    if (inc) {
      includes.push({ file: mapPath(inc[1]).file, line: Number(inc[2]) });
      continue;
    }

    if (lldOpen && line.startsWith('>>>')) {
      const loc = LLD_LOC_RE.exec(line.trim());
      // The first place is the message's own; more (a duplicate symbol's other definition) go to related. The
      // object-file lines (">>>    x.o:(main)") add nothing the user can open.
      if (loc && !/\.o$/i.test(loc[1])) {
        const m = mapPath(loc[1]);
        const at = loc[2] ? Number(loc[2]) : null;
        if (lldOpen.file === null) {
          lldOpen.file = m.file;
          lldOpen.line = at;
          if (m.system) lldOpen.system = true;
        } else {
          (lldOpen.related ||= []).push({ file: m.file, line: at });
        }
      }
      continue;
    }
    lldOpen = null;

    const lld = LLD_RE.exec(line);
    if (lld) {
      lldOpen = { file: null, line: null, col: null, severity: lld[1].toLowerCase() as 'error' | 'warning', message: clean(lld[2]), tool: 'ld.lld' };
      list.push(lldOpen);
      includes = [];
      continue;
    }

    const drv = DRIVER_RE.exec(line);
    if (drv) {
      const kind = drv[1].toLowerCase();
      const severity = (kind === 'fatal error' ? 'error' : kind) as Rv32iDiagnostic['severity'];
      list.push({ file: null, line: null, col: null, severity, message: clean(drv[2]), tool: 'clang' });
      includes = [];
      continue;
    }

    const cl = CLANG_RE.exec(line);
    if (cl) {
      const m = mapPath(cl[1]);
      const kind = cl[4];
      const severity = (kind === 'fatal error' ? 'error' : kind === 'remark' ? 'note' : kind) as Rv32iDiagnostic['severity'];
      const d: Rv32iDiagnostic = { file: m.file, line: Number(cl[2]), col: cl[3] ? Number(cl[3]) : null, severity, message: clean(cl[5]), tool: 'clang' };
      if (m.system) d.system = true;
      if (includes.length) d.includedFrom = includes;
      includes = [];
      list.push(d);
    }
    // Anything else (the source line and caret clang prints under a message) is only in the log
  }

  // "linker command failed" only repeats the ld.lld errors above it
  if (list.some((d) => d.tool === 'ld.lld' && d.severity === 'error')) {
    return list.filter((d) => !(d.tool === 'clang' && d.file === null && /^linker command failed/.test(d.message)));
  }
  return list;
}
