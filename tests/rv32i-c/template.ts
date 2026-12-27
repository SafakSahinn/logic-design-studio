// One C / C++ program of programs/ on the RV32I template circuit against Rv32imCore (v2.0 step C-4d). It goes the
// app's own way: compiled by electron/rv32iCompiler.cjs, put into the ROM and RAM by withRv32iImage, RESET pressed
// and released, then run in fast mode on the compiled kernel by the clock runner. The template must halt at the
// same instruction as the core, with the same PC, registers, RAM, OUT, EXIT and TTY. The TTY screen is compared
// after every character, so rows that scroll away are checked too; PC and registers also every CHECK_EVERY cycles.
// A short program runs a second time after RESET, from the RAM the first run left.
// usage (by template.mjs): node template.js <repo root> <program> <optimization> <small | full>
// (RV32I_C_TEMPLATE=priv runs them on the privileged variant instead; rom / priv-rom on the plain / privileged
// template with the ROM data port, built for target t-rom (.rodata in the ROM), with the ROM tables sample too)
import '../fast-diff/det';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import { ttyAdd } from '../../src/parts/tty/model';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { rv32iTemplate } from '../../src/presets/rv32i/template';
import { rv32iPrivTemplate, buildRv32iPrivTemplate } from '../../src/presets/rv32i/privTemplate';
import { rv32iRomTemplate, RV32I_ROM_PORT_PRESET_ROM_KB } from '../../src/presets/rv32i/romPortPresets';
import { ROM_TABLES_C } from '../../src/rv32iProgram/samples/romTables';
import { rv32iHaltOf } from '../../src/rv32iProgram/halt';
import { isRv32iReset, rv32iImageFromElf, rv32iMemSizesOf, withLoadedPagesRestored, withRv32iImage, type Rv32iMemoryImage } from '../../src/rv32iProgram/load';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RefBus, RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';

type C = CircuitComponentInstance;
interface Compiler {
  compile(req: { runId: string; files: Record<string, string>; optimization: string; target?: string }): Promise<{ ok: boolean; elf?: Uint8Array; log: string; error?: { message: string } }>;
}

const FAST = { timing: 'fast' } as const;
const CHECK_EVERY = 1000;
const RERUN_BELOW = 10_000;
const MAX_INSTRUCTIONS = 20_000_000;
/** The exit code of each program: [small, full] */
const EXITS: Record<string, [number, number]> = { 'romTables.c': [121, 121], 'hello.c': [42, 42], 'fib.c': [55, 6765], 'sort.c': [0, 0], 'muldiv.c': [0, 0], 'ctor.cpp': [0, 0], 'cxx.cpp': [0, 0] };

const [rootArg, file, opt, size] = process.argv.slice(2);
const root = resolve(rootArg);
const small = size !== 'full';
const variant = process.env.RV32I_C_TEMPLATE ?? '';
const romPort = variant === 'rom' || variant === 'priv-rom';
const hex = (n: number) => '0x' + (n >>> 0).toString(16).padStart(8, '0');

// ---- reading the circuit ----

const byId = (comps: readonly C[], id: string): C => {
  const c = comps.find((x) => x.id === id);
  if (!c) throw new Error(`no part ${id}`);
  return c;
};
/** An output as a number; NaN while a bit is not 0 or 1 */
const outputOf = (c: C): number => {
  const pin = c.outputs[0];
  return (pin.bits ?? [pin.value]).reduce<number>((v, b, i) => (b === 1 ? v + 2 ** i : b === 0 ? v : NaN), 0);
};
const regsOf = (comps: readonly C[]): number[] => {
  const inner = byId(comps, 'rv_regs').state.subcircuitInternal?.components ?? [];
  return Array.from({ length: 31 }, (_, i) => outputOf(byId(inner, `regs_x${i + 1}`)));
};

function bytesOf(pages: Rv32iMemoryImage['rom'], bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  const view = new DataView(out.buffer);
  for (let w = 0; w < bytes / 4; w++) view.setUint32(4 * w, pages[String(Math.floor(w / MEM_PAGE_SIZE))]?.[w % MEM_PAGE_SIZE] ?? 0, true);
  return out;
}

