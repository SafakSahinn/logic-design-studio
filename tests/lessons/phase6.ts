// Lesson mode phase 6 (docs/design/lesson-mode.md sections 9 and 11), part of test:lessons:
// - the book links of the built-in lessons (section numbers, https, titles in en and tr);
// - the author tool makes a .ldslesson from the half adder: it parses, its starter fails step 1, its solution passes,
//   an OR for the sum fails with the counterexample A=1 B=1;
// - bad lesson files are refused with the expected reason (one per rule), a file with English texts only is taken
//   with the Turkish ones copied;
// - an imported lesson joins the registry as the "Imported" series, its texts read in both languages, it is kept in
//   localStorage, its own failing solution refuses the file, a built-in id is refused, removal takes it away;
// - progress files: export / parse round trip, the teacher's table and its CSV, merging, damaged files refused.
import { readFileSync } from 'node:fs';
import i18n, { setLanguage } from '../../src/i18n';
import { allSeries, getLesson, prepareStarter, runStep, type Lesson } from '../../src/lessons';
import { LESSONS_NAMESPACE } from '../../src/lessons/ns';
import { BOOK_PDF_URL, bookUrl, isOpenableUrl } from '../../src/lessons/book';
import { makeLessonFile, lessonIdFrom } from '../../src/lessons/imported/author';
import { parseLessonFile, type LessonFile } from '../../src/lessons/imported/format';
import { installLessonFile } from '../../src/lessons/imported/install';
import { IMPORTED_NAMESPACE, IMPORTED_SERIES_ID, importedSeries, removeImportedLesson } from '../../src/lessons/imported/store';
import { exportProgress, mergeProgress, parseProgressFile, progressCsv, progressTable } from '../../src/lessons/progress/exchange';
import type { ProgressFile } from '../../src/lessons/progress/store';
import { lessonTitle as lessonTitleOf } from '../../src/lessons/ui/controller';
import { halfAdderSolution } from '../../src/lessons/series/gatesToCpu/solutions';
import { repairWires } from '../../src/utils/wiringEngine';
import type { CircuitComponentInstance as C, CustomSubcircuit } from '../../src/types/circuit';

type Ok = (cond: boolean, msg: string) => void;

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const firstKey = (r: ReturnType<typeof parseLessonFile>) => (r.ok ? 'ok' : r.errors[0]?.key);

function bookLinks(ok: Ok): void {
  console.log('book links');
  const built = allSeries()[0].lessons;
  for (const id of ['gatesToCpu.halfAdder', 'gatesToCpu.fullAdder', 'gatesToCpu.adder4']) {
    const l = built.find((x) => x.id === id);
    ok(!!l?.book?.length, `${id}: no book section`);
    for (const b of l?.book ?? []) {
      ok(/^\d+(\.\d+)+$/.test(b.section), `${id}: book section "${b.section}" is not a section number`);
      ok(bookUrl(b) === BOOK_PDF_URL && isOpenableUrl(bookUrl(b)), `${id}: book url ${bookUrl(b)}`);
      for (const lng of ['en', 'tr']) ok(i18n.exists(`lesson.gatesToCpu:${b.titleKey}`, { lng, fallbackLng: false }), `${id}: book title ${b.titleKey} missing in ${lng}`);
    }
  }
  ok(!isOpenableUrl('http://example.com') && !isOpenableUrl('javascript:alert(1)') && !isOpenableUrl('file:///c:/x'), 'only https links open');
}

