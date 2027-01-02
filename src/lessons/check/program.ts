// The `program` check (design section 4.6): a small test program runs on the CPU circuit of the canvas. The program
// goes into the ROM labelled IMEM and the RAM labelled DMEM as the program window loads it (withRv32iImage), RESET is
// pressed for a cycle, and the circuit runs on the compiled kernel in fast mode, through the clock runner as the
// canvas drives it, until the CPU halts (HALTED reads 1) or the cycle budget is spent. Then the expectations: a
// labelled register's value, a dot matrix's rows, the TTY's text, or (lockstep) every retired instruction compared
// with the reference core, Rv32imCore, as tests/rv32i/lockstep.ts does: the PC and x1..x31 after every rising edge.
// The first instruction that diverged is reported with its disassembly, which points straight at the part that is
// wrong (the student's ALU, for lesson 11).
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { createClockRunner, simulateCircuit } from '../../utils/circuitEngine';
import { pinKey } from '../../utils/componentModel';
import { resetCircuitState } from '../../utils/testVectorRunner';
import { registerSubcircuit } from '../../utils/subcircuitManager';
import { assemble } from '../../soc/asm/assembler';
import { rv32imAssembler } from '../../soc/rv32im/assembler';
import { Rv32imCore } from '../../soc/rv32im/cpu';
import { getPart } from '../../parts';
import { MEM_PAGE_SIZE } from '../../parts/shared/ram';
import { RV32I_LABELS, RV32I_RAM_BASE } from '../../presets/rv32i/memoryMap';
import { findRv32iTemplate, isRv32iReset, withRv32iImage, type Rv32iMemoryImage } from '../../rv32iProgram/load';
import { findPcProbe, registerOf } from '../../rv32iDebug/target';
import type { Check, ProgramExpect, ProgramRef } from '../types';
import type { CheckResult, Finding } from './report';
import { LessonRefBus } from './refBus';
import type { LessonWorkspace } from './workspace';

type C = CircuitComponentInstance;
/** The check on a CPU circuit (the OS machine's is check/osProgram.ts) */
type ProgramCheck = Exclude<Extract<Check, { kind: 'program' }>, { machine: 'os' }>;

const FAST = { timing: 'fast' } as const;
export const hex8 = (v: number): string => `0x${(v >>> 0).toString(16).padStart(8, '0').replace(/^(.{4})/, '$1_')}`;
const hexShort = (v: number): string => `0x${(v >>> 0).toString(16).toUpperCase()}`;

/** A program's ROM and RAM words */
export interface ProgramWords {
  rom: readonly number[];
  ram: readonly number[];
}

/** The words of a program reference (assembly is assembled here); a message on an assembly error */
export function programWords(ref: ProgramRef): ProgramWords | string {
  if ('words' in ref) {
    const w = ref.words();
    return { rom: w.rom, ram: w.ram ?? [] };
  }
  const r = assemble(ref.asm, rv32imAssembler);
  if (!r.ok || !r.image) return r.diagnostics.map((d) => `line ${d.line + 1}: ${d.key}`).slice(0, 2).join('; ') || 'assembly failed';
  const rom: number[] = [];
  const ram: number[] = [];
  for (const ch of r.image.chunks) {
    const inRam = ch.address >>> 28 === RV32I_RAM_BASE >>> 28;
    const into = inRam ? ram : rom;
    const base = (inRam ? ch.address - RV32I_RAM_BASE : ch.address) >>> 0;
    for (let i = 0; i < ch.data.length; i++) {
      const w = (base + i) >>> 2;
      while (into.length <= w) into.push(0);
      into[w] = (into[w] | (ch.data[i] << (8 * ((base + i) & 3)))) >>> 0;
    }
  }
  return { rom, ram };
}

const pagesOf = (words: readonly number[]): Record<string, number[]> => {
  const pages: Record<string, number[]> = {};
  words.forEach((w, i) => {
    if (!w) return;
    const k = String(Math.floor(i / MEM_PAGE_SIZE));
    (pages[k] ??= new Array<number>(MEM_PAGE_SIZE).fill(0))[i % MEM_PAGE_SIZE] = w >>> 0;
  });
  return pages;
};

