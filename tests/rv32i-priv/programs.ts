import '../fast-diff/det';
// The privileged RV32I template (src/presets/rv32i/privTemplate.ts, LDS-M profile layer T-circuit) on whole
// programs: the CSR instruction rules, each exception, MRET, WFI / FENCE / FENCE.I, the halt without a handler, a
// timer interrupt at an exact MTIME, MSIP, the IRQ pin, the interrupt priority, a nested interrupt, the demo. Each
// runs on the compiled kernel through the clock runner, cycle by cycle as the canvas drives it, and its registers,
// RAM, OUT, EXIT, TTY and halt are compared with the values the program must give.
//
// Lockstep: a case runs side by side with Rv32imCore too (PC, x1..x31 and the RAM writes after every rising edge)
// when the core has what the case needs. Today's core has no machine timer / MSIP (track B1 adds them) and decodes
// FENCE.I as illegal; those cases say SKIP with the reason until it does (RV32I_PRIV_LOCKSTEP=all forces them).
// No run may fall back to the engine. Then the speed of the variant against the plain template.
//
// The ROM data port option (src/presets/rv32i/romPort.ts): its cases run on the variant built with it, against the
// reference bus with the same option (stores to the ROM fault: mcause 7), and some of the other cases run there too.
// RV32I_PRIV_GATES=1: the same on the gate-level presets (gatePrivTemplate.ts, docs/design/v4-gate-priv.md: no RTL
// unit left, flat on the kernel), against the v3 gate template for the speed; tests/v4-gate-priv runs it so. The ROM
// data port's cases run there too, on the gate-level variant with the option (ROMP and AFAULT's twins, gates/romPort.ts).
// The variant with the ROM data port is built as its preset has it, with the 128 KB ROM (romKb; rom-128k-fault: code,
// a table and a faulting store above 64 KB).
import type { CircuitComponentInstance } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine } from '../../src/kernel/engine';
import { assemble } from '../../src/soc/asm/assembler';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { decode } from '../../src/soc/rv32im/isa';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { RefBus, RV32I_RAM_BYTES as RAM_BYTES } from '../rv32i/refBus';
import { rv32iTemplate, type Rv32iTemplate } from '../../src/presets/rv32i/template';
import { buildRv32iPrivTemplate, rv32iPrivTemplate } from '../../src/presets/rv32i/privTemplate';
import { rv32iHaltOf, type Rv32iHalt } from '../../src/rv32iProgram/halt';
import { rv32iPrivUartConsole } from '../../src/presets/rv32i/privUartConsole';
import { RV32I_PRIV_DEMO_SOURCE, RV32I_PRIV_DEMO_WORDS } from '../../src/presets/rv32i/privDemo';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { rv32iGatePrivTemplate, rv32iGatePrivUartConsole } from '../../src/presets/rv32i/gatePrivTemplate';
import { rv32iGateTemplate } from '../../src/presets/rv32i/gateTemplate';
import { RV32I_ROM_PORT_PRESET_ROM_KB } from '../../src/presets/rv32i/romPortPresets';

const GATES = process.env.RV32I_PRIV_GATES === '1';
const privTemplate = GATES ? rv32iGatePrivTemplate : rv32iPrivTemplate;
const privUartConsole = GATES ? rv32iGatePrivUartConsole : rv32iPrivUartConsole;
const plainTemplate = GATES ? rv32iGateTemplate : rv32iTemplate;

type C = CircuitComponentInstance;

const store = new Map<string, string>();
(globalThis as { localStorage?: unknown }).localStorage ??= {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const FAST = { timing: 'fast' } as const;
const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

// ---- reading the circuit ----

const num = (bits: SignalValue[] | undefined, value?: SignalValue): number => {
  if (!bits) return value === 0 ? 0 : value === 1 ? 1 : NaN;
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return NaN;
  }
  return v;
};
const byId = (comps: readonly C[], id: string) => {
  const c = comps.find((x) => x.id === id);
  if (!c) throw new Error(`no part ${id}`);
  return c;
};
const qOf = (c: C) => num(c.outputs[0].bits, c.outputs[0].value);
const circuitRegs = (comps: readonly C[]): number[] => {
  const inner = byId(comps, 'rv_regs').state.subcircuitInternal?.components ?? [];
  return Array.from({ length: 32 }, (_, i) => (i === 0 ? 0 : qOf(inner.find((c) => c.id === `regs_x${i}`)!)));
};
const circuitPc = (comps: readonly C[]) => num(byId(comps, 'rv_pcu').outputs[0].bits);
const ramWord = (comps: readonly C[], wordIndex: number): number => {
  const pages = byId(comps, 'rv_dmem').state.memPages ?? {};
  return (pages[String(Math.floor(wordIndex / MEM_PAGE_SIZE))]?.[wordIndex % MEM_PAGE_SIZE] ?? 0) >>> 0;
};
/** The TTY's text: its committed rows and the one being written */
const ttyText = (comps: readonly C[]) => {
  const s = byId(comps, 'rv_tty').state;
  return [...(s.ttyLines ?? []).slice(0, s.ttyRow ?? 0), s.ttyLast ?? ''].join('\n');
};

// ---- programs ----

interface Program {
  rom: Uint8Array;
  ram: Uint8Array;
  romWords: number[];
  ramWords: number[];
  sym: (name: string) => number;
}

