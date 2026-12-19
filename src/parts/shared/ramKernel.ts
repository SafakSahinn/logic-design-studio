// The RAM, ROM and dual-port RAM on the compiled kernel (v2.0 A-1c-4): stepRam's rules (ram.ts) on bit planes.
//
// The part keeps a private copy of its state, written in the order stepRam writes it (memCurrent, lastClk, memPages,
// memOut and the port-1 fields), so that writeState can put it back key by key in that order. The stored words stay in
// the memPages dict of fixed-size pages, but the part copies the dict and a page itself before it first writes them
// (its own copy on write, apart from pages.ts's epochs, which the kernel does not release): once writeState has handed
// them out (the runner's copies share them), they are copied again before the next write. The data outputs are kept as
// planes; memOut is made from them only in writeState.
//
// eval() says the state changed exactly when the engine sees it change (stateChanged in circuitEngine.ts): a word
// written (even with the same value), a clear (a new memPages dict every time), memCurrent, lastClk or memOut new or
// different.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { BIT_E, BIT_X, BIT_Z, readBit, readInput, widthMask, type BitCode, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { getRamConfig, MEM_PAGE_SIZE, memMask, ramByteEnableCount, ramPinKeys } from './ram';

/** A value as bit planes (only the bits under the width count) */
interface Planes {
  d: number;
  v: number;
  z: number;
  e: number;
}

const CODES: readonly unknown[] = [0, 1, 'X', 'Z', 'E'];
const codeOf = (x: unknown): number => (x === 0 ? 0 : x === 1 ? 1 : x === 'Z' ? BIT_Z : x === 'E' ? BIT_E : BIT_X);
const codeValue = (c: number): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');
const samePlanes = (a: Planes, b: Planes): boolean => a.d === b.d && a.v === b.v && a.z === b.z && a.e === b.e;

/** A stored output (a SignalValue array of the data width) as planes */
function toPlanes(bits: readonly SignalValue[], w: number): Planes {
  const p = { d: 0, v: 0, z: 0, e: 0 };
  for (let i = 0; i < w; i++) {
    const b = bits[i];
    if (b === 0) p.d |= 1 << i;
    else if (b === 1) {
      p.d |= 1 << i;
      p.v |= 1 << i;
    } else if (b === 'Z') p.z |= 1 << i;
    else if (b === 'E') p.e |= 1 << i;
  }
  return p;
}

function toBits(p: Planes, w: number): SignalValue[] {
  const bits = new Array<SignalValue>(w);
  for (let i = 0; i < w; i++) bits[i] = (p.d >>> i) & 1 ? (((p.v >>> i) & 1) as 0 | 1) : (p.z >>> i) & 1 ? 'Z' : (p.e >>> i) & 1 ? 'E' : 'X';
  return bits;
}

/** An array of w value codes (as memOut holds them) */
const isBits = (x: unknown, w: number): x is SignalValue[] => Array.isArray(x) && x.length === w && x.every((b) => CODES.includes(b));

/**
 * stepRam on the kernel. Each input is read at its pin's width as readBits reads it; a 1-bit read that meets a wider
 * net keeps the part on the engine, and so does a state the kernel does not mirror field by field (a memOut, lastClk or
 * memCurrent of another shape). As stepRam: a missing pin's control bit reads x, its address or data reads 0.
 */
