// Transistor / transmission gate (Logisim std/wiring Transistor, TransmissionGate): what the two parts share. Moved out
// of circuitEngine, componentAttributes, hdlGenerator and LogisimSimulator in Aşama 7e-4b. Input 0 is the source,
// input 1 the gate (the P gate of a transmission gate, whose input 2 is the N gate on the opposite side); the output
// is the drain. The source and the drain take the gate width (the engine's GATE_WIDTH_TYPES / setGateWidth, shared
// with the logic gates), the gates stay 1 bit.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { HdlContext, PartAttribute, SimContext } from '../registry';

/** Bits of the source and the drain */
export const transistorWidth = (comp: CircuitComponentInstance): number => comp.outputs[0]?.width ?? 1;

/**
 * Is the gate (P gate) on the top side of the unrotated body? Like Logisim's 'selloc' the gate location names a
 * side of the screen: 'tr' = top when the part faces east / west, right when it faces north / south. The layout
 * turns with the part, so facing west / north the local side is the other one.
 */
export const transistorGateOnTop = (comp: CircuitComponentInstance): boolean => {
  const rot = comp.rotation || 0;
  return ((comp.state.selectLoc ?? 'tr') === 'tr') !== (rot === 180 || rot === 270);
};

/** Source on the left, drain on the right, the gate (P gate) above / below the middle, the N gate opposite it */
export function transistorPinPoints(comp: CircuitComponentInstance) {
  const top = transistorGateOnTop(comp);
  return {
    inputs: comp.inputs.map((_, i) => (i === 0 ? { x: 0, y: 20 } : { x: 20, y: top === (i === 1) ? 0 : 40 })),
    outputs: comp.outputs.map(() => ({ x: 40, y: 20 })),
  };
}

/**
 * A new part: the gate on the top / right side (evolution's default) and, like a logic gate, its output powering
 * up unknown (X) until the first step drives it. A new part is not turned, so its pins are already in place.
 */
export function createTransistor(comp: CircuitComponentInstance, patch: Partial<CircuitComponentInstance['state']> = {}): CircuitComponentInstance {
  return {
    ...comp,
    outputs: comp.outputs.map((p) => ({ ...p, value: 'X' as SignalValue })),
    state: { ...comp.state, selectLoc: 'tr', ...patch },
  };
}

const isLevel = (v: SignalValue) => v === 0 || v === 1;

/**
 * Logisim-evolution Transistor / TransmissionGate.computeOutput. Conducting (P: gate 0, N: gate 1; the pair: P gate 0
 * and N gate 1) the source passes bit by bit, but a single transistor leaves the level it passes badly floating: P a
 * 0, N a 1 (Logisim 2.7.1 passes every level). Blocking (the pair: P gate 1 and N gate 0) the drain floats. A gate
 * that is no level (the pair: also both gates alike) makes every driven source bit E and leaves the undriven ones
 * floating.
 */
export function simulateTransistor(comp: CircuitComponentInstance, ctx: SimContext): void {
  const w = transistorWidth(comp);
  const src = ctx.readBits(0, w);
  const g0 = ctx.readBits(1, 1)[0];
  let state: 'on' | 'off' | 'bad';
  let weak: SignalValue | null = null;
  if (comp.type === 'transistor') {
    const onLevel = comp.state.transistorType === 'n' ? 1 : 0;
    state = !isLevel(g0) ? 'bad' : g0 === onLevel ? 'on' : 'off';
    weak = onLevel;
  } else {
    const g1 = ctx.readBits(2, 1)[0];
    state = !isLevel(g0) || !isLevel(g1) || g0 === g1 ? 'bad' : g0 === 0 ? 'on' : 'off';
  }
  ctx.setBitsOut(
    0,
    state === 'off'
      ? new Array<SignalValue>(w).fill('Z')
      : state === 'on'
        ? src.map((v) => (v === weak ? 'Z' : v))
        : src.map((v) => (v === 'X' ? 'X' : 'E'))
  );
}

/**
 * A single transistor is a three-state driver of one level: P drives 1 while its gate is 0 and the source is 1, N
 * drives 0 while its gate is 1 and the source is 0; otherwise the drain floats (bit by bit on a vector). `comment` is
 * the note about the undefined gate (already translated).
 */
export function transistorHdl(comp: CircuitComponentInstance, ctx: HdlContext, comment: string): void {
  const isN = comp.state.transistorType === 'n';
  const gate = ctx.input(1);
  ctx.comment(comment);
  const bit = (src: string) => ctx.mux(isN ? ctx.and([gate, ctx.not(src)]) : ctx.and([ctx.not(gate), src]), isN ? ctx.zero : ctx.one, ctx.highZ(1));
  const w = transistorWidth(comp);
  if (w > 1) {
    const v = ctx.named(ctx.input(0), w, 's');
    for (let b = 0; b < w; b++) ctx.assignBit(0, b, bit(ctx.index(v, b)));
  } else ctx.assign(0, bit(ctx.input(0)));
}

/** A transmission gate passes the source while the P gate is 0 and the N gate is 1, and floats otherwise */
export function transmissionGateHdl(comp: CircuitComponentInstance, ctx: HdlContext, comment: string): void {
  ctx.comment(comment);
  ctx.assign(0, ctx.mux(ctx.and([ctx.not(ctx.input(1)), ctx.input(2)]), ctx.input(0), ctx.highZ(transistorWidth(comp))));
}

/**
 * The gate location row (the part's texts under attributes.gateLoc). The source and the drain stay where they are;
 * wires on the gate pins follow them to the other side (the canvas places the pins again after the edit).
 */
export const gateLocAttribute: PartAttribute = {
  key: 'gateLoc',
  kind: 'buttons',
  options: [
    { value: 'bl', labelKey: 'attributes.gateLoc.options.bl' },
    { value: 'tr', labelKey: 'attributes.gateLoc.options.tr' },
  ],
  get: (c) => c.state.selectLoc ?? 'tr',
  set: (c, v) => {
    if ((c.state.selectLoc ?? 'tr') === v) return null;
    const remap = new Map<string, string | null>();
    for (const p of [...c.inputs, ...c.outputs]) remap.set(`${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`, p.id);
    return { comp: { ...c, state: { ...c.state, selectLoc: v as 'bl' | 'tr' } }, remap };
  },
};

/** Colour of the channel: the value the part puts out, as the canvas colours pin dots */
export const channelColor = (v: SignalValue): string =>
  v === 1 ? '#16a34a' : v === 'E' ? '#ef4444' : v === 'Z' || v === 'X' ? '#4f46e5' : '#64748b';
