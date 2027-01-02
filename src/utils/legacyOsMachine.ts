import type { CircuitComponentInstance, CircuitPin, PinDefinition } from '../types/circuit';
import { PART_ID as OS_MACHINE } from '../parts/osMachine/id';
import { OS_MACHINE_INPUTS, OS_MACHINE_OUTPUTS } from '../parts/osMachine/pins';
import { updatePinPositions } from './componentModel';

/**
 * OS machines of older project files (v4 leftovers, track O). The part had no pins before; it now has GPIO in,
 * IRQ0..IRQ7 and GPIO out on its bottom edge (src/parts/osMachine/pins.ts), and a body 30 px taller for their names.
 * A machine saved without pins gets them, with the ids and spots a new part has, so wires can be drawn to them; its
 * settings (comp.state.part) stay as they were. No wire moves: the old part had none.
 */
export function upgradeOsMachinePins(components: CircuitComponentInstance[]): { components: CircuitComponentInstance[]; added: number } {
  let added = 0;
  const next = components.map((c) => {
    if (c.type !== OS_MACHINE || c.inputs.length > 0 || c.outputs.length > 0) return c;
    added++;
    const pin = (def: PinDefinition): CircuitPin => ({
      id: `${c.id}_${def.id}`,
      name: def.name,
      type: def.type,
      value: 0,
      ...(def.width && def.width > 1 ? { width: def.width } : {}),
      x: c.x + def.relX,
      y: c.y + def.relY,
    });
    return updatePinPositions({ ...c, inputs: OS_MACHINE_INPUTS.map(pin), outputs: OS_MACHINE_OUTPUTS.map(pin) });
  });
  return added ? { components: next, added } : { components, added };
}
