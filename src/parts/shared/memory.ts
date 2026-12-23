// Parametric memory (classic appearance: flip-flops, register, counter, shift register): the pins
// and their layout, the data width / stage settings, the trigger and the clock test (moved out of the engine in
// Aşama 7e-8). The engine, the .circ importer / exporter, the HDL generator, the circuit report and the canvas read
// them through src/parts.
import type { CircuitComponentInstance, CircuitPin, PinDefinition } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartEdge } from '../registry';
import { edgeByKey, family } from './edgeRoles';
import { clampBitWidth, pinWithWidth } from './widePin';

export const FLIP_FLOP_TYPES: ReadonlySet<string> = new Set(['flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR']);
/** Every part of the classic memory family: the flip-flops, register, counter and shift register */
export const STD_MEMORY_TYPES: ReadonlySet<string> = new Set([...FLIP_FLOP_TYPES, 'register', 'counter', 'shiftRegister']);
/** Parts whose clock can also act on a level (trigger attribute); the others take edges only */
export const LEVEL_TRIGGER_TYPES: ReadonlySet<string> = new Set(['flipFlopD', 'flipFlopSR', 'register']);
export const SHIFT_REGISTER_MAX_LENGTH = 32;
export type TriggerMode = 'rising' | 'falling' | 'high' | 'low';

export interface MemConfig {
  /** Data width (1-32; flip-flops 1) */
  width: number;
  /** Shift register stages (1-32); 1 for the others */
  length: number;
  /** Shift register parallel load / outputs; true for the others */
  parallel: boolean;
}

/** Key of a pin inside its part ('d', 'clk', 'q0', ...): the pin id without the part id prefix */
export const memPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

/** Data inputs of a flip-flop, in port order */
export function flipFlopDataKeys(type: string): string[] {
  return type === 'flipFlopD' ? ['d'] : type === 'flipFlopT' ? ['t'] : type === 'flipFlopJK' ? ['j', 'k'] : ['s', 'r'];
}

/** Pin keys of a memory part in the order the simulator relies on (shift register: stage pins d0.. / q0.. while parallel) */
export function memPinKeys(type: string, len: number, parallel: boolean): { inputs: string[]; outputs: string[] } {
  if (type === 'register') return { inputs: ['d', 'clk', 'clr', 'en'], outputs: ['q'] };
  if (type === 'counter') return { inputs: ['d', 'clk', 'clr', 'ld', 'ct', 'ud'], outputs: ['q', 'carry'] };
  if (type === 'shiftRegister') {
    const stages = (p: string) => (parallel ? Array.from({ length: len }, (_, i) => `${p}${i}`) : []);
    return { inputs: ['sh', 'in', 'clk', 'clr', ...(parallel ? ['ld'] : []), ...stages('d')], outputs: ['out', ...stages('q')] };
  }
  return { inputs: [...flipFlopDataKeys(type), 'clk', 'clr', 'pre', 'en'], outputs: ['q', 'qn'] };
}

/** Width of a memory part's pin for data width w: the data pins are w bits, controls 1 bit */
export function memPinWidth(type: string, key: string, w: number): number {
  if (type === 'register' || type === 'counter') return key === 'd' || key === 'q' ? w : 1;
  if (type === 'shiftRegister') return key === 'in' || key === 'out' || /^[dq]\d+$/.test(key) ? w : 1;
  return 1;
}

/**
 * Unrotated layout of a memory part, origin at the body's top-left corner. Pins sit where the classic
 * appearance has them (flip-flop: data and clock on the left, Q / Q' on the right, reset 0 / preset 1 /
 * enable along the bottom; register / counter: data, enable, load on the left, clock and clear along the
 * bottom, up/down on top; shift register: shift, data, clock on the left, load and parallel inputs on top,
 * clear and parallel outputs along the bottom). The usual 30px wide register / counter and the shift register
 * are made 10px wider on the right where needed, so a quarter turn around the body centre keeps every pin on
 * the 10px grid (width minus height must be a multiple of 20). `anchor` is the part's location in this frame.
 */
