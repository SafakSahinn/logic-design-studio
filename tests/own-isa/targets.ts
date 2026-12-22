// The targets of the own-ISA tests (v2.0 step B): the LDS-16 sample (its own mapping, and a minimal one that leaves
// every optional operation to the compiler's synthesis) and RV32I through an own C mapping (full, and minimal), each
// with a way to run a built program to its end and read its TTY, exit code and memory.
import { assembleOwn, type OwnAsmResult } from '../../src/ownIsa/asm';
import { compileC, type CCompileResult } from '../../src/ownIsa/c/compile';
import { parseMapping, type CMapping } from '../../src/ownIsa/c/mapping';
import type { Target } from '../../src/ownIsa/c/ast';
import { compileIsaText } from '../../src/ownIsa/build';
import { LDS16_ISA_TEXT, LDS16_MAPPING_TEXT } from '../../src/ownIsa/sample/texts';
import { Lds16Cpu } from '../../src/ownIsa/sample/cpu';
import { rv32iModel, type IsaModel } from '../../src/isa';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RefBus, RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';

export interface RunResult {
  tty: number[];
  exit: number;
  steps: number;
  /** An int global by its address and index */
  readInt(address: number, index: number): number;
}

export interface TestTarget {
  name: string;
  model: IsaModel;
  mapping: CMapping;
  target: Target;
  textBase: number;
  dataBase: number;
  mmio: { tty: number; exit: number };
  run(asm: OwnAsmResult, maxSteps: number): RunResult;
}

const lds16Model = (() => {
  const r = compileIsaText(LDS16_ISA_TEXT);
  if ('diagnostic' in r) throw new Error(`LDS-16 ISA: ${JSON.stringify(r.diagnostic)}`);
  return r.model;
})();

function mappingOf(text: string, model: IsaModel): CMapping {
  const m = parseMapping(text, model);
  if (!m.mapping) throw new Error(`mapping: ${JSON.stringify(m.problems)}`);
  return m.mapping;
}

/** A mapping with only the given operations kept */
function only(text: string, keep: readonly string[]): string {
  const raw = JSON.parse(text) as { ops: Record<string, unknown> };
  raw.ops = Object.fromEntries(Object.entries(raw.ops).filter(([k]) => keep.includes(k)));
  return JSON.stringify(raw);
}

const MINIMAL = ['li', 'mov', 'add', 'sub', 'load', 'store', 'loadb', 'storeb', 'jmp', 'bz', 'call', 'enter', 'ret'];

function lds16(name: string, mappingText: string): TestTarget {
  const mapping = mappingOf(mappingText, lds16Model);
  return {
    name,
    model: lds16Model,
    mapping,
    target: { intBits: 16, unitBits: 16 },
    textBase: 0,
    dataBase: 0,
    mmio: { tty: 0xff00, exit: 0xff02 },
    run(asm, maxSteps) {
      const cpu = new Lds16Cpu();
      for (const c of asm.chunks) (c.section === 'text' ? cpu.imem : cpu.dmem).set(c.units, c.address);
      while (!cpu.halted && cpu.steps < maxSteps) cpu.step();
      if (!cpu.halted) throw new Error(`LDS-16 did not halt after ${maxSteps} steps (pc 0x${cpu.pc.toString(16)})`);
      return { tty: cpu.tty, exit: (cpu.exit << 16) >> 16, steps: cpu.steps, readInt: (a, i) => (cpu.dmem[a + i] << 16) >> 16 };
    },
  };
}

