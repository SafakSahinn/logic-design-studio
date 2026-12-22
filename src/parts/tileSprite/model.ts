// Tile and sprite graphics processor model: the register map, the video memory, the beam, the bus and the layout.
//
// The chip is a peripheral on a simple word bus: ADDR (13 bits) picks a word, DIN (16 bits) is written there on a
// rising clock edge while WE is 1, DOUT (16 bits) shows the word at ADDR while RE is 1 (it floats while RE is 0).
// The whole map is in docs/tile-sprite-registers.md:
//
//   0x0000-0x000F  registers (CTRL, STATUS, SCROLL_X, SCROLL_Y, VADDR, VDATA, LINE, FRAME, ID)
//   0x0080-0x00FF  palette RAM: 8 palettes x 16 colours, 12-bit RGB (0x0RGB); 0-3 background, 4-7 sprites
//   0x0100-0x01FF  sprite RAM: 64 sprites x 4 words (X, Y, TILE, ATTR)
//   0x0400-0x07FF  tile map: 32 x 32 entries (tile, palette, flips), a 256 x 256 pixel plane that wraps
//   0x1000-0x1FFF  pattern RAM: 256 tiles of 8 x 8 pixels, 4 bits a pixel, 16 words a tile (one hex digit a pixel)
//
// A beam runs over 264 lines a frame (the visible 240 or 192, then the vertical blank) at a set number of clocks per
// line. When it enters the vertical blank the chip latches the frame it shows: the registers and the memory as they
// are then (the memory is kept in copy-on-write pages, so the latch is only a reference), computes that frame's
// sprite flags and counts it in FRAME. Writes made while the next frame is drawn never tear the picture on the screen.
// All state is plain numbers and arrays, so the engine and the compiled kernel keep exactly the same state.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { pinWithWidth } from '../shared/widePin';
import { tsFrameFlags } from './render';

/** n rounded and kept within lo..hi */
const clampRange = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

export const TS_ADDR_BITS = 13;
export const TS_DATA_BITS = 16;
export const TS_ADDR_MASK = (1 << TS_ADDR_BITS) - 1;
export const TS_WIDTH = 256;
/** Lines of a frame: the visible lines, then the vertical blank */
export const TS_LINES = 264;
/** Value of the ID register ("TS") */
export const TS_ID = 0x5453;

/** Register word addresses */
export const TS_REG = {
  CTRL: 0,
  STATUS: 1,
  SCROLL_X: 2,
  SCROLL_Y: 3,
  VADDR: 4,
  VDATA: 5,
  LINE: 6,
  FRAME: 7,
  ID: 15,
} as const;
export const TS_REG_END = 0x10;

/** CTRL bits */
export const TS_CTRL_BG = 1;
export const TS_CTRL_SPRITES = 2;
export const TS_CTRL_VBLANK_PIN = 4;
export const TS_CTRL_INC32 = 8;
export const TS_CTRL_MASK = 15;
/** CTRL at power-on and after RST: background, sprites and the VBLANK pin on, VDATA steps by 1 */
export const TS_CTRL_RESET = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;

/** STATUS bits */
export const TS_STATUS_VBLANK = 1;
export const TS_STATUS_OVERFLOW = 2;
export const TS_STATUS_HIT = 4;
export const TS_STATUS_COLLIDE = 8;

/** Memory regions (word addresses) */
export const TS_PALETTE_BASE = 0x0080;
export const TS_PALETTE_WORDS = 128;
export const TS_SPRITE_BASE = 0x0100;
export const TS_SPRITES = 64;
export const TS_SPRITE_WORDS = 4 * TS_SPRITES;
export const TS_MAP_BASE = 0x0400;
export const TS_MAP_SIZE = 32;
export const TS_MAP_WORDS = TS_MAP_SIZE * TS_MAP_SIZE;
export const TS_PATTERN_BASE = 0x1000;
export const TS_TILES = 256;
export const TS_TILE_WORDS = 16;
export const TS_PATTERN_WORDS = TS_TILES * TS_TILE_WORDS;

/** Sprite words: X, Y (signed 16 bits, the top-left corner on the screen), TILE (bits 7:0), ATTR */
export const TS_SPRITE_X = 0;
export const TS_SPRITE_Y = 1;
export const TS_SPRITE_TILE = 2;
export const TS_SPRITE_ATTR = 3;
/** ATTR bits: palette (1:0, sprite palette 0-3 = palette RAM 4-7), flips, behind the background, 8 x 16, shown */
export const TS_ATTR_PALETTE = 3;
export const TS_ATTR_FLIP_H = 4;
export const TS_ATTR_FLIP_V = 8;
export const TS_ATTR_BEHIND = 16;
export const TS_ATTR_TALL = 32;
export const TS_ATTR_SHOW = 128;
/** Tile map entry bits: tile (7:0), palette (9:8), flip H (10), flip V (11) */
export const TS_MAP_FLIP_H = 0x400;
export const TS_MAP_FLIP_V = 0x800;

