// Parametric RAM / ROM / dual-port RAM / random generator (Logisim std/memory Ram, Rom, Random; Logisim-evolution 5
// DualRam): the settings, the pins and their layout, the stored words and the RAM / ROM simulation step (moved out of
// the engine in Aşama 7e-8). The engine, the .circ importer / exporter, the HDL generator, the circuit report, the
// hex editor and the canvas read them through src/parts. The random generator still steps in the engine.
import type { CircuitComponentInstance, CircuitPin, PinDefinition } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { clockActs, fitBits, memPinKey } from './memory';
import { clampBitWidth, pinWithWidth } from './widePin';

export type RamType = 'ram' | 'rom' | 'dualRam';

/** Every part of the RAM family, the random generator included */
export const RAM_TYPES: ReadonlySet<string> = new Set(['ram', 'rom', 'random', 'dualRam']);
export const RAM_ADDR_MIN = 2;
export const RAM_ADDR_MAX = 24;
/** Words per contents page (memPages) */
export const MEM_PAGE_SIZE = 256;

export interface RamConfig {
  /** Address bits (2-24) */
  addrWidth: number;
  /** Data bits (1-32; random generator: its output width) */
  dataWidth: number;
  /** RAM data bus (evolution 'databus') */
  dataBus: 'bidir' | 'separate' | 'controlled';
  /** RAM trigger */
  trigger: 'rising' | 'falling' | 'high' | 'low';
  /** RAM: byte enable pins wanted (they exist only above 8 data bits with an edge trigger) */
  byteEnables: boolean;
  /** RAM: clear pin */
  clearPin: boolean;
}

/**
 * Default settings: Logisim-evolution's RAM / ROM (8 address and 8 data bits, separate data bus, rising trigger;
 * random generator: 8 bits). Every memory follows evolution's rules; a 2.7.1 RAM / ROM of an older project file
 * is converted when it is opened (utils/legacyMemory).
 */
export function defaultRamConfig(): RamConfig {
  return { addrWidth: 8, dataWidth: 8, dataBus: 'separate', trigger: 'rising', byteEnables: false, clearPin: false };
}

/** Byte enable pins of a RAM (evolution RamAppearance.getNrBEPorts) */
export function ramByteEnableCount(cfg: RamConfig): number {
  const edge = cfg.trigger === 'rising' || cfg.trigger === 'falling';
  return cfg.byteEnables && edge && cfg.dataWidth > 8 ? Math.ceil(cfg.dataWidth / 8) : 0;
}

/**
 * Pin keys of a RAM / ROM / random generator in the order the simulator relies on. A bidirectional data bus
 * is the output 'd' plus the input 'dio' on the same point, which reads the bus back.
 */
export function ramPinKeys(type: string, cfg: RamConfig): { inputs: string[]; outputs: string[] } {
  if (type === 'random') return { inputs: ['ck', 'nxt', 'rst'], outputs: ['out'] };
  if (type === 'dualRam') return dualRamPinKeys(cfg);
  if (type === 'rom') return { inputs: ['a'], outputs: ['d'] };
  const edge = cfg.trigger === 'rising' || cfg.trigger === 'falling';
  const bidir = cfg.dataBus === 'bidir';
  return {
    inputs: [
      'a',
      ...(bidir ? [] : ['din']),
      'oe',
      'we',
      ...(edge ? ['clk'] : []),
      ...Array.from({ length: ramByteEnableCount(cfg) }, (_, i) => `be${i}`),
      ...(cfg.clearPin ? ['clr'] : []),
      ...(bidir ? ['dio'] : []),
    ],
    outputs: ['d'],
  };
}

/**
 * Pin keys of a dual-port RAM (Logisim-evolution 5 DualRam, port order of DualRamAppearance): port 0 keeps the
 * single RAM's keys, port 1 adds '1' (a1, din1, oe1, we1, clk1, dio1, d1). Byte enables are numbered like
 * evolution's: be0..be(n-1) port 0, be(n)..be(2n-1) port 1 (n = bytes per word). One clear pin for both ports.
 */
