// The 3D graphics chip on the compiled kernel: its simulate (index.tsx) on bit planes.
//
// As the RGB video (rgbVideo/kernel.ts), the part keeps a private copy of its state, written in the order simulate
// writes it (lastClk, then part), so that writeState can put it back key by key in that order. The run state is
// immutable (model.ts makes a new object for every change), so the copy needs no copy on write of its own, and the
// command processor is the engine's (g3dStep), so both keep exactly the same state.
//
// eval() says the state changed exactly when the engine sees it change: lastClk new or different, or a new part state.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { BIT_E, BIT_Z, readBit, widthMask, type BitCode, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { g3dPinKey, g3dStep } from './model';

const codeValue = (c: BitCode): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');

/**
 * simulate on the kernel. CMD and DATA are read at their pin's width (an unwired one reads 0, any undefined bit -1),
 * RST and WE at 1 bit (an unwired one reads nothing: no reset, WE counts as 1), CLK at 1 bit; a 1-bit read that meets a
 * wider net keeps the part on the engine, and so does a missing CLK pin.
 */
export function compileG3d(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const at = (key: string) => comp.inputs.findIndex((p) => g3dPinKey(comp, p) === key);
  let ok = true;
  const wordPin = (key: string): { net: number; mask: number } | null => {
    const i = at(key);
    const p = comp.inputs[i];
    if (!p || !io.connected[i]) return null;
    const w = p.width ?? 1;
    const net = w > 32 ? undefined : io.readAt(i, w);
    if (net === undefined) {
      ok = false;
      return null;
    }
    return { net, mask: widthMask(w) };
  };
  const levelPin = (key: string, always = false): number | null => {
    const i = at(key);
    if (i < 0 || (!always && !io.connected[i])) return null;
    const net = io.readAt(i, 1);
    if (net === undefined) {
      ok = false;
      return null;
    }
    return net;
  };
  const cmdPin = wordPin('cmd');
  const dataPin = wordPin('data');
  const clkNet = levelPin('clk', true);
  const rstNet = levelPin('rst');
  const weNet = levelPin('we');
  if (!ok || clkNet === null) return undefined;

  const value = (pin: { net: number; mask: number } | null): number => {
    if (!pin) return 0;
    if (pin.net < 0) return -1;
    const d = k.d[pin.net] & pin.mask;
    return d === pin.mask ? (k.v[pin.net] & pin.mask) >>> 0 : -1;
  };

  const st: Record<string, unknown> = { ...comp.state };
  const view = { state: st } as unknown as CircuitComponentInstance;
  let evaluated = false;
  return {
    eval(): boolean {
      evaluated = true;
      let changed = false;
      const clk = codeValue(readBit(k, clkNet));
      const prev = st.lastClk;
      if (!('lastClk' in st) || prev !== clk) changed = true;
      st.lastClk = clk;
      const tick = prev === undefined || (prev === 0 && clk === 1);
      const rst = rstNet !== null && readBit(k, rstNet) === 1;
      const we = weNet === null || readBit(k, weNet) === 1;
      const write = tick && we;
      const next = g3dStep(view, rst, write, write ? value(cmdPin) : -1, write ? value(dataPin) : -1);
      if (next !== st.part) {
        st.part = next;
        changed = true;
      }
      return changed;
    },
    writeState(state) {
      if (!evaluated) return;
      for (const key in state) delete state[key];
      Object.assign(state, st);
    },
  };
}
