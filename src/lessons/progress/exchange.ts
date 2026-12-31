// Progress files (design section 5.4, "Export progress"): a student writes their lesson progress to a file; a teacher
// opens the files of a class and sees one table (student, lesson, step, passed, time, hints), which can be saved as
// CSV. A student moving to another computer merges their file back into the progress store. The file carries the
// lesson titles and step order as the student's app had them, so the table needs no lesson the teacher's app lacks.
// Node-safe: no DOM.
import type { Lesson } from '../types';
import type { LessonProgress, ProgressFile, StepProgress } from './store';

export const PROGRESS_FILE_FORMAT = 'ldsprogress';
export const PROGRESS_FILE_VERSION = 1;
export const PROGRESS_FILE_EXT = '.ldsprogress';

export interface ExportedLesson extends LessonProgress {
  /** The lesson's title in the language of the export */
  title: string;
  /** The lesson's steps in order: id and the number shown in the panel */
  stepOrder: string[];
}

export interface ProgressExport {
  format: typeof PROGRESS_FILE_FORMAT;
  v: typeof PROGRESS_FILE_VERSION;
  student: string;
  /** ISO time */
  exportedAt: string;
  lessons: Record<string, ExportedLesson>;
}

/** One row of the teacher's table */
export interface ProgressRow {
  student: string;
  lessonId: string;
  lesson: string;
  /** 1-based step number */
  stepNo: number;
  step: string;
  passed: boolean;
  /** ms since 1970, when passed */
  passedAt?: number;
  hints: number;
  /** The lesson's step list is all passed */
  lessonDone: boolean;
}

/** The progress of the lessons that have any, with their titles and step order */
export function exportProgress(progress: ProgressFile, student: string, lessonOf: (id: string) => Lesson | undefined, titleOf: (l: Lesson) => string, now = Date.now()): ProgressExport {
  const lessons: Record<string, ExportedLesson> = {};
  for (const [id, p] of Object.entries(progress.lessons)) {
    const l = lessonOf(id);
    const order = l ? l.steps.map((s) => s.id) : Object.keys(p.steps);
    // the student's own sheet and hand bindings stay on this computer
    lessons[id] = { version: p.version, status: p.status, steps: p.steps, ...(p.current ? { current: p.current } : {}), ...(p.usedFallback ? { usedFallback: true } : {}), title: l ? titleOf(l) : id, stepOrder: order };
  }
  return { format: PROGRESS_FILE_FORMAT, v: PROGRESS_FILE_VERSION, student: student.trim(), exportedAt: new Date(now).toISOString(), lessons };
}

export type ParsedProgress = { ok: true; file: ProgressExport } | { ok: false; key: string; params?: Record<string, string | number> };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Reads a progress file (its text); a problem is a 'lessons' locale key */
export function parseProgressFile(text: string): ParsedProgress {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { ok: false, key: 'progressFile.err.json', params: { message: e instanceof Error ? e.message : String(e) } };
  }
  if (!isObj(data) || data.format !== PROGRESS_FILE_FORMAT) return { ok: false, key: 'progressFile.err.notProgress' };
  if (data.v !== PROGRESS_FILE_VERSION) return { ok: false, key: 'progressFile.err.version', params: { v: String(data.v) } };
  if (!isObj(data.lessons)) return { ok: false, key: 'progressFile.err.shape', params: { path: 'lessons' } };
  const lessons: Record<string, ExportedLesson> = {};
  for (const [id, l] of Object.entries(data.lessons)) {
    if (!isObj(l) || !isObj(l.steps) || (l.status !== 'started' && l.status !== 'done')) return { ok: false, key: 'progressFile.err.shape', params: { path: `lessons.${id}` } };
    const steps: Record<string, StepProgress> = {};
    for (const [sid, s] of Object.entries(l.steps)) {
      if (!isObj(s) || (s.passedAt !== undefined && typeof s.passedAt !== 'number') || (s.hints !== undefined && typeof s.hints !== 'number')) {
        return { ok: false, key: 'progressFile.err.shape', params: { path: `lessons.${id}.steps.${sid}` } };
      }
      steps[sid] = { hints: typeof s.hints === 'number' ? s.hints : 0, ...(typeof s.passedAt === 'number' ? { passedAt: s.passedAt } : {}) };
    }
    const order = Array.isArray(l.stepOrder) && l.stepOrder.every((x) => typeof x === 'string') ? (l.stepOrder as string[]) : Object.keys(steps);
    lessons[id] = {
      version: typeof l.version === 'number' ? l.version : 1,
      status: l.status,
      steps,
      ...(typeof l.current === 'string' ? { current: l.current } : {}),
      ...(l.usedFallback === true ? { usedFallback: true } : {}),
      title: typeof l.title === 'string' ? l.title : id,
      stepOrder: order,
    };
  }
  return { ok: true, file: { format: PROGRESS_FILE_FORMAT, v: PROGRESS_FILE_VERSION, student: typeof data.student === 'string' ? data.student : '', exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '', lessons } };
}

