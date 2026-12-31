// The assembler of the user's own processor (v2.0 step B): assembly text in the instruction set of an ISA
// description (src/isa) becomes memory contents in address units. A unit is a byte, or a whole word when the
// description says "addressUnit": "word"; labels, ".", pc-relative operands and data all count units.
//
// The line syntax is the SoC assembler's (src/soc/asm: its lexer and expressions) plus ";" and "//" comments:
//   label:  mnemonic operands       # comment
// Directives: .text / .data (also .rodata, .bss: the data section), .org addr, .align n (to a multiple of n units),
// .space n [, fill] (also .skip, .zero), .equ name, value (also .set), .cell / .byte / .half / .word / .long values
// (one unit / 8 / 16 / the instruction word / 32 bits each; a width must be a whole number of units),
// .ascii / .asciz / .string "text" (one character per unit), and .globl and friends (ignored).
// The two sections go to the code memory and the data memory (target labels of the project, src/ownIsa/model.ts).
import { evaluate, ExprError as AsmExprError, type ExprScope } from '../soc/asm/expr';
import { lexLine, type Token } from '../soc/asm/lexer';
import type { AsmOperand, IsaAssembler } from '../soc/asm/isa';
import { disassemble, isaAssembler, type IsaModel } from '../isa';
import { OWN_ISA_NAMESPACE } from './ns';

/** Largest number of units a program may fill */
export const MAX_ASM_UNITS = 1 << 22;
const MAX_DIAGNOSTICS = 200;
const MAX_LINES = 200_000;

export interface OwnDiagnostic {
  /** 0-based line and column, and the length of the marked text */
  line: number;
  col: number;
  length: number;
  /** i18n namespace and key */
  ns: string;
  key: string;
  args?: Record<string, string | number>;
}

export type SectionName = 'text' | 'data';

export interface OwnChunk {
  section: SectionName;
  /** Address of the first unit */
  address: number;
  /** Unit values (each unitBits wide) */
  units: number[];
}

export interface OwnListingRow {
  line: number;
  section: SectionName;
  address: number;
  units: number[];
  /** Source text of the line (labels and comments included) */
  source: string;
  /** Disassembly of an instruction (null for data) */
  disasm: string | null;
}

export interface OwnAsmResult {
  ok: boolean;
  diagnostics: OwnDiagnostic[];
  chunks: OwnChunk[];
  symbols: Map<string, number>;
  listing: OwnListingRow[];
  /** Units each section takes (from its start to its highest location) */
  textUnits: number;
  dataUnits: number;
  /** Where the sections start */
  textBase: number;
  dataBase: number;
}

export interface OwnAsmOptions {
  textBase: number;
  /** Start of the data section; null puts it right after the code (one memory for both) */
  dataBase: number | null;
}

interface Statement {
  line: number;
  labels: Token[];
  head?: Token;
  args: Token[];
}

type Item =
  | { kind: 'instr'; st: Statement; section: SectionName; address: number; units: number; bytes: number }
  | { kind: 'data'; st: Statement; section: SectionName; address: number; bits: number; values: Token[][] }
  | { kind: 'raw'; st: Statement; section: SectionName; address: number; units: number[] };

const DATA_BITS: Record<string, number | 'cell' | 'word'> = { '.cell': 'cell', '.byte': 8, '.half': 16, '.short': 16, '.word': 'word', '.long': 32 };
const IGNORED = new Set(['.globl', '.global', '.local', '.type', '.size', '.file', '.ident', '.weak', '.hidden', '.end', '.option', '.attribute']);
const STRINGS = new Set(['.ascii', '.asciz', '.string']);

/** Cuts a ";" or "//" comment outside strings and character constants */
export function stripComment(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"') quote = c;
    else if (c === "'") {
      // a character constant: skip 'x' or '\x'
      i += line[i + 1] === '\\' ? 2 : 1;
      if (line[i + 1] === "'") i++;
    } else if (c === ';' || c === '#' || (c === '/' && line[i + 1] === '/')) return line.slice(0, i);
  }
  return line;
}

