// Lesson mode suite (docs/design/lesson-mode.md section 6 step 4), in both UI languages:
// - every locale key a lesson names exists in en and tr, no series key is unused, the shared texts match in en / tr;
// - the starter fails step 1 (a check that passes on the starter is vacuous);
// - the reference solution passes every step;
// - mutants fail: per behavioural step, every single-wire deletion, gate swap and inverted output that changes what
//   the step checks (seen by the suite's own oracle, which drives the solution's parts by id) fails a check;
// - the solution moved, rotated and relabelled to default labels still passes (layout and naming tolerance);
// - named failures: OR for the sum gives the counterexample A=1 B=1 S expected 0 got 1; a built-in half adder fails
//   with the builtInAdder reason; a flat full adder fails useHalfAdders;
// - phase 6 (phase6.ts): book links, the author tool, .ldslesson files, progress files.
//
// Bundled and run by run.mjs (npm run test:lessons).
import '../fast-diff/det';
import { setLanguage, SUPPORTED_LANGUAGES, type Language } from '../../src/i18n';
import i18n from '../../src/i18n';
import { simulateCircuit } from '../../src/utils/circuitEngine';
import { createComponentInstance, updatePinPositions } from '../../src/utils/componentModel';
import { buildSubcircuitFromSelection, deleteCustomSubcircuits, getAllSubcircuits, saveCustomSubcircuits } from '../../src/utils/subcircuitManager';
import { resetCircuitState } from '../../src/utils/testVectorRunner';
import { repairWires } from '../../src/utils/wiringEngine';
import { getPart } from '../../src/parts';
import { allSeries, prepareStarter, runStep, type Lesson, type LessonSeries, type StepReport } from '../../src/lessons';
import { LESSONS_NAMESPACE } from '../../src/lessons/ns';
import { truthRows } from '../../src/lessons/check/behaviour';
import { isReferenceIc } from '../../src/lessons/check/workspace';
import { adder4Solution, fullAdderFlat, fullAdderSolution, halfAdderSolution, type SolutionCircuit } from '../../src/lessons/series/gatesToCpu/solutions';
import { referenceFullAdder, referenceHalfAdder } from '../../src/lessons/series/gatesToCpu/circuits';
import enShared from '../../src/lessons/locales/en.json';
import trShared from '../../src/lessons/locales/tr.json';
import enSeries from '../../src/lessons/series/gatesToCpu/locales/en.json';
import trSeries from '../../src/lessons/series/gatesToCpu/locales/tr.json';
import enSeries4to9 from '../../src/lessons/series/gatesToCpu/locales/lessons4to9.en.json';
import trSeries4to9 from '../../src/lessons/series/gatesToCpu/locales/lessons4to9.tr.json';
import { BLOCK_REFERENCE_KEYS } from '../../src/lessons/series/gatesToCpu/blocks';
import { finishLessons4to9, testLessons4to9 } from './lessons4to9';
import { CPU_LESSON_LOCALES } from '../../src/lessons/series/gatesToCpu/cpu';
import enBrick from '../../src/lessons/series/brickGame/locales/en.json';
import trBrick from '../../src/lessons/series/brickGame/locales/tr.json';
import enUart from '../../src/lessons/series/uartGates/locales/en.json';
import trUart from '../../src/lessons/series/uartGates/locales/tr.json';
import { testProgramLessons } from './programLessons';
import { testPortLessons } from './portLessons';
import enPort from '../../src/lessons/series/portLesson/locales/en.json';
import trPort from '../../src/lessons/series/portLesson/locales/tr.json';
import type { CircuitComponentInstance as C, CircuitWire as W, CustomSubcircuit } from '../../src/types/circuit';
import { phase6 } from './phase6';

let failures = 0;
let passes = 0;
const fail = (msg: string) => {
  failures++;
  console.log(`  FAIL ${msg}`);
};
const ok = (cond: boolean, msg: string) => (cond ? passes++ : fail(msg));