// ---- a run, side by side with the core ----

/** Presses and releases RESET, as the canvas does */
function reset(components: readonly C[], wires: CircuitWire[]) {
  const press = (comps: readonly C[], on: boolean) => comps.map((c) => (isRv32iReset(c) ? { ...c, state: { ...c.state, on } } : c));
  const down = simulateCircuit(press(components, true), wires, undefined, FAST);
  return simulateCircuit(press(down.components, false), down.wires, undefined, FAST);
}

function run(start: { components: C[]; wires: CircuitWire[] }, image: Rv32iMemoryImage, errors: string[]) {
  // (the ROM data port presets have the 128 KB ROM, romKb)
  const romBytes = romPort ? RV32I_ROM_PORT_PRESET_ROM_KB << 10 : RV32I_ROM_BYTES;
  const bus = new RefBus(bytesOf(image.rom, romBytes), bytesOf(image.ram, RV32I_RAM_BYTES), romPort ? (variant === 'rom' ? 'ignore' : 'fault') : null, romBytes);
  const core = new Rv32imCore(bus);
  // Harvard: no data load from the ROM (with the ROM data port they are what the target is for)
  if (!romPort) bus.fetchPc = () => core.pc;
  core.reset(image.entry);
  core.toggleRun();

  const runner = createClockRunner();
  runner.resume(start.components, start.wires, FAST);
  const screen = byId(start.components, 'rv_tty').state;
  const cols = screen.ttyCols ?? 32;
  let tty = { ttyLines: (screen.ttyLines ?? []).map(() => ''), ttyRow: 0, ttyLast: '' };
  let chars = 0;
  let onEngine = 0;
  let cycles = 0;
  /** One clock cycle; the parts are read after its rising edge */
  const cycle = (read: () => boolean): C[] | null => {
    let comps: C[] | null = null;
    for (let k = 0; k < 2; k++) {
      if (!runner.tick().levelChanged) throw new Error(`cycle ${cycles + 1}: no clock edge`);
      const r = runner.run();
      if (r.onEngine || r.fastFallback) onEngine++;
      if (k === 0 && read()) comps = r.components;
    }
    cycles++;
    return comps;
  };
  const compare = (comps: readonly C[]) => {
    const at = `cycle ${cycles}`;
    const pc = outputOf(byId(comps, 'rv_pcu'));
    if (pc !== core.pc >>> 0) errors.push(`${at}: PC ${hex(pc)} want ${hex(core.pc)}`);
    regsOf(comps).forEach((v, i) => {
      if (v !== core.read(i + 1) >>> 0) errors.push(`${at}: x${i + 1} ${hex(v)} want ${hex(core.read(i + 1))}`);
    });
    const s = byId(comps, 'rv_tty').state;
    const got = JSON.stringify({ ttyLines: s.ttyLines, ttyRow: s.ttyRow, ttyLast: s.ttyLast });
    if (got !== JSON.stringify(tty)) errors.push(`${at}: TTY ${got} want ${JSON.stringify(tty)}`);
    const halted = outputOf(byId(comps, 'rv_halted'));
    if (halted !== (bus.exited ? 1 : 0)) errors.push(`${at}: HALTED ${halted}, the core ${bus.exited ? 'ended' : 'still runs'}`);
  };

  while (!bus.exited && !errors.length) {
    if (core.runState !== 'running' || cycles >= MAX_INSTRUCTIONS) {
      errors.push(`the core did not reach EXIT: ${core.runState} at pc ${hex(core.pc)} after ${cycles} instructions`);
      break;
    }
    bus.writes = [];
    core.tick();
    const wrote = bus.tty.length > chars;
    if (wrote) tty = ttyAdd(tty, cols, bus.tty[chars++]);
    const comps = cycle(() => wrote || bus.exited || (cycles + 1) % CHECK_EVERY === 0);
    if (comps) compare(comps);
  }
  const instructions = cycles;
  if (!errors.length) {
    // the halted processor must not move
    for (let i = 0; i < 3; i++) cycle(() => false);
    const { components } = runner.hand();
    compare(components);
    const ram = bytesOf(byId(components, 'rv_dmem').state.memPages ?? {}, RV32I_RAM_BYTES);
    const bad = ram.findIndex((b, i) => b !== bus.ram[i]);
    if (bad >= 0) errors.push(`end: RAM ${hex(RV32I_RAM_BASE + bad)} 0x${ram[bad].toString(16)} want 0x${bus.ram[bad].toString(16)}`);
    const out = outputOf(byId(components, 'rv_out'));
    if (out !== bus.out) errors.push(`end: OUT ${hex(out)} want ${hex(bus.out)}`);
    const halt = JSON.stringify(rv32iHaltOf(components));
    const want = JSON.stringify({ cause: 'exit', code: bus.exit | 0 });
    if (halt !== want) errors.push(`end: the app reads the ending as ${halt} want ${want}`);
  }
  if (onEngine) errors.push(`${onEngine} runs on the engine (not compiled)`);
  return { ...runner.hand(), instructions, exit: bus.exit | 0, chars };
}

