// v2.0 step B check of the LDS-16 sample circuit: programs built by the own-ISA toolchain (the sample's assembly
// and C programs, and some of the compiler test programs) are loaded the app's way (planOwnLoad + withOwnLoad),
// RESET is pressed and released, and the circuit runs in fast mode on the compiled kernel beside the
// instruction-level model (Lds16Cpu). After every TTY character, and every CHECK_EVERY cycles, PC, R1..R7, OUT, TTY,
// HALTED, the machine registers (EPC, STATUS, CAUSE, IVEC) and the timer (PERIOD, COUNT, enable, pending) must agree;
// at the end also DMEM and EXIT. No run may fall back to the engine. A short program runs a second time after RESET,
// from the memory the first run left (withLoadedPagesRestored).
// 6.x: the timer interrupt sample (texts.ts) for 300 000 cycles; hand-encoded programs with timer interrupts, traps
// and illegal instructions (lds16enc.ts); and a seeded fuzz: all of IMEM random words, ordinary and system
// instructions (opcodes 12 - 14, every fn), random IVEC, PERIOD and switches, compared every cycle; the fuzz counts
// what it exercised (interrupts taken, traps, ...) and fails when an event never happened.
// usage (by run.mjs): node circuit.js [all] [seeds=N]  (default: a shorter list of programs, 48 seeds)
import '../fast-diff/det';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import { ttyAdd } from '../../src/parts/tty/model';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { withLoadedPagesRestored } from '../../src/rv32iProgram/load';
import { buildOwnIsa } from '../../src/ownIsa/build';
import { sampleOwnIsaProject, type OwnIsaProject } from '../../src/ownIsa/model';
import { isOwnReset, planOwnLoad, withOwnLoad } from '../../src/ownIsa/load';
import { lds16Circuit } from '../../src/ownIsa/sample/circuit';
import { Lds16Cpu } from '../../src/ownIsa/sample/cpu';
import { LDS16_CREG, LDS16_DMEM_ADDR_BITS, LDS16_IMEM_ADDR_BITS, LDS16_MMIO } from '../../src/ownIsa/sample/memoryMap';
import { PROGRAMS } from './programs';
import { LDS16_TIMER_ASM_TEXT } from '../../src/ownIsa/sample/texts';
import { ownIsaSample, ownIsaSampleProject } from '../../src/ownIsa/samples';
import { E, R, illegalWords } from './lds16enc';

type C = CircuitComponentInstance;
const FAST = { timing: 'fast' } as const;
const CHECK_EVERY = 500;
const RERUN_BELOW = 20_000;
const MAX_CYCLES = 3_000_000;
const all = process.argv.includes('all');
const SEEDS = Number(process.argv.find((a) => a.startsWith('seeds='))?.slice(6) ?? (all ? 200 : 48));
const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(4, '0');

const byId = (comps: readonly C[], id: string): C => {
  const c = comps.find((x) => x.id === id);
  if (!c) throw new Error(`no part ${id}`);
  return c;
};
/** An output as a number; NaN while a bit is not 0 or 1 */
const outputOf = (c: C, k = 0): number => {
  const pin = c.outputs[k];
  return (pin.bits ?? [pin.value]).reduce<number>((v, b, i) => (b === 1 ? v + 2 ** i : b === 0 ? v : NaN), 0);
};
const qOf = (comps: readonly C[], id: string) => {
  const c = byId(comps, id);
  const k = c.outputs.findIndex((p) => p.name === 'Q' || p.id.endsWith('_q'));
  return outputOf(c, Math.max(0, k));
};

function reset(components: readonly C[], wires: CircuitWire[], isReset: (c: C) => boolean) {
  const press = (comps: readonly C[], on: boolean) => comps.map((c) => (isReset(c) ? { ...c, state: { ...c.state, on } } : c));
  const down = simulateCircuit(press(components, true), wires, undefined, FAST);
  return simulateCircuit(press(down.components, false), down.wires, undefined, FAST);
}

/** The machine registers and the timer: [label, part id, the model's value] */
const SYSTEM: [string, string, (c: Lds16Cpu) => number][] = [
  ['EPC', 'o16_epc', (c) => c.epc],
  ['STATUS', 'o16_status', (c) => c.status],
  ['CAUSE', 'o16_cause', (c) => c.cause],
  ['IVEC', 'o16_ivec', (c) => c.ivec],
  ['TIMER_PERIOD', 'o16_timer_period', (c) => c.timerPeriod],
  ['TIMER_COUNT', 'o16_timer_count', (c) => c.timerCount],
  ['TIMER_IE', 'o16_timer_ie', (c) => c.timerIe],
  ['TIMER_PENDING', 'o16_timer_pending', (c) => c.timerPending],
];

