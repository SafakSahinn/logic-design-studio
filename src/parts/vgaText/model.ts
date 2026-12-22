// VGA text controller model: settings, pins, layout, the bus writes and the pixel pipeline.
//
// The screen is a grid of character cells. Each cell is one 16-bit word of the character memory:
//   bits 7-0    character code (the font ROM, font.ts)
//   bits 11-8   foreground colour (0-15, the 16-colour VGA palette)
//   bits 15-12  background colour (0-15; real VGA used bit 15 for blinking, here all 16 colours can be backgrounds)
// The memory is written through a simple bus on the rising clock edge while WE is 1: with RS = 0, DATA goes into cell
// ADDR (cells are numbered row by row from the top left: row * columns + column); with RS = 1, ADDR picks a register:
//   0 CURSOR    the cell the cursor is on
//   1 STYLE     bit 0 cursor shown, bit 1 blinking, bit 2 a block (else an underline in the last two pixel rows)
//   2 START     the cell shown at the top left (the CRTC's start address: hardware scrolling, the cells wrap around)
//   3 FILL      writes DATA into every cell (a helper real VGA did not have: clears the screen in one clock)
// The pixel pipeline (what a real text mode does for every pixel, here on the pixel coordinates PX / PY from a VGA
// timing generator in the same mode): column = PX / 8 and row = PY / font height pick the cell (counters -> character
// memory), its code and the pixel row pick a byte of the font ROM, PX mod 8 picks the bit of that byte (real hardware
// loads the byte into a shift register that shifts out one bit per pixel), and the bit picks the foreground or the
// background colour of the cell. Outside the visible area the colour is black (blanking). The cursor blinks with a
// count of frames (PY going back to a smaller value on a clock edge): 16 frames on, 16 off, as on VGA.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { MEM_PAGE_SIZE } from '../shared/ram';
import { pinWithWidth } from '../shared/widePin';
import { counterBits, hTotalOf, timingOfMode, vgaMode, vTotalOf } from '../vgaTiming/modes';
import { fontRow } from './font';

export interface TextLayout {
  id: string;
  cols: number;
  rows: number;
  /** Pixel rows per character: 8 (the 8 x 8 font) or 16 (each font row twice) */
  fontH: 8 | 16;
  /** The VGA mode whose visible area it fills */
  mode: string;
}

export const TEXT_LAYOUTS: readonly TextLayout[] = [
  { id: '80x25', cols: 80, rows: 25, fontH: 16, mode: '640x400' },
  { id: '80x30', cols: 80, rows: 30, fontH: 16, mode: '640x480' },
  { id: '40x25', cols: 40, rows: 25, fontH: 8, mode: '320x200' },
  { id: '40x30', cols: 40, rows: 30, fontH: 8, mode: '320x240' },
  { id: '20x15', cols: 20, rows: 15, fontH: 8, mode: '160x120' },
];

/** The 16-colour VGA palette (0xRRGGBB) */
export const TEXT_PALETTE: readonly number[] = [
  0x000000, 0x0000aa, 0x00aa00, 0x00aaaa, 0xaa0000, 0xaa00aa, 0xaa5500, 0xaaaaaa,
  0x555555, 0x5555ff, 0x55ff55, 0x55ffff, 0xff5555, 0xff55ff, 0xffff55, 0xffffff,
];

export const TEXT_REG = { CURSOR: 0, STYLE: 1, START: 2, FILL: 3 } as const;
export const STYLE_SHOWN = 1;
export const STYLE_BLINK = 2;
export const STYLE_BLOCK = 4;

/** A cell word: character, foreground, background */
export const textCell = (ch: number, fg: number, bg = 0): number => (ch & 255) | ((fg & 15) << 8) | ((bg & 15) << 12);

export interface TextConfig {
  layout: string;
  /** Bits per colour output */
  bits: number;
  /** Grid units per screen pixel on the canvas */
  scale: number;
}

/** The registers and the frame count */
export interface TextRegs {
  cursor: number;
  style: number;
  start: number;
  /** Frames counted (for the blink) and PY at the last clock edge (-1: none) */
  frames: number;
  lastPy: number;
}

export const TEXT_POWER_ON: TextRegs = Object.freeze({ cursor: 0, style: STYLE_SHOWN | STYLE_BLINK, start: 0, frames: 0, lastPy: -1 });

/** What the part keeps in comp.state.part: settings and registers (the cells are in comp.state.memPages) */
export interface TextPartState extends TextConfig {
  regs: TextRegs;
}

export const TEXT_BITS = [1, 2, 4, 8] as const;
export const TEXT_SCALES = [0.5, 1, 2] as const;

export const textLayout = (cfg: TextConfig): TextLayout => TEXT_LAYOUTS.find((l) => l.id === cfg.layout)!;
export const textCells = (l: TextLayout): number => l.cols * l.rows;

