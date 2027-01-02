// Lessons 4-9 of "From gates to RV32I" (the sequential lessons' phase), run by suite.ts in both UI languages. Per
// lesson, and per stage for a lesson that builds two circuits one after the other on its sheet:
// - the starter fails step 1;
// - the stage's reference solution passes the stage's steps (its packaged IC going into the library, as the
//   student's own, for the next stage and the IC checks);
// - mutants fail: per behavioural step, every single-wire deletion, gate swap and inverted output (sampled on big
//   circuits) that changes what the step checks, by the suite's own oracle (truth rows or clocked steps driven on
//   the solution's parts by id), fails a check;
// - the solution moved, rotated and relabelled to default labels still passes;
// - named failures: a wire for a latch, a latch for a flip-flop, a built-in flip-flop, a missing overflow gate, each
//   with its failure kind and counterexample.
import { simulateCircuit } from '../../src/utils/circuitEngine';
import { createComponentInstance, updatePinPositions } from '../../src/utils/componentModel';
import { buildSubcircuitFromSelection, deleteCustomSubcircuits, getAllSubcircuits, saveCustomSubcircuits } from '../../src/utils/subcircuitManager';
import { resetCircuitState } from '../../src/utils/testVectorRunner';
import { repairWires } from '../../src/utils/wiringEngine';
import { getPart, isClockPart } from '../../src/parts';
import i18n, { type Language } from '../../src/i18n';
import { getLesson, prepareStarter, runStep, stepRoles, type Lesson, type StepReport } from '../../src/lessons';
import { LESSONS_NAMESPACE } from '../../src/lessons/ns';
import { parseLessonFile, type LessonFile } from '../../src/lessons/imported/format';
import { truthRows } from '../../src/lessons/check/behaviour';
import { isReferenceIc } from '../../src/lessons/check/workspace';
import { ADDER4_REFERENCE_ID, ALU4_REFERENCE_ID, REG4_REFERENCE_ID } from '../../src/lessons/series/gatesToCpu/blocks';
import { FA_REFERENCE_ID } from '../../src/lessons/series/gatesToCpu/circuits';
import type { SolutionCircuit } from '../../src/lessons/series/gatesToCpu/solutions';
import {
  addSubSolution,
  alu4Solution,
  dffSolution,
  dLatchSolution,
  flagsSolution,
  latchSolution,
  regBitsSolution,
  regEnableSolution,
  regFileSolution,
  regSolution,
  shifter32Solution,
  shifter4Solution,
  sliceSolution,
} from '../../src/lessons/series/gatesToCpu/solutions4to9';
import type { CircuitComponentInstance as C, CircuitWire as W, CustomSubcircuit } from '../../src/types/circuit';

let passes = 0;
let failures = 0;
const fail = (msg: string) => {
  failures++;
  console.log(`  FAIL ${msg}`);
};
const ok = (cond: boolean, msg: string) => (cond ? passes++ : fail(msg));

interface Ws {
  components: C[];
  wires: W[];
}
type Step = Lesson['steps'][number];

const routed = (w: Ws): Ws => ({ components: w.components, wires: repairWires(w.wires, w.components) });
const msNow = () => Number(process.hrtime.bigint() / 1000000n);

let pkgN = 0;
function packageCanvas(ws: Ws, name: string, prefix: string): CustomSubcircuit {
  const def = buildSubcircuitFromSelection(name, 'IC', '', ws.components, ws.wires, ws.components);
  return { ...def, id: `${prefix}${name}_${++pkgN}` };
}
const dropIcs = (pred: (id: string) => boolean) => deleteCustomSubcircuits(getAllSubcircuits().map((d) => d.id).filter(pred));
const byId = (id: string) => getAllSubcircuits().find((d) => d.id === id)!;

const describe = (r: StepReport): string => {
  const f = r.firstFailure;
  if (!f) return 'passed';
  const finding = f.findings[0];
  const row = finding?.row ? ` row ${finding.row.inputs.map((c) => `${c.role}=${c.value}`).join(' ')} -> ${finding.row.outputs.map((o) => `${o.role}:${o.value}/${o.actual?.join('')}`).join(' ')}` : '';
  return `${f.check.kind} ${f.kind}: ${finding ? i18n.t(`${LESSONS_NAMESPACE}:${finding.key}`, finding.params) : ''}${row}`;
};

// ---- the oracle: the step's behaviour, driving the solution's parts by id ------------------------------

