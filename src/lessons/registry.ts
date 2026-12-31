// The registry of the lesson series.
import './text';
import { gatesToCpuSeries } from './series/gatesToCpu';
import type { Lesson, LessonSeries } from './types';

const SERIES: readonly LessonSeries[] = [gatesToCpuSeries];

export function allSeries(): readonly LessonSeries[] {
  return SERIES;
}

export function getLesson(id: string): Lesson | undefined {
  for (const s of SERIES) for (const l of s.lessons) if (l.id === id) return l;
  return undefined;
}

/** The series a lesson belongs to */
export function seriesOf(lessonId: string): LessonSeries | undefined {
  return SERIES.find((s) => s.lessons.some((l) => l.id === lessonId));
}
