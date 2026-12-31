// The series "UART from gates" (docs/uart-from-gates.md): a serial transmitter, a receiver and an echo built from
// counters, shift registers, flip-flops and gates, checked on the line against the 8N1 frame (the `serial` check).
import { registerNamespace } from '../../../i18n';
import type { LessonSeries } from '../../types';
import { SERIES_ID, SERIES_NAMESPACE } from './circuits';
import { echoLesson } from './echo';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { rxLesson } from './rx';
import { txLesson } from './tx';

registerNamespace(SERIES_NAMESPACE, { en, tr });

export const uartGatesSeries: LessonSeries = {
  id: SERIES_ID,
  namespace: SERIES_NAMESPACE,
  titleKey: 'series.title',
  summaryKey: 'series.summary',
  lessons: [txLesson, rxLesson, echoLesson],
};
