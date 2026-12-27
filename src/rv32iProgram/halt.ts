// How a program on the RV32I template ended (v2.0 step C-4c), read from the live parts: the HALTED register goes high
// on a write to EXIT, or on ECALL / EBREAK, and stays high until RESET. Pure functions over the circuit's components.
//
// The privileged variant (privTemplate.ts) halts on a trap without a handler (mtvec = 0): ECALL / EBREAK step past
// themselves as on the plain template, an illegal instruction or an interrupt leaves the PC on the instruction. Its
// TRAP IC still shows the halt for the held instruction, and the CSR IC's MIE and PEND whether an interrupt did it.
// With the ROM data port option (presets/rv32i/romPort.ts) a store to the ROM halts there too: AFAULT shows it.
import type { CircuitComponentInstance, CircuitPin } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { MEM_PAGE_SIZE } from '../parts/shared/ram';
import { RV32I_LABELS, RV32I_MMIO, RV32I_MMIO_BASE, RV32I_SKELETON_LABELS } from '../presets/rv32i/memoryMap';
import { RV32I_PRIV_LABELS } from '../presets/rv32i/privTemplate';
import { RV32I_ROM_PORT_LABELS } from '../presets/rv32i/romPort';
import { findRv32iTemplate, rv32iMemBytesOf } from './load';

/**
 * 'exit': the program wrote `code` to EXIT (returning from main does); 'ecall' / 'ebreak': the instruction the core
 * stopped at; on the privileged variant without a trap handler, 'illegal': the instruction `word` at `pc`, and
 * 'interrupt': an interrupt with this mcause taken before the instruction at `pc`; with the ROM data port,
 * 'storeFault': the store at `pc` into the ROM (a store access fault, mcause 7)
 */
export type Rv32iHalt =
  | { cause: 'exit'; code: number }
  | { cause: 'ecall' | 'ebreak' }
  | { cause: 'illegal'; pc: number; word: number }
  | { cause: 'interrupt'; pc: number; mcause: number }
  | { cause: 'storeFault'; pc: number };

type C = CircuitComponentInstance;

const ECALL = 0x0000_0073;
const EBREAK = 0x0010_0073;

/** A pin as an unsigned number; null while a bit is not 0 or 1 */
function pinValue(pin: CircuitPin | undefined): number | null {
  if (!pin) return null;
  const bits: SignalValue[] = pin.bits ?? [pin.value];
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return null;
  }
  return v;
}

/** The first output as an unsigned number */
const outputOf = (c: C | undefined): number | null => pinValue(c?.outputs[0]);

/** Output `name` of part `c` as a number */
const namedOutput = (c: C | undefined, name: string): number | null => pinValue(c?.outputs.find((p) => p.name === name));

const STORE = 0x23;

/** Register x`n` of the template's REGS IC (inner registers labelled x1..x31) */
function regOf(components: readonly C[], n: number): number | null {
  if (n === 0) return 0;
  const regs = components.find((c) => c.type === 'subcircuit' && c.label === RV32I_LABELS.regs);
  return outputOf(regs?.state.subcircuitInternal?.components.find((c) => c.label === `x${n}`));
}

/** `word` is a store to the EXIT register, with the registers as they are now */
function storesToExit(components: readonly C[], word: number): boolean {
  if ((word & 0x7f) !== STORE) return false;
  const base = regOf(components, (word >>> 15) & 31);
  if (base === null) return false;
  const imm = ((word >> 25) << 5) | ((word >>> 7) & 31);
  return ((base + imm) >>> 0) === RV32I_MMIO_BASE + RV32I_MMIO.EXIT;
}

/**
 * The privileged variant's halt without a handler, from its TRAP and CSR ICs: the instruction at `pc` is illegal, or
 * an enabled interrupt is pending; null when TRAP does not halt there
 */
function privHalt(components: readonly C[], pc: number, word: number): Rv32iHalt | null {
  const af = components.find((c) => c.type === 'subcircuit' && c.label === RV32I_ROM_PORT_LABELS.afault);
  if (af && namedOutput(af, 'HALT') === 1 && namedOutput(af, 'FAULT') === 1) return { cause: 'storeFault', pc };
  const trap = components.find((c) => c.type === 'subcircuit' && c.label === RV32I_PRIV_LABELS.trap);
  if (!trap || namedOutput(trap, 'HALT') !== 1) return null;
  const csr = components.find((c) => c.type === 'subcircuit' && c.label === RV32I_PRIV_LABELS.csr);
  const mie = namedOutput(csr, 'MIE');
  const pend = namedOutput(csr, 'PEND');
  if (mie === 1 && pend !== null && pend !== 0) {
    const mcause = namedOutput(trap, 'ICAUSE');
    if (mcause !== null) return { cause: 'interrupt', pc, mcause: mcause >>> 0 };
  }
  return { cause: 'illegal', pc, word };
}

/** How the program ended; null while it runs, or without exactly one template on the canvas */
export function rv32iHaltOf(components: readonly C[]): Rv32iHalt | null {
  // The cheap test first: this is read on every canvas update
  const halted = components.find((c) => c.type === 'register' && c.label === RV32I_LABELS.halt);
  if (!halted || outputOf(halted) !== 1) return null;
  const found = findRv32iTemplate(components);
  if ('code' in found) return null;
  // The PC moves on at the edge that sets HALTED, so the instruction that stopped the core is the one before it
  // (the template's PCU; in "build it yourself" the CPU IC, whose first output is iAddr)
  const pcPart = components.find((c) => c.type === 'subcircuit' && c.label === RV32I_LABELS.pcu) ?? components.find((c) => c.type === 'subcircuit' && c.label === RV32I_SKELETON_LABELS.cpu);
  const pc = outputOf(pcPart);
  if (pc !== null) {
    // (the ROM's words: 2^14, or 2^15 with the 128 KB ROM option)
    const romWords = rv32iMemBytesOf(found.rom) >>> 2;
    const romWord = (byte: number) => {
      const i = (byte >>> 2) & (romWords - 1);
      return (found.rom.state.memPages?.[String(Math.floor(i / MEM_PAGE_SIZE))]?.[i % MEM_PAGE_SIZE] ?? 0) >>> 0;
    };
    const instr = romWord(pc - 4);
    if (instr === ECALL) return { cause: 'ecall' };
    if (instr === EBREAK) return { cause: 'ebreak' };
    // the EXIT write stepped past itself too; else a trap without a handler held the PC
    if (!storesToExit(components, instr)) {
      const trapped = privHalt(components, pc, romWord(pc));
      if (trapped) return trapped;
    }
  }
  const code = outputOf(components.find((c) => c.type === 'register' && c.label === RV32I_LABELS.exit));
  return code === null ? null : { cause: 'exit', code: code | 0 };
}

const hex8 = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

/** The i18n key and values of an ending: t(key, params) in the rv32iProgram namespace */
export function haltMessage(h: Rv32iHalt): { key: string; params: Record<string, number | string> } {
  if (h.cause === 'exit') return { key: 'halt.exit', params: { code: h.code } };
  if (h.cause === 'illegal') return { key: 'halt.illegal', params: { pc: hex8(h.pc), word: hex8(h.word) } };
  if (h.cause === 'storeFault') return { key: 'halt.storeFault', params: { pc: hex8(h.pc) } };
  if (h.cause === 'interrupt') return { key: 'halt.interrupt', params: { pc: hex8(h.pc), mcause: hex8(h.mcause), code: h.mcause & 0x7fffffff } };
  return { key: `halt.${h.cause}`, params: {} };
}
