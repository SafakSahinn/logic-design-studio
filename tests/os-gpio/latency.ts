// The OS machine's pins: how late a level crosses between the machine and the circuit (test:os-gpio part 11;
// docs/design/os-machine.md §9 "Latency"). The machine runs in its runner's slices on the page's scheduler (the
// real one of src/parts/osMachine/runtime.ts); the canvas is emulated by a listener that simulates the circuit
// whenever a part asks (requestSimulation), as CircuitSimulator does. The circuit is the part with GPIO out wired
// back to GPIO in. On the instruction timebase MTIME counts instructions, so the latencies come out in instructions.
//   a. edges: the program toggles GPIO out 0 as fast as it can; the circuit must see every edge
//   b. round trip: the program toggles the pin and polls input_val until the circuit's level follows (as code that
//      waits for a loopback, a handshake or an acknowledge line does); on a SiFive GPIO0 that is the input
//      synchroniser's two cycles, a load or two (before pin sync: one trip a slice, about 90 000 loads)
// in normal mode and fast mode (the compiled kernel) on the page, with GPIO out not wired (no wait: the run is not
// slowed), and with the circuit run by the simulation worker (a worker thread as part 8; the client's side emulated:
// the outputs posted with their count, each snapshot applied and handed to the parts and the machines)
import { assemble } from '../../src/soc/asm/assembler';
import { rv32imAssembler } from '../../src/soc/rv32im/assembler';
import { createComponentInstance, simulateCircuit, updatePinPositions } from '../../src/utils/circuitEngine';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import { machineRuntime, resetMachineRuntimeForTests } from '../../src/parts/osMachine/runtime';
import { onSimulationRequest, partsFromWorker } from '../../src/parts';
import { linkOsPins, osPinOutsNow, osPinsSeq, osSnapshotShown } from '../../src/parts/osMachine/pinLink';
import { applyLists, type CircuitLists } from '../../src/simWorker/delta';
import type { FromWorker, ToWorker } from '../../src/simWorker/protocol';
import { getAllSubcircuits } from '../../src/utils/subcircuitManager';
import { Worker } from 'node:worker_threads';
import { SocTransaction, WORD_ACCESS, WRITE_TRANSACTION } from '../../src/soc/bus/transaction';
import { LDS_GPIO_BASE, SIFIVE_GPIO_REG } from '../../src/soc/sifiveGpio';

type Check = (name: string, ok: boolean, detail?: string) => void;

/** GPIO port 0xF000_2000: +0 input_val, +4 input_en, +8 output_en, +C output_val; EXIT 0xF000_0010, OUT 0xF000_0000 */
const PROLOGUE = `
        li   s0, 0xF0002000
        li   s1, 0xF0000000
        li   t0, 1
        sw   t0, 8(s0)          # output_en: pin 0
        sw   t0, 4(s0)          # input_en: pin 0
        li   t2, 0
`;

const EDGES = 400;
const TOGGLE = `${PROLOGUE}
        li   t1, ${EDGES}
loop:   xori t2, t2, 1
        sw   t2, 12(s0)         # output_val
        addi t1, t1, -1
        bnez t1, loop
        sw   zero, 16(s1)       # EXIT 0
spin:   j    spin
`;

const TRIPS = 50;
const ROUND_TRIP = `${PROLOGUE}
        li   t1, ${TRIPS}
        li   a1, 0              # input_val loads, all trips
loop:   xori t2, t2, 1
        sw   t2, 12(s0)
wait:   lw   t3, 0(s0)          # input_val
        addi a1, a1, 1
        andi t3, t3, 1
        bne  t3, t2, wait
        addi t1, t1, -1
        bnez t1, loop
        sw   a1, 0(s1)          # OUT: the loads
        sw   zero, 16(s1)       # EXIT 0
spin:   j    spin
`;

/** The part with GPIO out wired back to GPIO in (wired false: no wire), and in a worker run a clock (not wired) */
function loopback(id: string, wired: boolean, clock = false): { comps: CircuitComponentInstance[]; wires: CircuitWire[] } {
  const os = updatePinPositions(createComponentInstance('osMachine', 0, 0, undefined, id));
  const wire: CircuitWire = { id: `${id}_w`, fromCompId: id, fromPinId: os.outputs[0].id, toCompId: id, toPinId: os.inputs[0].id, value: 'Z', width: 32 };
  const clk = clock ? [updatePinPositions(createComponentInstance('clock', 0, -200, undefined, `${id}_clk`))] : [];
  return { comps: [os, ...clk], wires: wired ? [wire] : [] };
}