const bytesOf = (words: readonly number[], size: number): Uint8Array => {
  const b = new Uint8Array(size);
  words.forEach((w, i) => {
    for (let k = 0; k < 4 && 4 * i + k < size; k++) b[4 * i + k] = (w >>> (8 * k)) & 0xff;
  });
  return b;
};

/** A pin's bits as an unsigned number; null while a bit is not 0 or 1 */
function wordOf(bits: readonly unknown[] | undefined, value?: unknown): number | null {
  const bs = bits ?? [value];
  let v = 0;
  for (let i = 0; i < bs.length; i++) {
    if (bs[i] === 1) v += 2 ** i;
    else if (bs[i] !== 0) return null;
  }
  return v;
}

const norm = (s: string | undefined): string => (s ?? '').trim().toUpperCase().replace(/[\s_-]+/g, ' ');
const byLabel = (comps: readonly C[], label: string): C[] => comps.filter((c) => norm(c.label) === norm(label));

/** The value a `register` expectation reads: a part's first output, or for a part with no output its first input */
function partValue(c: C, pinName?: string): number | null {
  const pin = pinName ? [...c.inputs, ...c.outputs].find((p) => pinKey(c, p) === pinName) : (c.outputs[0] ?? c.inputs[0]);
  return pin ? wordOf(pin.bits, pin.value) : null;
}

/** The registers x1..x31 of the circuit, wherever they are (a part labelled x5 or t0, inside ICs at any depth) */
function findRegisters(comps: readonly C[]): (string[] | null)[] {
  const regs: (string[] | null)[] = new Array(32).fill(null);
  const walk = (list: readonly C[], path: string[]) => {
    for (const c of list) {
      if (c.type === 'subcircuit') {
        const inner = c.state.subcircuitInternal?.components;
        if (inner) walk(inner, [...path, c.id]);
        continue;
      }
      const r = registerOf((c.state.debugRole as string | undefined) ?? c.label);
      if (r > 0 && c.outputs.length && !regs[r]) regs[r] = [...path, c.id];
    }
  };
  walk(comps, []);
  return regs;
}

function readPath(comps: readonly C[], path: string[]): number | null {
  let list: readonly C[] | undefined = comps;
  let c: C | undefined;
  for (const id of path) {
    c = list?.find((x) => x.id === id);
    list = c?.state.subcircuitInternal?.components;
  }
  return c ? wordOf(c.outputs[0]?.bits, c.outputs[0]?.value) : null;
}

const ttyText = (c: C): string => {
  const s = c.state;
  const lines = ((s.ttyLines as string[] | undefined) ?? []).slice(0, (s.ttyRow as number | undefined) ?? 0);
  return [...lines, (s.ttyLast as string | undefined) ?? ''].join('\n').replace(/\n+$/, '');
};

const fail = (check: Check, kind: CheckResult['kind'], findings: Finding[]): CheckResult => ({ check, status: 'fail', kind, findings });