// ---- locale keys ---------------------------------------------------------------------------------------

const flatKeys = (o: Record<string, unknown>, pre = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flatKeys(v as Record<string, unknown>, `${pre}${k}.`) : [`${pre}${k}`]));

function lessonKeys(series: LessonSeries): Set<string> {
  const keys = new Set<string>([series.titleKey, ...(series.summaryKey ? [series.summaryKey] : [])]);
  for (const l of series.lessons) {
    keys.add(l.titleKey);
    keys.add(l.summaryKey);
    for (const f of l.palette?.forbid ?? []) keys.add(f.reasonKey);
    for (const s of l.steps) {
      keys.add(s.textKey);
      if (s.learnedKey) keys.add(s.learnedKey);
      for (const h of s.hints) keys.add(h.key);
    }
    for (const b of l.book ?? []) keys.add(b.titleKey);
  }
  return keys;
}

function checkLocales(): void {
  console.log('locales');
  const en = new Set(flatKeys(enShared));
  const tr = new Set(flatKeys(trShared));
  for (const k of en) ok(tr.has(k), `shared key ${k} missing in tr`);
  for (const k of tr) ok(en.has(k), `shared key ${k} missing in en`);
  for (const series of allSeries()) {
    const named = lessonKeys(series);
    // the reference IC names are read by the circuits module
    const refs = ['ref.halfAdder', 'ref.halfAdderDesc', 'ref.fullAdder', 'ref.fullAdderDesc', ...BLOCK_REFERENCE_KEYS, 'ref.shift32', 'ref.shift32Desc', 'ref.alu32', 'ref.alu32Desc', 'ref.cpu'];
    if (series.id === 'gatesToCpu') for (const k of refs) named.add(k);
    // a series' texts: its locale files (lessons 4-9 and 10-12 of gatesToCpu have their own pairs, merged into the namespace)
    const SERIES_FILES: Record<string, Record<Language, string[]>> = {
      gatesToCpu: { en: [...flatKeys(enSeries), ...flatKeys(enSeries4to9), ...flatKeys(CPU_LESSON_LOCALES.en)], tr: [...flatKeys(trSeries), ...flatKeys(trSeries4to9), ...flatKeys(CPU_LESSON_LOCALES.tr)] },
      brickGame: { en: flatKeys(enBrick), tr: flatKeys(trBrick) },
      uartGates: { en: flatKeys(enUart), tr: flatKeys(trUart) },
      portLesson: { en: flatKeys(enPort), tr: flatKeys(trPort) },
    };
    const own = SERIES_FILES[series.id];
    ok(!!own, `${series.id}: no locale files in the suite`);
    if (!own) continue;
    const files: Record<Language, Set<string>> = { en: new Set(own.en), tr: new Set(own.tr) };
    // every [part:id] of a text names a part (an unknown id shows as written)
    for (const lang of SUPPORTED_LANGUAGES)
      for (const k of files[lang]) {
        const text = i18n.t(`${series.namespace}:${k}`, { lng: lang });
        for (const m of text.matchAll(/\[part:([A-Za-z0-9]+)\]/g)) ok(!!getPart(m[1]), `${series.id}: ${k} (${lang}) names no part: ${m[1]}`);
      }
    for (const lang of SUPPORTED_LANGUAGES) {
      for (const k of named) ok(files[lang].has(k), `${series.id}: key ${k} missing in ${lang}`);
      for (const k of files[lang]) ok(named.has(k), `${series.id}: key ${k} in ${lang} is not used`);
    }
  }
}

// ---- workspace helpers ---------------------------------------------------------------------------------

/** Drop the student's ICs (keep the starter and preset ones) */
function clearOwnIcs(): void {
  deleteCustomSubcircuits(getAllSubcircuits().filter((d) => isReferenceIc(d.id) || d.id.startsWith('lsn_') || d.id.startsWith('mine_')).map((d) => d.id));
}

