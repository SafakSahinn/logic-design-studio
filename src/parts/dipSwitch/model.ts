// DIP switch model (Logisim-evolution DipSwitch; Aşama 3g): 1-32 switches in one package, switch i+1 drives output
// i. It keeps the I/O displays' settings (shared/ioDisplay.ts: only the size counts here). Our drawing is twice
// Logisim's (one switch = 20px) so every pin sits on the 10px grid; the pin order is Logisim's. Moved out of
// circuitEngine in Aşama 7e-10a.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { PartAttrEdit } from '../registry';
import { clampIo, defaultIoConfig, displayPinKey, getIoConfig, type IoConfig } from '../shared/ioDisplay';
import { pinWithWidth } from '../shared/widePin';

/** Body size and pin points (unrotated, relative to the top-left corner) of a DIP switch of `size` switches */
export function dipGeometry(size: number): { width: number; height: number; pins: Record<string, { x: number; y: number }> } {
  const pins: Record<string, { x: number; y: number }> = {};
  const U = 20;
  // Logisim-evolution facing east: the switches stacked top to bottom, one output each on the right
  for (let i = 0; i < size; i++) pins[`out${i}`] = { x: 3 * U, y: U * (i + 1) };
  return { width: 3 * U, height: U * (size + 1), pins };
}

const outputKeys = (size: number) => Array.from({ length: size }, (_, i) => `out${i}`);

/** Name of output `key` ('out3' -> 'Q3') */
const outputName = (key: string) => `Q${key.replace(/^\D+/, '')}`;

/** The default pins of a DIP switch (its catalog entry) */
export function defaultDipPins(): { id: string; name: string; type: 'output'; relX: number; relY: number }[] {
  const size = defaultIoConfig().size;
  const g = dipGeometry(size);
  return outputKeys(size).map((id) => ({ id, name: outputName(id), type: 'output', relX: g.pins[id].x, relY: g.pins[id].y }));
}

export function dipSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = dipGeometry(getIoConfig(comp).size);
  return { width: g.width, height: g.height };
}

export function dipPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = dipGeometry(getIoConfig(comp).size);
  return { inputs: [], outputs: comp.outputs.map((p) => g.pins[displayPinKey(comp, p)] ?? { x: 0, y: 0 }) };
}

/**
 * A new switch count: pins keep their ids (and wires), the switches that still exist keep their positions. The pins
 * are not placed: the caller places them (updatePinPositions, or the attribute panel after an edit).
 */
export function configureDipSwitchPins(comp: CircuitComponentInstance, patch: Partial<IoConfig>): CircuitComponentInstance {
  const cfg: IoConfig = { ...getIoConfig(comp), ...patch };
  cfg.size = clampIo(cfg.size);
  const state = { ...comp.state };
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(displayPinKey(comp, p), p);
  const pin = (key: string): CircuitPin => {
    const name = outputName(key);
    const fresh: CircuitPin = { id: `${comp.id}_${key}`, name, type: 'output', value: 'X', x: comp.x, y: comp.y };
    return { ...pinWithWidth(old.get(key) ?? { ...fresh, value: 0 }, 1), name };
  };
  state.ioSize = cfg.size;
  state.dipBits = cfg.size >= 32 ? (state.dipBits ?? 0) >>> 0 : ((state.dipBits ?? 0) % 2 ** cfg.size) >>> 0;
  return { ...comp, inputs: [], outputs: outputKeys(cfg.size).map(pin), state };
}

/**
 * A new switch count from the attribute panel: the part keeps its top-left corner; pins a smaller size removes are
 * named null (their wires stay as open ends), the other pins keep their ids and their wires follow them
 */
export function reconfigureDipSwitch(c: CircuitComponentInstance, size: number): PartAttrEdit | null {
  if (getIoConfig(c).size === size) return null;
  const next = configureDipSwitchPins(c, { size });
  const kept = new Set(next.outputs.map((p) => p.id));
  const remap = new Map<string, string | null>();
  for (const p of [...c.outputs, ...c.inputs]) remap.set(`${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`, kept.has(p.id) ? p.id : null);
  return { comp: next, remap };
}

/** DIP switch: flip switch i (0-based); the outputs follow on the next simulation step */
export function toggleDipSwitch(comp: CircuitComponentInstance, i: number): CircuitComponentInstance {
  const n = getIoConfig(comp).size;
  if (i < 0 || i >= n) return comp;
  return { ...comp, state: { ...comp.state, dipBits: ((comp.state.dipBits ?? 0) ^ (1 << i)) >>> 0 } };
}
