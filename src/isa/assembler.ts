// The generic SoC assembler's instruction set (IsaAssembler, src/soc/asm/isa.ts) made from a compiled ISA
// description (v2.0 C-1): base instructions, pseudo-instructions with conditional variants, set operands and the
// file's relocation functions. The layout asks instructionSize, then encode() gets the operands resolved.
import type { AsmEncodeError, AsmInstruction, AsmOperand, IsaAssembler } from '../soc/asm/isa';
import { ISA_NAMESPACE, disassemble, encodeInstruction, type IsaError, type OperandValue } from './codec';
import { evalExpr, ExprError } from './expr';
import { modelEnv, type ExpArg, type Form, type InstructionModel, type IsaModel, type OperandType, type PseudoModel } from './model';

type Result = { bytes: number[] } | { error: AsmEncodeError };

const toError = (e: IsaError): Result => ({
  error: { ns: ISA_NAMESPACE, key: e.key, ...(e.args ? { args: e.args } : {}), ...(e.operand !== undefined ? { operand: e.operand } : {}) },
});

const KIND = { reg: 'r', imm: 'i', mem: 'm' } as const;
const shapeOf = (ops: AsmOperand[]) => ops.map((o) => KIND[o.kind]).join('');

function bytesOf(model: IsaModel, words: number[]): number[] {
  const out: number[] = [];
  for (const w of words) {
    const b: number[] = [];
    for (let k = 0; k < model.wordBytes; k++) b.push((w >>> (8 * k)) & 0xff);
    out.push(...(model.littleEndian ? b : b.reverse()));
  }
  return out;
}

/** Candidates for a mnemonic, in the order they are tried: base forms, then pseudo forms */
type Candidate = { base: InstructionModel; form: Form } | { pseudo: PseudoModel };