export interface LatencyRun {
  /** Output changes the program made / the circuit saw (distinct levels of GPIO out 0, in order) */
  made: number;
  seen: number;
  /** Instructions (MTIME on the instruction timebase) from a store to the circuit's simulation that showed it */
  worstOut: number;
  meanOut: number;
  /** The OUT register at the end (the round trip's loads) */
  out: number;
  instructions: number;
  ms: number;
  simulations: number;
  /** Fast mode: every simulation ran on the compiled kernel */
  kernel: boolean;
}

export type LatencyMode = 'normal' | 'fast' | 'unwired' | 'worker';

/** Runs `source` on a machine whose GPIO out is wired back to GPIO in, the canvas emulated, until the program exits */
export async function runOnPage(source: string, mode: LatencyMode, id = 'lat_os'): Promise<LatencyRun> {
  // the runner's slices need the host's clock (tests/fast-diff/det.ts freezes performance.now)
  const g = globalThis as unknown as { performance: { now(): number } };
  const frozen = g.performance;
  g.performance = { ...frozen, now: hostNow };
  try {
    return await runLoopback(source, mode, id);
  } finally {
    g.performance = frozen;
  }
}

/** The clock of a latency run: the host's (performance.now is frozen by det.ts) */
const hostNow = () => Number(process.hrtime.bigint()) / 1e6;

async function runLoopback(source: string, mode: LatencyMode, id: string): Promise<LatencyRun> {
  const asm = assemble(source, rv32imAssembler);
  if (!asm.ok || !asm.image) throw new Error(`assembly failed: ${JSON.stringify(asm.diagnostics)}`);
  resetMachineRuntimeForTests();
  const circuit = loopback(id, mode !== 'unwired', mode === 'worker');
  let comps = circuit.comps;
  const { wires } = circuit;
  let kernel = true;
  const sim = () => {
    const r = simulateCircuit(comps, wires, undefined, mode === 'fast' || mode === 'worker' ? { timing: 'fast' } : undefined);
    if (r.onEngine) kernel = false;
    comps = r.components;
  };
  sim();
  const rt = machineRuntime(comps[0]);
  const m = rt.machine;
  rt.runner.pause();
  m.load(asm.image);
  rt.runner.reset();
  // pin 0 an output at 0 before the run, and the circuit simulated once: GPIO in 0 is driven by the wire from then on
  // (an undriven pin would read the port's own output)
  m.transact(new SocTransaction(WRITE_TRANSACTION, LDS_GPIO_BASE + SIFIVE_GPIO_REG.OUTPUT_EN, 1, WORD_ACCESS, 'test'));
  sim();
  const pinsChange = m.onPinsChange;
  const stores: number[] = [];
  let lastLevel = 0;
  m.onPinsChange = () => {
    const o = m.gpio!.outputs();
    const level = o.enable & 1 ? o.value & 1 : -1;
    if (level !== lastLevel) {
      lastLevel = level;
      stores.push(m.timer.mtime);
    }
    pinsChange?.();
  };
  let seen = 0;
  let shown = 0;
  let worst = 0;
  let sum = 0;
  let simulations = 0;
  /** GPIO out 0 as the circuit shows it now */
  const saw = (level: number) => {
    if (level === shown) return;
    shown = level;
    if (level === -1) return;
    seen++;
    // the store that made this level: the latest one so far (earlier ones the circuit never saw)
    const at = stores[stores.length - 1] ?? m.timer.mtime;
    const late = m.timer.mtime - at;
    worst = Math.max(worst, late);
    sum += late;
  };
  const off = onSimulationRequest(() => {
    simulations++;
    sim();
    const b = comps[0].outputs[0].bits?.[0];
    saw(b === 0 || b === 1 ? b : -1);
  });
  const worker = mode === 'worker' ? workerRun(comps, wires, id, saw) : null;
  const t0 = performance.now();
  try {
    if (worker) await worker.started;
    rt.runner.start();
    for (let i = 0; i < 3000 && rt.runner.status !== 'stopped'; i++) await new Promise((r) => setTimeout(r, 2));
    // the last change's simulation
    await new Promise((r) => setTimeout(r, 5));
    const made = stores.length;
    return { made, seen, worstOut: worst, meanOut: seen ? sum / seen : 0, out: m.out, instructions: rt.runner.executed, ms: performance.now() - t0, simulations, kernel: mode === 'fast' && kernel };
  } finally {
    off();
    await worker?.stop();
    resetMachineRuntimeForTests();
  }
}

/**
 * The circuit run by the simulation worker (tests/os-gpio/worker.ts in a worker thread) while the machine runs here, the
 * client's side as simWorker/client.ts does it; `shows` hears GPIO out 0 as each snapshot shows it
 */
