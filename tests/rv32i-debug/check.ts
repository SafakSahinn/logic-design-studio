// The RV32I debugger's model and run control (v2.0 step C-5) on the template circuit, against Rv32imCore.
// A C program is compiled the app's way and loaded with its symbols; a breakpoint on a symbol must stop the circuit at
// the same instruction as the core's breakpoint, hit after hit, with the same PC, registers, cycle count and RAM.
// The instruction step must match the core's step. Also: the target found by labels and by roles, the symbol table,
// the listing, and the cost of watching the PC.
// usage (by run.mjs): node check.mjs <repo root>
import '../fast-diff/det';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createClockRunner, setKernelRuns, simulateCircuit, type ClockRunner } from '../../src/utils/circuitEngine';
import { deleteCustomSubcircuit, getSubcircuitDefinition, installMissingPresetSubcircuits, registerSubcircuit } from '../../src/utils/subcircuitManager';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { rv32iTemplate } from '../../src/presets/rv32i/template';
import { RV32I_PRIV_LABELS, buildRv32iPrivTemplate, rv32iPrivTemplate } from '../../src/presets/rv32i/privTemplate';
import { rv32iGatePrivTemplate } from '../../src/presets/rv32i/gatePrivTemplate';
import { assemble } from '../../src/soc/asm/assembler';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { isRv32iReset, rv32iImageFromElf, withRv32iImage, type Rv32iMemoryImage } from '../../src/rv32iProgram/load';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { disassembleWord } from '../../src/soc/rv32im/disasm';
import { RefBus, RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';
import { rv32iSkeleton as skeleton } from '../../src/presets/rv32i/skeleton';
import { debuggable, findDebugTarget, findPcProbe, registerOf, withDebugRole, type DebugTarget } from '../../src/rv32iDebug/target';
import { memWord, probeWord, readSnapshot } from '../../src/rv32iDebug/read';
import { SymbolTable, listing } from '../../src/rv32iDebug/symbols';
import { stepInstruction, watchPc, type BreakWatch } from '../../src/rv32iDebug/run';
import { MAX_SAVED_BREAKPOINTS, parseBreakpoints, serializeBreakpoints } from '../../src/rv32iDebug/saved';
import { TemplateProfiler, imemProgram } from '../../src/rv32iDebug/profile';
import { findTrapProbes, listReader } from '../../src/rv32iDebug/traps';

type C = CircuitComponentInstance;
interface Compiler {
  probe(): Promise<{ available: boolean }>;
  compile(req: { runId: string; files: Record<string, string>; optimization: string }): Promise<{ ok: boolean; elf?: Uint8Array; log: string; error?: { message: string } }>;
}

const FAST = { timing: 'fast' } as const;
/** Real time in ms (the det shim freezes performance.now) */
const now = () => Number(process.hrtime.bigint()) / 1e6;
const root = resolve(process.argv[2] ?? '.');
const hex = (n: number | null) => (n === null ? 'null' : '0x' + (n >>> 0).toString(16).padStart(8, '0'));
let passed = 0;
const failures: string[] = [];
function check(name: string, ok: boolean, detail = '') {
  if (ok) passed++;
  else failures.push(`${name}${detail ? ': ' + detail : ''}`);
}

function bytesOf(pages: Rv32iMemoryImage['rom'], bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  for (let w = 0; w < bytes / 4; w++) view.setUint32(4 * w, pages[String(Math.floor(w / MEM_PAGE_SIZE))]?.[w % MEM_PAGE_SIZE] ?? 0, true);
  return out;
}

function reset(components: readonly C[], wires: CircuitWire[]) {
  const press = (comps: readonly C[], on: boolean) => comps.map((c) => (isRv32iReset(c) ? { ...c, state: { ...c.state, on } } : c));
  const down = simulateCircuit(press(components, true), wires, undefined, FAST);
  return simulateCircuit(press(down.components, false), down.wires, undefined, FAST);
}

/** Runs as the canvas loop does (tick, run on a level change, PC read) until a breakpoint hit or `maxRuns` runs */
function runToBreak(runner: ClockRunner, watch: BreakWatch, last: number | null | undefined, maxRuns: number): { hit: boolean; last: number | null | undefined; runs: number } {
  let runs = 0;
  while (runs < maxRuns) {
    const t = runner.tick();
    if (!t.levelChanged) continue;
    runner.run();
    runs++;
    const w = watchPc(runner, watch, last);
    last = w.pc;
    if (w.hit) return { hit: true, last, runs };
  }
  return { hit: false, last, runs };
}

/** The core run to its next breakpoint (or the end); returns the instructions it executed */
function coreToBreak(core: Rv32imCore, bus: RefBus, max: number): number {
  let n = 0;
  if (core.runState !== 'running') core.toggleRun();
  while (n < max && !bus.exited) {
    if (!core.tick()) break;
    n++;
  }
  return n;
}

function compare(label: string, comps: readonly C[], t: DebugTarget, core: Rv32imCore, bus: RefBus, instructions: number) {
  const snap = readSnapshot(comps, t);
  check(`${label}: PC`, snap.pc === core.pc >>> 0, `${hex(snap.pc)} want ${hex(core.pc)}`);
  const bad = snap.regs.findIndex((v, i) => v !== core.read(i) >>> 0);
  check(`${label}: registers`, bad < 0, bad < 0 ? '' : `x${bad} ${hex(snap.regs[bad])} want ${hex(core.read(bad))}`);
  check(`${label}: cycles`, snap.cycles === instructions, `${snap.cycles} want ${instructions}`);
  const dmem = comps.find((c) => c.id === t.dmem);
  let ramBad = -1;
  for (let w = 0; w < RV32I_RAM_BYTES / 4 && ramBad < 0; w++) {
    const want = bus.ram[4 * w] | (bus.ram[4 * w + 1] << 8) | (bus.ram[4 * w + 2] << 16) | (bus.ram[4 * w + 3] << 24);
    if (memWord(dmem, w) !== want >>> 0) ramBad = w;
  }
  check(`${label}: RAM`, ramBad < 0, `word ${ramBad}`);
}

const { createRv32iCompiler } = createRequire(join(root, 'package.json'))('./electron/rv32iCompiler.cjs') as { createRv32iCompiler(o: object): Compiler };
const clang = process.env.LDS_CLANG;
const compiler = createRv32iCompiler({ readSettings: () => (clang ? { toolPaths: { clang: resolve(clang) } } : {}) });

const t0 = rv32iTemplate();
setKernelRuns(true);

// ---- 0. no library: the stored IC library lost (its localStorage key gone), the template's chips still on the
// canvas. The PC is found from the PCU part's own output pins; the presets give the ICs back, and the circuit then
// steps and profiles as with the library ----
{
  t0.subcircuits.forEach((d) => deleteCustomSubcircuit(d.id));
  check('no library: the template ICs are unknown', t0.subcircuits.every((d) => !getSubcircuitDefinition(d.id)));
  const pcuPart = t0.components.find((c) => c.id === 'rv_pcu');
  const pcIdx = pcuPart ? pcuPart.outputs.findIndex((p) => p.name === 'PC') : -1;
  const t = findDebugTarget(t0.components);
  check('no library: PC found on PCU from its pins', pcIdx >= 0 && t.pc?.id === 'rv_pcu' && t.pc.idx === pcIdx, JSON.stringify(t.pc));
  check('no library: findPcProbe agrees', findPcProbe(t0.components)?.id === 'rv_pcu' && findPcProbe(t0.components)?.idx === pcIdx);
  check('no library: debuggable', debuggable(t));
  const added = installMissingPresetSubcircuits([t0.components], [{}, { subcircuits: t0.subcircuits }]);
  check('no library: the presets give the ICs back', added === t0.subcircuits.length && t0.subcircuits.every((d) => !!getSubcircuitDefinition(d.id)), `${added} of ${t0.subcircuits.length}`);
  check('no library: nothing more to add', installMissingPresetSubcircuits([t0.components], [{ subcircuits: t0.subcircuits }]) === 0);
  const start = reset(t0.components, t0.wires);
  const runner = createClockRunner();
  runner.resume(start.components, start.wires, FAST);
  // (without a PC found the rest still runs, on the PCU's first output, so the checks above report it)
  const pcProbe = t.pc ?? { id: 'rv_pcu', idx: 0 };
  const pc0 = probeWord(start.components, pcProbe);
  const st = stepInstruction(runner, pcProbe, pc0);
  check('no library: a step runs one instruction', pc0 === 0 && st.pc === 4, `${hex(pc0)} -> ${hex(st.pc)}`);
  const prof = new TemplateProfiler();
  prof.setMemory(start.components.find((c) => c.id === t.imem));
  prof.session.start();
  prof.feed(st.pc);
  for (let levels = 0; levels < 20; ) {
    if (!runner.tick().levelChanged) continue;
    runner.run();
    levels++;
    prof.feed(runner.outputWord(pcProbe.id, pcProbe.idx));
  }
  const cycles = runner.outputWord(t.cycles!, 0);
  check('no library: the profile counts the instructions run', cycles !== null && cycles > 1 && prof.session.instructions === cycles - 1, `${prof.session.instructions} vs CYCLES ${cycles}`);
  prof.session.stop();
}
t0.subcircuits.forEach(registerSubcircuit);

// ---- 1. the target by labels ----
{
  const t = findDebugTarget(reset(t0.components, t0.wires).components);
  check('template: PC found on PCU', t.pc?.id === 'rv_pcu' && t.pc.idx === 0, JSON.stringify(t.pc));
  check('template: IMEM and DMEM', t.imem === 'rv_imem' && t.dmem === 'rv_dmem', `${t.imem} ${t.dmem}`);
  check('template: TTY and CYCLES', t.tty === 'rv_tty' && t.cycles === 'rv_cycles', `${t.tty} ${t.cycles}`);
  const unbound = t.regs.slice(1).filter((r) => !r).length;
  check('template: 31 registers bound inside REGS', unbound === 0 && t.regs[5]?.id === 'rv_regs' && !!t.regs[5].inner, `${unbound} unbound`);
  check('template: debuggable', debuggable(t));
  check('registerOf', registerOf('x5') === 5 && registerOf('t0') === 5 && registerOf('fp') === 8 && registerOf('zero') === -1 && registerOf('x32') === -1 && registerOf('PC') === -1);
  // a role wins over a label, and moves from part to part
  const withRole = withDebugRole(t0.components, 'rv_out', 'pc');
  check('role: pc on OUT wins', findDebugTarget(withRole).pc?.id === 'rv_out');
  const moved = withDebugRole(withRole, 'rv_exit', 'pc');
  check('role: one part per role', moved.find((c) => c.id === 'rv_out')?.state.debugRole === undefined && findDebugTarget(moved).pc?.id === 'rv_exit');
  check('role: cleared', findDebugTarget(withDebugRole(moved, 'rv_exit', null)).pc?.id === 'rv_pcu');
  const reg = findDebugTarget(withDebugRole(t0.components, 'rv_out', 'x7'));
  check('role: register on a top-level part', reg.regs[7]?.id === 'rv_out' && !reg.regs[7].inner);
}

// ---- 1b. the build-it-yourself skeleton: the PC is its CPU's iAddr ----
{
  const sk = skeleton();
  sk.subcircuits.forEach(registerSubcircuit);
  const t = findDebugTarget(sk.components);
  const cpu = sk.components.find((c) => c.label === 'CPU' && c.type === 'subcircuit');
  check('skeleton: PC on the CPU IC iAddr', !!cpu && t.pc?.id === cpu.id && findPcProbe(sk.components)?.id === cpu.id, JSON.stringify(t.pc));
  check('skeleton: IMEM and DMEM', t.imem !== null && t.dmem !== null, `${t.imem} ${t.dmem}`);
}

// ---- 1c. the privileged template: the PC is PCU's fetch PC, so a breakpoint on an interrupt handler stops ----
{
  const src = `
_start:
  lui s0, 0xF0000
  la t0, handler
  csrw mtvec, t0
  li t1, 60
  sw t1, 40(s0)              # MTIMECMP = 60
  sw zero, 44(s0)
  li t1, 0x80
  csrw mie, t1
  csrsi mstatus, 8
loop:
  addi a0, a0, 1
  j loop
handler:
  addi a1, a1, 1
  li t1, -1
  sw t1, 44(s0)              # no more timer interrupts
  mret
`;
  const asm = assemble(src, rv32imAssembler);
  if (!asm.ok || !asm.image) throw new Error('priv: assembly failed');
  const rom = new Uint8Array(RV32I_ROM_BYTES);
  for (const ch of asm.image.chunks) rom.set(ch.data, ch.address);
  const romWords = Array.from({ length: 64 }, (_, i) => (rom[4 * i] | (rom[4 * i + 1] << 8) | (rom[4 * i + 2] << 16) | (rom[4 * i + 3] << 24)) >>> 0);
  const handler = asm.image.symbols.find((x) => x.name === 'handler')!.address >>> 0;
  const pt = rv32iPrivTemplate(romWords, []);
  pt.subcircuits.forEach(registerSubcircuit);
  const start = reset(pt.components, pt.wires);
  const t = findDebugTarget(start.components);
  const pcuDef = pt.subcircuits.find((d) => d.ports.some((p) => p.name === 'FPC' && p.type === 'output'));
  const fpcIdx = pcuDef ? pcuDef.ports.filter((p) => p.type === 'output').findIndex((p) => p.name === 'FPC') : -1;
  check('priv: PC on the PCU fetch PC', t.pc?.id === 'rv_pcu' && t.pc.idx === fpcIdx && fpcIdx > 0 && findPcProbe(start.components)?.idx === fpcIdx, JSON.stringify(t.pc));
  const bus = new RefBus(rom, new Uint8Array(RV32I_RAM_BYTES));
  const core = new Rv32imCore(bus);
  core.breakpoints.add(handler);
  const runner = createClockRunner();
  runner.resume(start.components, start.wires, FAST);
  const r = runToBreak(runner, { pc: t.pc!, breakpoints: new Set([handler]) }, probeWord(start.components, t.pc), 1000);
  const n = coreToBreak(core, bus, 1000);
  check('priv: the circuit stops on the handler entered by the timer', r.hit && r.last === handler, `${r.hit} ${hex(r.last ?? null)}`);
  check('priv: the core stops there too, after the entry', core.runState === 'breakpoint' && core.pc >>> 0 === handler, `${core.runState} ${hex(core.pc)}`);
  const at = runner.hand();
  compare('priv: at the handler', at.components, t, core, bus, n);
  // a step from there runs the handler's first instruction on both
  runner.resume(at.components, at.wires, FAST);
  const st = stepInstruction(runner, t.pc!, handler);
  core.step();
  const after = runner.hand();
  check('priv: step into the handler', st.pc === handler + 4 && core.pc >>> 0 === handler + 4 && readSnapshot(after.components, t).regs[11] === 1, `${hex(st.pc)} ${hex(core.pc)}`);
  compare('priv: after the step', after.components, t, core, bus, n + 1);

  // the profiler: the PC sampled after every run, as the canvas loop feeds it; an instruction counts once it ran
  const prof = new TemplateProfiler();
  prof.setMemory(start.components.find((c) => c.id === t.imem));
  prof.setTrapUnit(findTrapProbes(start.components));
  prof.session.setProgram(imemProgram(asm.image.symbols));
  check('profile: not recording, nothing fed', (prof.feed(0), prof.session.instructions === 0 && !prof.running));
  prof.session.start();
  const pr = createClockRunner();
  pr.resume(start.components, start.wires, FAST);
  prof.feed(probeWord(start.components, t.pc), listReader(start.components));
  let levels = 0;
  while (levels < 400) {
    if (!pr.tick().levelChanged) continue;
    pr.run();
    levels++;
    prof.feed(pr.outputWord(t.pc!.id, t.pc!.idx), pr);
  }
  const cycles = pr.outputWord(at.components.find((c) => c.id === t.cycles)!.id, 0);
  const rows = prof.session.flatProfile();
  const self = (name: string) => rows.find((r) => r.name === name)?.self ?? 0;
  check('profile: one count per instruction run (= CYCLES)', prof.session.instructions === cycles && prof.session.profile.total === cycles, `${prof.session.instructions} vs ${cycles}`);
  check('profile: the handler ran its 4 instructions once', self('handler') === 4, JSON.stringify(rows.map((r) => [r.name, r.self])));
  check('profile: loop is the hottest', rows[0]?.name === 'loop' && self('loop') > 100);
  check('profile: the mret seen by the timeline', prof.session.timeline.events.some((e) => e.kind === 'mret'));
  check('profile: the timer interrupt logged once, before the handler', prof.session.traps.length === 1 && prof.session.traps[0].cause === 0x80000007 && prof.session.trace.records(1000).find((x) => x.kind === 'trap')?.index === prof.session.traps[0].index, JSON.stringify(prof.session.traps));
  prof.session.stop();
  prof.feed(0x40);
  check('profile: stopped, nothing more', prof.session.instructions === cycles);
}

// ---- 1c2. traps in the profile: the privileged template's trap unit (TRAP; AFAULT with the ROM data port) gives the
// profiler each exception and interrupt with the shape Rv32imCore reports them in; the plain template has none ----
{
  const words = (src: string) => {
    const asm = assemble(src, rv32imAssembler);
    if (!asm.ok || !asm.image) throw new Error('traps: assembly failed');
    const rom = new Uint8Array(RV32I_ROM_BYTES);
    for (const ch of asm.image.chunks) rom.set(ch.data, ch.address);
    const n = asm.image.chunks.reduce((m, ch) => Math.max(m, ch.address + ch.data.length), 0) >>> 2;
    return { image: asm.image, rom, words: Array.from({ length: n + 1 }, (_, i) => (rom[4 * i] | (rom[4 * i + 1] << 8) | (rom[4 * i + 2] << 16) | (rom[4 * i + 3] << 24)) >>> 0) };
  };
  const sym = (image: { symbols: { name: string; address: number }[] }, name: string) => image.symbols.find((x) => x.name === name)!.address >>> 0;
  /** Profiles `levels` clock levels as the canvas loop does; `between(level)` may change the circuit before a level */
  const profileRun = (
    components: C[],
    wires: CircuitWire[],
    symbols: Parameters<typeof imemProgram>[0],
    levels: number,
    between?: (level: number, r: ClockRunner) => void,
    made?: (prof: TemplateProfiler, pc: { id: string; idx: number }) => void,
  ) => {
    const start = reset(components, wires);
    const t = findDebugTarget(start.components);
    const prof = new TemplateProfiler();
    prof.setMemory(start.components.find((c) => c.id === t.imem));
    prof.setTrapUnit(findTrapProbes(start.components));
    prof.session.setProgram(imemProgram(symbols));
    prof.session.start();
    made?.(prof, t.pc!);
    const r = createClockRunner();
    r.resume(start.components, start.wires, FAST);
    prof.feed(probeWord(start.components, t.pc), listReader(start.components));
    for (let n = 0; n < levels; ) {
      between?.(n, r);
      if (!r.tick().levelChanged) continue;
      r.run();
      n++;
      prof.feed(r.outputWord(t.pc!.id, t.pc!.idx), r);
    }
    return { prof, cycles: r.outputWord(t.cycles!, 0)!, t };
  };

  // the plain template cannot trap: no trap unit
  const plainStart = reset(t0.components, t0.wires).components;
  const plainProf = new TemplateProfiler();
  plainProf.setTrapUnit(findTrapProbes(plainStart));
  check('traps: the plain template has no trap unit', findTrapProbes(plainStart) === null && !plainProf.trapUnit);

  // exceptions with a handler: ECALL (11), EBREAK (3), an illegal word (2); the handler steps past them (mepc + 4)
  const exc = words(`
_start:
  la t0, handler
  csrw mtvec, t0
e1:
  ecall
e2:
  ebreak
e3:
  .word 0
  li a0, 0
loop:
  addi a0, a0, 1
  j loop
handler:
  csrr t1, mepc
  addi t1, t1, 4
  csrw mepc, t1
  mret
`);
  const want = [
    [11, sym(exc.image, 'e1')],
    [3, sym(exc.image, 'e2')],
    [2, sym(exc.image, 'e3')],
  ];
  // the core's own report: the traps and the instructions retired before each
  const bus = new RefBus(exc.rom, new Uint8Array(RV32I_RAM_BYTES));
  const core = new Rv32imCore(bus);
  const coreTraps: { cause: number; epc: number; index: number }[] = [];
  let coreN = 0;
  core.observer = { instruction: () => void coreN++, trap: (cause, epc) => void coreTraps.push({ cause, epc, index: coreN }) };
  core.toggleRun();
  for (let i = 0; i < 60; i++) core.tick();
  for (const [name, tc] of [
    ['priv', rv32iPrivTemplate(exc.words, [])],
    ['gate priv', rv32iGatePrivTemplate(exc.words, [])],
  ] as const) {
    tc.subcircuits.forEach(registerSubcircuit);
    const { prof, cycles } = profileRun(tc.components, tc.wires, exc.image.symbols, 120);
    const s = prof.session;
    const got = s.traps.map((x) => [x.cause, x.epc]);
    check(`traps (${name}): the trap unit is found`, prof.trapUnit);
    check(`traps (${name}): ECALL, EBREAK and the illegal word logged with cause and epc`, JSON.stringify(got) === JSON.stringify(want), `${JSON.stringify(got)} want ${JSON.stringify(want)}`);
    check(`traps (${name}): as the core reports them (cause, epc, instructions before)`, JSON.stringify(s.traps.map((x) => ({ cause: x.cause, epc: x.epc, index: x.index }))) === JSON.stringify(coreTraps), `${JSON.stringify(s.traps)} vs core ${JSON.stringify(coreTraps)}`);
    check(`traps (${name}): mtval reads 0`, s.traps.every((x) => x.tval === 0));
    check(`traps (${name}): a trapping instruction is not counted, its cycle is (instructions + traps = CYCLES)`, s.instructions + s.traps.length === cycles && s.profile.countAt(sym(exc.image, 'e1')) === 0, `${s.instructions} + ${s.traps.length} vs ${cycles}`);
    check(`traps (${name}): the handler ran once per trap`, s.profile.countAt(sym(exc.image, 'handler')) === 3);
    check(`traps (${name}): the trace and the timeline have them`, s.trace.records(1000).filter((x) => x.kind === 'trap').length === 3 && s.timeline.events.filter((e) => e.kind === 'trap').length === 3);
  }

  // the ROM data port: a store into the ROM is a store access fault (7), from AFAULT
  const sf = words(`
_start:
  la t0, handler
  csrw mtvec, t0
s1:
  sw zero, 0(zero)
loop:
  j loop
handler:
  csrr t1, mepc
  addi t1, t1, 4
  csrw mepc, t1
  mret
`);
  const romPort = buildRv32iPrivTemplate(sf.words, [], undefined, { romDataPort: true });
  romPort.subcircuits.forEach(registerSubcircuit);
  {
    const { prof } = profileRun(romPort.components, romPort.wires, sf.image.symbols, 40);
    const got = prof.session.traps.map((x) => [x.cause, x.epc]);
    check('traps (ROM data port): the store into the ROM logged as a store access fault', JSON.stringify(got) === JSON.stringify([[7, sym(sf.image, 's1')]]), JSON.stringify(got));
  }

  // an external interrupt (the IRQ switch) entered at a rising edge and between the edges (the switch flipped while
  // the clock is high): logged once with its cause and the interrupted instruction, which runs once (after MRET)
  const irq = words(`
_start:
  la t0, handler
  csrw mtvec, t0
  li t1, 0x800
  csrw mie, t1
  csrsi mstatus, 8
loop:
  addi a0, a0, 1
  j loop
handler:
  addi a1, a1, 1
  csrw mie, zero
  mret
`);
  const pt = rv32iPrivTemplate(irq.words, []);
  pt.subcircuits.forEach(registerSubcircuit);
  // (the canvas loop samples the list each batch goes on from: `sampled`; else only the falling edge's run shows a
  // flip made while the clock is high)
  for (const [at, sampled] of [[40, true], [41, true], [41, false]] as const) {
    let prof: TemplateProfiler | null = null;
    let pcProbe: { id: string; idx: number } | null = null;
    const flip = (n: number, r: ClockRunner) => {
      if (n !== at) return;
      const sw = r.hand().components.find((c) => c.label === RV32I_PRIV_LABELS.irq)!;
      if (sw.state.on) return;
      r.setStates([{ id: sw.id, keys: [{ key: 'on', was: sw.state.on, to: true, force: true }] }]);
      r.run();
      if (sampled && prof && pcProbe) prof.feed(r.outputWord(pcProbe.id, pcProbe.idx), r);
    };
    const res = profileRun(pt.components, pt.wires, irq.image.symbols, 120, flip, (p, pc) => {
      prof = p;
      pcProbe = pc;
    });
    const { cycles } = res;
    const s = res.prof.session;
    const loop = sym(irq.image, 'loop');
    const level = `${at % 2 ? 'while the clock is high' : 'while the clock is low'}${sampled ? ', the list sampled' : ''}`;
    check(`traps (IRQ ${level}): one machine external interrupt, epc in the loop`, s.traps.length === 1 && s.traps[0].cause === 0x8000000b && (s.traps[0].epc === loop || s.traps[0].epc === loop + 4), JSON.stringify(s.traps));
    check(`traps (IRQ ${level}): interrupts take no cycle of their own (instructions = CYCLES)`, s.instructions === cycles, `${s.instructions} vs ${cycles}`);
    check(`traps (IRQ ${level}): the handler ran its 3 instructions once`, s.profile.countAt(sym(irq.image, 'handler')) === 1 && s.profile.countAt(sym(irq.image, 'handler') + 8) === 1);
  }
}

// ---- 1d. a fresh runner on handed-out lists: before its first run its PC is the lists' PC (on the compiled kernel
// it read null, a flattened IC's output net being empty until a run), so a step from there runs a whole instruction
// and N levels, a hand-out and M levels on a fresh runner end where N + M levels on one runner do ----
{
  const src = '_start:\n  li a0, 0\nloop:\n  addi a0, a0, 1\n  j loop\n';
  const asm = assemble(src, rv32imAssembler).image!;
  const words: number[] = [];
  for (const ch of asm.chunks) for (let i = 0; i < ch.data.length; i += 4) words[(ch.address + i) >>> 2] = (ch.data[i] | (ch.data[i + 1] << 8) | (ch.data[i + 2] << 16) | (ch.data[i + 3] << 24)) >>> 0;
  for (const [name, tc] of [['template', rv32iTemplate(Array.from(words, (w) => w ?? 0))], ['priv', rv32iPrivTemplate(Array.from(words, (w) => w ?? 0), [])]] as const) {
    tc.subcircuits.forEach(registerSubcircuit);
    const start = reset(tc.components, tc.wires);
    const t = findDebugTarget(start.components);
    const levels = (r: ClockRunner, n: number) => {
      for (let k = 0; k < n; ) {
        if (!r.tick().levelChanged) continue;
        r.run();
        k++;
      }
    };
    const state = (cs: readonly C[]) => `pc ${hex(probeWord(cs, t.pc))} cycles ${probeWord(cs, { id: t.cycles!, idx: 0 })} a0 ${readSnapshot(cs, t).regs[10]}`;
    // N odd: the hand-out is at the clock's high level, so the next level is the falling edge (the PC stays)
    for (const n of [20, 21]) {
      const one = createClockRunner();
      one.resume(start.components, start.wires, FAST);
      levels(one, n + 6);
      const want = state(one.hand().components);
      const a = createClockRunner();
      a.resume(start.components, start.wires, FAST);
      levels(a, n);
      const h = a.hand();
      const b = createClockRunner();
      b.resume(h.components, h.wires, FAST);
      const pc0 = b.outputWord(t.pc!.id, t.pc!.idx);
      check(`fresh runner (${name}, ${n} levels): the PC before a run is the lists' PC`, pc0 !== null && pc0 === probeWord(h.components, t.pc), `${hex(pc0)} vs ${hex(probeWord(h.components, t.pc))}`);
      const st = stepInstruction(b, t.pc!, pc0);
      const same = createClockRunner();
      same.resume(h.components, h.wires, FAST);
      const ref = stepInstruction(same, t.pc!, probeWord(h.components, t.pc));
      check(`fresh runner (${name}, ${n} levels): a step runs as from the lists' PC`, st.pc === ref.pc && st.edges === ref.edges && state(b.hand().components) === state(same.hand().components), `${JSON.stringify(st)} vs ${JSON.stringify(ref)}`);
      const c = createClockRunner();
      c.resume(h.components, h.wires, FAST);
      levels(c, 6);
      check(`fresh runner (${name}, ${n} levels): N + M levels across a hand-out`, state(c.hand().components) === want, `${state(c.hand().components)} vs ${want}`);
    }
  }
}

// ---- 2. symbols ----
{
  const s = new SymbolTable([{ name: 'b', address: 0x20 }, { name: 'a', address: 0x10 }, { name: 'a2', address: 0x10 }]);
  check('symbols: name at', s.nameAt(0x10) === 'a' && s.nameAt(0x14) === undefined);
  check('symbols: describe', s.describe(0x18) === 'a+0x8' && s.describe(0x20) === 'b' && s.describe(0x4) === undefined);
  check('symbols: resolve', s.resolve('b') === 0x20 && s.resolve('0x1C') === 0x1c && s.resolve('64') === 64 && s.resolve('nope') === undefined);
}

// ---- 2b. breakpoints saved with the project ----
{
  const same = (a: ReadonlySet<number>, b: number[]) => a.size === b.length && b.every((x) => a.has(x));
  check('saved bps: none left out', serializeBreakpoints(new Set()) === undefined);
  const saved = serializeBreakpoints(new Set([0x10, 0xfffffffc, 0x4]));
  check('saved bps: sorted', JSON.stringify(saved) === JSON.stringify([0x4, 0x10, 0xfffffffc]));
  check('saved bps: round trip through JSON', same(parseBreakpoints(JSON.parse(JSON.stringify({ b: saved })).b), [0x4, 0x10, 0xfffffffc]));
  check('saved bps: old file without the field', parseBreakpoints(undefined).size === 0);
  const bad: unknown[] = [null, 5, '0x10', {}, [1, -1], [1, 2 ** 32], [1.5], ['16'], [NaN], [Infinity], [1, null]];
  check('saved bps: invalid ignored', bad.every((v) => parseBreakpoints(v).size === 0));
  const many = Array.from({ length: MAX_SAVED_BREAKPOINTS }, (_, i) => 4 * i);
  check('saved bps: limit kept', parseBreakpoints(many).size === MAX_SAVED_BREAKPOINTS && parseBreakpoints([...many, 0x9000]).size === 0);
  check('saved bps: edge values', same(parseBreakpoints([0, 0xffffffff]), [0, 0xffffffff]));
}

const probe = await compiler.probe();
if (!probe.available) {
  console.log('SKIP the compiled-program part: no clang found (install LLVM, or set LDS_CLANG)');
} else {
  const source = readFileSync(join(root, 'tests', 'rv32i-c', 'programs', 'fib.c'), 'utf8');
  const compiled = await compiler.compile({ runId: 'debug', files: { 'fib.c': `#define LDS_SMALL 1\n#line 1\n${source}` }, optimization: '-O0' });
  if (!compiled.ok || !compiled.elf) throw new Error(`compile failed: ${compiled.log}`);
  const loaded = rv32iImageFromElf(compiled.elf);
  if (!loaded.ok) throw new Error(`load: ${loaded.problem.code}`);
  const image = loaded.image;
  const loadedComps = withRv32iImage(t0.components, image);
  if (!Array.isArray(loadedComps)) throw new Error(`load: ${loadedComps.code}`);
  const symbols = new SymbolTable(loadedComps.find((c) => c.id === 'rv_imem')?.state.programSymbols ?? []);
  const fibAt = symbols.resolve('fib_rec');
  const mainAt = symbols.resolve('main');
  check('ELF symbols kept in the ROM: main, fib_rec', fibAt !== undefined && mainAt !== undefined, `${symbols.list.length} symbols`);

  // the listing names main and agrees with the hand-written disassembler
  const rom = loadedComps.find((c) => c.id === 'rv_imem');
  const rows = listing((w) => memWord(rom, w), mainAt ?? 0, 96, symbols);
  if (rows[0].label !== 'main') console.log('symbols at main:', symbols.list.filter((x) => x.address === mainAt));
  check('listing: label at main', rows[0].label === 'main');
  const differ = rows.filter((r) => {
    const ref = disassembleWord(r.word, r.address);
    return ref !== null && !r.text.startsWith(ref.split(' <')[0].replace(/\s+/g, ' ').trim().split(' ')[0]);
  });
  check('listing: mnemonics agree with the rv32im disassembler', differ.length === 0, differ.map((r) => `${hex(r.address)} ${r.text}`).join('; '));
  check('listing: a call names its target', rows.some((r) => /<fib_rec>/.test(r.text)), rows.map((r) => r.text).join(' | '));

  // ---- 3. breakpoints: the circuit against the core, hit after hit ----
  const start = reset(loadedComps, t0.wires);
  const target = findDebugTarget(start.components);
  const bus = new RefBus(bytesOf(image.rom, RV32I_ROM_BYTES), bytesOf(image.ram, RV32I_RAM_BYTES));
  const core = new Rv32imCore(bus);
  core.reset(image.entry);
  const runner = createClockRunner();
  runner.resume(start.components, start.wires, FAST);
  const watch: BreakWatch = { pc: target.pc!, breakpoints: new Set([fibAt!]) };
  core.breakpoints.add(fibAt!);
  let last: number | null | undefined = probeWord(start.components, target.pc);
  let instructions = 0;
  const hitsToCheck = new Set([1, 2, 3, 10, 50, 177]);
  let hits = 0;
  const began = now();
  let runsWatched = 0;
  for (; hits < 177; ) {
    const r = runToBreak(runner, watch, last, 2_000_000);
    runsWatched += r.runs;
    last = r.last;
    instructions += coreToBreak(core, bus, 2_000_000);
    if (!r.hit || core.runState !== 'breakpoint') {
      check(`breakpoint hit ${hits + 1}`, false, `circuit hit ${r.hit}, core ${core.runState} at ${hex(core.pc)}`);
      break;
    }
    hits++;
    if (hitsToCheck.has(hits)) {
      const { components, wires } = runner.hand();
      compare(`hit ${hits} at fib_rec`, components, target, core, bus, instructions);
      runner.resume(components, wires, FAST);
    }
  }
  const watchedMs = now() - began;
  check('177 hits of fib_rec (fib(0..10) recursion)', hits === 177, `${hits}`);

  // ---- 4. the instruction step against the core's step ----
  {
    let { components, wires } = runner.hand();
    for (let i = 1; i <= 12; i++) {
      runner.resume(components, wires, FAST);
      const before = probeWord(components, target.pc);
      const s = stepInstruction(runner, target.pc!, before);
      core.step();
      instructions++;
      ({ components, wires } = runner.hand());
      check(`step ${i}: two clock levels`, s.edges === 2 && s.pc === core.pc >>> 0, `${s.edges} levels, ${hex(s.pc)}`);
      if (i === 1 || i === 12) compare(`step ${i}`, components, target, core, bus, instructions);
    }
    // a breakpoint removed: the run goes to the end, as the core does
    runner.resume(components, wires, FAST);
    const none: BreakWatch = { pc: target.pc!, breakpoints: new Set() };
    core.breakpoints.clear();
    const coreRest = coreToBreak(core, bus, 5_000_000);
    const r = runToBreak(runner, none, probeWord(components, target.pc), 2 * coreRest + 8);
    check('no breakpoint: runs to the end', !r.hit && bus.exited);
    const end = runner.hand();
    compare('end', end.components, target, core, bus, instructions + coreRest);
    // the halted core: a step stops after one cycle with the PC unchanged
    runner.resume(end.components, end.wires, FAST);
    const pcEnd = probeWord(end.components, target.pc);
    const s = stepInstruction(runner, target.pc!, pcEnd);
    check('step on a halted core: one cycle, PC kept', s.edges === 2 && s.pc === pcEnd, `${s.edges} ${hex(s.pc)}`);
  }

  // ---- 5. what watching costs ----
  {
    const runFor = (watched: boolean, cycles: number) => {
      const s = reset(loadedComps, t0.wires);
      const r = createClockRunner();
      r.resume(s.components, s.wires, FAST);
      const w: BreakWatch = { pc: target.pc!, breakpoints: new Set([0xfffffff0]) };
      let lastPc: number | null | undefined = undefined;
      const t = now();
      for (let n = 0; n < 2 * cycles; ) {
        if (!r.tick().levelChanged) continue;
        r.run();
        n++;
        if (watched) lastPc = watchPc(r, w, lastPc).pc;
      }
      return cycles / ((now() - t) / 1000);
    };
    runFor(false, 2000);
    const plain = runFor(false, 8000);
    const watched = runFor(true, 8000);
    console.log(`speed: ${plain.toFixed(0)} instructions/s unwatched, ${watched.toFixed(0)} watched (${((watched / plain) * 100).toFixed(0)}%); breakpoint run ${(runsWatched / 2 / (watchedMs / 1000)).toFixed(0)}/s with hand-outs`);
    check('watching the PC costs under 15%', watched > 0.85 * plain, `${watched.toFixed(0)} vs ${plain.toFixed(0)}`);
  }
}

console.log(`rv32i-debug: ${passed} passed, ${failures.length} failed`);
for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
process.exitCode = failures.length ? 1 : 0;