export function isaAssembler(model: IsaModel): IsaAssembler {
  const byName = new Map<string, Candidate[]>();
  const add = (n: string, c: Candidate) => {
    const list = byName.get(n) ?? [];
    list.push(c);
    byName.set(n, list);
  };
  for (const i of model.instructions) for (const form of i.forms) add(i.name, { base: i, form });
  for (const p of model.pseudos) add(p.name, { pseudo: p });
  const formOf = (c: Candidate) => ('base' in c ? c.form : c.pseudo.form);
  const typesOf = (c: Candidate) => ('base' in c ? c.base.types : c.pseudo.types);

  const regNumber = (o: AsmOperand) => model.registerIndex.get((o as { name: string }).name.toLowerCase()) ?? -1;

  /** Value of a pseudo operand as the expansion sees it (imm32: int32), or an error */
  const pseudoValue = (type: OperandType, v: number, k: number): number | IsaError => {
    if (type.kind !== 'imm32') return v;
    if (!Number.isFinite(v) || v < -0x80000000 || v > 0xffffffff) return { key: 'asm.range', args: { min: -0x80000000, max: 0xffffffff }, operand: k };
    return Math.trunc(v) | 0;
  };

  function encodePseudo(p: PseudoModel, instr: AsmInstruction): Result {
    const ops = instr.operands;
    const bound = new Map<string, number>();
    /** pseudo operand index of each own name (to point errors at it) */
    const index = new Map<string, number>();
    for (let k = 0; k < p.form.tokens.length; k++) {
      const t = p.form.tokens[k];
      const o = ops[k];
      index.set(t.name, k);
      if (t.kind === 'reg') {
        bound.set(t.name, regNumber(o));
        continue;
      }
      const raw = t.kind === 'imm' ? (o as { value: number }).value : (o as { offset: number }).offset;
      const v = pseudoValue(p.types.get(t.name)!, raw, k);
      if (typeof v !== 'number') return toError(v);
      bound.set(t.name, v);
      if (t.kind === 'mem') {
        index.set(t.base, k);
        bound.set(t.base, model.registerIndex.get((o as { base: string }).base.toLowerCase()) ?? -1);
      }
    }
    const env = modelEnv(model, (n) => (n === 'pc' ? instr.address | 0 : bound.has(n) ? bound.get(n)! | 0 : undefined));
    try {
      let holding = false;
      const variant = p.variants.find((v) => {
        const ok = !v.when || evalExpr(v.when, env) !== 0;
        holding ||= ok;
        return ok && v.size === instr.size;
      });
      if (!variant) {
        const first = p.form.tokens.find((t) => t.kind !== 'reg');
        const shown = first ? bound.get(first.name) : undefined;
        return toError({ key: 'asm.grew', args: { value: shown === undefined ? '?' : `0x${(shown >>> 0).toString(16)}` } });
      }
      const words: number[] = [];
      for (let j = 0; j < variant.expand.length; j++) {
        const e = variant.expand[j];
        const value = (a: Exclude<ExpArg, { kind: 'reg' }>) => (a.expr.k === 'name' && bound.has(a.expr.name) ? bound.get(a.expr.name)! : evalExpr(a.expr, env));
        const reg = (r: number | string) => (typeof r === 'number' ? r : bound.get(r)!);
        const vals: OperandValue[] = e.args.map((a) =>
          a.kind === 'reg' ? { reg: reg(a.reg) } : a.kind === 'imm' ? { imm: value(a) } : { mem: value(a), base: reg(a.base) },
        );
        const r = encodeInstruction(model, e.inst, e.form, vals, (instr.address + j * model.wordUnits) >>> 0);
        if ('error' in r) {
          // point the error at the pseudo operand that went into the failing one unchanged
          const a = r.error.operand === undefined ? undefined : e.args[r.error.operand];
          const name = a === undefined ? undefined : a.kind === 'reg' ? (typeof a.reg === 'string' ? a.reg : undefined) : a.expr.k === 'name' ? a.expr.name : undefined;
          return toError({ ...r.error, operand: name === undefined ? undefined : index.get(name) });
        }
        words.push(r.word);
      }
      return { bytes: bytesOf(model, words) };
    } catch (err) {
      if (err instanceof ExprError) return toError({ key: 'asm.expr', args: { detail: err.message } });
      throw err;
    }
  }

  function encode(instr: AsmInstruction): Result {
    const list = byName.get(instr.opcode.toLowerCase());
    if (!list) return toError({ key: 'asm.unknown', args: { name: instr.opcode } });
    const shape = shapeOf(instr.operands);
    const c = list.find((x) => formOf(x).shape === shape);
    if (!c) return toError({ key: 'asm.operands', args: { format: list.map((x) => formOf(x).text || '—').join(' | ') } });
    if ('pseudo' in c) return encodePseudo(c.pseudo, instr);
    const vals: OperandValue[] = c.form.tokens.map((t, k) => {
      const o = instr.operands[k];
      if (t.kind === 'reg') return { reg: regNumber(o) };
      if (t.kind === 'imm') return { imm: (o as { value: number }).value };
      const m = o as { offset: number; base: string };
      return { mem: m.offset, base: model.registerIndex.get(m.base.toLowerCase()) ?? -1 };
    });
    const r = encodeInstruction(model, c.base, c.form, vals, instr.address >>> 0);
    return 'error' in r ? toError(r.error) : { bytes: bytesOf(model, [r.word]) };
  }

  /** Bytes of a mnemonic; a pseudo with conditional variants decides by its constant operands */
  function instructionSize(opcode: string, constant?: (operand: number) => bigint | undefined): number {
    const list = byName.get(opcode.toLowerCase());
    if (!list) return model.wordBytes;
    const only = list.length === 1 && 'pseudo' in list[0] ? list[0].pseudo : null;
    if (!only) {
      const c = list[0];
      return 'base' in c ? model.wordBytes : c.pseudo.variants[0].size;
    }
    const sizes = only.variants.map((v) => v.size);
    const max = Math.max(...sizes);
    if (sizes.every((s) => s === sizes[0])) return sizes[0];
    const values = new Map<string, number>();
    for (let k = 0; k < only.form.tokens.length; k++) {
      const t = only.form.tokens[k];
      if (t.kind !== 'imm') continue;
      const v = constant?.(k);
      if (v === undefined) continue;
      values.set(t.name, Number(BigInt.asIntN(32, v)));
    }
    try {
      const env = modelEnv(model, (n) => values.get(n));
      for (const v of only.variants) if (!v.when || evalExpr(v.when, env) !== 0) return v.size;
    } catch (err) {
      if (!(err instanceof ExprError)) throw err;
    }
    return max;
  }

  /** Set operands written as letters ("rw", "iorw") and operands of a named set ("c3", "epc") */
  function namedOperand(opcode: string, name: string, index: number): number | undefined {
    for (const c of byName.get(opcode.toLowerCase()) ?? []) {
      const t = formOf(c).tokens[index];
      if (!t || t.kind !== 'imm') continue;
      const ty = typesOf(c).get(t.name);
      if (ty?.kind === 'name') {
        const v = ty.set.index.get(name.toLowerCase());
        if (v !== undefined) return v;
        continue;
      }
      if (ty?.kind !== 'set') continue;
      const pattern = new RegExp('^' + [...ty.letters].map((l) => `(${l}?)`).join('') + '$');
      const m = pattern.exec(name.toLowerCase());
      if (!m || name === '') return undefined;
      let v = 0;
      for (let i = 1; i < m.length; i++) if (m[i]) v |= 1 << (ty.letters.length - i);
      return v;
    }
    return undefined;
  }

  /** A bare name that is neither a name nor a symbol where an operand of a named set goes */
  function namedOperandError(opcode: string, name: string, index: number): AsmEncodeError | undefined {
    const sets = new Set<string>();
    for (const c of byName.get(opcode.toLowerCase()) ?? []) {
      const t = formOf(c).tokens[index];
      const ty = t?.kind === 'imm' ? typesOf(c).get(t.name) : undefined;
      if (ty?.kind === 'name') sets.add(ty.set.summary);
    }
    if (!sets.size) return undefined;
    return { ns: ISA_NAMESPACE, key: 'asm.name', args: { name, names: [...sets].join(' | ') }, operand: index };
  }

  const nopList = byName.get('nop');
  let nop: number[] | undefined;
  if (nopList) {
    const r = encode({ opcode: 'nop', operands: [], address: 0, size: model.wordBytes });
    if ('bytes' in r && r.bytes.length === model.wordBytes) nop = r.bytes;
  }

  const functions: Record<string, (arg: bigint) => bigint | null> = {};
  for (const name of model.functions.keys()) {
    functions[name] = (arg) => {
      try {
        return BigInt(modelEnv(model, () => undefined).call(name, Number(BigInt.asIntN(32, arg)))!);
      } catch (err) {
        if (err instanceof ExprError) return null;
        throw err;
      }
    };
  }

  return {
    name: model.name,
    opcodes: [...byName.keys()],
    registers: [...model.registerIndex.keys()],
    brackets: 'round',
    littleEndian: model.littleEndian,
    ...(nop ? { nop } : {}),
    instructionSize,
    functions,
    namedOperand,
    namedOperandError,
    encode,
    disassemble(readByte, address) {
      let word = 0;
      for (let k = 0; k < model.wordBytes; k++) {
        const v = readByte((address + k) >>> 0);
        if (v === undefined) return null;
        const shift = model.littleEndian ? 8 * k : 8 * (model.wordBytes - 1 - k);
        word |= v << shift;
      }
      const text = disassemble(model, word >>> 0, address);
      return text === null ? null : { text, size: model.wordBytes };
    },
  };
}
