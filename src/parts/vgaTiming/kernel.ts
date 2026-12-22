// The VGA timing generator on the compiled kernel: its simulate (index.tsx) on bit planes.
//
// As the 3D graphics chip (graphics3d/kernel.ts), the part keeps a private copy of its state, written in the order
// simulate writes it (lastClk, then part), and the counters step through the engine's own genStep, so both keep
// exactly the same state. eval() says the state changed exactly when the engine sees it change: lastClk new or
// different, or new counters.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { BIT_E, BIT_Z, readBit, widthMask, type BitCode, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { genCounters, genOutputs, genPinKey, genStep, genTiming, getGenConfig } from './model';

const codeValue = (c: BitCode): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');

/**
 * simulate on the kernel. CLK is read at 1 bit, RST at 1 bit when it is wired (an unwired RST never resets); a 1-bit
 * read that meets a wider net keeps the part on the engine, and so does a missing CLK pin.
 */
export function compileGen(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const at = (key: string) => comp.inputs.findIndex((p) => genPinKey(comp, p) === key);
  const clkAt = at('clk');
  const rstAt = at('rst');
  if (clkAt < 0) return undefined;
  const clkNet = io.readAt(clkAt, 1);
  const rstNet = rstAt >= 0 && io.connected[rstAt] ? io.readAt(rstAt, 1) : null;
  if (clkNet === undefined || rstNet === undefined) return undefined;

  const slot = (key: string): number => {
    const o = comp.outputs.findIndex((p) => genPinKey(comp, p) === key);
    return o < 0 ? -1 : io.outSlot[o];
  };
  const slots = { hs: slot('hs'), vs: slot('vs'), de: slot('de'), x: slot('x'), y: slot('y'), fs: slot('fs') };
  const maskOf = (key: string) => widthMask(comp.outputs.find((p) => genPinKey(comp, p) === key)?.width ?? 1);
  const xMask = maskOf('x');
  const yMask = maskOf('y');
  const t = genTiming(getGenConfig(comp));

  const st: Record<string, unknown> = { ...comp.state };
  const view = { state: st } as unknown as CircuitComponentInstance;
  let evaluated = false;
  const put = (s: number, mask: number, v: number) => {
    if (s >= 0) k.out(s, mask, v & mask, 0, 0);
  };
  return {
    // RST is read only on a clock edge
    quiet: rstAt >= 0 ? [rstAt] : undefined,
    eval(): boolean {
      evaluated = true;
      let changed = false;
      const clk = codeValue(readBit(k, clkNet));
      const prev = st.lastClk;
      if (!('lastClk' in st) || prev !== clk) changed = true;
      st.lastClk = clk;
      const edge = prev === 0 && clk === 1;
      const rst = rstNet !== null && readBit(k, rstNet) === 1;
      const next = genStep(view, edge, rst);
      if (next !== st.part) {
        st.part = next;
        changed = true;
      }
      const { x, y } = genCounters(view);
      const o = genOutputs(t, x, y);
      put(slots.hs, 1, o.hs);
      put(slots.vs, 1, o.vs);
      put(slots.de, 1, o.de);
      put(slots.x, xMask, x);
      put(slots.y, yMask, y);
      put(slots.fs, 1, o.fs);
      return changed;
    },
    writeState(state) {
      if (!evaluated) return;
      for (const key in state) delete state[key];
      Object.assign(state, st);
    },
  };
}
