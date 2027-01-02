// Circuits of lessons 10-12 of "From gates to RV32I" (the CPU lessons): the starter sheets, the reference ICs the
// `continue` starters fall back to (a 4-bit adder and the 32-bit ALU, named "... (reference)" in the UI language),
// and the CPU the student puts their ALU into. Built with the preset Sheet builder, so parts keep fixed ids.
import type { CircuitComponentInstance, CustomSubcircuit } from '../../../../types/circuit';
import { configureArith } from '../../../../utils/componentModel';
import { createSubcircuitInstance } from '../../../../utils/subcircuitManager';
import { Sheet, type Pin } from '../../../../presets/rv32i/sheet';
import { rv32iReferenceCpu, rv32iSkeleton } from '../../../../presets/rv32i/skeleton';
import { RV32I_IC_IDS } from '../../../../presets/rv32i/units';
import { bindRoles } from '../../../check/binder';
import { portCandidates } from '../../../check/ics';
import { LESSON_REFERENCE_PREFIX } from '../../../check/workspace';
import { ts } from '../../../text';
import type { RoleSpec, StarterCircuit } from '../../../types';
import { SERIES_ID, SERIES_NAMESPACE, referenceFullAdder, referenceHalfAdder } from '../circuits';
import { ADDER4_PORTS } from '../adder4';
import { ADDER4_REFERENCE_ID, referenceAdder4 } from '../blocks';
import { SHIFTER32_PORTS } from '../shifter';

