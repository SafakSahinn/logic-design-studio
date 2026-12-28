// The trap unit of a processor on the canvas, as the profiler sees it (v4 F1): the privileged template's TRAP IC (or
// any IC labelled TRAP with the same outputs: a processor of one's own) says on its outputs, for the cycle now, whether
// the instruction fetched takes an exception (EXC, its cause ECAUSE) and whether an interrupt is entered (INTR, its
// cause ICAUSE, bit 31 set). With the ROM data port the AFAULT IC passes TRAP's EXC / ECAUSE on with the store access
// fault added, so EXC / ECAUSE are read there. The interrupted instruction's address (mepc) is the PCU's PC output
// (its FPC, which the debugger watches, is mtvec in an interrupt entry).
//
// The plain template has no trap unit: ECALL and EBREAK halt it, it has no CSRs and no other exception, so it never
// takes a trap. A trap without a handler (mtvec = 0) halts the privileged one too (TRAP's HALT, not EXC / INTR): no
// trap is entered, the program has ended (rv32iProgram/halt.ts tells how).
import type { CircuitComponentInstance } from '../types/circuit';
import type { ClockRunner } from '../utils/circuitEngine';
import { RV32I_LABELS } from '../presets/rv32i/memoryMap';
import { RV32I_PRIV_LABELS } from '../presets/rv32i/privTemplate';
import { RV32I_ROM_PORT_LABELS } from '../presets/rv32i/romPort';
import { icOutput, type DebugProbe } from './target';
import { probeWord } from './read';

type C = CircuitComponentInstance;

/** Where the profiler reads the trap unit: top-level outputs, so the run loop's clock runner reads them */
export interface TrapProbes {
  /** An exception is taken at the next rising edge, and its mcause */
  exc: DebugProbe;
  ecause: DebugProbe;
  /** An interrupt is entered in this cycle, and its mcause; null on a trap unit without interrupts */
  intr: DebugProbe | null;
  icause: DebugProbe | null;
  /** The PC register (mepc of an interrupt entry); null when the PCU has no separate PC output */
  epc: DebugProbe | null;
  /** The cycle counter (CYCLES): a sample with the same count is the same cycle; null when there is none */
  cycles: DebugProbe | null;
}

/** What reads an output word: the clock runner, or a component list (listReader) */
export type OutputReader = Pick<ClockRunner, 'outputWord'>;

/** An OutputReader over the outputs a component list shows */
export const listReader = (components: readonly C[]): OutputReader => ({ outputWord: (id, idx = 0) => probeWord(components, { id, idx }) });

const ic = (components: readonly C[], label: string): C | undefined => components.find((c) => c.type === 'subcircuit' && (c.label ?? '').trim().toUpperCase() === label);

const probe = (c: C | undefined, name: string): DebugProbe | null => {
  const idx = c ? icOutput(c, name) : -1;
  return c && idx >= 0 ? { id: c.id, idx } : null;
};

/** The trap unit's probes; null when the processor has none (the plain template: it cannot take a trap) */
export function findTrapProbes(components: readonly C[]): TrapProbes | null {
  const trap = ic(components, RV32I_PRIV_LABELS.trap);
  if (!trap) return null;
  const af = ic(components, RV32I_ROM_PORT_LABELS.afault);
  const exc = probe(af, 'EXC') ?? probe(trap, 'EXC');
  const ecause = probe(af, 'ECAUSE') ?? probe(trap, 'ECAUSE');
  if (!exc || !ecause) return null;
  const pcu = ic(components, RV32I_LABELS.pcu);
  // (the PC output, when the PCU also has the fetch PC the debugger watches; else the PC watched is the PC register)
  const epc = pcu && icOutput(pcu, 'FPC') >= 0 ? probe(pcu, 'PC') : null;
  const counter = components.find((c) => (c.label ?? '').trim().toUpperCase() === RV32I_LABELS.cycles && c.outputs.length > 0);
  return { exc, ecause, intr: probe(trap, 'INTR'), icause: probe(trap, 'ICAUSE'), epc, cycles: counter ? { id: counter.id, idx: 0 } : null };
}

/** The trap unit's outputs now */
export interface TrapSignals {
  /** mcause of the exception the instruction fetched takes, else null */
  exception: number | null;
  /** The interrupt entered in this cycle, else null */
  interrupt: { cause: number; epc: number | null } | null;
  /** The cycle counter, null when unknown */
  cycles: number | null;
}

const read = (r: OutputReader, p: DebugProbe | null): number | null => (p ? r.outputWord(p.id, p.idx) : null);

export function readTrapSignals(p: TrapProbes, r: OutputReader): TrapSignals {
  const exc = read(r, p.exc) === 1 ? read(r, p.ecause) : null;
  const intr = read(r, p.intr) === 1 ? read(r, p.icause) : null;
  return {
    exception: exc === null ? null : exc >>> 0,
    interrupt: intr === null ? null : { cause: intr >>> 0, epc: read(r, p.epc) },
    cycles: read(r, p.cycles),
  };
}
