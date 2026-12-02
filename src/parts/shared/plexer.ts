// Parametric plexers (Logisim std/plexers: Multiplexer, Demultiplexer, Decoder, PriorityEncoder): their settings,
// pins and layout (moved out of the engine in Aşama 7e-6). The .circ importer / exporter, the HDL generator and the
// circuit report read them through src/parts.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { clampBitWidth, pinWithWidth } from './widePin';

export type PlexerType = 'multiplexer' | 'demultiplexer' | 'decoder' | 'priorityEncoder';

export const PLEXER_TYPES: ReadonlySet<string> = new Set<PlexerType>(['multiplexer', 'demultiplexer', 'decoder', 'priorityEncoder']);

export const PLEXER_MAX_SELECT = 5;

/** Key of a pin inside its part ('in3', 'sel', 'out', ...): the pin id without the part id prefix */
export const plexerPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

export interface PlexerConfig {
  /** Select bits (priority encoder: output code bits); the part has 2^select data inputs / outputs */
  select: number;
  /** Data width (MUX / DEMUX; 1 for the others) */
  width: number;
  /** Has an enable input (always on a priority encoder) */
  enable: boolean;
}

export function getPlexerConfig(comp: CircuitComponentInstance): PlexerConfig {
  const find = (pins: CircuitPin[], key: string) => pins.find((p) => plexerPinKey(comp, p) === key);
  const selPin = comp.type === 'priorityEncoder' ? find(comp.outputs, 'out') : find(comp.inputs, 'sel');
  const dataPin = comp.type === 'multiplexer' ? find(comp.outputs, 'out') : comp.type === 'demultiplexer' ? find(comp.inputs, 'in') : undefined;
  return {
    select: selPin?.width ?? 1,
    width: dataPin?.width ?? 1,
    enable: comp.type === 'priorityEncoder' || !!find(comp.inputs, 'en'),
  };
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
 * Pins of a plexer in a fixed order the simulator relies on:
 *  - multiplexer:     inputs in0..in(n-1), sel, [en];  outputs out
 *  - demultiplexer:   inputs in, sel, [en];            outputs out0..out(n-1)
 *  - decoder:         inputs sel, [en];                outputs out0..out(n-1)
 *  - priority encoder: inputs in0..in(n-1), en (EN_IN); outputs out (code), eo (EN_OUT), gs
 * Pins keep their ids (and wires) when the settings change; pins that are no longer needed are dropped. The new pins
 * are not placed yet: the caller places them (updatePinPositions, or the attribute panel after an edit).
 */
export function configurePlexer(comp: CircuitComponentInstance, patch: Partial<PlexerConfig>): CircuitComponentInstance {
  const cur = getPlexerConfig(comp);
  const s = Math.max(1, Math.min(PLEXER_MAX_SELECT, Math.round(patch.select ?? cur.select)));
  const w = comp.type === 'multiplexer' || comp.type === 'demultiplexer' ? clampBitWidth(patch.width ?? cur.width) : 1;
  const en = comp.type === 'priorityEncoder' ? true : patch.enable ?? cur.enable;
  const n = 1 << s;
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(plexerPinKey(comp, p), p);
  const pin = (key: string, name: string, type: 'input' | 'output', width: number): CircuitPin => ({
    ...pinWithWidth(old.get(key) ?? newPin(comp, key, name, type), width),
    name,
  });
  const many = (prefix: string, type: 'input' | 'output', width: number) =>
    Array.from({ length: n }, (_, i) => pin(`${prefix}${i}`, String(i), type, width));
  let inputs: CircuitPin[];
  let outputs: CircuitPin[];
  const enPin = en ? [pin('en', comp.type === 'priorityEncoder' ? 'EI' : 'EN', 'input', 1)] : [];
  if (comp.type === 'multiplexer') {
    inputs = [...many('in', 'input', w), pin('sel', 'S', 'input', s), ...enPin];
    outputs = [pin('out', 'Y', 'output', w)];
  } else if (comp.type === 'demultiplexer') {
    inputs = [pin('in', 'D', 'input', w), pin('sel', 'S', 'input', s), ...enPin];
    outputs = many('out', 'output', w);
  } else if (comp.type === 'decoder') {
    inputs = [pin('sel', 'S', 'input', s), ...enPin];
    outputs = many('out', 'output', 1);
  } else {
    inputs = [...many('in', 'input', 1), ...enPin];
    outputs = [pin('out', 'Y', 'output', s), pin('eo', 'EO', 'output', 1), pin('gs', 'GS', 'output', 1)];
  }
  return { ...comp, inputs, outputs };
}

export interface PlexerLayout {
  width: number;
  height: number;
  pins: Record<string, { x: number; y: number }>;
  n: number;
  spacing: number;
}

/**
 * Unrotated layout of a plexer (facing east). Data pins sit 20px apart up to 8 of them, 10px apart for 16
 * and 32. MUX: data on the left, output in the middle of the right side; DEMUX the mirror image; decoder:
 * outputs on the right; select (and the enable next to it) on the bottom side, or the top with selectLoc
 * 'tr'. Priority encoder: inputs on the left, code output mid-right with GS below it, EN_IN on the bottom
 * and EN_OUT on the top (like Logisim).
 */
export function plexerLayout(comp: CircuitComponentInstance): PlexerLayout {
  const { select } = getPlexerConfig(comp);
  const n = 1 << select;
  const sp = n <= 8 ? 20 : 10;
  const height = sp === 20 ? 20 * n + 20 : 10 * n + 20;
  const mid = height / 2;
  // Like Logisim, whatever the facing: pins are numbered top to bottom / left to right, and the select
  // location means the bottom or left side ('bl') or the top or right side ('tr') on screen. This layout is
  // rotated with the part, so turned 90 / 180 degrees the numbering runs the other way locally, and turned
  // 180 / 270 the select side swaps
  const rot = comp.rotation || 0;
  const dataFlip = rot === 90 || rot === 180;
  const selFlip = rot === 180 || rot === 270;
  const row = (i: number) => (sp === 20 ? 20 : 10) + (dataFlip ? n - 1 - i : i) * sp;
  const edge = (comp.state.selectLoc === 'tr') !== selFlip ? 0 : height;
  const pins: Record<string, { x: number; y: number }> = {};
  let width = 60;
  if (comp.type === 'multiplexer') {
    for (let i = 0; i < n; i++) pins[`in${i}`] = { x: 0, y: row(i) };
    pins.sel = { x: 30, y: edge };
    pins.en = { x: 40, y: edge };
    pins.out = { x: 60, y: mid };
  } else if (comp.type === 'demultiplexer') {
    pins.in = { x: 0, y: mid };
    for (let i = 0; i < n; i++) pins[`out${i}`] = { x: 60, y: row(i) };
    pins.sel = { x: 30, y: edge };
    pins.en = { x: 20, y: edge };
  } else if (comp.type === 'decoder') {
    width = 40;
    for (let i = 0; i < n; i++) pins[`out${i}`] = { x: 40, y: row(i) };
    pins.sel = { x: 20, y: edge };
    pins.en = { x: 10, y: edge };
  } else {
    // EN_IN follows the last input, EN_OUT sits before the first one, GS just after the code output
    for (let i = 0; i < n; i++) pins[`in${i}`] = { x: 0, y: row(i) };
    pins.en = { x: 30, y: dataFlip ? 0 : height };
    pins.eo = { x: 30, y: dataFlip ? height : 0 };
    pins.out = { x: 60, y: mid };
    pins.gs = { x: 60, y: dataFlip ? mid - sp : mid + sp };
  }
  return { width, height, pins, n, spacing: sp };
}

/** Pin places of a plexer in its unrotated body, in pin order (PartDefinition.pinPoints) */
export function plexerPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const l = plexerLayout(comp);
  const at = (p: CircuitPin) => l.pins[plexerPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/** A new, unrotated plexer with its pins on their places (what updatePinPositions gives for facing east) */
export function placePlexerPins(comp: CircuitComponentInstance): CircuitComponentInstance {
  const pts = plexerPinPoints(comp);
  const place = (pin: CircuitPin, at: { x: number; y: number }) => ({ ...pin, x: comp.x + Math.round(at.x / 10) * 10, y: comp.y + Math.round(at.y / 10) * 10 });
  return { ...comp, inputs: comp.inputs.map((p, i) => place(p, pts.inputs[i])), outputs: comp.outputs.map((p, i) => place(p, pts.outputs[i])) };
}

/**
 * Plexers whose outputs can float: a floating disabled output (with an enable input; the priority encoder always has
 * one) or three-state unselected outputs (DEMUX / decoder)
 */
export const plexerFloats = (c: CircuitComponentInstance): boolean =>
  (c.state.plexDisabled === 'Z' && getPlexerConfig(c).enable) || ((c.type === 'demultiplexer' || c.type === 'decoder') && !!c.state.plexTristate);
