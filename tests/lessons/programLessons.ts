// The lessons whose checks run programs or a serial line (lesson-mode phase 5): lessons 10-12 of "From gates to
// RV32I", the "Brick game" and "UART from gates" series. Per lesson: the starter fails step 1, the reference solution
// passes every step, and named mutants fail the step they break (the generic mutant loop of suite.ts is for truth
// tables: a program run is too long to try every wire). Imported by suite.ts.
import { createComponentInstance, pinKey, updatePinPositions } from '../../src/utils/componentModel';
import { buildSubcircuitFromSelection, deleteCustomSubcircuits, getAllSubcircuits, saveCustomSubcircuits } from '../../src/utils/subcircuitManager';
import { repairWires } from '../../src/utils/wiringEngine';
import { getLesson, prepareStarter, runStep, type Lesson, type StepReport } from '../../src/lessons';
import { isReferenceIc } from '../../src/lessons/check/workspace';
import { parseLessonFile } from '../../src/lessons/imported/format';
import { PERIPH_LEDS } from '../../src/lessons/series/gatesToCpu/cpu/programs';
import { ADD4_REFERENCE_ID, SHIFT32_REFERENCE_ID, referenceAdderChain, referenceShifter32 } from '../../src/lessons/series/gatesToCpu/cpu/circuits';
import { alu32Solution, attachAluSolution, peripheralSolution } from '../../src/lessons/series/gatesToCpu/cpu/solutions';
import { echoSolution, rxSolution, txSolution } from '../../src/lessons/series/uartGates/circuits';
import { rv32iBrick } from '../../src/presets/rv32i/brick';
import { EXP_TUNNEL } from '../../src/presets/rv32i/expansion';
import type { CircuitComponentInstance as C, CircuitWire as W, CustomSubcircuit } from '../../src/types/circuit';

interface Ws {
  components: C[];
  wires: W[];
}
type Ok = (cond: boolean, msg: string) => void;
type Describe = (r: StepReport) => string;

const msNow = () => Number(process.hrtime.bigint() / 1000000n);
const routed = (w: Ws): Ws => ({ components: w.components, wires: repairWires(w.wires, w.components) });

// ---- mutation helpers: every one names the part by id or label ----------------------------------------

const byLabel = (ws: Ws, label: string, type?: string): C => {
  const c = ws.components.find((x) => x.label === label && (!type || x.type === type));
  if (!c) throw new Error(`mutant: no part ${label}`);
  return c;
};
const byId = (ws: Ws, id: string): C => {
  const c = ws.components.find((x) => x.id === id);
  if (!c) throw new Error(`mutant: no part ${id}`);
  return c;
};
const pinId = (c: C, key: string): string => {
  // a part's pin by its key, an IC's port by its name
  const p = [...c.inputs, ...c.outputs].find((q) => pinKey(c, q) === key) ?? [...c.inputs, ...c.outputs].find((q) => q.name === key);
  if (!p) throw new Error(`mutant: no pin ${c.id}.${key}`);
  return p.id;
};

let mutN = 0;
/** The input pin `key` of `c` driven by a constant instead of its wire */
function tie(ws: Ws, c: C, key: string, value: number, width = 1): Ws {
  const to = pinId(c, key);
  let k = createComponentInstance('constant', c.x - 60, c.y, '', `mut_const_${++mutN}`);
  k = updatePinPositions({ ...k, state: { ...k.state, constValue: value } });
  if (width > 1) k = updatePinPositions({ ...k, outputs: k.outputs.map((p) => ({ ...p, bitWidth: width })) });
  const wires = ws.wires.filter((w) => !(w.toCompId === c.id && w.toPinId === to));
  return { components: [...ws.components, k], wires: [...wires, { id: `mut_w${mutN}`, fromCompId: k.id, fromPinId: k.outputs[0].id, toCompId: c.id, toPinId: to, value: 0 }] };
}
/** The sources of two input pins swapped */
function swapSources(ws: Ws, a: [C, string], b: [C, string]): Ws {
  const pa = pinId(a[0], a[1]);
  const pb = pinId(b[0], b[1]);
  const wa = ws.wires.find((w) => w.toCompId === a[0].id && w.toPinId === pa);
  const wb = ws.wires.find((w) => w.toCompId === b[0].id && w.toPinId === pb);
  if (!wa || !wb) throw new Error('mutant: unwired pin');
  return { components: ws.components, wires: ws.wires.map((w) => (w === wa ? { ...w, fromCompId: wb.fromCompId, fromPinId: wb.fromPinId } : w === wb ? { ...w, fromCompId: wa.fromCompId, fromPinId: wa.fromPinId } : w)) };
}
const patch = (ws: Ws, c: C, f: (c: C) => C): Ws => ({ components: ws.components.map((x) => (x === c ? f(x) : x)), wires: ws.wires });

