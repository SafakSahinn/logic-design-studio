import '../fast-diff/det';
// v6 milestone M7: the samples "SERV from Verilog" and "PicoRV32 from Verilog" as they open (src/presets/rv32i/
// hdlSamples), with the shipped ICs (read from the files, as the app's preset loads them): the console's core IC is
// the shipped top, every generated IC still has its origin from the sample's Verilog part (so "Expand to gates" on the
// part replaces them without a question), the tree keeps the gate library's rules, the part holds the shipped text
// with the adapter's pins, the console flattens on the kernel with the part beside it, and the looped demo prints on
// the TTY what Rv32imCore prints running it, all of it on the compiled kernel.
// usage (by samples.mjs check): node preset.js <serv|pico>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CircuitComponentInstance, CustomSubcircuit } from '../../src/types/circuit';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine } from '../../src/kernel/engine';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { ttyAdd } from '../../src/parts/tty/model';
import { partState } from '../../src/parts/verilogEntity/model';
import { RV32I_HDL_ADAPTERS, type Rv32iHdlCoreName } from '../../src/presets/rv32i/hdlCore';
import { RV32I_GATE_DEMO_WORDS } from '../../src/presets/rv32i/gateTemplate';
import { rv32iHdlSample, RV32I_HDL_SAMPLE_CLOCK_HZ } from '../../src/presets/rv32i/hdlSamples';
import { HDL_SAMPLE_PART_ID } from '../../src/presets/rv32i/hdlSamples/ids';
import { SERV_SAMPLE_VERILOG } from '../../src/presets/rv32i/hdlSamples/serv.verilog';
import { PICO_SAMPLE_VERILOG } from '../../src/presets/rv32i/hdlSamples/pico.verilog';
import { generatedBase, isGeneratedId, unedited } from '../../src/hdlGates/origin';
import type { GateBuild } from '../../src/gatesynth';
import { RefBus } from '../rv32i/refBus';
import { checkTree } from '../v6-gates/bench';

type C = CircuitComponentInstance;
const FAST = { timing: 'fast' } as const;
const core = process.argv[2] as Rv32iHdlCoreName;
if (!RV32I_HDL_ADAPTERS[core]) throw new Error('usage: preset.js <serv|pico>');
const dir = join(process.env.LDS_ROOT ?? process.cwd(), 'src', 'presets', 'rv32i', 'hdlSamples');
const verilog = core === 'serv' ? SERV_SAMPLE_VERILOG : PICO_SAMPLE_VERILOG;

let failed = 0;
const fail = (what: string) => {
  failed++;
  console.log(`  FAIL ${what}`);
};

// ---- the shipped ICs ----

const defs = JSON.parse(readFileSync(join(dir, `${core}.ics.json`), 'utf8')) as CustomSubcircuit[];
const shipped = JSON.parse(readFileSync(join(dir, `${core}.core.json`), 'utf8')) as Omit<GateBuild, 'defs'>;
const source = `part:${HDL_SAMPLE_PART_ID}`;
const base = generatedBase(RV32I_HDL_ADAPTERS[core].top, source);
const top = defs[defs.length - 1];
if (top.id !== base || shipped.top.id !== base) fail(`the top IC is ${top.id} (core.json ${shipped.top.id}), want ${base}`);
if (JSON.stringify(shipped.top) !== JSON.stringify(top)) fail('core.json\'s top IC is not the last of ics.json');
for (const d of defs) if (isGeneratedId(d.id, base) && !unedited(d, source)) fail(`${d.id}: not as generated from ${source} (origin ${JSON.stringify(d.origin)?.slice(0, 120)})`);
checkTree({ ...shipped, defs }, base, core, fail);
defs.forEach(registerSubcircuit);

// ---- the preset ----

