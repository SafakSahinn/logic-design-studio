// Importing a `.ldslesson` file: validate it (format.ts), refuse an id a built-in lesson has, and, when the file
// carries the author's solution, check that the solution passes every step that runs on the canvas (a lesson no one
// can pass is refused with the step and the reason). Then it joins the "Imported" series.
import i18n from '../../i18n';
import { runStep } from '../check/run';
import { LESSONS_NAMESPACE } from '../ns';
import { builtInLesson } from '../registry';
import type { Lesson } from '../types';
import { parseLessonFile, type FileCircuit, type FileProblem } from './format';
import { addImportedFile, IMPORTED_NAMESPACE, isImportedLesson } from './store';

export type InstallResult = { ok: true; lesson: Lesson; warnings: FileProblem[]; replaced: boolean } | { ok: false; errors: FileProblem[] };

/** Steps whose checks look at the canvas only (an IC step needs the student's packaged IC) */
const canvasOnly = (step: Lesson['steps'][number]) =>
  step.checks.every((c) => c.kind !== 'icDefined' && c.kind !== 'icUsed' && !(c.kind === 'vectors' && c.on?.kind === 'ic') && !('from' in c && ('ic' in c.from || 'ic' in c.to)));

/** The first step the solution fails, with the reason in the given language */
export function solutionProblem(lesson: Lesson, solution: FileCircuit): FileProblem | undefined {
  for (const step of lesson.steps) {
    if (!canvasOnly(step)) continue;
    const r = runStep(lesson, step, { components: solution.components, wires: solution.wires, ...(solution.subcircuits ? { library: solution.subcircuits } : {}) }, { behaviour: true });
    if (r.passed) continue;
    const f = r.firstFailure?.findings[0];
    const reason = f ? i18n.t(`${LESSONS_NAMESPACE}:${f.key}`, { ...f.params, reason: f.reasonKey ? i18n.t(`${IMPORTED_NAMESPACE}:${f.reasonKey}`) : '' }) : (r.firstFailure?.kind ?? '');
    return { key: 'imported.err.solutionFails', params: { step: step.id, reason } };
  }
  return undefined;
}

/** Reads, checks and adds a lesson file (its text) */
export function installLessonFile(text: string): InstallResult {
  const r = parseLessonFile(text);
  if (!r.ok) return r;
  if (builtInLesson(r.lesson.id)) return { ok: false, errors: [{ key: 'imported.err.builtInId', params: { id: r.lesson.id } }] };
  if (r.solution) {
    // the reasons name the lesson's own texts: registered for the check, the store registers them for good
    i18n.addResourceBundle('en', IMPORTED_NAMESPACE, r.texts.en, true, true);
    i18n.addResourceBundle('tr', IMPORTED_NAMESPACE, r.texts.tr, true, true);
    const bad = solutionProblem(r.lesson, r.solution);
    if (bad) return { ok: false, errors: [bad] };
  }
  const replaced = isImportedLesson(r.lesson.id);
  addImportedFile(r.file, r.lesson.id);
  return { ok: true, lesson: r.lesson, warnings: r.warnings, replaced };
}