export function dualRamPinKeys(cfg: RamConfig): { inputs: string[]; outputs: string[] } {
  const edge = cfg.trigger === 'rising' || cfg.trigger === 'falling';
  const bidir = cfg.dataBus === 'bidir';
  const nBE = ramByteEnableCount(cfg);
  return {
    inputs: [
      'a',
      'a1',
      ...(bidir ? [] : ['din', 'din1']),
      'oe',
      'oe1',
      'we',
      'we1',
      ...(edge ? ['clk', 'clk1'] : []),
      ...Array.from({ length: 2 * nBE }, (_, i) => `be${i}`),
      ...(cfg.clearPin ? ['clr'] : []),
      ...(bidir ? ['dio', 'dio1'] : []),
    ],
    outputs: ['d', 'd1'],
  };
}

/** Width of a RAM / ROM / random generator pin */
export function ramPinWidth(type: string, key: string, cfg: RamConfig): number {
  if (type === 'random') return key === 'out' ? cfg.dataWidth : 1;
  if (key === 'a' || key === 'a1') return cfg.addrWidth;
  return ['d', 'dio', 'din', 'd1', 'dio1', 'din1'].includes(key) ? cfg.dataWidth : 1;
}

/**
 * Unrotated layout, origin at the body's top-left corner. RAM / ROM: Logisim's 140 x 80 box (Mem bounds -140,-40):
 * address on the left, data on the right (its location), separate data input below the address, controls along
 * the bottom (WE, CLK, OE, CLR; 'cs' is where Logisim 2.7.1's select pin sat, kept so that a 2.7.1 part of an
 * older file still has a place until it is converted), byte enables on top. Random generator: Logisim's 30 x 40 box made 10px wider on the right (a quarter turn about the
 * centre keeps the pins on the grid), clock and next on the left, reset at the bottom.
 */
export function ramGeometry(type: string, _cfg: RamConfig): {
  width: number;
  height: number;
  pins: Record<string, { x: number; y: number }>;
  anchor: { x: number; y: number };
} {
  if (type === 'random') {
    return { width: 40, height: 40, pins: { out: { x: 40, y: 20 }, ck: { x: 0, y: 10 }, nxt: { x: 0, y: 30 }, rst: { x: 10, y: 40 } }, anchor: { x: 40, y: 20 } };
  }
  if (type === 'dualRam') {
    // 180 x 160: port 0 in the upper half (controls on top), port 1 in the lower half (controls at the bottom),
    // addresses and data inputs on the left, data on the right, the shared clear pin between the ports
    const pins: Record<string, { x: number; y: number }> = {
      a: { x: 0, y: 40 },
      din: { x: 0, y: 60 },
      clr: { x: 0, y: 80 },
      a1: { x: 0, y: 120 },
      din1: { x: 0, y: 140 },
      d: { x: 180, y: 40 },
      dio: { x: 180, y: 40 },
      d1: { x: 180, y: 120 },
      dio1: { x: 180, y: 120 },
      we: { x: 30, y: 0 },
      clk: { x: 50, y: 0 },
      oe: { x: 70, y: 0 },
      we1: { x: 30, y: 160 },
      clk1: { x: 50, y: 160 },
      oe1: { x: 70, y: 160 },
    };
    const nBE = ramByteEnableCount(_cfg);
    for (let i = 0; i < nBE; i++) {
      pins[`be${i}`] = { x: 90 + 20 * i, y: 0 };
      pins[`be${nBE + i}`] = { x: 90 + 20 * i, y: 160 };
    }
    return { width: 180, height: 160, pins, anchor: { x: 180, y: 40 } };
  }
  const pins: Record<string, { x: number; y: number }> = {
    a: { x: 0, y: 40 },
    d: { x: 140, y: 40 },
    dio: { x: 140, y: 40 },
    din: { x: 0, y: 60 },
    we: { x: 30, y: 80 },
    cs: { x: 50, y: 80 },
    clk: { x: 70, y: 80 },
    oe: { x: 90, y: 80 },
    clr: { x: 110, y: 80 },
  };
  for (let i = 0; i < 4; i++) pins[`be${i}`] = { x: 30 + 20 * i, y: 0 };
  return { width: 140, height: 80, pins, anchor: { x: 140, y: 40 } };
}

