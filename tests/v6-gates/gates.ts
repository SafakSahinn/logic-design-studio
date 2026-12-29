import '../fast-diff/det';
// v6 milestones M1 - M4 (docs/design/v6-hdl-to-gates.md section 10): Verilog -> yosys gate script -> gate graph -> one
// IC sheet of the gate library, for every design of designs.ts:
//   1. the generated IC on a bench (a switch on every input, ONE / ZERO at 1 / 0), compiled for the kernel (it must
//      flatten), against the netlist simulator (src/netlist) on the same BLIF: every input vector when the inputs have
//      at most 12 bits, otherwise random ones. The netlist simulator has no memories: for a design with memory parts
//      the reference is the same design synthesized with its memories as flip-flops (yosys memory_map), and an output
//      bit it leaves undefined (a word never written) is not compared;
//   2. every style of one circuit gives the same outputs on the same vectors;
//   3. the sheet holds gate-library part types only;
//   4. (milestone M4) a design too big for one sheet is a tree of ICs: every sheet holds at most SHEET_LIMIT parts, no
//      two of its parts overlap, no input pin is left open and its wires cross at most CROSSINGS_PER_PART times a part
//      (bench.ts checkTree, layout.ts), the kernel still flattens the whole tree, and a second run gives the same tree.
// A whole CPU runs through cpu.ts (run.mjs --cpu).
// yosys is the pinned WebAssembly build (@yowasp/yosys), the one the app falls back to without a native yosys.
// Exits with code 1 on any difference.
// usage (bundled by run.mjs): node gates.js [design filter]
import { setKernelRuns } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { synthesizeVerilog } from '../../src/hdl/verilog/synth';
import { synthesizeVhdl } from '../../src/hdl/vhdl/synth';
import { netlistFromStored } from '../../src/hdl/stored';
import { compileNetlist } from '../../src/netlist';
import { hdlToGates, type GateBuild } from '../../src/gatesynth';
import type { StoredNetlist } from '../../src/hdl/types';
import { Bench, checkTree, cycles, ghdlFound, Reference, run, vectors } from './bench';
import { DESIGNS } from './designs';

setKernelRuns(false);

const FILTER = process.argv[2] ?? '';

let failed = 0;
const fail = (what: string) => {
  failed++;
  if (failed <= 20) console.log(`  FAIL ${what}`);
};

const firstStyle = new Map<string, { style: string; results: string[] }>();