// ---- the runner ----------------------------------------------------------------------------------------

interface Mutant {
  name: string;
  /** the step it must fail */
  step: string;
  /** a step before it that it must still pass (it breaks only what that step adds) */
  passes?: string;
  make: (sol: Ws) => Ws;
}

interface ProgramCase {
  lesson: string;
  /** ICs in the library before the lesson opens (an earlier lesson's result) */
  before?: () => CustomSubcircuit[];
  solution: () => Ws & { ics?: CustomSubcircuit[] };
  /** the solution's canvas packaged into the library before the steps run (an `icDefined` step) */
  packages?: boolean;
  mutants?: Mutant[];
}

let pkg = 0;
const packageCanvas = (ws: Ws, name: string): CustomSubcircuit => ({ ...buildSubcircuitFromSelection(name, 'IC', '', ws.components, ws.wires, ws.components), id: `lsn_${name}_${++pkg}` });

function runCase(c: ProgramCase, ok: Ok, describe: Describe, mutants: boolean): void {
  const lesson = getLesson(c.lesson) as Lesson;
  const t0 = msNow();
  saveCustomSubcircuits(c.before?.() ?? []);
  const st = prepareStarter(lesson);
  saveCustomSubcircuits(st.addIcs);
  const first = runStep(lesson, lesson.steps[0], { components: st.components, wires: st.wires }, { behaviour: true });
  ok(!first.passed, `${lesson.id}: the starter passes step ${lesson.steps[0].id}`);

  const raw = c.solution();
  saveCustomSubcircuits(raw.ics ?? []);
  const sol = routed(raw);
  if (c.packages) saveCustomSubcircuits([packageCanvas(sol, lesson.id.split('.')[1])]);
  const times: string[] = [];
  for (const s of lesson.steps) {
    const t = msNow();
    const r = runStep(lesson, s, sol, { behaviour: true });
    times.push(`${s.id} ${msNow() - t} ms`);
    ok(r.passed, `${lesson.id}: solution fails step ${s.id}: ${describe(r)}`);
  }
  for (const m of mutants ? (c.mutants ?? []) : []) {
    const ws = routed(m.make(raw));
    const step = lesson.steps.find((s) => s.id === m.step)!;
    const r = runStep(lesson, step, ws, { behaviour: true });
    ok(!r.passed, `${lesson.id}/${m.step}: mutant "${m.name}" passes`);
    if (m.passes) {
      const before = runStep(lesson, lesson.steps.find((s) => s.id === m.passes)!, ws, { behaviour: true });
      ok(before.passed, `${lesson.id}/${m.passes}: mutant "${m.name}" fails a step it does not break: ${describe(before)}`);
    }
    // a mutant may put its own ICs in the library (a CPU with a broken ALU): the solution's back
    saveCustomSubcircuits(raw.ics ?? []);
  }
  console.log(`${lesson.id}: ${msNow() - t0} ms (${times.join(', ')}${mutants && c.mutants?.length ? `, ${c.mutants.length} mutants` : ''})`);
}

// ---- the cases -----------------------------------------------------------------------------------------

const add4Ref = () => getAllSubcircuits().find((d) => d.id === ADD4_REFERENCE_ID)!;
const shift32Ref = () => getAllSubcircuits().find((d) => d.id === SHIFT32_REFERENCE_ID)!;
/** The ALU of lesson 10 as the student packages it (the last one packaged) */
const packagedAlu = () => [...getAllSubcircuits()].reverse().find((d) => d.id.startsWith('lsn_alu32_'))!;

