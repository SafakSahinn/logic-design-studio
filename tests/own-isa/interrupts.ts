// 6.x step S5 check of the C compiler's interrupt support on the LDS-16 instruction-level model (Lds16Cpu):
//   1. a timer handler (`__interrupt`) counts ticks while main computes (calls, recursion, expressions that use and
//      spill every temp, runtime division, TTY output). For every gap g = 1..60 main instructions between two
//      interrupts (the handler restarts the period) and four phases, and for a free-running timer, main's TTY,
//      exit code and results equal the run without interrupts; every register and the PC are the same after
//      `eret` as when the interrupt was taken; the handler's tick count equals the interrupts the model took (and,
//      free-running, the timer's wraps); its own computation is right,
//   2. `__trap()` round trips with the handler reading CAUSE, EPC and STATUS; __mfc / __mtc on every machine
//      register, `__ei()` / `__di()`, a handler's address as a value (`__mtc(3, h)`, `(unsigned)h`, `&h`, a global
//      initializer); a handler on a mapping without "addi",
//   3. the C + assembly build: C calls assembly routines, assembly calls C and uses a C global, C reads assembly
//      data (`extern`), an assembly timer handler set from C; diagnostics placed in the right tab and line,
//   4. every new compile diagnostic (key, line, column),
//   5. the project model's new source "cAsm" (reducer, save and load, older projects).
// usage (by run.mjs): node interrupts.js
import { assembleOwn, type OwnAsmResult } from '../../src/ownIsa/asm';
import { buildOwnIsa, compileIsaText, type PlacedDiagnostic } from '../../src/ownIsa/build';
import { compileC } from '../../src/ownIsa/c/compile';
import { parseMapping, type CMapping } from '../../src/ownIsa/c/mapping';
import { ownIsaReducer, parseOwnIsaProject, sampleOwnIsaProject, serializeOwnIsaProject, type OwnIsaProject } from '../../src/ownIsa/model';
import { Lds16Cpu } from '../../src/ownIsa/sample/cpu';
import { LDS16_CAUSE, LDS16_MMIO } from '../../src/ownIsa/sample/memoryMap';
import { LDS16_ISA_TEXT, LDS16_MAPPING_TEXT } from '../../src/ownIsa/sample/texts';