/** The table of several students' files: one row per lesson step, students in the files' order */
export function progressTable(files: readonly ProgressExport[], unnamed = '?'): ProgressRow[] {
  const rows: ProgressRow[] = [];
  for (const f of files) {
    for (const [lessonId, l] of Object.entries(f.lessons)) {
      const extra = Object.keys(l.steps).filter((s) => !l.stepOrder.includes(s));
      const order = [...l.stepOrder, ...extra];
      const lessonDone = l.status === 'done' || order.every((s) => !!l.steps[s]?.passedAt);
      order.forEach((step, i) => {
        const s = l.steps[step];
        rows.push({ student: f.student || unnamed, lessonId, lesson: l.title, stepNo: i + 1, step, passed: !!s?.passedAt, ...(s?.passedAt ? { passedAt: s.passedAt } : {}), hints: s?.hints ?? 0, lessonDone });
      });
    }
  }
  return rows;
}

/** A local time as the table shows it: 2026-12-31 14:05 */
export function timeText(ms: number | undefined): string {
  if (!ms) return '';
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

const csvCell = (v: string | number): string => {
  const s = String(v);
  return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The table as CSV (a header line of the given column names, then the rows; passed as the given yes / no words) */
export function progressCsv(rows: readonly ProgressRow[], header: readonly string[], yes: string, no: string): string {
  const lines = [header.map(csvCell).join(',')];
  for (const r of rows) lines.push([r.student, r.lessonId, r.lesson, r.stepNo, r.step, r.passed ? yes : no, timeText(r.passedAt), r.hints].map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * The progress with a file's merged in: a step passed in either keeps its earliest time, hints add up to the larger
 * count, a lesson done in either is done. The local sheet and bindings stay.
 */
export function mergeProgress(local: ProgressFile, incoming: ProgressExport): ProgressFile {
  const lessons: Record<string, LessonProgress> = { ...local.lessons };
  for (const [id, l] of Object.entries(incoming.lessons)) {
    const was = lessons[id];
    const steps: Record<string, StepProgress> = { ...(was?.steps ?? {}) };
    for (const [sid, s] of Object.entries(l.steps)) {
      const a = steps[sid];
      const passedAt = a?.passedAt && s.passedAt ? Math.min(a.passedAt, s.passedAt) : (a?.passedAt ?? s.passedAt);
      steps[sid] = { hints: Math.max(a?.hints ?? 0, s.hints), ...(passedAt ? { passedAt } : {}) };
    }
    lessons[id] = {
      ...(was ?? {}),
      version: Math.max(was?.version ?? 0, l.version),
      status: was?.status === 'done' || l.status === 'done' ? 'done' : 'started',
      steps,
      ...(was?.current ? {} : l.current ? { current: l.current } : {}),
      ...(was?.usedFallback || l.usedFallback ? { usedFallback: true } : {}),
    };
  }
  return { ...local, lessons };
}