let pkgN = 0;
/** Packages the canvas as the Custom IC Packager does (every part selected) */
function packageCanvas(components: C[], wires: W[], name: string, prefix = 'lsn_'): CustomSubcircuit {
  const def = buildSubcircuitFromSelection(name, 'IC', '', components, wires, components);
  return { ...def, id: `${prefix}${name}_${++pkgN}` };
}

interface Ws {
  components: C[];
  wires: W[];
}

/** The wires routed as the canvas has them (the packager keeps only wires with end points) */
const routed = (w: Ws): Ws => ({ components: w.components, wires: repairWires(w.wires, w.components) });

const msNow = () => Number(process.hrtime.bigint() / 1000000n);
function runAll(lesson: Lesson, ws: Ws): (StepReport & { took: number })[] {
  return lesson.steps.map((s) => {
    const t = msNow();
    const r = runStep(lesson, s, ws, { behaviour: true });
    return { ...r, took: msNow() - t };
  });
}

const describe = (r: StepReport): string => {
  const f = r.firstFailure;
  if (!f) return 'passed';
  const finding = f.findings[0];
  const row = finding?.row ? ` row ${finding.row.inputs.map((c) => `${c.role}=${c.value}`).join(' ')} -> ${finding.row.outputs.map((o) => `${o.role}:${o.value}/${o.actual?.join('')}`).join(' ')}` : '';
  return `${f.check.kind} ${f.kind}: ${finding ? i18n.t(`${LESSONS_NAMESPACE}:${finding.key}`, finding.params) : ''}${row}`;
};

// ---- the oracle: the step's function, by driving the solution's parts by id ----------------------------

function oracleDiffers(lesson: Lesson, step: Lesson['steps'][number], comps: C[], wires: W[], roles: Record<string, string[]>): boolean {
  const roleOf = new Map(lesson.roles.map((r) => [r.role, r]));
  for (const check of step.checks) {
    if (check.kind !== 'truth' || check.on?.kind === 'ic') continue;
    const ins = check.inputs.map((r) => roleOf.get(r)!);
    for (const row of truthRows(ins, check.sample)) {
      const driven = resetCircuitState(comps).map((c) => ({ ...c, state: { ...c.state } }));
      for (const r of ins) {
        const ids = roles[r.role];
        ids.forEach((id, k) => {
          const c = driven.find((x) => x.id === id)!;
          const w = ids.length > 1 ? 1 : r.width;
          const v = ids.length > 1 ? (row[r.role] >> BigInt(k)) & 1n : row[r.role];
          getPart(c.type)!.test!.drive!(c, Array.from({ length: w }, (_, b) => Number((v >> BigInt(b)) & 1n) as 0 | 1), r.role);
        });
      }
      const sim = simulateCircuit(driven, wires);
      if (sim.oscillating) return true;
      const exp = check.expect(row);
      for (const o of check.outputs) {
        const w = roleOf.get(o)!.width;
        const m = check.mask?.[o] ?? (1n << BigInt(w)) - 1n;
        const led = sim.components.find((c) => c.id === roles[o][0])!;
        const pin = led.inputs[0];
        const bits = w > 1 ? (pin.bits ?? []) : [pin.value];
        for (let b = 0; b < w; b++) {
          if (((m >> BigInt(b)) & 1n) === 0n) continue;
          const want = Number((exp[o] >> BigInt(b)) & 1n);
          if (bits[b] !== want) return true;
        }
      }
    }
  }
  return false;
}

// ---- mutants -------------------------------------------------------------------------------------------

const SWAP: Record<string, string> = { and: 'or', or: 'and', xor: 'xnor', xnor: 'xor', nand: 'and', nor: 'or' };