export function compileRam(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const type = comp.type;
  const dual = type === 'dualRam';
  const cfg = getRamConfig(comp);
  const w = cfg.dataWidth;
  const aw = cfg.addrWidth;
  if (w < 1 || w > 32) return undefined;
  const mask = widthMask(w);
  const amask = widthMask(aw);
  const keys = ramPinKeys(type, cfg).inputs;
  const nIn = comp.inputs.length;
  const nets: number[] = [];
  const pinW: number[] = [];
  for (let i = 0; i < nIn; i++) {
    pinW.push(comp.inputs[i].width ?? 1);
    const ni = io.readAt(i, pinW[i]);
    if (ni === undefined) return undefined;
    nets.push(ni);
  }
  const src = comp.state;
  const nPorts = dual ? 2 : 1;
  if (src.memOut !== undefined) {
    const mo = src.memOut as unknown;
    if (!Array.isArray(mo) || mo.length !== nPorts || !mo.every((b) => isBits(b, w))) return undefined;
  }
  for (const key of ['lastClk', 'lastClkB'] as const) if (src[key] !== undefined && !CODES.includes(src[key])) return undefined;
  for (const key of ['memCurrent', 'memCurrentB'] as const) if (src[key] !== undefined && typeof src[key] !== 'number') return undefined;

  const slots = io.outSlot;
  const buf = new Int32Array(3);
  const idx = (key: string): number => {
    const i = keys.indexOf(key);
    return i < nIn ? i : -1;
  };

  /** Control pin bit 0 (a missing pin reads x) */
  const one = (i: number): BitCode => (i < 0 ? BIT_X : readBit(k, nets[i]));
  /** A value pin fitted to the width of mask fm as fitBits does: bits past the pin (or a missing pin) are 0; e: any E bit */
  const read = (i: number, fm: number): Planes => {
    if (i < 0) return { d: fm, v: 0, z: 0, e: 0 };
    const pm = widthMask(Math.min(pinW[i], 32));
    readInput(k, nets[i], pm & fm, buf);
    return { d: buf[0] | (fm & ~pm), v: buf[1], z: 0, e: buf[2] };
  };
  /** A data word as stepRam stores it: its number when defined, else all ones */
  const word = (i: number): number => {
    const p = read(i, mask);
    return (p.d & mask) === mask ? (p.v & mask) >>> 0 : memMask(w);
  };
  const m = 2 ** w;
  /** numBits(n, w) as planes */
  const show = (n: number): Planes => ({ d: mask, v: (((n % m) + m) % m) | 0, z: 0, e: 0 });
  const fill = (code: number): Planes => ({ d: 0, v: 0, z: code === BIT_Z ? mask : 0, e: code === BIT_E ? mask : 0 });
  const ZERO = show(0);
  const FLOAT = fill(BIT_Z);
  const ERR = fill(BIT_E);

  // ---- The private state, in the key order stepRam gives it
  const st: Record<string, unknown> = { ...src };
  let pages = src.memPages as Record<string, number[]> | undefined;
  let dictOwned = false;
  const owned = new Set<number[]>();
  const memRead = (addr: number): number => (addr < 0 ? 0 : pages?.[Math.floor(addr / MEM_PAGE_SIZE)]?.[addr % MEM_PAGE_SIZE] ?? 0);
  const memWrite = (addr: number, value: number): void => {
    if (!dictOwned) {
      pages = { ...(pages ?? {}) };
      dictOwned = true;
      st.memPages = pages;
    }
    const key = String(Math.floor(addr / MEM_PAGE_SIZE));
    let page = pages![key];
    if (!page || !owned.has(page)) {
      page = page ? page.slice() : new Array<number>(MEM_PAGE_SIZE).fill(0);
      owned.add(page);
      pages![key] = page;
    }
    page[addr % MEM_PAGE_SIZE] = value;
  };
  const clear = (): void => {
    pages = {};
    dictOwned = true;
    owned.clear();
    st.memPages = pages;
  };

  // memOut as planes; exact: st.memOut holds them already (as an array of SignalValue arrays)
  const outs: Planes[] = [];
  for (let p = 0; p < nPorts; p++) {
    const mo = src.memOut as SignalValue[][] | undefined;
    outs.push(mo ? toPlanes(mo[p], w) : FLOAT);
  }
  let outExact = src.memOut !== undefined;
  let outWritten = false;
  /** finish(): the outputs become memOut; whether memOut changed */
  const finish = (next: Planes[]): boolean => {
    let changed = !outExact;
    for (let p = 0; p < nPorts; p++) {
      if (!samePlanes(outs[p], next[p])) changed = true;
      outs[p] = next[p];
      if (p < slots.length) k.out(slots[p], next[p].d, next[p].v, next[p].z, next[p].e);
    }
    if (!('memOut' in st)) st.memOut = null;
    outExact = true;
    if (changed) outWritten = true;
    return changed;
  };
  /** Sets a number field (memCurrent / memCurrentB); whether it changed */
  const setNum = (key: string, n: number): boolean => {
    const changed = st[key] !== n || !(key in st);
    st[key] = n;
    return changed;
  };
  /** clockActs on st[key]: whether the clock acts; `level` says whether the stored level changed */
  const trig = cfg.trigger;
  let level = false;
  const acts = (clk: BitCode, key: 'lastClk' | 'lastClkB'): boolean => {
    const had = key in st;
    const prev = had ? codeOf(st[key]) : clk;
    const v = codeValue(clk);
    level = !had || st[key] !== v;
    st[key] = v;
    if (trig === 'falling') return prev === 1 && clk === 0;
    if (trig === 'high') return clk === 1;
    if (trig === 'low') return clk === 0;
    return prev === 0 && clk === 1;
  };
  const async = trig === 'high' || trig === 'low';
  const sep = cfg.dataBus !== 'bidir';
  const ctrlFloat = !sep || cfg.dataBus === 'controlled';
  const asyncRead = async || !!src.ramAsyncRead;
  const war = src.ramReadBehavior === 'war';
  const nBE = ramByteEnableCount(cfg);
  const clrPin = cfg.clearPin ? idx('clr') : -1;
  const beIdx = Array.from({ length: 2 * nBE }, (_, i) => idx(`be${i}`));
  const beOne = (i: number): BitCode => one(beIdx[i]);
  /** The word after a write of din (stepRam's arithmetic): the bytes whose enable of this port is 1 */
  const mergeBE = (val: number, din: number, port: number): number => {
    if (nBE === 0) return din;
    for (let i = 0; i < nBE; i++) {
      if (beOne(port * nBE + i) !== 1) continue;
      const unit = 2 ** (8 * i);
      const byteOf = (n: number) => Math.floor(n / unit) % 256;
      val += (byteOf(din) - byteOf(val)) * unit;
    }
    return val % 2 ** w;
  };

  /** The address at pin i: its number, -1 when undefined; err: an E bit */
  let addrErr = false;
  const address = (i: number): number => {
    const p = read(i, amask);
    addrErr = (p.e & amask) !== 0;
    return (p.d & amask) === amask ? (p.v & amask) >>> 0 : -1;
  };

  let evaluated = false;
  const ports = dual ? ['', '1'] : [''];
  const pin = ports.map((sfx) => ({
    a: idx('a' + sfx),
    din: idx((sep ? 'din' : 'dio') + sfx),
    oe: idx('oe' + sfx),
    we: idx('we' + sfx),
    clk: idx('clk' + sfx),
  }));

  let evalPart: () => boolean;
  if (type === 'rom') {
    const a = pin[0].a;
    evalPart = () => {
      const addr = address(a);
      if (addrErr) return finish([ERR]);
      if (addr < 0) return finish([FLOAT]);
      const c = setNum('memCurrent', addr);
      return finish([show(memRead(addr))]) || c;
    };
  } else if (!dual) {
    const q = pin[0];
    evalPart = () => {
      if (clrPin >= 0 && one(clrPin) === 1) {
        clear();
        finish([sep ? ZERO : FLOAT]);
        return true;
      }
      const addr = address(q.a);
      const err = addrErr;
      let changed = false;
      if (addr >= 0) changed = setNum('memCurrent', addr);
      const cur = typeof st.memCurrent === 'number' ? st.memCurrent : -1;
      const oldVal = memRead(cur);
      let newVal = oldVal;
      const edge = !async && acts(one(q.clk), 'lastClk');
      if (!async && level) changed = true;
      const we = one(q.we);
      const weTriggered = (async && ((trig === 'high' && we === 1) || (trig === 'low' && we === 0))) || (edge && we === 1);
      if (addr >= 0 && weTriggered) {
        newVal = mergeBE(newVal, word(q.din), 0);
        memWrite(addr, newVal);
        changed = true;
      }
      let next: Planes;
      if (one(q.oe) === 0) next = ctrlFloat ? FLOAT : outs[0];
      else if (err) next = ERR;
      else if (addr < 0) next = FLOAT;
      else if (asyncRead) next = show(newVal);
      else if (edge) next = show(war ? oldVal : newVal);
      else next = outs[0];
      return finish([next]) || changed;
    };
  } else {
    evalPart = () => {
      if (clrPin >= 0 && one(clrPin) === 1) {
        clear();
        const v = sep ? ZERO : FLOAT;
        finish([v, v]);
        return true;
      }
      let changed = false;
      const ps = pin.map((q, p) => {
        const addr = address(q.a);
        const err = addrErr;
        if (addr >= 0 && setNum(p === 0 ? 'memCurrent' : 'memCurrentB', addr)) changed = true;
        const we = one(q.we);
        let edge = false;
        if (!async) {
          edge = acts(one(q.clk), p === 0 ? 'lastClk' : 'lastClkB');
          if (level) changed = true;
        }
        const write = addr >= 0 && ((async && we === (trig === 'high' ? 1 : 0)) || (edge && we === 1));
        return { p, addr, err, edge, write, din: word(q.din), old: memRead(addr) };
      });
      for (const q of ps) {
        if (!q.write) continue;
        memWrite(q.addr, mergeBE(memRead(q.addr), q.din, q.p));
        changed = true;
      }
      const next = ps.map((q): Planes => {
        if (one(pin[q.p].oe) === 0) return ctrlFloat ? FLOAT : outs[q.p];
        if (q.err) return ERR;
        if (q.addr < 0) return FLOAT;
        if (asyncRead) return show(memRead(q.addr));
        if (q.edge) return show(war ? q.old : memRead(q.addr));
        return outs[q.p];
      });
      return finish(next) || changed;
    };
  }

  let memOutBits: SignalValue[][] | undefined = src.memOut as SignalValue[][] | undefined;
  return {
    eval(): boolean {
      evaluated = true;
      return evalPart();
    },
    writeState(state) {
      if (!evaluated) return;
      if (outWritten || !memOutBits) {
        memOutBits = outs.map((p) => toBits(p, w));
        outWritten = false;
      }
      st.memOut = memOutBits;
      for (const key in state) delete state[key];
      Object.assign(state, st);
      // The pages handed out are shared now: the next write copies them again
      dictOwned = false;
      owned.clear();
    },
  };
}

