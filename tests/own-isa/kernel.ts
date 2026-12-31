// 6.x steps S6 / S7 check of the kernel samples (src/ownIsa/sample/kernelTexts.ts) on the LDS-16 instruction-level
// model (Lds16Cpu), in long runs:
//   1. both samples build as C + assembly and fit the code memory,
//   2. every switch gives a task back exactly what it had: the cooperative kernel r5, r7 and the return address at
//      every yield; the preemptive kernel r1 - r7, the PC and STATUS.IE at every interrupt and trap; no entry
//      nests; the kernel tables are consistent at every entry (states, live count, saved frames inside their stack
//      with a text address as EPC and IE = 0 in STATUS, wake ticks ahead); no stack canary is ever broken and the
//      kernel stack keeps a margin,
//   3. the samples' output: the TTY text exactly, OUT changing one byte at a time with A's low byte counting up and
//      B's high byte alternating (no lost update), sleeps of B and C taking the ticks they ask for; the
//      preemptive sample for timer periods from just above the switch's cost up to long ones, the cooperative
//      sample for several periods with the same result,
//   4. kernels with tasks of the tests: fairness of busy tasks that never yield (each one's share of the cycles
//      and its progress within a few percent of the others: preemption works), sleep latency exact bounds, the
//      idle task, task slots (a fifth task_create fails, a finished slot is reused), a stack overflow and an
//      illegal instruction stopping the machine with the kernel's exit code,
//   5. mutants of the context switch and of the OUT lock are caught by the same checks,
//   6. the window's samples (src/ownIsa/samples.ts): each builds, is recognised after loading, is not the user's own
//      work, a changed text is; names and descriptions in both locales.
// usage (by run.mjs): node kernel.js
import type { OwnAsmResult } from '../../src/ownIsa/asm';
import { buildOwnIsa } from '../../src/ownIsa/build';
import { ownIsaReducer, sampleOwnIsaProject } from '../../src/ownIsa/model';
import { OWN_ISA_SAMPLES, loadedOwnIsaSample, ownIsaIsUserWork, ownIsaSample, ownIsaSampleProject } from '../../src/ownIsa/samples';
import en from '../../src/ownIsa/locales/en.json';
import tr from '../../src/ownIsa/locales/tr.json';
import { Lds16Cpu } from '../../src/ownIsa/sample/cpu';
import {
  LDS16_COOP_ASM_TEXT,
  LDS16_COOP_C_TEXT,
  LDS16_COOP_KERNEL_C,
  LDS16_PREEMPT_ASM_TEXT,
  LDS16_PREEMPT_C_TEXT,
  LDS16_PREEMPT_KERNEL_C,
} from '../../src/ownIsa/sample/kernelTexts';
import { LDS16_IMEM_ADDR_BITS } from '../../src/ownIsa/sample/memoryMap';

let failures = 0;
let checks = 0;
const check = (ok: boolean, what: string) => {
  checks++;
  if (!ok) {
    failures++;
    if (failures <= 40) console.log('  FAIL ' + what);
  }
};
const started = Date.now();
const verbose = process.argv.includes('--verbose');

const MAX_TASKS = 4;
const IDLE = 4;
const STACK_WORDS = 64;
const FRAME_WORDS = 8;
const CANARY = 0x5afe;
const FREE = 0;
const READY = 1;
const SLEEPING = 2;
const KSTACK_WORDS = 48;
/** What the tests write into the stacks before a run, to see how deep they were used */
const PAINT = 0xc0de;

const isEret = (w: number) => w >>> 12 === 12 && (w & 7) === 0;
const isTrap = (w: number) => w >>> 12 === 12 && (w & 7) === 3;
const signed16 = (v: number) => (v << 16) >> 16;

interface Built {
  asm: OwnAsmResult;
  textEnd: number;
  /** Words of the tests' "stacks" array */
  stackWords: number;
}

function build(c: string, asm: string): Built {
  const b = buildOwnIsa({ ...sampleOwnIsaProject(), c, asm, source: 'cAsm' });
  if (!b.ok || !b.asm) throw new Error(`build: ${JSON.stringify(b.diagnostics.slice(0, 3))}`);
  const n = /unsigned stacks\[(\d+) \* STACK_WORDS\]/.exec(c);
  return { asm: b.asm, textEnd: b.asm.textUnits, stackWords: n ? Number(n[1]) * STACK_WORDS : 0 };
}

/** A loaded machine with a few helpers */
class Machine {
  readonly cpu = new Lds16Cpu();
  /** The task stacks (first word: the canary) and the kernel stack (-1: none), painted with PAINT */
  readonly stacks: number[];
  readonly kstack: number;
  constructor(readonly b: Built, globals: Record<string, number> = {}) {
    for (const c of b.asm.chunks) (c.section === 'text' ? this.cpu.imem : this.cpu.dmem).set(c.units, c.address);
    for (const [k, v] of Object.entries(globals)) this.cpu.dmem[this.at(`_${k}`)] = v;
    const sym = b.asm.symbols;
    this.stacks = sym.has('_stacks') ? Array.from({ length: 6 }, (_, i) => this.at('_stacks') + i * STACK_WORDS).filter((a) => a + STACK_WORDS <= this.at('_stacks') + b.stackWords) : ['_stack_a', '_stack_b', '_stack_c'].map((n) => this.at(n));
    this.kstack = sym.has('kstack') ? this.at('kstack') : -1;
    for (const a of this.stacks) this.cpu.dmem.fill(PAINT, a, a + STACK_WORDS);
    if (this.kstack >= 0) this.cpu.dmem.fill(PAINT, this.kstack, this.kstack + KSTACK_WORDS);
  }
  /** Painted words from a up: never written */
  margin(a: number): number {
    let n = 0;
    while (this.cpu.dmem[a + n] === PAINT) n++;
    return n;
  }
  at(label: string): number {
    const a = this.b.asm.symbols.get(label);
    if (a === undefined) throw new Error(`no label ${label}`);
    return a;
  }
  word(name: string, i = 0): number {
    return this.cpu.dmem[this.at(`_${name}`) + i];
  }
  words(name: string, n: number): number[] {
    const a = this.at(`_${name}`);
    return [...this.cpu.dmem.subarray(a, a + n)];
  }
  get tty(): string {
    return String.fromCharCode(...this.cpu.tty);
  }
}