export const RV32I_MAPPING_TEXT = JSON.stringify({
  intBits: 32,
  registers: { temps: ['t0', 't1', 't2', 'a1', 'a2', 'a3', 'a4'], ret: 'a0', sp: 'sp', fp: 's0', scratch: 't6' },
  returnSlots: 1,
  startup: ['li sp, 0x10010000', 'mv s0, sp'],
  exit: ['li t0, 0xF0000010', 'sw a0, 0(t0)', 'ebreak'],
  defines: { TTY: '0xF0000004', OUT: '0xF0000000', EXIT: '0xF0000010' },
  ops: {
    li: 'li {d}, {imm}',
    la: 'la {d}, {label}',
    mov: 'mv {d}, {a}',
    add: 'add {d}, {a}, {b}',
    sub: 'sub {d}, {a}, {b}',
    and: 'and {d}, {a}, {b}',
    or: 'or {d}, {a}, {b}',
    xor: 'xor {d}, {a}, {b}',
    not: 'not {d}, {a}',
    neg: 'neg {d}, {a}',
    slt: 'slt {d}, {a}, {b}',
    sltu: 'sltu {d}, {a}, {b}',
    shl: 'sll {d}, {a}, {b}',
    shr: 'srl {d}, {a}, {b}',
    sra: 'sra {d}, {a}, {b}',
    addi: { asm: 'addi {d}, {a}, {imm}', imm: [-2048, 2047] },
    load: { asm: 'lw {d}, {imm}({a})', imm: [-2048, 2047] },
    store: { asm: 'sw {b}, {imm}({a})', imm: [-2048, 2047] },
    loadb: { asm: 'lbu {d}, {imm}({a})', imm: [-2048, 2047] },
    storeb: { asm: 'sb {b}, {imm}({a})', imm: [-2048, 2047] },
    jmp: 'j {label}',
    bz: 'beqz {a}, {label}',
    bnz: 'bnez {a}, {label}',
    call: 'call {label}',
    enter: ['addi sp, sp, -4', 'sw ra, 0(sp)'],
    ret: ['lw ra, 0(sp)', 'addi sp, sp, 4', 'ret'],
  },
});

function rv32i(name: string, mappingText: string): TestTarget {
  const model = rv32iModel();
  const mapping = mappingOf(mappingText, model);
  return {
    name,
    model,
    mapping,
    target: { intBits: 32, unitBits: 8 },
    textBase: 0,
    dataBase: 0x1000_0000,
    mmio: { tty: 0xf000_0004, exit: 0xf000_0010 },
    run(asm, maxSteps) {
      const rom = new Uint8Array(RV32I_ROM_BYTES);
      const ram = new Uint8Array(RV32I_RAM_BYTES);
      for (const c of asm.chunks) {
        if (c.section === 'text') rom.set(c.units, c.address);
        else ram.set(c.units, c.address - 0x1000_0000);
      }
      const bus = new RefBus(rom, ram);
      const core = new Rv32imCore(bus);
      bus.fetchPc = () => core.pc;
      core.reset(0);
      core.toggleRun();
      let steps = 0;
      while (!bus.exited && core.runState === 'running' && steps < maxSteps) {
        core.tick();
        steps++;
      }
      if (!bus.exited) throw new Error(`RV32I did not exit: ${core.runState} at 0x${core.pc.toString(16)} after ${steps} steps`);
      const view = new DataView(bus.ram.buffer);
      return { tty: bus.tty, exit: bus.exit | 0, steps, readInt: (a, i) => view.getInt32(a - 0x1000_0000 + 4 * i, true) };
    },
  };
}

export const TARGETS: TestTarget[] = [
  lds16('lds16', LDS16_MAPPING_TEXT),
  lds16('lds16-min', only(LDS16_MAPPING_TEXT, [...MINIMAL, 'sltu'])),
  rv32i('rv32i', RV32I_MAPPING_TEXT),
  rv32i('rv32i-min', only(RV32I_MAPPING_TEXT, [...MINIMAL, 'slt'])),
];

/** C to assembly to memory contents on a target; throws with the diagnostics on failure */
export function buildFor(t: TestTarget, source: string): { c: CCompileResult; asm: OwnAsmResult } {
  const c = compileC(source, t.mapping, t.model);
  if (!c.ok) throw new Error(`${t.name}: compile: ${JSON.stringify(c.diagnostics)}`);
  const asm = assembleOwn(c.asm, t.model, { textBase: t.textBase, dataBase: t.dataBase });
  if (!asm.ok) {
    const lines = c.asm.split('\n');
    const shown = asm.diagnostics.slice(0, 3).map((d) => `${d.line + 1}: ${lines[d.line]?.trim()} -> ${d.key} ${JSON.stringify(d.args ?? {})}`);
    throw new Error(`${t.name}: assemble:\n  ${shown.join('\n  ')}`);
  }
  return { c, asm };
}
