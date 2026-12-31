// The series "From gates to RV32I" (docs/design/lesson-mode.md section 8): lessons 1-12; each ends with an IC
// a later one uses (10-12 in cpu/, with their own locale files).
import { registerNamespace } from '../../../i18n';
import type { LessonSeries } from '../../types';
import { adder4Lesson } from './adder4';
import { addSubLesson } from './addSub';
import { aluLesson } from './alu';
import { flagsLesson } from './flags';
import { registerLesson } from './register';
import { regFileLesson } from './regFile';
import { shifterLesson } from './shifter';
import { alu32Lesson, attachAluLesson, peripheralLesson } from './cpu';
import { SERIES_ID, SERIES_NAMESPACE } from './circuits';
import { fullAdderLesson } from './fullAdder';
import { halfAdderLesson } from './halfAdder';
import en from './locales/en.json';
import tr from './locales/tr.json';
import en4to9 from './locales/lessons4to9.en.json';
import tr4to9 from './locales/lessons4to9.tr.json';

registerNamespace(SERIES_NAMESPACE, { en, tr });
// lessons 4-9 keep their texts in files of their own (registerNamespace merges them in)
registerNamespace(SERIES_NAMESPACE, { en: en4to9, tr: tr4to9 });

export const gatesToCpuSeries: LessonSeries = {
  id: SERIES_ID,
  namespace: SERIES_NAMESPACE,
  titleKey: 'series.title',
  summaryKey: 'series.summary',
  lessons: [halfAdderLesson, fullAdderLesson, adder4Lesson, addSubLesson, aluLesson, flagsLesson, registerLesson, regFileLesson, shifterLesson, alu32Lesson, attachAluLesson, peripheralLesson],
};
