// Tracing and profiling (src/trace, v4 §3.5): C programs built with the bundled clang (target t-m) run on
// Rv32imCore over the profile-T reference bus with a TraceSession as the core's observer.
// - programs/hot.c: the flat profile ranks hot_mul > warm_sum > cold_xor, with the expected self counts' order of
//   magnitude, and hot_mul's mix shows mul / div; the template's pc sampler (PcSampler) gives the same ranking.
// - tests/rv32i-c/programs/timer.c: the trap log holds 3 machine timer interrupts then 1 software interrupt, in
//   mcycle order, each epc in main; the heuristic timeline has 4 handler spans.
// - programs/tasks.c: the TRACE register (0xF000_0034) gives task spans "task 0/1/2" in round-robin order and a mark.
// - the Chrome trace JSON parses and has the required fields; the text trace has its format; the ring drops the
//   oldest records past its capacity; a core without an observer runs as before.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { RefBus, RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';
import { causeEnglish, classOf } from '../../src/trace/classify';
import { PcProfile, PcSampler, flatProfile, type FunctionProfile } from '../../src/trace/profile';
import { InstructionTrace, formatTrace } from '../../src/trace/ring';
import { FunctionMap } from '../../src/trace/symbols';
import { TraceSession, rv32imTraceSource } from '../../src/trace/session';
import { TRACE_REGISTER, traceWord, TraceEvent, type ChromeTraceEvent } from '../../src/trace/timeline';

const root = resolve(process.argv[2] ?? '.');
const toolchain = join(root, 'toolchain', 'rv32i');
const here = join(root, 'tests', 'trace', 'programs');

interface CompilerModule {
  readBuild(dir: string): unknown;
  buildArgs(build: unknown, o: { toolchainDir: string; sources: string[]; optimization?: string; output: string; target?: string }): string[];
  findClang(o: { settings?: { toolPaths?: { clang?: string } } }): { exe: string | null } | null;
}
const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs')) as CompilerModule;
const build = cc.readBuild(toolchain);

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}

function findClang(): string | null {
  const env = process.env.LDS_CLANG;
  const found = cc.findClang({ settings: env ? { toolPaths: { clang: resolve(env) } } : {} });
  return found?.exe ?? null;
}

function compile(clang: string, source: string, dir: string, opt = '-O2'): ProgramImage {
  const out = join(dir, source.replace(/\W/g, '_') + '.elf');
  const args = cc.buildArgs(build, { toolchainDir: toolchain, sources: [source], optimization: opt, output: out, target: 't-m' });
  const r = spawnSync(clang, args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`compile ${source} failed:\n${r.stdout}${r.stderr}`);
  return programFromElf(readElf(new Uint8Array(readFileSync(out)), { machine: EM_RISCV, littleEndian: true }));
}

function machine(p: ProgramImage): { core: Rv32imCore; bus: RefBus } {
  const rom = new Uint8Array(RV32I_ROM_BYTES);
  const ram = new Uint8Array(RV32I_RAM_BYTES);
  for (const ch of p.chunks) {
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ram.set(ch.data, ch.address - RV32I_RAM_BASE);
    else rom.set(ch.data, ch.address);
  }
  const bus = new RefBus(rom, ram);
  const core = new Rv32imCore(bus);
  core.reset(p.entry);
  core.toggleRun();
  return { core, bus };
}

const MAX = 5_000_000;

function runToExit(core: Rv32imCore, bus: RefBus, each?: () => void): number {
  let n = 0;
  while (!bus.exited && core.runState === 'running' && n < MAX) {
    core.tick();
    n++;
    each?.();
  }
  return n;
}

/** The Chrome trace-event format's rules this export must meet */
function validateChrome(json: string): string[] {
  const errors: string[] = [];
  let doc: { traceEvents?: unknown; displayTimeUnit?: unknown };
  try {
    doc = JSON.parse(json);
  } catch (e) {
    return [`does not parse: ${String(e)}`];
  }
  if (!Array.isArray(doc.traceEvents)) return ['no traceEvents array'];
  const depth = new Map<number, number>();
  for (const [i, ev] of (doc.traceEvents as ChromeTraceEvent[]).entries()) {
    const at = `event ${i} ${JSON.stringify(ev).slice(0, 80)}`;
    if (typeof ev.name !== 'string') errors.push(`${at}: name`);
    if (!['X', 'B', 'E', 'i', 'M'].includes(ev.ph)) errors.push(`${at}: ph`);
    if (typeof ev.ts !== 'number' || !Number.isFinite(ev.ts) || ev.ts < 0) errors.push(`${at}: ts`);
    if (!Number.isInteger(ev.pid) || !Number.isInteger(ev.tid)) errors.push(`${at}: pid / tid`);
    if (ev.ph === 'X' && (typeof ev.dur !== 'number' || ev.dur < 0)) errors.push(`${at}: dur`);
    if (ev.ph === 'i' && ev.s !== undefined && !['t', 'p', 'g'].includes(ev.s)) errors.push(`${at}: s`);
    if (ev.ph === 'B') depth.set(ev.tid, (depth.get(ev.tid) ?? 0) + 1);
    if (ev.ph === 'E') {
      const d = (depth.get(ev.tid) ?? 0) - 1;
      if (d < 0) errors.push(`${at}: E without B`);
      depth.set(ev.tid, d);
    }
  }
  for (const [tid, d] of depth) if (d !== 0) errors.push(`tid ${tid}: ${d} B without E`);
  if (doc.displayTimeUnit !== undefined && doc.displayTimeUnit !== 'ns' && doc.displayTimeUnit !== 'ms') errors.push('displayTimeUnit');
  return errors;
}