/** Lesson 10's solution with the first adder's carry in at 0: ADD right, SUB one too small */
const noSubCarry = (ws: Ws) => tie(ws, byLabel(ws, 'ADD4 0'), 'CIN', 0);

function cpuCases(): ProgramCase[] {
  return [
    {
      lesson: 'gatesToCpu.alu32',
      solution: () => alu32Solution(add4Ref(), shift32Ref()),
      packages: true,
      mutants: [
        { name: 'no +1 for SUB', step: 'sub', passes: 'add', make: noSubCarry },
        { name: 'OR for AND', step: 'logic', passes: 'sub', make: (ws) => patch(ws, byLabel(ws, 'AND', 'and'), (c) => ({ ...c, type: 'or' })) },
        { name: 'SLTU from the carry, not its inverse', step: 'compare', passes: 'logic', make: (ws) => { const inv = ws.components.find((c) => c.type === 'not' && ws.wires.some((w) => w.fromCompId === c.id && ws.components.find((x) => x.id === w.toCompId)?.type === 'bitExtender'))!; return patch(ws, inv, (c) => ({ ...c, type: 'buffer' })); } },
        { name: 'SRL for SRA', step: 'shift', passes: 'compare', make: (ws) => tie(ws, byLabel(ws, 'SHIFT32'), 'ARITH', 0) },
        { name: 'shifts always left', step: 'shift', passes: 'compare', make: (ws) => tie(ws, byLabel(ws, 'SHIFT32'), 'RIGHT', 0) },
      ],
    },
    {
      lesson: 'gatesToCpu.attachAlu',
      solution: () => {
        const alu = packagedAlu();
        const s = attachAluSolution(alu);
        return { components: s.components, wires: s.wires, ics: [alu, ...s.cpus] };
      },
      mutants: [
        {
          name: 'an ALU whose SUB has no +1',
          step: 'run',
          passes: 'swap',
          make: (ws) => {
            // the student's ALU IC itself with the bug (same id: the CPU's instance takes the new contents)
            const own = packagedAlu();
            saveCustomSubcircuits([{ ...packageCanvas(routed(noSubCarry(alu32Solution(add4Ref(), shift32Ref()))), 'badAlu'), id: own.id }]);
            return ws;
          },
        },
      ],
    },
    {
      lesson: 'gatesToCpu.peripheral',
      solution: peripheralSolution,
      mutants: [
        { name: 'LEDS written by register 1 too', step: 'leds', make: (ws) => patch(ws, byLabel(ws, 'LEDS write'), (c) => ({ ...c, state: { ...c.state, negated: [] } })) },
        {
          name: 'the connector still drives EXP_Q0',
          step: 'readback',
          passes: 'leds',
          make: (ws) => {
            let t = createComponentInstance('tunnel', 0, 0, EXP_TUNNEL.q(0), 'mut_q0');
            t = updatePinPositions(t);
            const tied = tie({ components: [...ws.components, t], wires: ws.wires }, t, pinKey(t, t.inputs[0]), 0, 32);
            return tied;
          },
        },
        { name: 'TIMER loaded by register 0', step: 'timer', passes: 'readback', make: (ws) => patch(ws, byLabel(ws, 'TIMER write'), (c) => ({ ...c, state: { ...c.state, negated: [1] } })) },
      ],
    },
  ];
}