const RAM_PIN_LABELS: Record<string, string> = {
  a: 'A', d: 'D', dio: 'D', din: 'DIN', cs: 'sel', oe: 'OE', clr: 'CLR', clk: 'CLK', we: 'WE', ck: 'CK', nxt: 'NXT', rst: 'RST', out: 'Q',
};
export function ramPinLabel(key: string, type?: string): string {
  if (type === 'dualRam') {
    // evolution's classic labels: A0 / A1, D0 / D1, ... (byte enables keep their running number)
    if (/^be\d+$/.test(key)) return key.toUpperCase();
    if (key === 'clr') return 'CLR';
    const port = key.endsWith('1') ? '1' : '0';
    const base = port === '1' ? key.slice(0, -1) : key;
    return (RAM_PIN_LABELS[base] ?? base.toUpperCase()) + port;
  }
  return RAM_PIN_LABELS[key] ?? key.toUpperCase();
}

/** Default body and pins of a RAM-family part (defaultRamConfig) */
export function ramDefaults(type: string): { width: number; height: number; inputs: PinDefinition[]; outputs: PinDefinition[] } {
  const cfg = defaultRamConfig();
  const g = ramGeometry(type, cfg);
  const keys = ramPinKeys(type, cfg);
  const pin = (id: string, kind: 'input' | 'output'): PinDefinition => {
    const width = ramPinWidth(type, id, cfg);
    return { id, name: ramPinLabel(id, type), type: kind, relX: g.pins[id].x, relY: g.pins[id].y, ...(width > 1 ? { width } : {}) };
  };
  return { width: g.width, height: g.height, inputs: keys.inputs.map((k) => pin(k, 'input')), outputs: keys.outputs.map((k) => pin(k, 'output')) };
}

/** Memory size text: 256, 1K, 64K, 16M words */
export function ramSizeText(addrBits: number): string {
  if (addrBits >= 20) return `${2 ** (addrBits - 20)}M`;
  if (addrBits >= 10) return `${2 ** (addrBits - 10)}K`;
  return String(2 ** addrBits);
}

export function getRamConfig(comp: CircuitComponentInstance): RamConfig {
  const d = defaultRamConfig();
  const find = (key: string) => [...comp.inputs, ...comp.outputs].find((p) => memPinKey(comp, p) === key);
  const st = comp.state;
  if (comp.type === 'random') return { ...d, dataWidth: find('out')?.width ?? 1 };
  return {
    addrWidth: find('a')?.width ?? d.addrWidth,
    dataWidth: find('d')?.width ?? 1,
    dataBus: st.ramDataBus ?? 'separate',
    trigger: st.trigger ?? 'rising',
    byteEnables: st.ramByteEnables ?? false,
    clearPin: st.ramClearPin ?? false,
  };
}

export function ramLayout(comp: CircuitComponentInstance) {
  return ramGeometry(comp.type, getRamConfig(comp));
}

