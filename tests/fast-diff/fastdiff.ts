import './det';
// Fast mode against unit delay (7g-5c-3, made permanent in 7g-5c-4c). One process runs every circuit in one mode
// (FAST_DIFF_TIMING = unit or fast) and prints one line per circuit; run.mjs runs both modes and compares the lines.
//
// A line: name, then "fast" or "fallback" (fast mode ran unit delay: a loop of pure parts), then a hash of the
// circuit after the first run and after each clock tick (simulateCircuit per tick, as the run loop does), then the
// same for the manual single step (simulateCircuitStep until nothing changes, per tick), then the same ticks through the
// canvas loop's clock runner (createClockRunner, warm starts on; 7g-5f-1). A hash ends in "!" when the run oscillated.
//
// Circuits: the presets; random circuits of every part type but the IC (random wiring: feedback, several drivers,
// width errors), as in the 7g-1 differential test; random circuits of gates, flip-flops and the starter ICs (full
// adder, 2-to-1 multiplexer, SR latch), so pure ICs (7g-5c-4b) and ICs with state or a loop run in fast mode.
import { resetDet } from './det';
import { createHash } from 'node:crypto';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import {
  createClockRunner,
  setRtcClock,
  simulateCircuit,
  simulateCircuitStep,
  tickClocks,
  type SimulationOptions,
} from '../../src/utils/circuitEngine';
import { COMPONENT_CATALOG, createComponentInstance } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { createSubcircuitInstance, getSubcircuitDefinition, registerSubcircuit } from '../../src/utils/subcircuitManager';
import { setTtlClock } from '../../src/parts/ttl/chips';
import { COMPACT_PART_IDS, DISPLAY_CHIP_IDS } from '../../src/parts/ids';
import { resetCpuRuntimeForTests as resetNios2 } from '../../src/parts/nios2/runtime';
import { resetCpuRuntimeForTests as resetRv32im } from '../../src/parts/rv32im/runtime';
import { resetDmaRuntimeForTests } from '../../src/parts/socDma/runtime';
import { resetJtagUartRuntimeForTests } from '../../src/parts/socJtagUart/runtime';
import { resetPioRuntimeForTests } from '../../src/parts/socPio/runtime';
import { resetVgaRuntimeForTests } from '../../src/parts/socVga/runtime';
import { resetSocRuntimeForTests } from '../../src/parts/shared/socRuntime';

type C = CircuitComponentInstance;
type W = CircuitWire;

// The real-time clock and the TTL chips' wall clock (a 74123's pulse) frozen, as det.ts freezes Date.now
setRtcClock(() => 1_700_000_000_000);
setTtlClock(() => 1_700_000_000_000);
const OPTS: SimulationOptions | undefined = process.env.FAST_DIFF_TIMING === 'fast' ? { timing: 'fast' } : undefined;
const FUZZ = Number(process.env.FAST_DIFF_FUZZ ?? 3000);
const IC_FUZZ = Number(process.env.FAST_DIFF_IC_FUZZ ?? 600);
const h = (o: unknown) => createHash('sha1').update(JSON.stringify(o)).digest('hex').slice(0, 16);
const print = (s: string) => process.stdout.write(s + '\n');
const strip = (w: W[]) => w.map(({ oscillating: _o, ...r }) => r);

/**
 * Seeds the PRNG and empties what the SoC parts and processors keep outside the circuit (buses, memories, FIFOs,
 * cores; 7g-5f-1), so each path of a circuit starts from the same state and not from what the previous path left
 */
function fresh() {
  resetDet(7);
  resetNios2();
  resetRv32im();
  resetDmaRuntimeForTests();
  resetJtagUartRuntimeForTests();
  resetPioRuntimeForTests();
  resetVgaRuntimeForTests();
  resetSocRuntimeForTests();
}