/** Words a page of video memory holds (the memory is a dict of such pages, copy on write) */
export const TS_PAGE = 256;
export type TsMemory = Readonly<Record<string, readonly number[]>>;

/** Which memory region a word address is in, with the mask of the bits a word there keeps; null for none */
export function tsRegion(addr: number): { mask: number } | null {
  if (addr >= TS_PALETTE_BASE && addr < TS_PALETTE_BASE + TS_PALETTE_WORDS) return { mask: 0x0fff };
  if (addr >= TS_SPRITE_BASE && addr < TS_SPRITE_BASE + TS_SPRITE_WORDS) return { mask: 0xffff };
  if (addr >= TS_MAP_BASE && addr < TS_MAP_BASE + TS_MAP_WORDS) return { mask: 0x0fff };
  if (addr >= TS_PATTERN_BASE && addr < TS_PATTERN_BASE + TS_PATTERN_WORDS) return { mask: 0xffff };
  return null;
}

/** The memory word at `addr` (0 where nothing was written) */
export const tsWord = (mem: TsMemory, addr: number): number => {
  const page = mem[addr >> 8];
  return page ? page[addr & 255] : 0;
};

/** The memory with `value` at `addr` (masked to its region); the same object when the word stays or is no memory */
export function tsWriteWord(mem: TsMemory, addr: number, value: number): TsMemory {
  const region = tsRegion(addr);
  if (!region) return mem;
  const v = value & region.mask;
  if (tsWord(mem, addr) === v) return mem;
  const key = String(addr >> 8);
  const page = mem[key] ? [...mem[key]] : new Array<number>(TS_PAGE).fill(0);
  page[addr & 255] = v;
  return { ...mem, [key]: page };
}

/** What the screen shows: the registers and the memory latched when the beam entered the vertical blank */
export interface TsFrame {
  ctrl: number;
  sx: number;
  sy: number;
  mem: TsMemory;
}

/** Run state: the registers, the beam, the flags of the last frame, the video memory and the frame on the screen */
export interface TsRun {
  ctrl: number;
  sx: number;
  sy: number;
  vaddr: number;
  /** Beam line (0 .. TS_LINES - 1) and the clocks it has spent on it (when a line takes more than one clock) */
  line: number;
  phase: number;
  /** Frames latched since power-on (16 bits, wraps) */
  frame: number;
  /** OVERFLOW, HIT and COLLIDE of the frame on the screen */
  flags: number;
  mem: TsMemory;
  front?: TsFrame;
}

const EMPTY_MEM: TsMemory = Object.freeze({});

/** Power-on: CTRL as after RST, everything else 0, the memory empty (all zero) and nothing on the screen */
export const TS_POWER_ON: TsRun = Object.freeze({ ctrl: TS_CTRL_RESET, sx: 0, sy: 0, vaddr: 0, line: 0, phase: 0, frame: 0, flags: 0, mem: EMPTY_MEM });

// ---- Settings

export const TS_HEIGHTS = [240, 192] as const;
export const TS_SCALE_MAX = 4;
export const TS_SPRITE_LIMITS = [8, 16, 64] as const;
/** Beam timings: clocks per line as a power of two, 2^k (k < 0: 2^-k lines a clock) */
export const TS_TIMINGS = [-3, -2, -1, 0, 1, 2, 3, 4, 5, 6] as const;

export interface TsConfig {
  /** Visible lines (the width is always 256) */
  height: number;
  /** Grid units a pixel takes on the canvas */
  scale: number;
  /** Sprites drawn on one line at most (the rest are dropped and OVERFLOW is set) */
  limit: number;
  /** The beam takes 2^timing clocks a line (a negative one: 2^-timing lines a clock) */
  timing: number;
}

/** What the part keeps in comp.state.part: its settings and, once it ran, its run state */
export interface TsPartState extends TsConfig {
  run?: TsRun;
}

export function getTsConfig(comp: CircuitComponentInstance): TsConfig {
  const s = (comp.state.part ?? {}) as Partial<TsPartState>;
  return {
    height: TS_HEIGHTS.find((h) => h === s.height) ?? 240,
    scale: clampRange(s.scale ?? 1, 1, TS_SCALE_MAX),
    limit: TS_SPRITE_LIMITS.find((n) => n === s.limit) ?? 8,
    timing: TS_TIMINGS.find((k) => k === s.timing) ?? 0,
  };
}

/** Clocks a frame takes with this timing */
export const tsFrameClocks = (timing: number): number => (timing >= 0 ? TS_LINES << timing : TS_LINES >> -timing);

