// The narrow interface the circuit simulator gives lesson mode (design section 10, "Integration"): lesson state stays
// in src/lessons; the simulator only opens sheets, applies edits and places parts when asked.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { PartId } from '../../parts';
import type { PreparedStarter } from '../starter';

export interface LessonHost {
  /** Opens a new sheet named `name` with the starter's circuit (its ICs added to the library first); its id */
  openSheet(name: string, starter: PreparedStarter): string;
  /** Replaces the active sheet's circuit by the starter, as one undoable edit (Restart) */
  resetSheet(starter: PreparedStarter): void;
  switchSheet(sheetId: string): void;
  hasSheet(sheetId: string): boolean;
  /** Puts these parts on the active sheet as one undoable edit, wires kept ("Apply this row") */
  setParts(components: CircuitComponentInstance[]): void;
  /** Adds a part at a free spot, as a click on its toolbox entry does */
  addPart(type: PartId): void;
  /** Adds an instance of a library IC at a free spot */
  addIc(defId: string): void;
  /** Opens the toolbox group that holds a part (or My Custom ICs), so its highlight is seen */
  revealToolbox(target: { part?: PartId; ic?: string }): void;
  /** A short message (a toast) */
  notify(text: string): void;
}

/** Where the lesson is, for the project file and the autosave (design section 5.4) */
export interface LessonFileRef {
  id: string;
  version: number;
  step: string;
  sheetId: string;
}