/** What a run saw */
interface Seen {
  problems: string[];
  /** Cycles each task ran (outside the kernel), idle last */
  cycles: number[];
  kernelCycles: number;
  entries: number;
  /** Most cycles from a kernel entry to its return into a task */
  longest: number;
  /** Times the timer wrapped */
  wraps: number;
  /** Cooperative: most cycles between two looks at the timer (pick_next) */
  pollGap: number;
  /** OUT after every change, with the tick it happened at */
  outs: { out: number; tick: number; step: number }[];
}

const problem = (s: Seen, what: string) => {
  if (s.problems.length < 8) s.problems.push(what);
};

/** The task stacks: the stack[] of each slot, from task_stack */
const stackOf = (m: Machine, t: number) => m.word('task_stack', t);

/**
 * The kernel tables at an entry: states, live count, saved frames of the tasks that are not running, canaries,
 * wake ticks; preemptive tells the frame layout
 */
function checkTables(m: Machine, s: Seen, preemptive: boolean, timer: boolean) {
  const st = m.words('task_state', MAX_TASKS + 1);
  const cur = m.word('current');
  const ticks = m.word('ticks');
  const where = `step ${m.cpu.steps}`;
  if (cur < 0 || cur > IDLE) return problem(s, `${where}: current = ${cur}`);
  if (st.some((x, i) => (i < MAX_TASKS ? x > SLEEPING : x !== 0))) problem(s, `${where}: states ${st}`);
  const live = st.slice(0, MAX_TASKS).filter((x) => x !== FREE).length;
  if (m.word('live') !== live) problem(s, `${where}: live ${m.word('live')} with ${live} tasks`);
  if (timer && cur !== IDLE && st[cur] !== READY) problem(s, `${where}: the timer stopped task ${cur} in state ${st[cur]}`);
  for (let t = 0; t < MAX_TASKS; t++) {
    if (st[t] === FREE) continue;
    const base = stackOf(m, t);
    if (m.cpu.dmem[base] !== CANARY) problem(s, `${where}: task ${t}'s canary is ${m.cpu.dmem[base].toString(16)}`);
    if (st[t] === SLEEPING) {
      const ahead = signed16(m.word('task_wake', t) - ticks);
      if (ahead < 1 || ahead > 1000) problem(s, `${where}: task ${t} sleeps ${ahead} more ticks`);
    }
    if (t === cur) continue;
    const sp = m.word('task_sp', t);
    const size = preemptive ? FRAME_WORDS : 2;
    if (sp <= base || sp + size > base + STACK_WORDS) {
      problem(s, `${where}: task ${t}'s saved sp 0x${sp.toString(16)} is outside its stack 0x${base.toString(16)}`);
      continue;
    }
    const resume = m.cpu.dmem[sp + (preemptive ? 6 : 1)];
    if (resume >= m.b.textEnd) problem(s, `${where}: task ${t} resumes at 0x${resume.toString(16)}`);
    if (preemptive && (m.cpu.dmem[sp + 7] & ~2) !== 0) problem(s, `${where}: task ${t}'s saved STATUS ${m.cpu.dmem[sp + 7]}`);
  }
}

function newSeen(): Seen {
  return { problems: [], cycles: [0, 0, 0, 0, 0], kernelCycles: 0, entries: 0, longest: 0, wraps: 0, pollGap: 0, outs: [] };
}

/** Counts a wrap and records OUT changes after a step */
function afterStep(m: Machine, s: Seen, before: { count: number; period: number; out: number }) {
  const cpu = m.cpu;
  if (before.period !== 0 && cpu.timerPeriod === before.period && before.count + 1 === before.period && cpu.timerCount === 0) s.wraps++;
  if (cpu.out !== before.out) s.outs.push({ out: cpu.out, tick: m.word('ticks'), step: cpu.steps });
}

interface Stopped {
  regs: number[];
  pc: number;
  ie: number;
}

