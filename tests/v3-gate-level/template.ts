import '../fast-diff/det';
// The v3 gate-level template preset (src/presets/rv32i/gateTemplate.ts: all eight unit ICs at gate level) against the
// RTL template, in lockstep: both run the preset's program (the demo in a loop) through the clock runner as the canvas
// drives it (fast mode, compiled kernel), and after every clock cycle the PC, x1..x31, OUT and the TTY must match. The
// gate-level circuit must hold no RTL unit, compile flat (no IC kept nested) and never fall back to the engine. Also:
// the looping demo is the demo source with its EXIT store replaced by `j _start`, assembled. Exits with code 1 on any
// difference.
// usage (bundled by run.mjs): node template.js [cycles]
import type { CircuitComponentInstance } from '../../src/types/circuit';
import type { SignalValue } from '../../src/types/logic';
import { createClockRunner, setKernelRuns, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { KernelEngine } from '../../src/kernel/engine';
import { assemble } from '../../src/soc/asm/assembler';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { rv32iTemplate } from '../../src/presets/rv32i/template';
import { RV32I_DEMO_SOURCE } from '../../src/presets/rv32i/demo';
import { RV32I_GATE_DEMO_WORDS, rv32iGateTemplate } from '../../src/presets/rv32i/gateTemplate';
import { RV32I_GATE_IC_IDS } from '../../src/presets/rv32i/gates';

type C = CircuitComponentInstance;
const CYCLES = Number(process.argv[2] ?? 2500);
const FAST = { timing: 'fast' } as const;
const errors: string[] = [];

// ---- the looping demo ----
const source = RV32I_DEMO_SOURCE.replace('sw    zero, 16(s0)       # EXIT 0: the core halts', 'j     _start');
if (source === RV32I_DEMO_SOURCE) errors.push('the demo source has no EXIT store to replace');
const r = assemble(source, rv32imAssembler);
if (!r.ok || !r.image) errors.push('the looping demo does not assemble');
else {
  const rom = new Uint8Array(4096);
  for (const ch of r.image.chunks) rom.set(ch.data, ch.address);
  const words = Array.from({ length: RV32I_GATE_DEMO_WORDS.length }, (_, i) => (rom[4 * i] | (rom[4 * i + 1] << 8) | (rom[4 * i + 2] << 16) | (rom[4 * i + 3] << 24)) >>> 0);
  if (JSON.stringify(words) !== JSON.stringify(RV32I_GATE_DEMO_WORDS)) errors.push('RV32I_GATE_DEMO_WORDS is not the looping demo assembled');
}

// ---- reading a circuit ----
const num = (bits: SignalValue[] | undefined, value?: SignalValue): number => {
  if (!bits) return value === 0 ? 0 : value === 1 ? 1 : NaN;
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return NaN;
  }
  return v;
};
const byId = (comps: C[], id: string) => {
  const c = comps.find((x) => x.id === id);
  if (!c) throw new Error(`no part ${id}`);
  return c;
};
const qOf = (c: C) => num(c.outputs[0].bits, c.outputs[0].value);
const regs = (comps: C[]) => {
  const inner = byId(comps, 'rv_regs').state.subcircuitInternal?.components ?? [];
  return Array.from({ length: 31 }, (_, i) => qOf(inner.find((c) => c.id === `regs_x${i + 1}`)!));
};
const state = (comps: C[]) => {
  const tty = byId(comps, 'rv_tty').state;
  return JSON.stringify({ pc: num(byId(comps, 'rv_pcu').outputs[0].bits), regs: regs(comps), out: qOf(byId(comps, 'rv_out')), tty: [tty.ttyLines, tty.ttyRow, tty.ttyLast] });
};

/** A template on the clock runner: step() runs one clock cycle and gives the circuit after its rising edge */
function runner(t: ReturnType<typeof rv32iTemplate>, name: string) {
  t.subcircuits.forEach(registerSubcircuit);
  if (!KernelEngine.compile(t.components, t.wires)) errors.push(`${name}: not compiled for the kernel`);
  const first = simulateCircuit(t.components, t.wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(first.components, first.wires, FAST);
  let onEngine = 0;
  let ms = 0;
  return {
    step(): C[] {
      let comps: C[] | undefined;
      const t0 = process.hrtime.bigint();
      for (let k = 0; k < 2; k++) {
        if (!rn.tick().levelChanged) continue;
        const res = rn.run();
        if (res.onEngine || res.fastFallback) onEngine++;
        if (k === 0) comps = res.components;
      }
      ms += Number(process.hrtime.bigint() - t0) / 1e6;
      if (!comps) throw new Error(`${name}: no clock edge`);
      return comps;
    },
    onEngine: () => onEngine,
    ms: () => ms,
  };
}

setKernelRuns(true);
const gate = rv32iGateTemplate();
const rtl = rv32iTemplate(RV32I_GATE_DEMO_WORDS, []);
const ids = gate.components.filter((c) => c.type === 'subcircuit').map((c) => c.state.subcircuitId);
const missing = Object.entries(RV32I_GATE_IC_IDS).filter(([, id]) => !ids.includes(id)).map(([unit]) => unit);
if (missing.length) errors.push(`the gate template does not hold the gate-level ${missing.join(', ')}`);
const rtlLeft = ids.filter((id) => /^sub_rv32i_[a-z]+_v\d+$/.test(String(id)));
if (rtlLeft.length) errors.push(`the gate template still holds RTL units: ${rtlLeft.join(', ')}`);
// The gate-level kernel: flat once the ICs have their inner state (the runner compiles again after the first run)
const g = runner(gate, 'gate');
const a = runner(rtl, 'rtl');
let cycles = 0;
for (; cycles < CYCLES && errors.length < 6; cycles++) {
  const [x, y] = [g.step(), a.step()];
  if (cycles === 1) {
    const e = KernelEngine.compile(x, gate.wires);
    if (!e?.isFlat()) errors.push('the gate template does not run flat on the kernel');
  }
  const [sx, sy] = [state(x), state(y)];
  if (sx !== sy) errors.push(`cycle ${cycles + 1}: gate ${sx.slice(0, 300)}\n         rtl  ${sy.slice(0, 300)}`);
}
setKernelRuns(false);
if (g.onEngine() || a.onEngine()) errors.push(`runs on the engine: gate ${g.onEngine()}, rtl ${a.onEngine()}`);

console.log(`gate template vs RTL template: ${cycles} cycles, gate ${Math.round((cycles / g.ms()) * 1000)} cycles/s, rtl ${Math.round((cycles / a.ms()) * 1000)} cycles/s (with the reads)`);
errors.slice(0, 6).forEach((e) => console.log(`FAIL ${e}`));
console.log(errors.length ? '\nthe gate template differs' : '\nthe gate template matches the RTL template on every cycle');
process.exitCode = errors.length ? 1 : 0;
