// The VGA text controller on the compiled kernel: its simulate (index.tsx) on bit planes.
//
// As the RGB video (rgbVideo/kernel.ts) the part keeps a private copy of its state, in the order simulate writes it
// (lastClk, then memPages when a write first makes them, then part), with the cell pages copied by the part itself
// before it first writes them (again after writeState handed them out). The writes and the pixel pipeline are the
// engine's own (textEdge, textPixel), so both keep the same state and drive the same colours.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { BIT_E, BIT_Z, readBit, widthMask, type BitCode, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { MEM_PAGE_SIZE } from '../shared/ram';
import { cellOf, getTextConfig, textChannels, textEdge, textLayout, textPartState, textPinKey, textPixel, textRegsOf, type TextMemory } from './model';

const codeValue = (c: BitCode): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');

/**
 * simulate on the kernel. CLK, WE and RS at 1 bit (an unwired WE / RS reads 0), ADDR / DATA / PX / PY at their width
 * (unwired: 0, an undefined bit: -1); a read that meets a net of another width keeps the part on the engine.
 */
export function compileText(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const cfg = getTextConfig(comp);
  const l = textLayout(cfg);
  const at = (key: string) => comp.inputs.findIndex((p) => textPinKey(comp, p) === key);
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
  const wePin = pinNet('we');
  const rsPin = pinNet('rs');
  const addrPin = pinNet('addr');
  const dataPin = pinNet('data');
  const pxPin = pinNet('px');
  const pyPin = pinNet('py');
  if (!ok || !clkPin) return undefined;
  const isOne = (p: { net: number } | null) => p !== null && readBit(k, p.net) === 1;
  const word = (p: { net: number; mask: number } | null): number => {
    if (!p) return 0;
    if (p.net < 0) return -1;
    const d = k.d[p.net] & p.mask;
    return d === p.mask ? (k.v[p.net] & p.mask) >>> 0 : -1;
  };
  const slots = comp.outputs.map((p) => ({ key: textPinKey(comp, p), slot: io.outSlot[comp.outputs.indexOf(p)], mask: widthMask(p.width ?? 1) }));

  // ---- The private state and the cells' copy on write
  const st: Record<string, unknown> = { ...comp.state };
  let pages = st.memPages as Record<string, number[]> | undefined;
  let dictOwned = false;
  const owned = new Set<number[]>();
  let wrote = false;
  const mem: TextMemory = {
    read: (i) => cellOf(pages, i),
    write(i, w) {
      const key = String(Math.floor(i / MEM_PAGE_SIZE));
      const pos = i % MEM_PAGE_SIZE;
      if ((pages?.[key]?.[pos] ?? 0) === w) return;
      if (!dictOwned) {
        pages = { ...(pages ?? {}) };
        dictOwned = true;
        st.memPages = pages;
      }
      let page = pages![key];
      if (!page || !owned.has(page)) {
        page = page ? page.slice() : new Array<number>(MEM_PAGE_SIZE).fill(0);
        owned.add(page);
        pages![key] = page;
      }
      page[pos] = w;
      wrote = true;
    },
  };
  let regs = textRegsOf(comp);

  let evaluated = false;
  return {
    // the bus is read only on a clock edge
    quiet: [wePin, rsPin, addrPin, dataPin].flatMap((p) => (p ? [p.i] : [])),
    eval(): boolean {
      evaluated = true;
      let changed = false;
      const clk = codeValue(readBit(k, clkPin.net));
      const prev = st.lastClk;
      if (!('lastClk' in st) || prev !== clk) changed = true;
      st.lastClk = clk;
      const px = word(pxPin);
      const py = word(pyPin);
      if (prev === 0 && clk === 1) {
        wrote = false;
        const next = textEdge(l, regs, isOne(wePin), isOne(rsPin), word(addrPin), word(dataPin), py, mem);
        if (wrote) changed = true;
        if (next !== regs) {
          regs = next;
          st.part = textPartState(cfg, regs);
          changed = true;
        }
      }
      const ch = textChannels(textPixel(l, regs, mem.read, px, py), cfg.bits);
      for (const s of slots) {
        const v = s.key === 'r' ? ch[0] : s.key === 'g' ? ch[1] : s.key === 'b' ? ch[2] : 0;
        if (s.slot >= 0) k.out(s.slot, s.mask, v & s.mask, 0, 0);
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