/** Runs the preemptive kernel for `steps` cycles or to the halt */
function runPreempt(m: Machine, steps: number): Seen {
  const s = newSeen();
  const cpu = m.cpu;
  const entry = m.at('_kernel_entry');
  const stopped = new Map<number, Stopped>();
  let inKernel = false;
  let enteredAt = 0;
  let stoppedTask = -1;
  while (!cpu.halted && cpu.steps < steps) {
    const pc = cpu.pc;
    const w = cpu.imem[pc & ((1 << LDS16_IMEM_ADDR_BITS) - 1)];
    const irq = cpu.irq;
    const before = { count: cpu.timerCount, period: cpu.timerPeriod, out: cpu.out };
    const task = m.word('current');
    if (irq || (!inKernel && isTrap(w))) {
      if (inKernel) problem(s, `step ${cpu.steps}: nested kernel entry`);
      if (cpu.ivec === entry) {
        checkTables(m, s, true, irq);
        stopped.set(task, { regs: [...cpu.regs], pc: irq ? pc : pc + 1, ie: cpu.status & 1 });
        stoppedTask = task;
        inKernel = true;
        enteredAt = cpu.steps;
        s.entries++;
      }
    }
    cpu.step();
    if (inKernel) {
      s.kernelCycles++;
      if (!irq && isEret(w)) {
        inKernel = false;
        s.longest = Math.max(s.longest, cpu.steps - enteredAt);
        // a task that ended is never resumed; its slot may get a new task
        if (stoppedTask < IDLE && m.word('task_state', stoppedTask) === FREE) stopped.delete(stoppedTask);
        const next = m.word('current');
        const was = stopped.get(next);
        if (was) {
          for (let r = 1; r < 8; r++) if (cpu.regs[r] !== was.regs[r]) problem(s, `step ${cpu.steps}: task ${next} back with r${r} = ${cpu.regs[r]} want ${was.regs[r]}`);
          if (cpu.pc !== was.pc) problem(s, `step ${cpu.steps}: task ${next} back at 0x${cpu.pc.toString(16)} want 0x${was.pc.toString(16)}`);
          if ((cpu.status & 1) !== was.ie) problem(s, `step ${cpu.steps}: task ${next} back with IE ${cpu.status & 1} want ${was.ie}`);
          stopped.delete(next);
        } else {
          // a new task: task_create's frame at the top of its stack, EPC = its function
          const fn = next < IDLE ? cpu.dmem[stackOf(m, next) + STACK_WORDS - FRAME_WORDS + 6] : -1;
          if (cpu.pc !== fn || cpu.regs[6] !== m.at('_task_exit') || (cpu.status & 1) !== 1) problem(s, `step ${cpu.steps}: new task ${next} starts at 0x${cpu.pc.toString(16)} (its function 0x${fn.toString(16)}) with r6 0x${cpu.regs[6].toString(16)}, IE ${cpu.status & 1}`);
        }
      }
    } else if (s.entries > 0) s.cycles[task]++;
    afterStep(m, s, before);
  }
  return s;
}

/** Runs the cooperative kernel for `steps` cycles or to the halt */
function runCoop(m: Machine, steps: number): Seen {
  const s = newSeen();
  const cpu = m.cpu;
  const yieldAt = m.at('_yield');
  const listing = m.b.asm.listing.filter((r) => r.section === 'text' && r.address >= yieldAt && (r.disasm?.startsWith('jr') || r.disasm === 'ret'));
  const back = listing.sort((a, b) => a.address - b.address)[0].address;
  const stopped = new Map<number, Stopped>();
  const pick = m.at('_pick_next');
  let inKernel = false;
  let enteredAt = 0;
  let stoppedTask = -1;
  let polled = -1;
  while (!cpu.halted && cpu.steps < steps) {
    const pc = cpu.pc;
    if (pc === pick) {
      if (polled >= 0 && cpu.timerPeriod) s.pollGap = Math.max(s.pollGap, cpu.steps - polled);
      polled = cpu.steps;
    }
    const before = { count: cpu.timerCount, period: cpu.timerPeriod, out: cpu.out };
    const task = m.word('current');
    if (pc === yieldAt) {
      if (inKernel) problem(s, `step ${cpu.steps}: nested yield`);
      checkTables(m, s, false, false);
      stopped.set(task, { regs: [...cpu.regs], pc: cpu.regs[6], ie: 0 });
      stoppedTask = task;
      inKernel = true;
      enteredAt = cpu.steps;
      s.entries++;
    }
    cpu.step();
    if (inKernel) {
      s.kernelCycles++;
      if (pc === back) {
        inKernel = false;
        s.longest = Math.max(s.longest, cpu.steps - enteredAt);
        if (stoppedTask < IDLE && m.word('task_state', stoppedTask) === FREE) stopped.delete(stoppedTask);
        const next = m.word('current');
        const was = stopped.get(next);
        if (was) {
          for (const r of [5, 7]) if (cpu.regs[r] !== was.regs[r]) problem(s, `step ${cpu.steps}: task ${next} back with r${r} = ${cpu.regs[r]} want ${was.regs[r]}`);
          if (cpu.pc !== was.pc) problem(s, `step ${cpu.steps}: task ${next} back at 0x${cpu.pc.toString(16)} want 0x${was.pc.toString(16)}`);
          stopped.delete(next);
        } else if (cpu.pc !== m.at('_task_start')) problem(s, `step ${cpu.steps}: new task ${next} starts at 0x${cpu.pc.toString(16)}`);
      }
    } else s.cycles[task]++;
    afterStep(m, s, before);
  }
  return s;
}

/** Canaries and margins (words never written) of the task stacks, and the kernel stack's margin */
function checkStacks(m: Machine, what: string): { tasks: number[]; kernel: number } {
  const tasks = m.stacks.map((a) => {
    check(m.cpu.dmem[a] === CANARY, `${what}: the canary at 0x${a.toString(16)} is 0x${m.cpu.dmem[a].toString(16)}`);
    return m.margin(a + 1);
  });
  const kernel = m.kstack < 0 ? -1 : m.margin(m.kstack);
  if (m.kstack >= 0) check(kernel >= 8 && kernel < KSTACK_WORDS, `${what}: kernel stack margin ${kernel} words`);
  check(tasks.every((x) => x >= 8), `${what}: task stack margins ${tasks}`);
  return { tasks, kernel };
}