function driveBits(c: C, bits: (0 | 1)[], role: string): void {
  const drive = getPart(c.type)?.test?.drive;
  if (drive) drive(c, bits, role);
  else if (isClockPart(c.type)) {
    delete c.state.portValue;
    c.state.on = bits[0] === 1;
  }
}

function setRole(comps: C[], roles: Record<string, string[]>, role: string, width: number, v: bigint): void {
  const ids = roles[role];
  ids.forEach((id, k) => {
    const c = comps.find((x) => x.id === id)!;
    const w = ids.length > 1 ? 1 : width;
    const val = ids.length > 1 ? (v >> BigInt(k)) & 1n : v;
    driveBits(c, Array.from({ length: w }, (_, b) => Number((val >> BigInt(b)) & 1n) as 0 | 1), role);
  });
}

/** Does the output differ from the expected value (on the masked bits)? */
function wrong(comps: C[], roles: Record<string, string[]>, role: string, width: number, want: bigint, m: bigint): boolean {
  const led = comps.find((c) => c.id === roles[role][0])!;
  const pin = led.inputs[0];
  const bits = width > 1 ? (pin.bits ?? []) : [pin.value];
  for (let b = 0; b < width; b++) {
    if (((m >> BigInt(b)) & 1n) === 0n) continue;
    if (bits[b] !== Number((want >> BigInt(b)) & 1n)) return true;
  }
  return false;
}

const clone = (cs: C[]) => cs.map((c) => ({ ...c, inputs: c.inputs.map((p) => ({ ...p })), outputs: c.outputs.map((p) => ({ ...p })), state: { ...c.state } }));

function oracleDiffers(lesson: Lesson, step: Step, ws: Ws, roles: Record<string, string[]>): boolean {
  const roleOf = new Map(stepRoles(lesson, step).map((r) => [r.role, r]));
  const w = (r: string) => roleOf.get(r)!.width;
  for (const check of step.checks) {
    if (check.on?.kind === 'ic') continue;
    if (check.kind === 'truth') {
      for (const row of truthRows(check.inputs.map((r) => roleOf.get(r)!), check.sample)) {
        const driven = clone(resetCircuitState(ws.components));
        for (const r of check.inputs) setRole(driven, roles, r, w(r), row[r]);
        const sim = simulateCircuit(driven, ws.wires);
        if (sim.oscillating) return true;
        const exp = check.expect(row);
        for (const o of check.outputs) {
          if (exp[o] === undefined) continue;
          if (wrong(sim.components, roles, o, w(o), exp[o], check.mask?.[o] ?? (1n << BigInt(w(o))) - 1n)) return true;
        }
      }
    }
    if (check.kind === 'sequence') {
      let comps = resetCircuitState(ws.components);
      let wires = ws.wires;
      const levels: Record<string, bigint> = {};
      const settle = (set: (cs: C[]) => void) => {
        const next = clone(comps);
        set(next);
        const sim = simulateCircuit(next, wires);
        comps = sim.components;
        wires = sim.wires;
        return !!sim.oscillating;
      };
      for (const st of check.steps) {
        Object.assign(levels, st.set ?? {});
        if (settle((cs) => [...check.inputs, ...(check.clock ? [check.clock] : [])].forEach((r) => setRole(cs, roles, r, w(r), levels[r] ?? 0n)))) return true;
        if (st.tick && check.clock && settle((cs) => setRole(cs, roles, check.clock!, 1, 1n))) return true;
        for (const [o, v] of Object.entries(st.expect ?? {})) if (wrong(comps, roles, o, w(o), v, (1n << BigInt(w(o))) - 1n)) return true;
        if (st.tick && check.clock && settle((cs) => setRole(cs, roles, check.clock!, 1, 0n))) return true;
      }
    }
  }
  return false;
}

// ---- mutants and disguise ------------------------------------------------------------------------------

const SWAP: Record<string, string> = { and: 'or', or: 'and', xor: 'xnor', xnor: 'xor', nand: 'and', nor: 'or' };

