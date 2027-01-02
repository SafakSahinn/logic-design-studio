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
import { handleToWorker } from '../../src/simWorker/host';
import { buildSubcircuitFromSelection, createSubcircuitInstance, getSubcircuitDefinition } from '../../src/utils/subcircuitManager';
import { createComponentInstance, updatePinPositions } from '../../src/utils/componentModel';
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../../src/types/circuit';
import { phasesAfter, type FromWorker, type ToWorker } from '../../src/simWorker/protocol';
import { isRv32iReset, rv32iImageFromElf, rv32iMemSizesOf, withRv32iImage } from '../../src/rv32iProgram/load';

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
  const send = (m: ToWorker) => handleToWorker(loop, structuredClone(m));
  let epoch = 1;
  send({ type: 'start', epoch, lists: start, options: { timing: 'fast' }, subcircuits: getAllSubcircuits(), rates: [[HZ, tickIds]], phases: {}, inbox: [] });
  let page = structuredClone(start);
  let mirror = { lists: page, seq: 0, steps: 0 };
  let snapshots = 0;
  let lean = 0;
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
        // (a snapshot with no IC's inside: the CPU's ICs are quiet, innerSync.ts)
        if (m.seq > 1 && !m.delta.parts.some((d) => d.ic)) lean++;
        send({ type: 'ack', epoch, seq: m.seq });
      }
    }
  };
  // A button pressed on the page: an edit on the base it shows, run there first (as the app's input handlers do); the
  // worker's running kernel takes it as an input (no fresh compile) at the step it is at
  const edits: { steps: number; id: string; on: boolean; full: boolean }[] = [];
  const editOn = (edited: CircuitLists, input = false, whole = false) => {
    const d = diffLists(mirror.lists, edited);
    const on2 = { epoch, seq: mirror.seq };
    epoch++;
    const marks = whole ? { whole } : { input };
    send(d ? { type: 'edit', epoch, on: on2, delta: d, ...marks } : { type: 'edit', epoch, full: edited, ...marks });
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
  check(lean > 0, `loop: ${lean} snapshots without the quiet ICs' insides`);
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
  // The page's quiet ICs (simWorker/innerSync.ts) keep the inside of the last full snapshot: the run's final snapshot,
  // on the list the page shows, gives every inside as the kernel has it now
  const finalOf = (): { lists: CircuitLists; steps: number } => {
    send({ type: 'final', epoch, seq: mirror.seq });
    const f = fromWorker.splice(0).find((m) => m.type === 'final');
    if (!f || f.type !== 'final') throw new Error('worker: no final snapshot');
    return { lists: applyLists(mirror.lists, f.delta), steps: f.steps };
  };
  const quietInside = start.components.filter((c) => c.type === 'subcircuit').length;
  let fin = finalOf();
  stepTo(fin.steps);
  check(canon(fin.lists) === canon(ref), `loop: the final snapshot at step ${fin.steps} equals the reference run (${quietInside} ICs)`);

  // An edit that is not an input (a label) on a base whose quiet insides lag: the kernel goes on from where it is, the
  // label on top (no inside goes back to an older time than its IC's outside)
  const full0 = loop.fullEdits;
  const at = loop.lineSteps;
  editOn({ components: page.components.map((c) => (c.id === 'rv_btn_a' ? { ...c, label: 'A2' } : c)), wires: page.wires });
  mirror = { lists: page, seq: 0, steps: at };
  check(loop.fullEdits === full0 + 1 && loop.lineSteps === at, `loop: a label edit goes on from the kernel's step (${loop.fullEdits - full0} full, step ${loop.lineSteps} / ${at})`);
  runUntil(170);
  check(page.components.find((c) => c.id === 'rv_btn_a')?.label === 'A2', 'loop: the label stays after the next snapshots');
  check(mirror.steps > at, `loop: the run goes on after the label edit (${mirror.steps} > ${at})`);
  fin = finalOf();
  stepTo(fin.steps);
  ref = { components: ref.components.map((c) => (c.id === 'rv_btn_a' ? { ...c, label: 'A2' } : c)), wires: ref.wires };
  check(canon(fin.lists) === canon(ref), `loop: after the label edit, the final snapshot at step ${fin.steps} equals the reference run`);

  // A part dragged and a wire's bend moved while the clock runs (geometry.ts): the kernel goes on where it is, no fresh
  // compile, and the snapshots keep the page's positions
  const DX = 42, DY = 21;
  const shift = (c: CircuitComponentInstance, dx: number, dy: number): CircuitComponentInstance => ({
    ...c,
    x: c.x + dx,
    y: c.y + dy,
    inputs: c.inputs.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
    outputs: c.outputs.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
  });
  const bentId = page.wires.find((w) => w.fromCompId === 'rv_btn_a' || w.toCompId === 'rv_btn_a')?.id;
  const place = (l: CircuitLists, f = 1): CircuitLists => ({
    components: l.components.map((c) => (c.id === 'rv_btn_a' ? shift(c, DX * f, DY * f) : c)),
    wires: l.wires.map((w) => (w.id === bentId ? { ...w, elbowX: 1000 + 100 * f } : w)),
  });
  const before = page.components.find((c) => c.id === 'rv_btn_a')!;
  const geo0 = { full: loop.fullEdits, geo: loop.geometryEdits, at: loop.lineSteps };
  // (three mouse moves, a third of the way each, every one on the base the last left)
  for (let k = 0; k < 3; k++) {
    editOn(place(page, 1 / 3));
    mirror = { lists: page, seq: 0, steps: loop.lineSteps };
    runUntil(170 + 5 * (k + 1));
  }
  console.log(`drag: ${loop.geometryEdits - geo0.geo} geometry edits, ${loop.fullEdits - geo0.full} full, kernel at step ${loop.lineSteps} (was ${geo0.at})`);
  check(!!bentId, 'loop: the moved button has a wire');
  check(loop.fullEdits === geo0.full && loop.geometryEdits === geo0.geo + 3, `loop: a drag is a geometry edit (${loop.fullEdits - geo0.full} full, ${loop.geometryEdits - geo0.geo} geometry)`);
  runUntil(200);
  const after = page.components.find((c) => c.id === 'rv_btn_a')!;
  check(after.x === before.x + DX && after.y === before.y + DY && after.inputs.concat(after.outputs).every((p, i) => p.x === before.inputs.concat(before.outputs)[i].x + DX), 'loop: the dragged part stays where it was put after the next snapshots');
  check(page.wires.find((w) => w.id === bentId)?.elbowX === 1000 + 100 / 3, 'loop: the moved bend stays after the next snapshots');
  check(mirror.steps > geo0.at, `loop: the run goes on through the drag (${mirror.steps} > ${geo0.at})`);
  fin = finalOf();
  stepTo(fin.steps);
  ref = { components: ref.components.map((c) => (c.id === 'rv_btn_a' ? { ...shift(c, DX, DY), label: 'A2' } : c)), wires: ref.wires.map((w) => (w.id === bentId ? { ...w, elbowX: 1000 + 100 / 3 } : w)) };
  check(canon(fin.lists) === canon(ref), `loop: after the drag, the final snapshot at step ${fin.steps} equals the reference run, at the new place`);

  // A program loaded while the clock runs (CircuitSimulator handleLoadRv32iElf): the image into the ROM and RAM, RESET
  // pressed and released on the page. The ROM is a part of its own but the PC and the registers are inside ICs, which a
  // plain edit takes from the kernel (mergeEdit): the old program's PC would go on in the new ROM. Marked whole, the
  // kernel starts from the page's lists, so the run equals one started straight from them.
  const image = rv32iImageFromElf(elf, rv32iMemSizesOf(page.components));
  if (!image.ok) throw new Error('load: the ELF does not fit');
  const reload = (l: CircuitLists): CircuitLists => {
    const loaded = withRv32iImage(l.components, image.image);
    if (!Array.isArray(loaded)) throw new Error('load: no template');
    const pressReset = (comps: CircuitComponentInstance[], on: boolean) => comps.map((c) => (isRv32iReset(c) ? { ...c, state: { ...c.state, on } } : c));
    const down = simulateCircuit(pressReset(loaded, true), l.wires, undefined, { timing: 'fast' });
    const up = simulateCircuit(pressReset(down.components, false), down.wires, undefined, { timing: 'fast' });
    return { components: up.components, wires: up.wires };
  };
  const loadAndRun = (whole: boolean, until: number) => {
    const loaded = reload(page);
    editOn(loaded, false, whole);
    const from = loop.lineSteps;
    mirror = { lists: page, seq: 0, steps: from };
    runUntil(until);
    const f = finalOf();
    // the reference: the clock runner from the page's loaded lists, as many steps as the worker made since
    const r = createClockRunner();
    r.resume(loaded.components, loaded.wires, { timing: 'fast' });
    for (let k = from; k < f.steps; k++) if (r.tick().levelChanged) r.run();
    return { same: canon(f.lists) === canon(r.hand()), steps: f.steps - from };
  };
  const plain = loadAndRun(false, 215);
  check(!plain.same, `loop: (without the whole mark a program loaded while running goes on from the kernel's old insides, ${plain.steps} steps)`);
  page = fin.lists;
  const marked = loadAndRun(true, 230);
  check(marked.same && marked.steps > 0, `loop: a program loaded while running (whole edit) runs as one started from the page's loaded lists (${marked.steps} steps)`);
}

