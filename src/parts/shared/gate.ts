// What the logic gates of the registry share (Aşama 7e-5b: NOT and buffer; the multi-input gates follow in 7e-5c and
// still use the engine's copy of these rules until then). A gate's data pins and its output take the gate width (the
// engine's GATE_WIDTH_TYPES / setGateWidth); its "Output Value" attribute (state.outputMode, the engine's
// OUTPUT_MODE_TYPES row) makes it open collector (0Z: a 1 floats) or open emitter (Z1: a 0 floats).
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { HdlContext } from '../registry';

/** Bits of the gate's data pins and output */
export const gateWidth = (comp: CircuitComponentInstance): number => comp.outputs[0]?.width ?? 1;

/** NOT of one bit: an undefined bit (x, Z, E) gives E */
export const notBit = (v: SignalValue): SignalValue => (v === 0 ? 1 : v === 1 ? 0 : 'E');

/** The output mode applied to one output bit: 0Z floats a 1, Z1 floats a 0; x and E pass unchanged (Logisim pullOutput) */
export const gateOutput = (comp: CircuitComponentInstance, v: SignalValue): SignalValue =>
  (comp.state.outputMode === '0Z' && v === 1) || (comp.state.outputMode === 'Z1' && v === 0) ? 'Z' : v;

/** A gate's output powers up unknown (X) until the first step drives it, so feedback loops only settle once driven */
export const powerUpX = (comp: CircuitComponentInstance): CircuitComponentInstance => ({
  ...comp,
  outputs: comp.outputs.map((p) => ({ ...p, value: 'X' as SignalValue })),
});

/**
 * Drives the gate's output with the function `f` (as wide as the gate) under its output mode: open collector drives
 * only 0 (a 1 floats), open emitter only 1. On a vector every bit floats on its own.
 */
export function gateHdlAssign(comp: CircuitComponentInstance, ctx: HdlContext, f: string): void {
  const w = gateWidth(comp);
  const mode = comp.state.outputMode;
  if (w > 1 && mode && mode !== '01') {
    const v = ctx.named(f, w, 'f');
    for (let b = 0; b < w; b++) {
      const sel = ctx.index(v, b);
      ctx.assignBit(0, b, mode === '0Z' ? ctx.mux(sel, ctx.highZ(1), ctx.zero) : ctx.mux(sel, ctx.one, ctx.highZ(1)));
    }
    return;
  }
  ctx.assign(0, mode === '0Z' ? ctx.mux(f, ctx.highZ(1), ctx.zero) : mode === 'Z1' ? ctx.mux(f, ctx.one, ctx.highZ(1)) : f);
}