function mutants(sol: SolutionCircuit): { name: string; components: C[]; wires: W[] }[] {
  const out: { name: string; components: C[]; wires: W[] }[] = [];
  sol.wires.forEach((w, i) => out.push({ name: `delete wire ${w.id}`, components: sol.components, wires: sol.wires.filter((_, j) => j !== i) }));
  sol.components.forEach((c, i) => {
    const to = SWAP[c.type];
    if (!to) return;
    out.push({ name: `${c.type} -> ${to} (${c.id})`, components: sol.components.map((x, j) => (j === i ? { ...c, type: to as C['type'] } : x)), wires: sol.wires });
  });
  for (const ids of Object.values(sol.roles)) {
    const led = sol.components.find((c) => c.id === ids[0]);
    if (!led || led.type !== 'led' || (led.inputs[0].width ?? 1) > 1) continue;
    const feed = sol.wires.filter((w) => w.toPinId === led.inputs[0].id || w.fromPinId === led.inputs[0].id);
    if (feed.length !== 1) continue;
    const f = feed[0];
    const src = f.toPinId === led.inputs[0].id ? { comp: f.fromCompId, pin: f.fromPinId } : { comp: f.toCompId, pin: f.toPinId };
    const not = updatePinPositions(createComponentInstance('not', led.x - 60, led.y + 200, '', `mut_not_${led.id}`));
    out.push({
      name: `inverted ${led.id}`,
      components: [...sol.components, not],
      wires: [
        ...sol.wires.filter((w) => w !== f),
        { id: 'mut_w1', fromCompId: src.comp, fromPinId: src.pin, toCompId: not.id, toPinId: not.inputs[0].id, value: 0 },
        { id: 'mut_w2', fromCompId: not.id, fromPinId: not.outputs[0].id, toCompId: led.id, toPinId: led.inputs[0].id, value: 0 },
      ],
    });
  }
  return out;
}

function disguise(sol: SolutionCircuit): Ws {
  const role = new Set(Object.values(sol.roles).flat());
  const components = sol.components.map((c) => {
    let n: C = { ...c, x: c.x + 170, y: c.y + 90 };
    if (role.has(c.id)) n = { ...n, label: createComponentInstance(c.type, 0, 0).label };
    else if (['and', 'or', 'xor', 'not', 'nor'].includes(c.type)) n = { ...n, rotation: 180 };
    return updatePinPositions(n);
  });
  const wires = sol.wires.map((w) => ({ ...w, ...(w.startPoint ? { startPoint: { x: w.startPoint.x + 170, y: w.startPoint.y + 90 } } : {}), ...(w.endPoint ? { endPoint: { x: w.endPoint.x + 170, y: w.endPoint.y + 90 } } : {}) }));
  return { components, wires };
}

// ---- one lesson ----------------------------------------------------------------------------------------

interface Stage {
  /** The steps this solution passes */
  steps: string[];
  solution: () => SolutionCircuit;
  /** The stage ends by packaging the canvas: the IC goes into the library as the student's own */
  packages?: boolean;
  /** Mutants tried per step at most (big circuits take a sample) */
  maxMutants?: number;
}

interface Case {
  lesson: Lesson;
  stages: Stage[];
}

function runLesson(c: Case, lang: Language): void {
  const { lesson } = c;
  console.log(`${lesson.id} [${lang}]`);
  dropIcs((id) => isReferenceIc(id) || id.startsWith('lsn_') || id.startsWith('mine_'));
  const st = prepareStarter(lesson);
  saveCustomSubcircuits(st.addIcs);
  const first = runStep(lesson, lesson.steps[0], { components: st.components, wires: st.wires }, { behaviour: true });
  ok(!first.passed, `${lesson.id}: the starter passes step ${lesson.steps[0].id}`);

  c.stages.forEach((stage, si) => {
    const prefix = `lsn_${si}_`;
    const steps = stage.steps.map((id) => lesson.steps.find((s) => s.id === id)!);
    const raw = stage.solution();
    const sol = { ...raw, ...routed(raw) };
    const withPackage = (ws: Ws) => {
      if (!stage.packages) return;
      dropIcs((id) => id.startsWith(prefix));
      saveCustomSubcircuits([packageCanvas(ws, lesson.id.split('.')[1], prefix)]);
    };
    withPackage(sol);
    const times: string[] = [];
    for (const s of steps) {
      const t = msNow();
      const r = runStep(lesson, s, sol, { behaviour: true });
      times.push(`${s.id} ${msNow() - t} ms`);
      ok(r.passed, `${lesson.id}: solution fails step ${s.id}: ${describe(r)}`);
    }
    console.log(`  stage ${si + 1} solution: ${times.join(', ')}`);

    if (lang === 'en') {
      const tm = msNow();
      for (const step of steps) {
        const behavioural = step.checks.filter((k) => k.kind === 'truth' || k.kind === 'sequence');
        if (!behavioural.length) continue;
        const onIc = behavioural.some((k) => k.on?.kind === 'ic');
        const canvasStep: Step = onIc ? { ...step, checks: step.checks.map((k) => (k.kind === 'truth' || k.kind === 'sequence' ? { ...k, on: undefined } : k)) } : step;
        const all = mutants(raw);
        // a sample, evenly over the solution; an IC step's truth is the canvas's, packaged, so fewer there
        const every = Math.max(1, Math.ceil(all.length / (onIc ? 6 : (stage.maxMutants ?? 16))));
        let relevant = 0;
        for (const m0 of all.filter((_, i) => i % every === 0)) {
          const m = { ...m0, ...routed(m0) };
          if (!oracleDiffers(lesson, canvasStep, m, sol.roles)) continue;
          relevant++;
          if (onIc) withPackage(m);
          const r = runStep(lesson, step, onIc ? sol : m, { behaviour: true });
          if (r.passed) fail(`${lesson.id}/${step.id}: mutant "${m.name}" passes`);
          else passes++;
        }
        ok(relevant > 0, `${lesson.id}/${step.id}: no mutant changes what the step checks`);
      }
      console.log(`  stage ${si + 1} mutants: ${msNow() - tm} ms`);
    }

    const d = routed(disguise(raw));
    withPackage(d);
    for (const s of steps) {
      const r = runStep(lesson, s, d, { behaviour: true });
      ok(r.passed, `${lesson.id}: disguised solution fails step ${s.id}: ${describe(r)}`);
    }
    // the clean package for the next stages
    withPackage(sol);
  });
}

