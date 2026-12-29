import '../fast-diff/det';
// v6 milestone M4 / M5 (docs/design/v6-hdl-to-gates.md sections 7 - 10): a whole CPU (SERV, PicoRV32) from its
// Verilog files to a tree of gate-library ICs. Checks what the design tests check on every sheet (checkTree: part
// types, at most SHEET_LIMIT parts, layout), that the kernel flattens the whole tree, and runs clock cycles with random
// inputs against the netlist simulator on the same BLIF (for a design with memory parts: on the design with its
// memories as flip-flops). The files are read in the order given; the top module is the last one nothing instantiates.
// usage (bundled by run.mjs): node cpu.js [--cycles N] [--clock clk] [--reset name] <file.v> ...
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { setKernelRuns } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { synthesizeVerilog } from '../../src/hdl/verilog/synth';
import { netlistFromStored } from '../../src/hdl/stored';
import { compileNetlist } from '../../src/netlist';
import { hdlToGates } from '../../src/gatesynth';
import { Bench, checkTree, cycles, Reference, run } from './bench';

setKernelRuns(false);

const args = process.argv.slice(2);
const opt = (name: string, dflt: string) => {
  const i = args.indexOf(name);
  if (i < 0) return dflt;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const CYCLES = Number(opt('--cycles', '300'));
const CLOCK = opt('--clock', 'clk');
const RESET = opt('--reset', '');
const files = args;
if (!files.length) throw new Error('usage: cpu.js [--cycles N] [--clock clk] [--reset name] <file.v> ...');
const source = files.map((f) => readFileSync(f, 'utf8')).join('\n');
const name = basename(files[files.length - 1]).replace(/\.\w+$/, '');

let failed = 0;
const fail = (what: string) => {
  failed++;
  if (failed <= 30) console.log(`  FAIL ${what}`);
};
const ms = (t: bigint) => Number((process.hrtime.bigint() - t) / 1_000_000n);

const t0 = process.hrtime.bigint();
const r = await hdlToGates(run, source, { id: `sub_v6cpu_${name}` }, { language: 'verilog' });
if (!r.ok) {
  console.log(`synthesis failed at ${r.stage}: ${r.diagnostics.map((x) => x.message).join(' | ')}`);
  process.exit(1);
}
const { build } = r;
const st = build.stats;
console.log(`${name}: generated in ${ms(t0)} ms${r.notes.length ? ` (notes: ${r.notes.map((n) => n.code).join(', ')})` : ''}`);
console.log(`  ${st.flipFlops} FF ${st.gates} gates ${st.nots} NOT ${st.muxes} MUX ${st.memories} MEM, depth ${st.depth}`);
console.log(`  tree: ${st.ics} ICs, ${st.levels} levels, top ${st.parts} parts, fullest sheet ${st.maxParts} parts`);

build.defs.forEach(registerSubcircuit);
const worst = checkTree(build, `sub_v6cpu_`, name, fail, !!process.env.V6_CROSS);
console.log(`  most wire crossings on one sheet: ${worst}`);

const t1 = process.hrtime.bigint();
const bench = new Bench(build.top);
console.log(`  compiled for the kernel in ${ms(t1)} ms, ${bench.flat ? 'flat' : 'NOT FLAT'}`);
if (!bench.flat) fail(`${name}: the kernel does not flatten the tree`);

let refNetlist = r.netlist;
if (st.memories > 0) {
  const again = await synthesizeVerilog(run, source, { gates: true, gateMemories: 'flipFlops' });
  if (!again.ok) throw new Error(`the flip-flop reference failed at ${again.stage}`);
  refNetlist = again.netlist;
}
const ports = r.netlist.inputs;
const outs = r.netlist.outputs.map((p) => p.name);
const ref = new Reference(ports, outs, compileNetlist(netlistFromStored(refNetlist)));
const fixed: Record<string, number> = {};
if (build.onePort) fixed[build.onePort] = 1;
if (build.zeroPort) fixed[build.zeroPort] = 0;
const vs = cycles(ports, name, CLOCK, CYCLES);
if (RESET) {
  // the reset input: on in the first cycles, then now and then (cycles does that for names it knows as resets); a
  // name ending in n is active low (resetn)
  const low = /n$/.test(RESET);
  let k = 0;
  for (let i = 0; i < vs.length; i += 2, k++) {
    const on = (k < 2 || k % 97 === 0 ? 1 : 0) ^ (low ? 1 : 0);
    vs[i][RESET] = on;
    vs[i + 1][RESET] = on;
  }
}
const t2 = process.hrtime.bigint();
let shown = 0;
let compared = 0;
let total = 0;
for (const v of vs) {
  const m: Record<string, number> = {};
  for (const [data, port] of Object.entries(build.dataPorts)) m[data] = v[port];
  const got = bench.set({ ...v, ...m, ...fixed });
  const want = ref.set(v);
  const g = outs.map((n) => (Number.isNaN(want[n]) ? 'x' : got[n])).join(',');
  const w = outs.map((n) => (Number.isNaN(want[n]) ? 'x' : want[n])).join(',');
  total += outs.length;
  compared += outs.filter((n) => !Number.isNaN(want[n])).length;
  if (g !== w && shown++ < 3) fail(`${name}: inputs ${JSON.stringify(v)}: circuit ${g}, netlist ${w}`);
}
console.log(`  ${vs.length / 2} cycles against the netlist simulator in ${ms(t2)} ms, ${compared} of ${total} output values defined`);
if (compared < total * 0.5) fail(`${name}: only ${compared} of ${total} output values are defined in the reference`);
console.log(failed ? `\n${failed} failure(s)` : `\n${name} matches`);
process.exitCode = failed ? 1 : 0;