/** The run state of a part (undefined: power-on) */
export const tsRunOf = (comp: CircuitComponentInstance): TsRun | undefined => (comp.state.part as TsPartState | undefined)?.run;

/** The part state for settings and a run, its keys always in this order */
export function tsPartState(cfg: TsConfig, run: TsRun | undefined): TsPartState {
  const s: TsPartState = { height: cfg.height, scale: cfg.scale, limit: cfg.limit, timing: cfg.timing };
  if (run) s.run = run;
  return s;
}

// ---- The bus and the beam

const signed16 = (d: number): number => ((d & 0xffff) >= 0x8000 ? (d & 0xffff) - 0x10000 : d & 0xffff);
export { signed16 as tsSigned16 };

/** The word the bus reads at `addr` (0 .. 0x1FFF): a register, a memory word, or 0 for an unused address */
export function tsRead(run: TsRun | undefined, cfg: TsConfig, addr: number): number {
  const r = run ?? TS_POWER_ON;
  if (addr < TS_REG_END) {
    switch (addr) {
      case TS_REG.CTRL:
        return r.ctrl;
      case TS_REG.STATUS:
        return (r.line >= cfg.height ? TS_STATUS_VBLANK : 0) | r.flags;
      case TS_REG.SCROLL_X:
        return r.sx;
      case TS_REG.SCROLL_Y:
        return r.sy;
      case TS_REG.VADDR:
        return r.vaddr;
      case TS_REG.VDATA:
        return tsWord(r.mem, r.vaddr);
      case TS_REG.LINE:
        return r.line;
      case TS_REG.FRAME:
        return r.frame;
      case TS_REG.ID:
        return TS_ID;
      default:
        return 0;
    }
  }
  return tsWord(r.mem, addr);
}

/** The VBLANK pin: 1 while the beam is in the vertical blank and CTRL enables the pin */
export const tsVblankPin = (run: TsRun | undefined, cfg: TsConfig): boolean => {
  const r = run ?? TS_POWER_ON;
  return (r.ctrl & TS_CTRL_VBLANK_PIN) !== 0 && r.line >= cfg.height;
};

/** The run after a bus write of `data` to `addr` (both defined); the same object when nothing changes */
export function tsWrite(r: TsRun, addr: number, data: number): TsRun {
  const d = data & 0xffff;
  const a = addr & TS_ADDR_MASK;
  const set = (patch: Partial<TsRun>): TsRun => {
    for (const k of Object.keys(patch) as (keyof TsRun)[]) if (r[k] !== patch[k]) return { ...r, ...patch };
    return r;
  };
  if (a < TS_REG_END) {
    switch (a) {
      case TS_REG.CTRL:
        return set({ ctrl: d & TS_CTRL_MASK });
      case TS_REG.SCROLL_X:
        return set({ sx: d & 255 });
      case TS_REG.SCROLL_Y:
        return set({ sy: d & 255 });
      case TS_REG.VADDR:
        return set({ vaddr: d & TS_ADDR_MASK });
      case TS_REG.VDATA:
        return set({ mem: tsWriteWord(r.mem, r.vaddr, d), vaddr: (r.vaddr + (r.ctrl & TS_CTRL_INC32 ? 32 : 1)) & TS_ADDR_MASK });
      default:
        // STATUS, LINE, FRAME and ID are read-only
        return r;
    }
  }
  return set({ mem: tsWriteWord(r.mem, a, d) });
}

/** The run after one clock of the beam: the next line (or clock of the line); entering the vertical blank latches the frame */
export function tsBeam(r: TsRun, cfg: TsConfig): TsRun {
  let line = r.line;
  let phase = r.phase;
  if (cfg.timing >= 0) {
    phase++;
    if (phase >= 1 << cfg.timing) {
      phase = 0;
      line++;
    }
  } else {
    phase = 0;
    line += 1 << -cfg.timing;
  }
  if (line >= TS_LINES) line -= TS_LINES;
  if (r.line < cfg.height && line >= cfg.height) {
    const front: TsFrame = { ctrl: r.ctrl, sx: r.sx, sy: r.sy, mem: r.mem };
    return { ...r, line, phase, front, frame: (r.frame + 1) & 0xffff, flags: tsFrameFlags(front, cfg.height, cfg.limit) };
  }
  return { ...r, line, phase };
}

/**
 * The part state after one evaluation: RST at 1 puts the registers, the beam and the screen back to power-on (the
 * video memory keeps its words, as a RAM chip would); otherwise on a clock edge a write (WE at 1, ADDR and DATA
 * defined: -1 = undefined) goes in first, then the beam moves one clock. The same object when nothing changes.
 */