/** The half adder made into a lesson file by the author tool */
function authorFile(ok: Ok): LessonFile {
  console.log('author tool');
  // the preset's labels ("Input A", "Sum (S)") are not plain names: the roles take the test-vector names
  // with the wires routed as the canvas has them (segments between wire points have no part at their ends)
  const pre = halfAdderSolution();
  const raw = { ...pre, wires: repairWires(pre.wires, pre.components) };
  ok(raw.wires.some((w) => !w.fromCompId), 'author: the routed half adder has wire segments');
  const plain = makeLessonFile(raw.components, raw.wires, { id: 'test.raw', title: 'x' });
  const rawParsed = plain.ok ? parseLessonFile(plain.file) : undefined;
  ok(!!rawParsed?.ok && runStep(rawParsed.lesson, rawParsed.lesson.steps[0], { ...rawParsed.solution!, library: [] }, { behaviour: true }).passed, 'author: a sheet with long labels makes a lesson its solution passes');
  // labelled A, B, S, C as a teacher would
  const label: Record<string, string> = { sw_A: 'A', sw_B: 'B', led_S: 'S', led_C: 'C' };
  const sol = { ...raw, components: raw.components.map((c) => (label[c.id] ? { ...c, label: label[c.id] } : c)) };
  const r = makeLessonFile(sol.components, sol.wires, { id: 'test.halfAdder', title: 'Half adder (made)' });
  ok(r.ok, `author: ${r.ok ? '' : r.key}`);
  if (!r.ok) throw new Error('author tool failed');
  ok(r.rows === 4, `author: ${r.rows} rows, expected 4`);
  const step = (r.file.lesson.steps as { checks: { kind: string; text?: string }[] }[])[0];
  const vec = step.checks.find((c) => c.kind === 'vectors')?.text ?? '';
  ok(vec.split('\n').length === 5, `author: vectors have ${vec.split('\n').length} lines, expected a header and 4 rows`);
  ok(lessonIdFrom('Çoğunluk devresi!') === 'teacher.Cogunluk-devresi' && lessonIdFrom('42') === 'teacher.lesson-42', `lesson ids from names: ${lessonIdFrom('Çoğunluk devresi!')}, ${lessonIdFrom('42')}`);
  // a clocked sheet and an empty one are refused
  const clocked = makeLessonFile([...sol.components, { ...sol.components[0], id: 'clk', type: 'clock' } as C], sol.wires, { id: 'x.y', title: 'x' });
  ok(!clocked.ok && clocked.key === 'author.err.clocked', `author: a clocked sheet gives ${clocked.ok ? 'ok' : clocked.key}`);
  const empty = makeLessonFile([], [], { id: 'x.y', title: 'x' });
  ok(!empty.ok && empty.key === 'author.err.noSignals', `author: an empty sheet gives ${empty.ok ? 'ok' : empty.key}`);
  return r.file;
}