/**
 * OUT: A's low byte counts up by one, B's high byte alternates AA / 55 starting with AA, every change touches one
 * byte; returns the problems
 */
function outProblems(outs: Seen['outs'], aLast: number, bCount: number, aWraps: boolean): string[] {
  const p: string[] = [];
  let prev = 0;
  let lo = 0;
  let hiChanges = 0;
  for (const { out, step } of outs) {
    const dlo = (out & 0xff) !== (prev & 0xff);
    const dhi = out >> 8 !== prev >> 8;
    if (dlo && dhi) p.push(`step ${step}: OUT 0x${prev.toString(16)} -> 0x${out.toString(16)} changed both bytes`);
    if (dlo) {
      const want = (lo + 1) & 0xff;
      if ((out & 0xff) !== want && !(aWraps && (out & 0xff) === want)) p.push(`step ${step}: low byte 0x${(out & 0xff).toString(16)} after 0x${lo.toString(16)}`);
      lo = out & 0xff;
    }
    if (dhi) {
      const want = hiChanges % 2 === 0 ? 0xaa : 0x55;
      if (out >> 8 !== want) p.push(`step ${step}: high byte 0x${(out >> 8).toString(16)}, want 0x${want.toString(16)}`);
      hiChanges++;
    }
    prev = out;
    if (p.length > 4) break;
  }
  // A counts, then writes: a run may stop between the two
  if (lo !== (aLast & 0xff) && lo !== ((aLast - 1) & 0xff)) p.push(`low byte ends at 0x${lo.toString(16)}, A counted ${aLast}`);
  // B writes, then counts: a run may stop between the two
  if (hiChanges !== bCount && hiChanges !== bCount + 1) p.push(`high byte changed ${hiChanges} times, B blinked ${bCount} times`);
  return p;
}

/** The OUT changes that changed the high byte (B's blinks) */
const highChanges = (outs: Seen['outs']) => outs.filter((o, i) => o.out >> 8 !== (i === 0 ? 0 : outs[i - 1].out >> 8));

const describe = (s: Seen) => `${s.entries} entries, longest ${s.longest} cycles, kernel ${(100 * s.kernelCycles / Math.max(1, s.cycles.reduce((a, b) => a + b, 0) + s.kernelCycles)).toFixed(0)} %`;

// ---------- 1. the samples build
const coop = build(LDS16_COOP_C_TEXT, LDS16_COOP_ASM_TEXT);
const preempt = build(LDS16_PREEMPT_C_TEXT, LDS16_PREEMPT_ASM_TEXT);
for (const [name, b] of [['cooperative', coop], ['preemptive', preempt]] as const) {
  check(b.textEnd < 1 << LDS16_IMEM_ADDR_BITS, `${name} sample fits IMEM: ${b.textEnd} words`);
  check(b.asm.dataUnits < 0x7000, `${name} sample data: ${b.asm.dataUnits} words`);
}
console.log(`samples: cooperative ${coop.textEnd} + ${coop.asm.dataUnits} words, preemptive ${preempt.textEnd} + ${preempt.asm.dataUnits} words`);

// ---------- 3. the cooperative sample
const COOP_TTY = [1, 2, 3, 4].map((i) => `Task C, line ${i}\n`).join('');
/** The cooperative sample's checks for one tick period; the problems */
function coopSample(b: Built, period: number): { problems: string[]; seen: Seen; m: Machine } {
  const m = new Machine(b, { tick_period: period });
  const s = runCoop(m, 20_000_000);
  const p = [...s.problems];
  if (!m.cpu.halted) p.push('did not finish');
  if (m.tty !== COOP_TTY) p.push(`TTY ${JSON.stringify(m.tty)}`);
  if (m.cpu.exit !== m.word('switches')) p.push(`exit ${m.cpu.exit}, switches ${m.word('switches')}`);
  if (m.word('count_a') !== 255 || m.word('blinks_b') !== 16 || m.word('lines_c') !== 4) p.push(`progress ${m.word('count_a')} ${m.word('blinks_b')} ${m.word('lines_c')}`);
  if (m.cpu.out !== 0x55ff) p.push(`OUT 0x${m.cpu.out.toString(16)}`);
  p.push(...outProblems(s.outs, 255, 16, false));
  const ticks = m.word('ticks');
  // a tick is seen at the next switch: none is lost when the kernel looks at the timer at least once a period,
  // else some are (the cooperative kernel's limit), never more than there were
  if (s.pollGap < period ? ticks !== s.wraps && ticks !== s.wraps - 1 : ticks > s.wraps || ticks < s.wraps / Math.ceil(s.pollGap / period)) p.push(`${ticks} ticks counted, the timer wrapped ${s.wraps} times, polled every ${s.pollGap} cycles or more often`);
  // B blinks every tick (sleep(1)): consecutive high byte changes at least one tick apart
  const hi = highChanges(s.outs);
  for (let i = 1; i < hi.length; i++) if (hi[i].tick - hi[i - 1].tick < 1) p.push(`B blinked twice in tick ${hi[i].tick}`);
  return { problems: p, seen: s, m };
}
for (const period of [150, 500, 1000, 2000, 4000]) {
  const { problems, seen, m } = coopSample(coop, period);
  check(problems.length === 0, `cooperative sample, period ${period}: ${problems.slice(0, 4).join('; ')}`);
  checkStacks(m, `cooperative period ${period}`);
  if (period === 2000) console.log(`cooperative sample, period 2000: ${m.cpu.steps} cycles, ${m.word('ticks')} ticks, ${describe(seen)}, timer looked at every ${seen.pollGap} cycles or more often, idle ${seen.cycles[IDLE]} cycles`);
}

