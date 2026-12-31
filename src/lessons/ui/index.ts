// Lesson mode's UI for the simulator: the root component, the entry points and the project-file reference.
export { LessonMode, type LessonModeProps } from './LessonMode';
export { openLessonList, lessonFileRef, restoreLessonRef, subscribeLessonSession } from './session';
export type { LessonHost, LessonFileRef } from './host';
export { LessonCanvasMarks, LessonToolboxPulse } from './LessonOverlay';
