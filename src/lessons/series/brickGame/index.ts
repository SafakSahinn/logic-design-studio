// The series "Brick game" (docs/brick-game.md, docs/design/lesson-mode.md section 7): a handheld brick game around
// the RV32I CPU IC, built in six lessons, one per step preset (rv32i_brick_1 ... _6). Lesson n starts from the
// preset of step n - 1; each step's check runs a small test program on the student's circuit.
import { registerNamespace } from '../../../i18n';
import type { LessonSeries } from '../../types';
import { brick1Lesson } from './brick1';
import { brick2Lesson } from './brick2';
import { brick3Lesson } from './brick3';
import { brick4Lesson } from './brick4';
import { brick5Lesson } from './brick5';
import { brick6Lesson } from './brick6';
import { SERIES_ID, SERIES_NAMESPACE } from './circuits';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(SERIES_NAMESPACE, { en, tr });

export const brickGameSeries: LessonSeries = {
  id: SERIES_ID,
  namespace: SERIES_NAMESPACE,
  titleKey: 'series.title',
  summaryKey: 'series.summary',
  lessons: [brick1Lesson, brick2Lesson, brick3Lesson, brick4Lesson, brick5Lesson, brick6Lesson],
};
