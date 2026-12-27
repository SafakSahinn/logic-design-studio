// What the step D tests share: compile C with the app's own compiler module (electron/rv32iCompiler.cjs), load the
// ELF into a circuit the way the app does (withRv32iImage, RESET pressed and released), and drive the circuit on the
// compiled kernel with the clock runner, reading its screen, TTY, OUT and halt and working its buttons, joystick and
// switches between runs.
import '../fast-diff/det';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createClockRunner, setKernelRuns } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import { videoRgb, VIDEO_PAGE_SIZE } from '../../src/parts/rgbVideo/model';
import type { Rv32iTemplate } from '../../src/presets/rv32i/template';
import { RV32I_GAME_SCREEN } from '../../src/presets/rv32i/memoryMap';
import { rv32iHaltOf, type Rv32iHalt } from '../../src/rv32iProgram/halt';
import { setKernelFlattenIcs } from '../../src/kernel/flatten';
import { isRv32iReset, rv32iImageFromElf, rv32iMemSizesOf, withRv32iImage } from '../../src/rv32iProgram/load';
import { setRegisterEdgeOnce } from '../../src/parts/shared/memoryRegisterKernel';

type C = CircuitComponentInstance;
// LDS_REGISTER_EDGE_ONCE=0: the register edge-once rule off (on by default)
if (process.env.LDS_REGISTER_EDGE_ONCE) setRegisterEdgeOnce(process.env.LDS_REGISTER_EDGE_ONCE !== '0');
// LDS_FLATTEN_ICS=0: ICs run nested; =stateful: every IC flattened, inexact (exact flattening is on by default, src/kernel/flatten.ts)
if (process.env.LDS_FLATTEN_ICS) setKernelFlattenIcs(process.env.LDS_FLATTEN_ICS === 'stateful' ? 'stateful' : process.env.LDS_FLATTEN_ICS !== '0');
const FAST = { timing: 'fast' } as const;

interface Compiler {
  compile(req: { runId: string; files: Record<string, string>; optimization: string; target?: string }): Promise<{ ok: boolean; elf?: Uint8Array; log: string; error?: { message: string } }>;
  probe(): Promise<{ available: boolean; clang?: string; version?: string }>;
}

export const repoRoot = (arg: string): string => resolve(arg);

export function compilerOf(root: string): Compiler {
  const { createRv32iCompiler } = createRequire(join(root, 'package.json'))('./electron/rv32iCompiler.cjs') as { createRv32iCompiler(o: object): Compiler };
  const clang = process.env.LDS_CLANG;
  return createRv32iCompiler({ readSettings: () => (clang ? { toolPaths: { clang: resolve(clang) } } : {}) });
}

/** Compiles `files` (with `defines` put before each source's first line) for `target` (default: build.json's); throws on an error or a warning */
export async function compile(root: string, files: { name: string; text: string }[], defines: string[] = [], optimization = '-O2', target?: string): Promise<Uint8Array> {
  const pre = defines.map((d) => `#define ${d} 1\n`).join('');
  const req: Record<string, string> = {};
  for (const f of files) req[f.name] = pre && /\.(c|cc|cpp|cxx)$/.test(f.name) ? `${pre}#line 1\n${f.text}` : f.text;
  const r = await compilerOf(root).compile({ runId: 'games', files: req, optimization, ...(target ? { target } : {}) });
  if (!r.ok || !r.elf) throw new Error(`compile failed: ${r.error?.message ?? ''}\n${r.log}`);
  if (r.log.trim()) throw new Error(`compiler warnings:\n${r.log}`);
  return r.elf;
}

/** An output as a number; NaN while a bit is not 0 or 1 */
export const outputOf = (c: C, i = 0): number => {
  const pin = c.outputs[i];
  return (pin.bits ?? [pin.value]).reduce<number>((v, b, k) => (b === 1 ? v + 2 ** k : b === 0 ? v : NaN), 0);
};

const XTERM16 = Array.from({ length: 16 }, (_, i) => videoRgb('xterm16', i));

/** The circuit running on the kernel (or, with `kernel` false, on the engine), cycle by cycle */
export class Machine {
  components: C[];
  wires: CircuitWire[];
  cycles = 0;
  engineRuns = 0;
  private runner = createClockRunner();
  private dirty = true;

  /** On the compiled kernel (the default) or, with `kernel` false, on the engine alone */
  private readonly kernel: boolean;