const own = (prefix: string) => getAllSubcircuits().filter((d) => d.id.startsWith(prefix)).at(-1)!;

// ---- named failures ------------------------------------------------------------------------------------

function namedFailures(): void {
  console.log('named failures (lessons 4-9)');
  dropIcs((id) => isReferenceIc(id) || id.startsWith('lsn_') || id.startsWith('mine_'));
  const reg = getLesson('gatesToCpu.register')!;
  const stepOf = (l: Lesson, id: string) => l.steps.find((s) => s.id === id)!;
  // a wire from S to Q is no latch: it fails when the latch should hold
  const wireLatch = routed(latchSolution());
  const sw = wireLatch.components.filter((c) => c.type === 'switch' || c.type === 'led');
  const sComp = sw.find((c) => c.label === 'S')!;
  const qComp = sw.find((c) => c.label === 'Q')!;
  const seqOnly = (st: Step): Step => ({ ...st, checks: st.checks.filter((k) => k.kind === 'sequence') });
  const r1 = runStep(reg, seqOnly(stepOf(reg, 'latch')), routed({ components: sw, wires: [{ id: 'w', fromCompId: sComp.id, fromPinId: sComp.outputs[0].id, toCompId: qComp.id, toPinId: qComp.inputs[0].id, value: 0 }] }), { behaviour: true });
  const seqFail = r1.results.find((r) => r.check.kind === 'sequence');
  const tr1 = seqFail?.findings[0]?.row?.trace;
  ok(seqFail?.kind === 'wrongSequence' && seqFail.findings[0]?.key === 'sequence.wrongStep', `wire latch: expected wrongSequence, got ${describe(r1)}`);
  ok(!!tr1 && tr1.length === 4 && tr1[3].outputs[0].value === 1n && tr1[3].outputs[0].actual?.[0] === 0, `wire latch: trace ends at step 4 (S back to 0, Q expected 1 got 0): ${JSON.stringify(tr1?.map((t) => t.outputs.map((o) => [String(o.value), o.actual])))}`);
  // a D latch clocked by CLK is no flip-flop: Q follows D while CLK is held high (step 8)
  const latchAsFf = routed(dLatchSolution());
  const relabelled = { ...latchAsFf, components: latchAsFf.components.map((c) => (c.label === 'EN' ? { ...c, label: 'CLK' } : c)) };
  const r2 = runStep(reg, stepOf(reg, 'flipFlop'), relabelled, { behaviour: true });
  const f2 = r2.firstFailure;
  ok(f2?.kind === 'wrongSequence' && f2.findings[0]?.params?.row === 8, `latch as flip-flop: expected wrongSequence at step 8, got ${describe(r2)}`);
  ok(f2?.findings[0]?.row?.trace?.at(-1)?.clock === 1n, 'latch as flip-flop: the trace shows the clock held high');
  // the built-in D flip-flop is forbidden
  const ff = updatePinPositions(createComponentInstance('flipFlopD', 300, 100, '', 'ff_part'));
  const dff = routed(dffSolution());
  const r3 = runStep(reg, stepOf(reg, 'flipFlop'), { components: [...dff.components, ff], wires: dff.wires }, { behaviour: true });
  ok(r3.firstFailure?.kind === 'forbiddenPart' && r3.firstFailure.findings[0]?.reasonKey === 'forbid.builtInMemory', `built-in flip-flop: expected forbid.builtInMemory, got ${describe(r3)}`);
  // the D flip-flop passes with a switch or a push button as its clock
  for (const part of ['switch', 'pushbutton'] as const) {
    // from the unrouted solution: routed wires keep end points at the clock's pin
    const raw = dffSolution();
    const clk = raw.components.find((c) => c.type === 'clock')!;
    const by = updatePinPositions(createComponentInstance(part, clk.x, clk.y, 'CLK', clk.id));
    const pin = (id: string) => (id === clk.outputs[0].id ? by.outputs[0].id : id);
    const rp = runStep(reg, stepOf(reg, 'flipFlop'), routed({ components: raw.components.map((c) => (c === clk ? by : c)), wires: raw.wires.map((w) => ({ ...w, fromPinId: pin(w.fromPinId), toPinId: pin(w.toPinId) })) }), { behaviour: true });
    ok(rp.passed, `flip-flop clocked by a ${part} fails: ${describe(rp)}`);
  }
  // without the overflow gates V is wrong
  saveCustomSubcircuits(prepareStarter(getLesson('gatesToCpu.addSub')!).addIcs);
  const addSub = getLesson('gatesToCpu.addSub')!;
  const sol = routed(addSubSolution(byId(ADDER4_REFERENCE_ID)));
  const vLed = sol.components.find((c) => c.label === 'V')!;
  const noV = { components: sol.components, wires: sol.wires.filter((w) => w.toPinId !== vLed.inputs[0].id) };
  const r4 = runStep(addSub, stepOf(addSub, 'overflow'), noV, { behaviour: true });
  ok(r4.firstFailure?.kind === 'wrongOutput' && !r4.firstFailure.findings[0]?.row?.trace, `no overflow gate: expected wrongOutput, got ${describe(r4)}`);
  ok(runStep(addSub, stepOf(addSub, 'invert'), noV, { behaviour: true }).passed, 'no overflow gate still passes invert');
}