function build(name: string, source: string): Program {
  const r = assemble(source, rv32imAssembler);
  if (!r.ok || !r.image) throw new Error(`${name}: ${JSON.stringify(r.diagnostics.slice(0, 3))}`);
  const rom = new Uint8Array(128 * 1024);
  const ram = new Uint8Array(RAM_BYTES);
  for (const ch of r.image.chunks) {
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ram.set(ch.data, ch.address - RV32I_RAM_BASE);
    else rom.set(ch.data, ch.address);
  }
  const words = (b: Uint8Array) => {
    const out: number[] = [];
    let last = 0;
    for (let i = 0; i < b.length; i += 4) {
      const w = (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
      out.push(w);
      if (w) last = out.length;
    }
    return out.slice(0, last);
  };
  const symbols = new Map(r.image.symbols.map((s) => [s.name, s.address]));
  const sym = (n: string) => {
    const a = symbols.get(n);
    if (a === undefined) throw new Error(`${name}: no symbol ${n}`);
    return a;
  };
  return { rom, ram, romWords: words(rom), ramWords: words(ram), sym };
}

/** What a run leaves: read once the core halted */
interface Result {
  regs: number[];
  pc: number;
  halted: number;
  out: number;
  exit: number;
  tty: string;
  cycles: number;
  ram: (address: number) => number;
  /** How the program window and the status bar report the end (rv32iProgram/halt.ts) */
  halt: Rv32iHalt | null;
}

const R = Object.fromEntries(
  ['zero', 'ra', 'sp', 'gp', 'tp', 't0', 't1', 't2', 's0', 's1', 'a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's11', 't3', 't4', 't5', 't6'].map((n, i) => [n, i]),
) as Record<string, number>;

interface Case {
  name: string;
  source: string;
  /** The IRQ switch: [cycles done before the change, on] */
  irq?: [number, boolean][];
  maxCycles?: number;
  /** What the lockstep needs of Rv32imCore beyond today's (the case skips without it); noM: never (T-fast has M) */
  needs?: ('timer' | 'fencei' | 'mtvec0' | 'noM')[];
  /** Registers the lockstep does not compare (misa, mtval and mtvec.MODE differ by layer, profile section 3) */
  lockIgnore?: string[];
  /** Runs on the variant with the ROM data port (and the reference bus with it) only */
  romDataPort?: boolean;
  expect: (r: Result, p: Program) => string[];
}

/** Expected registers by ABI name */
function regsAre(r: Result, want: Record<string, number>): string[] {
  return Object.entries(want)
    .filter(([n, v]) => r.regs[R[n]] !== v >>> 0)
    .map(([n, v]) => `${n} ${hex(r.regs[R[n]])} want ${hex(v)}`);
}
function words(r: Result, base: number, want: number[]): string[] {
  const out: string[] = [];
  want.forEach((v, i) => {
    const got = r.ram(base + 4 * i);
    if (got !== v >>> 0) out.push(`RAM ${hex(base + 4 * i)} ${hex(got)} want ${hex(v)}`);
  });
  return out;
}
const halts = (r: Result, pc: number): string[] => [
  ...(r.halted !== 1 ? [`HALTED ${r.halted}`] : []),
  ...(r.pc !== pc >>> 0 ? [`halted PC ${hex(r.pc)} want ${hex(pc)}`] : []),
];
const exits = (r: Result, code: number): string[] => [
  ...(r.halted !== 1 ? [`HALTED ${r.halted}`] : []),
  ...(r.exit !== code ? [`EXIT ${r.exit} want ${code}`] : []),
  ...haltIs(r, { cause: 'exit', code }),
];
/** The reported end */
const haltIs = (r: Result, want: Rv32iHalt): string[] => (JSON.stringify(r.halt) === JSON.stringify(want) ? [] : [`halt ${JSON.stringify(r.halt)} want ${JSON.stringify(want)}`]);

// Timer and MSIP registers (RV32I_TIMER_MMIO) as offsets from s0 = 0xF000_0000
const T = 'lui s0, 0xF0000';

const CSR_RULES = `
_start:
  li t0, 0x12345678
  csrw mscratch, t0          # CSRRW rd = x0
  csrr a0, mscratch
  li t1, 0xff
  csrrs a1, mscratch, t1     # old; set the low byte
  csrrc a2, mscratch, t1     # old; clear it
  csrrwi a3, mscratch, 5
  csrrsi a4, mscratch, 0x18
  csrrci a5, mscratch, 1
  csrr a6, mscratch
  csrrs s1, mhartid, x0      # read-only CSRs: no write with rs1 = x0 / uimm = 0, so no trap
  csrrsi s2, mvendorid, 0
  csrrci s3, marchid, 0
  csrrc s11, mimpid, zero
  csrr s4, misa
  csrw misa, t0              # WARL: ignored
  csrr s5, misa
  csrr s6, mstatus
  li t2, -1
  csrw mstatus, t2           # only MIE, MPIE are writable (mie = 0: nothing can fire)
  csrr s7, mstatus
  csrw mstatus, zero
  csrw mie, t2
  csrr s8, mie
  csrw mie, zero
  csrw mepc, t2
  csrr s9, mepc
  csrw mcause, t2
  csrr s10, mcause
  csrw mtval, t2             # T-circuit: mtval reads 0
  csrr t3, mtval
  csrr t4, mip
  csrw mtvec, t2
  csrr t5, mtvec
  csrw mtvec, zero
  csrrw t6, mscratch, zero   # swap
  csrr a7, mscratch
  ${T}
  sw zero, 16(s0)            # EXIT 0
`;

const EXCEPTIONS = `
_start:
  ${T}
  lui s2, 0x10000            # the log: mcause, mepc - the instruction's address, mstatus
  la t0, handler
  csrw mtvec, t0
  li s5, 0x55
  csrsi mstatus, 8           # MIE = 1 (mie = 0: no interrupt can fire)
  la a7, e1
e1: ecall
  la a7, e2
e2: ebreak
  la a7, e3
e3: .word 0x0000300f         # MISC-MEM funct3 = 3
  la a7, e4
e4: csrr s5, 0x7c0           # an unknown CSR
  la a7, e5
e5: csrw cycle, t0           # a write to a read-only CSR
  la a7, e6
e6: csrrw x0, mhartid, t0    # CSRRW always writes
  la a7, e7
e7: .word 0x00004073         # SYSTEM funct3 = 4
  la a7, e8
e8: .word 0x00000000         # opcode[1:0] = 00
  la a7, e9
e9: .word 0x01593023         # a store with funct3 = 3 (to the log: it must not write)
  la a7, e10
e10: .word 0x0000202f        # the A extension
  la a7, e11
e11: .word 0x40001ab3        # OP funct7 = 0x20 with funct3 = 1
  la a7, e12
e12: .word 0x00001ae7        # JALR funct3 = 1
  la a7, e13
e13: .word 0x00093a83        # a load with funct3 = 3
  la a7, e14
e14: .word 0x20005a93        # a shift immediate with funct7 = 0x10
  la a7, e15
e15: .word 0x00002063        # a branch with funct3 = 2
  la a7, e16
e16: .word 0x302000f3        # MRET with rd = 1
  la a7, e17
e17: .word 0x00102073        # CSRRS x0, 0x001 (ustatus-like, unknown)
  wfi                        # no-ops
  fence
  fence rw, rw
  csrr s6, mstatus
  sw zero, 16(s0)            # EXIT 0
handler:
  csrr t1, mcause
  sw t1, 0(s2)
  csrr t2, mepc
  sub t2, t2, a7
  sw t2, 4(s2)
  csrr t3, mstatus
  sw t3, 8(s2)
  addi s2, s2, 12
  csrr t2, mepc
  addi t2, t2, 4             # ECALL / EBREAK / illegal: step past it
  csrw mepc, t2
  mret
`;
const EXC_CAUSES = [11, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2];

// The M extension: illegal on T-circuit (T-fast has it, so this one never runs in lockstep)
const M_ILLEGAL = `
_start:
  la t0, handler
  csrw mtvec, t0
  li s5, 0x55
  li s6, 3
  mul s5, s5, s6
  div s5, s5, s6
  remu s5, s5, s6
  mulhu s5, s5, s6
  ebreak
handler:
  addi s1, s1, 1
  csrr s2, mcause
  csrr t1, mepc
  addi t1, t1, 4
  csrw mepc, t1
  li t1, 4
  bne s1, t1, back
  csrw mtvec, zero           # the fourth: no handler for the EBREAK
back:
  mret
`;

const NOOPS = `
_start:
  ${T}
  la t0, handler
  csrw mtvec, t0
  li s1, 1
  .word 0x0000100f           # FENCE.I
  addi s1, s1, 1
  wfi
  addi s1, s1, 1
  fence
  addi s1, s1, 1
  sw s1, 16(s0)              # EXIT 4
handler:
  li t0, 99
  sw t0, 16(s0)              # a trap: EXIT 99
`;

const MRET = `
_start:
  la t0, target
  csrw mepc, t0
  li t1, 0x80                # MPIE = 1, MIE = 0
  csrw mstatus, t1
  mret
  li s1, 1                   # skipped
target:
  csrr s2, mstatus           # MIE = MPIE, MPIE = 1
  li s3, 7
  csrw mepc, zero
  li t1, 0x8                 # MIE = 1, MPIE = 0
  csrw mstatus, t1
  la t0, back
  csrw mepc, t0
  mret
  li s1, 2                   # skipped
back:
  csrr s4, mstatus           # MIE = 0 (MPIE was 0), MPIE = 1
  ecall                      # mtvec = 0: the core halts after the ECALL
end:
  li s1, 3
`;

const HALT_ILLEGAL = `
_start:
  li s1, 5
bad:
  .word 0xffffffff           # mtvec = 0: the core halts on the instruction
  li s1, 6
`;

// An interrupt while mtvec = 0: the core halts before the instruction it would have run next
const HALT_IRQ = `
_start:
  ${T}
  li t1, 30
  sw t1, 40(s0)              # MTIMECMP = 30
  sw zero, 44(s0)
  li t1, 0x80
  csrw mie, t1
  csrsi mstatus, 8
spin:
  addi s1, s1, 1
  j spin
`;

// The EXIT write halts too, and the word after it may be no instruction: still an exit
const EXIT_THEN_WORD = `
_start:
  ${T}
  li s1, 3
  sw s1, 16(s0)              # EXIT 3
  .word 0xffffffff
`;

const HALT_MTVEC_ZERO = `
_start:
  la t0, handler
  csrw mtvec, t0
  ecall                      # to the handler
  li s3, 1
  csrw mtvec, zero           # no handler again
  ebreak                     # halts after the EBREAK
after:
  li s3, 2
handler:
  addi s2, s2, 1
  csrr t1, mepc
  addi t1, t1, 4
  csrw mepc, t1
  mret
`;

// The timer: MTIMECMP = 200, interrupts on; the handler's first instruction reads MTIME in the cycle the interrupt
// is taken, so it must read 200; the counters follow (time = MTIME, mcycle = MTIME, minstret: every cycle retired)
const TIMER = `
_start:
  ${T}
  la t0, handler
  csrw mtvec, t0
  li t1, -1
  sw t1, 40(s0)              # MTIMECMP low = all ones first, then high, then low
  sw zero, 44(s0)
  li t1, 200
  sw t1, 40(s0)
  li t0, 128
  csrw mie, t0               # MTIE
  csrsi mstatus, 8
loop:
  addi a0, a0, 1
  j loop
handler:
  lw t2, 32(s0)              # MTIME, in the entry cycle
  csrr t3, time
  rdcycle t4
  rdinstret t5
  lw t6, 36(s0)              # MTIME high
  csrr a1, mcause
  csrr a2, mepc
  csrr a3, mip
  lw a4, 40(s0)              # MTIMECMP low / high read back
  lw a5, 44(s0)
  bnez s1, second
  mv s1, t2                  # the first entry
  addi t1, t2, 100           # the next one at 300: MTIP clears, then sets again
  sw t1, 40(s0)
  csrr s3, mip               # MTIP is off now
  mret
second:
  mv s2, t2
  sw a0, 16(s0)              # EXIT = the loop's count
`;

// MSIP: a store sets it; the interrupt comes before the next instruction; the handler clears it
const MSIP = `
_start:
  ${T}
  la t0, handler
  csrw mtvec, t0
  li t0, 8
  csrw mie, t0               # MSIE
  csrsi mstatus, 8
  li t0, 1
  lw s3, 32(s0)              # MTIME = m
  sw t0, 48(s0)              # MSIP = 1 (cycle m + 1)
after:
  addi s4, s4, 1             # runs only after the handler
  lw s6, 48(s0)              # MSIP reads 0 again
  sw s4, 16(s0)              # EXIT 1
handler:
  lw t5, 32(s0)              # m + 2
  mv s5, s4
  csrr a1, mcause
  csrr a2, mepc
  csrr a3, mip
  sw zero, 48(s0)            # MSIP = 0
  lw a4, 48(s0)
  mret
`;

// Every source pending at once: MEI (the IRQ pin, on from the start), MSI, MTI (MTIMECMP = 0): taken in that order,
// each handler pass turning its source off
const PRIORITY = `
_start:
  ${T}
  lui s2, 0x10000
  la t0, handler
  csrw mtvec, t0
  li t1, -1
  sw t1, 40(s0)
  sw zero, 44(s0)
  sw zero, 40(s0)            # MTIMECMP = 0: MTIP
  li t0, 1
  sw t0, 48(s0)              # MSIP
  li t0, 0x888
  csrw mie, t0               # all three
  csrsi mstatus, 8
wait:
  li t0, 3
  blt s3, t0, wait
  sw s3, 16(s0)              # EXIT 3
handler:
  csrr t1, mcause
  sw t1, 0(s2)
  addi s2, s2, 4
  addi s3, s3, 1
  li t2, 0x8000000b
  bne t1, t2, not_mei
  li t3, 0x800
  csrc mie, t3               # MEI: the pin stays high, so turn its enable off
  mret
not_mei:
  li t2, 0x80000003
  bne t1, t2, not_msi
  sw zero, 48(s0)            # MSI: MSIP = 0
  mret
not_msi:
  li t3, -1
  sw t3, 44(s0)              # MTI: MTIMECMP high = all ones
  mret
`;

// The IRQ pin: up at cycle 150 (while the loop runs with MEIE and MIE on), down at 300; the handler counts the
// instructions retired before it (minstret: 150) and turns MEIE off, so the level does not take it again
const IRQ = `
_start:
  la t0, handler
  csrw mtvec, t0
  li t0, 0x800
  csrw mie, t0               # MEIE
  csrsi mstatus, 8
loop:
  addi a0, a0, 1
  li t1, 400
  blt a0, t1, loop
  csrr s4, mip               # the pin is down again
  lui s0, 0xF0000
  sw zero, 16(s0)            # EXIT 0
handler:
  csrr t5, minstret          # 150
  csrr a1, mcause
  csrr a2, mip
  csrr a3, mstatus           # MPIE = 1, MIE = 0
  li t0, 0x800
  csrc mie, t0
  addi s1, s1, 1
  mret
`;

// Nesting: the timer's handler saves mepc and mstatus, sets MSIP and turns interrupts on again: the software
// interrupt comes inside it; its handler clears MSIP; the outer one goes on, restores and returns
const NESTED = `
_start:
  ${T}
  lui sp, 0x10010
  la t0, handler
  csrw mtvec, t0
  li t1, -1
  sw t1, 40(s0)
  sw zero, 44(s0)
  li t1, 100
  sw t1, 40(s0)
  li t0, 0x88
  csrw mie, t0               # MSIE, MTIE
  csrsi mstatus, 8
loop:
  addi a0, a0, 1
  beqz s3, loop
  sw s2, 16(s0)              # EXIT = the order of the passes
handler:
  addi sp, sp, -12
  sw t0, 0(sp)
  sw t1, 4(sp)
  csrr t0, mcause
  bgez t0, out
  andi t0, t0, 15
  slli s2, s2, 4
  or s2, s2, t0              # the order: 7, 3, then 0xF at the end
  li t1, 3
  beq t0, t1, soft
  # the timer: switch it off, save mepc, raise MSIP, interrupts on
  li t1, -1
  sw t1, 44(s0)
  csrr t0, mepc
  sw t0, 8(sp)
  li t1, 1
  sw t1, 48(s0)              # MSIP
  csrsi mstatus, 8           # nested from here
  nop
  csrci mstatus, 8
  lw t0, 8(sp)
  csrw mepc, t0
  li t1, 0x80
  csrs mstatus, t1           # MPIE = 1: MRET turns MIE on
  slli s2, s2, 4
  ori s2, s2, 15
  li s3, 1
  j out
soft:
  sw zero, 48(s0)
out:
  lw t0, 0(sp)
  lw t1, 4(sp)
  addi sp, sp, 12
  mret
`;

// The ROM data port: loads of every width from a table in the ROM, a copy of it into the RAM (as an XIP image's
// .data copy), the instruction word at 0, and two stores to the ROM, each a store access fault (mcause 7) the handler
// steps past; the ROM is unchanged after them
const ROM_DATA = `
_start:
  ${T}
  la t0, handler
  csrw mtvec, t0
  la s1, table
  lw a0, 0(s1)
  lh a1, 2(s1)
  lhu a2, 2(s1)
  lb a3, 3(s1)
  lbu a4, 3(s1)
  lb a5, 6(s1)
  lw a6, 4(s1)
  lui s2, 0x10000
  li t1, 4
copy:
  lw t2, 0(s1)
  sw t2, 0(s2)
  addi s1, s1, 4
  addi s2, s2, 4
  addi t1, t1, -1
  bnez t1, copy
  la s1, table
store:
  sw a0, 0(s1)               # a store to the ROM: a store access fault
  sb a0, 6(s1)               # and another
  lw s3, 0(s1)               # the ROM is unchanged
  lw s4, 4(s1)
  lw s5, 0(zero)             # the first instruction word
  sw zero, 16(s0)            # EXIT 0
handler:
  csrr t3, mcause
  csrr t4, mepc
  addi s6, s6, 1
  addi t5, t4, 4             # step past the store
  csrw mepc, t5
  mret
table:
  .word 0x89abcdef, 0x7f80ff01, 0x12345678, 0xdeadbeef
`;

// A store to the ROM while mtvec = 0: the core halts with the PC on the store
const ROM_STORE_HALT = `
_start:
  la s1, table
  lw s2, 0(s1)
bad:
  sw s2, 4(s1)
  li s3, 1
table:
  .word 0x11223344, 0x55667788
`;

// The 128 KB ROM: code above 64 KB reads its table there (a 64 KB ROM would read the code at the alias), then a store
// to the ROM there while mtvec = 0 halts with the PC on the store
const ROM_128K_FAULT = `
_start:
  li t0, 0x18000
  jr t0
  .org 0x18000
high:
  la s1, table
  lw s2, 0(s1)
  lhu s4, 6(s1)
bad:
  sw s2, 8(s1)
  li s3, 1
table:
  .word 0x2468ace0, 0x13579bdf
`;

const cases: Case[] = [
  {
    name: 'rom-128k-fault',
    source: ROM_128K_FAULT,
    romDataPort: true,
    expect: (r, p) => [...regsAre(r, { s2: 0x2468ace0, s4: 0x1357, s3: 0 }), ...halts(r, p.sym('bad')), ...haltIs(r, { cause: 'storeFault', pc: p.sym('bad') })],
  },
  {
    name: 'rom-data',
    source: ROM_DATA,
    romDataPort: true,
    expect: (r, p) => [
      ...exits(r, 0),
      ...regsAre(r, {
        a0: 0x89abcdef, a1: 0xffff89ab, a2: 0x89ab, a3: 0xffffff89, a4: 0x89, a5: 0xffffff80, a6: 0x7f80ff01,
        s3: 0x89abcdef, s4: 0x7f80ff01, s5: p.romWords[0], s6: 2, t3: 7, t4: p.sym('store') + 4,
      }),
      ...words(r, 0x10000000, [0x89abcdef, 0x7f80ff01, 0x12345678, 0xdeadbeef]),
    ],
  },
  {
    name: 'rom-store-halt',
    source: ROM_STORE_HALT,
    romDataPort: true,
    expect: (r, p) => [...regsAre(r, { s2: 0x11223344, s3: 0 }), ...halts(r, p.sym('bad')), ...haltIs(r, { cause: 'storeFault', pc: p.sym('bad') })],
  },
  {
    name: 'csr-rules',
    source: CSR_RULES,
    lockIgnore: ['s4', 's5', 't3', 't5'],
    expect: (r) => [
      ...regsAre(r, {
        a0: 0x12345678, a1: 0x12345678, a2: 0x123456ff, a3: 0x12345600, a4: 5, a5: 0x1d, a6: 0x1c,
        s1: 0, s2: 0, s3: 0, s11: 0, s4: 0x40000100, s5: 0x40000100, s6: 0x1800, s7: 0x1888, s8: 0x888,
        s9: 0xfffffffc, s10: 0xffffffff, t3: 0, t4: 0, t5: 0xfffffffc, t6: 0x1c, a7: 0,
      }),
      ...exits(r, 0),
    ],
  },
  {
    name: 'exceptions',
    source: EXCEPTIONS,
    expect: (r) => [
      ...exits(r, 0),
      ...regsAre(r, { s5: 0x55, s2: 0x10000000 + 12 * EXC_CAUSES.length, s6: 0x1888 }),
      ...words(r, 0x10000000, EXC_CAUSES.flatMap((c) => [c, 0, 0x1880])),
    ],
  },
  { name: 'm-illegal', source: M_ILLEGAL, needs: ['noM'], expect: (r, p) => [...regsAre(r, { s5: 0x55, s1: 4, s2: 2 }), ...halts(r, p.sym('handler'))] },
  { name: 'noops', source: NOOPS, needs: ['fencei'], expect: (r) => [...exits(r, 4), ...regsAre(r, { s1: 4 })] },
  {
    name: 'mret',
    source: MRET,
    expect: (r, p) => [...regsAre(r, { s1: 0, s2: 0x1888, s3: 7, s4: 0x1880 }), ...halts(r, p.sym('end')), ...haltIs(r, { cause: 'ecall' })],
  },
  {
    name: 'halt-illegal',
    source: HALT_ILLEGAL,
    expect: (r, p) => [...regsAre(r, { s1: 5 }), ...halts(r, p.sym('bad')), ...haltIs(r, { cause: 'illegal', pc: p.sym('bad'), word: 0xffffffff })],
  },
  { name: 'halt-mtvec0', source: HALT_MTVEC_ZERO, needs: ['mtvec0'], expect: (r, p) => [...regsAre(r, { s2: 1, s3: 1 }), ...halts(r, p.sym('after')), ...haltIs(r, { cause: 'ebreak' })] },
  {
    name: 'halt-irq',
    source: HALT_IRQ,
    needs: ['timer'],
    expect: (r) => [...(r.halted !== 1 ? [`HALTED ${r.halted}`] : []), ...haltIs(r, { cause: 'interrupt', pc: r.pc, mcause: 0x80000007 }), ...(r.halt?.cause === 'interrupt' && r.regs[R.s1] === 0 ? ['the loop never ran'] : [])],
  },
  { name: 'exit-then-word', source: EXIT_THEN_WORD, expect: (r) => exits(r, 3) },
  {
    name: 'timer',
    source: TIMER,
    needs: ['timer'],
    expect: (r, p) => {
      // the setup runs straight from _start to loop (one instruction a cycle); the loop is ADDI, J; the first pass
      // of the handler runs from handler to its MRET
      const setup = (p.sym('loop') - p.sym('_start')) / 4;
      const firstPass = (p.sym('second') - p.sym('handler')) / 4;
      const loop1 = 200 - setup;
      const loop2 = 300 - 200 - firstPass;
      const a0 = Math.ceil(loop1 / 2) + (loop1 % 2 === 0 ? Math.ceil(loop2 / 2) : Math.floor(loop2 / 2));
      return [
        ...regsAre(r, { s1: 200, s2: 300, t3: 301, t4: 302, t5: 303, t6: 0, a1: 0x80000007, a3: 0x80, a4: 300, a5: 0, s3: 0, a0 }),
        ...exits(r, a0),
        ...(r.regs[R.a2] !== p.sym('loop') + (loop2 % 2 === 0 ? 0 : 4) * (loop1 % 2 === 0 ? 1 : 0) ? [`mepc ${hex(r.regs[R.a2])}`] : []),
      ];
    },
  },
  {
    name: 'msip',
    source: MSIP,
    needs: ['timer'],
    expect: (r, p) => [
      ...exits(r, 1),
      ...regsAre(r, { t5: r.regs[R.s3] + 2, s5: 0, a1: 0x80000003, a2: p.sym('after'), a3: 0x8, a4: 0, s6: 0, s4: 1 }),
    ],
  },
  {
    name: 'priority',
    source: PRIORITY,
    needs: ['timer'],
    irq: [[0, true]],
    expect: (r) => [...exits(r, 3), ...words(r, 0x10000000, [0x8000000b, 0x80000003, 0x80000007])],
  },
  {
    name: 'irq',
    source: IRQ,
    irq: [[150, true], [300, false]],
    expect: (r) => [...regsAre(r, { t5: 150, a1: 0x8000000b, a2: 0x800, a3: 0x1880, s1: 1, s4: 0, a0: 400 }), ...exits(r, 0)],
  },
  { name: 'nested', source: NESTED, needs: ['timer'], expect: (r) => [...exits(r, 0x73f)] },
  {
    name: 'demo',
    source: RV32I_PRIV_DEMO_SOURCE,
    needs: ['timer'],
    maxCycles: 20000,
    expect: (r) => [...exits(r, 16), ...(r.out !== 16 ? [`OUT ${r.out}`] : []), ...(r.tty !== '*'.repeat(16) ? [`TTY ${JSON.stringify(r.tty)}`] : [])],
  },
];

// ---- what today's Rv32imCore can follow ----

const coreHas = {
  fencei: decode(0x0000100f) !== null,
  timer: (() => {
    const csr = new Rv32imCore(new RefBus(new Uint8Array(4), new Uint8Array(4))).csr as unknown as Record<string, unknown>;
    return 'mtip' in csr || 'mtime' in csr;
  })(),
  // a trap while mtvec = 0 halts (today's core halts only while mtvec was never written)
  mtvec0: (() => {
    const rom = new Uint8Array(16);
    new DataView(rom.buffer).setUint32(0, 0x30501073, true); // csrw mtvec, zero
    new DataView(rom.buffer).setUint32(4, 0x00100073, true); // ebreak
    const core = new Rv32imCore(new RefBus(rom, new Uint8Array(4)));
    core.toggleRun();
    core.tick();
    core.tick();
    return core.runState !== 'running';
  })(),
  noM: false,
};
const NEEDS: Record<string, string> = {
  timer: 'Rv32imCore has no machine timer / MSIP yet (track B1)',
  fencei: 'Rv32imCore decodes FENCE.I as illegal (track B1)',
  mtvec0: 'Rv32imCore halts only while mtvec was never written, not on mtvec = 0 (track B1)',
  noM: 'T-fast has the M extension (profile section 2)',
};
const forceLockstep = process.env.RV32I_PRIV_LOCKSTEP === 'all';

let failed = 0;
let skipped = 0;

function runCase(c: Case, template: (rom: number[], ram: number[]) => Rv32iTemplate, label = c.name, romPort = false) {
  const p = build(c.name, c.source);
  const t = template(p.romWords, p.ramWords);
  t.subcircuits.forEach(registerSubcircuit);
  const errors: string[] = [];
  if (!KernelEngine.compile(t.components, t.wires)) errors.push('not compiled for the kernel');
  if (GATES) {
    const rtlLeft = t.components.filter((x) => x.type === 'subcircuit' && /^sub_rv32i_[a-z]+_v\d+$/.test(String(x.state.subcircuitId)));
    if (rtlLeft.length) errors.push(`RTL units left: ${rtlLeft.map((x) => x.label).join(', ')}`);
  }
  const missing = (c.needs ?? []).filter((n) => !coreHas[n]);
  const lock = forceLockstep || missing.length === 0;
  const ignore = new Set((c.lockIgnore ?? []).map((n) => R[n]));
  const bus = new RefBus(p.rom, p.ram, romPort ? 'fault' : null, romPort ? RV32I_ROM_PORT_PRESET_ROM_KB << 10 : undefined);
  const core = new Rv32imCore(bus);
  core.toggleRun();

  setKernelRuns(true);
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  // (flat once the ICs have their inner state, as the runner compiles them again after the first run)
  if (GATES && !KernelEngine.compile(first.components, first.wires)?.isFlat()) errors.push('does not run flat on the kernel');
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  let comps: readonly C[] = first.components;
  let onEngine = 0;
  let cycles = 0;
  let extra = 0;
  let irq = false;
  let coreHalted = false;
  const maxCycles = c.maxCycles ?? 5000;
  const events = [...(c.irq ?? [])];
  while (cycles < maxCycles && errors.length < 6) {
    for (const [at, on] of events) {
      if (at !== cycles) continue;
      irq = on;
      const sw = byId(rn.hand().components, 'rv_irq');
      if (!rn.setStates([{ id: 'rv_irq', keys: [{ key: 'on', was: sw.state.on, to: on, force: true }] }])) errors.push('IRQ: setStates refused');
      const r = rn.run();
      if (r.onEngine || r.fastFallback) onEngine++;
    }
    let rose = false;
    for (let k = 0; k < 2; k++) {
      if (!rn.tick().levelChanged) continue;
      const r = rn.run();
      if (r.onEngine || r.fastFallback) onEngine++;
      if (k === 0) rose = true;
      if (k === 0 && lock) comps = r.components;
    }
    if (!rose) {
      errors.push('no clock edge');
      break;
    }
    cycles++;
    if (lock) {
      if (!coreHalted) {
        bus.writes = [];
        core.csr.meip = irq;
        core.tick();
        if (bus.exited) core.runState = 'stopped';
        if (core.runState !== 'running') coreHalted = true;
      }
      const pc = circuitPc(comps);
      if (pc !== core.pc >>> 0) errors.push(`lockstep cycle ${cycles}: PC ${hex(pc)} want ${hex(core.pc)} (${core.trace[0]?.text ?? ''})`);
      const regs = circuitRegs(comps);
      for (let i = 1; i < 32; i++) if (!ignore.has(i) && regs[i] !== core.read(i) >>> 0) errors.push(`lockstep cycle ${cycles}: x${i} ${hex(regs[i])} want ${hex(core.read(i))} after ${core.trace[0]?.text ?? ''}`);
      for (const w of bus.writes) {
        const idx = ((w.address - RV32I_RAM_BASE) >>> 2) % (RAM_BYTES / 4);
        const want = (bus.ram[idx * 4] | (bus.ram[idx * 4 + 1] << 8) | (bus.ram[idx * 4 + 2] << 16) | (bus.ram[idx * 4 + 3] << 24)) >>> 0;
        if (ramWord(comps, idx) !== want) errors.push(`lockstep cycle ${cycles}: RAM ${hex(w.address)} ${hex(ramWord(comps, idx))} want ${hex(want)}`);
      }
    }
    if (rn.outputWord('rv_halted') === 1 && ++extra > 3) break;
  }
  setKernelRuns(false);
  const end = rn.hand().components;
  if (extra === 0) errors.push(`did not halt in ${maxCycles} cycles (PC ${hex(circuitPc(end))})`);
  if (lock && !coreHalted) errors.push(`lockstep: the core did not stop (${core.runState} at ${hex(core.pc)})`);
  if (lock && coreHalted && extra > 0 && circuitPc(end) !== core.pc >>> 0) errors.push(`lockstep: halted PC ${hex(circuitPc(end))} want ${hex(core.pc)}`);
  if (onEngine) errors.push(`${onEngine} runs on the engine (not compiled)`);
  const result: Result = {
    regs: circuitRegs(end),
    pc: circuitPc(end),
    halted: qOf(byId(end, 'rv_halted')),
    out: qOf(byId(end, 'rv_out')),
    exit: qOf(byId(end, 'rv_exit')),
    tty: ttyText(end),
    cycles,
    ram: (a) => ramWord(end, ((a - RV32I_RAM_BASE) >>> 2) % (RAM_BYTES / 4)),
    halt: rv32iHaltOf(end),
  };
  errors.push(...c.expect(result, p));
  const note = lock ? 'lockstep with Rv32imCore' : `lockstep SKIP: ${missing.map((m) => NEEDS[m]).join('; ')}`;
  if (!lock) skipped++;
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${label.padEnd(18)} ${String(cycles).padStart(6)} cycles  ${note}`);
  if (errors.length) {
    failed++;
    errors.slice(0, 8).forEach((e) => console.log(`       ${e}`));
  }
}

// The demo words in the preset are the demo source assembled
const demo = build('demo', RV32I_PRIV_DEMO_SOURCE);
if (JSON.stringify(demo.romWords) !== JSON.stringify([...RV32I_PRIV_DEMO_WORDS])) {
  console.log(`FAIL RV32I_PRIV_DEMO_WORDS is not RV32I_PRIV_DEMO_SOURCE assembled:\n${demo.romWords.map(hex).join(', ')}`);
  failed++;
}

const only = process.env.RV32I_PRIV_ONLY;
const romPortOptions = { romDataPort: true, romKb: RV32I_ROM_PORT_PRESET_ROM_KB } as const;
const withRomPort = (rom: number[], ram: number[]) => (GATES ? rv32iGatePrivTemplate(rom, ram, romPortOptions) : buildRv32iPrivTemplate(rom, ram, undefined, romPortOptions));
for (const c of cases) {
  if (only && !c.name.startsWith(only)) continue;
  if (c.romDataPort) runCase(c, withRomPort, c.name, true);
  else runCase(c, (rom, ram) => privTemplate(rom, ram));
}
// the variant with the ROM data port runs the other programs as before: some of them on it
if (!only) for (const c of cases.filter((x) => (GATES ? ['exceptions', 'irq'] : ['exceptions', 'timer', 'irq', 'nested', 'demo']).includes(x.name))) runCase(c, withRomPort, `${c.name} (ROM port)`, true);
// the UART variant runs the same CPU: two of the programs on it
if (!only) for (const c of cases.filter((x) => x.name === 'irq' || x.name === 'exceptions')) runCase(c, (rom, ram) => privUartConsole(rom, ram), `${c.name} (UART)`);

// ---- speed: the canvas loop's work only, the plain template against the variant, on the kernel and the engine ----

const SPEED = `
_start:
  lui s0, 0x10000
loop:
  addi a0, a0, 1
  sw a0, 0(s0)
  lw a1, 0(s0)
  xor a2, a1, a0
  bnez a2, _start
  slli a3, a0, 3
  add a4, a4, a3
  j loop
`;

function speed(name: string, template: (rom: number[], ram: number[]) => Rv32iTemplate, kernel: boolean, cycles: number) {
  const p = build('speed', SPEED);
  const t = template(p.romWords, p.ramWords);
  t.subcircuits.forEach(registerSubcircuit);
  setKernelRuns(kernel);
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  const started = process.hrtime.bigint();
  for (let k = 0; k < 2 * cycles; k++) if (rn.tick().levelChanged) rn.run();
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  const end = rn.hand().components;
  setKernelRuns(false);
  const a0 = circuitRegs(end)[10];
  const parts = t.components.length + t.subcircuits.reduce((n, d) => n + d.components.length, 0);
  console.log(`speed ${name.padEnd(8)} ${kernel ? 'kernel' : 'engine'}: ${String(Math.round((cycles / ms) * 1000)).padStart(7)} instructions/s (${cycles} cycles; ${t.components.length} top-level parts, ${parts} with one copy of each IC)`);
  if (a0 !== Math.ceil((cycles - 1) / 8)) {
    console.log(`FAIL speed ${name}: a0 ${a0}`);
    failed++;
  }
}
if (!only || only === 'speed') {
  const n = Number(process.env.RV32I_SPEED_CYCLES ?? 4000);
  // (gate level: the kernel only, the engine would take minutes)
  for (const kernel of GATES ? [true] : [true, false]) {
    speed('plain', (rom, ram) => plainTemplate(rom, ram), kernel, kernel ? n : Math.ceil(n / 16));
    speed('priv', (rom, ram) => privTemplate(rom, ram), kernel, kernel ? n : Math.ceil(n / 16));
  }
}

console.log(failed ? `\n${failed} case(s) failed` : `\nevery program gives its expected results on the privileged template${GATES ? ' at gate level' : ''}${skipped ? ` (${skipped} without the lockstep, see SKIP)` : ', in lockstep with Rv32imCore'}`);
process.exitCode = failed ? 1 : 0;