export function tsStep(comp: CircuitComponentInstance, rst: boolean, tick: boolean, write: boolean, addr: number, data: number): unknown {
  const part = comp.state.part as TsPartState | undefined;
  const run = part?.run;
  const cfg = getTsConfig(comp);
  if (rst) {
    if (!run) return part;
    const atReset = (Object.keys(TS_POWER_ON) as (keyof TsRun)[]).every((k) => k === 'mem' || run[k] === TS_POWER_ON[k]) && !run.front;
    if (atReset) return part;
    return tsPartState(cfg, Object.keys(run.mem).length ? { ...TS_POWER_ON, mem: run.mem } : undefined);
  }
  if (!tick) return part;
  let r = run ?? TS_POWER_ON;
  if (write && addr >= 0 && data >= 0) r = tsWrite(r, addr, data);
  r = tsBeam(r, cfg);
  return tsPartState(cfg, r);
}

// ---- Pins and layout

/** Key of a pin inside its part ('clk', 'addr', ...): the pin id without the part id prefix */
export const tsPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

export const TS_INPUT_KEYS = ['rst', 'clk', 'we', 're', 'addr', 'din'] as const;
export const TS_OUTPUT_KEYS = ['dout', 'vbl'] as const;
export const TS_PIN_LABELS: Record<string, string> = { rst: 'RST', clk: 'CLK', we: 'WE', re: 'RE', addr: 'ADDR', din: 'DIN', dout: 'DOUT', vbl: 'VBLANK' };
const PIN_WIDTHS: Record<string, number> = { addr: TS_ADDR_BITS, din: TS_DATA_BITS, dout: TS_DATA_BITS };

/** Body size and pin points (unrotated, from the top-left corner): the screen 14 in, every pin along the bottom edge */
export function tsGeometry(cfg: TsConfig): { width: number; height: number; screen: number; pins: Record<string, { x: number; y: number }> } {
  const screen = cfg.scale;
  const width = Math.max(320, Math.ceil((screen * TS_WIDTH + 28) / 20) * 20);
  const height = Math.ceil((screen * cfg.height + 44) / 20) * 20;
  const at = (x: number) => ({ x, y: height });
  return {
    width,
    height,
    screen,
    pins: { rst: at(40), clk: at(60), we: at(80), re: at(100), addr: at(140), din: at(180), dout: at(240), vbl: at(280) },
  };
}

type DefaultPin = { id: string; name: string; type: 'input' | 'output'; relX: number; relY: number; width?: number };

/** The default size and pins (the catalog entry) */
export function defaultTs(): { width: number; height: number; inputs: DefaultPin[]; outputs: DefaultPin[] } {
  const g = tsGeometry(getTsConfig({ state: {} } as CircuitComponentInstance));
  const pin = (k: string, type: 'input' | 'output'): DefaultPin => ({
    id: k,
    name: TS_PIN_LABELS[k],
    type,
    relX: g.pins[k].x,
    relY: g.pins[k].y,
    ...(PIN_WIDTHS[k] ? { width: PIN_WIDTHS[k] } : {}),
  });
  return { width: g.width, height: g.height, inputs: TS_INPUT_KEYS.map((k) => pin(k, 'input')), outputs: TS_OUTPUT_KEYS.map((k) => pin(k, 'output')) };
}

export function tsSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = tsGeometry(getTsConfig(comp));
  return { width: g.width, height: g.height };
}

export function tsPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = tsGeometry(getTsConfig(comp));
  const at = (p: CircuitPin) => g.pins[tsPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/**
 * New settings; the pins keep their ids (and their fixed widths), the run state stays. The pins are not placed: the
 * caller places them.
 */
export function configureTs(comp: CircuitComponentInstance, patch: Partial<TsConfig>): CircuitComponentInstance {
  const old = getTsConfig(comp);
  const cfg: TsConfig = {
    height: TS_HEIGHTS.find((h) => h === patch.height) ?? old.height,
    scale: clampRange(patch.scale ?? old.scale, 1, TS_SCALE_MAX),
    limit: TS_SPRITE_LIMITS.find((n) => n === patch.limit) ?? old.limit,
    timing: TS_TIMINGS.find((k) => k === patch.timing) ?? old.timing,
  };
  const oldPins = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) oldPins.set(tsPinKey(comp, p), p);
  const make = (key: string, type: 'input' | 'output'): CircuitPin => {
    const prev = oldPins.get(key);
    const base: CircuitPin = prev ?? { id: `${comp.id}_${key}`, name: TS_PIN_LABELS[key], type, value: 'X', x: comp.x, y: comp.y };
    return { ...pinWithWidth(base, PIN_WIDTHS[key] ?? 1), name: TS_PIN_LABELS[key] };
  };
  return {
    ...comp,
    inputs: TS_INPUT_KEYS.map((k) => make(k, 'input')),
    outputs: TS_OUTPUT_KEYS.map((k) => make(k, 'output')),
    state: { ...comp.state, part: tsPartState(cfg, tsRunOf(comp)) },
  };
}
