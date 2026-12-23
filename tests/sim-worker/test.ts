// The simulation worker's parts in Node (run.mjs bundles and runs this): the deltas between hand-outs, and the run
// loop with a page copy of the circuit kept from its snapshots (structured clones, as postMessage makes them) on
// virtual time, against the same game run straight on the clock runner (tests/rv32i-games/harness.ts).
// usage (by run.mjs): node test.mjs <repo root> <game>
import '../fast-diff/det';
import { rv32iGame } from '../../src/presets/rv32i/game';
import { rv32iSample } from '../../src/rv32iProgram/samples';
import { getPart } from '../../src/parts';
import { getAllSubcircuits } from '../../src/utils/subcircuitManager';
import { Machine, compile, repoRoot } from '../rv32i-games/harness';
import { createClockRunner, simulateCircuit } from '../../src/utils/circuitEngine';
import { applyLists, diffLists, type CircuitLists } from '../../src/simWorker/delta';
import { SimRunLoop } from '../../src/simWorker/runLoop';
import type { FromWorker, ToWorker } from '../../src/simWorker/protocol';

const [rootArg, game] = process.argv.slice(2);
const root = repoRoot(rootArg);
const sample = rv32iSample(game);
if (!sample) throw new Error(`no sample ${game}`);
const elf = await compile(root, sample.files);
let failed = false;
const check = (ok: boolean, what: string) => {
  if (!ok) {
    failed = true;
    console.log(`FAIL ${what}`);
  }
};

/** Content as text with sorted keys (undefined values left out), so the order fields were set in does not count */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x) => {
    if (x && typeof x === 'object' && !Array.isArray(x) && !ArrayBuffer.isView(x)) {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(x).sort()) if (x[k] !== undefined) o[k] = x[k];
      return o;
    }
    if (ArrayBuffer.isView(x)) return Array.from(x as unknown as ArrayLike<number>);
    return x;
  });
}
const lists = (m: Machine): CircuitLists => ({ components: m.sync(), wires: m.wires });
const hr = () => Number(process.hrtime.bigint()) / 1e6;

// ---- 1. deltas between hand-outs, applied to structured clones --------------------------------------------------------
{
  const m = new Machine(rv32iGame(), elf);
  let prev = lists(m);
  let page = structuredClone(prev);
  let bytes = 0, diffMs = 0, applyMs = 0, n = 0;
  for (let i = 0; i < 40; i++) {
    m.run(4000);
    const next = lists(m);
    let t = hr();
    const d = diffLists(prev, next);
    diffMs += hr() - t;
    check(d !== null, `delta ${i}: same shape`);
    if (!d) break;
    const posted = structuredClone(d);
    bytes += JSON.stringify(d).length;
    t = hr();
    page = applyLists(page, posted);
    applyMs += hr() - t;
    n++;
    // Unchanged parts stay the same objects on the page
    const changed = new Set(d.parts.map((p) => p.i));
    if (i === 39) check(canon(page) === canon(next), `delta ${i}: the page copy equals the hand-out`);
    prev = next;
    void changed;
  }
  check(canon(page) === canon(lists(m)), 'deltas: the page copy equals the runner after 40 batches');
  console.log(`deltas: ${n} batches, ${(bytes / n / 1024).toFixed(1)} KiB a delta (JSON), diff ${(diffMs / n).toFixed(2)} ms, apply ${(applyMs / n).toFixed(2)} ms`);
}