/** Pin places of a RAM-family part in the unrotated body, in comp.inputs / comp.outputs order */
export function ramPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = ramLayout(comp);
  const at = (p: CircuitPin) => g.pins[memPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/** A RAM-family part with its pins on their places, turned by its rotation (what updatePinPositions gives) */
export function placeRamPins(comp: CircuitComponentInstance): CircuitComponentInstance {
  const pts = ramPinPoints(comp);
  const g = ramLayout(comp);
  const rot = comp.rotation || 0;
  const cx = g.width / 2;
  const cy = g.height / 2;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const turn = (at: { x: number; y: number }) => {
    if (rot === 0) return { x: Math.round(at.x / 10) * 10, y: Math.round(at.y / 10) * 10 };
    const dx = at.x - cx;
    const dy = at.y - cy;
    return { x: Math.round((cx + (dx * cos - dy * sin)) / 10) * 10, y: Math.round((cy + (dx * sin + dy * cos)) / 10) * 10 };
  };
  const place = (pin: CircuitPin, at: { x: number; y: number }) => {
    const p = turn(at);
    return { ...pin, x: comp.x + p.x, y: comp.y + p.y };
  };
  return { ...comp, inputs: comp.inputs.map((p, i) => place(p, pts.inputs[i])), outputs: comp.outputs.map((p, i) => place(p, pts.outputs[i])) };
}

// ---- Stored words

export const memMask = (w: number): number => (w >= 32 ? 0xffffffff : 2 ** w - 1);

/** Stored word (0 where nothing was written) */
export function memRead(comp: CircuitComponentInstance, addr: number): number {
  if (addr < 0) return 0;
  return comp.state.memPages?.[Math.floor(addr / MEM_PAGE_SIZE)]?.[addr % MEM_PAGE_SIZE] ?? 0;
}

/** Store a word; copy on write (the pages are shared with earlier steps' states and with undo history) */
export function memWrite(comp: CircuitComponentInstance, addr: number, value: number): void {
  const k = String(Math.floor(addr / MEM_PAGE_SIZE));
  const pages = { ...(comp.state.memPages ?? {}) };
  const page = pages[k] ? [...pages[k]] : new Array<number>(MEM_PAGE_SIZE).fill(0);
  page[addr % MEM_PAGE_SIZE] = value;
  pages[k] = page;
  comp.state.memPages = pages;
}

const newPin = (comp: CircuitComponentInstance, id: string, name: string, type: 'input' | 'output'): CircuitPin => ({
  id: `${comp.id}_${id}`,
  name,
  type,
  value: 'X',
  x: comp.x,
  y: comp.y,
});

/**
 * New RAM / ROM / random generator settings; pins keep their ids (and wires), widths follow the settings. Like
 * Logisim's MemContents.setDimensions, words past a smaller address range go and stored words keep only the
 * bits that still exist. The pins are not placed: the caller places them (updatePinPositions, placeRamPins or the
 * attribute panel after an edit).
 */
export function configureRamPins(comp: CircuitComponentInstance, patch: Partial<RamConfig>): CircuitComponentInstance {
  const cur = comp.inputs.length ? getRamConfig(comp) : defaultRamConfig();
  const cfg: RamConfig = { ...cur, ...patch };
  cfg.dataWidth = clampBitWidth(cfg.dataWidth);
  cfg.addrWidth = Math.max(RAM_ADDR_MIN, Math.min(RAM_ADDR_MAX, Math.round(cfg.addrWidth)));
  const keys = ramPinKeys(comp.type, cfg);
  const old = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) old.set(memPinKey(comp, p), p);
  const pin = (key: string, type: 'input' | 'output'): CircuitPin => {
    const name = ramPinLabel(key, comp.type);
    return { ...pinWithWidth(old.get(key) ?? newPin(comp, key, name, type), ramPinWidth(comp.type, key, cfg)), name };
  };
  const state = { ...comp.state };
  if (comp.type !== 'random') {
    // every memory follows evolution's rules: the mark tells a converted or new part from a 2.7.1 one of an
    // older file (utils/legacyMemory)
    state.memFlavor = 'evolution';
    delete state.ramBus;
    if (comp.type === 'ram' || comp.type === 'dualRam') {
      state.ramDataBus = cfg.dataBus;
      state.trigger = cfg.trigger;
      state.ramByteEnables = cfg.byteEnables;
      state.ramClearPin = cfg.clearPin;
    }
    if (state.memPages && (cfg.addrWidth < cur.addrWidth || cfg.dataWidth < cur.dataWidth)) {
      const size = 2 ** cfg.addrWidth;
      const mask = memMask(cfg.dataWidth);
      const pages: Record<string, number[]> = {};
      for (const [k, page] of Object.entries(state.memPages)) {
        const base = Number(k) * MEM_PAGE_SIZE;
        if (base >= size) continue;
        pages[k] = page.map((v, i) => (base + i < size ? (v & mask) >>> 0 : 0));
      }
      state.memPages = pages;
    }
    delete state.memOut;
  } else if (state.randomValue !== undefined) {
    delete state.memOut;
  }
  return {
    ...comp,
    inputs: keys.inputs.map((k) => pin(k, 'input')),
    outputs: keys.outputs.map((k) => pin(k, 'output')),
    state,
  };
}

// ---- Simulation

export const bitsBig = (b: SignalValue[]): number => b.reduce<number>((acc, v, i) => (v === 1 ? acc + 2 ** i : acc), 0);
export const numBits = (n: number, w: number): SignalValue[] => {
  const m = 2 ** w;
  const v = ((n % m) + m) % m;
  return Array.from({ length: w }, (_, i) => (Math.floor(v / 2 ** i) % 2 === 1 ? 1 : 0));
};
const defined = (b: SignalValue[]): boolean => b.every((v) => v === 0 || v === 1);
const fillBits = (w: number, v: SignalValue): SignalValue[] => new Array<SignalValue>(w).fill(v);