export function getTextConfig(comp: CircuitComponentInstance): TextConfig {
  const s = (comp.state.part ?? {}) as Partial<TextPartState>;
  return {
    layout: TEXT_LAYOUTS.some((l) => l.id === s.layout) ? s.layout! : '80x25',
    bits: TEXT_BITS.includes(s.bits as never) ? s.bits! : 4,
    scale: TEXT_SCALES.includes(s.scale as never) ? s.scale! : 1,
  };
}

export const textRegsOf = (comp: CircuitComponentInstance): TextRegs => (comp.state.part as TextPartState | undefined)?.regs ?? TEXT_POWER_ON;

export function textPartState(cfg: TextConfig, regs: TextRegs): TextPartState {
  return { layout: cfg.layout, bits: cfg.bits, scale: cfg.scale, regs };
}

/** Cell i of a memory (pages of MEM_PAGE_SIZE words) */
export const cellOf = (pages: Record<string, number[]> | undefined, i: number): number => pages?.[Math.floor(i / MEM_PAGE_SIZE)]?.[i % MEM_PAGE_SIZE] ?? 0;

/** Where the bus writes go: one cell (written only when it differs) */
export interface TextMemory {
  read(i: number): number;
  write(i: number, word: number): void;
}

/**
 * One rising clock edge: the frame count from PY (-1 undefined) and, while WE is 1 with ADDR and DATA defined (-1
 * undefined), a write. Returns the registers after it (the same object when nothing changed).
 */
export function textEdge(l: TextLayout, regs: TextRegs, we: boolean, rs: boolean, addr: number, data: number, py: number, mem: TextMemory): TextRegs {
  let r = regs;
  const set = (patch: Partial<TextRegs>) => {
    for (const k of Object.keys(patch) as (keyof TextRegs)[])
      if (r[k] !== patch[k]) {
        r = { ...r, ...patch };
        return;
      }
  };
  if (py >= 0 && r.lastPy >= 0 && py < r.lastPy) set({ frames: (r.frames + 1) & 0xffff });
  set({ lastPy: py });
  if (!we || addr < 0 || data < 0) return r;
  const n = textCells(l);
  const d = data & 0xffff;
  if (!rs) {
    if (addr < n) mem.write(addr, d);
  } else {
    switch (addr & 3) {
      case TEXT_REG.CURSOR:
        set({ cursor: d });
        break;
      case TEXT_REG.STYLE:
        set({ style: d & 7 });
        break;
      case TEXT_REG.START:
        set({ start: d % n });
        break;
      case TEXT_REG.FILL:
        for (let i = 0; i < n; i++) mem.write(i, d);
        break;
    }
  }
  return r;
}

/** The cell index shown at a screen row and column (the start address, wrapping around) */
export const shownCell = (l: TextLayout, regs: TextRegs, row: number, col: number): number => (regs.start + row * l.cols + col) % textCells(l);

/** Whether the cursor covers pixel row `gy` of its cell now (blink phase from the frame count) */
export function cursorCovers(l: TextLayout, regs: TextRegs, gy: number, blinkOn: boolean): boolean {
  if (!(regs.style & STYLE_SHOWN)) return false;
  if (regs.style & STYLE_BLINK && !blinkOn) return false;
  return regs.style & STYLE_BLOCK ? true : gy >= l.fontH - 2;
}

/** Colour (0xRRGGBB) of pixel (px, py) (-1: undefined, black) */
export function textPixel(l: TextLayout, regs: TextRegs, read: (i: number) => number, px: number, py: number): number {
  const w = l.cols * 8;
  const h = l.rows * l.fontH;
  if (px < 0 || py < 0 || px >= w || py >= h) return 0;
  const col = px >> 3;
  const row = Math.floor(py / l.fontH);
  const gy = py % l.fontH;
  const cell = shownCell(l, regs, row, col);
  const word = read(cell);
  let on = (fontRow(word & 255, l.fontH === 16 ? gy >> 1 : gy) >> (7 - (px & 7))) & 1;
  if (cell === regs.cursor % textCells(l) && cursorCovers(l, regs, gy, ((regs.frames >> 4) & 1) === 0)) on ^= 1;
  return TEXT_PALETTE[on ? (word >> 8) & 15 : (word >> 12) & 15];
}

/** A 0xRRGGBB colour as the three output channels of `bits` bits */
export const textChannels = (rgb: number, bits: number): [number, number, number] => [
  ((rgb >> 16) & 255) >> (8 - bits),
  ((rgb >> 8) & 255) >> (8 - bits),
  (rgb & 255) >> (8 - bits),
];

// ---- Pins and layout

export const textPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

