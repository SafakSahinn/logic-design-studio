// EXPERIMENTAL (v3 roadmap measurement, docs/design/v3-gate-level-rv32i.md): the speed of one variant of the RV32I
// template (the unit ICs swap.ts picks): cycles a second through the clock runner as the canvas drives it, the
// kernel's flat part / net counts and waves a run. Prints one JSON line.
// usage (by run.mjs): node speed.js [cycles]
import { gates } from './swap';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { rv32iUnits } from '../../src/presets/rv32i/units';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine } from '../../src/kernel/engine';
import { assemble } from '../../src/soc/asm/assembler';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { rv32iTemplate } from '../../src/presets/rv32i/template';
import { partCounts } from './gateUnits';
import { repairWires } from '../../src/utils/wiringEngine';
import { kernelGateFast } from '../../src/kernel/gateFast';

const u = rv32iUnits();
if (process.env.V3_ROUTE === '1') route();
else speed(Number(process.argv[2] ?? 4000));

/** V3_ROUTE=1: how long the wire router takes on each unit IC's inside (what opening the IC on the canvas costs) */
function route() {
  const out: Record<string, { parts: number; wires: number; ms: number }> = {};
  for (const [name, def] of Object.entries(u)) {
    const t0 = process.hrtime.bigint();
    repairWires(def.wires, def.components);
    out[name] = { parts: def.components.length, wires: def.wires.length, ms: Math.round(Number(process.hrtime.bigint() - t0) / 1e6) };
  }
  console.log(JSON.stringify({ gates: gates.join(',') || 'rtl', route: out }));
}

function speed(cycles: number) {
  const SPEED = `
_start:
  lui s0, 0x10000
loop:
  addi a0, a0, 1
  sw a0, 0(s0)
  lw a1, 0(s0)
  xor a2, a1, a0
  bnez a2, _start
  slli a3, a0, 3
  add a4, a4, a3
  j loop
`;
  const r = assemble(SPEED, rv32imAssembler);
  if (!r.ok || !r.image) throw new Error('assemble');
  const rom = new Uint8Array(4096);
  for (const ch of r.image.chunks) rom.set(ch.data, ch.address);
  const words: number[] = [];
  for (let i = 0; i < 64; i += 4) words.push((rom[i] | (rom[i + 1] << 8) | (rom[i + 2] << 16) | (rom[i + 3] << 24)) >>> 0);
  const t = rv32iTemplate(words, []);
  t.subcircuits.forEach(registerSubcircuit);

  // The kernel the runner compiles (its flat part and net counts) and the waves it runs
  type Peek = { count: number; nets: unknown[]; flat?: unknown };
  let engine: Peek | undefined;
  const compile = KernelEngine.compile;
  KernelEngine.compile = (...args: Parameters<typeof compile>) => {
    const e = compile.apply(KernelEngine, args);
    if (e) engine = e as unknown as Peek;
    return e;
  };
  const proto = KernelEngine.prototype as unknown as { slice: () => boolean };
  const slice = proto.slice;
  let waves = 0;
  proto.slice = function (this: unknown) {
    waves++;
    return slice.call(this);
  };

  setKernelRuns(true);
  const FAST = { timing: 'fast' } as const;
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  let onEngine = 0;
  let runs = 0;
  const step = (n: number) => {
    for (let k = 0; k < 2 * n; k++) {
      if (!rn.tick().levelChanged) continue;
      const res = rn.run();
      runs++;
      if (res.onEngine || res.fastFallback) onEngine++;
    }
  };
  const warm = Math.min(200, cycles);
  step(warm);
  waves = 0;
  runs = 0;
  const started = process.hrtime.bigint();
  step(cycles);
  const ms = Number(process.hrtime.bigint() - started) / 1e6;
  // the hand-out the app does after a batch, timed apart
  const h0 = process.hrtime.bigint();
  const end = rn.hand().components;
  let handMs = Number(process.hrtime.bigint() - h0) / 1e6;
  // V3_HANDS=n: n batches of 25 cycles, each handed out as the canvas does; the median hand-out
  const nh = Number(process.env.V3_HANDS ?? 0);
  if (nh > 0) {
    const ts: number[] = [];
    for (let i = 0; i < nh; i++) {
      step(25);
      const t1 = process.hrtime.bigint();
      rn.hand();
      ts.push(Number(process.hrtime.bigint() - t1) / 1e6);
    }
    ts.sort((a, b) => a - b);
    handMs = ts[Math.floor(ts.length / 2)];
  }
  setKernelRuns(false);
  const pcu = end.find((c) => c.id === 'rv_pcu');
  const pc = (pcu?.outputs[0].bits ?? []).reduce<number>((v, b, i) => v + (b === 1 ? 2 ** i : 0), 0);
  const insideParts = t.subcircuits.reduce((n, d) => n + d.components.length, 0);
  const perUnit = Object.fromEntries(Object.entries(u).map(([k, d]) => [k, d.components.length]));
  console.log(
    JSON.stringify({
      gates: gates.join(',') || 'rtl',
      gateFast: kernelGateFast(),
      cycles,
      ms: Math.round(ms),
      rate: Math.round((cycles / ms) * 1000),
      handMs: Math.round(handMs * 10) / 10,
      runs,
      wavesPerRun: Math.round((waves / Math.max(1, runs)) * 100) / 100,
      flat: !!engine?.flat,
      kernelParts: engine?.count,
      kernelNets: engine?.nets.length,
      topParts: t.components.length,
      insideParts,
      perUnit,
      aluCounts: gates.includes('alu') ? partCounts(u.alu) : undefined,
      regsCounts: gates.includes('regs') ? partCounts(u.regs) : undefined,
      pc,
      onEngine,
    }),
  );
}