// ---- main ----------------------------------------------------------------------------------------------

export function testLessons4to9(lang: Language): void {
  const L = (id: string) => getLesson(`gatesToCpu.${id}`)!;
  // --lesson=<id> runs one lesson only (while writing one)
  const only = process.argv.find((a) => a.startsWith('--lesson='))?.slice(9);
  const testLesson = (c: Case, l: Language) => (!only || c.lesson.id.endsWith(only) ? runLesson(c, l) : undefined);
  testLesson({ lesson: L('addSub'), stages: [{ steps: ['add', 'invert', 'overflow', 'package'], solution: () => addSubSolution(byId(ADDER4_REFERENCE_ID)), packages: true, maxMutants: 8 }] }, lang);
  testLesson(
    {
      lesson: L('alu'),
      stages: [
        { steps: ['logic', 'add', 'sub', 'packageSlice'], solution: () => sliceSolution(byId(FA_REFERENCE_ID)), packages: true },
        { steps: ['chain', 'package'], solution: () => alu4Solution(own('lsn_0_')), packages: true, maxMutants: 8 },
      ],
    },
    lang,
  );
  testLesson({ lesson: L('flags'), stages: [{ steps: ['place', 'zero', 'negative', 'unsigned', 'signed', 'package'], solution: () => flagsSolution(byId(ALU4_REFERENCE_ID)), packages: true, maxMutants: 6 }] }, lang);
  testLesson(
    {
      lesson: L('register'),
      stages: [
        { steps: ['latch'], solution: latchSolution },
        { steps: ['dLatch'], solution: dLatchSolution },
        { steps: ['flipFlop', 'packageFlipFlop'], solution: dffSolution, packages: true },
        { steps: ['bits'], solution: () => regBitsSolution(own('lsn_2_')) },
        { steps: ['enable'], solution: () => regEnableSolution(own('lsn_2_')) },
        { steps: ['reset', 'package'], solution: () => regSolution(own('lsn_2_')), packages: true },
      ],
    },
    lang,
  );
  testLesson({ lesson: L('regFile'), stages: [{ steps: ['registers', 'write', 'zero', 'read2', 'package'], solution: () => regFileSolution(byId(REG4_REFERENCE_ID)), packages: true, maxMutants: 12 }] }, lang);
  testLesson(
    {
      lesson: L('shifter'),
      stages: [
        { steps: ['left', 'right', 'arith'], solution: shifter4Solution },
        { steps: ['wide', 'package'], solution: shifter32Solution, packages: true, maxMutants: 10 },
      ],
    },
    lang,
  );
}