export const TEXT_INPUT_KEYS = ['clk', 'we', 'rs', 'addr', 'data', 'px', 'py'] as const;
export const TEXT_OUTPUT_KEYS = ['r', 'g', 'b'] as const;
const PIN_LABELS: Record<string, string> = { clk: 'CLK', we: 'WE', rs: 'RS', addr: 'ADDR', data: 'DATA', px: 'PX', py: 'PY', r: 'R', g: 'G', b: 'B' };

/** Width of a pin: ADDR as the cells need (at least 2 bits, for the registers), PX / PY as the mode's counters */
export function textPinWidth(key: string, cfg: TextConfig): number {
  const l = textLayout(cfg);
  const t = timingOfMode(vgaMode(l.mode)!);
  switch (key) {
    case 'addr':
      return Math.max(2, counterBits(textCells(l)));
    case 'data':
      return 16;
    case 'px':
      return counterBits(hTotalOf(t));
    case 'py':
      return counterBits(vTotalOf(t));
    case 'r':
    case 'g':
    case 'b':
      return cfg.bits;
    default:
      return 1;
  }
}

/** Body size, screen box and pins: the screen 14 in, every pin along the bottom edge (outputs at the right end) */
export function textGeometry(cfg: TextConfig): { width: number; height: number; screen: { x: number; y: number; width: number; height: number }; pins: Record<string, { x: number; y: number }> } {
  const l = textLayout(cfg);
  const sw = l.cols * 8 * cfg.scale;
  const sh = l.rows * l.fontH * cfg.scale;
  const width = Math.max(300, Math.ceil((sw + 28) / 20) * 20);
  const height = Math.ceil((sh + 44) / 20) * 20;
  const at = (x: number) => ({ x, y: height });
  return {
    width,
    height,
    screen: { x: 14, y: 14, width: sw, height: sh },
    pins: {
      clk: at(40),
      we: at(60),
      rs: at(80),
      addr: at(100),
      data: at(120),
      px: at(160),
      py: at(180),
      r: at(width - 80),
      g: at(width - 60),
      b: at(width - 40),
    },
  };
}

type DefaultPin = { id: string; name: string; type: 'input' | 'output'; relX: number; relY: number; width?: number };

export function defaultText(): { width: number; height: number; inputs: DefaultPin[]; outputs: DefaultPin[] } {
  const cfg = getTextConfig({ state: {} } as CircuitComponentInstance);
  const g = textGeometry(cfg);
  const pin = (k: string, type: 'input' | 'output'): DefaultPin => {
    const w = textPinWidth(k, cfg);
    return { id: k, name: PIN_LABELS[k], type, relX: g.pins[k].x, relY: g.pins[k].y, ...(w > 1 ? { width: w } : {}) };
  };
  return { width: g.width, height: g.height, inputs: TEXT_INPUT_KEYS.map((k) => pin(k, 'input')), outputs: TEXT_OUTPUT_KEYS.map((k) => pin(k, 'output')) };
}

export function textSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = textGeometry(getTextConfig(comp));
  return { width: g.width, height: g.height };
}

export function textPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = textGeometry(getTextConfig(comp));
  const at = (p: CircuitPin) => g.pins[textPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/**
 * New settings; the pins keep their ids and take their new widths. A new layout starts the registers and the cells
 * over (power-on); the other settings keep them. The pins are not placed: the caller places them.
 */
export function configureText(comp: CircuitComponentInstance, patch: Partial<TextConfig>): CircuitComponentInstance {
  const old = getTextConfig(comp);
  const cfg: TextConfig = {
    layout: TEXT_LAYOUTS.some((l) => l.id === patch.layout) ? patch.layout! : old.layout,
    bits: TEXT_BITS.includes(patch.bits as never) ? patch.bits! : old.bits,
    scale: TEXT_SCALES.includes(patch.scale as never) ? patch.scale! : old.scale,
  };
  const fresh = cfg.layout !== old.layout;
  const oldPins = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) oldPins.set(textPinKey(comp, p), p);
  const make = (key: string, type: 'input' | 'output'): CircuitPin => {
    const prev = oldPins.get(key);
    const base: CircuitPin = prev ?? { id: `${comp.id}_${key}`, name: PIN_LABELS[key], type, value: 'X', x: comp.x, y: comp.y };
    return { ...pinWithWidth(base, textPinWidth(key, cfg)), name: PIN_LABELS[key] };
  };
  const state = { ...comp.state, part: textPartState(cfg, fresh ? TEXT_POWER_ON : textRegsOf(comp)) };
  if (fresh) delete state.memPages;
  return { ...comp, inputs: TEXT_INPUT_KEYS.map((k) => make(k, 'input')), outputs: TEXT_OUTPUT_KEYS.map((k) => make(k, 'output')), state };
}