// ---------- 3. the preemptive sample
const PREEMPT_TTY = 'Task C starts\n' + [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `Task C, line ${i}\n`).join('') + 'Task C is done\n';
/** Longest switch, measured on the sample at a long period */
const switchCost = (() => {
  const m = new Machine(preempt, { tick_period: 2000 });
  return runPreempt(m, 400_000).longest;
})();

function preemptSample(b: Built, period: number, cycles: number): { problems: string[]; seen: Seen; m: Machine } {
  const m = new Machine(b, { tick_period: period });
  const s = runPreempt(m, cycles);
  const p = [...s.problems];
  if (m.cpu.halted) p.push(`halted, exit 0x${m.cpu.exit.toString(16)}`);
  // the kernel's 16-bit count against the wraps the run saw (the last one may not be handled yet)
  const ticks = s.wraps;
  const counted = m.word('ticks');
  if (counted !== (ticks & 0xffff) && counted !== ((ticks - 1) & 0xffff)) p.push(`${counted} ticks counted, the timer wrapped ${ticks} times`);
  if (ticks > 40 && m.tty !== PREEMPT_TTY) p.push(`TTY ${JSON.stringify(m.tty)}`);
  if (!PREEMPT_TTY.startsWith(m.tty)) p.push(`TTY ${JSON.stringify(m.tty)}`);
  const a = m.word('count_a');
  const blinks = m.word('blinks_b');
  // B sleeps 2 ticks a blink and waits at most two more for its turn (the partial-tick rule, then A); with a
  // period near the switch's cost a blink takes a tick of its own as well
  const short = period < 2 * switchCost;
  if (blinks < ticks / (short ? 8 : 4) || blinks > ticks / 2 + 1) p.push(`B blinked ${blinks} times in ${ticks} ticks`);
  if (a < (short ? ticks / 100 : ticks)) p.push(`A counted only ${a} in ${ticks} ticks`);
  // A wraps its byte many times; a lost update shows as a step back or a missed blink
  p.push(...outProblems(s.outs, a, blinks, true));
  const hi = highChanges(s.outs);
  for (let i = 1; i < hi.length; i++) {
    const d = (hi[i].tick - hi[i - 1].tick) & 0xffff;
    if (d < 2) p.push(`B blinked after ${d} ticks at tick ${hi[i].tick}`);
  }
  if (m.word('live') !== (ticks > 40 ? 2 : m.word('live'))) p.push(`live ${m.word('live')} after C finished`);
  return { problems: p, seen: s, m };
}
const PERIODS = [switchCost + 40, 500, 2 * switchCost, 1000, 2500, 6000].sort((a, b) => a - b);
for (const period of PERIODS) {
  const cycles = Math.max(3_000_000, 120 * period);
  const { problems, seen, m } = preemptSample(preempt, period, cycles);
  check(problems.length === 0, `preemptive sample, period ${period}: ${problems.slice(0, 4).join('; ')}`);
  check(m.word('ticks') > 40 && m.tty === PREEMPT_TTY, `preemptive sample, period ${period}: C finished (${m.word('ticks')} ticks)`);
  const margins = checkStacks(m, `preemptive period ${period}`);
  // A never yields: it gets the CPU from the timer only, and B and C still ran
  check(seen.cycles[0] > 0 && m.word('blinks_b') > 10 && m.word('lines_c') === 8, `preemptive period ${period}: A ${seen.cycles[0]} cycles, B ${m.word('blinks_b')} blinks, C ${m.word('lines_c')} lines`);
  if (period === 1000) console.log(`preemptive sample, period 1000: ${m.cpu.steps} cycles, ${m.word('ticks')} ticks, A counted ${m.word('count_a')}, ${describe(seen)}, stack margins ${margins.tasks}, kernel stack margin ${margins.kernel}`);
}
console.log(`preemptive sample: periods ${PERIODS.join(', ')}; switch cost ${switchCost} cycles`);
// a long run at the shortest period: the 16-bit tick count wraps, sleeps across the wrap still end
{
  const period = switchCost + 40;
  const { problems, m } = preemptSample(preempt, period, 70_000 * period);
  check(problems.length === 0, `preemptive sample, long run: ${problems.slice(0, 4).join('; ')}`);
  const ticks = m.word('ticks');
  check(m.word('blinks_b') > 65536 / 8 && ticks < 10000, `preemptive sample, long run: ticks wrapped to ${ticks}, B blinked ${m.word('blinks_b')} times`);
  check(m.tty === PREEMPT_TTY, `preemptive sample, long run: TTY ${JSON.stringify(m.tty)}`);
  console.log(`preemptive sample, long run: ${m.cpu.steps} cycles, the tick count wrapped (now ${ticks}), B blinked ${m.word('blinks_b')} times`);
}

// ---------- 4. kernels with tasks of the tests
/** n busy tasks that never yield, each counting in busy[i]; optional extra C */
const busyTasks = (n: number, extraMain = '') => `
unsigned stacks[${MAX_TASKS} * STACK_WORDS];
unsigned busy[${MAX_TASKS}], busy_hi[${MAX_TASKS}];
${Array.from({ length: n }, (_, i) => `void t${i}(void) { for (;;) if (++busy[${i}] == 0) busy_hi[${i}]++; }`).join('\n')}
int main(void) {
${Array.from({ length: n }, (_, i) => `    task_create((unsigned)t${i}, stacks + ${i} * STACK_WORDS);`).join('\n')}
    ${extraMain}
    kernel_start();
    while (live > 0) ;
    __di();
    return switches;
}
`;