/** A teacher's lesson file with a sequence check: the D flip-flop, its solution, and one broken file per rule */
function sequenceFile(): void {
  console.log('lesson file with a sequence check');
  const sol = routed(dffSolution());
  const steps = [
    { set: { D: 0, CLK: 0 }, tick: true, expect: { Q: 0 } },
    { set: { D: 1 }, expect: { Q: 0 } },
    { tick: true, expect: { Q: 1 } },
    { set: { D: '0b0', CLK: 1 }, expect: { Q: 1 } },
    { set: { CLK: 0 }, tick: true, expect: { Q: '0' } },
  ];
  const file = {
    format: 'ldslesson',
    v: 1,
    lesson: {
      id: 'test.dff',
      version: 1,
      titleKey: 'title',
      summaryKey: 'summary',
      starter: { kind: 'empty' },
      roles: [{ role: 'D', dir: 'in', width: 1 }, { role: 'CLK', dir: 'clock', width: 1 }, { role: 'Q', dir: 'out', width: 1 }],
      steps: [{ id: 'ff', textKey: 'ff.text', hints: [{ key: 'ff.hint', level: 1, when: 'wrongSequence' }], checks: [{ kind: 'sequence', inputs: ['D'], clock: 'CLK', outputs: ['Q'], steps }] }],
    },
    texts: { en: { title: 'D flip-flop', summary: 'x', ff: { text: 'x', hint: 'x' } }, tr: { title: 'D flip-flop', summary: 'x', ff: { text: 'x', hint: 'x' } } },
    solution: { components: sol.components, wires: sol.wires },
  } as unknown as LessonFile;
  const clone = () => JSON.parse(JSON.stringify(file)) as LessonFile & { lesson: { steps: { checks: Record<string, unknown>[] }[] } };
  const r = parseLessonFile(clone());
  ok(r.ok, `sequence file: parses (${r.ok ? '' : JSON.stringify(r.errors[0])})`);
  if (r.ok) {
    const check = r.lesson.steps[0].checks[0];
    ok(check.kind === 'sequence' && check.steps[3].set?.D === 0n && check.steps[4].expect?.Q === 0n && check.clock === 'CLK', 'sequence file: values read as bigints, clock kept');
    ok(runStep(r.lesson, r.lesson.steps[0], { ...sol, library: [] }, { behaviour: true }).passed, 'sequence file: the D flip-flop passes');
    const latch = runStep(r.lesson, r.lesson.steps[0], { ...routed(dLatchSolution()), library: [] }, { behaviour: true });
    ok(!latch.passed, `sequence file: a D latch fails (${describe(latch)})`);
  }
  const bad: [string, (f: ReturnType<typeof clone>) => void, string][] = [
    ['no steps', (f) => (f.lesson.steps[0].checks[0].steps = []), 'imported.err.seqSteps'],
    ['a value too wide', (f) => ((f.lesson.steps[0].checks[0].steps as { set?: Record<string, unknown> }[])[1].set = { D: 2 }), 'imported.err.seqValue'],
    ['a bad value', (f) => ((f.lesson.steps[0].checks[0].steps as { set?: Record<string, unknown> }[])[1].set = { D: 'one' }), 'imported.err.seqValue'],
    ['an output set', (f) => ((f.lesson.steps[0].checks[0].steps as { set?: Record<string, unknown> }[])[1].set = { Q: 1 }), 'imported.err.seqRole'],
    ['tick not a boolean', (f) => ((f.lesson.steps[0].checks[0].steps as { tick?: unknown }[])[1].tick = 'yes'), 'imported.err.seqStep'],
    ['an unknown output', (f) => (f.lesson.steps[0].checks[0].outputs = ['X']), 'imported.err.unknownRole'],
  ];
  for (const [name, mut, key] of bad) {
    const f = clone();
    mut(f);
    const b = parseLessonFile(f);
    ok(!b.ok && b.errors[0]?.key === key, `sequence file, ${name}: expected ${key}, got ${b.ok ? 'ok' : b.errors[0]?.key}`);
  }
}

export function finishLessons4to9(): { passes: number; failures: number } {
  namedFailures();
  sequenceFile();
  return { passes, failures };
}