function brickCases(): ProgramCase[] {
  const sol = (n: number) => () => {
    const t = rv32iBrick(n, []);
    return { components: t.components, wires: t.wires, ics: t.subcircuits };
  };
  return [
    {
      lesson: 'brickGame.cpu',
      solution: sol(1),
      mutants: [
        { name: 'the LED row loaded by every store', step: 'ledrow', passes: 'ram', make: (ws) => tie(ws, byId(ws, 'rv_ledrow_reg'), 'en', 1) },
        { name: 'RAM written by I/O stores', step: 'ram', passes: 'run', make: (ws) => { const ram = byLabel(ws, 'DMEM', 'ram'); const reg = byId(ws, 'rv_ledrow_reg'); return swapSources(ws, [ram, 'we'], [reg, 'en']); } },
      ],
    },
    { lesson: 'brickGame.field', solution: sol(2), mutants: [{ name: 'rows 0 and 1 swapped', step: 'slots', make: (ws) => swapSources(ws, [byId(ws, 'rv_row0'), 'en'], [byId(ws, 'rv_row1'), 'en']) }] },
    {
      lesson: 'brickGame.keys',
      solution: sol(3),
      mutants: [
        { name: 'TIMER does not count', step: 'timer', passes: 'keys', make: (ws) => tie(ws, byId(ws, 'rv_timer'), 'ct', 0) },
        { name: 'KEYS in the wrong order', step: 'keys', make: (ws) => { const into = (id: string) => ws.wires.find((w) => w.fromCompId === id)!; const a = into('rv_key_left'); const b = into('rv_key_down'); return { components: ws.components, wires: ws.wires.map((w) => (w === a ? { ...w, fromCompId: b.fromCompId, fromPinId: b.fromPinId } : w === b ? { ...w, fromCompId: a.fromCompId, fromPinId: a.fromPinId } : w)) }; } },
      ],
    },
    { lesson: 'brickGame.digits', solution: sol(4), mutants: [{ name: 'LEVEL and LINES on each other\'s slot', step: 'numbers', passes: 'score', make: (ws) => swapSources(ws, [byId(ws, 'rv_level'), 'en'], [byId(ws, 'rv_lines'), 'en']) }] },
    { lesson: 'brickGame.sound', solution: sol(5), mutants: [{ name: 'the enable and N3 swapped', step: 'buzzer', passes: 'register', make: (ws) => swapSources(ws, [byId(ws, 'rv_buzzer'), 'in'], [byId(ws, 'rv_buzzer'), 'pitch3']) }] },
    { lesson: 'brickGame.game', solution: sol(6), mutants: [{ name: 'NEXT rows 0 and 1 swapped', step: 'next', make: (ws) => swapSources(ws, [byId(ws, 'rv_next0'), 'en'], [byId(ws, 'rv_next1'), 'en']) }] },
  ];
}

function uartCases(): ProgramCase[] {
  return [
    {
      lesson: 'uartGates.tx',
      solution: txSolution,
      mutants: [
        { name: 'WR is the button itself', step: 'onePress', passes: 'send', make: (ws) => tie(ws, byId(ws, 'gt_wr'), 'in1', 1) },
        { name: 'd0 and d1 swapped', step: 'send', make: (ws) => swapSources(ws, [byId(ws, 'gt_tx_sr'), 'd8'], [byId(ws, 'gt_tx_sr'), 'd7']) },
        { name: 'TX not held at 1 while idle', step: 'send', make: (ws) => tie(ws, byId(ws, 'gt_tx_out'), 'in1', 0) },
      ],
    },
    {
      lesson: 'uartGates.rx',
      solution: rxSolution,
      mutants: [
        { name: 'the baud counter loaded with 0 (samples at the bit edges)', step: 'byte', make: (ws) => patch(ws, byId(ws, 'gr_rx_two'), (c) => ({ ...c, state: { ...c.state, constValue: 0 } })) },
        { name: 'RD does not clear RXAV', step: 'rxav', passes: 'byte', make: (ws) => tie(ws, byId(ws, 'gr_rx_av'), 'k', 0) },
      ],
    },
    { lesson: 'uartGates.echo', solution: echoSolution, mutants: [{ name: 'the byte never read (RD at 0): it goes out again and again', step: 'loop', make: (ws) => tie(ws, byId(ws, 'ge_rx_av'), 'k', 0) }] },
  ];
}

