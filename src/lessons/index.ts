// Lesson mode (docs/design/lesson-mode.md): the registry of the lesson series and the engine's entry points. The
// engine is Node-only code (no DOM, nothing from components/): it runs in the tests as it runs in the app.
export { allSeries, getLesson, seriesOf } from './registry';
export { LESSONS_NAMESPACE, seriesNamespace } from './ns';
export { tl, ts } from './text';
export * from './types';
export { runStep, bindCanvas, type RunOptions } from './check/run';
export type { StepReport, CheckResult, Finding, Counterexample, RowCell } from './check/report';
export type { Binding, Candidate, RoleBinding, OpenSet } from './check/binder';
export { applyRowToParts } from './check/behaviour';
export { findIc, icSpecOf } from './check/ics';
export { isReferenceIc, type LessonWorkspace } from './check/workspace';
export { prepareStarter, type PreparedStarter } from './starter';