for (const d of DESIGNS) {
  const tag = `${d.circuit} (${d.style})`;
  if (FILTER && !tag.includes(FILTER)) continue;
  const before = failed;
  const t0 = process.hrtime.bigint();
  if (d.style === 'vhdl' && !ghdlFound) {
    console.log(`skip ${tag}: ghdl is not installed`);
    continue;
  }
  let build: GateBuild;
  let netlist: StoredNetlist;
  let notes: string[];
  try {
    const r = await hdlToGates(run, d.source, { id: `sub_v6test_${d.circuit}_${d.style}` }, { language: d.style === 'vhdl' ? 'vhdl' : 'verilog' });
    if (!r.ok) {
      fail(`${tag}: synthesis failed at ${r.stage}: ${r.diagnostics.map((x) => x.message).join(' | ')}`);
      continue;
    }
    ({ build, netlist } = r);
    notes = r.notes.map((n) => n.code);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (d.error && code === d.error) console.log(`ok   ${tag.padEnd(26)} refused: ${(e as Error).message}`);
    else fail(`${tag}: ${(e as Error).message}${d.error ? ` (wanted the error ${d.error})` : ''}`);
    continue;
  }
  const tSynth = Number((process.hrtime.bigint() - t0) / 1_000_000n);
  if (d.error) {
    fail(`${tag}: built, but the error ${d.error} was wanted`);
    continue;
  }
  if ((d.note ?? '') !== notes.join(',')) fail(`${tag}: notes [${notes.join(', ')}], wanted [${d.note ?? ''}]`);
  if (d.memories !== undefined && build.stats.memories !== d.memories) fail(`${tag}: ${build.stats.memories} memory parts, wanted ${d.memories}`);
  // the reference: the netlist simulator on the same BLIF, or with memory parts on the design with its memories as
  // flip-flops (the netlist simulator has no memories)
  let refNetlist = netlist;
  if (build.stats.memories > 0) {
    const opts = { gates: true, gateMemories: 'flipFlops' } as const;
    const again = d.style === 'vhdl' ? await synthesizeVhdl(run, d.source, opts) : await synthesizeVerilog(run, d.source, opts);
    if (!again.ok) {
      fail(`${tag}: the flip-flop reference failed at ${again.stage}`);
      continue;
    }
    refNetlist = again.netlist;
  }
  build.defs.forEach(registerSubcircuit);
  const worstCross = checkTree(build, 'sub_v6test_', tag, fail, !!process.env.V6_CROSS);
  if (d.tree && build.stats.levels < 2) fail(`${tag}: one sheet, a tree of ICs was wanted`);
  if (d.tree) {
    // the same HDL gives the same tree, part for part
    const again = await hdlToGates(run, d.source, { id: `sub_v6test_${d.circuit}_${d.style}` }, { language: 'verilog' });
    if (!again.ok || JSON.stringify(again.build.defs) !== JSON.stringify(build.defs)) fail(`${tag}: a second run gives another tree`);
  }
  const bench = new Bench(build.top);
  if (!bench.flat) fail(`${tag}: the kernel does not flatten the IC`);
  const fixed: Record<string, number> = {};
  if (build.onePort) fixed[build.onePort] = 1;
  if (build.zeroPort) fixed[build.zeroPort] = 0;
  const mirror = (v: Record<string, number>) => {
    const m: Record<string, number> = {};
    for (const [data, port] of Object.entries(build.dataPorts)) m[data] = v[port];
    return m;
  };

  const ports = netlist.inputs;
  const outs = netlist.outputs.map((p) => p.name);
  const ref = new Reference(ports, outs, compileNetlist(netlistFromStored(refNetlist)));
  const vs = d.clock ? cycles(ports, d.circuit, d.clock) : vectors(ports, d.circuit);
  const results: string[] = [];
  let shown = 0;
  /** Output values compared (the reference's defined ones) and all of them */
  let compared = 0;
  let total = 0;
  for (const v of vs) {
    const got = bench.set({ ...v, ...mirror(v), ...fixed });
    const want = ref.set(v);
    // (an output the reference leaves undefined, a word never written, is not compared)
    const g = outs.map((n) => (Number.isNaN(want[n]) ? 'x' : got[n])).join(',');
    const w = outs.map((n) => (Number.isNaN(want[n]) ? 'x' : want[n])).join(',');
    total += outs.length;
    compared += outs.filter((n) => !Number.isNaN(want[n])).length;
    results.push(w);
    if (g !== w && shown++ < 3) fail(`${tag}: inputs ${JSON.stringify(v)}: circuit ${g}, netlist ${w}`);
  }
  // (a reference left undefined most of the time would compare next to nothing)
  if (compared < total * 0.75) fail(`${tag}: only ${compared} of ${total} output values are defined in the reference`);
  const first = firstStyle.get(d.circuit);
  if (!first) firstStyle.set(d.circuit, { style: d.style, results });
  else {
    const k = results.findIndex((r, i) => r !== first.results[i]);
    if (k >= 0) fail(`${tag}: differs from the ${first.style} style at ${JSON.stringify(vs[k])}: ${results[k]} vs ${first.results[k]}`);
  }
  const st = build.stats;
  const tree = st.levels > 1 ? `  tree ${st.ics} ICs ${st.levels} levels max ${st.maxParts} parts` : '';
  console.log(
    `${failed === before ? 'ok  ' : 'FAIL'} ${tag.padEnd(26)} ${String(vs.length).padStart(5)}   ${String(st.flipFlops).padStart(3)} FF ${String(st.gates).padStart(4)} gates ${String(st.nots).padStart(3)} NOT ${String(st.muxes).padStart(3)} MUX ${String(st.memories).padStart(2)} MEM  ${String(st.parts).padStart(4)} parts  depth ${String(st.depth).padStart(2)}  cross ${worstCross}  yosys ${tSynth} ms${tree}`,
  );
}

console.log(failed ? `\n${failed} failure(s)` : '\nall v6 gate designs match');
process.exitCode = failed ? 1 : 0;