// fairness: 2, 3 and 4 busy tasks at several periods
for (const n of [2, 3, 4]) {
  const b = build(LDS16_PREEMPT_KERNEL_C + busyTasks(n), LDS16_PREEMPT_ASM_TEXT);
  for (const period of [switchCost + 40, 700, 3000]) {
    const m = new Machine(b, { tick_period: period });
    const s = runPreempt(m, Math.max(2_000_000, 400 * period));
    const hi = m.words('busy_hi', n);
    const counts = m.words('busy', n).map((x, i) => x + 65536 * hi[i]);
    const cyc = s.cycles.slice(0, n);
    const what = `fairness ${n} tasks period ${period}`;
    check(s.problems.length === 0, `${what}: ${s.problems.join('; ')}`);
    check(Math.max(...counts) / Math.min(...counts) <= 1.05 && Math.min(...counts) > 0, `${what}: counts ${counts}`);
    check(Math.max(...cyc) / Math.min(...cyc) <= 1.05, `${what}: cycles ${cyc}`);
    check(s.cycles[IDLE] === 0, `${what}: idle ran ${s.cycles[IDLE]} cycles with tasks ready`);
  }
}

// sleep latency: a task that sleeps n = 1..5 ticks beside k busy tasks wakes no earlier than n ticks and no later
// than n + k: one more tick when the task beside it came in part way into a tick, then the round robin
const SLEEPER = (k: number) => `
unsigned stacks[${MAX_TASKS} * STACK_WORDS];
unsigned busy[${MAX_TASKS}];
unsigned slept[40], asked[40];
int rounds;
${Array.from({ length: k }, (_, i) => `void t${i}(void) { for (;;) busy[${i}]++; }`).join('\n')}
void sleeper(void) {
    unsigned s, before, n;
    while (rounds < 40) {
        n = 1 + rounds % 5;
        s = irq_save();
        before = ticks;
        sleep(n);
        slept[rounds] = ticks - before;
        irq_restore(s);
        asked[rounds] = n;
        rounds++;
    }
    *exit_code = 0x600D;            /* the busy tasks never end: stop the machine here */
}
int main(void) {
    task_create((unsigned)sleeper, stacks + 3 * STACK_WORDS);
${Array.from({ length: k }, (_, i) => `    task_create((unsigned)t${i}, stacks + ${i} * STACK_WORDS);`).join('\n')}
    kernel_start();
    for (;;) ;
}
`;
for (const k of [0, 1, 2, 3]) {
  const b = build(LDS16_PREEMPT_KERNEL_C + SLEEPER(k), LDS16_PREEMPT_ASM_TEXT);
  for (const period of [switchCost + 40, 1000]) {
    const m = new Machine(b, { tick_period: period });
    const s = runPreempt(m, 30_000_000);
    const what = `sleep beside ${k} busy, period ${period}`;
    const slept = m.words('slept', 40);
    const asked = m.words('asked', 40);
    check(m.cpu.halted && m.cpu.exit === 0x600d && s.problems.length === 0, `${what}: ${m.cpu.halted ? s.problems.join('; ') : 'did not finish'}`);
    const bad = slept.map((x, i) => [x, asked[i]]).filter(([x, n]) => x < n || x > n + Math.max(k, 0));
    check(bad.length === 0, `${what}: slept / asked ${JSON.stringify(bad.slice(0, 5))}`);
    if (k === 0) check(slept.every((x, i) => x === asked[i]), `${what}: alone, every sleep exact: ${slept}`);
    if (k === 0) check(s.cycles[IDLE] > 0, `${what}: the idle task ran while the sleeper slept`);
  }
}

