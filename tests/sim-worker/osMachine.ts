// The RV32I Game Console next to an OS machine (track Q): the clock's rate on the page's clock runner and in the
// worker's run loop, with the machine's pins open and with GPIO out driving a 32-bit LED. A measurement (osMachine.mjs
// bundles and runs it); it also checks that the worker runs the circuit (no refusal) and that the page's runner stays
// on the compiled kernel.
// usage (by osMachine.mjs): node osMachine.mjs <repo root> <game> [seconds]
import '../fast-diff/det';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { getPart } from '../../src/parts';
import { getAllSubcircuits } from '../../src/utils/subcircuitManager';
import { Machine, compile, repoRoot } from '../rv32i-games/harness';
import { createClockRunner } from '../../src/utils/circuitEngine';
import { createComponentInstance, setBitWidth, updatePinPositions } from '../../src/utils/componentModel';
import { SimRunLoop } from '../../src/simWorker/runLoop';
import { handleToWorker } from '../../src/simWorker/host';
import type { FromWorker } from '../../src/simWorker/protocol';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';

const [rootArg, game, secs = '3'] = process.argv.slice(2);
const root = repoRoot(rootArg);
const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const elf = await compile(root, sample.files);
const base = new Machine(rv32iGame(), elf);
const start = { components: base.sync(), wires: base.wires };
const now = () => Number(process.hrtime.bigint()) / 1e6;
const right = Math.max(...start.components.map((c) => c.x)) + 600;

function withMachine(mode: 'none' | 'open' | 'wired'): { components: CircuitComponentInstance[]; wires: CircuitWire[] } {
  if (mode === 'none') return start;
  const os = updatePinPositions(createComponentInstance('osMachine', right, 0, undefined, 'q_os'));
  if (mode === 'open') return { components: [...start.components, os], wires: start.wires };
  const led = setBitWidth(updatePinPositions(createComponentInstance('led', right + 500, 400, undefined, 'q_led')), 32);
  const wire: CircuitWire = { id: 'q_w', fromCompId: os.id, fromPinId: os.outputs[0].id, toCompId: led.id, toPinId: led.inputs[0].id, value: 0 };
  return { components: [...start.components, os, led], wires: [...start.wires, wire] };
}

const tickIds = start.components.filter((c) => getPart(c.type)?.tick).map((c) => c.id);
let failed = false;
for (const mode of ['none', 'open', 'wired'] as const) {
  const lists = withMachine(mode);
  // the page's clock runner, stepped straight (the page's loop without the worker)
  const runner = createClockRunner();
  runner.resume(lists.components, lists.wires, { timing: 'fast' });
  let steps = 0;
  let onEngine = false;
  const t0 = now();
  const until = t0 + Number(secs) * 1000;
  while (now() < until) {
    for (let i = 0; i < 20; i++) {
      runner.tick();
      const r = runner.run();
      if (r.onEngine) onEngine = true;
      steps++;
    }
  }
  const pageKhz = steps / 2 / (now() - t0);
  // the worker's run loop on real time, the page acking every snapshot at once
  const queue: { at: number; fn: () => void }[] = [];
  const out: FromWorker[] = [];
  const loop = new SimRunLoop({ post: (x) => out.push(x), now, schedule: (fn, d) => queue.push({ at: now() + d, fn }) });
  handleToWorker(loop, { type: 'start', epoch: 1, lists, options: { timing: 'fast' }, subcircuits: getAllSubcircuits(), rates: [[1e6, tickIds]], phases: {}, inbox: [] });
  let refused = '';
  const w0 = now();
  const wend = w0 + Number(secs) * 1000;
  while (now() < wend && !refused) {
    const i = queue.findIndex((q) => q.at <= now());
    if (i >= 0) queue.splice(i, 1)[0].fn();
    for (const x of out.splice(0)) {
      if (x.type === 'refused' || x.type === 'error') refused = x.type === 'refused' ? x.reason : x.message;
      else if (x.type === 'snapshot') handleToWorker(loop, { type: 'ack', epoch: 1, seq: x.seq });
    }
  }
  handleToWorker(loop, { type: 'stop' });
  const workerKhz = loop.steps / 2 / (now() - w0);
  console.log(`${game} + OS machine ${mode}: page runner ${pageKhz.toFixed(3)} kHz${onEngine ? ' (on the engine)' : ' (kernel)'}; worker ${refused ? `REFUSED (${refused})` : `${workerKhz.toFixed(1)} kHz`}`);
  if (refused || onEngine) failed = true;
}
process.exit(failed ? 1 : 0);
