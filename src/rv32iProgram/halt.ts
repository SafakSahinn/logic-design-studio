// How a program on the RV32I template ended (v2.0 step C-4c), read from the live parts: the HALTED register goes high
// on a write to EXIT, or on ECALL / EBREAK, and stays high until RESET. Pure functions over the circuit's components.
import type { CircuitComponentInstance } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { MEM_PAGE_SIZE } from '../parts/shared/ram';
import { RV32I_LABELS, RV32I_MEM_ADDR_BITS, RV32I_SKELETON_LABELS } from '../presets/rv32i/memoryMap';
import { findRv32iTemplate } from './load';

/** 'exit': the program wrote `code` to EXIT (returning from main does); else the instruction the core stopped at */
export type Rv32iHalt = { cause: 'exit'; code: number } | { cause: 'ecall' | 'ebreak' };

type C = CircuitComponentInstance;

const ECALL = 0x0000_0073;
const EBREAK = 0x0010_0073;

/** An output as an unsigned number; null while a bit is not 0 or 1 */
function outputOf(c: C | undefined): number | null {
  const pin = c?.outputs[0];
  if (!pin) return null;
  const bits: SignalValue[] = pin.bits ?? [pin.value];
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return null;
  }
  return v;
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
    const word = ((pc >>> 2) - 1) & ((1 << RV32I_MEM_ADDR_BITS) - 1);
    const instr = found.rom.state.memPages?.[String(Math.floor(word / MEM_PAGE_SIZE))]?.[word % MEM_PAGE_SIZE] ?? 0;
    if (instr >>> 0 === ECALL) return { cause: 'ecall' };
    if (instr >>> 0 === EBREAK) return { cause: 'ebreak' };
  }
  const code = outputOf(components.find((c) => c.type === 'register' && c.label === RV32I_LABELS.exit));
  return code === null ? null : { cause: 'exit', code: code | 0 };
}

/** The i18n key and values of an ending: t(key, params) in the rv32iProgram namespace */
export const haltMessage = (h: Rv32iHalt): { key: string; params: Record<string, number> } =>
  h.cause === 'exit' ? { key: 'halt.exit', params: { code: h.code } } : { key: `halt.${h.cause}`, params: {} };
