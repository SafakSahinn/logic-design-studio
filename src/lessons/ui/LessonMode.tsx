// Lesson mode's root in the simulator: the lesson list when open, the panel while a lesson is open, a ?lesson=<id>
// link, the binder's "pick" (the next part the student selects), and the check on every edit (debounced: the
// structural checks, and the behavioural ones of an `auto` step).
import { useEffect, useRef } from 'react';
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { getLesson } from '../registry';
import type { LessonHost } from './host';
import { checkStep, pickRole, startLesson } from './controller';
import { LessonList } from './LessonList';
import { LessonPanel } from './LessonPanel';
import { getLessonSession, useLessonSession } from './session';

export interface LessonModeProps {
  host: LessonHost;
  dark: boolean;
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  activeSheetId: string;
  selectedIds: readonly string[];
  /** The IC library (a new array when it changes) */
  library: readonly CustomSubcircuit[];
}

/**
 * What a check depends on, without the parts' states: flipping a switch (or Apply this row) keeps a full Check's
 * report and its counterexample
 */
function shapeOf(components: readonly CircuitComponentInstance[], wires: readonly CircuitWire[]): string {
  return JSON.stringify([components.map((c) => [c.id, c.type, c.label, c.x, c.y, c.rotation, c.inputs.length, c.outputs.length]), wires.map((w) => [w.id, w.fromPinId, w.toPinId])]);
}

/** What the student built, without where the parts sit: an edit of it ends a step's quiet start */
function structureOf(components: readonly CircuitComponentInstance[], wires: readonly CircuitWire[]): string {
  return JSON.stringify([components.map((c) => [c.id, c.type, c.label, c.inputs.length, c.outputs.length]), wires.map((w) => [w.fromPinId, w.toPinId])]);
}

/** Debounce of the check on edit */
const EDIT_CHECK_MS = 300;

/** The ?lesson= of the address, read once (removed from the address when used) */
let urlLesson: string | null | undefined;

export function LessonMode({ host, dark, components, wires, activeSheetId, selectedIds, library }: LessonModeProps) {
  const session = useLessonSession();
  const lesson = session.lessonId ? getLesson(session.lessonId) : undefined;
  const hostRef = useRef(host);
  hostRef.current = host;
  const lastChecked = useRef<string | null>(null);
  // the circuit as the shown step found it: until it changes (or Check is pressed) the step's failures stay hidden
  const baseline = useRef<{ key: string; structure: string } | null>(null);

  // ?lesson=<id> (like ?preset=): opened once, after the simulator restored the saved session
  useEffect(() => {
    if (urlLesson !== undefined || typeof window === 'undefined') return;
    urlLesson = new URLSearchParams(window.location.search).get('lesson');
    const wanted = urlLesson ? getLesson(urlLesson) : undefined;
    if (!wanted) return;
    const timer = setTimeout(() => {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('lesson');
        window.history.replaceState(window.history.state, '', url.toString());
      } catch {
        // ignore
      }
      startLesson(hostRef.current, wanted);
    }, 400);
    return () => clearTimeout(timer);
  }, []);

  // pick: the next single part the student selects stands for the role
  const picking = session.picking;
  useEffect(() => {
    if (!picking || !lesson || selectedIds.length !== 1) return;
    pickRole(lesson, picking, selectedIds[0]);
  }, [picking, selectedIds, lesson]);

  // a full Check stands for the circuit it ran on (no quick check replaces its report)
  useEffect(() => {
    if (session.reportFull) lastChecked.current = shapeOf(components, wires);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.report]);

  // the check on edit, while the lesson's sheet is open
  const onSheet = !!lesson && activeSheetId === session.sheetId;
  const stepIndex = session.stepIndex;
  useEffect(() => {
    if (!lesson || !onSheet) return;
    const timer = setTimeout(() => {
      const s = getLessonSession();
      const shape = shapeOf(components, wires);
      if (s.reportFull && s.report?.stepId === lesson.steps[s.stepIndex]?.id && lastChecked.current === shape) return;
      const key = `${lesson.id}|${s.stepIndex}`;
      const structure = structureOf(components, wires);
      if (baseline.current?.key !== key) baseline.current = { key, structure };
      checkStep(lesson, { components, wires, library }, false, baseline.current.structure === structure);
      lastChecked.current = shape;
    }, EDIT_CHECK_MS);
    return () => clearTimeout(timer);
  }, [lesson, onSheet, components, wires, library, stepIndex]);

  return (
    <>
      {session.listOpen && <LessonList host={host} dark={dark} components={components} wires={wires} library={library} />}
      {lesson && <LessonPanel host={host} lesson={lesson} dark={dark} components={components} wires={wires} activeSheetId={activeSheetId} library={library} />}
    </>
  );
}