/** What a run exercised, counted on the model before each step */
interface Events {
  takes: number;
  traps: number;
  illegalTraps: number;
  illegalHalts: number;
  erets: number;
  mfc: number;
  mtc: number;
  wraps: number;
  clears: number;
}
const noEvents = (): Events => ({ takes: 0, traps: 0, illegalTraps: 0, illegalHalts: 0, erets: 0, mfc: 0, mtc: 0, wraps: 0, clears: 0 });

function countEvent(cpu: Lds16Cpu, ev: Events) {
  if (cpu.halted) return;
  if (cpu.irq) {
    ev.takes++;
    return;
  }
  const w = cpu.imem[cpu.pc & ((1 << LDS16_IMEM_ADDR_BITS) - 1)];
  const op = w >>> 12;
  const fn = w & 7;
  if (op === 12 && fn === 0) ev.erets++;
  else if (op === 12 && fn === 3) ev.traps++;
  else if (op === 13 && fn === 0) ev.mfc++;
  else if (op === 13 && fn === 1) ev.mtc++;
  else if (op === 14 || (op === 12 && fn > 3) || (op === 13 && fn > 1)) ev[cpu.status & 1 ? 'illegalTraps' : 'illegalHalts']++;
}

interface RunOptions {
  /** Compare every this many cycles (and after each TTY character and the halt) */
  every?: number;
  /** Stop after this many cycles; a run that has not halted by then is an error only when `mustHalt` */
  maxCycles?: number;
  mustHalt?: boolean;
  switches?: number;
  events?: Events;
}