// the cooperative kernel: busy tasks that yield, sleeps, the idle task
{
  const COOP_APP = `
unsigned stacks[${MAX_TASKS} * STACK_WORDS];
unsigned work[${MAX_TASKS}], slept[30], asked[30];
int rounds;
void w0(void) { while (work[0] < 2000) { work[0]++; yield(); } }
void w1(void) { while (work[1] < 2000) { work[1]++; yield(); } }
void w2(void) { while (work[2] < 2000) { work[2]++; yield(); } }
void sleeper(void) {
    unsigned before, n;
    while (rounds < 30) {
        n = rounds % 4;
        before = ticks;
        sleep(n);
        slept[rounds] = ticks - before;
        asked[rounds] = n;
        rounds++;
    }
}
int main(void) {
    task_create((unsigned)w0, stacks + 0 * STACK_WORDS);
    task_create((unsigned)w1, stacks + 1 * STACK_WORDS);
    task_create((unsigned)w2, stacks + 2 * STACK_WORDS);
    task_create((unsigned)sleeper, stacks + 3 * STACK_WORDS);
    kernel_start();
    while (live > 0) yield();
    return switches;
}
`;
  const b = build(LDS16_COOP_KERNEL_C + COOP_APP, LDS16_COOP_ASM_TEXT);
  for (const period of [200, 1000]) {
    const m = new Machine(b, { tick_period: period });
    const s = runCoop(m, 30_000_000);
    const what = `cooperative kernel, period ${period}`;
    check(m.cpu.halted && s.problems.length === 0 && m.cpu.exit === m.word('switches'), `${what}: ${m.cpu.halted ? s.problems.join('; ') : 'did not finish'} exit ${m.cpu.exit}`);
    same(m.words('work', 3), [2000, 2000, 2000], `${what}: every worker finished`);
    const slept = m.words('slept', 30);
    const asked = m.words('asked', 30);
    // never early; late by at most a round of the three workers' turns (each a yield and a few instructions)
    const late = 1 + Math.ceil((3 * (s.longest + 30)) / period);
    check(slept.every((x, i) => x >= asked[i] && x <= asked[i] + late), `${what}: slept ${slept} asked ${asked}, at most ${late} late`);
    check(s.cycles[IDLE] > 0, `${what}: the idle task ran after the workers finished`);
  }
}
function same(got: unknown, want: unknown, what: string) {
  check(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

// task slots: a fifth task_create fails; a slot is reused after its task ends; a task creates a task
{
  const APP = `
unsigned stacks[6 * STACK_WORDS];
int ids[8];
unsigned done[8];
void quick(void) { done[0]++; }
void child(void) { done[1]++; sleep(1); done[1]++; }
void spawner(void) {
    sleep(2);
    ids[5] = task_create((unsigned)child, stacks + 4 * STACK_WORDS);   /* quick has ended: its slot is free */
    sleep(3);
    done[2]++;
}
void waiter(void) { sleep(8); done[3]++; }
void waiter2(void) { sleep(9); done[4]++; }
int main(void) {
    ids[0] = task_create((unsigned)quick, stacks + 0 * STACK_WORDS);
    ids[1] = task_create((unsigned)spawner, stacks + 1 * STACK_WORDS);
    ids[2] = task_create((unsigned)waiter, stacks + 2 * STACK_WORDS);
    ids[3] = task_create((unsigned)waiter2, stacks + 3 * STACK_WORDS);
    ids[4] = task_create((unsigned)quick, stacks + 5 * STACK_WORDS);     /* no slot left: -1 */
    kernel_start();
    while (live > 0) ;
    __di();
    return 0x77;
}
`;
  const b = build(LDS16_PREEMPT_KERNEL_C + APP, LDS16_PREEMPT_ASM_TEXT);
  const m = new Machine(b, { tick_period: 600 });
  const s = runPreempt(m, 5_000_000);
  check(m.cpu.halted && m.cpu.exit === 0x77 && s.problems.length === 0, `task slots: halted ${m.cpu.halted} exit ${m.cpu.exit} ${s.problems.join('; ')}`);
  same(m.words('ids', 6).map(signed16), [0, 1, 2, 3, -1, 0], 'task slots: ids');
  same(m.words('done', 5), [1, 2, 1, 1, 1], 'task slots: every task ran to its end');
  check(m.word('live') === 0 && m.words('task_state', 4).every((x) => x === FREE), 'task slots: all free at the end');
  check(s.cycles[IDLE] > 0, 'task slots: idle ran');
}

// a stack overflow stops the machine with PANIC_STACK; an illegal instruction with PANIC_CAUSE
{
  const APP = `
unsigned stacks[2 * STACK_WORDS];
unsigned depth;
unsigned deep(unsigned n) { return n == 0 ? 0 : 1 + deep(n - 1); }
void good(void) { for (;;) ; }
void bad(void) { for (;;) depth = deep(40); }
void ill(void);
void bad2(void) { sleep(2); ill(); }
int main(void) {
    task_create((unsigned)good, stacks + 0 * STACK_WORDS);
#ifdef OVERFLOW
    task_create((unsigned)bad, stacks + 1 * STACK_WORDS);
#else
    task_create((unsigned)bad2, stacks + 1 * STACK_WORDS);
#endif
    kernel_start();
    for (;;) ;
}
`;
  const asm = LDS16_PREEMPT_ASM_TEXT + '\n        .text\n_ill:   .cell 0xe000\n        jr   r6\n';
  for (const [define, code, what] of [['#define OVERFLOW\n', 0xe001, 'stack overflow'], ['', 0xe002, 'illegal instruction']] as const) {
    let b: Built | null = null;
    try {
      b = build(LDS16_PREEMPT_KERNEL_C + define + APP, asm);
    } catch (e) {
      check(false, `${what}: ${e instanceof Error ? e.message : e}`);
    }
    if (!b) continue;
    const m = new Machine(b, { tick_period: 600 });
    runPreempt(m, 2_000_000);
    check(m.cpu.halted && m.cpu.exit === code, `${what}: halted ${m.cpu.halted}, exit 0x${m.cpu.exit.toString(16)} want 0x${code.toString(16)}`);
  }
}

// ---------- 5. mutants: each one must be caught
const replaceOnce = (text: string, from: string, to: string) => {
  if (!text.includes(from)) throw new Error(`mutant: "${from}" not found`);
  return text.replace(from, to);
};
const MUTANTS: [string, () => string[]][] = [
  ['preemptive: r3 not saved', () => {
    const asm = replaceOnce(LDS16_PREEMPT_ASM_TEXT, 'sw   r3, 2(r7)', 'nop');
    return preemptSample(build(LDS16_PREEMPT_C_TEXT, asm), 1000, 600_000).problems;
  }],
  ['preemptive: r6 not restored', () => {
    const asm = replaceOnce(LDS16_PREEMPT_ASM_TEXT, 'lw   r6, 5(r7)', 'nop');
    return preemptSample(build(LDS16_PREEMPT_C_TEXT, asm), 1000, 600_000).problems;
  }],
  ['preemptive: EPC not per task', () => {
    const asm = replaceOnce(LDS16_PREEMPT_ASM_TEXT, 'mtc  epc, r1', 'nop');
    return preemptSample(build(LDS16_PREEMPT_C_TEXT, asm), 1000, 600_000).problems;
  }],
  ['preemptive: STATUS not per task', () => {
    const asm = replaceOnce(LDS16_PREEMPT_ASM_TEXT, 'mtc  status, r1', 'nop');
    return preemptSample(build(LDS16_PREEMPT_C_TEXT, asm), 1000, 600_000).problems;
  }],
  ['preemptive: schedule() on the task stack', () => {
    const asm = replaceOnce(LDS16_PREEMPT_ASM_TEXT, 'la   r7, kstack_top', 'nop');
    const r = preemptSample(build(LDS16_PREEMPT_C_TEXT, asm), 1000, 600_000);
    return [...r.problems, ...(r.m.margin(r.m.kstack) === KSTACK_WORDS ? ['kernel stack unused'] : [])];
  }],
  ['preemptive: OUT read-modify-write without the lock', () => {
    const c = replaceOnce(LDS16_PREEMPT_C_TEXT, 'unsigned s = irq_save();\n    *out = (*out & ~mask) | value;\n    irq_restore(s);', '*out = (*out & ~mask) | value;');
    const p: string[] = [];
    for (const period of [301, 503, 1009]) p.push(...preemptSample(build(c, LDS16_PREEMPT_ASM_TEXT), period, 3_000_000).problems);
    return p;
  }],
  ['preemptive: sleep without interrupts off', () => {
    // a tick between "wake = ticks + n" and the trap can leave the task asleep a tick longer, or wake it at once
    const sl = build(replaceOnce(LDS16_PREEMPT_KERNEL_C, 'void sleep(unsigned n) {\n    unsigned s = irq_save();', 'void sleep(unsigned n) {\n    unsigned s = __mfc(1);') + SLEEPER(0).replace('s = irq_save();\n        before', 's = __mfc(1);\n        before'), LDS16_PREEMPT_ASM_TEXT);
    const p: string[] = [];
    for (const period of [switchCost + 40, switchCost + 41, switchCost + 43]) {
      const m = new Machine(sl, { tick_period: period });
      p.push(...runPreempt(m, 30_000_000).problems);
      const slept = m.words('slept', 40);
      const asked = m.words('asked', 40);
      if (!slept.every((x, i) => x === asked[i])) p.push(`slept ${slept}`);
    }
    return p;
  }],
  ['cooperative: r5 not saved', () => {
    const asm = replaceOnce(LDS16_COOP_ASM_TEXT, 'lw   r5, 0(r7)', 'nop');
    return coopSample(build(LDS16_COOP_C_TEXT, asm), 500).problems;
  }],
  ['cooperative: switch to the wrong frame', () => {
    const asm = replaceOnce(LDS16_COOP_ASM_TEXT, 'mov  r7, r1           ; the switch', 'addi r7, r1, 1        ; the switch');
    return coopSample(build(LDS16_COOP_C_TEXT, asm), 500).problems;
  }],
];
let caught = 0;
for (const [what, run] of MUTANTS) {
  let p: string[];
  try {
    p = run();
  } catch (e) {
    p = [`threw: ${e instanceof Error ? e.message : e}`];
  }
  check(p.length > 0, `mutant "${what}" not caught`);
  if (p.length) caught++;
  if (verbose) console.log(`  mutant "${what}": ${p[0] ?? 'not caught'}`);
}
console.log(`mutants: ${caught} of ${MUTANTS.length} caught`);

// ---------- 6. the window's samples
{
  same(OWN_ISA_SAMPLES.map((x) => x.id), ['lds16', 'timer', 'coopKernel', 'preemptKernel'], 'the samples');
  for (const sample of OWN_ISA_SAMPLES) {
    const p = ownIsaSampleProject(sample);
    const b = buildOwnIsa(p);
    check(b.ok && b.source === sample.source, `sample ${sample.id} builds as ${sample.source}: ${JSON.stringify(b.diagnostics.slice(0, 2))}`);
    check(loadedOwnIsaSample(p)?.id === sample.id && !ownIsaIsUserWork(p) && ownIsaSample(sample.id) === sample, `sample ${sample.id} is recognised`);
    check(loadedOwnIsaSample({ ...p, tab: 'isa', codeLabel: 'ROM' })?.id === sample.id, `sample ${sample.id}: the tab and the targets do not count`);
    const edited = ownIsaReducer(p, { type: 'edit', tab: sample.tab, text: p[sample.tab] + '\n' });
    check(loadedOwnIsaSample(edited) === undefined && ownIsaIsUserWork(edited), `sample ${sample.id} edited is the user's work`);
    for (const [lang, l] of [['en', en], ['tr', tr]] as const) {
      const names = (l as unknown as { samples: Record<string, { name?: string; description?: string }> }).samples[sample.id];
      check(!!names?.name && !!names.description, `sample ${sample.id}: name and description in ${lang}`);
    }
  }
  // another source on a sample's texts is no sample, but not the user's own work either
  const other = { ...ownIsaSampleProject(OWN_ISA_SAMPLES[2]), source: 'c' as const };
  check(loadedOwnIsaSample(other) === undefined && !ownIsaIsUserWork(other), 'a sample with another source');
  check(loadedOwnIsaSample(sampleOwnIsaProject())?.id === 'lds16', 'the default project is the LDS-16 sample');
  check(ownIsaSample('nosuch') === undefined, 'an unknown sample');
  const keys = (o: unknown, at = ''): string[] => (o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, `${at}${k}.`)) : [at]);
  same(keys(en.samples).length, keys(tr.samples).length, 'samples: the same keys in en and tr');
}

console.log(`kernel: ${failures ? `${failures} FAILURE(S)` : 'ok'}, ${checks} checks in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exitCode = failures ? 1 : 0;
