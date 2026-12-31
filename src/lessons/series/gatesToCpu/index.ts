// The series "From gates to RV32I" (docs/design/lesson-mode.md section 8): lessons 1-3 so far; each ends with an IC
// the next one uses.
import { registerNamespace } from '../../../i18n';
import type { LessonSeries } from '../../types';
import { adder4Lesson } from './adder4';
import { SERIES_ID, SERIES_NAMESPACE } from './circuits';
import { fullAdderLesson } from './fullAdder';
import { halfAdderLesson } from './halfAdder';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(SERIES_NAMESPACE, { en, tr });

export const gatesToCpuSeries: LessonSeries = {
  id: SERIES_ID,
  namespace: SERIES_NAMESPACE,
  titleKey: 'series.title',
  summaryKey: 'series.summary',
  lessons: [halfAdderLesson, fullAdderLesson, adder4Lesson],
};