const rank = (rows: FunctionProfile[], names: string[]) => names.map((n) => rows.findIndex((r) => r.name === n));

// ---- without clang: the pure parts ----

function unitChecks(): void {
  // the ring: capacity, order, drops
  const t = new InstructionTrace(4);
  for (let i = 0; i < 6; i++) t.addInstruction(i, 0x100 + 4 * i, 0x00000013, -1, 0);
  t.addTrap(6, 0x80000007, 0x118, 0, 99);
  const r = t.records();
  check(t.size === 4 && t.dropped === 3 && r[0].index === 3 && r[3].kind === 'trap', 'ring keeps the last records, oldest first', JSON.stringify(r));
  const text = formatTrace(t, null);
  const lines = text.trimEnd().split('\n');
  const want = [
    '# LDS instruction trace',
    '# records: 4 (oldest first), dropped: 3',
    '#      index  pc          word        instruction                           result',
    '           3  0x0000010c  0x00000013  nop',
    '           4  0x00000110  0x00000013  nop',
    '           5  0x00000114  0x00000013  nop',
    '           6  trap        mcause 0x80000007 (machine timer interrupt)  epc 0x00000118  tval 0x00000000  mcycle 99',
  ];
  check(JSON.stringify(lines) === JSON.stringify(want), 'text trace format', `got:\n${lines.join('\n')}\nwant:\n${want.join('\n')}`);
  // rd value: addi a0, zero, 10 (0x00a00513)
  const t2 = new InstructionTrace(2);
  t2.addInstruction(0, 0, 0x00a00513, 10, 10);
  check(/  li\s+a0, 10\s+a0 = 0x0000000a$/.test(formatTrace(t2, null).trimEnd().split('\n').pop()!), 'text trace shows the register written');
  // classes and causes
  check(classOf(0x02b50533) === 'muldiv' && classOf(0x00b50533) === 'alu' && classOf(0x0000a503) === 'load' && classOf(0x30200073) === 'system' && classOf(0x34202573) === 'csr', 'instruction classes');
  check(causeEnglish(0x80000007) === 'machine timer interrupt' && causeEnglish(11) === 'environment call from M-mode' && causeEnglish(0x8000001f) === 'unknown cause', 'cause names');
  // functions: a symbol in a data section is no function; a pc past the code section is in none
  const f = new FunctionMap(
    [
      { name: 'b', address: 0x20 },
      { name: 'a', address: 0x0 },
      { name: '$x', address: 0x0 },
      { name: 'buf', address: 0x10000000 },
    ],
    [
      { name: '.text', start: 0, size: 0x40, executable: true },
      { name: '.bss', start: 0x10000000, size: 0x100, executable: false },
    ],
  );
  check(f.list.length === 2 && f.nameOf(0x1c) === 'a' && f.describe(0x24) === 'b+0x4' && f.nameOf(0x40) === undefined && f.nameOf(0x10000000) === undefined, 'function lookup');
  // profile: array range and far pcs
  const p = new PcProfile({ start: 0, end: 0x40 });
  p.add(0x20, 0x13);
  p.add(0x20, 0x13);
  p.add(0x80000000, 0x13);
  const rows = flatProfile(p, f);
  check(p.total === 3 && p.countAt(0x20) === 2 && rows[0].name === 'b' && rows[0].self === 2 && rows[1].name === null && Math.abs(rows[0].percent - 66.667) < 0.01, 'flat profile from array and map counts', JSON.stringify(rows));
  check(traceWord(TraceEvent.taskSwitch, 5) === 0x01000005 && TRACE_REGISTER === 0xf0000034, 'TRACE word layout');
}