function workerRun(comps: CircuitComponentInstance[], wires: CircuitWire[], id: string, shows: (level: number) => void): { started: Promise<void>; stop(): Promise<void> } {
  const file = process.env.OS_GPIO_WORKER;
  if (!file) throw new Error('no worker bundle (run through run.mjs)');
  let page: CircuitLists = { components: comps, wires };
  const worker = new Worker(file);
  const post = (x: ToWorker) => worker.postMessage(x);
  const epoch = 1;
  let seq = 0;
  let begin: () => void = () => {};
  let fail: (e: Error) => void = () => {};
  const started = new Promise<void>((res, rej) => {
    begin = res;
    fail = rej;
  });
  worker.on('message', (x: FromWorker) => {
    if (x.type === 'refused' || x.type === 'error') fail(new Error(x.type === 'refused' ? x.reason : x.message));
    if (x.type !== 'snapshot' || x.epoch !== epoch || x.seq !== seq + 1) return;
    page = applyLists(page, x.delta);
    partsFromWorker(page.components, x.delta.parts.map((p) => p.i));
    if (x.osSeq !== undefined) osSnapshotShown(x.osSeq);
    seq = x.seq;
    const b = page.components.find((c) => c.id === id)!.outputs[0].bits?.[0];
    shows(b === 0 || b === 1 ? b : -1);
    post({ type: 'ack', epoch, seq });
    begin();
  });
  let queued = false;
  const offPins = linkOsPins(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      post({ type: 'osPins', outs: osPinOutsNow(), seq: osPinsSeq() });
    });
  });
  post({ type: 'start', epoch, lists: page, options: { timing: 'fast' }, subcircuits: getAllSubcircuits(), rates: [[1000, [`${id}_clk`]]], phases: {}, inbox: [], osPins: osPinOutsNow() });
  return {
    started,
    async stop() {
      offPins();
      post({ type: 'stop' });
      await worker.terminate();
    },
  };
}

const runText = (r: LatencyRun) =>
  `${r.made} edges made, ${r.seen} seen, store to circuit worst ${r.worstOut} / mean ${r.meanOut.toFixed(1)} instructions, ${r.simulations} simulations, ${r.ms.toFixed(0)} ms`;
const tripText = (r: LatencyRun) => `${(r.out / TRIPS).toFixed(2)} input_val loads a trip, ${r.instructions} instructions for ${TRIPS} trips, ${r.ms.toFixed(0)} ms`;

export async function gpioLatency(check: Check): Promise<void> {
  for (const mode of ['normal', 'fast'] as const) {
    const edges = await runOnPage(TOGGLE, mode);
    console.log(`     ${mode}: ${runText(edges)}`);
    check(`latency (${mode}): the circuit sees every edge the program makes on GPIO out (${EDGES}), each one instruction after its store at most`, edges.made === EDGES && edges.seen === EDGES && edges.worstOut <= 1, runText(edges));
    const trip = await runOnPage(ROUND_TRIP, mode);
    console.log(`     ${mode}: ${tripText(trip)}`);
    // a SiFive GPIO0 shows a pin's new level after its two synchroniser flip-flops: a load or two
    check(`latency (${mode}): a loopback's answer on GPIO in reaches input_val within 2 loads of the store (${TRIPS} trips)`, trip.out >= TRIPS && trip.out <= 2 * TRIPS, tripText(trip));
    if (mode === 'fast') check('latency (fast): the circuit ran on the compiled kernel', edges.kernel && trip.kernel);
  }
  // GPIO out not wired: nothing watches it, the run does not wait (the whole program in one slice, no simulation asked)
  const free = await runOnPage(TOGGLE, 'unwired');
  console.log(`     unwired: ${runText(free)}`);
  check('latency (GPIO out not wired): the run does not wait for the circuit', free.made === EDGES && free.simulations <= 2, runText(free));
  if (!process.env.OS_GPIO_WORKER) {
    console.log('SKIP the latency with the simulation worker: no worker bundle (run through run.mjs)');
    return;
  }
  const edges = await runOnPage(TOGGLE, 'worker');
  console.log(`     worker: ${runText(edges)}`);
  check(`latency (worker): the worker's circuit shows every edge (${EDGES}) in its snapshots`, edges.made === EDGES && edges.seen === EDGES, runText(edges));
  check('latency (worker): the canvas is not asked to simulate', edges.simulations === 0, `${edges.simulations}`);
  const trip = await runOnPage(ROUND_TRIP, 'worker');
  console.log(`     worker: ${tripText(trip)}`);
  check(`latency (worker): the loopback's answer through the worker reaches input_val within 2 loads (${TRIPS} trips)`, trip.out >= TRIPS && trip.out <= 2 * TRIPS, tripText(trip));
}