function trace(comps: C[], wires: W[], ticks: number) {
  fresh();
  const out: string[] = [];
  let fallback = false;
  try {
    let s = simulateCircuit(comps, wires, undefined, OPTS);
    fallback ||= !!s.fastFallback;
    out.push(h([s.components, strip(s.wires)]) + (s.oscillating ? '!' : ''));
    for (let t = 1; t <= ticks; t++) {
      s = simulateCircuit(tickClocks(s.components), s.wires, undefined, OPTS);
      fallback ||= !!s.fastFallback;
      out.push(h([s.components, strip(s.wires)]) + (s.oscillating ? '!' : ''));
    }
  } catch (e) {
    out.push(`ERR ${(e as Error).message}`);
  }
  return { out, fallback };
}

/**
 * The run loop's path (7g-5f-1): the first run as trace's, then each tick through one clock runner, driven as the
 * canvas loop drives it (a run only when a clock's level changed, the shown lists handed out and resumed from)
 */
let warmStarts = 0;
let runnerRuns = 0;
function runner(comps: C[], wires: W[], ticks: number) {
  fresh();
  const out: string[] = [];
  try {
    const s = simulateCircuit(comps, wires, undefined, OPTS);
    out.push(h([s.components, strip(s.wires)]) + (s.oscillating ? '!' : ''));
    const rn = createClockRunner();
    let shown = { components: s.components, wires: s.wires };
    let osc = !!s.oscillating;
    for (let t = 1; t <= ticks; t++) {
      rn.resume(shown.components, shown.wires, OPTS);
      if (rn.tick().levelChanged) {
        runnerRuns++;
        osc = !!rn.run().oscillating;
      }
      shown = rn.hand();
      out.push(h([shown.components, strip(shown.wires)]) + (osc ? '!' : ''));
    }
    warmStarts += rn.warmStarts();
  } catch (e) {
    out.push(`ERR ${(e as Error).message}`);
  }
  return out;
}

function steps(comps: C[], wires: W[], ticks: number) {
  fresh();
  const out: string[] = [];
  try {
    let c = comps;
    let w = wires;
    const limit = comps.length + 10;
    for (let t = 0; t <= Math.min(ticks, 12); t++) {
      if (t > 0) c = tickClocks(c);
      let i = 0;
      for (; i < limit; i++) {
        const s = simulateCircuitStep(c, w, OPTS);
        c = s.components;
        w = s.wires;
        if (!s.hasChanged) break;
      }
      out.push(h([c, strip(w)]) + (i === limit ? '!' : ''));
    }
  } catch (e) {
    out.push(`ERR ${(e as Error).message}`);
  }
  return out;
}

function runCase(name: string, comps: C[], wires: W[], ticks: number) {
  const r = trace(comps, wires, ticks);
  print(`${name}\t${r.fallback ? 'fallback' : 'fast'}\t${r.out.join(' ')}\t${steps(comps, wires, ticks).join(' ')}\t${runner(comps, wires, ticks).join(' ')}`);
}

/** Random wiring: most inputs get a random output (some two, some none) */
function wireRandomly(prefix: string, comps: C[]): W[] {
  const rnd = (n: number) => Math.floor(Math.random() * n);
  const outs = comps.flatMap((c) => c.outputs.map((p) => [c, p] as const));
  const wires: W[] = [];
  let wid = 0;
  for (const c of comps) {
    for (const p of c.inputs) {
      if (outs.length === 0 || Math.random() < 0.12) continue;
      const drivers = Math.random() < 0.08 ? 2 : 1;
      for (let d = 0; d < drivers; d++) {
        const [oc, op] = outs[rnd(outs.length)];
        wires.push({ id: `${prefix}_w${wid++}`, fromCompId: oc.id, fromPinId: op.id, toCompId: c.id, toPinId: p.id, value: 0 } as W);
      }
    }
  }
  return wires;
}

// The presets' own IC definitions (the RV32I template's unit ICs), as loading a preset adds them
for (const p of CIRCUIT_PRESETS) p.subcircuits?.forEach(registerSubcircuit);
for (const p of CIRCUIT_PRESETS) runCase(`preset:${p.id}`, p.components, p.wires, 48);