/**
 * One evaluation of a RAM / ROM / dual-port RAM: reads its inputs (bits LSB first, in ramPinKeys order) and returns
 * its outputs; an output it does not drive this time keeps its last value, like a Logisim port nobody sets. A
 * floating output (Logisim's unknown value) is Z.
 *
 * RAM / ROM follow Logisim-evolution (Ram.propagateByteEnables, Rom.propagate): CLR pin = 1 clears and drives 0 (separate) or floats (bidir),
 * without looking at the clock; the write needs WE = 1 at the edge, or WE at the level of a high / low trigger
 * (no clock then); byte enables at 1 pick the bytes written. Reading: OE = 0 floats a bidir / controlled bus and
 * leaves a plain separate one as it is; an address with an E bit gives E, an undefined one x; asynchronous read
 * (or a level trigger) shows the word at once, a clocked read only at the edge (the word after the write, or
 * before it with 'war'). ROM: E address -> E, undefined -> x.
 *
 * An undefined data word is stored as all ones in both (Value.toIntValue / toLongValue = -1).
 */
export function stepRam(comp: CircuitComponentInstance, ins: SignalValue[][]): SignalValue[][] {
  const cfg = getRamConfig(comp);
  const keys = ramPinKeys(comp.type, cfg).inputs;
  const st = comp.state;
  const at = (k: string): SignalValue[] | undefined => {
    const i = keys.indexOf(k);
    return i < 0 ? undefined : ins[i];
  };
  const one = (k: string): SignalValue => at(k)?.[0] ?? 'X';
  if (comp.type === 'dualRam') return stepDualRam(comp, cfg, at);
  const w = cfg.dataWidth;
  const mask = memMask(w);
  let out: SignalValue[] = st.memOut?.[0]?.length === w ? st.memOut[0] : fillBits(w, 'Z');
  const finish = (bits: SignalValue[]): SignalValue[][] => {
    st.memOut = [bits];
    return [bits];
  };
  const word = (k: string): number => {
    const b = fitBits(at(k), w);
    return defined(b) ? bitsBig(b) : mask;
  };
  const aBits = fitBits(at('a'), cfg.addrWidth);
  const addr = defined(aBits) ? bitsBig(aBits) : -1;
  const show = (n: number): SignalValue[] => numBits(n, w);

  if (comp.type === 'rom') {
    if (aBits.includes('E')) return finish(fillBits(w, 'E'));
    if (addr < 0) return finish(fillBits(w, 'Z'));
    st.memCurrent = addr;
    return finish(show(memRead(comp, addr)));
  }

  const sep = cfg.dataBus !== 'bidir';
  if (cfg.clearPin && one('clr') === 1) {
    st.memPages = {};
    return finish(sep ? show(0) : fillBits(w, 'Z'));
  }
  if (addr >= 0) st.memCurrent = addr;
  const cur = st.memCurrent ?? -1;
  const oldVal = memRead(comp, cur);
  let newVal = oldVal;
  const trig = cfg.trigger;
  const async = trig === 'high' || trig === 'low';
  const edge = !async && clockActs(comp, one('clk'), trig);
  const we = one('we');
  const weTriggered = (async && ((trig === 'high' && we === 1) || (trig === 'low' && we === 0))) || (edge && we === 1);
  if (addr >= 0 && weTriggered) {
    const din = word(sep ? 'din' : 'dio');
    const nBE = ramByteEnableCount(cfg);
    if (nBE === 0) newVal = din;
    else {
      for (let i = 0; i < nBE; i++) {
        if (one(`be${i}`) !== 1) continue;
        const unit = 2 ** (8 * i);
        const byteOf = (n: number) => Math.floor(n / unit) % 256;
        newVal += (byteOf(din) - byteOf(newVal)) * unit;
      }
      newVal = newVal % 2 ** w;
    }
    memWrite(comp, addr, newVal);
  }
  if (one('oe') === 0) {
    if (!sep || cfg.dataBus === 'controlled') out = fillBits(w, 'Z');
    return finish(out);
  }
  if (aBits.includes('E')) return finish(fillBits(w, 'E'));
  if (addr < 0) return finish(fillBits(w, 'Z'));
  if (async || st.ramAsyncRead) return finish(show(newVal));
  if (edge) return finish(show(st.ramReadBehavior === 'war' ? oldVal : newVal));
  return finish(out);
}

