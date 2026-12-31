// What the lesson list and the panel do with the host: start (or continue) a lesson on its sheet, restart it, run a
// step's checks and keep the progress.
import { getAllSubcircuits } from '../../utils/subcircuitManager';
import { runStep } from '../check/run';
import type { LessonWorkspace } from '../check/workspace';
import { seriesOf } from '../registry';
import { prepareStarter } from '../starter';
import { tl, ts } from '../text';
import type { CheckResult } from '../check/report';
import type { HintSpec, Lesson, Step } from '../types';
import { lessonProgress, markStepPassed, resetLessonProgress, updateLessonProgress } from '../progress/store';
import type { LessonHost } from './host';
import { getLessonSession, updateLessonSession } from './session';

/** The lesson's title in the current UI language */
export function lessonTitle(lesson: Lesson): string {
  const s = seriesOf(lesson.id);
  return s ? ts(s.namespace, lesson.titleKey) : lesson.id;
}

/** Index of the first step not passed yet (the last one when all passed) */
export function firstOpenStep(lesson: Lesson): number {
  const p = lessonProgress(lesson.id);
  const i = lesson.steps.findIndex((s) => !p?.steps[s.id]?.passedAt);
  return i < 0 ? lesson.steps.length - 1 : i;
}

/**
 * Opens a lesson: continues on its sheet when that is still open (unless `fresh`), else puts its starter on a new
 * sheet. `fresh` also forgets the lesson's progress.
 */
export function startLesson(host: LessonHost, lesson: Lesson, fresh = false): void {
  const was = lessonProgress(lesson.id);
  if (!fresh && was?.sheetId && host.hasSheet(was.sheetId)) {
    host.switchSheet(was.sheetId);
    const at = lesson.steps.findIndex((s) => s.id === was.current);
    updateLessonSession({ lessonId: lesson.id, sheetId: was.sheetId, stepIndex: at >= 0 ? at : firstOpenStep(lesson), report: undefined, hintsShown: 0, picking: undefined, listOpen: false, collapsed: false });
    return;
  }
  if (fresh) resetLessonProgress(lesson.id);
  const starter = prepareStarter(lesson, { library: getAllSubcircuits() });
  const sheetId = host.openSheet(lessonTitle(lesson), starter);
  updateLessonProgress(lesson.id, lesson.version, (p) => ({ ...p, sheetId, usedFallback: starter.usedFallback || p.usedFallback || undefined, current: p.current ?? lesson.steps[0].id }));
  if (starter.usedFallback) host.notify(tl('ui.usedFallback'));
  const at = lesson.steps.findIndex((s) => s.id === lessonProgress(lesson.id)?.current);
  updateLessonSession({ lessonId: lesson.id, sheetId, stepIndex: Math.max(0, at), report: undefined, hintsShown: 0, picking: undefined, listOpen: false, collapsed: false });
}

/** Clears the lesson's sheet back to the starter (one undoable edit) and starts the lesson's steps over */
export function restartLesson(host: LessonHost, lesson: Lesson): void {
  const sheetId = getLessonSession().sheetId;
  resetLessonProgress(lesson.id);
  const starter = prepareStarter(lesson, { library: getAllSubcircuits() });
  host.resetSheet(starter);
  updateLessonProgress(lesson.id, lesson.version, (p) => ({ ...p, sheetId, usedFallback: starter.usedFallback || undefined, current: lesson.steps[0].id }));
  updateLessonSession({ stepIndex: 0, report: undefined, hintsShown: 0, picking: undefined });
}

export function closeLesson(): void {
  updateLessonSession({ lessonId: undefined, sheetId: undefined, report: undefined, picking: undefined, flash: undefined });
}

/** The next lesson of the series, if any */
export function nextLesson(lesson: Lesson): Lesson | undefined {
  const s = seriesOf(lesson.id);
  if (!s) return undefined;
  return s.lessons[s.lessons.indexOf(lesson) + 1];
}

/**
 * Runs the shown step's checks on the workspace (all of them with `full`, else the structural ones and an auto
 * step's behaviour) and records a pass. `quiet`: a check on edit of the circuit as the step found it (its failures
 * are not shown yet); a full check is never quiet.
 */
export function checkStep(lesson: Lesson, ws: LessonWorkspace, full: boolean, quiet = false): void {
  const session = getLessonSession();
  const step = lesson.steps[session.stepIndex];
  if (!step) return;
  const report = runStep(lesson, step, ws, { behaviour: full, overrides: lessonProgress(lesson.id)?.bindings });
  updateLessonSession({ report, reportFull: full || report.results.every((r) => r.status !== 'pending'), quiet: !full && quiet });
  if (report.passed) {
    const i = session.stepIndex;
    const last = lesson.steps.every((s, k) => k === i || !!lessonProgress(lesson.id)?.steps[s.id]?.passedAt);
    markStepPassed(lesson.id, lesson.version, step.id, last, lesson.steps[i + 1]?.id ?? step.id);
  }
}

/** Shows step `index` (a passed one, the first open one, or any with unlock-all) */
export function showStep(index: number): void {
  updateLessonSession({ stepIndex: index, report: undefined, hintsShown: 0, picking: undefined });
}

/** Hints in the order they are offered: the ones for the current failure first, then by level */
export function orderedHints(step: Step, failure?: CheckResult): HintSpec[] {
  const kind = failure?.kind;
  return [...step.hints].sort((a, b) => (b.when && b.when === kind ? 1 : 0) - (a.when && a.when === kind ? 1 : 0) || a.level - b.level);
}

/** Saves the student's pick for a role (the binder's override) */
export function pickRole(lesson: Lesson, role: string, compId: string): void {
  updateLessonProgress(lesson.id, lesson.version, (p) => ({ ...p, bindings: { ...p.bindings, [role]: compId } }));
  updateLessonSession({ picking: undefined });
}