function run(start: { components: C[]; wires: CircuitWire[] }, words: { text: number[][]; data: number[][] }, errors: string[], opt: RunOptions = {}) {
  const { every = CHECK_EVERY, maxCycles = MAX_CYCLES, mustHalt = true } = opt;
  const cpu = new Lds16Cpu();
  for (const [a, ...u] of words.text) cpu.imem.set(u, a);
  for (const [a, ...u] of words.data) cpu.dmem.set(u, a);
  cpu.switches = opt.switches ?? 0;
  const runner = createClockRunner();
  runner.resume(start.components, start.wires, FAST);
  const screen = byId(start.components, 'o16_tty').state;
  const cols = screen.ttyCols ?? 32;
  let tty = { ttyLines: (screen.ttyLines ?? []).map(() => ''), ttyRow: 0, ttyLast: '' };
  let chars = 0;
  let onEngine = 0;
  let cycles = 0;
  const cycle = (read: boolean): C[] | null => {
    let comps: C[] | null = null;
    for (let k = 0; k < 2; k++) {
      if (!runner.tick().levelChanged) throw new Error(`cycle ${cycles + 1}: no clock edge`);
      const r = runner.run();
      if (r.onEngine || r.fastFallback) onEngine++;
      if (k === 0 && read) comps = r.components;
    }
    cycles++;
    return comps;
  };
  const compare = (comps: readonly C[]) => {
    const at = `cycle ${cycles}`;
    const pc = qOf(comps, 'o16_pc');
    if (pc !== cpu.pc) errors.push(`${at}: PC ${hex(pc)} want ${hex(cpu.pc)}`);
    for (let i = 1; i < 8; i++) {
      const v = qOf(comps, `o16_r${i}`);
      if (v !== cpu.regs[i]) errors.push(`${at}: R${i} ${hex(v)} want ${hex(cpu.regs[i])}`);
    }
    const s = byId(comps, 'o16_tty').state;
    const got = JSON.stringify({ ttyLines: s.ttyLines, ttyRow: s.ttyRow, ttyLast: s.ttyLast });
    if (got !== JSON.stringify(tty)) errors.push(`${at}: TTY ${got} want ${JSON.stringify(tty)}`);
    const halted = qOf(comps, 'o16_halted');
    if (halted !== (cpu.halted ? 1 : 0)) errors.push(`${at}: HALTED ${halted}, the model ${cpu.halted ? 'halted' : 'still runs'}`);
    if (qOf(comps, 'o16_out') !== cpu.out) errors.push(`${at}: OUT ${hex(qOf(comps, 'o16_out'))} want ${hex(cpu.out)}`);
    for (const [name, id, want] of SYSTEM) {
      const v = qOf(comps, id);
      if (v !== want(cpu)) errors.push(`${at}: ${name} ${hex(v)} want ${hex(want(cpu))}`);
    }
  };
  while (!cpu.halted && !errors.length) {
    if (cycles >= maxCycles) {
      if (mustHalt) errors.push(`no halt after ${cycles} cycles (pc ${hex(cpu.pc)})`);
      break;
    }
    if (opt.events) {
      countEvent(cpu, opt.events);
      const wrap = cpu.timerPeriod !== 0 && ((cpu.timerCount + 1) & 0xffff) === cpu.timerPeriod;
      if (wrap) opt.events.wraps++;
      const had = cpu.timerPending;
      cpu.step();
      if (had && !cpu.timerPending) opt.events.clears++;
    } else cpu.step();
    const wrote = cpu.tty.length > chars;
    if (wrote) tty = ttyAdd(tty, cols, cpu.tty[chars++]);
    const comps = cycle(wrote || cpu.halted || (cycles + 1) % every === 0);
    if (comps) compare(comps);
  }
  const instructions = cycles;
  if (!errors.length) {
    // three more cycles: a halted circuit stays as it is (a run stopped at maxCycles goes on beside the model)
    for (let i = 0; i < 3; i++) {
      cpu.step();
      while (cpu.tty.length > chars) tty = ttyAdd(tty, cols, cpu.tty[chars++]);
      cycle(false);
    }
    const { components } = runner.hand();
    compare(components);
    const pages = byId(components, 'o16_dmem').state.memPages ?? {};
    for (let a = 0; a < 1 << LDS16_DMEM_ADDR_BITS; a++) {
      const v = pages[String(Math.floor(a / MEM_PAGE_SIZE))]?.[a % MEM_PAGE_SIZE] ?? 0;
      if (v !== cpu.dmem[a]) {
        errors.push(`end: DMEM ${hex(a)} ${hex(v)} want ${hex(cpu.dmem[a])}`);
        break;
      }
    }
    if (qOf(components, 'o16_out') !== cpu.out) errors.push(`end: OUT ${hex(qOf(components, 'o16_out'))} want ${hex(cpu.out)}`);
    if (qOf(components, 'o16_exit') !== cpu.exit) errors.push(`end: EXIT ${hex(qOf(components, 'o16_exit'))} want ${hex(cpu.exit)}`);
  }
  if (onEngine) errors.push(`${onEngine} runs on the engine (not compiled)`);
  return { ...runner.hand(), instructions, exit: (cpu.exit << 16) >> 16, chars: cpu.tty.length, cpu };
}

/** The circuit with `text` in IMEM and `data` in DMEM, RESET pressed and released, and the switches set */
function handStart(text: readonly number[], data: readonly number[] = [], switches = 0) {
  const circuit = lds16Circuit(text, data);
  const comps = circuit.components.map((c) => (c.id === 'o16_switches' ? { ...c, state: { ...c.state, inputValue: switches } } : c));
  return reset(comps, circuit.wires, (c) => c.id === 'o16_reset');
}
const asWords = (text: readonly number[], data: readonly number[] = []) => ({ text: [[0, ...text]], data: data.length ? [[0, ...data]] : [] });

// ---- the programs: [name, project]
const sample = sampleOwnIsaProject();
/** A program that never halts runs `cycles` cycles and must show `minOut` on OUT by then */
const cases: [string, OwnIsaProject, { cycles: number; minOut: number }?][] = [
  ['hello.s', { ...sample, source: 'asm' }],
  // 6.x: the timer interrupt sample (PERIOD 500), 300 000 cycles: about 600 ticks
  ['timer.s', { ...sample, source: 'asm', asm: LDS16_TIMER_ASM_TEXT }, { cycles: 300_000, minOut: 590 }],
  ['sample.c', sample],
  // 6.x: the kernel samples of the window (C + assembly): the cooperative one halts by itself (about 91 000 cycles);
  // the preemptive one never halts, 600 000 cycles are about 600 timer ticks and its whole TTY text
  ['coop-kernel', ownIsaSampleProject(ownIsaSample('coopKernel')!)],
  ['preempt-kernel', ownIsaSampleProject(ownIsaSample('preemptKernel')!), { cycles: 600_000, minOut: 1 }],
  ...Object.entries(PROGRAMS)
    .filter(([n]) => all || ['recursion.c', 'chars.c', 'mmio.c', 'pressure.c'].includes(n))
    .map(([n, c]): [string, OwnIsaProject] => [n, { ...sample, c }]),
];

