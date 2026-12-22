// v2.0 step B check of the LDS-16 sample circuit: programs built by the own-ISA toolchain (the sample's assembly
// and C programs, and some of the compiler test programs) are loaded the app's way (planOwnLoad + withOwnLoad),
// RESET is pressed and released, and the circuit runs in fast mode on the compiled kernel beside the
// instruction-level model (Lds16Cpu). After every TTY character, and every CHECK_EVERY cycles, PC, R1..R7, TTY and
// HALTED must agree; at the end also DMEM, OUT and EXIT. No run may fall back to the engine. A short program runs a
// second time after RESET, from the memory the first run left (withLoadedPagesRestored).
// usage (by run.mjs): node circuit.js [all]  (default: a shorter list)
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
import { LDS16_DMEM_ADDR_BITS } from '../../src/ownIsa/sample/memoryMap';
import { PROGRAMS } from './programs';

type C = CircuitComponentInstance;
const FAST = { timing: 'fast' } as const;
const CHECK_EVERY = 500;
const RERUN_BELOW = 20_000;
const MAX_CYCLES = 3_000_000;
const all = process.argv[2] === 'all';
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

function reset(components: readonly C[], wires: CircuitWire[], project: OwnIsaProject) {
  const press = (comps: readonly C[], on: boolean) => comps.map((c) => (isOwnReset(c, project) ? { ...c, state: { ...c.state, on } } : c));
  const down = simulateCircuit(press(components, true), wires, undefined, FAST);
  return simulateCircuit(press(down.components, false), down.wires, undefined, FAST);
}

function run(start: { components: C[]; wires: CircuitWire[] }, words: { text: number[][]; data: number[][] }, errors: string[]) {
  const cpu = new Lds16Cpu();
  for (const [a, ...u] of words.text) cpu.imem.set(u, a);
  for (const [a, ...u] of words.data) cpu.dmem.set(u, a);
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
  };
  while (!cpu.halted && !errors.length) {
    if (cycles >= MAX_CYCLES) {
      errors.push(`no halt after ${cycles} cycles (pc ${hex(cpu.pc)})`);
      break;
    }
    cpu.step();
    const wrote = cpu.tty.length > chars;
    if (wrote) tty = ttyAdd(tty, cols, cpu.tty[chars++]);
    const comps = cycle(wrote || cpu.halted || (cycles + 1) % CHECK_EVERY === 0);
    if (comps) compare(comps);
  }
  const instructions = cycles;
  if (!errors.length) {
    for (let i = 0; i < 3; i++) cycle(false);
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
  return { ...runner.hand(), instructions, exit: (cpu.exit << 16) >> 16, chars: cpu.tty.length };
}

// ---- the programs: [name, project]
const sample = sampleOwnIsaProject();
const cases: [string, OwnIsaProject][] = [
  ['hello.s', { ...sample, source: 'asm' }],
  ['sample.c', sample],
  ...Object.entries(PROGRAMS)
    .filter(([n]) => all || ['recursion.c', 'chars.c', 'mmio.c', 'pressure.c'].includes(n))
    .map(([n, c]): [string, OwnIsaProject] => [n, { ...sample, c }]),
];

setKernelRuns(true);
let failed = 0;
const now = () => Number(process.hrtime.bigint()) / 1e9;
const started = now();
for (const [name, project] of cases) {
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
    const first = run(reset(components, circuit.wires, project), words, errors);
    const seconds = now() - t0;
    note = `${String(first.instructions).padStart(8)} cycles ${String(first.chars).padStart(5)} TTY characters  EXIT ${String(first.exit).padEnd(5)} ${seconds.toFixed(1).padStart(5)} s`;
    if (!errors.length && first.instructions < RERUN_BELOW) {
      const again = run(reset(withLoadedPagesRestored(first.components), first.wires, project), words, errors);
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
console.log(`circuit: ${failed ? `${failed} FAILED` : 'ok'} in ${(now() - started).toFixed(1)} s`);
process.exitCode = failed ? 1 : 0;
