// The VGA monitor on the compiled kernel: its simulate (index.tsx) on bit planes.
//
// As the RGB video (rgbVideo/kernel.ts), the part keeps a private copy of its state in the order simulate writes it
// (lastClk, then videoPages when the first sample writes or clears the raster, then part), with the raster pages
// copied by the part itself before it first writes them; once writeState handed them out they are copied again. The
// sync processor is the engine's (monSample), so both keep exactly the same registers.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { BIT_E, BIT_Z, readBit, widthMask, type BitCode, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { VIDEO_PAGE_SIZE } from '../rgbVideo/model';
import { channel8, getMonConfig, monPartState, monPinKey, monRunOf, monSample, type MonRaster, type MonRun } from './model';

const codeValue = (c: BitCode): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');

/**
 * simulate on the kernel. CLK, HS and VS are read at 1 bit (an unwired HS / VS reads 0), R / G / B at the channel
 * width (an unwired one, or one with an undefined bit, reads 0); a read that meets a net of another width keeps the
 * part on the engine, and so does a missing CLK pin.
 */
export function compileMon(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const cfg = getMonConfig(comp);
  const at = (key: string) => comp.inputs.findIndex((p) => monPinKey(comp, p) === key);
  let ok = true;
  const pinNet = (key: string, always = false): { net: number; mask: number; i: number } | null => {
    const i = at(key);
    const p = comp.inputs[i];
    if (!p || (!always && !io.connected[i])) return null;
    const w = p.width ?? 1;
    const net = w > 32 ? undefined : io.readAt(i, w);
    if (net === undefined) {
      ok = false;
      return null;
    }
    return { net, mask: widthMask(w), i };
  };
  const clkPin = pinNet('clk', true);
  const hsPin = pinNet('hs');
  const vsPin = pinNet('vs');
  const rPin = pinNet('r');
  const gPin = pinNet('g');
  const bPin = pinNet('b');
  if (!ok || !clkPin) return undefined;
  const level = (p: { net: number } | null) => (p !== null && readBit(k, p.net) === 1 ? 1 : 0);
  const word = (p: { net: number; mask: number } | null): number => {
    if (!p || p.net < 0) return -1;
    const d = k.d[p.net] & p.mask;
    return d === p.mask ? (k.v[p.net] & p.mask) >>> 0 : -1;
  };

  // ---- The private state and the raster's copy on write
  const st: Record<string, unknown> = { ...comp.state };
  let pages = st.videoPages as Record<string, number[]> | undefined;
  let dictOwned = false;
  const owned = new Set<number[]>();
  let wrote = false;
  const raster: MonRaster = {
    write(i, value) {
      const key = String(Math.floor(i / VIDEO_PAGE_SIZE));
      const pos = i % VIDEO_PAGE_SIZE;
      if ((pages?.[key]?.[pos] ?? 0) === value) return;
      if (!dictOwned) {
        pages = { ...(pages ?? {}) };
        dictOwned = true;
        st.videoPages = pages;
      }
      let page = pages![key];
      if (!page || !owned.has(page)) {
        page = page ? page.slice() : new Array<number>(VIDEO_PAGE_SIZE).fill(0);
        owned.add(page);
        pages![key] = page;
      }
      page[pos] = value;
      wrote = true;
    },
    clear() {
      if (!st.videoPages) return;
      st.videoPages = undefined;
      pages = undefined;
      dictOwned = false;
      owned.clear();
      wrote = true;
    },
  };
  let run: MonRun | undefined = monRunOf(comp);

  let evaluated = false;
  return {
    // HS, VS and the colours are read only on a clock edge
    quiet: [hsPin, vsPin, rPin, gPin, bPin].flatMap((p) => (p ? [p.i] : [])),
    eval(): boolean {
      evaluated = true;
      let changed = false;
      const clk = codeValue(readBit(k, clkPin.net));
      const prev = st.lastClk;
      if (!('lastClk' in st) || prev !== clk) changed = true;
      st.lastClk = clk;
      if (prev === 0 && clk === 1) {
        wrote = false;
        const rgb = (channel8(word(rPin), cfg.bits) << 16) | (channel8(word(gPin), cfg.bits) << 8) | channel8(word(bPin), cfg.bits);
        const next = monSample(run, level(hsPin), level(vsPin), rgb, raster);
        if (wrote) changed = true;
        if (next !== run) {
          run = next;
          st.part = monPartState(cfg, run);
          changed = true;
        }
      }
      return changed;
    },
    writeState(state) {
      if (!evaluated) return;
      for (const key in state) delete state[key];
      Object.assign(state, st);
      dictOwned = false;
      owned.clear();
    },
  };
}
