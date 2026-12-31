// 6.x step S2 check of the LDS-16 instruction-level model (sample/cpu.ts) against docs/design/v6x-own-isa-os.md
// sections 3 - 6: every row of the encoding table (eret, ei, di, trap, mfc, mtc, the illegal words), the machine
// registers, taking the timer interrupt, the timer's edge rules and its MMIO registers, and RESET. The words are
// encoded by hand (lds16enc.ts) and every expected value is worked out from the design text, not read from the model.
// usage (by run.mjs): node system.js
import { Lds16Cpu } from '../../src/ownIsa/sample/cpu';
import { LDS16_CAUSE, LDS16_CREG, LDS16_MMIO } from '../../src/ownIsa/sample/memoryMap';
import { E, illegalWords } from './lds16enc';

let failures = 0;
let checks = 0;
const check = (ok: boolean, what: string) => {
  checks++;
  if (!ok) {
    failures++;
    if (failures <= 40) console.log('  FAIL ' + what);
  }
};
const eq = (got: unknown, want: unknown, what: string) => check(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)} want ${JSON.stringify(want)}`);

/** A model with `words` in IMEM from `at` (default 0) */
function cpuWith(words: (number | number[])[], at = 0): Lds16Cpu {
  const cpu = new Lds16Cpu();
  cpu.imem.set(words.flat(), at);
  return cpu;
}
const steps = (cpu: Lds16Cpu, n: number) => {
  for (let i = 0; i < n; i++) cpu.step();
};
/** The architectural state as one object, to compare whole states */
const state = (c: Lds16Cpu) => ({
  pc: c.pc,
  regs: Array.from(c.regs),
  halted: c.halted,
  out: c.out,
  exit: c.exit,
  tty: [...c.tty],
  epc: c.epc,
  status: c.status,
  cause: c.cause,
  ivec: c.ivec,
  timer: [c.timerPeriod, c.timerCount, c.timerIe, c.timerPending],
});
const { EPC, STATUS, CAUSE, IVEC } = LDS16_CREG;
const T = LDS16_MMIO;

// ---------- 1. ei / di: STATUS bit 0, PIE untouched
{
  const c = cpuWith([E.ei, E.di, E.ldi(1, 2), E.mtc(STATUS, 1), E.ei, E.di, E.halt]);
  c.step();
  eq(c.status, 1, 'ei: IE = 1');
  c.step();
  eq(c.status, 0, 'di: IE = 0');
  steps(c, 2);
  eq(c.status, 2, 'mtc c1 = 2: PIE = 1, IE = 0');
  c.step();
  eq(c.status, 3, 'ei keeps PIE');
  c.step();
  eq(c.status, 2, 'di keeps PIE');
  eq(c.pc, 6, 'ei / di go on at PC + 1');
  c.step();
  check(c.halted, 'then HALT');
}

// ---------- 2. mfc / mtc: c0 EPC, c1 STATUS, c2 CAUSE (read only), c3 IVEC, c4 - c7 read 0, writes ignored
{
  const c = cpuWith([
    E.li(1, 0x1234), // 0, 1
    E.mtc(EPC, 1), // 2
    E.mfc(2, EPC), // 3
    E.li(3, 0xffff), // 4, 5
    E.mtc(STATUS, 3), // 6
    E.mfc(4, STATUS), // 7
    E.mtc(CAUSE, 1), // 8
    E.mfc(5, CAUSE), // 9
    E.mtc(IVEC, 1), // 10
    E.mfc(7, IVEC), // 11
  ]);
  steps(c, 3);
  eq(c.epc, 0x1234, 'mtc c0: EPC = rs');
  c.step();
  eq(c.regs[2], 0x1234, 'mfc c0: rd = EPC');
  steps(c, 3);
  eq(c.status, 3, 'mtc c1 = 0xFFFF: only IE and PIE are kept');
  c.step();
  eq(c.regs[4], 3, 'mfc c1: other STATUS bits read 0');
  c.step();
  eq(c.cause, 0, 'mtc c2 is ignored (CAUSE read only)');
  c.regs[5] = 0x5555;
  c.step();
  eq(c.regs[5], 0, 'mfc c2: rd = CAUSE');
  c.step();
  eq(c.ivec, 0x1234, 'mtc c3: IVEC = rs');
  c.step();
  eq(c.regs[7], 0x1234, 'mfc c3: rd = IVEC');
  eq(c.pc, 12, 'mfc / mtc go on at PC + 1');
}
for (let n = 4; n < 8; n++) {
  const c = cpuWith([E.mtc(n, 1), E.mfc(2, n), E.mfc(0, EPC)]);
  c.regs[1] = 0xbeef;
  c.regs[2] = 0x7777;
  c.epc = 0x0101;
  c.status = 1;
  c.ivec = 0x0202;
  c.cause = 2;
  const before = state(c);
  c.step();
  eq(state(c), { ...before, pc: 1 }, `mtc c${n} writes nothing`);
  c.step();
  eq(c.regs[2], 0, `mfc c${n} reads 0`);
  c.step();
  eq(c.regs[0], 0, 'mfc r0 leaves r0 at 0');
}
{
  // unused fields are ignored: mfc with a non-zero rs field, mtc with a non-zero rd field
  const c = cpuWith([E.mfc(2, IVEC) | (5 << 6), E.mtc(IVEC, 3) | (4 << 9)]);
  c.ivec = 0x0abc;
  c.regs[3] = 0x0def;
  c.regs[4] = 0x1111;
  c.step();
  eq(c.regs[2], 0x0abc, 'mfc ignores the rs field');
  c.step();
  eq([c.ivec, c.regs[4]], [0x0def, 0x1111], 'mtc ignores the rd field');
}

// ---------- 3. trap and eret
{
  const c = cpuWith([E.ldi(1, 0x20), E.mtc(IVEC, 1), E.ei, E.trap, E.halt]);
  c.imem.set([E.addi(2, 2, 1), E.eret], 0x20);
  steps(c, 3);
  eq(c.status, 1, 'before trap: IE = 1');
  c.step();
  eq([c.pc, c.epc, c.status, c.cause], [0x20, 4, 2, LDS16_CAUSE.TRAP], 'trap: PC = IVEC, EPC = PC + 1, PIE = 1, IE = 0, CAUSE = 2');
  c.step();
  eq(c.regs[2], 1, 'handler runs');
  c.step();
  eq([c.pc, c.status], [4, 3], 'eret: PC = EPC, IE = PIE, PIE unchanged');
  c.step();
  check(c.halted, 'back in the main program');
}
{
  // trap with IE = 0 is still taken; PIE = 0, so eret leaves IE = 0
  const c = cpuWith([E.trap, E.halt]);
  c.ivec = 0x30;
  c.cause = 3;
  c.imem[0x30] = E.eret;
  c.step();
  eq([c.pc, c.epc, c.status, c.cause, c.halted], [0x30, 1, 0, 2, false], 'trap with IE = 0');
  c.step();
  eq([c.pc, c.status], [1, 0], 'eret with PIE = 0: IE = 0');
}
for (const [s, want] of [
  [0, 0],
  [1, 0],
  [2, 3],
  [3, 3],
] as const) {
  const c = cpuWith([E.eret]);
  c.status = s;
  c.epc = 0x0777;
  c.step();
  eq([c.pc, c.status], [0x0777, want], `eret from STATUS ${s}`);
}
{
  // the fields of a system word are ignored: trap with rd / rs / rt set
  const c = cpuWith([E.trap | (7 << 9) | (7 << 6) | (7 << 3)]);
  c.regs[7] = 9;
  c.ivec = 0x40;
  c.step();
  eq([c.pc, c.epc, c.cause, c.regs[7]], [0x40, 1, 2, 9], 'trap ignores its register fields');
}

// ---------- 4. illegal instructions
for (const w of illegalWords()) {
  const name = `illegal 0x${w.toString(16)}`;
  // IE = 0: halt as HALT does, PC + 1, nothing else
  {
    const c = cpuWith([w], 5);
    c.pc = 5;
    c.regs.set([0, 1, 2, 3, 4, 5, 6, 7]);
    c.status = 2;
    c.epc = 0x0100;
    c.ivec = 0x0200;
    c.cause = 1;
    const before = state(c);
    c.step();
    eq(state(c), { ...before, pc: 6, halted: true }, `${name} with IE = 0 halts`);
  }
  // IE = 1: the trap with CAUSE = 3 and EPC = PC
  {
    const c = cpuWith([w], 5);
    c.pc = 5;
    c.regs.set([0, 1, 2, 3, 4, 5, 6, 7]);
    c.status = 1;
    c.ivec = 0x0200;
    const before = state(c);
    c.step();
    eq(state(c), { ...before, pc: 0x0200, epc: 5, status: 2, cause: LDS16_CAUSE.ILLEGAL }, `${name} with IE = 1 traps`);
  }
}
{
  // opcode 12 fn 0 - 3 and opcode 13 fn 0 / 1 are not illegal (no halt with IE = 0)
  for (const w of [E.eret, E.ei, E.di, E.trap, E.mfc(1, 0), E.mtc(0, 1)]) {
    const c = cpuWith([w]);
    c.step();
    check(!c.halted, `0x${w.toString(16)} is legal`);
  }
}

// ---------- 5. taking the timer interrupt
const effects: [string, number, (c: Lds16Cpu) => void][] = [
  ['addi r1', E.addi(1, 1, 1), (c) => eq(c.regs[1], 0x41, 'no register write')],
  ['jal', E.jal(0x100), (c) => eq(c.regs[6], 0, 'no r6 write')],
  ['sw DMEM', E.sw(1, 0, 3), (c) => eq(c.dmem[3], 0, 'no store')],
  ['sw TTY', E.sw(1, 2, 0), (c) => eq(c.tty, [], 'no TTY character')],
  ['sw EXIT', E.sw(1, 2, 2), (c) => eq([c.halted, c.exit], [false, 0], 'no EXIT write')],
  ['halt', E.halt, (c) => eq(c.halted, false, 'no halt')],
  ['trap', E.trap, (c) => eq(c.epc, 7, 'EPC = PC, not PC + 1')],
  ['illegal', 0xe000, (c) => eq(c.cause, 1, 'CAUSE = 1, not 3')],
  ['di', E.di, (c) => eq(c.status, 2, 'STATUS from the take only')],
  ['mtc c3', E.mtc(IVEC, 1), (c) => eq(c.ivec, 0x50, 'no IVEC write')],
  ['sw CTRL clear', E.sw(3, 2, 6), (c) => eq([c.timerPending, c.timerIe], [1, 1], 'no CTRL write')],
  ['jmp', E.jmp(0x300), (c) => eq(c.pc, 0x50, 'PC = IVEC')],
];
for (const [name, w, more] of effects) {
  const c = cpuWith([w], 7);
  c.pc = 7;
  c.regs[1] = 0x41;
  c.regs[2] = 0xff00;
  c.regs[3] = 2;
  c.status = 1;
  c.ivec = 0x50;
  c.timerIe = 1;
  c.timerPending = 1;
  c.timerPeriod = 100;
  c.timerCount = 10;
  c.step();
  eq([c.pc, c.epc, c.status, c.cause, c.steps], [0x50, 7, 2, LDS16_CAUSE.TIMER, 1], `take over ${name}: PC, EPC, STATUS, CAUSE`);
  eq(c.timerCount, 11, `take over ${name}: the timer still counts`);
  more(c);
}
for (const [s, ie, p] of [
  [0, 1, 1],
  [2, 1, 1],
  [1, 0, 1],
  [1, 1, 0],
] as const) {
  const c = cpuWith([E.addi(1, 1, 1)]);
  c.status = s;
  c.timerIe = ie;
  c.timerPending = p;
  c.ivec = 0x50;
  c.step();
  eq([c.pc, c.regs[1]], [1, 1], `no take with STATUS ${s}, enable ${ie}, pending ${p}`);
}
{
  // ei is seen from the next cycle: the instruction after ei is the one replaced
  const c = cpuWith([E.ei, E.addi(1, 1, 1)]);
  c.timerIe = 1;
  c.timerPending = 1;
  c.ivec = 0x50;
  c.step();
  eq([c.pc, c.status], [1, 1], 'ei executes although pending');
  c.step();
  eq([c.pc, c.epc, c.regs[1]], [0x50, 1, 0], 'the cycle after ei takes the interrupt');
  // mtc c1 enabling IE: the same
  const d = cpuWith([E.ldi(1, 1), E.mtc(STATUS, 1), E.addi(2, 2, 1)]);
  d.timerIe = 1;
  d.timerPending = 1;
  steps(d, 2);
  eq(d.pc, 2, 'mtc c1 = 1 executes');
  d.step();
  eq([d.pc, d.epc, d.regs[2]], [0, 2, 0], 'then the interrupt (IVEC 0)');
}
{
  // pending is a level: eret with pending still set enters the handler again at once
  const c = cpuWith([E.nop]);
  c.imem[0x50] = E.eret;
  c.status = 1;
  c.timerIe = 1;
  c.timerPending = 1;
  c.ivec = 0x50;
  c.step();
  c.step();
  eq([c.pc, c.status], [0, 3], 'eret back to 0 with IE = 1');
  c.step();
  eq([c.pc, c.epc], [0x50, 0], 'taken again while pending');
}
{
  // a whole program: PERIOD 8, a handler counting ticks in r5 and clearing pending (worked out step by step:
  // the PERIOD write is step 8, ticks at steps 16, 24, ..., each taken the step after, r5 + 1 the step after that)
  const c = cpuWith([
    E.lui(2, 0xff), // 0
    E.ori(2, 4), // 1  r2 = 0xFF04
    E.ldi(1, 0x10), // 2
    E.mtc(IVEC, 1), // 3
    E.ldi(1, 1), // 4
    E.sw(1, 2, 2), // 5  CTRL: enable
    E.ldi(1, 8), // 6
    E.sw(1, 2, 0), // 7  PERIOD = 8
    E.ei, // 8
    E.jmp(9), // 9
  ]);
  c.imem.set([E.addi(5, 5, 1), E.ldi(1, 3), E.sw(1, 2, 2), E.eret], 0x10);
  steps(c, 8);
  eq([c.timerPeriod, c.timerCount, c.timerIe], [8, 0, 1], 'program: PERIOD written, count restarted');
  steps(c, 8);
  eq([c.timerPending, c.timerCount, c.pc], [1, 0, 9], 'program: first tick at step 16');
  c.step();
  eq([c.pc, c.epc, c.cause, c.status], [0x10, 9, 1, 2], 'program: taken at step 17');
  steps(c, 3);
  eq([c.regs[5], c.timerPending], [1, 0], 'program: counted and cleared at step 20');
  c.step();
  eq([c.pc, c.status], [9, 3], 'program: eret at step 21');
  steps(c, 100 - 21);
  eq([c.regs[5], c.pc, c.status, c.timerPending, c.timerCount], [11, 0x13, 2, 0, 4], 'program: after 100 steps');
}

// ---------- 6. the timer
/** A model whose r2 = 0xFF04 and r3 = 0xFF00, then `words` (from address 4) */
const timerCpu = (words: (number | number[])[]) => {
  const c = cpuWith([E.li(2, T.TIMER_PERIOD), E.li(3, T.TTY), ...words]);
  steps(c, 4);
  return c;
};
{
  // PERIOD = 3: COUNT 0 after the write, then 1, 2, wrap (0 and pending), every 3 cycles
  const c = timerCpu([E.ldi(1, 3), E.sw(1, 2, 0), ...Array(12).fill(E.nop)]);
  steps(c, 2);
  eq([c.timerPeriod, c.timerCount, c.timerPending], [3, 0, 0], 'PERIOD 3 written');
  const seen: number[][] = [];
  for (let i = 0; i < 9; i++) {
    c.step();
    seen.push([c.timerCount, c.timerPending]);
    c.timerPending = 0;
  }
  eq(seen, [[1, 0], [2, 0], [0, 1], [1, 0], [2, 0], [0, 1], [1, 0], [2, 0], [0, 1]], 'a tick every 3 cycles');
}
{
  // PERIOD = 1: a tick every cycle
  const c = timerCpu([E.ldi(1, 1), E.sw(1, 2, 0), E.nop, E.nop]);
  steps(c, 2);
  c.step();
  eq([c.timerCount, c.timerPending], [0, 1], 'PERIOD 1 ticks every cycle');
}
{
  // a PERIOD write restarts the count, even with the same value
  const c = timerCpu([E.ldi(1, 5), E.sw(1, 2, 0), E.nop, E.nop, E.sw(1, 2, 0), E.nop]);
  steps(c, 4);
  eq(c.timerCount, 2, 'count 2 before the second write');
  c.step();
  eq([c.timerCount, c.timerPeriod], [0, 5], 'a PERIOD write restarts');
  c.step();
  eq(c.timerCount, 1, 'counts on');
}
{
  // a PERIOD write in the cycle of a wrap: the wrap of the old values still sets pending
  const c = timerCpu([E.ldi(1, 7), E.sw(1, 2, 0)]);
  c.timerPeriod = 3;
  c.timerCount = 1; // after the ldi: 2, so the sw cycle wraps
  steps(c, 2);
  eq([c.timerPeriod, c.timerCount, c.timerPending], [7, 0, 1], 'wrap of the old PERIOD and the write together');
}
{
  // PERIOD = 0 stops the timer: COUNT stays 0, no tick, pending unchanged
  const c = timerCpu([E.sw(0, 2, 0), ...Array(5).fill(E.nop)]);
  c.timerPeriod = 3;
  c.timerCount = 1;
  c.timerPending = 1;
  c.step();
  eq([c.timerPeriod, c.timerCount, c.timerPending], [0, 0, 1], 'PERIOD 0 written');
  steps(c, 5);
  eq([c.timerCount, c.timerPending], [0, 1], 'stopped: COUNT 0, pending kept');
  // and from RESET the timer is stopped too
  const r = cpuWith(Array(10).fill(E.nop));
  steps(r, 10);
  eq([r.timerCount, r.timerPending], [0, 0], 'stopped after RESET');
}
{
  // CTRL: bit 0 = interrupt enable; writing 1 to bit 1 clears pending, 0 leaves it; a wrap wins over a clear
  const c = timerCpu([E.ldi(1, 3), E.sw(1, 2, 2), E.ldi(1, 1), E.sw(1, 2, 2), E.ldi(1, 2), E.sw(1, 2, 2)]);
  c.timerPending = 1;
  steps(c, 2);
  eq([c.timerIe, c.timerPending], [1, 0], 'CTRL = 3: enable, clear');
  c.timerPending = 1;
  steps(c, 2);
  eq([c.timerIe, c.timerPending], [1, 1], 'CTRL = 1: enable, pending kept');
  steps(c, 2);
  eq([c.timerIe, c.timerPending], [0, 0], 'CTRL = 2: disable, clear');
}
{
  const c = timerCpu([E.ldi(1, 2), E.sw(1, 2, 2)]);
  c.timerPeriod = 4;
  c.timerCount = 2; // after the ldi: 3, so the sw cycle wraps
  steps(c, 2);
  eq([c.timerCount, c.timerPending], [0, 1], 'a wrap beats a clear in the same cycle');
}
{
  // reads: 0xFF04 PERIOD, 0xFF05 COUNT (before this edge), 0xFF06 enable | pending << 1, 0xFF07 0
  for (const [ie, p] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ] as const) {
    const c = timerCpu([E.lw(1, 2, 2)]);
    c.timerIe = ie;
    c.timerPending = p;
    c.step();
    eq(c.regs[1], ie | (p << 1), `CTRL reads ${ie} | ${p} << 1`);
  }
  const c = timerCpu([E.lw(1, 2, 0), E.lw(4, 2, 1), E.lw(5, 2, 3), E.lw(7, 3, 0)]);
  c.timerPeriod = 50;
  c.timerCount = 20;
  c.regs[5] = 9;
  c.regs[7] = 9;
  c.step();
  eq(c.regs[1], 50, 'PERIOD reads back');
  c.step();
  eq([c.regs[4], c.timerCount], [21, 22], 'COUNT reads the value before the edge');
  c.step();
  eq(c.regs[5], 0, '0xFF07 reads 0');
  c.step();
  eq(c.regs[7], 0, '0xFF00 reads 0');
}
{
  // writes to 0xFF03, 0xFF05 and 0xFF07 are ignored
  const c = timerCpu([E.ldi(1, 0x2a), E.sw(1, 3, 3), E.sw(1, 2, 1), E.sw(1, 2, 3)]);
  c.timerPeriod = 100;
  c.switches = 0x0f;
  c.step();
  const before = state(c);
  steps(c, 3);
  eq(state(c), { ...before, pc: before.pc + 3, timer: [100, before.timer[1] + 3, 0, 0] }, 'writes to SWITCHES, COUNT, 0xFF07 change nothing');
  eq(c.switches, 0x0f, 'switches unchanged');
}
{
  // the decode looks at bit 15 and bits 2:0: 0xFF08 is the TTY again, 0xFF09 OUT, 0x800C PERIOD
  const c = cpuWith([E.li(2, 0xff08), E.ldi(1, 0x41), E.sw(1, 2, 0), E.sw(1, 2, 1), E.li(3, 0x800c), E.sw(1, 3, 0), E.lw(4, 3, 0)]);
  steps(c, 5);
  eq([c.tty, c.out], [[0x41], 0x41], '0xFF08 aliases TTY, 0xFF09 OUT');
  steps(c, 4);
  eq([c.timerPeriod, c.regs[4]], [0x41, 0x41], '0x800C aliases PERIOD');
}
{
  // halted: nothing changes, the timer included; the halting cycle itself still counts
  const c = timerCpu([E.halt]);
  c.timerPeriod = 10;
  c.timerCount = 3;
  c.status = 1;
  c.timerIe = 1;
  c.step();
  eq([c.halted, c.timerCount], [true, 4], 'HALT cycle counts');
  const before = state(c);
  c.timerPending = 1; // even a pending interrupt does not wake a halted CPU
  steps(c, 20);
  eq(state(c), { ...before, timer: [10, 4, 1, 1] }, 'halted: nothing moves');
}
{
  // RESET clears the machine registers and the timer
  const c = cpuWith([E.nop]);
  Object.assign(c, { epc: 5, status: 3, cause: 2, ivec: 9, timerPeriod: 7, timerCount: 3, timerIe: 1, timerPending: 1, pc: 4, halted: true });
  c.regs[3] = 1;
  c.reset();
  eq([c.pc, c.epc, c.status, c.cause, c.ivec, c.timerPeriod, c.timerCount, c.timerIe, c.timerPending, c.halted, c.regs[3]], [0, 0, 0, 0, 0, 0, 0, 0, 0, false, 0], 'RESET clears');
  check(!c.irq, 'no interrupt after RESET');
}

console.log(`system: ${checks} checks, ${failures ? `${failures} FAILURE(S)` : 'ok'}`);
process.exitCode = failures ? 1 : 0;
