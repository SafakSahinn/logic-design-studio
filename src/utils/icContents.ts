// Whether an IC instance can hold, anywhere inside (nested ICs too), a part of a type a test picks: from its definition,
// not its run state. A scan of the circuit that looks inside ICs for some parts (the TTL chips' deadlines, the parts
// that wake on the wall clock, the sounding tone generators) skips an IC that cannot hold them, so it does not read
// state.subcircuitInternal, which the compiled kernel builds only when read (kernel/flatten.ts lazyInner).
import type { CircuitComponentInstance, CustomSubcircuit } from '../types/circuit';
import { peekSubcircuitDefinition, subcircuitDefinitionsVersion } from './subcircuitManager';

type TypeTest = (type: string) => boolean;

/**
 * Per definition object, per test: the answer. An answer also depends on the definitions nested inside, and editing
 * one of those does not make a new object for the IC around it, so every answer is dropped when any definition changes
 */
let known = new WeakMap<CustomSubcircuit, Map<TypeTest, boolean>>();
let knownVersion = -1;

function defHolds(def: CustomSubcircuit, test: TypeTest, open: Set<CustomSubcircuit>): boolean {
  const kept = known.get(def)?.get(test);
  if (kept !== undefined) return kept;
  // (a definition that holds itself: it may)
  if (open.has(def)) return true;
  open.add(def);
  let holds = false;
  for (const c of def.components) {
    if (test(c.type)) holds = true;
    else if (c.type === 'subcircuit') {
      const inner = peekSubcircuitDefinition(c.state.subcircuitId);
      holds = !inner || defHolds(inner, test, open);
    }
    if (holds) break;
  }
  open.delete(def);
  let byTest = known.get(def);
  if (!byTest) known.set(def, (byTest = new Map()));
  byTest.set(test, holds);
  return holds;
}

/**
 * The IC (a part of type 'subcircuit') may hold a part whose type passes `test` (a test kept as one function, the
 * answers are kept per test); true when its definition is not known. `test` must depend on the type alone
 */
export function icMayHold(ic: CircuitComponentInstance, test: TypeTest): boolean {
  const version = subcircuitDefinitionsVersion();
  if (version !== knownVersion) {
    known = new WeakMap();
    knownVersion = version;
  }
  const def = peekSubcircuitDefinition(ic.state.subcircuitId);
  return !def || defHolds(def, test, new Set());
}