/** The reference 4-bit adder is lesson 3's (blocks.ts): one IC, one id */
export const ADD4_REFERENCE_ID = ADDER4_REFERENCE_ID;
export const SHIFT32_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_shift32`;
export const ALU32_REFERENCE_ID = `${LESSON_REFERENCE_PREFIX}${SERIES_ID}_alu32`;
/** The CPU of lesson 11: the RV32I CPU IC of "Build it yourself" with the template's units, under an id of its own */
export const LESSON_CPU_IC_ID = `lesson_${SERIES_ID}_cpu_v1`;

/** The RV32I ALU's interface (src/presets/rv32i/units.ts): ALUOP = funct3, plus 8 for SUB / SRA */
export const ALU32_PORTS: RoleSpec[] = [
  { role: 'A', dir: 'in', width: 32, aliases: ['X', 'IN_A', 'RS1'] },
  { role: 'B', dir: 'in', width: 32, aliases: ['Y_IN', 'IN_B', 'RS2'] },
  { role: 'ALUOP', dir: 'in', width: 4, aliases: ['OP', 'ALU_OP', 'F', 'ISLEM'] },
  { role: 'Y', dir: 'out', width: 32, aliases: ['RESULT', 'OUT', 'SONUC', 'R'] },
];

export const ALU_OP = { ADD: 0, SLL: 1, SLT: 2, SLTU: 3, XOR: 4, SRL: 5, OR: 6, AND: 7, SUB: 8, SRA: 13 } as const;

const M32 = 0xffffffffn;
const signed = (v: bigint) => (v & 0x80000000n ? v - 0x100000000n : v);

/** The RV32I ALU's result for an operation, undefined for the codes it does not use */
export function aluResult(a: bigint, b: bigint, op: number): bigint | undefined {
  const sh = b & 31n;
  switch (op) {
    case ALU_OP.ADD:
      return (a + b) & M32;
    case ALU_OP.SUB:
      return (a - b) & M32;
    case ALU_OP.AND:
      return a & b;
    case ALU_OP.OR:
      return a | b;
    case ALU_OP.XOR:
      return a ^ b;
    case ALU_OP.SLT:
      return signed(a) < signed(b) ? 1n : 0n;
    case ALU_OP.SLTU:
      return a < b ? 1n : 0n;
    case ALU_OP.SLL:
      return (a << sh) & M32;
    case ALU_OP.SRL:
      return a >> sh;
    case ALU_OP.SRA:
      return (signed(a) >> sh) & M32;
    default:
      return undefined;
  }
}

/**
 * The reference 32-bit shifter (lesson 9's IC, ports SHIFTER32_PORTS): the built-in shifter parts for SLL, SRL and
 * SRA, and a multiplexer on RIGHT and ARITH (RIGHT = 0 shifts left whatever ARITH is)
 */
export function referenceShifter32(): CustomSubcircuit {
  const s = new Sheet('lref_shift32');
  const a = s.input('A', 32);
  const sh = s.input('SH', 5);
  const right = s.input('RIGHT');
  const arith = s.input('ARITH');
  s.col(1);
  const shift = (type: 'll' | 'lr' | 'ar', label: string): Pin => {
    const part = s.add('shifter', { label, configure: (c) => configureArith(c, { width: 32 }), state: { shiftType: type } });
    s.link(a, [part, 'a']);
    s.link(sh, [part, 'dist']);
    return [part, 'out'];
  };
  const sll = shift('ll', 'SLL');
  const srl = shift('lr', 'SRL');
  const sra = shift('ar', 'SRA');
  s.col(2);
  const sel = s.concat([[right, 1], [arith, 1]], 'RIGHT, ARITH');
  s.output('Y', s.mux(sel, 2, [sll, srl, sll, sra], 32, 'Y'), 32);
  return s.toSubcircuit(SHIFT32_REFERENCE_ID, ts(SERIES_NAMESPACE, 'ref.shift32'), 'SHIFT32-REF', ts(SERIES_NAMESPACE, 'ref.shift32Desc'), '#0f766e');
}

/** The reference ICs lesson 10 falls back to without the student's 4-bit adder: half adder, full adder, 4-bit adder */
export function referenceAdderChain(): CustomSubcircuit[] {
  const ha = referenceHalfAdder();
  const fa = referenceFullAdder(ha);
  return [ha, fa, referenceAdder4(fa)];
}

/** An IC instance in the sheet's current column, its pins by the IC's port roles (the binder maps roles to ports) */
export function placeIc(s: Sheet, def: CustomSubcircuit, ports: RoleSpec[], label: string): (role: string) => Pin {
  const b = bindRoles(ports, portCandidates(def));
  const { comp } = s.placeIc((x, y) => createSubcircuitInstance(def, x, y, label));
  return (role) => {
    const port = b.bound.get(role)?.candidate.key;
    if (!port) throw new Error(`IC ${def.name}: no port for ${role}`);
    return [comp, port];
  };
}

export interface Alu32Pins {
  a: Pin;
  b: Pin;
  op: Pin;
  /** The Y LED's input */
  y: Pin;
}

/** The sheet of lesson 10: 32-bit switches A and B, a 4-bit switch ALUOP, a 32-bit LED Y; `build` fills the middle */
export function aluSheet(prefix: string, build?: (s: Sheet, p: Alu32Pins) => void): StarterCircuit {
  const s = new Sheet(prefix);
  s.col(0);
  const a = s.add('switch', { label: 'A', width: 32, id: 'sw_a' });
  const b = s.add('switch', { label: 'B', width: 32, id: 'sw_b' });
  const op = s.add('switch', { label: 'ALUOP', width: 4, id: 'sw_op' });
  s.col(8);
  const y = s.add('led', { label: 'Y', width: 32, id: 'led_y' });
  s.col(1);
  build?.(s, { a: [a, 'out'], b: [b, 'out'], op: [op, 'out'], y: [y, 'in'] });
  s.finish();
  return { components: s.comps, wires: s.wires };
}

/**
 * The 32-bit ALU from the series' blocks: eight 4-bit adders in a ripple chain make an adder-subtractor (B through
 * XOR with SUB, SUB into the first carry; SUB is on for SUB, SLT and SLTU), SLT and SLTU come from its sign, overflow
 * and carry (lesson 6), one 32-bit shifter (lesson 9: RIGHT = ALUOP bit 2, ARITH = ALUOP bit 3 give SLL 1, SRL 5,
 * SRA 13), the bitwise gates, and a multiplexer on ALUOP picks the result
 */
export function buildAlu32(s: Sheet, add4: CustomSubcircuit, shift32: CustomSubcircuit, p: Omit<Alu32Pins, 'y'>): Pin {
  const [op1, op2, op3] = s.slice(p.op, 4, [[1, 1], [2, 2], [3, 3]], 'ALUOP bits');
  // SUB for ALUOP 8 (and 13, where the sum is not used), 2 and 3: op3 OR (op1 AND NOT op2)
  const sub = s.gate('or', [op3, s.gate('and', [op1, op2], 1, [1])], 1, [], 'SUB');
  s.col(2);
  const subMask = s.extend(sub, 1, 32, 'sign', 'SUB x32');
  const bx = s.gate('xor', [p.b, subMask], 32, [], 'B xor SUB');
  const nib = Array.from({ length: 8 }, (_, i) => [4 * i, 4 * i + 3] as const);
  const as = s.slice(p.a, 32, nib, 'A nibbles');
  const bs = s.slice(bx, 32, nib, 'B nibbles');
  let carry: Pin = sub;
  const sums: Pin[] = [];
  for (let i = 0; i < 8; i++) {
    s.col(3 + (i % 2));
    const f = placeIc(s, add4, ADDER4_PORTS, `ADD4 ${i}`);
    s.link(as[i], f('A'));
    s.link(bs[i], f('B'));
    s.link(carry, f('CIN'));
    sums.push(f('S'));
    carry = f('COUT');
  }
  s.col(5);
  const sum = s.concat(sums.map((x) => [x, 4] as const), 'A +/- B');
  // SLTU: A < B unsigned is "no carry out" of A + ~B + 1; SLT: the sign of A - B, corrected by the overflow
  const a31 = s.bit(p.a, 32, 31);
  const b31 = s.bit(p.b, 32, 31);
  const s31 = s.bit(sum, 32, 31);
  const ltu = s.not(carry);
  const differ = s.gate('xor', [a31, b31], 1, [], 'signs differ');
  const lt = s.gate('or', [s.gate('and', [differ, a31]), s.gate('and', [differ, s31], 1, [0])], 1, [], 'SLT');
  const slt = s.extend(lt, 1, 32, 'zero');
  const sltu = s.extend(ltu, 1, 32, 'zero');
  s.col(6);
  const [shamt] = s.slice(p.b, 32, [[0, 4]], 'shamt');
  const shifter = placeIc(s, shift32, SHIFTER32_PORTS, 'SHIFT32');
  s.link(p.a, shifter('A'));
  s.link(shamt, shifter('SH'));
  s.link(op2, shifter('RIGHT'));
  s.link(op3, shifter('ARITH'));
  const shifted = shifter('Y');
  const and = s.gate('and', [p.a, p.b], 32, [], 'AND');
  const or = s.gate('or', [p.a, p.b], 32, [], 'OR');
  const xor = s.gate('xor', [p.a, p.b], 32, [], 'XOR');
  s.col(7);
  const ins: (Pin | undefined)[] = [sum, shifted, slt, sltu, xor, shifted, or, and, sum];
  ins[ALU_OP.SRA] = shifted;
  return s.mux(p.op, 4, ins, 32, 'result');
}

/** The reference 32-bit ALU IC (lesson 10's solution, packaged): lesson 11 falls back to it */
export function referenceAlu32(add4: CustomSubcircuit, shift32: CustomSubcircuit): CustomSubcircuit {
  const s = new Sheet('lref_alu32');
  const a = s.input('A', 32);
  const b = s.input('B', 32);
  const op = s.input('ALUOP', 4);
  s.col(1);
  const y = buildAlu32(s, add4, shift32, { a, b, op });
  s.output('Y', y, 32);
  return s.toSubcircuit(ALU32_REFERENCE_ID, ts(SERIES_NAMESPACE, 'ref.alu32'), 'ALU32-REF', ts(SERIES_NAMESPACE, 'ref.alu32Desc'), '#0f766e');
}

/** Lesson 11's fallback: the reference ALU and the blocks it is made of */
export function referenceAluIcs(): CustomSubcircuit[] {
  const chain = referenceAdderChain();
  const shift32 = referenceShifter32();
  return [...chain, shift32, referenceAlu32(chain[2], shift32)];
}

/**
 * The CPU IC of lesson 11 (the "Build it yourself" CPU filled with the template's units) under the lesson's own id,
 * so that editing it never changes the presets' CPU; `alu` swaps the ALU unit (the tests' and mutants' way of doing
 * what the student does by hand)
 */
export function lessonCpuIcs(alu?: { def: CustomSubcircuit; ports: RoleSpec[] }): CustomSubcircuit[] {
  const [cpu, ...units] = rv32iReferenceCpu();
  let def: CustomSubcircuit = { ...cpu, id: LESSON_CPU_IC_ID, name: ts(SERIES_NAMESPACE, 'ref.cpu') };
  if (alu) def = swapAlu(def, alu.def, alu.ports);
  return [def, ...units];
}

/** A CPU IC definition with its ALU instance replaced by an instance of `alu`, wired to the same nets by port role */
export function swapAlu(cpu: CustomSubcircuit, alu: CustomSubcircuit, ports: RoleSpec[]): CustomSubcircuit {
  const old = cpu.components.find((c) => c.type === 'subcircuit' && c.state.subcircuitId === RV32I_IC_IDS.alu);
  if (!old) throw new Error('no ALU in the CPU');
  const made = createSubcircuitInstance(alu, old.x, old.y, 'ALU');
  const id = `${old.id}_own`;
  const pin = (p: CircuitComponentInstance['inputs'][number]) => ({ ...p, id: `${id}${p.id.slice(made.id.length)}` });
  const inst: CircuitComponentInstance = { ...made, id, inputs: made.inputs.map(pin), outputs: made.outputs.map(pin) };
  const b = bindRoles(ports, portCandidates(alu));
  // old pin id -> new pin id, by the old port's name (A, B, ALUOP, Y)
  const pinOf = (oldPin: string): string | undefined => {
    const name = [...old.inputs, ...old.outputs].find((p) => p.id === oldPin)?.name;
    const key = name ? b.bound.get(name)?.candidate.key : undefined;
    return key ? `${inst.id}_${key}` : undefined;
  };
  const wires = cpu.wires.map((w) => {
    if (w.fromCompId === old.id) return { ...w, fromCompId: inst.id, fromPinId: pinOf(w.fromPinId) ?? w.fromPinId };
    if (w.toCompId === old.id) return { ...w, toCompId: inst.id, toPinId: pinOf(w.toPinId) ?? w.toPinId };
    return w;
  });
  return { ...cpu, components: cpu.components.map((c) => (c === old ? inst : c)), wires };
}

/** Lesson 11's sheet: the "Build it yourself" circuit (ROM, RAM, MMIO, clock, reset) around the lesson's CPU IC */
export function cpuSheet(cpus: CustomSubcircuit[] = lessonCpuIcs()): StarterCircuit & { subcircuits: CustomSubcircuit[] } {
  const [cpu, ...units] = cpus;
  const t = rv32iSkeleton(undefined, [], cpu, units);
  return { components: t.components, wires: t.wires, subcircuits: t.subcircuits };
}