// ---- 3. a user-defined IC: its definition reaches the worker only in the start message -------------------------------
{
  // An IC of two T flip-flops and a constant, packaged as the user's selection would be
  const ff1 = createComponentInstance('flipFlopT', 100, 100, 'FF1', 'u_ff1');
  const ff2 = createComponentInstance('flipFlopT', 300, 100, 'FF2', 'u_ff2');
  const one = createComponentInstance('vcc', 0, 0, 'ONE', 'u_one');
  const pin = (c: CircuitComponentInstance, re: RegExp, out: boolean): CircuitPin => {
    const p = (out ? c.outputs : c.inputs).find((x) => re.test(x.name));
    if (!p) throw new Error(`${c.type}: no pin ${re} in ${(out ? c.outputs : c.inputs).map((x) => x.name).join(', ')}`);
    return p;
  };
  let wn = 0;
  const wire = (a: CircuitComponentInstance, ap: CircuitPin, b: CircuitComponentInstance, bp: CircuitPin): CircuitWire => ({
    id: `w${++wn}`,
    fromCompId: a.id,
    fromPinId: ap.id,
    toCompId: b.id,
    toPinId: bp.id,
    value: 0,
  });
  const inner = [ff1, ff2, one];
  const innerWires = [
    wire(one, one.outputs[0], ff1, pin(ff1, /^T$/, false)),
    wire(one, one.outputs[0], ff2, pin(ff2, /^T$/, false)),
    wire(ff1, pin(ff1, /^Q$/, true), ff2, pin(ff2, /CLK|^C$|>/i, false)),
  ];
  const def = { ...buildSubcircuitFromSelection('DIV4', 'DIV4', '', inner, innerWires), id: 'user_div4_test' };
  check(!getSubcircuitDefinition(def.id), 'user IC: not in the library before the start');
  check(def.ports.some((p) => p.type === 'input') && def.ports.some((p) => p.type === 'output'), `user IC: ports ${def.ports.map((p) => `${p.type}:${p.name}`).join(' ')}`);
  // The outer circuit: a clock on the IC's first input, an LED on its outputs
  const ic = updatePinPositions(createSubcircuitInstance(def, 200, 200, 'U1'));
  const clk = createComponentInstance('clock', 0, 200, 'CLK', 'u_clk');
  const leds = ic.outputs.map((_, k) => createComponentInstance('led', 500, 200 + 40 * k, `L${k}`, `u_led${k}`));
  const vcc = createComponentInstance('vcc', 0, 400, 'VCC', 'u_vcc');
  const comps = [clk, vcc, ic, ...leds];
  // (the ports as the library made them: each flip-flop's own pins; the clock on every CLK, 1 on every T and EN)
  const wires = [
    ...ic.inputs.flatMap((p) => (p.name === 'CLK' ? [wire(clk, clk.outputs[0], ic, p)] : p.name === 'T' || p.name === 'EN' ? [wire(vcc, vcc.outputs[0], ic, p)] : [])),
    ...leds.map((l, k) => wire(ic, ic.outputs[k], l, l.inputs[0])),
  ];
  // The page side: nothing registered; the worker takes the definition from the start message
  const HZ = 1000;
  let now = 0;
  const queue: { at: number; fn: () => void }[] = [];
  const posted: FromWorker[] = [];
  const loop = new SimRunLoop({ post: (m) => posted.push(structuredClone(m)), now: () => now, schedule: (fn, d) => queue.push({ at: now + d, fn }) });
  handleToWorker(loop, structuredClone({ type: 'start', epoch: 1, lists: { components: comps, wires }, options: { timing: 'fast' }, subcircuits: [def], rates: [[HZ, [clk.id]]], phases: {}, inbox: [] } satisfies ToWorker));
  check(!!getSubcircuitDefinition(def.id), 'user IC: in the worker library after the start');
  let page: CircuitLists = structuredClone({ components: comps, wires });
  let seq = 0;
  let steps = 0;
  const levels: string[] = [];
  while (now < 40) {
    now += 1;
    for (;;) {
      const i = queue.findIndex((q) => q.at <= now);
      if (i < 0) break;
      queue.splice(i, 1)[0].fn();
    }
    for (const m of posted.splice(0)) {
      if (m.type !== 'snapshot') throw new Error(`worker: ${m.type} ${'message' in m ? m.message : 'reason' in m ? m.reason : ''}`);
      if (m.seq !== seq + 1) continue;
      page = applyLists(page, m.delta);
      seq = m.seq;
      steps = m.steps;
      levels.push(page.components.filter((c) => c.type === 'led').map((c) => c.inputs[0].value).join(''));
      handleToWorker(loop, { type: 'ack', epoch: 1, seq });
    }
  }
  check(loop.runs > 0 && !posted.some((m) => m.type !== 'snapshot'), `user IC: the worker ran it (${loop.runs} runs)`);
  // The reference: the clock runner stepped straight to the step of the run's final snapshot (every IC's inside)
  handleToWorker(loop, { type: 'final', epoch: 1, seq });
  const fin = posted.splice(0).find((m) => m.type === 'final');
  check(fin?.type === 'final', 'user IC: a final snapshot');
  if (fin?.type === 'final') {
    page = applyLists(page, fin.delta);
    steps = fin.steps;
  }
  const runner = createClockRunner();
  runner.resume(comps, wires, { timing: 'fast' });
  for (let n = 0; n < steps; n++) if (runner.tick().levelChanged) runner.run();
  const ref = runner.hand();
  check(canon(page) === canon(ref), `user IC: the page copy at step ${steps} equals the reference run`);
  check(new Set(levels).size > 1, `user IC: its output changes (${[...new Set(levels)].join(' ')})`);
  console.log(`user IC ports: ${def.ports.map((p) => `${p.type}:${p.name}`).join(" ")}`);
  console.log(`user IC: ${steps} steps, ${loop.runs} runs, ${levels.length} snapshots, outputs seen ${[...new Set(levels)].join(' ')}`);
}
// ---- 4. the clock phases come back with each snapshot, so a run started again goes on from them ----------------------
{
  // A clock at 100 Hz (a tick every 5 ms) on an LED, started 2 ms after its last tick: its ticks fall at 3, 8, 13 ms...
  const HZ = 100, HALF = 500 / HZ;
  const clk = createComponentInstance('clock', 0, 0, 'CLK', 'p_clk');
  const led = createComponentInstance('led', 200, 0, 'L', 'p_led');
  const wires: CircuitWire[] = [{ id: 'p_w', fromCompId: clk.id, fromPinId: clk.outputs[0].id, toCompId: led.id, toPinId: led.inputs[0].id, value: 0 }];
  let now = 0;
  const queue: { at: number; fn: () => void }[] = [];
  const posted: FromWorker[] = [];
  const loop = new SimRunLoop({ post: (m) => posted.push(structuredClone(m)), now: () => now, schedule: (fn, d) => queue.push({ at: now + d, fn }) });
  const run = (epoch: number, phase: number, until: number) => {
    const from = now;
    handleToWorker(loop, structuredClone({ type: 'start', epoch, lists: { components: [clk, led], wires }, options: { timing: 'fast' }, subcircuits: [], rates: [[HZ, [clk.id]]], phases: { [HZ]: phase }, inbox: [] } satisfies ToWorker));
    let last: Extract<FromWorker, { type: 'snapshot' }> | undefined;
    let lastAt = now;
    let bad = 0, snaps = 0;
    while (now < until) {
      now += 0.5;
      for (;;) {
        const i = queue.findIndex((q) => q.at <= now);
        if (i < 0) break;
        queue.splice(i, 1)[0].fn();
      }
      for (const m of posted.splice(0)) {
        if (m.type !== 'snapshot' || m.epoch !== epoch) continue;
        snaps++;
        // The time since the start's last tick is the ticks run so far and the phase after the last of them
        if (Math.abs(phase + (now - from) - (m.steps * HALF + m.phases[HZ])) > 1e-9 || !(m.phases[HZ] >= 0 && m.phases[HZ] < HALF)) bad++;
        last = m;
        lastAt = now;
        handleToWorker(loop, { type: 'ack', epoch, seq: m.seq });
      }
    }
    handleToWorker(loop, { type: 'stop' });
    queue.length = 0;
    // What the page keeps at the stop: the shown snapshot's phases and the time since it came
    return { last, bad, snaps, kept: last ? phasesAfter(last.phases, now - lastAt)[HZ] : undefined };
  };
  const a = run(1, 2, 20.5);
  check(a.snaps >= 3 && a.bad === 0, `phases: each snapshot's phase matches its ticks (${a.snaps} snapshots, ${a.bad} off)`);
  check(a.last?.steps === 4 && a.last.phases[HZ] === 0 && a.kept === 2.5, `phases: stopped at 20.5 ms, 4 ticks, the last at 18 ms (${a.last?.steps}, ${a.last?.phases[HZ]}, kept ${a.kept})`);
  check(phasesAfter({ [HZ]: 1 }, 30)[HZ] === HALF && phasesAfter({ [HZ]: 1 }, -1)[HZ] === 1, 'phases: kept time ends at the half period');
  // Started again a while later from the phases the page kept: the next tick comes half a period after the last one
  now = 100;
  const b = run(2, a.kept!, 103);
  check(b.last?.steps === 1 && b.last.phases[HZ] === 0 && b.kept === 0.5, `phases: the run started again ticks at 102.5 ms (${b.last?.steps}, kept ${b.kept} at 103 ms)`);
}
console.log(failed ? 'FAILED' : 'ok');
process.exit(failed ? 1 : 0);