/** Runs a `program` check on the workspace's circuit */
export function runProgram(check: ProgramCheck, ws: LessonWorkspace): CheckResult {
  // the ICs of a snapshot's library must be where the engine and the kernel look them up
  ws.library?.forEach(registerSubcircuit);
  const found = findRv32iTemplate(ws.components);
  if ('code' in found) return fail(check, 'programSetup', [{ key: found.code === 'manyTemplates' ? 'program.manyCpus' : 'program.noCpu' }]);
  const words = programWords(check.program);
  if (typeof words === 'string') return fail(check, 'programSetup', [{ key: 'program.asm', params: { error: words } }]);
  const image: Rv32iMemoryImage = { rom: pagesOf(words.rom), ram: pagesOf(words.ram), romBytes: words.rom.length * 4, ramBytes: words.ram.length * 4, entry: 0 };
  const loaded = withRv32iImage(resetCircuitState(ws.components), image);
  if (!Array.isArray(loaded)) return fail(check, 'programSetup', [{ key: 'program.noCpu' }]);
  const hold = new Set((check.hold ?? []).map(norm));
  const reset = loaded.find(isRv32iReset);
  const halted = byLabel(loaded, RV32I_LABELS.halt).find((c) => c.outputs.length);
  if (!halted && check.until !== 'cycles') return fail(check, 'programSetup', [{ key: 'program.noHalt', params: { label: RV32I_LABELS.halt } }]);
  const set = (comps: C[], pressReset: boolean): C[] =>
    comps.map((c) => {
      const held = hold.has(norm(c.label)) && !!getPart(c.type)?.test?.drive;
      if (c === reset || c.id === reset?.id) return { ...c, state: { ...c.state, on: pressReset } };
      return held ? { ...c, state: { ...c.state, on: true } } : c;
    });

  const lockstep = check.expect.some((e) => e.kind === 'lockstep');
  const runner = createClockRunner();
  // RESET for one cycle, as the program window does after a load
  let comps = set(loaded, true);
  const wires: CircuitWire[] = ws.wires;
  const first = simulateCircuit(comps, wires, undefined, FAST);
  runner.resume(first.components, first.wires, FAST);
  const cycle = (): C[] | null => {
    let rose: C[] | null = null;
    for (let k = 0; k < 2; k++) {
      const t = runner.tick();
      if (!t.levelChanged) continue;
      const r = runner.run();
      if (k === 0) rose = r.components;
    }
    return rose;
  };
  if (!cycle()) return fail(check, 'programSetup', [{ key: 'program.noClock' }]);
  const h = runner.hand();
  comps = set(h.components, false);
  runner.resume(comps, h.wires, FAST);

  // the reference core, for lockstep
  let core: Rv32imCore | undefined;
  let bus: LessonRefBus | undefined;
  const pcProbe = lockstep ? findPcProbe(comps) : null;
  let regPaths: (string[] | null)[] = [];
  if (lockstep) {
    if (!pcProbe) return fail(check, 'programSetup', [{ key: 'program.noPc' }]);
    bus = new LessonRefBus(bytesOf(words.rom, 4 * Math.max(words.rom.length, 1)), bytesOf(words.ram, 64 * 1024));
    core = new Rv32imCore(bus);
    core.toggleRun();
  }

  let cycles = 0;
  let done = false;
  let last = comps;
  while (cycles < check.cycles) {
    const rose = cycle();
    if (!rose) return fail(check, 'programSetup', [{ key: 'program.noClock' }]);
    cycles++;
    if (core && bus) {
      if (!regPaths.length) {
        regPaths = findRegisters(rose);
        if (regPaths.slice(1).some((p) => !p)) return fail(check, 'programSetup', [{ key: 'program.noRegs' }]);
      }
      const at = core.pc >>> 0;
      bus.writes = 0;
      core.tick();
      if (bus.exited) core.runState = 'stopped';
      const instr = core.trace[0]?.text ?? '';
      const pc = pcProbe ? wordOf(rose.find((c) => c.id === pcProbe!.id)?.outputs[pcProbe.idx]?.bits) : null;
      for (let i = 1; i < 32; i++) {
        const got = readPath(rose, regPaths[i]!);
        const want = core.read(i) >>> 0;
        if (got !== want) return diverged(check, instr, at, `x${i}`, got, want, cycles);
      }
      if (core.runState === 'running' && pc !== core.pc >>> 0) return diverged(check, instr, at, 'PC', pc, core.pc >>> 0, cycles);
    }
    if (halted && check.until !== 'cycles' && runner.outputWord(halted.id) === 1) {
      done = true;
      last = runner.hand().components;
      break;
    }
  }
  if (!done && check.until === 'cycles') {
    done = true;
    last = runner.hand().components;
  }
  if (!done) {
    last = runner.hand().components;
    return fail(check, 'programTimeout', [{ key: 'program.timeout', params: { cycles: check.cycles, pc: pcText(last, pcProbe ?? findPcProbe(last)) } }]);
  }
  for (const e of check.expect) {
    const r = expectation(check, e, last);
    if (r) return r;
  }
  return { check, status: 'pass', findings: [], note: { key: 'program.passed', params: { cycles } } };
}