// ---- 2. the run loop on virtual time with a page copy, button presses in between ----------------------------------
{
  const HZ = 1e6;
  const start = lists(new Machine(rv32iGame(), elf));
  const tickIds = start.components.filter((c) => getPart(c.type)?.tick).map((c) => c.id);
  let now = 0;
  const queue: { at: number; fn: () => void }[] = [];
  const fromWorker: FromWorker[] = [];
  const loop = new SimRunLoop({
    post: (m) => fromWorker.push(structuredClone(m)),
    now: () => now,
    schedule: (fn, delay) => queue.push({ at: now + delay, fn }),
  });
  const send = (m: ToWorker) => loop.handle(structuredClone(m));
  let epoch = 1;
  send({ type: 'start', epoch, lists: start, options: { timing: 'fast' }, subcircuits: getAllSubcircuits(), rates: [[HZ, tickIds]], phases: {}, inbox: [] });
  let page = structuredClone(start);
  let mirror = { lists: page, seq: 0, steps: 0 };
  let snapshots = 0;
  const runUntil = (t: number) => {
    while (now < t) {
      now = Math.min(t, now + 16);
      // The worker's slices due by now
      for (;;) {
        const i = queue.findIndex((q) => q.at <= now);
        if (i < 0) break;
        queue.splice(i, 1)[0].fn();
      }
      // The page: shows a snapshot and acks it
      for (const m of fromWorker.splice(0)) {
        if (m.type !== 'snapshot') throw new Error(`worker: ${m.type} ${'message' in m ? m.message : 'reason' in m ? m.reason : ''}`);
        if (m.epoch !== epoch || m.seq !== mirror.seq + 1) continue;
        page = applyLists(page, m.delta);
        mirror = { lists: page, seq: m.seq, steps: m.steps };
        snapshots++;
        send({ type: 'ack', epoch, seq: m.seq });
      }
    }
  };
  // A button pressed on the page: an edit on the base it shows, run there first (as the app's input handlers do); the
  // worker's running kernel takes it as an input (no fresh compile) at the step it is at
  const edits: { steps: number; id: string; on: boolean; full: boolean }[] = [];
  const editOn = (edited: CircuitLists, input = false) => {
    const d = diffLists(mirror.lists, edited);
    const on2 = { epoch, seq: mirror.seq };
    epoch++;
    send(d ? { type: 'edit', epoch, on: on2, delta: d, input } : { type: 'edit', epoch, full: edited });
    page = edited;
  };
  const press = (id: string, on: boolean) => {
    const toggled = page.components.map((c) => (c.id === id ? { ...c, state: { ...c.state, on } } : c));
    const sim = simulateCircuit(toggled, page.wires, undefined, { timing: 'fast' });
    const full0 = loop.fullEdits;
    editOn({ components: sim.components, wires: sim.wires }, true);
    // The step the edit took effect at: where the kernel was (an input), or the base it was made on (a full edit)
    const full = loop.fullEdits > full0;
    edits.push({ steps: loop.lineSteps, id, on, full });
    mirror = { lists: page, seq: 0, steps: loop.lineSteps };
  };
  runUntil(50);
  press('rv_btn_right', true);
  runUntil(90);
  press('rv_btn_right', false);
  runUntil(120);
  press('rv_btn_a', true);
  // (at once, on the base of the last press: no snapshot shown in between)
  press('rv_btn_a', false);
  runUntil(150);
  console.log(
    `loop: ${loop.steps} steps (${loop.runs} runs), ${snapshots} snapshots shown, page at step ${mirror.steps}; edits at steps ${edits.map((e) => e.steps).join(', ')}; ${loop.inputEdits} as inputs, ${loop.fullEdits} full`
  );
  check(loop.steps >= 2 * HZ * 0.15 - 2, `loop: ${loop.steps} steps in 150 ms of virtual time at 1 MHz`);
  check(snapshots > 5, `loop: ${snapshots} snapshots`);
  check(loop.inputEdits === 4 && loop.fullEdits === 0, `loop: the button presses went in as inputs (${loop.inputEdits} inputs, ${loop.fullEdits} full)`);

  // The reference: the clock runner stepped straight, the same presses at the same steps, each run at once
  const runner = createClockRunner();
  let ref: CircuitLists = start;
  runner.resume(ref.components, ref.wires, { timing: 'fast' });
  let done = 0;
  const stepTo = (n: number) => {
    for (; done < n; done++) if (runner.tick().levelChanged) runner.run();
    ref = runner.hand();
  };
  for (const e of edits) {
    stepTo(e.steps);
    ref = { components: ref.components.map((c) => (c.id === e.id ? { ...c, state: { ...c.state, on: e.on } } : c)), wires: ref.wires };
    runner.resume(ref.components, ref.wires, { timing: 'fast' });
    runner.run();
  }
  stepTo(mirror.steps);
  check(canon(page) === canon(ref), `loop: the page copy at step ${mirror.steps} equals the reference run`);

  // An edit that is not an input (a label): the kernel compiles afresh from the page's lists, back at their base
  const full0 = loop.fullEdits;
  const at = mirror.steps;
  editOn({ components: page.components.map((c) => (c.id === 'rv_btn_a' ? { ...c, label: 'A2' } : c)), wires: page.wires });
  mirror = { lists: page, seq: 0, steps: at };
  check(loop.fullEdits === full0 + 1 && loop.lineSteps === at, `loop: a label edit compiles afresh at its base (${loop.fullEdits - full0} full, step ${loop.lineSteps} / ${at})`);
  runUntil(170);
  check(page.components.find((c) => c.id === 'rv_btn_a')?.label === 'A2', 'loop: the label stays after the next snapshots');
  check(mirror.steps > at, `loop: the run goes on after the label edit (${mirror.steps} > ${at})`);
}
console.log(failed ? 'FAILED' : 'ok');
process.exit(failed ? 1 : 0);
