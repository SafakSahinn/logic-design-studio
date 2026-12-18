// What the logic gates of the registry share (Aşama 7e-5b: NOT and buffer; 7e-5c: the multi-input gates). A gate's
// data pins and its output take the gate width (the engine's GATE_WIDTH_TYPES / setGateWidth, shared with the
// controlled buffers and the transistors); its "Output Value" attribute (state.outputMode, outputModeRow) makes it
// open collector (0Z: a 1 floats) or open emitter (Z1: a 0 floats). The gates' common texts (rows, chronogram, HDL
// note, report, drawing) live in ./locales/gate.*.json and are merged into each gate's namespace.
import i18n, { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { KernelValues } from '../../kernel/types';
import type { PartId } from '../ids';
import { partNamespace, type HdlContext, type PartAttribute } from '../registry';
import en from './locales/gate.en.json';
import tr from './locales/gate.tr.json';

/** Registers a gate's texts: its own (meta) on top of the texts all gates share */
export function registerGateTexts(id: PartId, own: { en: Record<string, unknown>; tr: Record<string, unknown> }): void {
  registerNamespace(partNamespace(id), { en: { ...en, ...own.en }, tr: { ...tr, ...own.tr } });
}

/** A gate's text in the UI language (shared keys such as "chrono.gate" included) */
export const gateText = (id: PartId, key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(id)}:${key}`, params);

/** The "Output Value" row (out attribute): normal, open collector, open emitter */
export const outputModeRow: PartAttribute = {
  key: 'outputMode',
  kind: 'buttons',
  options: (['01', '0Z', 'Z1'] as const).map((v) => ({ value: v, label: v === '01' ? '0/1' : v === '0Z' ? '0/Z' : 'Z/1', titleKey: `attributes.outputMode.options.${v}` })),
  get: (c) => c.state.outputMode ?? '01',
  set: (c, v) => ((c.state.outputMode ?? '01') === v ? null : { comp: { ...c, state: { ...c.state, outputMode: v as '01' | '0Z' | 'Z1' } }, stateOnly: true }),
};

/** Bits of the gate's data pins and output */
export const gateWidth = (comp: CircuitComponentInstance): number => comp.outputs[0]?.width ?? 1;

/** NOT of one bit: an undefined bit (x, Z, E) gives E */
export const notBit = (v: SignalValue): SignalValue => (v === 0 ? 1 : v === 1 ? 0 : 'E');

/** The output mode applied to one output bit: 0Z floats a 1, Z1 floats a 0; x and E pass unchanged */
export const gateOutput = (comp: CircuitComponentInstance, v: SignalValue): SignalValue =>
  (comp.state.outputMode === '0Z' && v === 1) || (comp.state.outputMode === 'Z1' && v === 0) ? 'Z' : v;

/**
 * The output mode on a value in kernel planes (gateOutput bit by bit): 0Z floats the 1 bits, Z1 the 0 bits, x and E
 * pass. Drives the output slot.
 */
export function gateOutKernel(comp: CircuitComponentInstance, k: KernelValues, slot: number, d: number, v: number, e: number): void {
  const mode = comp.state.outputMode;
  const z = mode === '0Z' ? d & v : mode === 'Z1' ? d & ~v : 0;
  k.out(slot, d & ~z, v & ~z, z, e);
}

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
