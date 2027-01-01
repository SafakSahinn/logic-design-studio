// The registry of the lesson series: the built-in ones, then the lessons the student imported (src/lessons/imported).
import './text';
import { brickGameSeries } from './series/brickGame';
import { gatesToCpuSeries } from './series/gatesToCpu';
import { importedSeries } from './imported/store';
import { portLessonSeries } from './series/portLesson';
import { uartGatesSeries } from './series/uartGates';
import type { Lesson, LessonSeries } from './types';

const SERIES: readonly LessonSeries[] = [gatesToCpuSeries, brickGameSeries, uartGatesSeries, portLessonSeries];

export function allSeries(): readonly LessonSeries[] {
  const imported = importedSeries();
  return imported ? [...SERIES, imported] : SERIES;
}

/** A built-in lesson (an imported one may not take its id) */
export function builtInLesson(id: string): Lesson | undefined {
  for (const s of SERIES) for (const l of s.lessons) if (l.id === id) return l;
  return undefined;
}

export function getLesson(id: string): Lesson | undefined {
  for (const s of allSeries()) for (const l of s.lessons) if (l.id === id) return l;
  return undefined;
}

/** The series a lesson belongs to */
export function seriesOf(lessonId: string): LessonSeries | undefined {
  return allSeries().find((s) => s.lessons.some((l) => l.id === lessonId));
}