// Random circuits of every part type but the IC (the cases and their order are those of the scratch rig of 7g-5c-3)
// The small switch and the other compact variants (a part's behaviour in a smaller body, added after the baseline) are
// left out, so the cases stay those of the baseline; the kernel-diff test covers them (sss*, cv*). So are the VGA parts
// (covered by kernel-diff vga* and test:vga), the UART and the Terminal (kernel-diff ut*) and the display chips such as
// the tile and sprite graphics processor (kernel-diff ts*), all added after the baseline
// The range check (kernel-diff range*) came later still, and the OS machine (no pins, not on the circuit's clock;
// test:os-machine) after it
const compact = new Set<string>(['switchSmall', ...COMPACT_PART_IDS, 'vgaTiming', 'vgaMonitor', 'vgaText', 'uart', 'terminal', ...DISPLAY_CHIP_IDS, 'rangeCheck', 'osMachine']);
const types = Object.keys(COMPONENT_CATALOG).filter((t) => t !== 'subcircuit' && !compact.has(t));
for (let k = 0; k < FUZZ; k++) {
  resetDet(1000 + k);
  const rnd = (n: number) => Math.floor(Math.random() * n);
  const comps: C[] = [];
  const size = 4 + rnd(14);
  try {
    comps.push(createComponentInstance('clock' as never, 0, 0, 'clk', `f${k}_clk`));
    comps.push(createComponentInstance('clock' as never, 400, 0, 'clk2', `f${k}_clk2`));
    for (let i = 0; i < size; i++) {
      const type = types[(k * 7 + i * 13 + rnd(types.length)) % types.length];
      comps.push(createComponentInstance(type as never, 800 + 400 * i, 400 * (1 + (i % 5)), undefined, `f${k}_c${i}`));
    }
  } catch {
    continue;
  }
  const wires = wireRandomly(`f${k}`, comps);
  runCase(`fuzz${k} [${comps.map((c) => c.type).join(',')}]`, comps, wires, 24);
}

// Random circuits with the starter ICs among gates and flip-flops
const IC_IDS = ['sub_builtin_full_adder', 'sub_builtin_mux2', 'sub_builtin_sr_latch'];
const IC_POOL = ['and', 'or', 'xor', 'nand', 'not', 'buffer', 'flipFlopD', 'flipFlopT', 'ic', 'ic', 'ic'];
for (let k = 0; k < IC_FUZZ; k++) {
  resetDet(50000 + k);
  const rnd = (n: number) => Math.floor(Math.random() * n);
  const comps: C[] = [];
  const names: string[] = [];
  comps.push(createComponentInstance('clock' as never, 0, 0, 'clk', `i${k}_clk`));
  comps.push(createComponentInstance('clock' as never, 400, 0, 'clk2', `i${k}_clk2`));
  const size = 3 + rnd(10);
  for (let i = 0; i < size; i++) {
    const type = IC_POOL[rnd(IC_POOL.length)];
    const x = 800 + 400 * i;
    const y = 400 * (1 + (i % 5));
    if (type === 'ic') {
      const id = IC_IDS[rnd(IC_IDS.length)];
      comps.push(createSubcircuitInstance(getSubcircuitDefinition(id)!, x, y));
      names.push(id.replace('sub_builtin_', 'ic:'));
    } else {
      comps.push(createComponentInstance(type as never, x, y, undefined, `i${k}_c${i}`));
      names.push(type);
    }
  }
  const wires = wireRandomly(`i${k}`, comps);
  runCase(`icfuzz${k} [${names.join(',')}]`, comps, wires, 24);
}

// The runner's warm starts are what the RUNDIFF check is about: too few and it would pass without testing them
if (warmStarts < runnerRuns / 2) {
  process.stderr.write(`only ${warmStarts} of ${runnerRuns} clock runner runs started warm (expected half or more)\n`);
  process.exitCode = 1;
}