function mutants(sol: SolutionCircuit): { name: string; components: C[]; wires: W[] }[] {
  const out: { name: string; components: C[]; wires: W[] }[] = [];
  sol.wires.forEach((w, i) => out.push({ name: `delete wire ${w.id}`, components: sol.components, wires: sol.wires.filter((_, j) => j !== i) }));
  sol.components.forEach((c, i) => {
    const to = SWAP[c.type];
    if (!to) return;
    // same pin keys: the new gate keeps the old one's id and pins
    const swapped = { ...c, type: to as C['type'] };
    out.push({ name: `${c.type} -> ${to} (${c.id})`, components: sol.components.map((x, j) => (j === i ? swapped : x)), wires: sol.wires });
  });
  // an inverted output: a NOT between the output part and its driver
  for (const ids of Object.values(sol.roles)) {
    const led = sol.components.find((c) => c.id === ids[0]);
    if (!led || led.inputs.length !== 1 || (led.inputs[0].width ?? 1) > 1) continue;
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

/** Moved, rotated (gates) and relabelled to the default labels */
function disguise(sol: SolutionCircuit): Ws {
  const role = new Set(Object.values(sol.roles).flat());
  const components = sol.components.map((c) => {
    let n: C = { ...c, x: c.x + 170, y: c.y + 90 };
    if (role.has(c.id)) n = { ...n, label: createComponentInstance(c.type, 0, 0).label };
    else if (['and', 'or', 'xor', 'not'].includes(c.type)) n = { ...n, rotation: 180 };
    return updatePinPositions(n);
  });
  const wires = sol.wires.map((w) => ({ ...w, ...(w.startPoint ? { startPoint: { x: w.startPoint.x + 170, y: w.startPoint.y + 90 } } : {}), ...(w.endPoint ? { endPoint: { x: w.endPoint.x + 170, y: w.endPoint.y + 90 } } : {}) }));
  return { components, wires };
}

// ---- one lesson ----------------------------------------------------------------------------------------

interface Case {
  lesson: Lesson;
  /** Library before the lesson (an earlier lesson's IC, or none) */
  before: () => CustomSubcircuit[];
  solution: () => SolutionCircuit;
  /** The step that packages the canvas (its IC goes into the library for the solution) */
  packages: boolean;
}

function testLesson(c: Case, lang: Language): void {
  const { lesson } = c;
  console.log(`${lesson.id} [${lang}]`);
  clearOwnIcs();
  const before = c.before();
  saveCustomSubcircuits(before);

  // starter fails step 1
  const st = prepareStarter(lesson);
  saveCustomSubcircuits(st.addIcs);
  const first = runStep(lesson, lesson.steps[0], { components: st.components, wires: st.wires }, { behaviour: true });
  ok(!first.passed, `${lesson.id}: the starter passes step ${lesson.steps[0].id}`);

  // the solution passes every step
  const raw = c.solution();
  const sol = { ...raw, ...routed(raw) };
  const withPackage = (comps: C[], wires: W[]) => {
    if (!c.packages) return;
    clearPackaged();
    saveCustomSubcircuits([packageCanvas(comps, wires, lesson.id.split('.')[1])]);
  };
  withPackage(sol.components, sol.wires);
  const reports = runAll(lesson, sol);
  for (const r of reports) ok(r.passed, `${lesson.id}: solution fails step ${r.stepId}: ${describe(r)}`);

  console.log(`  solution: ${reports.map((r) => `${r.stepId} ${r.took} ms`).join(', ')}`);
  // mutants (one language: they do not depend on labels)
  const tm = msNow();
  for (const step of lang === 'en' ? lesson.steps : []) {
    if (!step.checks.some((k) => k.kind === 'truth')) continue;
    const onIc = step.checks.some((k) => k.kind === 'truth' && k.on?.kind === 'ic');
    let detected = 0;
    let relevant = 0;
    // a long table (lesson 3: 512 rows a run) takes every third mutant
    const all = mutants(raw);
    const big = lesson.roles.filter((r) => r.dir === 'in').reduce((n, r) => n + r.width, 0) > 6;
    for (const pinWired of big ? all.filter((_, i) => i % 3 === 0) : all) {
      const m = { ...pinWired, ...routed(pinWired) };
      if (!oracleDiffers(lesson, onIc ? lessonStepWithCanvasTruth(lesson, step) : step, m.components, m.wires, sol.roles)) continue;
      relevant++;
      if (onIc) withPackage(m.components, m.wires);
      const r = runStep(lesson, step, onIc ? { components: sol.components, wires: sol.wires } : m, { behaviour: true });
      if (r.passed) fail(`${lesson.id}/${step.id}: mutant "${m.name}" passes`);
      else detected++;
    }
    ok(relevant > 0, `${lesson.id}/${step.id}: no mutant changes what the step checks`);
    passes += detected;
  }
  if (lang === 'en') console.log(`  mutants: ${msNow() - tm} ms`);
  withPackage(sol.components, sol.wires);

  // layout and naming tolerance
  const d = routed(disguise(raw));
  withPackage(d.components, d.wires);
  for (const r of runAll(lesson, d)) ok(r.passed, `${lesson.id}: disguised solution fails step ${r.stepId}: ${describe(r)}`);
}

/** For a step that checks an IC: the same truth on the canvas (the IC is the packaged canvas) */
function lessonStepWithCanvasTruth(lesson: Lesson, step: Lesson['steps'][number]): Lesson['steps'][number] {
  void lesson;
  return { ...step, checks: step.checks.map((k) => (k.kind === 'truth' ? { ...k, on: undefined } : k)) };
}

function clearPackaged(): void {
  deleteCustomSubcircuits(getAllSubcircuits().filter((d) => d.id.startsWith('lsn_')).map((d) => d.id));
}

// ---- named failures ------------------------------------------------------------------------------------

function namedFailures(lesson1: Lesson, lesson2: Lesson): void {
  console.log('named failures');
  clearOwnIcs();
  const sol = { ...halfAdderSolution(), ...routed(halfAdderSolution()) };
  // OR for the sum
  const orSum = sol.components.map((c) => (c.id === 'gate_xor' ? { ...c, type: 'or' as C['type'] } : c));
  const sum = lesson1.steps.find((s) => s.id === 'sum')!;
  const r = runStep(lesson1, sum, { components: orSum, wires: sol.wires }, { behaviour: true });
  const row = r.firstFailure?.findings[0]?.row;
  ok(r.firstFailure?.kind === 'wrongOutput', `OR sum: expected wrongOutput, got ${describe(r)}`);
  ok(!!row && row.inputs.every((i) => i.value === 1n) && row.outputs[0].value === 0n && row.outputs[0].actual?.[0] === 1, `OR sum: counterexample A=1 B=1 S 0/1, got ${describe(r)}`);
  // without a behavioural run the truth check is pending, structural ones pass
  const quick = runStep(lesson1, sum, { components: orSum, wires: sol.wires }, { behaviour: false });
  ok(quick.structuralPassed && !quick.passed && quick.results.some((x) => x.status === 'pending'), 'structural pass leaves the truth pending');
  // the built-in half adder part
  const ha = updatePinPositions(createComponentInstance('halfAdder', 200, 100, '', 'ha_part'));
  const sw = sol.components.filter((c) => c.type === 'switch' || c.type === 'led');
  const pins = (c: C) => [...c.inputs, ...c.outputs];
  const [inA, inB] = ha.inputs;
  const [outS, outC] = ha.outputs;
  const byId = (id: string) => sw.find((c) => c.id === id)!;
  const wires: W[] = [
    { id: 'b1', fromCompId: 'sw_A', fromPinId: pins(byId('sw_A'))[0].id, toCompId: ha.id, toPinId: inA.id, value: 0 },
    { id: 'b2', fromCompId: 'sw_B', fromPinId: pins(byId('sw_B'))[0].id, toCompId: ha.id, toPinId: inB.id, value: 0 },
    { id: 'b3', fromCompId: ha.id, fromPinId: outS.id, toCompId: 'led_S', toPinId: byId('led_S').inputs[0].id, value: 0 },
    { id: 'b4', fromCompId: ha.id, fromPinId: outC.id, toCompId: 'led_C', toPinId: byId('led_C').inputs[0].id, value: 0 },
  ];
  const r2 = runStep(lesson1, sum, routed({ components: [...sw, ha], wires }), { behaviour: true });
  ok(r2.firstFailure?.kind === 'forbiddenPart' && r2.firstFailure.findings[0]?.reasonKey === 'forbid.builtInAdder', `built-in half adder: expected forbid.builtInAdder, got ${describe(r2)}`);
  // a flat full adder: right behaviour, fails useHalfAdders (and firstHalf)
  saveCustomSubcircuits([referenceHalfAdder()]);
  const flat = routed(fullAdderFlat());
  for (const s of lesson2.steps) {
    if (s.id === 'secondHalf' || s.id === 'carryOut') {
      const truthOnly = { ...s, checks: s.checks.filter((k) => k.kind === 'truth') };
      const rr = runStep(lesson2, truthOnly, flat, { behaviour: true });
      ok(rr.passed, `flat full adder: ${s.id} truth fails: ${describe(rr)}`);
    }
    if (s.id === 'useHalfAdders' || s.id === 'firstHalf') ok(!runStep(lesson2, s, flat, { behaviour: true }).passed, `flat full adder passes ${s.id}`);
  }
  // a wrong binding override is reported by the binder, not silently ignored
  const swapped = runStep(lesson1, lesson1.steps[0], sol, { behaviour: true, overrides: { A: 'sw_B', B: 'sw_A' } });
  ok(swapped.passed && swapped.binding.bound.get('A')?.candidate.compIds[0] === 'sw_B', 'override binds A to the picked part');
}

// ---- main ----------------------------------------------------------------------------------------------

const series = allSeries()[0];
const [l1, l2, l3] = series.lessons;
checkLocales();
for (const lang of SUPPORTED_LANGUAGES) {
  setLanguage(lang);
  const t = Date.now();
  testLesson({ lesson: l1, before: () => [], solution: halfAdderSolution, packages: true }, lang);
  // lesson 2 on the reference half adder (the fallback), then on the student's own lesson 1 IC
  testLesson({ lesson: l2, before: () => [], solution: () => fullAdderSolution(getAllSubcircuits().find((d) => isReferenceIc(d.id))!), packages: true }, lang);
  const ownWs = routed(halfAdderSolution());
  const own = packageCanvas(ownWs.components, ownWs.wires, 'myHa', 'mine_');
  testLesson({ lesson: l2, before: () => [own], solution: () => fullAdderSolution(own), packages: true }, lang);
  testLesson({ lesson: l3, before: () => [], solution: () => fullAdderSolution2(), packages: true }, lang);
  testLessons4to9(lang);
  testProgramLessons(ok, describe, lang === 'en');
  void t;
}
namedFailures(l1, l2);
// the series "What is a port?": programs on the OS machine (tests/lessons/portLessons.ts)
testPortLessons(ok, describe);
// phase 6: book links, the author tool, lesson files, progress files (tests/lessons/phase6.ts)
phase6(ok);
{
  const more = finishLessons4to9();
  passes += more.passes;
  failures += more.failures;
}

/** Lesson 3 on the reference full adder the starter brings */
function fullAdderSolution2(): SolutionCircuit {
  const fa = getAllSubcircuits().find((d) => d.id.endsWith('_fa') && isReferenceIc(d.id)) ?? referenceFullAdder(referenceHalfAdder());
  return adder4Solution(fa);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exitCode = failures ? 1 : 0;
