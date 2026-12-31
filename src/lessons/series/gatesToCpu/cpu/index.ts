// Lessons 10-12 of "From gates to RV32I" (docs/design/lesson-mode.md section 8): the 32-bit ALU, the ALU in the CPU,
// a peripheral on the expansion bus. Their texts merge into the series namespace.
import { registerNamespace } from '../../../../i18n';
import { SERIES_NAMESPACE } from '../circuits';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(SERIES_NAMESPACE, { en, tr });

export { alu32Lesson } from './alu32';
export { attachAluLesson } from './attachAlu';
export { peripheralLesson } from './peripheral';
export const CPU_LESSON_LOCALES = { en, tr };