function splitOperands(tokens: Token[]): Token[][] {
  const out: Token[][] = [];
  let cur: Token[] = [];
  let depth = 0;
  for (const t of tokens) {
    if (t.kind === 'punct' && (t.text === '(' || t.text === '[')) depth++;
    if (t.kind === 'punct' && (t.text === ')' || t.text === ']')) depth--;
    if (depth === 0 && t.kind === 'punct' && t.text === ',') {
      out.push(cur);
      cur = [];
    } else cur.push(t);
  }
  if (cur.length || out.length) out.push(cur);
  return out;
}

const span = (ts: Token[]) => (ts.length ? { col: ts[0].col, length: ts[ts.length - 1].col + ts[ts.length - 1].length - ts[0].col } : { col: 0, length: 1 });

/** Instruction words as units (a word-addressed set: one unit per word) */
function unitsOfBytes(model: IsaModel, bytes: number[]): number[] {
  return model.unitBits === 8 ? bytes.map((b) => b & 0xff) : wordsOfBytes(model, bytes);
}

/** Instruction words of encoded bytes */
export function wordsOfBytes(model: IsaModel, bytes: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += model.wordBytes) {
    let w = 0;
    for (let k = 0; k < model.wordBytes; k++) {
      const shift = model.littleEndian ? 8 * k : 8 * (model.wordBytes - 1 - k);
      w += (bytes[i + k] & 0xff) * 2 ** shift;
    }
    out.push(w);
  }
  return out;
}

/** A value of `bits` bits as units, in the set's byte order */
function unitsOfValue(model: IsaModel, value: number, bits: number): number[] {
  const n = bits / model.unitBits;
  const unitMask = 2 ** model.unitBits;
  let v = BigInt.asUintN(bits, BigInt(value));
  const parts: number[] = [];
  for (let k = 0; k < n; k++) {
    parts.push(Number(v % BigInt(unitMask)));
    v /= BigInt(unitMask);
  }
  return model.littleEndian ? parts : parts.reverse();
}