setKernelRuns(true);
let failed = 0;
const now = () => Number(process.hrtime.bigint()) / 1e9;
const started = now();
for (const [name, project, endless] of cases) {
  const errors: string[] = [];
  let note = '';
  try {
    const built = buildOwnIsa(project);
    if (!built.ok || !built.asm || !built.model) throw new Error(`build: ${JSON.stringify(built.diagnostics.slice(0, 3))}`);
    const circuit = lds16Circuit();
    const plan = planOwnLoad(circuit.components, project, built.asm, built.model);
    if ('code' in plan) throw new Error(`load: ${plan.code}`);
    if (!plan.resetId) throw new Error('load: no RESET button');
    const components = withOwnLoad(circuit.components, plan);
    const words = { text: [] as number[][], data: [] as number[][] };
    for (const c of built.asm.chunks) (c.section === 'text' ? words.text : words.data).push([c.address, ...c.units]);
    const t0 = now();
    const isReset = (c: C) => isOwnReset(c, project);
    const first = run(reset(components, circuit.wires, isReset), words, errors, endless ? { maxCycles: endless.cycles, mustHalt: false } : {});
    if (endless && !errors.length && (first.cpu.out < endless.minOut || first.cpu.halted)) errors.push(`the model: OUT ${first.cpu.out}, halted ${first.cpu.halted}`);
    const seconds = now() - t0;
    note = `${String(first.instructions).padStart(8)} cycles ${String(first.chars).padStart(5)} TTY characters  EXIT ${String(first.exit).padEnd(5)} ${seconds.toFixed(1).padStart(5)} s`;
    if (endless) note += `  OUT ${first.cpu.out}`;
    else if (!errors.length && first.instructions < RERUN_BELOW) {
      const again = run(reset(withLoadedPagesRestored(first.components), first.wires, isReset), words, errors);
      if (again.instructions !== first.instructions) errors.push(`after RESET: ${again.instructions} cycles, first ${first.instructions}`);
      note += '  + again after RESET';
    }
  } catch (e) {
    errors.push(String(e instanceof Error ? e.message : e));
  }
  if (errors.length) failed++;
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${name.padEnd(12)} ${note}`);
  for (const e of errors.slice(0, 8)) console.log('     ' + e);
}
// ---- 6.x: hand-encoded interrupt, trap and timer programs, compared every cycle
const { EPC, STATUS, CAUSE, IVEC } = LDS16_CREG;
/** IMEM words: [address, ...words] runs laid out in a 4K array */
const layout = (...runs: [number, ...(number | number[])[]][]) => {
  const words: number[] = [];
  for (const [at, ...w] of runs) w.flat().forEach((v, i) => (words[at + i] = v));
  return Array.from(words, (v) => v ?? 0);
};
interface HandCase {
  name: string;
  text: number[];
  maxCycles?: number;
  /** What the model must show at the end (the program does what it was written for) */
  expect: (c: Lds16Cpu, ev: Events) => string | null;
}
const handCases: HandCase[] = [
  {
    // PERIOD 7, a handler counting ticks in r5 and clearing pending; the main loop waits for 10 ticks, EXIT = r5 (a
    // tick between the test and the EXIT store makes it 11)
    name: 'timer ticks',
    text: layout(
      [0, E.li(2, LDS16_MMIO.TIMER_PERIOD), E.ldi(1, 0x20), E.mtc(IVEC, 1), E.ldi(1, 1), E.sw(1, 2, 2), E.ldi(1, 7), E.sw(1, 2, 0), E.ei],
      [9, E.ldi(4, 10), E.alu(1, 3, 5, 4), E.bnz(3, -1), E.sw(5, 2, -2), E.halt],
      [0x20, E.addi(5, 5, 1), E.ldi(1, 3), E.sw(1, 2, 2), E.eret],
    ),
    expect: (c, ev) => (c.exit >= 10 && ev.takes === c.exit && ev.erets === c.exit ? null : `EXIT ${c.exit} takes ${ev.takes} erets ${ev.erets}`),
  },
  {
    // three traps as system calls printing r1; the second with IE = 1 (PIE saves it), the third after di
    name: 'trap calls',
    text: layout(
      [0, E.li(7, LDS16_MMIO.TTY), E.ldi(1, 0x30), E.mtc(IVEC, 1), E.ldi(1, 0x41), E.trap, E.addi(1, 1, 1), E.ei, E.trap],
      [9, E.addi(1, 1, 1), E.di, E.trap, E.mfc(5, STATUS), E.sw(4, 7, 2)],
      [0x30, E.sw(1, 7, 0), E.mfc(3, CAUSE), E.mfc(4, EPC), E.eret],
    ),
    expect: (c) => (String.fromCharCode(...c.tty) === 'ABC' && c.exit === 12 && c.regs[3] === 2 && c.regs[5] === 0 ? null : `TTY ${JSON.stringify(c.tty)} EXIT ${c.exit}`),
  },
  {
    // every illegal word with IE = 1: the handler skips it (EPC + 1) and counts; then di and an illegal word halts
    name: 'illegal traps',
    text: layout([0, E.ldi(1, 0x40), E.mtc(IVEC, 1), E.ei, ...illegalWords(), E.di, 0xe000, E.halt], [0x40, E.mfc(3, EPC), E.addi(3, 3, 1), E.mtc(EPC, 3), E.addi(5, 5, 1), E.eret]),
    expect: (c, ev) =>
      c.regs[5] === illegalWords().length && ev.illegalTraps === illegalWords().length && ev.illegalHalts === 1 && c.pc === 3 + illegalWords().length + 2
        ? null
        : `r5 ${c.regs[5]} pc ${hex(c.pc)}`,
  },
  {
    // the timer registers through MMIO: COUNT and CTRL reads to OUT and the TTY, a clear, a stop, 0xFF08 as the TTY
    name: 'timer MMIO',
    text: layout([
      0,
      E.li(7, LDS16_MMIO.TTY),
      [E.ldi(1, 5), E.sw(1, 7, 4), E.lw(2, 7, 5), E.sw(2, 0, -32 + 1)],
      [E.ldi(1, 1), E.sw(1, 7, 6), E.nop, E.nop, E.nop, E.lw(2, 7, 6), E.ori(2, 0x30), E.sw(2, 7, 0)],
      [E.lw(2, 7, 5), E.sw(2, 7, 1), E.ldi(1, 3), E.sw(1, 7, 6), E.lw(2, 7, 6), E.ori(2, 0x30), E.sw(2, 7, 0)],
      [E.sw(0, 7, 4), E.nop, E.lw(2, 7, 5), E.lw(3, 7, 4), E.lw(4, 7, 7), E.ldi(1, 0x5a), E.sw(1, 7, 8), E.sw(1, 7, 5), E.sw(1, 7, 7)],
      [E.lw(5, 7, 3), E.sw(5, 7, 2)],
    ]),
    expect: (c) => (String.fromCharCode(...c.tty) === '31Z' && c.exit === 0xa5 && c.timerPeriod === 0 && c.timerCount === 0 ? null : `TTY ${JSON.stringify(c.tty)} EXIT ${c.exit}`),
  },
  {
    // PERIOD 1 and a handler that clears pending: a wrap every cycle beats the clear, so the CPU only runs the handler
    name: 'tick storm',
    text: layout([0, E.ldi(1, 0x10), E.mtc(IVEC, 1), E.li(2, LDS16_MMIO.TIMER_PERIOD), E.ldi(1, 1), E.sw(1, 2, 2), E.sw(1, 2, 0), E.ei, E.jmp(8)], [0x10, E.ldi(1, 3), E.sw(1, 2, 2), E.eret]),
    maxCycles: 2000,
    expect: (_c, ev) => (ev.takes > 400 && ev.clears === 0 ? null : `takes ${ev.takes} clears ${ev.clears}`),
  },
];
for (const h of handCases) {
  const errors: string[] = [];
  const ev = noEvents();
  let note = '';
  try {
    const r = run(handStart(h.text, [], 0xa5), asWords(h.text), errors, { every: 1, maxCycles: h.maxCycles ?? 100_000, mustHalt: !h.maxCycles, switches: 0xa5, events: ev });
    const bad = errors.length ? null : h.expect(r.cpu, ev);
    if (bad) errors.push(`the model: ${bad}`);
    note = `${String(r.instructions).padStart(8)} cycles  takes ${ev.takes} traps ${ev.traps} illegal ${ev.illegalTraps}/${ev.illegalHalts}`;
  } catch (e) {
    errors.push(String(e instanceof Error ? e.message : e));
  }
  if (errors.length) failed++;
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${h.name.padEnd(14)} ${note}`);
  for (const e of errors.slice(0, 8)) console.log('     ' + e);
}

