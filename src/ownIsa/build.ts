// Building an own-processor project (v2.0 step B): the ISA description is compiled, the C program (when it is the
// source) goes through the C mapping into assembly, and the assembly through the own-ISA assembler into memory
// contents. Every problem on the way is a diagnostic of the text it is in.
//
// C + assembly (source "cAsm", 6.x): the assembly tab is assembled once on its own only to learn the labels it
// defines (compileC lets C call them), then the generated code, a ".text" line and the assembly tab are assembled
// as one text, so labels are shared both ways. A diagnostic in the generated part is placed in "generated", one in
// the assembly tab's part in "asm" with its line counted from the tab's first line.
import { compileIsa, IsaFileError, type IsaFile, type IsaModel } from '../isa';
import { assembleOwn, type OwnAsmResult, type OwnDiagnostic } from './asm';
import { compileC } from './c/compile';
import { parseMapping, readJson, type CMapping } from './c/mapping';
import type { OwnIsaProject, OwnIsaSource } from './model';
import { OWN_ISA_NAMESPACE } from './ns';

/** Where a diagnostic is: a tab of the project, or the assembly generated from C */
export type OwnDiagnosticPlace = 'isa' | 'mapping' | 'asm' | 'c' | 'generated';

export interface PlacedDiagnostic extends OwnDiagnostic {
  place: OwnDiagnosticPlace;
}

export interface OwnBuildResult {
  ok: boolean;
  source: OwnIsaSource;
  model: IsaModel | null;
  mapping: CMapping | null;
  /** Assembly generated from the C program */
  generated: string | null;
  asm: OwnAsmResult | null;
  diagnostics: PlacedDiagnostic[];
}

/** The compiled ISA description, or its problem as a diagnostic */
export function compileIsaText(text: string): { model: IsaModel } | { diagnostic: PlacedDiagnostic } {
  const read = readJson(text);
  if ('problem' in read) {
    const p = read.problem;
    return { diagnostic: { place: 'isa', line: p.line ?? 0, col: p.col ?? 0, length: 1, ns: OWN_ISA_NAMESPACE, key: 'isa.json', args: p.args } };
  }
  try {
    return { model: compileIsa(read.value as IsaFile) };
  } catch (e) {
    if (!(e instanceof IsaFileError)) throw e;
    // point at the entry's name in the text when it can be found
    const name = /\(([^)]*)\)/.exec(e.where)?.[1] ?? e.where.split('.').pop() ?? '';
    const at = name ? text.indexOf(`"${name}"`) : -1;
    const before = at < 0 ? [''] : text.slice(0, at).split('\n');
    return {
      diagnostic: { place: 'isa', line: before.length - 1, col: before[before.length - 1].length, length: name.length + 2, ns: OWN_ISA_NAMESPACE, key: 'isa.file', args: { detail: e.message } },
    };
  }
}

export function buildOwnIsa(p: OwnIsaProject, source: OwnIsaSource = p.source): OwnBuildResult {
  const result: OwnBuildResult = { ok: false, source, model: null, mapping: null, generated: null, asm: null, diagnostics: [] };
  const isa = compileIsaText(p.isa);
  if ('diagnostic' in isa) {
    result.diagnostics.push(isa.diagnostic);
    return result;
  }
  const model = isa.model;
  result.model = model;
  let text = p.asm;
  let place: OwnDiagnosticPlace = 'asm';
  /** First line of the assembly tab in the assembled text (C + assembly); -1: no tab part */
  let asmStart = -1;
  const options = { textBase: p.codeBase, dataBase: p.dataBase };
  if (source === 'c' || source === 'cAsm') {
    const m = parseMapping(p.mapping, model);
    if (!m.mapping) {
      for (const q of m.problems) {
        result.diagnostics.push({ place: 'mapping', line: q.line ?? 0, col: q.col ?? 0, length: 1, ns: OWN_ISA_NAMESPACE, key: `mapping.error.${q.key}`, ...(q.args ? { args: q.args } : {}) });
      }
      return result;
    }
    result.mapping = m.mapping;
    const externals = source === 'cAsm' ? new Set(assembleOwn(p.asm, model, options).symbols.keys()) : undefined;
    const c = compileC(p.c, m.mapping, model, externals ? { externals } : {});
    if (!c.ok) {
      result.diagnostics.push(...c.diagnostics.map((d) => ({ ...d, place: 'c' as const })));
      return result;
    }
    result.generated = c.asm;
    text = c.asm;
    place = 'generated';
    if (source === 'cAsm') {
      const head = `${c.asm.endsWith('\n') ? c.asm : `${c.asm}\n`}    .text\n`;
      asmStart = head.split('\n').length - 1;
      text = head + p.asm;
    }
  }
  const asm = assembleOwn(text, model, options);
  result.asm = asm;
  result.diagnostics.push(
    ...asm.diagnostics.map((d) => (asmStart >= 0 && d.line >= asmStart ? { ...d, line: d.line - asmStart, place: 'asm' as const } : { ...d, place })),
  );
  result.ok = asm.ok;
  return result;
}
