// The Logisim-evolution std/io parts of Aşama 5a: joystick = Joystick, matrixKeypad = MatrixKeypad, portIo = PortIO,
// realTimeClock = RealTimeClock (the RGB LED of this set is a registry part of its own, src/parts/rgbLed). Their
// settings, pins and layout, shared by the parts (the joystick and the keypad moved into the registry in Aşama 7e-10a),
// the engine (port I/O, real-time clock), the .circ files and the IC appearance shapes.
//
// Drawn twice Logisim's size like the Aşama 3g parts; rotation 0 is evolution's default facing (east). Pin order and
// behaviour follow evolution 5.0.0's propagate().
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartAttrEdit } from '../registry';
import { pinWithWidth } from './widePin';

export interface Io5Config {
  /** Joystick output width, 2-5 */
  joyBits: number;
  keypadMode: 'raw' | 'pmod';
  keypadSize: 'normal' | 'large';
  /** Port I/O pins, 1-64 (evolution: one 64-bit bus; ours: pins 32-63 on a second 32-bit bus per direction) */
  portSize: number;
  portDir: 'input' | 'output' | 'inoutSingle' | 'inoutMulti';
  rtcType: 'ms' | 's';
  rtcSize: 'medium' | 'narrow';
}

export const PORT_IO_MAX = 64;
/** Pins on one Port I/O bus (our widest wire); pins 32-63 take the second bus (en1 / in1 / out1) */
export const PORT_IO_BUS = 32;
export const JOYSTICK_RANGE = 14;
/** Matrix keypad key labels, row-major (evolution KEY_LABELS_RAW / KEY_LABELS_PMOD_KYPD) */
export const KEYPAD_LABELS_RAW = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'];
export const KEYPAD_LABELS_PMOD = ['1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '0', 'F', 'E', 'D'];
/** Keys whose label is a setting in raw mode (A, B, C, D, *, #) and where they sit */
export const KEYPAD_CUSTOM_KEYS = [3, 7, 11, 15, 12, 14];
export const KEYPAD_DEFAULT_CUSTOM = ['A', 'B', 'C', 'D', '*', '#'];

export function defaultIo5Config(): Io5Config {
  return { joyBits: 4, keypadMode: 'raw', keypadSize: 'normal', portSize: 8, portDir: 'inoutSingle', rtcType: 'ms', rtcSize: 'medium' };
}

/** n rounded and kept within lo..hi */
export const io5Clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

export function getIo5Config(comp: CircuitComponentInstance): Io5Config {
  const d = defaultIo5Config();
  const st = comp.state;
  return {
    joyBits: io5Clamp(st.joyBits ?? d.joyBits, 2, 5),
    keypadMode: st.keypadMode ?? d.keypadMode,
    keypadSize: st.keypadSize ?? d.keypadSize,
    portSize: io5Clamp(st.portSize ?? d.portSize, 1, PORT_IO_MAX),
    portDir: st.portDir ?? d.portDir,
    rtcType: st.rtcType ?? d.rtcType,
    rtcSize: st.rtcSize ?? d.rtcSize,
  };
}

/** Key of a pin inside its part ('x', 'r0', 'en', ...): the pin id without the part id prefix */
export const io5PinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

function io5PinKeys(type: string, cfg: Io5Config): { inputs: string[]; outputs: string[] } {
  switch (type) {
    case 'joystick':
      return { inputs: [], outputs: ['x', 'y'] };
    case 'matrixKeypad':
      return { inputs: ['r0', 'r1', 'r2', 'r3'], outputs: ['c0', 'c1', 'c2', 'c3'] };
    case 'portIo': {
      const two = cfg.portSize > PORT_IO_BUS;
      const outs = two ? ['out', 'out1'] : ['out'];
      if (cfg.portDir === 'input') return { inputs: [], outputs: outs };
      if (cfg.portDir === 'output') return { inputs: two ? ['in', 'in1'] : ['in'], outputs: [] };
      if (!two) return { inputs: ['en', 'in'], outputs: outs };
      return { inputs: cfg.portDir === 'inoutMulti' ? ['en', 'in', 'en1', 'in1'] : ['en', 'in', 'in1'], outputs: outs };
    }
    case 'realTimeClock':
      return { inputs: [], outputs: ['out', 'hi'] };
    default:
      return { inputs: [], outputs: [] };
  }
}

function io5PinWidth(type: string, key: string, cfg: Io5Config): number {
  if (type === 'joystick') return cfg.joyBits;
  if (type === 'portIo') {
    if (key === 'en' && cfg.portDir === 'inoutSingle') return 1;
    const w0 = Math.min(cfg.portSize, PORT_IO_BUS);
    return key.endsWith('1') ? cfg.portSize - w0 : w0;
  }
  if (type === 'realTimeClock') return 32;
  return 1;
}

function io5PinLabel(type: string, key: string): string {
  if (type === 'matrixKeypad') return `${key[0].toUpperCase()}${Number(key.slice(1)) + 1}`;
  if (type === 'realTimeClock') return key === 'hi' ? 'T[63:32]' : 'T[31:0]';
  return key.toUpperCase();
}

/** Body size and pin points (unrotated, relative to the top-left corner) of an Aşama 5a part */
export function io5Geometry(type: string, cfg: Io5Config): { width: number; height: number; pins: Record<string, { x: number; y: number }> } {
  switch (type) {
    case 'joystick':
      // evolution facing east: 30 x 30 body, X and Y 10px apart on the right side
      return { width: 60, height: 60, pins: { x: { x: 60, y: 20 }, y: { x: 60, y: 40 } } };
    case 'matrixKeypad': {
      // evolution: row inputs along the bottom, column outputs down the right side, both from the top-left corner
      const s = cfg.keypadSize === 'large' ? 240 : 120;
      const pins: Record<string, { x: number; y: number }> = {};
      for (let i = 0; i < 4; i++) {
        pins[`r${i}`] = { x: 20 * (i + 1), y: s };
        pins[`c${i}`] = { x: s, y: 20 * (i + 1) };
      }
      return { width: s, height: s, pins };
    }
    case 'portIo': {
      // evolution facing east: (10 + ceil(n / 2) * 10) x 50 for n >= 8 pins; enable on the left side at 10, the
      // bus pins along the top edge from 10 on (input-only / output-only: the one bus at 10). Over 32 pins the second
      // bus (pins 32-63) comes after the first one's pins on the top edge (its enable on the left side below EN), so
      // the first bus never moves when the pin count changes
      const n = Math.max(cfg.portSize, 8);
      const two = cfg.portSize > PORT_IO_BUS;
      const width = 2 * (10 + Math.floor((n + 1) / 2) * 10);
      const pins: Record<string, { x: number; y: number }> =
        cfg.portDir === 'input'
          ? { out: { x: 20, y: 0 }, ...(two ? { out1: { x: 40, y: 0 } } : {}) }
          : cfg.portDir === 'output'
            ? { in: { x: 20, y: 0 }, ...(two ? { in1: { x: 40, y: 0 } } : {}) }
            : {
                en: { x: 0, y: 20 },
                in: { x: 20, y: 0 },
                out: { x: 40, y: 0 },
                ...(two ? { in1: { x: 60, y: 0 }, out1: { x: 80, y: 0 } } : {}),
                ...(two && cfg.portDir === 'inoutMulti' ? { en1: { x: 0, y: 40 } } : {}),
              };
      return { width, height: 100, pins };
    }
    case 'realTimeClock': {
      // evolution's default facing east: the 64-bit output on the right side, body 40 x 40 (medium) or 20 x 20 (narrow).
      // Our widest wire is 32 bits: the low half stays where evolution's one output is, the high half one step below
      const s = cfg.rtcSize === 'narrow' ? 40 : 80;
      return { width: s, height: s, pins: { out: { x: s, y: s / 2 }, hi: { x: s, y: s / 2 + 20 } } };
    }
    default:
      return { width: 40, height: 40, pins: {} };
  }
}

type DefaultPin = { id: string; name: string; type: 'input' | 'output'; relX: number; relY: number; width?: number };

/** The default pins of an Aşama 5a part (its catalog entry) */
export function defaultIo5Pins(type: string): { inputs: DefaultPin[]; outputs: DefaultPin[] } {
  const cfg = defaultIo5Config();
  const g = io5Geometry(type, cfg);
  const keys = io5PinKeys(type, cfg);
  const pin = (id: string, kind: 'input' | 'output'): DefaultPin => {
    const width = io5PinWidth(type, id, cfg);
    return { id, name: io5PinLabel(type, id), type: kind, relX: g.pins[id].x, relY: g.pins[id].y, ...(width > 1 ? { width } : {}) };
  };
  return { inputs: keys.inputs.map((k) => pin(k, 'input')), outputs: keys.outputs.map((k) => pin(k, 'output')) };
}

/** Body size of an Aşama 5a part */
export function io5Size(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = io5Geometry(comp.type, getIo5Config(comp));
  return { width: g.width, height: g.height };
}

/** Pin points of an Aşama 5a part, unrotated: each pin by its key */
export function io5PinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = io5Geometry(comp.type, getIo5Config(comp));
  const at = (p: CircuitPin) => g.pins[io5PinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New settings of an Aşama 5a part; pins keep their ids (and wires), widths follow the settings. Port I/O pins
 * that still exist keep the level the user gave them. The pins are not placed: the caller places them
 * (updatePinPositions, or the attribute panel after an edit).
 */
export function configureIo5Pins(comp: CircuitComponentInstance, patch: Partial<Io5Config>): CircuitComponentInstance {
  const cfg: Io5Config = { ...getIo5Config(comp), ...patch };
  cfg.joyBits = io5Clamp(cfg.joyBits, 2, 5);
  cfg.portSize = io5Clamp(cfg.portSize, 1, PORT_IO_MAX);
  const state = { ...comp.state };
  if (comp.type === 'joystick') state.joyBits = cfg.joyBits;
  else if (comp.type === 'matrixKeypad') {
    state.keypadMode = cfg.keypadMode;
    state.keypadSize = cfg.keypadSize;
  } else if (comp.type === 'portIo') {
    const mask = cfg.portSize >= 32 ? 0xffffffff : 2 ** cfg.portSize - 1;
    const maskHi = cfg.portSize <= 32 ? 0 : cfg.portSize >= 64 ? 0xffffffff : 2 ** (cfg.portSize - 32) - 1;
    state.portSize = cfg.portSize;
    state.portDir = cfg.portDir;
    state.portPokeKnown = ((state.portPokeKnown ?? 0) & mask) >>> 0;
    state.portPokeVal = ((state.portPokeVal ?? 0) & mask) >>> 0;
    state.portPokeKnownHi = ((state.portPokeKnownHi ?? 0) & maskHi) >>> 0 || undefined;
    state.portPokeValHi = ((state.portPokeValHi ?? 0) & maskHi) >>> 0 || undefined;
  } else if (comp.type === 'realTimeClock') {
    state.rtcType = cfg.rtcType;
    state.rtcSize = cfg.rtcSize;
  }
  const keys = io5PinKeys(comp.type, cfg);
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(io5PinKey(comp, p), p);
  const pin = (key: string, type: 'input' | 'output'): CircuitPin => {
    const name = io5PinLabel(comp.type, key);
    const prev = old.get(key);
    const fresh = newPin(comp, key, name, type);
    const base = prev && prev.type === type ? prev : type === 'output' ? { ...fresh, value: 'Z' as SignalValue } : fresh;
    return { ...pinWithWidth(base, io5PinWidth(comp.type, key, cfg)), name };
  };
  return {
    ...comp,
    inputs: keys.inputs.map((k) => pin(k, 'input')),
    outputs: keys.outputs.map((k) => pin(k, 'output')),
    state,
  };
}

/**
 * An attribute edit of an Aşama 5a part: like the Aşama 3g parts the top-left corner stays, pins that go away leave
 * their wires as open ends (named null), the other pins keep their ids and their wires follow them
 */
export function reconfigureIo5(c: CircuitComponentInstance, patch: Partial<Io5Config>): PartAttrEdit | null {
  const cur = getIo5Config(c);
  if ((Object.keys(patch) as (keyof Io5Config)[]).every((k) => cur[k] === patch[k])) return null;
  const next = configureIo5Pins(c, patch);
  const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
  const remap = new Map<string, string | null>();
  for (const p of [...c.outputs, ...c.inputs]) remap.set(`${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`, kept.has(p.id) ? p.id : null);
  return { comp: next, remap };
}