/** Same state value, as the engine compares one (sameStateValue: the same value, or arrays with the same items) */
function sameValue(x: unknown, y: unknown): boolean {
  if (Object.is(x, y)) return true;
  if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (!sameValue(x[i], y[i])) return false;
  return true;
}

/**
 * The random generator on the kernel: its own step (stepRandom, random/index.tsx, passed in to keep this module free
 * of the part's) on a private copy of the state, its 1-bit inputs read as readBits reads them; the state changed when
 * the engine sees it change (sameState on the fields). writeState puts the private state back key by key.
 */
export function compileRandom(
  comp: CircuitComponentInstance,
  k: KernelValues,
  io: KernelIo,
  step: (comp: CircuitComponentInstance, ins: SignalValue[][]) => SignalValue[][]
): KernelPart | undefined {
  const nIn = comp.inputs.length;
  const nets: number[] = [];
  for (let i = 0; i < nIn; i++) {
    const w = comp.inputs[i].width ?? 1;
    if (w !== 1) return undefined;
    const ni = io.readAt(i, 1);
    if (ni === undefined) return undefined;
    nets.push(ni);
  }
  const st: Record<string, unknown> = { ...comp.state };
  const self = { ...comp, state: st } as CircuitComponentInstance;
  const ins: SignalValue[][] = nets.map(() => ['X']);
  const slot = io.outSlot[0];
  let evaluated = false;
  return {
    eval(): boolean {
      evaluated = true;
      for (let i = 0; i < nIn; i++) ins[i][0] = codeValue(readBit(k, nets[i]));
      const before = { ...st };
      const bits = step(self, ins)[0];
      if (slot !== undefined) {
        const p = toPlanes(bits, bits.length);
        k.out(slot, p.d, p.v, p.z, p.e);
      }
      let n = 0;
      for (const key in before) {
        if (!sameValue(before[key], st[key])) return true;
        n++;
      }
      for (const _key in st) n--;
      return n !== 0;
    },
    writeState(state) {
      if (!evaluated) return;
      for (const key in state) delete state[key];
      Object.assign(state, st);
    },
  };
}
