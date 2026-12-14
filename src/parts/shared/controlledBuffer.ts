// Controlled buffer / controlled inverter (Logisim Gates ControlledBuffer): what the two parts share. Moved out of
// circuitEngine, circuitAnalyzer, hdlGenerator and LogisimSimulator in Aşama 7e-5a. Input 0 is the data, input 1 the
// enable (below the body); the output is on the right. The data input and the output take the gate width (the engine's
// GATE_WIDTH_TYPES / setGateWidth, shared with the logic gates), the enable stays 1 bit.
import type { CircuitComponentInstance, PinDefinition } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { HdlContext, PartDefinition, SimContext } from '../registry';

/** Bits of the data input and the output */
export const controlledWidth = (comp: CircuitComponentInstance): number => comp.outputs[0]?.width ?? 1;

const isLevel = (v: SignalValue) => v === 0 || v === 1;
const not = (v: SignalValue): SignalValue => (isLevel(v) ? (v === 1 ? 0 : 1) : 'E');

/** Data on the left, the enable below the body, the output on the right (the output pin's name differs per part) */
export const controlledInputs = (): PinDefinition[] => [
  { id: 'inA', name: 'A', type: 'input', relX: 0, relY: 30 },
  { id: 'inEN', name: 'EN', type: 'input', relX: 40, relY: 50 },
];

/**
 * Logisim-evolution ControlledBuffer.propagate: enable 1 passes the data (inverted: undefined bits -> E), an error
 * enable is an error on every bit, and 0 or an x / open enable floats (evolution's default "gate undefined: ignore";
 * Logisim 2.7.1 gave E on an x / open enable too). The part remembers whether it floats (state.hiZ): while it does,
 * its output drives nothing on the net (net.released).
 */
function simulateControlled(comp: CircuitComponentInstance, ctx: SimContext, inverted: boolean): void {
  const w = controlledWidth(comp);
  const en = comp.inputs[1]?.value ?? 'Z';
  const isHiZ = en !== 1 && en !== 'E';
  comp.state.hiZ = isHiZ;
  const data = ctx.readBits(0, w);
  ctx.setBitsOut(
    0,
    isHiZ ? new Array<SignalValue>(w).fill('Z') : en === 1 ? (inverted ? data.map(not) : data) : new Array<SignalValue>(w).fill('E')
  );
}

/** The data (inverted) while the enable is 1, else high impedance */
function controlledHdl(comp: CircuitComponentInstance, ctx: HdlContext, inverted: boolean): void {
  // (the enable is read first: open inputs are noted in the order they are read)
  const en = ctx.input(1);
  const data = ctx.input(0);
  ctx.assign(0, ctx.mux(en, inverted ? ctx.not(data) : data, ctx.highZ(controlledWidth(comp))));
}

/** Formula "(EN ? A : Z)", the inverter's with A' */
function controlledExpr(inputs: string[], inverted: boolean): string {
  const a = inputs[0];
  return `(${inputs[1]} ? ${inverted ? (a.length === 1 ? `${a}'` : `(${a})'`) : a} : Z)`;
}

/**
 * Everything of a controlled buffer / inverter but its id, output pin, body and texts. `transistors` is its CMOS count
 * in the circuit report.
 */
export function controlledPart(inverted: boolean, transistors: number): Omit<PartDefinition, 'id' | 'outputs' | 'draw'> {
  return {
    category: 'gates',
    group: 'gates',
    width: 70,
    height: 48,
    inputs: controlledInputs(),
    // Like a logic gate, the output powers up unknown (X) until the first step drives it
    create: (comp) => ({ ...comp, outputs: comp.outputs.map((p) => ({ ...p, value: 'X' as SignalValue })) }),
    // (the bit width row comes from the gate width shared with the logic gates)
    pure: true,
    simulate: (comp, ctx) => simulateControlled(comp, ctx, inverted),
    net: { released: (comp) => !!comp.state.hiZ },
    hdl: (comp, ctx) => controlledHdl(comp, ctx, inverted),
    hdlIo: { canFloat: () => true },
    boolean: { expr: (_comp, _pin, inputs) => controlledExpr(inputs, inverted) },
    analysis: { role: 'gate', transistors: () => transistors },
  };
}