const t0 = process.hrtime.bigint();
const sample = rv32iHdlSample(core);
const ms = Number(process.hrtime.bigint() - t0) / 1e6;
const byId = (comps: C[], id: string) => {
  const c = comps.find((x) => x.id === id);
  if (!c) throw new Error(`no part ${id}`);
  return c;
};
if (sample.subcircuits.length) fail('the preset brings ICs of its own (they load with loadSubcircuits)');
const ic = byId(sample.components, 'rv_core');
if (ic.state.subcircuitId !== base) fail(`rv_core is ${String(ic.state.subcircuitId)}, want ${base}`);
const part = byId(sample.components, HDL_SAMPLE_PART_ID);
if (part.type !== 'verilogEntity') fail(`${HDL_SAMPLE_PART_ID} is a ${part.type}`);
if (partState(part).verilog !== verilog) fail('the Verilog part does not hold the shipped text');
const names = (pins: { name?: string }[]) => pins.map((p) => p.name).join(',');
if (names(part.inputs) !== 'clk,rst,hold,rdat' || names(part.outputs) !== 'adr,wdat,be,we,fetch,ack,sys')
  fail(`the Verilog part's pins: ${names(part.inputs)} -> ${names(part.outputs)}`);
const clock = byId(sample.components, 'rv_clk');
if (clock.state.clockRateHz !== RV32I_HDL_SAMPLE_CLOCK_HZ[core]) fail(`clock rate ${String(clock.state.clockRateHz)}`);
const engine = KernelEngine.compile(sample.components, sample.wires);
if (!engine) fail('not compiled for the kernel');
else if (!engine.isFlat()) fail('the kernel does not flatten the console');

// ---- the demo, against Rv32imCore ----

const rom = new Uint8Array(64 * 1024);
RV32I_GATE_DEMO_WORDS.forEach((w, i) => {
  for (let b = 0; b < 4; b++) rom[i * 4 + b] = (w >>> (8 * b)) & 0xff;
});
// one round of the looped demo: until it jumps back to _start
const bus = new RefBus(rom, new Uint8Array(0), 'ignore');
const cpu = new Rv32imCore(bus);
cpu.toggleRun();
let instructions = 0;
do {
  cpu.tick();
  instructions++;
} while ((cpu.pc >>> 0) !== 0 && instructions < 100_000);
const tty = byId(sample.components, 'rv_tty');
let want = { ttyLines: tty.state.ttyLines!.map(() => ''), ttyRow: 0, ttyLast: '' };
for (const ch of bus.tty) want = ttyAdd(want, tty.state.ttyCols ?? 32, ch);
if (!bus.tty.length) fail('the reference printed nothing');

setKernelRuns(true);
const first = simulateCircuit(sample.components, sample.wires, undefined, FAST);
const rn = createClockRunner();
rn.resume(first.components, first.wires, FAST);
let comps = first.components;
let cycles = 0;
let engineRuns = 0;
let done = false;
const wantTty = JSON.stringify(want);
const maxCycles = instructions * (core === 'serv' ? 80 : 10);
const started = process.hrtime.bigint();
const ttyOf = (cs: C[]) => {
  const t = byId(cs, 'rv_tty').state;
  return JSON.stringify({ ttyLines: t.ttyLines, ttyRow: t.ttyRow, ttyLast: t.ttyLast });
};
while (cycles < maxCycles && !done) {
  for (let k = 0; k < 2; k++) {
    if (!rn.tick().levelChanged) continue;
    const res = rn.run();
    if (res.onEngine || res.fastFallback) engineRuns++;
    if (k === 0) comps = res.components;
  }
  cycles++;
  // (often enough to see the round's last screen before the next round prints over it: PicoRV32 starts it within
  // a few hundred cycles)
  if (cycles % 20 === 0) done = ttyOf(comps) === wantTty;
}
const msRun = Number(process.hrtime.bigint() - started) / 1e6;
setKernelRuns(false);
if (!done) fail(`the TTY after ${cycles} cycles: ${ttyOf(comps)}, want ${JSON.stringify(want)}`);
if (byId(comps, 'rv_halted').outputs[0].value === 1) fail('the console halted (the looped demo never ends)');
if (engineRuns) fail(`${engineRuns} runs on the engine (not compiled)`);
console.log(
  `${failed ? 'FAIL' : 'ok  '} ${core} sample: ${defs.length} ICs, preset built in ${Math.round(ms)} ms; one round of the demo (${instructions} instructions, ${bus.tty.length} TTY characters) in ${cycles} cycles, ${Math.round((cycles / msRun) * 1000)} cycles/s`,
);
process.exitCode = failed ? 1 : 0;