/**
 * Dual-port RAM (Logisim-evolution 5 DualRam.propagate): two evolution RAM ports on one contents. CLR = 1 clears
 * and drives both data outputs like the single RAM, without looking at the clocks. Each port writes with WE = 1
 * at its own clock's edge (a level trigger: WE at the active level, no clocks) and reads like the single RAM
 * (OE, E / undefined address, asynchronous or clocked read with raw / war).
 *
 * Where the two ports meet, the part behaves like a real dual-port SRAM rather than copying evolution's
 * evaluation order: both writes happen first (port 0, then port 1, so port 1 wins on the same word, byte enables
 * merge), then both ports read the contents after the writes (war: the word before this evaluation's writes).
 * evolution instead reads port 0 before port 1 writes and does not update an asynchronous read when only the other
 * port wrote, and its low-level trigger never writes (it asks for WE = 1 and WE = 0 at once); here a low trigger
 * writes at WE = 0 like the single RAM.
 */
function stepDualRam(comp: CircuitComponentInstance, cfg: RamConfig, at: (k: string) => SignalValue[] | undefined): SignalValue[][] {
  const st = comp.state;
  const w = cfg.dataWidth;
  const mask = memMask(w);
  const one = (k: string): SignalValue => at(k)?.[0] ?? 'X';
  const sep = cfg.dataBus !== 'bidir';
  const prev = st.memOut?.length === 2 && st.memOut[0].length === w ? st.memOut : [fillBits(w, 'Z'), fillBits(w, 'Z')];
  const finish = (outs: SignalValue[][]): SignalValue[][] => {
    st.memOut = outs;
    return outs;
  };
  if (cfg.clearPin && one('clr') === 1) {
    st.memPages = {};
    const v = sep ? numBits(0, w) : fillBits(w, 'Z');
    return finish([v, [...v]]);
  }
  const trig = cfg.trigger;
  const async = trig === 'high' || trig === 'low';
  const nBE = ramByteEnableCount(cfg);
  const ports = (['', '1'] as const).map((sfx, p) => {
    const aBits = fitBits(at('a' + sfx), cfg.addrWidth);
    const addr = defined(aBits) ? bitsBig(aBits) : -1;
    if (addr >= 0) {
      if (p === 0) st.memCurrent = addr;
      else st.memCurrentB = addr;
    }
    const we = one('we' + sfx);
    const edge = !async && clockActs(comp, one('clk' + sfx), trig, p === 0 ? 'lastClk' : 'lastClkB');
    const write = addr >= 0 && ((async && we === (trig === 'high' ? 1 : 0)) || (edge && we === 1));
    const din = fitBits(at((sep ? 'din' : 'dio') + sfx), w);
    return { sfx, p, aBits, addr, edge, write, din: defined(din) ? bitsBig(din) : mask, old: memRead(comp, addr) };
  });
  for (const q of ports) {
    if (!q.write) continue;
    let val = memRead(comp, q.addr);
    if (nBE === 0) val = q.din;
    else {
      for (let i = 0; i < nBE; i++) {
        if (one(`be${q.p * nBE + i}`) !== 1) continue;
        const unit = 2 ** (8 * i);
        const byteOf = (n: number) => Math.floor(n / unit) % 256;
        val += (byteOf(q.din) - byteOf(val)) * unit;
      }
      val = val % 2 ** w;
    }
    memWrite(comp, q.addr, val);
  }
  return finish(
    ports.map((q) => {
      const kept = prev[q.p];
      if (one('oe' + q.sfx) === 0) return !sep || cfg.dataBus === 'controlled' ? fillBits(w, 'Z') : kept;
      if (q.aBits.includes('E')) return fillBits(w, 'E');
      if (q.addr < 0) return fillBits(w, 'Z');
      if (async || st.ramAsyncRead) return numBits(memRead(comp, q.addr), w);
      if (q.edge) return numBits(st.ramReadBehavior === 'war' ? q.old : memRead(comp, q.addr), w);
      return kept;
    })
  );
}