// ---- 6.x: seeded fuzz, every cycle compared
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** All of IMEM: a prologue (r7 = 0xFF00, IVEC, PERIOD, CTRL, ei) and random words; r7 stays the MMIO base */
function fuzzProgram(rand: () => number, haltRate: number): number[] {
  const int = (n: number) => Math.floor(rand() * n);
  const reg = () => 1 + int(6);
  const words = [
    ...E.li(7, LDS16_MMIO.TTY),
    ...E.li(1, 16 + int(4000)),
    E.mtc(IVEC, 1),
    E.ldi(1, 1 + int(40)),
    E.sw(1, 7, 4),
    E.ldi(1, int(4)),
    E.sw(1, 7, 6),
    rand() < 0.8 ? E.ei : E.nop,
  ];
  const pick = (): number[] => {
    const x = rand() * 100;
    if (x < 22) return [E.alu(int(8), reg(), int(8), int(8))];
    if (x < 30) return [E.addi(reg(), int(8), int(64))];
    if (x < 36) return [[E.ldi, E.lui, E.ori][int(3)](reg(), int(256))];
    if (x < 44) return [E.lw(reg(), rand() < 0.6 ? 7 : int(8), rand() < 0.6 ? int(16) : int(64))];
    if (x < 52) {
      const off = int(16);
      if ((off & 7) === 2 && rand() > haltRate * 20) return [E.nop];
      return [E.sw(int(8), rand() < 0.6 ? 7 : int(7), rand() < 0.6 ? off : int(64))];
    }
    if (x < 56) return [E.ldi(1, int(60)), E.sw(1, 7, 4)];
    if (x < 60) return [E.ldi(1, int(4)), E.sw(1, 7, 6)];
    if (x < 66) return [[E.bz, E.bnz][int(2)](int(8), int(512))];
    if (x < 68) return [[E.jmp, E.jal][int(2)](int(4096))];
    if (x < 69) return [E.jr(int(8))];
    if (x < 81) return [R(12, int(8), int(8), int(8), int(4))];
    if (x < 89) return [R(13, int(8), int(8), int(8), int(2))];
    if (x < 89 + haltRate * 100) return [rand() < 0.15 ? E.halt : R(12 + int(3), int(8), int(8), int(8), int(8)) | (rand() < 0.5 ? 0x4 : 0)];
    return [E.nop];
  };
  while (words.length < 1 << LDS16_IMEM_ADDR_BITS) words.push(...pick());
  return words.slice(0, 1 << LDS16_IMEM_ADDR_BITS);
}
{
  const total = noEvents();
  let cycles = 0;
  let halts = 0;
  let bad = 0;
  const t0 = now();
  for (let seed = 1; seed <= SEEDS; seed++) {
    const rand = rng(seed * 7919);
    // one seed in four: illegal words and halts ten times as often (short runs that end in a halt)
    const text = fuzzProgram(rand, seed % 4 === 0 ? 0.02 : 0.002);
    const data = Array.from({ length: 64 }, () => Math.floor(rand() * 65536));
    const switches = Math.floor(rand() * 256);
    const errors: string[] = [];
    try {
      const r = run(handStart(text, data, switches), asWords(text, data), errors, { every: 1, maxCycles: 4000, mustHalt: false, switches, events: total });
      cycles += r.instructions;
      if (r.cpu.halted) halts++;
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
    if (errors.length) {
      bad++;
      console.log(`FAIL fuzz seed ${seed}`);
      for (const e of errors.slice(0, 8)) console.log('     ' + e);
    }
  }
  const missing = Object.entries(total).filter(([, n]) => n === 0).map(([k]) => k);
  if (missing.length) console.log(`FAIL fuzz never exercised: ${missing.join(', ')}`);
  if (bad || missing.length) failed++;
  console.log(`${bad || missing.length ? 'FAIL' : 'ok  '} fuzz: ${SEEDS} seeds, ${cycles} cycles, ${halts} halted, ${(now() - t0).toFixed(1)} s`);
  console.log(`     ${Object.entries(total).map(([k, n]) => `${k} ${n}`).join(', ')}`);
}

console.log(`circuit: ${failed ? `${failed} FAILED` : 'ok'} in ${(now() - started).toFixed(1)} s`);
process.exitCode = failed ? 1 : 0;