let failures = 0;
let checks = 0;
const check = (ok: boolean, what: string) => {
  checks++;
  if (!ok) {
    failures++;
    if (failures <= 30) console.log('  FAIL ' + what);
  }
};
const eq = (got: unknown, want: unknown, what: string) => check(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
const started = Date.now();

const model = (() => {
  const r = compileIsaText(LDS16_ISA_TEXT);
  if ('diagnostic' in r) throw new Error(`ISA: ${JSON.stringify(r.diagnostic)}`);
  return r.model;
})();
const mappingOf = (text: string): CMapping => {
  const m = parseMapping(text, model);
  if (!m.mapping) throw new Error(`mapping: ${JSON.stringify(m.problems)}`);
  return m.mapping;
};
const mapping = mappingOf(LDS16_MAPPING_TEXT);
/** The LDS-16 mapping changed by f (on its JSON object) */
const mappingWith = (f: (raw: Record<string, unknown> & { ops: Record<string, unknown> }) => void): string => {
  const raw = JSON.parse(LDS16_MAPPING_TEXT);
  f(raw);
  return JSON.stringify(raw, null, 2);
};

function buildC(source: string, m: CMapping = mapping): OwnAsmResult {
  const c = compileC(source, m, model);
  if (!c.ok) throw new Error(`compile: ${JSON.stringify(c.diagnostics)}`);
  const asm = assembleOwn(c.asm, model, { textBase: 0, dataBase: 0 });
  if (!asm.ok) {
    const lines = c.asm.split('\n');
    throw new Error(`assemble: ${asm.diagnostics.slice(0, 3).map((d) => `${d.line + 1}: ${lines[d.line]?.trim()} ${d.key}`).join('; ')}`);
  }
  return asm;
}

const load = (asm: OwnAsmResult, globals: Record<string, number> = {}): Lds16Cpu => {
  const cpu = new Lds16Cpu();
  for (const c of asm.chunks) (c.section === 'text' ? cpu.imem : cpu.dmem).set(c.units, c.address);
  for (const [name, v] of Object.entries(globals)) cpu.dmem[asm.symbols.get(`_${name}`)!] = v;
  return cpu;
};
const word = (cpu: Lds16Cpu, asm: OwnAsmResult, name: string, i = 0) => cpu.dmem[asm.symbols.get(`_${name}`)! + i];
const isEret = (w: number) => w >>> 12 === 12 && (w & 7) === 0;
const isTrap = (w: number) => w >>> 12 === 12 && (w & 7) === 3;

interface Trace {
  /** Interrupts taken (the timer's) */
  taken: number;
  /** Main instructions between an eret and the next interrupt (the last stretch, up to the halt, left out) */
  gaps: number[];
  /** Times the timer wrapped */
  wraps: number;
  /** Most cycles from taking an interrupt to its eret, both included */
  longest: number;
  /** Registers or PC that differed after an eret from when its interrupt or trap was taken */
  clobbered: string[];
}

/** Runs to the halt, checking that every interrupt and trap gives back every register and the PC */
function run(cpu: Lds16Cpu, maxSteps = 20_000_000): Trace {
  const t: Trace = { taken: 0, gaps: [], wraps: 0, longest: 0, clobbered: [] };
  let saved: { regs: number[]; pc: number; at: number } | null = null;
  let gap = -1;
  while (!cpu.halted && cpu.steps < maxSteps) {
    const irq = cpu.irq;
    const pc = cpu.pc;
    const w = cpu.imem[pc & 0xfff];
    const before = cpu.timerCount;
    const period = cpu.timerPeriod;
    if (irq || isTrap(w)) {
      if (saved) t.clobbered.push(`nested entry at step ${cpu.steps}`);
      saved = { regs: [...cpu.regs], pc: irq ? pc : pc + 1, at: cpu.steps };
      if (irq) {
        t.taken++;
        if (gap >= 0) t.gaps.push(gap);
      }
      gap = -1;
    }
    cpu.step();
    if (period !== 0 && cpu.timerPeriod === period && before + 1 === period && cpu.timerCount === 0) t.wraps++;
    if (irq) continue;
    if (saved && isEret(w)) {
      t.longest = Math.max(t.longest, cpu.steps - saved.at);
      if (cpu.pc !== saved.pc) t.clobbered.push(`pc 0x${cpu.pc.toString(16)} want 0x${saved.pc.toString(16)}`);
      for (let r = 1; r < 8; r++) if (cpu.regs[r] !== saved.regs[r]) t.clobbered.push(`r${r} = ${cpu.regs[r]} want ${saved.regs[r]} (entered at pc 0x${saved.pc.toString(16)})`);
      saved = null;
      gap = 0;
    } else if (!saved && gap >= 0) gap++;
  }
  if (!cpu.halted) throw new Error(`did not halt after ${maxSteps} steps (pc 0x${cpu.pc.toString(16)})`);
  return t;
}

const tty = (cpu: Lds16Cpu) => String.fromCharCode(...cpu.tty);

// ---------- 1. a timer handler beside a busy main
const WORKLOAD = `
#define tty ((volatile int *)TTY)
#define timer_period ((volatile int *)TIMER_PERIOD)
#define timer_ctrl ((volatile int *)TIMER_CTRL)

unsigned period;        /* set by the test: 0 runs without the timer */
int restart;            /* 1: the handler restarts the period, so main runs a fixed stretch between interrupts */
int phase;              /* idle loops before the timer starts */
volatile unsigned ticks;
unsigned hsum;
int bad;
int res[16];
int arr[8] = { 7, -3, 12, 0, 5, -9, 4, 1 };

void putc(int c) { *tty = c; }
void print_num(unsigned n) {
    char d[6];
    int i = 0;
    do { d[i++] = '0' + n % 10; n = n / 10; } while (n != 0);
    while (i > 0) putc(d[--i]);
}
int fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
int gcd(int a, int b) { return b == 0 ? a : gcd(b, a % b); }
int mix(int a, int b, int c, int d) {
    return (a + b) - ((c ^ d) + ((a - d) ^ ((b + c) - (a ^ (d + (b | (c & a)))))));
}
void sort(int *a, int n) {
    int i, j, t;
    for (i = 0; i < n; i++)
        for (j = n - 1; j > i; j--)
            if (a[j] < a[j - 1]) { t = a[j]; a[j] = a[j - 1]; a[j - 1] = t; }
}

unsigned hdepth(unsigned n) { return n == 0 ? 1 : 1 + hdepth(n - 1); }
unsigned hmix(unsigned a, unsigned b) { return (a ^ b) + (a - (b ^ 5)) + hdepth(a & 3); }

__interrupt void on_timer(void) {
    unsigned k = ticks;
    if (__mfc(2) != 1) bad = bad + 1;       /* CAUSE: the timer */
    if (__mfc(1) != 2) bad = bad + 1;       /* STATUS: IE = 0, PIE = 1 */
    hsum = hsum + hmix(k, 3);
    ticks = k + 1;
    if (restart) *timer_period = period;    /* the period restarts near the return... */
    *timer_ctrl = 3;                        /* ...then pending is cleared (a wrap before the restart is dropped) */
}

int main(void) {
    int i, s = 0;
    __mtc(3, on_timer);
    for (i = 0; i < phase; i++) ;
    if (period) {
        *timer_period = period;
        *timer_ctrl = 1;
        __ei();
    }
    for (i = 0; i < 6; i++) res[i] = mix(i, 3 * i - 7, arr[i], fib(i + 2)) + (i - (s ^ (i + (s - (i | s)))));
    res[6] = fib(9);
    res[7] = gcd(1071, 462) + gcd(-24, 18);
    sort(arr, 8);
    for (i = 0; i < 8; i++) { s = s * 3 + arr[i]; res[8 + i % 8] += arr[i] * (i + 1); }
    print_num(res[6]);
    putc(' ');
    print_num((unsigned)s);
    putc(10);
    __di();
    return (s ^ res[0]) & 0x7fff;
}
`;

const work = buildC(WORKLOAD);
const resOf = (cpu: Lds16Cpu) => [...cpu.dmem.subarray(work.symbols.get('_res')!, work.symbols.get('_res')! + 16)];
const reference = (() => {
  const cpu = load(work, { period: 0 });
  const t = run(cpu);
  return { tty: tty(cpu), exit: cpu.exit, res: resOf(cpu), steps: cpu.steps, taken: t.taken };
})();
check(reference.taken === 0 && reference.tty === '34 ' + String((((((((((7 * 0 + -9) * 3 - 3) * 3 + 0) * 3 + 1) * 3 + 4) * 3 + 5) * 3 + 7) * 3 + 12) & 0xffff)) + '\n', `reference run: ${JSON.stringify(reference)}`);

/** What the handler adds to hsum for ticks k = 0 .. n - 1 (16-bit unsigned) */
const handlerSum = (n: number) => {
  let s = 0;
  for (let k = 0; k < n; k++) s = (s + (k ^ 3) + ((k - (3 ^ 5)) & 0xffff) + (k & 3) + 1) & 0xffff;
  return s;
};

// With the period restarted by the handler's second-last store, the cycles from that store to the eret take part
// of the period; the listing gives them (straight-line code), so period = tail + g leaves main exactly g
// instructions.
const handlerTail = (() => {
  const code = work.chunks.find((c) => c.section === 'text')!;
  const start = work.symbols.get('_on_timer')!;
  let eret = start;
  while (!isEret(code.units[eret - code.address])) eret++;
  const rows = work.listing.filter((r) => r.section === 'text' && r.disasm && r.address < eret).sort((a, b) => a.address - b.address);
  const store = [...rows].reverse().filter((r) => r.disasm!.startsWith('sw'))[1];
  return eret - store.address;
})();

const MAX_GAP = 60;
const PHASES = [0, 1, 2, 3];
let runs = 0;
let interrupts = 0;
let longest = 0;
const compare = (cpu: Lds16Cpu, t: Trace, what: string) => {
  runs++;
  interrupts += t.taken;
  longest = Math.max(longest, t.longest);
  check(t.clobbered.length === 0, `${what}: ${t.clobbered.slice(0, 3).join('; ')}`);
  check(tty(cpu) === reference.tty, `${what}: TTY ${JSON.stringify(tty(cpu))} want ${JSON.stringify(reference.tty)}`);
  check(cpu.exit === reference.exit, `${what}: exit ${cpu.exit} want ${reference.exit}`);
  eq(resOf(cpu), reference.res, `${what}: results`);
  check(word(cpu, work, 'ticks') === t.taken && t.taken > 0, `${what}: ticks ${word(cpu, work, 'ticks')}, interrupts taken ${t.taken}`);
  check(word(cpu, work, 'hsum') === handlerSum(t.taken), `${what}: handler sum ${word(cpu, work, 'hsum')} want ${handlerSum(t.taken)}`);
  check(word(cpu, work, 'bad') === 0, `${what}: CAUSE / STATUS wrong ${word(cpu, work, 'bad')} time(s) in the handler`);
};

for (let g = 1; g <= MAX_GAP; g++) {
  for (const phase of PHASES) {
    const what = `restart gap ${g} phase ${phase}`;
    try {
      const cpu = load(work, { period: handlerTail + g, restart: 1, phase });
      const t = run(cpu);
      compare(cpu, t, what);
      check(t.gaps.length > 0 && t.gaps.every((x) => x === g), `${what}: main ran ${JSON.stringify([...new Set(t.gaps)])} instructions between interrupts`);
    } catch (e) {
      check(false, `${what}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
// free-running: the handler only clears pending; with a period longer than the handler, one handler per wrap
const freeBase = longest + 1;
for (let g = 1; g <= MAX_GAP; g += 3) {
  const what = `free period ${freeBase + g}`;
  try {
    const cpu = load(work, { period: freeBase + g, restart: 0, phase: g % 4 });
    const t = run(cpu);
    compare(cpu, t, what);
    check(t.wraps === t.taken + cpu.timerPending, `${what}: ${t.wraps} wraps, ${t.taken} interrupts, pending ${cpu.timerPending} at the end`);
  } catch (e) {
    check(false, `${what}: ${e instanceof Error ? e.message : e}`);
  }
}
console.log(`timer: ${runs} runs, ${interrupts} interrupts, reference ${reference.steps} steps, handler tail ${handlerTail}, longest handler ${longest} cycles`);

// ---------- 2. traps, machine registers, handler addresses
const TRAPS = `
unsigned causes[4], epcs[4], status[4];
int n;
unsigned at_init = (unsigned)on_trap;
unsigned at_init2 = (unsigned)&on_trap;
unsigned r[16];

__interrupt void on_trap(void);

int main(void) {
    __mtc(3, on_trap);
    __trap();
    __ei();
    __trap();
    r[0] = __mfc(1);                 /* IE back after the eret, PIE kept: 3 */
    __di();
    r[1] = __mfc(1);                 /* PIE only: 2 */
    r[2] = __mfc(3);                 /* IVEC */
    r[3] = (unsigned)on_trap;
    r[4] = __mfc(2);                 /* CAUSE of the last trap: 2 */
    __mtc(2, 7);                     /* CAUSE is read only */
    r[5] = __mfc(2);
    __mtc(0, 0x1234);
    r[6] = __mfc(0);
    __mtc(1, 3);                     /* IE and PIE */
    r[7] = __mfc(1);
    __mtc(1, 0);
    r[8] = __mfc(1);
    __mtc(5, 99);                    /* c4..c7 read 0 */
    r[9] = __mfc(5) + __mfc(4) + __mfc(6) + __mfc(7);
    r[10] = at_init;
    r[11] = at_init2;
    __mtc(3, (unsigned)&on_trap + 0);
    r[12] = __mfc(3);
    return n;
}

__interrupt void on_trap(void) {
    causes[n] = __mfc(2);
    epcs[n] = __mfc(0);
    status[n] = __mfc(1);
    n++;
}
`;
try {
  const asm = buildC(TRAPS);
  const cpu = load(asm);
  const t = run(cpu);
  const code = asm.chunks.find((c) => c.section === 'text')!;
  const traps = code.units.map((w, i) => (isTrap(w) ? code.address + i : -1)).filter((a) => a >= 0);
  const h = asm.symbols.get('_on_trap')!;
  eq(cpu.exit, 2, 'two traps taken');
  eq([word(cpu, asm, 'causes', 0), word(cpu, asm, 'causes', 1)], [LDS16_CAUSE.TRAP, LDS16_CAUSE.TRAP], 'trap CAUSE');
  eq([word(cpu, asm, 'epcs', 0), word(cpu, asm, 'epcs', 1)], traps.map((a) => a + 1), 'trap EPC = the address after trap');
  eq([word(cpu, asm, 'status', 0), word(cpu, asm, 'status', 1)], [0, 2], 'STATUS in the handler: PIE = the IE before the trap');
  eq(Array.from({ length: 13 }, (_, i) => word(cpu, asm, 'r', i)), [3, 2, h, h, 2, 2, 0x1234, 3, 0, 0, h, h, h], 'machine registers through __mfc / __mtc');
  check(t.clobbered.length === 0, `trap round trip keeps the registers: ${t.clobbered.join('; ')}`);
} catch (e) {
  check(false, `traps: ${e instanceof Error ? e.message : e}`);
}
// a handler on a mapping without "addi" moves sp through the scratch register (the other epilogue order)
try {
  const noAddi = mappingOf(mappingWith((m) => delete m.ops.addi));
  const asm = buildC('int n;\n__interrupt void on_trap(void) { n = n + __mfc(2); }\nint main(void) { __mtc(3, on_trap); __trap(); __trap(); return n; }', noAddi);
  const cpu = load(asm);
  const t = run(cpu);
  eq(cpu.exit, 4, 'handler without addi: two traps');
  check(t.clobbered.length === 0, `handler without addi keeps the registers: ${t.clobbered.join('; ')}`);
} catch (e) {
  check(false, `handler without addi: ${e instanceof Error ? e.message : e}`);
}

// ---------- 3. C + assembly
const ASM_TAB = `; assembly beside the C program: arguments are on the stack (sp + 0 is the first), the result in r1
        .text
_add3:  lw   r1, 0(r7)          ; int add3(int a, int b, int c)
        lw   r2, 1(r7)
        add  r1, r1, r2
        lw   r2, 2(r7)
        add  r1, r1, r2
        jr   r6

_twice_sq:                      ; int twice_sq(int x): 2 * square(x), counted in the C global calls
        addi r7, r7, -1
        sw   r6, 0(r7)
        lw   r1, 1(r7)
        addi r7, r7, -1
        sw   r1, 0(r7)
        jal  _square
        addi r7, r7, 1
        add  r1, r1, r1
        la   r2, _calls
        lw   r3, 0(r2)
        addi r3, r3, 1
        sw   r3, 0(r2)
        lw   r6, 0(r7)
        addi r7, r7, 1
        jr   r6

_asm_isr:                       ; a timer handler in assembly: counts in the C global asm_ticks
        addi r7, r7, -2
        sw   r1, 0(r7)
        sw   r2, 1(r7)
        la   r1, _asm_ticks
        lw   r2, 0(r1)
        addi r2, r2, 1
        sw   r2, 0(r1)
        li   r1, 0xff06
        ldi  r2, 3
        sw   r2, 0(r1)
        lw   r1, 0(r7)
        lw   r2, 1(r7)
        addi r7, r7, 2
        eret

        .data
_table: .cell 5, 6, 7
`;
const C_TAB = `int add3(int a, int b, int c);
int twice_sq(int x);
void asm_isr(void);
extern int table[3];
int calls;
volatile int asm_ticks;
unsigned period;

int square(int x) { return x * x; }
int fib(int n) { return n < 2 ? n : fib(n - 1) + fib(n - 2); }

int main(void) {
    int r;
    __mtc(3, asm_isr);
    if (period) {
        *(volatile int *)TIMER_PERIOD = period;
        *(volatile int *)TIMER_CTRL = 1;
        __ei();
    }
    r = add3(1, 2, 3) * 100 + twice_sq(table[2]) + fib(8);
    __di();
    return r + calls;
}
`;
const project = (over: Partial<OwnIsaProject>): OwnIsaProject => ({
  ...sampleOwnIsaProject(),
  isa: LDS16_ISA_TEXT,
  mapping: LDS16_MAPPING_TEXT,
  asm: ASM_TAB,
  c: C_TAB,
  source: 'cAsm',
  ...over,
});
{
  const b = buildOwnIsa(project({}));
  check(b.ok, `C + assembly builds: ${JSON.stringify(b.diagnostics.slice(0, 3))}`);
  if (b.ok && b.asm) {
    const asm = b.asm;
    check(asm.symbols.has('_add3') && asm.symbols.has('_main') && asm.symbols.has('_table'), 'one symbol table for both');
    check(b.generated !== null && !b.generated.includes('_add3:'), 'generated shows the C part only');
    const ref = load(asm);
    run(ref);
    eq(ref.exit, 600 + 98 + 21 + 1, 'C calls assembly, assembly calls C and touches a C global, C reads assembly data');
    for (const p of [37, 41, 64]) {
      const cpu = load(asm, { period: p });
      const t = run(cpu);
      eq(cpu.exit, ref.exit, `C + assembly with the assembly timer handler, period ${p}`);
      check(word(cpu, asm, 'asm_ticks') === t.taken && t.taken > 0 && t.clobbered.length === 0, `assembly handler period ${p}: ${word(cpu, asm, 'asm_ticks')} ticks, ${t.taken} taken, ${t.clobbered.join('; ')}`);
    }
  }
  // the same texts built as C only: the assembly routines are missing
  const conly = buildOwnIsa(project({ source: 'c' }));
  const d = conly.diagnostics[0];
  check(!conly.ok && d?.place === 'c' && d.key === 'c.error.undefinedFunction', `C only: ${JSON.stringify(d)}`);
}

// diagnostics of a C + assembly build land in the tab they belong to, at the tab's own line
const lineOf = (text: string, needle: string) => text.split('\n').findIndex((l) => l.includes(needle));
const placed: [string, Partial<OwnIsaProject>, Pick<PlacedDiagnostic, 'place' | 'key' | 'col'>, (b: ReturnType<typeof buildOwnIsa>, over: Partial<OwnIsaProject>) => number][] = [
  ['unknown instruction in the assembly tab', { asm: ASM_TAB.replace('add  r1, r1, r2\n        jr   r6', 'add  r1, r1, r2\n        jrx  r6') }, { place: 'asm', key: 'asm.error.unknownInstruction', col: 8 }, (_, o) => lineOf(o.asm!, 'jrx')],
  ['an assembly label C also defines', { asm: ASM_TAB + '_square: halt\n' }, { place: 'asm', key: 'asm.error.duplicateLabel', col: 0 }, (_, o) => lineOf(o.asm!, '_square: halt')],
  ['an undefined C symbol in the assembly', { asm: ASM_TAB.replace('la   r2, _calls', 'la   r2, _nosuch') }, { place: 'asm', key: 'asm.error.unknownSymbol', col: 17 }, (_, o) => lineOf(o.asm!, '_nosuch')],
  ['C calls a routine the assembly lacks', { asm: ASM_TAB.replace(/_add3/g, '_add4') }, { place: 'c', key: 'c.error.undefinedFunction', col: 8 }, () => lineOf(C_TAB, 'r = add3')],
  ['an op template the ISA lacks, in the generated part', { mapping: mappingWith((m) => (m.ops.ei = 'eix')) }, { place: 'generated', key: 'asm.error.unknownInstruction', col: 4 }, (b) => lineOf(b.generated ?? '', 'eix')],
  ['a bad interrupt section', { mapping: mappingWith((m) => (m.interrupt = 5)) }, { place: 'mapping', key: 'mapping.error.interrupt', col: 2 }, (_, o) => lineOf(o.mapping!, '"interrupt"')],
  ['a placeholder in the interrupt lines', { mapping: mappingWith((m) => (m.interrupt = { enter: ['sw {a}, 0(r7)'], leave: [] })) }, { place: 'mapping', key: 'mapping.error.placeholder', col: 2 }, (_, o) => lineOf(o.mapping!, '"interrupt"')],
];
for (const [what, over, want, lineFn] of placed) {
  const b = buildOwnIsa(project(over));
  const d = b.diagnostics.find((x) => x.key === want.key);
  const line = lineFn(b, over);
  check(!b.ok && !!d && line >= 0 && d.place === want.place && d.line === line && d.col === want.col, `${what}: ${JSON.stringify(b.diagnostics.slice(0, 2))} want ${JSON.stringify({ ...want, line })}`);
}

// ---------- 4. compile errors: key, line, column (0-based)
const H = '__interrupt void h(void) { }\n';
const ERRORS: [string, string, number, number, CMapping?][] = [
  ['__interrupt int h(void) { return 0; }\nint main(void) { return 0; }', 'interruptReturn', 0, 16],
  ['__interrupt void h(int a) { }\nint main(void) { return 0; }', 'interruptParams', 0, 17],
  ['__interrupt int x;\nint main(void) { return 0; }', 'interruptNotFunction', 0, 0],
  ['int main(void) {\n  __interrupt int y;\n  return 0;\n}', 'interruptNotFunction', 1, 2],
  ['int main(void) { return (__interrupt int)1; }', 'interruptNotFunction', 0, 25],
  [H + 'int main(void) {\n  h();\n  return 0;\n}', 'interruptCalled', 2, 2],
  ['void h(void);\n' + H + 'int main(void) { return 0; }', 'conflictingTypes', 1, 17],
  ['int main(void) { return __mfc(8); }', 'machineRegister', 0, 30],
  ['int main(void) { int x = 1; return __mfc(x); }', 'machineRegister', 0, 41],
  ['int main(void) { __mtc(-1, 0); return 0; }', 'machineRegister', 0, 23],
  ['int main(void) { __mtc(1); return 0; }', 'argCount', 0, 17],
  ['int main(void) { __ei(1); return 0; }', 'argCount', 0, 17],
  ['int main(void) { return __di(); }', 'voidValue', 0, 24],
  [H + 'int main(void) { return *h; }', 'derefFunction', 1, 24],
  [H + 'int main(void) { h = 0; return 0; }', 'functionAsValue', 1, 17],
  ['int f(void);\nint main(void) { return (int)f; }', 'undefinedFunction', 1, 29],
  ['int main(void) { __ei(); return 0; }', 'missingOp', 0, 17, mappingOf(mappingWith((m) => delete m.ops.ei))],
  ['int main(void) { return __mfc(1); }', 'missingOp', 0, 24, mappingOf(mappingWith((m) => delete m.ops.mfc))],
  [H + 'int main(void) { return 0; }', 'missingOp', 0, 17, mappingOf(mappingWith((m) => delete m.ops.iret))],
  [H + 'int main(void) { return 0; }', 'missingInterrupt', 0, 17, mappingOf(mappingWith((m) => delete m.interrupt))],
  [H + 'int main(void) { return 0; }', 'interruptStack', 0, 17, mappingOf(mappingWith((m) => (m.ops.store = { asm: 'sw {b}, {imm}({a})', imm: [-3, 31] })))],
];
let errorsChecked = 0;
for (const [source, key, line, col, m] of ERRORS) {
  const r = compileC(source, m ?? mapping, model);
  const d = r.diagnostics[0];
  errorsChecked++;
  if (r.ok || !d) check(false, `error "${key}": compiled`);
  else check(d.key === `c.error.${key}` && d.line === line && d.col === col, `error "${key}": got ${d.key} at ${d.line}:${d.col}, want ${line}:${col} ${JSON.stringify(d.args)}`);
}
// a program without interrupts needs none of the new mapping parts
{
  const bare = mappingOf(mappingWith((m) => {
    delete m.interrupt;
    for (const k of ['iret', 'ei', 'di', 'trap', 'mfc', 'mtc']) delete m.ops[k];
  }));
  check(compileC('int main(void) { return 3; }', bare, model).ok, 'a mapping without the 6.x parts compiles a program without interrupts');
}
console.log(`errors: ${errorsChecked} checked, ${placed.length} placed build diagnostics`);

// ---------- 5. the project model's source
{
  const p = sampleOwnIsaProject();
  const both = ownIsaReducer(p, { type: 'source', source: 'cAsm' });
  eq(both.source, 'cAsm', 'reducer takes cAsm');
  eq(parseOwnIsaProject(serializeOwnIsaProject(both))?.source, 'cAsm', 'cAsm survives save and load');
  eq(parseOwnIsaProject({ ...serializeOwnIsaProject(p), source: 'asm' })?.source, 'asm', 'an older project with asm');
  eq(parseOwnIsaProject({ ...serializeOwnIsaProject(p), source: 'c' })?.source, 'c', 'an older project with c');
  eq(parseOwnIsaProject({ ...serializeOwnIsaProject(p), source: 'both' })?.source, p.source, 'an unknown source takes the default');
  check(ownIsaReducer(p, { type: 'source', source: 'x' as 'c' }) === p, 'reducer refuses an unknown source');
  check(mapping.interrupt !== null && mapping.ops.iret !== undefined && mapping.ops.mfc?.lines[0] === 'mfc {d}, c{imm}', 'the LDS-16 mapping has the 6.x parts');
  check(LDS16_MMIO.TIMER_CTRL === 0xff06 && mapping.defines.TIMER_CTRL === '0xFF06' && mapping.defines.TIMER_PERIOD === '0xFF04', 'timer defines match the memory map');
}

console.log(`interrupts: ${failures ? `${failures} FAILURE(S)` : 'ok'}, ${checks} checks in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exitCode = failures ? 1 : 0;
