// Pass switch / two-way switch (Logisim-evolution std/io/extra Switch, TwoWaySwitch): what the two parts share.
// Moved out of circuitEngine, componentAttributes and hdlGenerator in Aşama 7e-3d. The lever's position is
// comp.state.switchClosed (closed / on the second side); a click moves it (CanvasActions.extraSwitch).
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { HdlContext, PartAttribute, PartTestBit, SimContext } from '../registry';
import { clampBitWidth } from './widePin';

export type TwoWayMode = '1in2out' | '2in1out';

export interface ExtraSwitchConfig {
  width: number;
  /** two-way switch only */
  mode: TwoWayMode;
}

export function getExtraSwitchConfig(comp: CircuitComponentInstance): ExtraSwitchConfig {
  return { width: comp.outputs[0]?.width ?? 1, mode: comp.state.twoWayMode ?? '1in2out' };
}

/** Two-way switch turned so that its unrotated pair order would put the first side lower / right on screen */
export const twoWayPairSwapped = (comp: CircuitComponentInstance): boolean => {
  const rot = comp.rotation || 0;
  return rot === 90 || rot === 180;
};

// A pin with a new width (no stale bits); width 1 is stored as no width
const pinWithWidth = (p: CircuitPin, w: number): CircuitPin => {
  const { bits: _bits, width: _width, ...rest } = p;
  return w > 1 ? { ...rest, width: w } : rest;
};

// A pin made for a new mode, at the part's origin until the pins are placed again
const newPin = (comp: CircuitComponentInstance, id: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name: id,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New width / mode of a pass or two-way switch. The two-way switch's pins follow evolution's port order: the
 * common end, then the pair (first, second side); in 1in2out the common end is the input 'in' and the pair the
 * outputs 'out0' / 'out1', in 2in1out the pair are the inputs 'in0' / 'in1' and the common end the output 'out'.
 * Pin ids are kept while the mode stays. New pins sit at the part's origin: place the pins again afterwards.
 */
export function configureExtraSwitch(comp: CircuitComponentInstance, patch: { width?: number; mode?: TwoWayMode }): CircuitComponentInstance {
  const cur = getExtraSwitchConfig(comp);
  const w = clampBitWidth(patch.width ?? cur.width);
  if (comp.type === 'passSwitch') {
    return {
      ...comp,
      inputs: [pinWithWidth(comp.inputs[0] ?? newPin(comp, 'in', 'input'), w)],
      outputs: [pinWithWidth(comp.outputs[0] ?? newPin(comp, 'out', 'output'), w)],
    };
  }
  const mode = patch.mode ?? cur.mode;
  const keep = mode === cur.mode && comp.state.twoWayMode !== undefined;
  const pin = (list: CircuitPin[], i: number, id: string, type: 'input' | 'output') => pinWithWidth((keep ? list[i] : undefined) ?? newPin(comp, id, type), w);
  return {
    ...comp,
    inputs: mode === '1in2out' ? [pin(comp.inputs, 0, 'in', 'input')] : [pin(comp.inputs, 0, 'in0', 'input'), pin(comp.inputs, 1, 'in1', 'input')],
    outputs: mode === '1in2out' ? [pin(comp.outputs, 0, 'out0', 'output'), pin(comp.outputs, 1, 'out1', 'output')] : [pin(comp.outputs, 0, 'out', 'output')],
    state: { ...comp.state, twoWayMode: mode },
  };
}

const WIDTH_OPTIONS = Array.from({ length: 32 }, (_, i) => ({ value: i + 1, label: String(i + 1) }));

/** The bit width row (texts from the part's attributes.extraSwitchWidth keys) */
export function extraSwitchWidthAttribute(): PartAttribute {
  return {
    key: 'extraSwitchWidth',
    kind: 'select',
    options: WIDTH_OPTIONS,
    get: (c) => getExtraSwitchConfig(c).width,
    set: (c, v) => (getExtraSwitchConfig(c).width === Number(v) ? null : { comp: configureExtraSwitch(c, { width: Number(v) }), stateOnly: true }),
  };
}

/**
 * Logisim-evolution Switch / TwoWaySwitch.propagate: a closed switch passes its input as it is, an open one (and the
 * two-way switch's side away from the lever) leaves its output floating. An input with nothing attached gives
 * evolution's Value.NIL, which drives nothing either
 */
export function simulateExtraSwitch(comp: CircuitComponentInstance, ctx: SimContext): void {
  const w = getExtraSwitchConfig(comp).width;
  const on = !!comp.state.switchClosed;
  const floating = () => new Array<SignalValue>(w).fill('Z');
  const pass = (i: number) => (comp.inputs[i] && ctx.isConnected(comp.inputs[i].id) ? ctx.readBits(i, w) : floating());
  if (comp.type === 'passSwitch') ctx.setBitsOut(0, on ? pass(0) : floating());
  else if (comp.inputs.length === 1) {
    ctx.setBitsOut(0, on ? floating() : pass(0));
    ctx.setBitsOut(1, on ? pass(0) : floating());
  } else ctx.setBitsOut(0, pass(on ? 1 : 0));
}

/** Texts the HDL body needs from the part (already translated) */
export interface ExtraSwitchHdlText {
  /** Comment line naming the lever signal */
  lever(lever: string): string;
  /** Note: inside an IC the lever is fixed where it is now */
  inIc(closed: boolean): string;
}

/**
 * The lever (1 = closed / second side) picks what each output gets: the input on its side or high impedance. On the
 * top level the lever is an input of the module (a board switch; evolution has no HDL for these parts), inside an IC
 * the lever's current position (an IC has no pins of its own for it). An input with nothing attached drives nothing
 * in the simulator either.
 */
export function extraSwitchHdl(comp: CircuitComponentInstance, ctx: HdlContext, text: ExtraSwitchHdlText): void {
  const closed = !!comp.state.switchClosed;
  let lever = ctx.topPort(comp.label ? `sw_${comp.label}` : 'sw', 'in', 1);
  if (lever === null) {
    lever = closed ? ctx.one : ctx.zero;
    ctx.warn(text.inIc(closed));
  }
  const zW = ctx.highZ(getExtraSwitchConfig(comp).width);
  const data = (i: number) => (ctx.attached(i) ? ctx.input(i) : zW);
  ctx.comment(text.lever(lever));
  if (comp.type === 'passSwitch') ctx.assign(0, ctx.mux(lever, data(0), zW));
  else if (comp.inputs.length === 1) {
    if (comp.outputs[0]) ctx.assign(0, ctx.mux(lever, zW, data(0)));
    if (comp.outputs[1]) ctx.assign(1, ctx.mux(lever, data(0), zW));
  } else ctx.assign(0, ctx.mux(lever, data(1), data(0)));
}

/** HDL testbench: the lever is held where it is on the canvas (a test vector cannot move it) */
export const extraSwitchHeld = (comp: CircuitComponentInstance): PartTestBit[] => [comp.state.switchClosed ? 1 : 0];

/** java.awt.Color.darker (each channel times 0.7) of a '#rrggbb' colour */
export const darkerColor = (hex: string): string => {
  const n = parseInt(hex.slice(1), 16);
  const ch = (shift: number) => Math.floor(((n >> shift) & 255) * 0.7).toString(16).padStart(2, '0');
  return `#${ch(16)}${ch(8)}${ch(0)}`;
};