export function memGeometry(type: string, len: number, parallel: boolean): {
  width: number;
  height: number;
  pins: Record<string, { x: number; y: number }>;
  anchor: { x: number; y: number };
} {
  if (type === 'register' || type === 'counter') {
    const pins: Record<string, { x: number; y: number }> = {
      d: { x: 0, y: 20 },
      clk: { x: 10, y: 40 },
      clr: { x: 20, y: 40 },
      q: { x: 40, y: 20 },
    };
    if (type === 'register') pins.en = { x: 0, y: 30 };
    else Object.assign(pins, { ld: { x: 0, y: 10 }, ct: { x: 0, y: 30 }, ud: { x: 10, y: 0 }, carry: { x: 40, y: 30 } });
    return { width: 40, height: 40, pins, anchor: { x: 40, y: 20 } };
  }
  if (type === 'shiftRegister') {
    const width = parallel ? Math.ceil((20 + 10 * len) / 20) * 20 : 40;
    const pins: Record<string, { x: number; y: number }> = {
      sh: { x: 0, y: 10 },
      in: { x: 0, y: 20 },
      clk: { x: 0, y: 30 },
      clr: { x: 10, y: 40 },
      out: { x: width, y: 20 },
    };
    if (parallel) {
      pins.ld = { x: 10, y: 0 };
      for (let i = 0; i < len; i++) {
        pins[`d${i}`] = { x: 20 + 10 * i, y: 0 };
        pins[`q${i}`] = { x: 20 + 10 * i, y: 40 };
      }
    }
    return { width, height: 40, pins, anchor: { x: 0, y: 20 } };
  }
  const two = type === 'flipFlopJK' || type === 'flipFlopSR';
  const [a, b] = flipFlopDataKeys(type);
  const pins: Record<string, { x: number; y: number }> = two
    ? { [a]: { x: 0, y: 10 }, [b]: { x: 0, y: 30 }, clk: { x: 0, y: 20 } }
    : { [a]: { x: 0, y: 30 }, clk: { x: 0, y: 10 } };
  Object.assign(pins, { q: { x: 40, y: 10 }, qn: { x: 40, y: 30 }, clr: { x: 30, y: 40 }, pre: { x: 10, y: 40 }, en: { x: 20, y: 40 } });
  return { width: 40, height: 40, pins, anchor: { x: 40, y: 10 } };
}

const MEM_PIN_LABELS: Record<string, string> = {
  d: 'D', t: 'T', j: 'J', k: 'K', s: 'S', r: 'R', clk: 'CLK', clr: 'CLR', pre: 'PRE', en: 'EN', q: 'Q', qn: "Q'",
  ld: 'LD', ct: 'CT', ud: 'UD', carry: 'C', sh: 'SH', in: 'IN', out: 'OUT',
};
/** Label of a memory part's pin (stage pins: D0.. / Q0..) */
export function memPinLabel(key: string): string {
  return MEM_PIN_LABELS[key] ?? key.toUpperCase();
}

/**
 * Default body and pins of a memory part with the defaults (register / counter 8 bits; shift register 1 bit,
 * 8 stages, parallel load)
 */
export function memDefaults(type: string): { width: number; height: number; inputs: PinDefinition[]; outputs: PinDefinition[] } {
  const isShift = type === 'shiftRegister';
  const w = type === 'register' || type === 'counter' ? 8 : 1;
  const len = isShift ? 8 : 1;
  const g = memGeometry(type, len, true);
  const keys = memPinKeys(type, len, true);
  const pin = (id: string, kind: 'input' | 'output'): PinDefinition => {
    const width = memPinWidth(type, id, w);
    return { id, name: memPinLabel(id), type: kind, relX: g.pins[id].x, relY: g.pins[id].y, ...(width > 1 ? { width } : {}) };
  };
  return { width: g.width, height: g.height, inputs: keys.inputs.map((k) => pin(k, 'input')), outputs: keys.outputs.map((k) => pin(k, 'output')) };
}