  constructor(circuit: Rv32iTemplate, elf: Uint8Array | null, kernel = true) {
    this.kernel = kernel;
    setKernelRuns(kernel);
    circuit.subcircuits.forEach(registerSubcircuit);
    let comps = circuit.components;
    if (elf) {
      // (the template's own sizes: a ROM data port preset's ROM is 128 KB)
      const loaded = rv32iImageFromElf(elf, rv32iMemSizesOf(comps));
      if (!loaded.ok) throw new Error(`load: ${loaded.problem.code}`);
      const placed = withRv32iImage(comps, loaded.image);
      if (!Array.isArray(placed)) throw new Error(`load: ${placed.code}`);
      comps = placed;
    }
    this.components = comps;
    this.wires = circuit.wires;
    this.press((c) => isRv32iReset(c), true);
    this.run(1);
    this.press((c) => isRv32iReset(c), false);
    this.cycles = 0;
  }

  /** Sets a part's state (the runner starts again from the parts as they are now) */
  set(match: (c: C) => boolean, state: Partial<C['state']>): void {
    this.sync();
    let found = false;
    this.components = this.components.map((c) => {
      if (!match(c)) return c;
      found = true;
      return { ...c, state: { ...c.state, ...state } };
    });
    if (!found) throw new Error('set: no such part');
    this.dirty = true;
  }

  press(match: (c: C) => boolean, on: boolean): void {
    this.set(match, { on });
  }

  button(id: string, on: boolean): void {
    this.press((c) => c.id === id, on);
  }

  joystick(dx: number, dy: number): void {
    this.set((c) => c.id === 'rv_joystick', { joyX: dx, joyY: dy });
  }

  /** `n` clock cycles (two ticks each) */
  run(n: number): void {
    setKernelRuns(this.kernel);
    if (this.dirty) {
      this.runner.resume(this.components, this.wires, FAST);
      this.dirty = false;
    }
    for (let i = 0; i < 2 * n; i++) {
      if (!this.runner.tick().levelChanged) throw new Error(`cycle ${this.cycles}: no clock edge`);
      const r = this.runner.run();
      if (r.onEngine || r.fastFallback) this.engineRuns++;
    }
    this.cycles += n;
    this.handed = false;
  }

  private handed = true;
  /** The parts as they stand */
  sync(): C[] {
    if (!this.handed) {
      const h = this.runner.hand();
      this.components = h.components;
      this.wires = h.wires;
      this.handed = true;
    }
    return this.components;
  }

  part(id: string): C {
    const c = this.sync().find((x) => x.id === id);
    if (!c) throw new Error(`no part ${id}`);
    return c;
  }

  /** Output `idx` of a part as the last cycle left it, read off the runner without handing the parts out (cheap) */
  word(id: string, idx = 0): number {
    return this.runner.outputWord(id, idx) ?? NaN;
  }

  out(): number {
    return outputOf(this.part('rv_out'));
  }

  halt(): Rv32iHalt | null {
    return rv32iHaltOf(this.sync());
  }

  /** The TTY's text as it shows now */
  tty(): string {
    const s = this.part('rv_tty').state;
    const lines = s.ttyLines ?? [];
    const row = s.ttyRow ?? 0;
    return [...lines.slice(0, row), s.ttyLast ?? ''].join('\n');
  }

  /** The screen as colour numbers 0..15 (-1: a colour not in the palette), rows of RV32I_GAME_SCREEN.width */
  screen(): number[][] {
    const { width, height } = RV32I_GAME_SCREEN;
    const pages = this.part('rv_video').state.videoPages ?? {};
    return Array.from({ length: height }, (_, y) =>
      Array.from({ length: width }, (_, x) => {
        const i = y * width + x;
        return XTERM16.indexOf(pages[String(Math.floor(i / VIDEO_PAGE_SIZE))]?.[i % VIDEO_PAGE_SIZE] ?? 0);
      }),
    );
  }

  /** Runs `step` cycles at a time until `done` holds (true) or `max` cycles pass (false) */
  until(done: () => boolean, max: number, step = 50): boolean {
    const end = this.cycles + max;
    while (this.cycles < end) {
      this.run(step);
      if (done()) return true;
    }
    return false;
  }
}

/** Cells of colour `color` on the screen, as [x, y] */
export const cellsOf = (screen: number[][], color: number): [number, number][] =>
  screen.flatMap((row, y) => row.flatMap((c, x) => (c === color ? [[x, y] as [number, number]] : [])));

export const screenText = (screen: number[][]): string => screen.map((r) => r.map((c) => (c <= 0 ? '.' : c.toString(16))).join('')).join('\n');