function clangChecks(clang: string, dir: string): void {
  // ---- hot.c: the profile ----
  const hot = compile(clang, join(here, 'hot.c'), dir);
  {
    const { core, bus } = machine(hot);
    const session = new TraceSession(rv32imTraceSource(core));
    session.setProgram(hot);
    session.start();
    const n = runToExit(core, bus);
    session.stop();
    const rows = session.flatProfile();
    const [a, b, c] = rank(rows, ['hot_mul', 'warm_sum', 'cold_xor']);
    check(bus.exited && bus.exit === 0, `hot.c runs to EXIT 0 (${n} instructions)`);
    check(session.instructions === Number(core.csr.instret) && session.profile.total === session.instructions, 'every retired instruction observed', `${session.instructions} vs ${core.csr.instret}`);
    check(a === 0 && b === 1 && c === 2, 'profile ranks hot_mul > warm_sum > cold_xor first', rows.slice(0, 5).map((r) => `${r.name} ${r.self}`).join(', '));
    const self = (i: number) => rows[i]?.self ?? 0;
    check(self(a) > 3 * self(b) && self(b) > 5 * self(c), 'self counts in the expected ratio (4000 : 1000 : 100 steps)', `${self(a)} ${self(b)} ${self(c)}`);
    check(rows[a].mix.muldiv >= 5 * 4000, 'hot_mul mix has its multiplications', JSON.stringify(rows[a].mix));
    check(Math.abs(rows.reduce((s, r) => s + r.percent, 0) - 100) < 1e-6, 'shares add up to 100 %');
    const prof = session.textProfile('hot.c');
    check(/^\s+\d+\s+\d+\.\d\d\s+0x[0-9a-f]{8}\s+hot_mul\s+.*muldiv/m.test(prof), 'text profile lists hot_mul with its mix', prof.split('\n').slice(0, 8).join('\n'));
    const text = session.textTrace();
    check(text.includes('<hot_mul>:') || text.includes('<main>:'), 'text trace labels the functions');
    check(session.trace.size === Math.min(session.trace.capacity, session.instructions), 'trace ring filled to its capacity');

    // the template's pc sampler: the debugger reads the pc after each clock level (twice per instruction)
    const m2 = machine(hot);
    const sampled = new PcProfile();
    const sampler = new PcSampler(sampled, (pc) => {
      let w = 0;
      for (let i = 0; i < 4; i++) w |= m2.bus.rom[pc + i] << (8 * i);
      return w >>> 0;
    });
    sampler.feed(m2.core.pc);
    runToExit(m2.core, m2.bus, () => {
      sampler.feed(m2.core.pc);
      sampler.feed(m2.core.pc);
    });
    const srows = flatProfile(sampled, FunctionMap.of(hot));
    const [sa, sb, sc] = rank(srows, ['hot_mul', 'warm_sum', 'cold_xor']);
    check(sa === 0 && sb === 1 && sc === 2, 'pc sampler (template) ranks the same', srows.slice(0, 4).map((r) => `${r.name} ${r.self}`).join(', '));
    const diff = Math.abs(srows[sa].self - self(a)) / self(a);
    check(diff < 0.01, 'pc sampler self count of hot_mul within 1 % of the observer', `${srows[sa].self} vs ${self(a)}`);

    // without an observer the core runs the same program to the same end
    const m3 = machine(hot);
    const n3 = runToExit(m3.core, m3.bus);
    check(n3 === n && m3.bus.out === bus.out && m3.core.observer === null, 'the core without an observer gives the same run');

    // speed with the observer set, for information
    const time = (observe: boolean) => {
      const m = machine(hot);
      if (observe) {
        const s = new TraceSession(rv32imTraceSource(m.core));
        s.setProgram(hot);
        s.start();
      }
      const t0 = performance.now();
      const k = runToExit(m.core, m.bus);
      return k / ((performance.now() - t0) * 1000);
    };
    time(false);
    console.log(`     speed: ${time(false).toFixed(1)} MIPS without the observer, ${time(true).toFixed(1)} MIPS while recording`);
  }

  // ---- timer.c: the trap log and the heuristic timeline ----
  const timer = compile(clang, join(root, 'tests', 'rv32i-c', 'programs', 'timer.c'), dir);
  {
    const { core, bus } = machine(timer);
    const session = new TraceSession(rv32imTraceSource(core));
    session.setProgram(timer);
    session.start();
    runToExit(core, bus);
    const causes = session.traps.map((t) => t.cause >>> 0);
    check(bus.exited && bus.exit === 0, 'timer.c runs to EXIT 0');
    check(JSON.stringify(causes) === JSON.stringify([0x80000007, 0x80000007, 0x80000007, 0x80000003]), 'trap log: 3 timer interrupts, then a software interrupt', causes.map((c) => c.toString(16)).join(' '));
    const cycles = session.traps.map((t) => t.cycle);
    check(cycles.every((c, i) => i === 0 || c > cycles[i - 1]), 'trap log in mcycle order', cycles.join(' '));
    // MTIMECMP is armed 500 cycles apart: the first three interrupts come about 500 cycles apart
    const gaps = cycles.slice(1, 3).map((c, i) => c - cycles[i]);
    check(gaps.every((g) => g >= 480 && g <= 700), 'timer interrupts about 500 cycles apart', gaps.join(' '));
    const fns = FunctionMap.of(timer);
    check(session.traps.every((t) => fns.nameOf(t.epc) === 'main'), 'each epc lies in main', session.traps.map((t) => fns.describe(t.epc)).join(' '));
    const chrome = session.chromeJson({ name: 'timer.c' });
    const errors = validateChrome(chrome);
    check(errors.length === 0, 'timer.c Chrome JSON is valid', errors.slice(0, 5).join('\n'));
    const evs = JSON.parse(chrome).traceEvents as ChromeTraceEvent[];
    const isr = evs.filter((e) => e.ph === 'B' && e.cat === 'isr');
    check(isr.length === 4 && isr[0].name === 'machine timer interrupt' && isr[3].name === 'machine software interrupt', 'heuristic timeline: 4 handler spans', JSON.stringify(isr.map((e) => e.name)));
    const tasks = evs.filter((e) => e.ph === 'X' && e.cat === 'task');
    check(tasks.length >= 1 && tasks.every((e) => e.name === 'main' || e.name === '_start' || e.name.startsWith('0x') || fns.list.some((f) => f.name === e.name)), 'heuristic tasks named by function', JSON.stringify(tasks.map((e) => e.name)));
    const text = session.textTrace();
    check(/^\s+\d+  trap        mcause 0x80000003 \(machine software interrupt\)  epc 0x[0-9a-f]{8}  tval 0x00000000  mcycle \d+$/m.test(text), 'text trace has the trap lines');
  }

  // ---- tasks.c: the TRACE register ----
  const tasks = compile(clang, join(here, 'tasks.c'), dir);
  {
    const { core, bus } = machine(tasks);
    const session = new TraceSession(rv32imTraceSource(core));
    session.setProgram(tasks);
    session.start();
    runToExit(core, bus);
    check(bus.exited && bus.exit === 0, 'tasks.c runs to EXIT 0');
    check(session.timeline.registerSeen && session.timeline.events.filter((e) => e.kind === 'task').length === 12, 'TRACE register: 12 task switches seen', String(session.timeline.events.length));
    const json = session.chromeJson({ hz: 20000, name: 'tasks.c' });
    const errors = validateChrome(json);
    check(errors.length === 0, 'tasks.c Chrome JSON is valid', errors.slice(0, 5).join('\n'));
    const doc = JSON.parse(json) as { traceEvents: ChromeTraceEvent[]; otherData: Record<string, unknown> };
    const spans = doc.traceEvents.filter((e) => e.ph === 'X' && e.cat === 'task');
    check(spans.map((e) => e.name).join(',') === Array.from({ length: 4 }, () => 'task 0,task 1,task 2').join(','), 'task spans in round-robin order', spans.map((e) => e.name).join(','));
    const d = (id: number) => spans.filter((e) => e.name === `task ${id}`).reduce((s, e) => s + e.dur!, 0);
    check(d(0) > 2 * d(1) && d(1) > d(2), 'task 0 runs longest (300 : 100 : 50 steps)', `${d(0)} ${d(1)} ${d(2)}`);
    check(spans.every((e, i) => i === 0 || Math.abs(spans[i - 1].ts + spans[i - 1].dur! - e.ts) < 1e-6), 'task spans follow each other without gaps');
    // 20 kHz: one cycle = 50 µs
    check(spans.length > 0 && Math.abs(spans[0].dur! / 50 - Math.round(spans[0].dur! / 50)) < 1e-6, 'time axis in µs at the given clock');
    const mark = doc.traceEvents.find((e) => e.ph === 'i' && e.cat === 'mark');
    check(mark?.args?.value === 0x1234 && doc.otherData.tasks === 'trace register', 'mark event and source noted');
    const names = doc.traceEvents.filter((e) => e.ph === 'M').map((e) => e.args?.name);
    check(names.includes('tasks.c') && names.includes('Tasks'), 'process and track names');
  }
}

unitChecks();
const clang = findClang();
if (!clang) console.log('SKIP: no clang found (the C program checks need it; set LDS_CLANG)');
else {
  const dir = mkdtempSync(join(tmpdir(), 'lds-trace-'));
  try {
    clangChecks(clang, dir);
  } catch (e) {
    check(false, 'C program checks', e instanceof Error ? (e.stack ?? e.message) : String(e));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} passed`);
process.exitCode = failed ? 1 : 0;