// ---- compile, load, run ----

const errors: string[] = [];
let note = '';
try {
  const { createRv32iCompiler } = createRequire(join(root, 'package.json'))('./electron/rv32iCompiler.cjs') as {
    createRv32iCompiler(o: object): Compiler;
  };
  const clang = process.env.LDS_CLANG;
  const compiler = createRv32iCompiler({ readSettings: () => (clang ? { toolPaths: { clang: resolve(clang) } } : {}) });
  const source = file === 'romTables.c' ? ROM_TABLES_C : readFileSync(join(root, 'tests', 'rv32i-c', 'programs', file), 'utf8');
  const text = small ? `#define LDS_SMALL 1\n#line 1\n${source}` : source;
  const compiled = await compiler.compile({ runId: 'template', files: { [file]: text }, optimization: opt, ...(romPort ? { target: 't-rom' } : {}) });
  if (!compiled.ok || !compiled.elf) throw new Error(`compile failed: ${compiled.error?.message ?? ''}\n${compiled.log}`);
  if (compiled.log) errors.push(`compiler warnings:\n${compiled.log}`);

  // RV32I_C_TEMPLATE=priv: the privileged variant (privTemplate.ts), which must run the same programs the same way
  const t =
    variant === 'priv' ? rv32iPrivTemplate()
    : variant === 'rom' ? rv32iRomTemplate()
    : variant === 'priv-rom' ? buildRv32iPrivTemplate([], [], undefined, { romDataPort: true, romKb: RV32I_ROM_PORT_PRESET_ROM_KB })
    : rv32iTemplate();
  const loaded = rv32iImageFromElf(compiled.elf, rv32iMemSizesOf(t.components));
  if (!loaded.ok) throw new Error(`load: ${loaded.problem.code}`);
  t.subcircuits.forEach(registerSubcircuit);
  const components = withRv32iImage(t.components, loaded.image);
  if (!Array.isArray(components)) throw new Error(`load: ${components.code}`);

  setKernelRuns(true);
  const started = process.hrtime.bigint();
  const first = run(reset(components, t.wires), loaded.image, errors);
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  const want = EXITS[file]?.[small ? 0 : 1];
  if (!errors.length && first.exit !== want) errors.push(`EXIT ${first.exit} want ${want}`);
  note = `${String(first.instructions).padStart(8)} instructions ${String(first.chars).padStart(6)} TTY characters  EXIT ${String(first.exit).padEnd(5)} ${seconds.toFixed(1).padStart(6)} s`;
  if (!errors.length && first.instructions < RERUN_BELOW) {
    const again = run(reset(withLoadedPagesRestored(first.components), first.wires), loaded.image, errors);
    if (again.instructions !== first.instructions) errors.push(`after RESET: ${again.instructions} instructions, first ${first.instructions}`);
    note += '  + again after RESET';
  }
} catch (e) {
  errors.push(String(e instanceof Error ? e.message : e));
}
console.log(`${errors.length ? 'FAIL' : 'ok  '} ${file.padEnd(10)} ${opt.padEnd(4)} ${note}`);
for (const e of errors.slice(0, 8)) console.log('     ' + e.replace(/\n/g, '\n     '));
process.exitCode = errors.length ? 1 : 0;
