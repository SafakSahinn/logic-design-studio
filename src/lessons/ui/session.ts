// The open lesson of this window: which lesson, on which sheet, the step shown, the last check report, the panel's
// collapse and highlight switches, the lesson list. A small store read through useLessonSession (useSyncExternalStore),
// so the simulator itself keeps no lesson state; it reads lessonFileRef() for the project file and the autosave and
// gives a saved one back with restoreLessonRef().
import { useSyncExternalStore } from 'react';
import { getLesson } from '../registry';
import type { StepReport } from '../check/report';
import type { LessonFileRef } from './host';
import { lessonProgress } from '../progress/store';

export interface LessonSession {
  /** The open lesson (none: the panel is closed) */
  lessonId?: string;
  sheetId?: string;
  /** Index of the step shown */
  stepIndex: number;
  /** The last check of the step shown */
  report?: StepReport;
  /** The report came from a full check (behavioural checks ran) */
  reportFull?: boolean;
  /**
   * The report is of the circuit as the step found it (the lesson just opened or the step just shown), not yet
   * checked by the student: the panel shows a neutral "not done yet" instead of its failures
   */
  quiet?: boolean;
  /** Hints shown for the step shown */
  hintsShown: number;
  collapsed: boolean;
  /** Outlines on the canvas and the toolbox pulse */
  highlights: boolean;
  /** Parts flashed by a Show button, until this time */
  flash?: { compIds: string[]; until: number };
  /** A role waiting for the student to click its part */
  picking?: string;
  listOpen: boolean;
}

let state: LessonSession = { stepIndex: 0, hintsShown: 0, collapsed: false, highlights: true, listOpen: false };
const listeners = new Set<() => void>();

export function getLessonSession(): LessonSession {
  return state;
}

export function updateLessonSession(patch: Partial<LessonSession> | ((s: LessonSession) => Partial<LessonSession>)): void {
  const p = typeof patch === 'function' ? patch(state) : patch;
  state = { ...state, ...p };
  for (const l of listeners) l();
}

export function subscribeLessonSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLessonSession(): LessonSession {
  return useSyncExternalStore(subscribeLessonSession, () => state, () => state);
}

/** Outlines these parts for `ms` (none: clears the flash) */
export function flashParts(compIds: readonly string[], ms: number): void {
  updateLessonSession({ flash: compIds.length ? { compIds: [...compIds], until: Date.now() + ms } : undefined });
}

/** Opens the lesson list (Help > Lessons…, the gallery's Lessons button) */
export function openLessonList(): void {
  updateLessonSession({ listOpen: true });
}

/** The open lesson for the project file / autosave, if any */
export function lessonFileRef(): LessonFileRef | undefined {
  const lesson = state.lessonId ? getLesson(state.lessonId) : undefined;
  if (!lesson || !state.sheetId) return undefined;
  return { id: lesson.id, version: lesson.version, step: lesson.steps[state.stepIndex]?.id ?? lesson.steps[0].id, sheetId: state.sheetId };
}

/** Reopens the panel from a project file / autosave entry (none or an unknown lesson: the panel closes) */
export function restoreLessonRef(ref: unknown): void {
  const r = (ref && typeof ref === 'object' ? ref : {}) as Partial<LessonFileRef>;
  const lesson = typeof r.id === 'string' ? getLesson(r.id) : undefined;
  if (!lesson || typeof r.sheetId !== 'string') {
    // a project without a lesson closes the open one
    if (state.lessonId) updateLessonSession({ lessonId: undefined, sheetId: undefined, report: undefined, picking: undefined, flash: undefined });
    return;
  }
  const at = lesson.steps.findIndex((s) => s.id === r.step);
  const fallback = lesson.steps.findIndex((s) => s.id === lessonProgress(lesson.id)?.current);
  updateLessonSession({ lessonId: lesson.id, sheetId: r.sheetId, stepIndex: Math.max(0, at >= 0 ? at : fallback), report: undefined, hintsShown: 0, picking: undefined });
}