function parsedLesson(ok: Ok, file: LessonFile): void {
  console.log('lesson file');
  const r = parseLessonFile(JSON.stringify(file));
  ok(r.ok, `parse the author's file: ${firstKey(r)} ${r.ok ? '' : JSON.stringify(r.errors[0]?.params)}`);
  if (!r.ok) return;
  const { lesson } = r;
  ok(lesson.starter.kind === 'project' && lesson.roles.length === 4, 'the made lesson: a project starter and 4 roles');
  const st = prepareStarter(lesson, { library: [] });
  const first = runStep(lesson, lesson.steps[0], { components: st.components, wires: st.wires, library: [] }, { behaviour: true });
  ok(!first.passed, 'the made lesson: the starter passes step 1');
  const sol = r.solution!;
  const pass = runStep(lesson, lesson.steps[0], { components: sol.components, wires: sol.wires, library: [] }, { behaviour: true });
  ok(pass.passed, `the made lesson: the solution fails: ${pass.firstFailure?.kind}`);
  const orSum = sol.components.map((c) => (c.id === 'gate_xor' ? { ...c, type: 'or' as C['type'] } : c));
  const bad = runStep(lesson, lesson.steps[0], { components: orSum, wires: sol.wires, library: [] }, { behaviour: true });
  const row = bad.firstFailure?.findings[0]?.row;
  ok(bad.firstFailure?.kind === 'wrongOutput' && !!row && row.inputs.every((i) => i.value === 1n), `the made lesson: OR for the sum gives ${bad.firstFailure?.kind}`);
  // a project starter brings its ICs when the library lacks them
  const def = { id: 'lsn_starter_ic', name: 'IC', components: [], wires: [] } as unknown as CustomSubcircuit;
  const withIc: Lesson = { ...lesson, starter: { kind: 'project', components: [], wires: [], subcircuits: [def] } };
  ok(prepareStarter(withIc, { library: [] }).addIcs.length === 1 && prepareStarter(withIc, { library: [def] }).addIcs.length === 0, 'a project starter adds its ICs the library lacks');
  // a file with English texts only: the Turkish ones are copied, with a warning
  const enOnly = clone(file);
  delete enOnly.texts.tr;
  const e = parseLessonFile(enOnly);
  ok(e.ok && e.warnings.some((w) => w.key === 'imported.warn.noTr') && JSON.stringify(e.texts.tr) === JSON.stringify(e.texts.en), 'English-only texts are copied to Turkish');
  // an IC step: icDefined, then vectors on the IC
  const ic = clone(file);
  const L = ic.lesson as Record<string, unknown> & { steps: Record<string, unknown>[] };
  L.steps.push({
    id: 'package',
    textKey: 'build.text',
    checks: [
      { kind: 'icDefined', id: 'ha', ports: [{ role: 'A', dir: 'in', width: 1 }, { role: 'B', dir: 'in', width: 1 }, { role: 'S', dir: 'out', width: 1 }, { role: 'C', dir: 'out', width: 1 }], pure: true },
      { kind: 'vectors', on: { kind: 'ic', ic: 'ha' }, text: 'A B S C\n0 0 0 0\n0 1 1 0\n1 0 1 0\n1 1 0 1' },
      { kind: 'icUsed', ic: 'ha', min: 0 },
    ],
  });
  const icr = parseLessonFile(ic);
  ok(icr.ok, `a file with an IC step: ${firstKey(icr)} ${icr.ok ? '' : JSON.stringify(icr.errors[0]?.params)}`);
}

