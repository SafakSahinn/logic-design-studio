// Settings, pins and pin places of a TTL chip (Aşama 4, moved into the registry in Aşama 7e-11c). The pins are the
// chip's physical pins: key p<n> for pin n, p<n>in for the input half of an in/out pin (7447 BI'/RBO').
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { ttlChipOf, ttlInKey, ttlPinOfKey, ttlPinPoint, ttlPorts, ttlSize } from './chips';

export interface TtlConfig {
  /** VCC and GND are pins (evolution 'VccGndPorts') */
  vccGnd: boolean;
}

export function getTtlConfig(comp: CircuitComponentInstance): TtlConfig {
  return { vccGnd: comp.state.ttlVccGnd === true };
}

/** Key of a pin inside its chip ('p3', 'p4in'): the pin id without the part id prefix */
export const ttlPinKeyOf = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New TTL settings: the VCC / GND pins come and go, every other pin keeps its id (and wires). The pins are not
 * placed: the caller places them (placeTtlPins, updatePinPositions, or the attribute panel after an edit).
 */
export function configureTtlPins(comp: CircuitComponentInstance, patch: Partial<TtlConfig>): CircuitComponentInstance {
  const chip = ttlChipOf(comp.type);
  if (!chip) return comp;
  const cfg: TtlConfig = { ...getTtlConfig(comp), ...patch };
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(ttlPinKeyOf(comp, p), p);
  const ports = ttlPorts(chip, cfg.vccGnd);
  // An in/out pin is an output (p<n>, powers up floating) plus an input (p<n>in) on the same point
  const pin = (p: { key: string; name: string; pin: number; dir: string }, type: 'input' | 'output'): CircuitPin => {
    const name = `${p.name} (${p.pin})`;
    const key = p.dir === 'inout' && type === 'input' ? ttlInKey(p.pin) : p.key;
    const fresh = newPin(comp, key, name, type);
    const start: SignalValue = p.dir === 'inout' ? 'Z' : 0;
    return { ...(old.get(key) ?? (type === 'output' ? { ...fresh, value: start } : fresh)), name };
  };
  const state = { ...comp.state };
  if (cfg.vccGnd) state.ttlVccGnd = true;
  else delete state.ttlVccGnd;
  return {
    ...comp,
    inputs: ports.filter((p) => p.dir !== 'output').map((p) => pin(p, 'input')),
    outputs: ports.filter((p) => p.dir !== 'input').map((p) => pin(p, 'output')),
    state,
  };
}

/** Place of a pin in the unrotated body: its physical pin's point (a pin of no known number sits at the origin) */
function pinPoint(comp: CircuitComponentInstance, pin: CircuitPin): { x: number; y: number } {
  const chip = ttlChipOf(comp.type);
  const n = ttlPinOfKey(ttlPinKeyOf(comp, pin));
  return chip && n >= 1 && n <= chip.pins ? ttlPinPoint(chip, n) : { x: 0, y: 0 };
}

/** Pin places in the unrotated body, in comp.inputs / comp.outputs order (PartDefinition.pinPoints) */
export function ttlPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  return { inputs: comp.inputs.map((p) => pinPoint(comp, p)), outputs: comp.outputs.map((p) => pinPoint(comp, p)) };
}

/** The pins placed on the canvas (rotated about the body's centre and snapped to the 10px grid, like the canvas does) */
export function placeTtlPins(comp: CircuitComponentInstance): CircuitComponentInstance {
  const chip = ttlChipOf(comp.type);
  if (!chip) return comp;
  const size = ttlSize(chip);
  const rot = comp.rotation || 0;
  const cx = size.width / 2;
  const cy = size.height / 2;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const turn = (at: { x: number; y: number }) => {
    if (rot === 0) return { x: Math.round(at.x / 10) * 10, y: Math.round(at.y / 10) * 10 };
    const dx = at.x - cx;
    const dy = at.y - cy;
    return { x: Math.round((cx + (dx * cos - dy * sin)) / 10) * 10, y: Math.round((cy + (dx * sin + dy * cos)) / 10) * 10 };
  };
  const place = (pin: CircuitPin) => {
    const p = turn(pinPoint(comp, pin));
    return { ...pin, x: comp.x + p.x, y: comp.y + p.y };
  };
  return { ...comp, inputs: comp.inputs.map(place), outputs: comp.outputs.map(place) };
}
