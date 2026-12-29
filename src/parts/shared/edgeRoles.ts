// The roles of a stateful part's inputs (PartDefinition.edge, EdgePinRole): by the pin's key, the pin id without the
// part id prefix ('clk', 'd0', 'p11', ...), as the part names its pins.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { EdgePinRole, PartEdge } from '../registry';

/** A pin's key: its id without the `<part id>_` prefix */
export const edgePinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

/**
 * The roles from a table of keys; `rest` gives the role of a key the table does not name (a numbered pin family such
 * as 'd0'..'d31'), undefined for a key the part does not have
 */
export function edgeByKey(
  table: Readonly<Record<string, EdgePinRole>>,
  rest?: (key: string) => EdgePinRole | undefined,
  flattens?: (comp: CircuitComponentInstance) => boolean,
  levelAsGate?: boolean,
): PartEdge {
  return {
    roles: (comp) => comp.inputs.map((p) => {
      const key = edgePinKey(comp, p);
      return Object.hasOwn(table, key) ? table[key] : rest?.(key);
    }),
    ...(flattens ? { flattens } : {}),
    ...(levelAsGate ? { levelAsGate } : {}),
  };
}

/** A part with state whose every input may act at any time (no clock: a latch, a part running its own program) */
export const EDGE_ALL_LEVEL: PartEdge = { roles: (comp) => comp.inputs.map(() => 'level') };

/** A numbered pin family: `prefix` followed by digits (and an optional suffix, such as 'io3in') */
export const family = (key: string, prefix: string, suffix = ''): boolean =>
  key.startsWith(prefix) && key.endsWith(suffix) && /^\d+$/.test(key.slice(prefix.length, key.length - suffix.length));