export function assembleOwn(source: string, model: IsaModel, options: OwnAsmOptions, isa: IsaAssembler = isaAssembler(model)): OwnAsmResult {
  const diagnostics: OwnDiagnostic[] = [];
  const add = (line: number, at: { col: number; length: number }, key: string, args?: Record<string, string | number>, ns = OWN_ISA_NAMESPACE) => {
    if (diagnostics.length < MAX_DIAGNOSTICS) diagnostics.push({ line, col: at.col, length: Math.max(1, at.length), ns, key, ...(args ? { args } : {}) });
  };
  const tokAt = (t: Token | undefined) => (t ? { col: t.col, length: t.length } : { col: 0, length: 1 });
  const exprError = (line: number, e: AsmExprError, fallback: Token[]) =>
    add(line, e.token ? tokAt(e.token) : span(fallback), `asm.error.${e.key}`, e.args, 'soc');

  const registers = new Set(isa.registers.map((r) => r.toLowerCase()));
  const opcodes = new Set(isa.opcodes.map((o) => o.toLowerCase()));
  const lines = source.split('\n');
  if (lines.length > MAX_LINES) {
    add(0, { col: 0, length: 1 }, 'asm.tooManyLines', { max: MAX_LINES });
    return { ok: false, diagnostics, chunks: [], symbols: new Map(), listing: [], textUnits: 0, dataUnits: 0, textBase: options.textBase, dataBase: options.dataBase ?? 0 };
  }

  // ---- statements
  const statements: Statement[] = [];
  lines.forEach((raw, line) => {
    // "name = value" is ".equ name, value" (the lexer has no "="; the columns stay)
    const text = stripComment(raw).replace(/^(\s*[A-Za-z_.$][A-Za-z0-9_.$]*\s*)=/, '$1,');
    const eqForm = text !== stripComment(raw);
    const { tokens, errors } = lexLine(text);
    for (const e of errors) add(line, { col: e.col, length: 1 }, `asm.error.${e.key}`, undefined, 'soc');
    if (errors.length) return;
    const labels: Token[] = [];
    let i = 0;
    while (tokens[i]?.kind === 'ident' && tokens[i + 1]?.kind === 'punct' && tokens[i + 1].text === ':') {
      labels.push(tokens[i]);
      i += 2;
    }
    if (eqForm) {
      statements.push({ line, labels, head: { ...tokens[0], text: '.equ' }, args: tokens });
      return;
    }
    const head = tokens[i];
    if (head && head.kind !== 'ident') {
      add(line, tokAt(head), 'asm.error.expectedInstruction', undefined, 'soc');
      return;
    }
    if (labels.length || head) statements.push({ line, labels, head, args: tokens.slice(i + 1) });
  });

  // ---- layout
  const equ = new Map<string, number>();
  const symbols = new Map<string, number>();
  let items: Item[] = [];
  const extent = { text: 0, data: 0 };

  const constScope = (here: number): ExprScope => ({
    symbol: (n) => (equ.has(n) ? BigInt(equ.get(n)!) : undefined),
    here: BigInt(here),
    isHere: (n) => n === '.' || n === '$',
  });

  const layout = (textBase: number, dataBase: number, report: boolean) => {
    items = [];
    symbols.clear();
    equ.clear();
    const base = { text: textBase, data: dataBase };
    const loc = { text: textBase, data: dataBase };
    extent.text = 0;
    extent.data = 0;
    let section: SectionName = 'text';
    const note = (line: number, at: { col: number; length: number }, key: string, args?: Record<string, string | number>, ns?: string) => {
      if (report) add(line, at, key, args, ns);
    };
    const advance = (n: number) => {
      loc[section] += n;
      extent[section] = Math.max(extent[section], loc[section] - base[section]);
    };
    const constant = (st: Statement, ts: Token[]): number | null => {
      try {
        const v = evaluate(ts, constScope(loc[section]));
        return Number(BigInt.asIntN(53, v));
      } catch (e) {
        if (e instanceof AsmExprError) {
          if (report) exprError(st.line, e, ts);
          return null;
        }
        throw e;
      }
    };
    for (const st of statements) {
      for (const l of st.labels) {
        if (symbols.has(l.text) || equ.has(l.text)) note(st.line, tokAt(l), 'asm.error.duplicateLabel', { name: l.text }, 'soc');
        else {
          symbols.set(l.text, loc[section]);
        }
      }
      const head = st.head;
      if (!head) continue;
      const name = head.text.toLowerCase();
      if (name.startsWith('.')) {
        if (name === '.text') section = 'text';
        else if (name === '.data' || name === '.rodata' || name === '.bss') section = 'data';
        else if (name === '.section') {
          const s = st.args[0]?.text.toLowerCase() ?? '';
          section = s.startsWith('.text') ? 'text' : 'data';
        } else if (name === '.equ' || name === '.set') {
          const parts = splitOperands(st.args);
          const id = parts[0];
          if (parts.length !== 2 || id.length !== 1 || id[0].kind !== 'ident') {
            note(st.line, tokAt(head), 'asm.error.expectedSymbolName', undefined, 'soc');
            continue;
          }
          const v = constant(st, parts[1]);
          if (v === null) continue;
          if (symbols.has(id[0].text)) note(st.line, tokAt(id[0]), 'asm.error.duplicateLabel', { name: id[0].text }, 'soc');
          else equ.set(id[0].text, v);
        } else if (name === '.org') {
          const v = constant(st, st.args);
          if (v === null) continue;
          if (v < 0 || v > 0xffffffff) note(st.line, span(st.args), 'asm.badAddress');
          else {
            loc[section] = v;
            extent[section] = Math.max(extent[section], v - base[section]);
          }
        } else if (name === '.align' || name === '.balign' || name === '.p2align') {
          const v = constant(st, st.args);
          if (v === null) continue;
          const n = name === '.p2align' ? 2 ** v : v;
          if (!Number.isInteger(n) || n < 1 || n > 1 << 20) {
            note(st.line, span(st.args), 'asm.badAlign');
            continue;
          }
          const pad = (n - (loc[section] % n)) % n;
          if (pad) items.push({ kind: 'raw', st, section, address: loc[section], units: new Array<number>(pad).fill(0) });
          advance(pad);
        } else if (name === '.space' || name === '.skip' || name === '.zero') {
          const parts = splitOperands(st.args);
          const n = constant(st, parts[0] ?? []);
          const fill = parts[1] ? constant(st, parts[1]) : 0;
          if (n === null || fill === null) continue;
          if (n < 0 || n > MAX_ASM_UNITS) {
            note(st.line, span(st.args), 'asm.tooLarge', { max: MAX_ASM_UNITS });
            continue;
          }
          items.push({ kind: 'raw', st, section, address: loc[section], units: new Array<number>(n).fill(Number(BigInt.asUintN(model.unitBits, BigInt(fill)))) });
          advance(n);
        } else if (name in DATA_BITS) {
          const w = DATA_BITS[name];
          const bits = w === 'cell' ? model.unitBits : w === 'word' ? model.wordBits : w;
          if (bits % model.unitBits !== 0) {
            note(st.line, tokAt(head), 'asm.dataWidth', { bits, unit: model.unitBits });
            continue;
          }
          const values = splitOperands(st.args);
          if (!values.length || values.some((v) => !v.length)) {
            note(st.line, tokAt(head), 'asm.error.expectedValue', undefined, 'soc');
            continue;
          }
          items.push({ kind: 'data', st, section, address: loc[section], bits, values });
          advance((values.length * bits) / model.unitBits);
        } else if (STRINGS.has(name)) {
          const units: number[] = [];
          for (const part of splitOperands(st.args)) {
            if (part.length !== 1 || part[0].kind !== 'string') {
              note(st.line, span(part), 'asm.expectedString');
              continue;
            }
            for (const ch of part[0].text) units.push(ch.charCodeAt(0));
            if (name !== '.ascii') units.push(0);
          }
          items.push({ kind: 'raw', st, section, address: loc[section], units });
          advance(units.length);
        } else if (!IGNORED.has(name)) note(st.line, tokAt(head), 'asm.unknownDirective', { name: head.text });
        continue;
      }
      if (!opcodes.has(name)) {
        note(st.line, tokAt(head), 'asm.error.unknownInstruction', { name: head.text }, 'soc');
        continue;
      }
      // the size may depend on constant operands (a "li" with variants)
      const parts = splitOperands(st.args);
      const bytes = isa.instructionSize(name, (k) => {
        const ts = parts[k];
        if (!ts || ts.some((t) => t.kind === 'ident' && !equ.has(t.text))) return undefined;
        try {
          return evaluate(ts, constScope(0));
        } catch {
          return undefined;
        }
      });
      const units = (bytes / model.wordBytes) * model.wordUnits;
      items.push({ kind: 'instr', st, section, address: loc[section], units, bytes });
      advance(units);
    }
  };

  let dataBase = options.dataBase ?? 0;
  layout(options.textBase, dataBase, options.dataBase !== null);
  if (options.dataBase === null) {
    const end = options.textBase + extent.text;
    dataBase = Math.ceil(end / model.wordUnits) * model.wordUnits;
    layout(options.textBase, dataBase, true);
  }
  const textBase = options.textBase;
  if (extent.text + extent.data > MAX_ASM_UNITS) add(0, { col: 0, length: 1 }, 'asm.tooLarge', { max: MAX_ASM_UNITS });

  // ---- encoding
  const scopeAt = (here: number): ExprScope => ({
    symbol: (n) => (symbols.has(n) ? BigInt(symbols.get(n)!) : equ.has(n) ? BigInt(equ.get(n)!) : undefined),
    here: BigInt(here),
    isHere: (n) => n === '.' || n === '$',
    call: (fn, arg) => {
      const f = isa.functions?.[fn];
      return f ? f(arg, { here: BigInt(here), memo: new Map() }) : undefined;
    },
  });
  const chunks: OwnChunk[] = [];
  const listing: OwnListingRow[] = [];
  const emit = (st: Statement, section: SectionName, address: number, units: number[], disasm: string | null) => {
    const last = chunks[chunks.length - 1];
    if (last && last.section === section && last.address + last.units.length === address) last.units.push(...units);
    else chunks.push({ section, address, units: [...units] });
    listing.push({ line: st.line, section, address, units, source: lines[st.line], disasm });
  };
  for (const item of items) {
    const st = item.st;
    if (item.kind === 'raw') {
      emit(st, item.section, item.address, item.units, null);
      continue;
    }
    if (item.kind === 'data') {
      const units: number[] = [];
      let address = item.address;
      for (const v of item.values) {
        let value = 0;
        try {
          value = Number(BigInt.asIntN(53, evaluate(v, scopeAt(address))));
        } catch (e) {
          if (e instanceof AsmExprError) exprError(st.line, e, v);
          else throw e;
        }
        if (value < -(2 ** (item.bits - 1)) || value >= 2 ** item.bits) add(st.line, span(v), 'asm.dataRange', { bits: item.bits });
        const u = unitsOfValue(model, value, item.bits);
        units.push(...u);
        address += u.length;
      }
      emit(st, item.section, item.address, units, null);
      continue;
    }
    const parts = splitOperands(st.args);
    const operands: AsmOperand[] = [];
    let bad = false;
    const opcode = st.head!.text.toLowerCase();
    for (const [index, p] of parts.entries()) {
      if (!p.length) {
        add(st.line, tokAt(st.head), 'asm.error.expectedValue', undefined, 'soc');
        bad = true;
        break;
      }
      if (p.length === 1 && p[0].kind === 'ident' && registers.has(p[0].text.toLowerCase())) {
        operands.push({ kind: 'reg', name: p[0].text.toLowerCase() });
        continue;
      }
      // a name that only this operand knows (a set operand's letters, a machine register "c3" / "epc"), else a symbol
      if (p.length === 1 && p[0].kind === 'ident') {
        const named = isa.namedOperand?.(opcode, p[0].text.toLowerCase(), index);
        if (named !== undefined) {
          operands.push({ kind: 'imm', value: named });
          continue;
        }
        const notName = symbols.has(p[0].text) || equ.has(p[0].text) ? undefined : isa.namedOperandError?.(opcode, p[0].text, index);
        if (notName) {
          add(st.line, tokAt(p[0]), notName.key, notName.args, notName.ns);
          bad = true;
          break;
        }
      }
      const n = p.length;
      // offset(base)
      if (n >= 3 && p[n - 1].text === ')' && p[n - 3].text === '(' && p[n - 2].kind === 'ident' && registers.has(p[n - 2].text.toLowerCase())) {
        const off = p.slice(0, n - 3);
        let offset = 0;
        try {
          offset = off.length ? Number(BigInt.asIntN(53, evaluate(off, scopeAt(item.address)))) : 0;
        } catch (e) {
          if (!(e instanceof AsmExprError)) throw e;
          exprError(st.line, e, off);
          bad = true;
          break;
        }
        operands.push({ kind: 'mem', offset, base: p[n - 2].text.toLowerCase() });
        continue;
      }
      try {
        operands.push({ kind: 'imm', value: Number(BigInt.asIntN(53, evaluate(p, scopeAt(item.address)))) });
      } catch (e) {
        if (!(e instanceof AsmExprError)) throw e;
        exprError(st.line, e, p);
        bad = true;
        break;
      }
    }
    if (bad) continue;
    const r = isa.encode({ opcode, operands, address: item.address, size: item.bytes });
    if ('error' in r) {
      const at = r.error.operand !== undefined && parts[r.error.operand] ? span(parts[r.error.operand]) : tokAt(st.head);
      add(st.line, at, r.error.key, r.error.args, r.error.ns === 'soc' ? 'soc' : r.error.ns);
      continue;
    }
    const units = unitsOfBytes(model, r.bytes);
    const words = wordsOfBytes(model, r.bytes);
    const disasm = words.map((w, k) => disassemble(model, w, item.address + k * model.wordUnits) ?? '?').join(' ; ');
    emit(st, item.section, item.address, units, disasm);
  }

  // overlapping chunks
  const sorted = [...chunks].sort((a, b) => a.address - b.address || (a.section < b.section ? -1 : 1));
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i - 1];
    const c = sorted[i];
    const sameMemory = options.dataBase === null || p.section === c.section;
    if (sameMemory && c.address < p.address + p.units.length) {
      const rows = listing.filter((l) => l.address === c.address && (options.dataBase === null || l.section === c.section));
      const row = rows[rows.length - 1];
      add(row?.line ?? 0, { col: 0, length: 1 }, 'asm.overlap', { address: `0x${c.address.toString(16)}` });
      break;
    }
  }
  return {
    ok: diagnostics.length === 0,
    diagnostics: diagnostics.sort((a, b) => a.line - b.line || a.col - b.col),
    chunks,
    symbols: new Map([...symbols, ...equ]),
    listing,
    textUnits: extent.text,
    dataUnits: extent.data,
    textBase,
    dataBase,
  };
}
