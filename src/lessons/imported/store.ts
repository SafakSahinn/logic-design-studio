// The imported (teacher-written) lessons: the `.ldslesson` files the student opened, kept in localStorage
// ('lds.lessons.imported') and shown as one more series, "Imported", whose texts live in the 'lesson.imported'
// namespace (each lesson under its own key prefix). The progress store keeps their progress as it keeps the built-in
// lessons' (by lesson and step id). Read in React through useImportedLessons (useSyncExternalStore).
import { useSyncExternalStore } from 'react';
import i18n, { registerNamespace, SUPPORTED_LANGUAGES } from '../../i18n';
import { LESSONS_NAMESPACE } from '../ns';
import '../text';
import type { Lesson, LessonSeries } from '../types';
import { parseLessonFile, type LessonFile } from './format';

export const IMPORTED_SERIES_ID = 'imported';
export const IMPORTED_NAMESPACE = 'lesson.imported';
const STORAGE_KEY = 'lds.lessons.imported';

interface StoredLesson {
  file: LessonFile;
  importedAt: number;
}

export interface ImportedLesson {
  lesson: Lesson;
  importedAt: number;
  file: LessonFile;
}

let stored: StoredLesson[] = [];
let imported: ImportedLesson[] = [];
let series: LessonSeries | undefined;
const listeners = new Set<() => void>();

/** Parses the stored files again (a file a newer version wrote, or a broken one, is left out) and registers the texts */
function rebuild(): void {
  imported = [];
  const bundles: Record<string, Record<string, unknown>> = {};
  for (const lng of SUPPORTED_LANGUAGES) {
    bundles[lng] = {
      series: {
        title: i18n.t(`${LESSONS_NAMESPACE}:imported.seriesTitle`, { lng }),
        summary: i18n.t(`${LESSONS_NAMESPACE}:imported.seriesSummary`, { lng }),
      },
    };
  }
  for (const s of stored) {
    const r = parseLessonFile(s.file);
    if (!r.ok) continue;
    imported.push({ lesson: r.lesson, importedAt: s.importedAt, file: s.file });
    for (const lng of SUPPORTED_LANGUAGES) Object.assign(bundles[lng], r.texts[lng]);
  }
  for (const lng of SUPPORTED_LANGUAGES) if (i18n.hasResourceBundle(lng, IMPORTED_NAMESPACE)) i18n.removeResourceBundle(lng, IMPORTED_NAMESPACE);
  registerNamespace(IMPORTED_NAMESPACE, bundles);
  series = imported.length
    ? { id: IMPORTED_SERIES_ID, namespace: IMPORTED_NAMESPACE, titleKey: 'series.title', summaryKey: 'series.summary', lessons: imported.map((x) => x.lesson) }
    : undefined;
}

function load(): void {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(STORAGE_KEY);
    const data: unknown = raw ? JSON.parse(raw) : null;
    stored = Array.isArray(data) ? data.filter((x): x is StoredLesson => !!x && typeof x === 'object' && !!(x as StoredLesson).file) : [];
  } catch {
    stored = [];
  }
  rebuild();
}

function commit(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // ignore: the lessons stay for this session
  }
  rebuild();
  for (const l of listeners) l();
}

load();

/** The "Imported" series (none while no lesson was imported) */
export function importedSeries(): LessonSeries | undefined {
  return series;
}

export function importedLessons(): readonly ImportedLesson[] {
  return imported;
}

export const isImportedLesson = (lessonId: string): boolean => imported.some((x) => x.lesson.id === lessonId);

/** Adds a parsed file (a lesson with the same id is replaced) */
export function addImportedFile(file: LessonFile, lessonId: string): void {
  const now = Date.now();
  stored = [...stored.filter((s) => (s.file.lesson as { id?: unknown }).id !== lessonId), { file, importedAt: now }];
  commit();
}

export function removeImportedLesson(lessonId: string): void {
  stored = stored.filter((s) => (s.file.lesson as { id?: unknown }).id !== lessonId);
  commit();
}

export function subscribeImported(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The imported lessons, re-rendering the caller when they change */
export function useImportedLessons(): readonly ImportedLesson[] {
  return useSyncExternalStore(subscribeImported, () => imported, () => imported);
}
