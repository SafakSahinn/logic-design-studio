// Lesson progress (design section 5.4): a small store kept in localStorage ('lds.lessons.progress'), read in React
// through useLessonProgress (useSyncExternalStore), like preferences/store.ts. Progress is keyed by step id, so a lesson
// update that keeps its step ids keeps the progress; `version` lets a later migration drop or rename steps.
import { useSyncExternalStore } from 'react';

export interface StepProgress {
  /** When the step passed (ms since 1970); unset while not passed */
  passedAt?: number;
  /** Hints shown (counted, never a score) */
  hints: number;
}

export interface LessonProgress {
  version: number;
  status: 'started' | 'done';
  steps: Record<string, StepProgress>;
  /** The step the student is on */
  current?: string;
  /** Roles the student bound by hand: role -> component id */
  bindings?: Record<string, string>;
  /** The earlier lesson's IC was missing: the reference ICs stood in */
  usedFallback?: boolean;
  /** The sheet the lesson runs on */
  sheetId?: string;
}

export interface ProgressFile {
  v: 1;
  lessons: Record<string, LessonProgress>;
  /** Teacher mode: every step open */
  unlockAll?: boolean;
  /** The student's name for progress files (src/lessons/progress/exchange.ts) */
  student?: string;
}

const STORAGE_KEY = 'lds.lessons.progress';

function load(): ProgressFile {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    const data: unknown = raw ? JSON.parse(raw) : null;
    if (data && typeof data === 'object' && (data as ProgressFile).v === 1 && typeof (data as ProgressFile).lessons === 'object') {
      return data as ProgressFile;
    }
  } catch {
    // a broken value: start over
  }
  return { v: 1, lessons: {} };
}

let current: ProgressFile = load();
const listeners = new Set<() => void>();

function commit(next: ProgressFile): void {
  current = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // ignore: the progress still holds for this session
  }
  for (const l of listeners) l();
}

export function getProgress(): ProgressFile {
  return current;
}

export function lessonProgress(lessonId: string): LessonProgress | undefined {
  return current.lessons[lessonId];
}

/** Changes one lesson's progress (made when missing, with the lesson's version) */
export function updateLessonProgress(lessonId: string, version: number, change: (p: LessonProgress) => LessonProgress): void {
  const was = current.lessons[lessonId];
  // a lesson of another version keeps the steps whose ids it still has (the panel drops the others on read)
  const base: LessonProgress = was ? { ...was, version } : { version, status: 'started', steps: {} };
  commit({ ...current, lessons: { ...current.lessons, [lessonId]: change(base) } });
}

export function markStepPassed(lessonId: string, version: number, stepId: string, last: boolean, next?: string): void {
  updateLessonProgress(lessonId, version, (p) => {
    const step = p.steps[stepId] ?? { hints: 0 };
    return {
      ...p,
      status: last ? 'done' : p.status,
      current: next ?? p.current,
      steps: { ...p.steps, [stepId]: { ...step, passedAt: step.passedAt ?? Date.now() } },
    };
  });
}

export function countHint(lessonId: string, version: number, stepId: string): void {
  updateLessonProgress(lessonId, version, (p) => {
    const step = p.steps[stepId] ?? { hints: 0 };
    return { ...p, steps: { ...p.steps, [stepId]: { ...step, hints: step.hints + 1 } } };
  });
}

export function resetLessonProgress(lessonId: string): void {
  const lessons = { ...current.lessons };
  delete lessons[lessonId];
  commit({ ...current, lessons });
}

export function setUnlockAll(on: boolean): void {
  if (!!current.unlockAll === on) return;
  commit({ ...current, unlockAll: on || undefined });
}

export function setStudentName(name: string): void {
  if ((current.student ?? '') === name) return;
  commit({ ...current, student: name || undefined });
}

/** The whole progress replaced (a progress file merged in) */
export function replaceProgress(next: ProgressFile): void {
  commit(next);
}

export function subscribeProgress(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The whole progress, re-rendering the caller when it changes */
export function useLessonProgress(): ProgressFile {
  return useSyncExternalStore(subscribeProgress, () => current, () => current);
}
