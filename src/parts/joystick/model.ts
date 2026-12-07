// Joystick model (Logisim Joystick; Aşama 5a): the stick's position in evolution's units, -14..14 each way from the
// centre, gives the X and Y outputs. Moved out of circuitEngine in Aşama 7e-10a; its settings and pins are the Aşama
// 5a parts' (shared/io5.ts).
import type { CircuitComponentInstance } from '../../types/circuit';
import { JOYSTICK_RANGE, io5Clamp, io5PinKey } from '../shared/io5';

/** Joystick: move the stick (evolution units from the centre, clamped to ±14); 0, 0 = released */
export function setJoystick(comp: CircuitComponentInstance, dx: number, dy: number): CircuitComponentInstance {
  const c = (v: number) => io5Clamp(v, -JOYSTICK_RANGE, JOYSTICK_RANGE);
  return { ...comp, state: { ...comp.state, joyX: c(dx), joyY: c(dy) } };
}

/** Evolution Joystick.propagate: a position -14..14 as the output number (1 .. 2^bits - 1, centre about half) */
export function joystickValue(pos: number, bits: number): number {
  const steps = 2 ** bits - 1;
  let v = Math.floor(((io5Clamp(pos, -JOYSTICK_RANGE, JOYSTICK_RANGE) + 14) * steps) / 29) + 1;
  if (bits > 4 && v >= Math.floor(steps / 2)) v++;
  return v;
}

/**
 * X / Y on the side the part faces, X always the left / upper one on screen (evolution's ports: its body does not
 * turn, so facing south / west the pair is not the east pair turned around), i.e. turned by 90 or 180 degrees the
 * pair swaps places
 */
export function joystickPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const r = (((comp.rotation ?? 0) % 360) + 360) % 360;
  const swap = r === 90 || r === 180;
  return { inputs: [], outputs: comp.outputs.map((pin) => ({ x: 60, y: (io5PinKey(comp, pin) === 'x') !== swap ? 20 : 40 })) };
}