/** One broken file per rule, and the reason it must give */
function badFiles(ok: Ok, file: LessonFile): void {
  console.log('bad lesson files');
  type Mut = (f: LessonFile & { lesson: Record<string, any> }) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
  const cases: [string, Mut | string, string][] = [
    ['not JSON', '{ "format": ', 'imported.err.json'],
    ['a project file', '{ "version": "2.0", "sheets": [] }', 'imported.err.notLesson'],
    ['file version 2', (f) => (f.v = 2 as 1), 'imported.err.fileVersion'],
    ['bad id', (f) => (f.lesson.id = '1 two'), 'imported.err.id'],
    ['truth check', (f) => (f.lesson.steps[0].checks[0] = { kind: 'truth', inputs: ['A'], outputs: ['S'] }), 'imported.err.checkTruth'],
    ['unknown check', (f) => (f.lesson.steps[0].checks[0] = { kind: 'magic' }), 'imported.err.checkKind'],
    ['vectors column', (f) => (f.lesson.steps[0].checks[2].text = 'A B Q\n0 0 0'), 'imported.err.vectorsColumn'],
    ['vectors value', (f) => (f.lesson.steps[0].checks[2].text = 'A B S C\n0 0 2 0'), 'imported.err.vectorsValue'],
    ['vectors count', (f) => (f.lesson.steps[0].checks[2].text = 'A B S C\n0 0 0'), 'imported.err.vectorsCount'],
    ['vectors no output', (f) => (f.lesson.steps[0].checks[2].text = 'A B\n0 0'), 'imported.err.vectorsInOut'],
    ['unknown role', (f) => (f.lesson.steps[0].checks[0] = { kind: 'roles', roles: ['A', 'Z'] }), 'imported.err.unknownRole'],
    ['unknown part', (f) => (f.lesson.palette = { suggest: ['flux'] }), 'imported.err.partList'],
    ['builder starter', (f) => (f.lesson.starter = { kind: 'build' }), 'imported.err.starterKind'],
    ['unknown preset', (f) => (f.lesson.starter = { kind: 'preset', presetId: 'nope' }), 'imported.err.starterPreset'],
    ['starter part type', (f) => (f.lesson.starter.components[0].type = 'warpDrive'), 'imported.err.partType'],
    ['starter wire end', (f) => (f.lesson.starter.wires = [{ id: 'w', fromCompId: 'nope', fromPinId: 'a', toCompId: 'sw_A', toPinId: 'b' }]), 'imported.err.wireEnd'],
    ['step twice', (f) => f.lesson.steps.push(clone(f.lesson.steps[0])), 'imported.err.stepTwice'],
    ['no steps', (f) => (f.lesson.steps = []), 'imported.err.steps'],
    ['role twice', (f) => f.lesson.roles.push(clone(f.lesson.roles[0])), 'imported.err.roleTwice'],
    ['role width', (f) => (f.lesson.roles[0].width = 0), 'imported.err.roleWidth'],
    ['hint level', (f) => (f.lesson.steps[0].hints = [{ key: 'build.hint1', level: 4 }]), 'imported.err.hint'],
    ['hint when', (f) => (f.lesson.steps[0].hints = [{ key: 'build.hint1', level: 1, when: 'bored' }]), 'imported.err.hintWhen'],
    ['missing text', (f) => (f.lesson.steps[0].textKey = 'nowhere.text'), 'imported.err.textsMissing'],
    ['http book link', (f) => (f.lesson.book = [{ section: '1.1', titleKey: 'title', url: 'http://example.com' }]), 'imported.err.bookUrl'],
    ['unknown IC', (f) => (f.lesson.steps[0].checks[0] = { kind: 'icUsed', ic: 'ghost' }), 'imported.err.unknownIc'],
  ];
  for (const [name, mut, want] of cases) {
    let input: unknown;
    if (typeof mut === 'string') input = mut;
    else {
      const f = clone(file) as LessonFile & { lesson: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
      mut(f);
      input = f;
    }
    const r = parseLessonFile(input);
    ok(!r.ok && r.errors.some((e) => e.key === want), `bad file "${name}": expected ${want}, got ${r.ok ? 'ok' : r.errors.map((e) => e.key).join(', ')}`);
    // every reason reads in both languages, with its place in the file
    if (!r.ok)
      for (const lng of ['en', 'tr']) {
        const t = i18n.t(`${LESSONS_NAMESPACE}:${r.errors[0].key}`, { lng, ...r.errors[0].params });
        ok(!t.includes('{{') && !t.startsWith('imported.'), `bad file "${name}": the reason does not read in ${lng}: ${t}`);
      }
  }
}

/** The sample lesson the user guide shows (docs/lessons/majority.ldslesson) */
function sampleLesson(ok: Ok): void {
  console.log('sample lesson file');
  const r = parseLessonFile(readFileSync('docs/lessons/majority.ldslesson', 'utf8'));
  ok(r.ok && r.warnings.length === 0, `docs/lessons/majority.ldslesson: ${r.ok ? r.warnings.map((w) => w.key).join(', ') : r.errors.map((e) => `${e.key} ${JSON.stringify(e.params)}`).join('; ')}`);
  if (!r.ok) return;
  const st = prepareStarter(r.lesson, { library: [] });
  ok(!runStep(r.lesson, r.lesson.steps[0], { components: st.components, wires: st.wires, library: [] }, { behaviour: true }).passed, 'the sample lesson: the empty starter passes step 1');
}

function imported(ok: Ok, file: LessonFile): void {
  console.log('imported lessons');
  ok(!importedSeries(), 'no imported series before an import');
  // a solution that does not pass refuses the file
  const wrong = clone(file);
  (wrong.lesson.steps as { checks: { text?: string }[] }[])[0].checks[2].text = 'A B S C\n0 0 0 0\n0 1 1 0\n1 0 1 0\n1 1 1 1';
  const w = installLessonFile(JSON.stringify(wrong));
  ok(!w.ok && w.errors[0].key === 'imported.err.solutionFails' && w.errors[0].params?.step === 'build', `a failing solution: ${w.ok ? 'imported' : w.errors[0].key}`);
  ok(!importedSeries(), 'a refused file adds no lesson');
  const builtIn = clone(file);
  builtIn.lesson.id = 'gatesToCpu.halfAdder';
  const b = installLessonFile(JSON.stringify(builtIn));
  ok(!b.ok && b.errors[0].key === 'imported.err.builtInId', `a built-in id: ${b.ok ? 'imported' : b.errors[0].key}`);
  // the good file
  const r = installLessonFile(JSON.stringify(file));
  ok(r.ok && !r.replaced, `install: ${r.ok ? '' : r.errors.map((e) => e.key).join(', ')}`);
  // (the Imported series comes after the built-in ones)
  const builtInCount = allSeries().filter((x) => x.id !== IMPORTED_SERIES_ID).length;
  const series = allSeries();
  ok(series.length === builtInCount + 1 && series[builtInCount].id === IMPORTED_SERIES_ID, `the Imported series is listed: ${series.map((s) => s.id).join(', ')}`);
  const l = getLesson('test.halfAdder') as Lesson;
  ok(!!l, 'getLesson finds the imported lesson');
  ok(!!localStorage.getItem('lds.lessons.imported')?.includes('test.halfAdder'), 'the imported lesson is kept in localStorage');
  for (const lng of ['en', 'tr'] as const) {
    setLanguage(lng);
    ok(i18n.t(`${IMPORTED_NAMESPACE}:${l.titleKey}`) === 'Half adder (made)', `the imported title reads in ${lng}`);
    ok(i18n.t(`${IMPORTED_NAMESPACE}:series.title`) === i18n.t(`${LESSONS_NAMESPACE}:imported.seriesTitle`), `the Imported series title reads in ${lng}`);
    ok(lessonTitleOf(l) === 'Half adder (made)', `the panel's title of the imported lesson in ${lng}`);
    const text = i18n.t(`${IMPORTED_NAMESPACE}:${l.steps[0].textKey}`);
    ok(text.includes('A, B') && !text.includes('{{'), `the step text reads in ${lng}: ${text}`);
  }
  const again = installLessonFile(JSON.stringify(file));
  ok(again.ok && again.replaced && importedSeries()!.lessons.length === 1, 'importing the same id again replaces the lesson');
  removeImportedLesson('test.halfAdder');
  ok(!importedSeries() && allSeries().length === builtInCount && !getLesson('test.halfAdder'), 'removing the lesson takes the series away');
}

function progressFiles(ok: Ok): void {
  console.log('progress files');
  const t0 = Date.UTC(2026, 11, 31, 9, 0, 0);
  const local: ProgressFile = {
    v: 1,
    lessons: {
      'gatesToCpu.halfAdder': { version: 1, status: 'done', sheetId: 'sheet_1', bindings: { A: 'sw_1' }, steps: Object.fromEntries(['inputs', 'outputs', 'sum', 'carry', 'verify', 'package'].map((s, i) => [s, { passedAt: t0 + i * 60000, hints: s === 'sum' ? 2 : 0 }])) },
      'gatesToCpu.fullAdder': { version: 1, status: 'started', current: 'secondHalf', steps: { firstHalf: { passedAt: t0 + 3600000, hints: 1 } } },
    },
  };
  const title = (l: Lesson) => l.id.split('.')[1];
  const file = exportProgress(local, ' Ayşe, Y. ', getLesson, title, t0);
  ok(file.student === 'Ayşe, Y.' && Object.keys(file.lessons).length === 2, 'export: the student and both lessons');
  ok(!('sheetId' in file.lessons['gatesToCpu.halfAdder']) && !('bindings' in file.lessons['gatesToCpu.halfAdder']), 'export: the sheet and the bindings stay on the computer');
  ok(file.lessons['gatesToCpu.fullAdder'].stepOrder.length === 5 && file.lessons['gatesToCpu.halfAdder'].title === 'halfAdder', 'export: the step order and the title');
  const back = parseProgressFile(JSON.stringify(file));
  const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, canon(x)])) : v);
  ok(back.ok && JSON.stringify(canon(back.file)) === JSON.stringify(canon(file)), 'export / parse round trip');
  if (!back.ok) return;
  const other = exportProgress({ v: 1, lessons: { 'gatesToCpu.halfAdder': { version: 1, status: 'started', steps: { inputs: { passedAt: t0, hints: 0 } } } } }, 'Mehmet', getLesson, title, t0);
  const rows = progressTable([back.file, other]);
  ok(rows.length === 6 + 5 + 6, `table: ${rows.length} rows, expected 17`);
  ok(rows.filter((r) => r.passed).length === 6 + 1 + 1, `table: ${rows.filter((r) => r.passed).length} passed rows, expected 8`);
  const sum = rows.find((r) => r.student === 'Ayşe, Y.' && r.step === 'sum')!;
  ok(sum.stepNo === 3 && sum.hints === 2 && sum.passedAt === t0 + 120000 && sum.lessonDone, 'table: the sum step row');
  ok(rows.find((r) => r.student === 'Mehmet' && r.step === 'outputs')?.passed === false, 'table: an open step');
  const csv = progressCsv(rows, ['Student', 'Lesson id', 'Lesson', 'Step no.', 'Step', 'Passed', 'Time', 'Hints'], 'yes', 'no');
  const lines = csv.trimEnd().split('\r\n');
  ok(lines.length === 18 && lines[0] === 'Student,Lesson id,Lesson,Step no.,Step,Passed,Time,Hints', `csv: ${lines.length} lines`);
  ok(lines[3].startsWith('"Ayşe, Y.",gatesToCpu.halfAdder,halfAdder,3,sum,yes,') && lines[3].endsWith(',2'), `csv: a quoted name: ${lines[3]}`);
  // merge: the earliest time of a step, the larger hint count, done stays done, the local sheet stays
  const merged = mergeProgress(
    { v: 1, lessons: { 'gatesToCpu.halfAdder': { version: 1, status: 'started', sheetId: 'mine', steps: { inputs: { passedAt: t0 + 999, hints: 3 }, sum: { hints: 0 } } } } },
    back.file,
  );
  const m = merged.lessons['gatesToCpu.halfAdder'];
  ok(m.status === 'done' && m.sheetId === 'mine' && m.steps.inputs.passedAt === t0 && m.steps.inputs.hints === 3 && m.steps.sum.passedAt === t0 + 120000, 'merge: times, hints, status and sheet');
  ok(merged.lessons['gatesToCpu.fullAdder']?.current === 'secondHalf', 'merge: a lesson only the file has');
  for (const [name, text, key] of [
    ['not JSON', '{', 'progressFile.err.json'],
    ['a lesson file', '{"format":"ldslesson","v":1}', 'progressFile.err.notProgress'],
    ['version 9', '{"format":"ldsprogress","v":9,"lessons":{}}', 'progressFile.err.version'],
    ['a damaged step', '{"format":"ldsprogress","v":1,"lessons":{"x":{"status":"done","steps":{"a":{"passedAt":"soon"}}}}}', 'progressFile.err.shape'],
  ] as const) {
    const r = parseProgressFile(text);
    ok(!r.ok && r.key === key, `progress file "${name}": expected ${key}, got ${r.ok ? 'ok' : r.key}`);
  }
}

export function phase6(ok: Ok): void {
  setLanguage('en');
  bookLinks(ok);
  const file = authorFile(ok);
  parsedLesson(ok, file);
  badFiles(ok, file);
  sampleLesson(ok);
  imported(ok, file);
  progressFiles(ok);
}
