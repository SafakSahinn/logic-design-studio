// The RGB video on the compiled kernel (v2.0 A-1c-5b): its simulate (index.tsx) on bit planes.
//
// As the RAM (shared/ramKernel.ts), the part keeps a private copy of its state, written in the order simulate writes
// it (videoX, videoY, videoData, lastClk, lastFr, videoPages, videoShown), so that writeState can put it back key by key in that order.
// The pixels stay in the videoPages dict of fixed-size pages, copied by the part itself before it first writes them
// (its own copy on write, apart from pages.ts's epochs, which the kernel does not release): once writeState has
// handed them out (the runner's copies share them), they are copied again before the next write.
//
// eval() says the state changed exactly when the engine sees it change (stateChanged in circuitEngine.ts): videoX,
// videoY, videoData or lastClk new or different, a pixel written (only when its colour differs: videoWrite skips the
// same colour), or a reset that sets videoPages to undefined where it was a dict or was missing. With the frame latch,
// lastFr new or different, and videoShown set to another dict (or null) than it held: the latch shares the pages
// dict, which is handed out then (the next write copies it, as the engine's releasePages makes it do).
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { BIT_E, BIT_Z, readBit, widthMask, type BitCode, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { getVideoConfig, VIDEO_PAGE_SIZE, videoPinKey, videoRgb } from './model';

const codeValue = (c: BitCode): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');

/**
 * simulate on the kernel. X, Y and DATA are read at their pin's width (an unwired one reads 0, any undefined bit -1),
 * RST and WE at 1 bit (an unwired one reads nothing), CLK at 1 bit; a 1-bit read that meets a wider net keeps the part
 * on the engine, and so does a missing CLK pin or a pin wider than 32 bits.
 */
export function compileVideo(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const cfg = getVideoConfig(comp);
  const at = (key: string) => comp.inputs.findIndex((p) => videoPinKey(comp, p) === key);
  let ok = true;
  /** A word pin: its net and mask, or null when it reads 0 (missing or unwired) */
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
  /** A level pin: its net, or null when it reads nothing (missing or unwired) */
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
  const xPin = wordPin('x');
  const yPin = wordPin('y');
  const dataPin = wordPin('data');
  const clkNet = levelPin('clk', true);
  const rstNet = levelPin('rst');
  const weNet = levelPin('we');
  const frNet = cfg.frame ? levelPin('fr', true) : null;
  if (!ok || clkNet === null || (cfg.frame && frNet === null)) return undefined;

  const value = (pin: { net: number; mask: number } | null): number => {
    if (!pin) return 0;
    if (pin.net < 0) return -1;
    const d = k.d[pin.net] & pin.mask;
    return d === pin.mask ? (k.v[pin.net] & pin.mask) >>> 0 : -1;
  };
  const isOne = (net: number | null): boolean => net !== null && readBit(k, net) === 1;

  // ---- The private state, in the key order simulate gives it
  const st: Record<string, unknown> = { ...comp.state };
  let pages = st.videoPages as Record<string, number[]> | undefined;
  let dictOwned = false;
  const owned = new Set<number[]>();
  /** videoWrite: the pixel only when its colour differs; whether it wrote */
  const write = (i: number, rgb: number): boolean => {
    const key = String(Math.floor(i / VIDEO_PAGE_SIZE));
    const pos = i % VIDEO_PAGE_SIZE;
    if ((pages?.[key]?.[pos] ?? 0) === rgb) return false;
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
    page[pos] = rgb;
    return true;
  };
  /** videoPages = undefined; whether the engine sees a change (a key added, or a dict gone) */
  const blacken = (): boolean => {
    const changed = !('videoPages' in st) || st.videoPages !== undefined;
    st.videoPages = undefined;
    pages = undefined;
    dictOwned = false;
    owned.clear();
    return changed;
  };
  /** Sets a field to a number or level; whether it changed (a new key counts) */
  const set = (key: string, x: unknown): boolean => {
    const changed = !(key in st) || st[key] !== x;
    st[key] = x;
    return changed;
  };

  let evaluated = false;
  return {
    eval(): boolean {
      evaluated = true;
      const x = value(xPin);
      const y = value(yPin);
      const data = value(dataPin);
      // simulate writes these three only when they differ (a missing key is undefined, which no number is)
      let changed = false;
      if (st.videoX !== x) changed = set('videoX', x) || changed;
      if (st.videoY !== y) changed = set('videoY', y) || changed;
      if (st.videoData !== data) changed = set('videoData', data) || changed;
      const clk = codeValue(readBit(k, clkNet));
      const prev = st.lastClk;
      if (set('lastClk', clk)) changed = true;
      const tick = prev === undefined || (prev === 0 && clk === 1);
      let frEdge = false;
      if (frNet !== null) {
        const fr = codeValue(readBit(k, frNet));
        frEdge = st.lastFr === 0 && fr === 1;
        if (set('lastFr', fr)) changed = true;
      }
      const rst = isOne(rstNet);
      if (tick && isOne(weNet)) {
        if (x >= 0 && x < cfg.width && y >= 0 && y < cfg.height && write(y * cfg.width + x, videoRgb(cfg.color, data))) changed = true;
        if (cfg.reset === 'sync' && rst) {
          if (blacken()) changed = true;
          if (cfg.frame && set('videoShown', null)) changed = true;
        }
      }
      if (cfg.reset === 'async' && rst) {
        if (st.videoPages && blacken()) changed = true;
        if (cfg.frame && st.videoShown !== null && set('videoShown', null)) changed = true;
      }
      if (frEdge) {
        if (set('videoShown', pages ?? null)) changed = true;
        // the shown image shares the pages: the next write copies them
        dictOwned = false;
        owned.clear();
      }
      return changed;
    },
    writeState(state) {
      if (!evaluated) return;
      for (const key in state) delete state[key];
      Object.assign(state, st);
      // The pages handed out are shared now: the next write copies them again
      dictOwned = false;
      owned.clear();
    },
  };
}