export function getMemConfig(comp: CircuitComponentInstance): MemConfig {
  const find = (key: string) => [...comp.inputs, ...comp.outputs].find((p) => memPinKey(comp, p) === key);
  if (comp.type === 'shiftRegister') {
    const parallel = comp.state.shiftParallel ?? true;
    const length = parallel
      ? Math.max(1, comp.outputs.length - 1)
      : Math.max(1, comp.state.shiftLength ?? comp.state.shiftStages?.length ?? 8);
    return { width: find('in')?.width ?? 1, length, parallel };
  }
  return { width: comp.type === 'register' || comp.type === 'counter' ? find('d')?.width ?? 1 : 1, length: 1, parallel: true };
}

export function memLayout(comp: CircuitComponentInstance) {
  const { length, parallel } = getMemConfig(comp);
  return memGeometry(comp.type, length, parallel);
}

/** Pin places of a memory part in the unrotated body, in comp.inputs / comp.outputs order */
export function memPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = memLayout(comp);
  const at = (p: CircuitPin) => g.pins[memPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/** A memory part with its pins on their places, turned by its rotation (what updatePinPositions gives) */
export function placeMemPins(comp: CircuitComponentInstance): CircuitComponentInstance {
  const pts = memPinPoints(comp);
  const g = memLayout(comp);
  const rot = comp.rotation || 0;
  const cx = g.width / 2;
  const cy = g.height / 2;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const turn = (at: { x: number; y: number }) => {
    if (rot === 0) return { x: Math.round(at.x / 10) * 10, y: Math.round(at.y / 10) * 10 };
    const dx = at.x - cx;
    const dy = at.y - cy;
    return { x: Math.round((cx + (dx * cos - dy * sin)) / 10) * 10, y: Math.round((cy + (dx * sin + dy * cos)) / 10) * 10 };
  };
  const place = (pin: CircuitPin, at: { x: number; y: number }) => {
    const p = turn(at);
    return { ...pin, x: comp.x + p.x, y: comp.y + p.y };
  };
  return { ...comp, inputs: comp.inputs.map((p, i) => place(p, pts.inputs[i])), outputs: comp.outputs.map((p, i) => place(p, pts.outputs[i])) };
}

/** A part's trigger, limited to what it supports (edge-only parts read a level setting as rising) */
export function getTrigger(comp: CircuitComponentInstance): TriggerMode {
  const t = comp.state.trigger ?? 'rising';
  if (!LEVEL_TRIGGER_TYPES.has(comp.type) && (t === 'high' || t === 'low')) return 'rising';
  return t;
}

/** The part acts on a clock edge (its trigger is rising or falling, not a level: a latch) */
const edgeTriggered = (comp: CircuitComponentInstance): boolean => {
  const t = getTrigger(comp);
  return t === 'rising' || t === 'falling';
};

/**
 * The roles of a memory part's inputs (stepFlipFlop, stepRegister): clear and preset act at any time; data, enable,
 * load, count and shift are read only when the clock acts; the counter's up/down reaches the carry at any time. The
 * flip-flops and the register flatten as edge parts when edge-triggered (their outputs are their stored bits)
 */
export function memEdge(type: string): PartEdge {
  if (type === 'counter') return edgeByKey({ d: 'sampled', clk: 'clock', clr: 'async', ld: 'sampled', ct: 'sampled', ud: 'level' });
  if (type === 'shiftRegister') return edgeByKey({ sh: 'sampled', in: 'sampled', clk: 'clock', clr: 'async', ld: 'sampled' }, (k) => (family(k, 'd') ? 'sampled' : undefined));
  if (type === 'register') return edgeByKey({ d: 'sampled', clk: 'clock', clr: 'async', en: 'sampled' }, undefined, edgeTriggered);
  const data = Object.fromEntries(flipFlopDataKeys(type).map((k) => [k, 'sampled' as const]));
  return edgeByKey({ ...data, clk: 'clock', clr: 'async', pre: 'async', en: 'sampled' }, undefined, edgeTriggered);
}

const memMask = (w: number): number => (w >= 32 ? 0xffffffff : 2 ** w - 1);

/** Counter's largest value (unset = all bits 1), kept within the width */
export function getCounterMax(comp: CircuitComponentInstance): number {
  const w = getMemConfig(comp).width;
  const m = comp.state.counterMax;
  return m === undefined ? memMask(w) : (m >>> 0) % 2 ** w;
}

// Stored value at a new width: extra high bits 0, cut ones dropped (width extension with 0)
export const fitBits = (bits: SignalValue[] | undefined, w: number): SignalValue[] =>
  Array.from({ length: w }, (_, i) => bits?.[i] ?? 0);

const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New data width / shift register length / parallel setting; pins keep their ids (and wires), widths follow
 * the data width. The stored value follows: bits cut or 0-extended; a counter growing wider
 * goes back to the full maximum, narrower keeps its maximum's low bits (CounterAttributes); a shift register
 * keeps the stages nearest its output (ShiftRegisterData.setDimensions). The pins are not placed: the caller
 * places them (updatePinPositions, placeMemPins or the attribute panel after an edit).
 */
export function configureMemPins(comp: CircuitComponentInstance, patch: Partial<MemConfig>): CircuitComponentInstance {
  const isShift = comp.type === 'shiftRegister';
  const wide = comp.type === 'register' || comp.type === 'counter' || isShift;
  const cur = comp.inputs.length ? getMemConfig(comp) : { width: isShift ? 1 : wide ? 8 : 1, length: isShift ? 8 : 1, parallel: true };
  const w = wide ? clampBitWidth(patch.width ?? cur.width) : 1;
  const len = isShift ? Math.max(1, Math.min(SHIFT_REGISTER_MAX_LENGTH, Math.round(patch.length ?? cur.length))) : 1;
  const parallel = isShift ? patch.parallel ?? cur.parallel : true;
  const keys = memPinKeys(comp.type, len, parallel);
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(memPinKey(comp, p), p);
  const pin = (key: string, type: 'input' | 'output'): CircuitPin => {
    const name = memPinLabel(key);
    return { ...pinWithWidth(old.get(key) ?? newPin(comp, key, name, type), memPinWidth(comp.type, key, w)), name };
  };
  const state = { ...comp.state };
  if (comp.type === 'register' || comp.type === 'counter') {
    if (state.seqBits) state.seqBits = fitBits(state.seqBits, w);
    if (comp.type === 'counter' && w !== cur.width && state.counterMax !== undefined) {
      if (w > cur.width) delete state.counterMax;
      else state.counterMax = (state.counterMax >>> 0) % 2 ** w;
    }
  }
  if (isShift) {
    const s = state.shiftStages ?? [];
    const oldLen = s.length;
    state.shiftStages = Array.from({ length: len }, (_, i) => {
      const from = oldLen - len + i; // aligned on the output end
      return fitBits(from >= 0 ? s[from] : undefined, w);
    });
    state.shiftParallel = parallel;
    state.shiftLength = len;
  }
  return {
    ...comp,
    inputs: keys.inputs.map((k) => pin(k, 'input')),
    outputs: keys.outputs.map((k) => pin(k, 'output')),
    state,
  };
}

/**
 * Whether the clock acts now; edges need a clean 0/1 step, the first evaluation
 * has no previous level. Records the level in comp.state[key].
 */
export function clockActs(comp: CircuitComponentInstance, clk: SignalValue, mode: TriggerMode, key: 'lastClk' | 'lastClkB' = 'lastClk'): boolean {
  const prev = comp.state[key] ?? clk;
  comp.state[key] = clk;
  if (mode === 'falling') return prev === 1 && clk === 0;
  if (mode === 'high') return clk === 1;
  if (mode === 'low') return clk === 0;
  return prev === 0 && clk === 1;
}
