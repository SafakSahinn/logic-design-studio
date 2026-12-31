// What a lesson opens with (design section 4.8 and 5.1): the starter circuit for a new sheet, and the ICs to add to
// the library first. A `continue` starter looks for the student's IC of the earlier lesson and, when it is missing,
// brings the reference ICs instead (the progress notes that).
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../types/circuit';
import { CIRCUIT_PRESETS } from '../utils/circuitEngine';
import { findIc, icSpecOf } from './check/ics';
import { libraryOf, type LessonWorkspace } from './check/workspace';
import { getLesson } from './registry';
import type { Lesson } from './types';

export interface PreparedStarter {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  /** ICs to add to the library before the sheet opens (the library does not have them yet) */
  addIcs: CustomSubcircuit[];
  /** The earlier lesson's IC was missing: the reference ICs stand in */
  usedFallback: boolean;
}

export function prepareStarter(lesson: Lesson, ws: Pick<LessonWorkspace, 'library'> = {}): PreparedStarter {
  const s = lesson.starter;
  switch (s.kind) {
    case 'empty':
      return { components: [], wires: [], addIcs: [], usedFallback: false };
    case 'preset': {
      const p = CIRCUIT_PRESETS.find((x) => x.id === s.presetId);
      const have = new Set(libraryOf(ws).map((d) => d.id));
      return { components: p?.components ?? [], wires: p?.wires ?? [], addIcs: (p?.subcircuits ?? []).filter((d) => !have.has(d.id)), usedFallback: false };
    }
    case 'build': {
      const c = s.build();
      const have = new Set(libraryOf(ws).map((d) => d.id));
      return { ...c, addIcs: (s.ics?.() ?? []).filter((d) => !have.has(d.id)), usedFallback: false };
    }
    case 'project': {
      const have = new Set(libraryOf(ws).map((d) => d.id));
      return { components: s.components, wires: s.wires, addIcs: (s.subcircuits ?? []).filter((d) => !have.has(d.id)), usedFallback: false };
    }
    case 'continue': {
      const c = s.build();
      const ws2 = { components: c.components, wires: c.wires, library: ws.library };
      const has = (fromLesson: string, ic: string): boolean => {
        const earlier = getLesson(fromLesson);
        const spec = earlier ? icSpecOf(earlier, ic) : undefined;
        return !!spec && !!findIc(ws2, { ...spec, reference: false }).match;
      };
      const have = new Set(libraryOf(ws).map((d) => d.id));
      const add: CustomSubcircuit[] = [];
      const bring = (defs: CustomSubcircuit[]) => {
        for (const d of defs) {
          if (have.has(d.id)) continue;
          have.add(d.id);
          add.push(d);
        }
      };
      // the main IC, then the `also` ones: each missing one brings its fallback
      const missing = [{ fromLesson: s.fromLesson, ic: s.ic, fallback: s.fallback }, ...(s.also ?? [])].filter((x) => !has(x.fromLesson, x.ic));
      for (const x of missing) bring(x.fallback());
      bring(s.ics?.() ?? []);
      return { ...c, addIcs: add, usedFallback: missing.length > 0 };
    }
  }
}