function pcText(comps: readonly C[], p: ReturnType<typeof findPcProbe>): string {
  const c = p ? comps.find((x) => x.id === p.id) : undefined;
  const v = c ? wordOf(c.outputs[p!.idx]?.bits) : null;
  return v === null ? '?' : hex8(v);
}

function diverged(check: Check, instr: string, at: number, what: string, got: number | null, want: number, cycle: number): CheckResult {
  return fail(check, 'programDiverged', [
    { key: 'program.diverged', params: { instr: instr || '?', pc: hex8(at), what, got: got === null ? '?' : hex8(got), want: hex8(want), cycle } },
  ]);
}

function expectation(check: Check, e: ProgramExpect, comps: readonly C[]): CheckResult | undefined {
  switch (e.kind) {
    case 'lockstep':
      return undefined;
    case 'register': {
      let parts = byLabel(comps, e.label);
      if (!parts.length && e.part) parts = comps.filter((c) => c.type === e.part);
      // a register and the display under it may share a label (SCORE): the part with an output holds the value
      if (parts.length > 1 && !e.pin) {
        const held = parts.filter((c) => c.outputs.length);
        if (held.length) parts = held;
      }
      if (!parts.length) return fail(check, 'programSetup', [{ key: 'program.noPart', params: { label: e.label } }]);
      if (parts.length > 1) return fail(check, 'programSetup', [{ key: 'program.manyParts', params: { label: e.label } }]);
      const m = e.mask ?? 0xffffffff;
      const got = partValue(parts[0], e.pin);
      if (got === null || ((got & m) >>> 0) !== ((e.value & m) >>> 0)) {
        const label = e.pin ? `${e.label}.${e.pin}` : e.label;
        return fail(check, 'programResult', [{ key: 'program.register', params: { label, got: got === null ? '?' : hexShort(got), want: hexShort(e.value & m) }, targets: [parts[0].id] }]);
      }
      return undefined;
    }
    case 'matrix': {
      let m = byLabel(comps, e.label).filter((c) => c.type === 'dotMatrix');
      if (!m.length) m = comps.filter((c) => c.type === 'dotMatrix' && c.inputs.length === e.rows.length);
      if (m.length !== 1) return fail(check, 'programSetup', [{ key: 'program.noPart', params: { label: e.label } }]);
      const d = m[0];
      for (let y = 0; y < e.rows.length; y++) {
        const pin = d.inputs[y];
        const got = pin ? wordOf(pin.bits, pin.value) : null;
        if (got !== e.rows[y]) {
          return fail(check, 'programResult', [{ key: 'program.matrixRow', params: { label: e.label, row: y, got: got === null ? '?' : hexShort(got), want: hexShort(e.rows[y]) }, targets: [d.id] }]);
        }
      }
      return undefined;
    }
    case 'exit':
    case 'display':
    case 'time':
    case 'ttyValue':
      // the OS machine's expectations (check/osProgram.ts)
      return undefined;
    case 'tty': {
      const tty = comps.find((c) => c.type === 'tty' && norm(c.label) === RV32I_LABELS.tty) ?? comps.find((c) => c.type === 'tty');
      if (!tty) return fail(check, 'programSetup', [{ key: 'program.noPart', params: { label: RV32I_LABELS.tty } }]);
      const got = ttyText(tty);
      if (got !== e.text) {
        let i = 0;
        while (i < got.length && i < e.text.length && got[i] === e.text[i]) i++;
        const show = (s: string) => (s === undefined || s === '' ? '∅' : s === '\n' ? '⏎' : s);
        return fail(check, 'programResult', [{ key: 'program.tty', params: { at: i + 1, got: show(got[i]), want: show(e.text[i]), text: got.replace(/\n/g, '⏎') }, targets: [tty.id] }]);
      }
      return undefined;
    }
  }
}