/** A teacher's lesson file may use `program` and `serial` checks: they parse, and a bad one is refused */
function lessonFileChecks(ok: Ok, describe: Describe): void {
  const file = (checks: unknown[], roles: unknown[] = [{ role: 'X', dir: 'in', width: 1 }]) => ({
    format: 'ldslesson',
    v: 1,
    lesson: { id: 'test.program', roles, steps: [{ id: 's', textKey: 's.text', hints: [], checks }] },
    texts: { en: { title: 'T', summary: 'S', s: { text: 'x' } }, tr: { title: 'T', summary: 'S', s: { text: 'x' } } },
  });
  const program = { kind: 'program', program: { asm: PERIPH_LEDS }, cycles: 400, expect: [{ kind: 'register', label: 'LEDS', value: 0x5a }, { kind: 'register', label: 'OUT', value: 0x77 }, { kind: 'lockstep' }] };
  const r = parseLessonFile(file([program]));
  ok(r.ok, `lesson file: a program check is refused: ${r.ok ? '' : JSON.stringify(r.errors[0])}`);
  if (r.ok) {
    const res = runStep(r.lesson, r.lesson.steps[0], routed(peripheralSolution()), { behaviour: true });
    ok(res.passed, `lesson file: its program check fails on the peripheral: ${describe(res)}`);
  }
  const serial = { kind: 'serial', mode: 'tx', bytes: [0x41], bitCycles: 4, data: 'DIN', send: 'SEND' };
  const roles = [{ role: 'DIN', dir: 'in', width: 8 }, { role: 'SEND', dir: 'in', width: 1 }];
  const sr = parseLessonFile(file([serial], roles));
  ok(sr.ok, `lesson file: a serial check is refused: ${sr.ok ? '' : JSON.stringify(sr.errors[0])}`);
  if (sr.ok) ok(runStep(sr.lesson, sr.lesson.steps[0], routed(txSolution()), { behaviour: true }).passed, 'lesson file: its serial check fails on the transmitter');
  const bad = [
    { ...program, cycles: 0 },
    { ...program, program: { words: [1, 2] } },
    { ...program, expect: [{ kind: 'register', label: 'OUT' }] },
    { ...serial, mode: 'both' },
    { ...serial, bytes: [256] },
  ];
  for (const b of bad) ok(!parseLessonFile(file([b], roles)).ok, `lesson file: a bad check is taken: ${JSON.stringify(b).slice(0, 80)}`);
  ok(!parseLessonFile(file([{ ...serial, data: 'NOPE' }], roles)).ok, 'lesson file: a serial check naming no role is taken');
}

/** Runs every case; `mutants` in one language only (they do not depend on texts) */
/** Lesson 10 brings both earlier ICs: each missing one is replaced by its reference, a student's own one is kept */
function alu32StarterIcs(ok: Ok): void {
  const lesson = getLesson('gatesToCpu.alu32') as Lesson;
  const ids = (library: CustomSubcircuit[]) => {
    const st = prepareStarter(lesson, { library });
    return { add: st.addIcs.map((d) => d.id), fallback: st.usedFallback };
  };
  const chain = referenceAdderChain();
  const own = (d: CustomSubcircuit, id: string): CustomSubcircuit => ({ ...d, id });
  const none = ids([]);
  ok(none.fallback && none.add.includes(ADD4_REFERENCE_ID) && none.add.includes(SHIFT32_REFERENCE_ID), `alu32 starter, empty library: ${JSON.stringify(none)}`);
  const noShifter = ids([...chain.slice(0, 2), own(chain[2], 'mine_add4')]);
  ok(noShifter.fallback && noShifter.add.join() === SHIFT32_REFERENCE_ID, `alu32 starter, own adder only: ${JSON.stringify(noShifter)}`);
  const both = ids([...chain.slice(0, 2), own(chain[2], 'mine_add4'), own(referenceShifter32(), 'mine_shift32')]);
  ok(!both.fallback && both.add.length === 0, `alu32 starter, own adder and shifter: ${JSON.stringify(both)}`);
}

export function testProgramLessons(ok: Ok, describe: Describe, mutants: boolean): void {
  const t = msNow();
  // the student's ICs of other lessons out of the way; lesson 11 finds lesson 10's packaged ALU
  deleteCustomSubcircuits(getAllSubcircuits().filter((d) => isReferenceIc(d.id) || d.id.startsWith('lsn_') || d.id.startsWith('mine_')).map((d) => d.id));
  alu32StarterIcs(ok);
  for (const c of [...cpuCases(), ...brickCases(), ...uartCases()]) runCase(c, ok, describe, mutants);
  if (mutants) lessonFileChecks(ok, describe);
  console.log(`program lessons: ${msNow() - t} ms`);
}
