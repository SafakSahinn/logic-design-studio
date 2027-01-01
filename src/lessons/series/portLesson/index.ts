// The series "What is a port?" (lessons.ts): the platform layer of a program, on the OS machine.
import { registerNamespace } from '../../../i18n';
import type { LessonSeries } from '../../types';
import { SERIES_ID, SERIES_NAMESPACE, portLessons } from './lessons';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(SERIES_NAMESPACE, { en, tr });

export const portLessonSeries: LessonSeries = {
  id: SERIES_ID,
  namespace: SERIES_NAMESPACE,
  titleKey: 'series.title',
  summaryKey: 'series.summary',
  lessons: portLessons,
};
