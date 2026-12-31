// What the checks read: a snapshot of the student's workspace. Checks never change it; behavioural checks run on
// clones (evaluateTestRows clones the parts it drives).
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { getAllSubcircuits, getSubcircuitDefinition } from '../../utils/subcircuitManager';

export interface LessonWorkspace {
  /** The active sheet */
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  /** The IC library (default: the app's library, getAllSubcircuits) */
  library?: readonly CustomSubcircuit[];
}

/** Ids of the reference ICs lessons add (the `continue` starters' fallbacks) start with this */
export const LESSON_REFERENCE_PREFIX = 'lesson_ref_';
export const isReferenceIc = (id: string): boolean => id.startsWith(LESSON_REFERENCE_PREFIX);

export const libraryOf = (ws: Pick<LessonWorkspace, 'library'>): readonly CustomSubcircuit[] => ws.library ?? getAllSubcircuits();

/** A definition by id: from the snapshot's library, else the app's registry */
export function definitionOf(ws: LessonWorkspace, id: string | undefined): CustomSubcircuit | undefined {
  if (!id) return undefined;
  return ws.library?.find((d) => d.id === id) ?? getSubcircuitDefinition(id);
}

/** The IC id of an instance */
export const icIdOf = (c: CircuitComponentInstance): string | undefined =>
  c.type === 'subcircuit' ? (c.state.subcircuitId as string | undefined) : undefined;

/**
 * Every part of the circuit, and with `deep` every part inside its ICs (recursively, an IC reached again through
 * itself is not entered twice on one path), each with the IC path it sits in
 */
export function walkParts(
  ws: LessonWorkspace,
  deep: boolean,
  visit: (c: CircuitComponentInstance, inside: CustomSubcircuit[]) => void,
): void {
  const walk = (list: readonly CircuitComponentInstance[], path: CustomSubcircuit[]) => {
    for (const c of list) {
      visit(c, path);
      if (!deep) continue;
      const def = definitionOf(ws, icIdOf(c));
      if (def && !path.includes(def) && Array.isArray(def.components)) walk(def.components, [...path, def]);
    }
  };
  walk(ws.components, []);
}
