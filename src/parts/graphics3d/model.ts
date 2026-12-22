// 3D graphics chip model: settings, pins, layout and the command processor.
//
// The chip takes one command per rising clock edge while WE is 1 (an unwired WE counts as 1): CMD (4 bits) picks the
// command, DATA (16 bits) is its argument. RST at 1 puts the chip back to power-on at once (asynchronous).
//
//   0 NOP            nothing
//   1 CLEAR          starts a new picture in the back buffer, filled with colour DATA (the depth buffer cleared too)
//   2 COLOUR         drawing colour = DATA (in the colour model; masked to its bit count)
//   3/4/5 ROT_X/Y/Z  rotation about X / Y / Z = DATA bits 7:0 (0..255 = 0..360 degrees)
//   6 SCALE          size = DATA / 256 (unsigned 8.8 fixed point; 256 = 1.0, the power-on value)
//   7/8/9 POS_X/Y/Z  position = DATA as a signed 8.8 number (X right, Y up, Z away from the viewer)
//   10 DRAW          draws shape DATA bits 2:0 (0 triangle, 1 square, 2 pyramid, 3 cube; 4-7 nothing) in mode
//                    DATA bits 5:4 (0 flat shaded, 1 solid colour, 2 wireframe with every edge, 3 wireframe with the
//                    edges of the visible faces only) with the current colour, rotation, size and position
//   11/12 VERTEX_X/Y latch the X / Y of a custom vertex (signed 8.8)
//   13 VERTEX_Z      pushes the vertex (latched X, latched Y, DATA as Z); the chip keeps the last three
//   14 TRIANGLE      draws the last three vertices as a triangle with the current transform; mode in DATA bits 5:4
//                    as DRAW, DATA bit 6 = one-sided (its back face is culled)
//   15 PRESENT       shows the back buffer: the screen never shows a picture half drawn. The back buffer keeps its
//                    picture, so the next frame starts with CLEAR or draws on top
//
// The pictures are kept as display lists (every command that draws, with the transform it was given): the back
// buffer is the list since the last CLEAR, the screen the list at the last PRESENT. render.ts turns a list into
// pixels with integer fixed-point math only (a sine table, a perspective divide and an edge-function rasterizer with a
// depth buffer), so the state stays small and the engine and the compiled kernel keep exactly the same state. Lists
// are immutable: a new command makes a new list, so the state can be shared with earlier steps and undo history.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { VIDEO_COLOR_MODELS, type VideoColorModel } from '../rgbVideo/model';
import { pinWithWidth } from '../shared/widePin';

/** n rounded and kept within lo..hi */
const clampRange = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(n)));

export const G3D_CMD = {
  NOP: 0,
  CLEAR: 1,
  COLOUR: 2,
  ROT_X: 3,
  ROT_Y: 4,
  ROT_Z: 5,
  SCALE: 6,
  POS_X: 7,
  POS_Y: 8,
  POS_Z: 9,
  DRAW: 10,
  VERTEX_X: 11,
  VERTEX_Y: 12,
  VERTEX_Z: 13,
  TRIANGLE: 14,
  PRESENT: 15,
} as const;

export const G3D_SHAPES = ['triangle', 'square', 'pyramid', 'cube'] as const;
export const G3D_MODE_SHADED = 0;
export const G3D_MODE_SOLID = 1;
export const G3D_MODE_WIRE = 2;
export const G3D_MODE_WIRE_VISIBLE = 3;
/** DATA of DRAW: shape id and mode */
export const g3dDrawData = (shape: number, mode = G3D_MODE_SHADED): number => (shape & 7) | ((mode & 3) << 4);
/** DATA of TRIANGLE: mode and one-sided */
export const g3dTriangleData = (mode = G3D_MODE_SHADED, oneSided = false): number => ((mode & 3) << 4) | (oneSided ? 64 : 0);

/** The most commands that draw a back buffer holds between two CLEARs; further draws are dropped */
export const G3D_LIST_MAX = 1024;

/** One drawing command of a display list (see G3dRun.back) */
export type G3dEntry = readonly number[];
/**
 * Entry layouts:
 *   [0, colour]                                                       CLEAR
 *   [1, shape, mode, colour, rx, ry, rz, scale, px, py, pz]           DRAW
 *   [2, mode + 4 * oneSided, colour, rx, ry, rz, scale, px, py, pz, x0, y0, z0, x1, y1, z1, x2, y2, z2]  TRIANGLE
 */
export const G3D_ENTRY_CLEAR = 0;
export const G3D_ENTRY_SHAPE = 1;
export const G3D_ENTRY_TRIANGLE = 2;

/** Run state: the registers, the vertices pushed, the back buffer and the picture on the screen */
export interface G3dRun {
  colour: number;
  rx: number;
  ry: number;
  rz: number;
  scale: number;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  /** The last three vertices pushed (x, y, z each), oldest first; fewer before three were pushed */
  verts: readonly number[];
  /** Display list since the last CLEAR */
  back: readonly G3dEntry[];
  /** Display list shown on the screen (the back buffer at the last PRESENT) */
  front: readonly G3dEntry[];
  /** PRESENTs since power-on */
  frames: number;
}

const EMPTY: readonly G3dEntry[] = Object.freeze([]);
const NO_VERTS: readonly number[] = Object.freeze([]);

/** Power-on registers: white (all ones), no rotation, size 1.0, at the origin */
export const G3D_POWER_ON: G3dRun = Object.freeze({
  colour: 0xffff,
  rx: 0,
  ry: 0,
  rz: 0,
  scale: 256,
  px: 0,
  py: 0,
  pz: 0,
  vx: 0,
  vy: 0,
  verts: NO_VERTS,
  back: EMPTY,
  front: EMPTY,
  frames: 0,
});

const signed16 = (d: number): number => ((d & 0xffff) >= 0x8000 ? (d & 0xffff) - 0x10000 : d & 0xffff);

/** run with `patch`, or run itself when nothing differs (undefined stays undefined: power-on) */
function patched(run: G3dRun | undefined, patch: Partial<G3dRun>): G3dRun | undefined {
  const r = run ?? G3D_POWER_ON;
  for (const k of Object.keys(patch) as (keyof G3dRun)[]) if (r[k] !== patch[k]) return { ...r, ...patch };
  return run;
}

/**
 * One command (CMD and DATA as numbers, both defined): the run after it, the same object when nothing changes.
 * `undefined` is the power-on state.
 */
export function g3dCommand(run: G3dRun | undefined, cmd: number, data: number): G3dRun | undefined {
  const r = run ?? G3D_POWER_ON;
  const d = data & 0xffff;
  switch (cmd & 15) {
    case G3D_CMD.CLEAR:
      return { ...r, back: [[G3D_ENTRY_CLEAR, d]] };
    case G3D_CMD.COLOUR:
      return patched(run, { colour: d });
    case G3D_CMD.ROT_X:
      return patched(run, { rx: d & 255 });
    case G3D_CMD.ROT_Y:
      return patched(run, { ry: d & 255 });
    case G3D_CMD.ROT_Z:
      return patched(run, { rz: d & 255 });
    case G3D_CMD.SCALE:
      return patched(run, { scale: d });
    case G3D_CMD.POS_X:
      return patched(run, { px: signed16(d) });
    case G3D_CMD.POS_Y:
      return patched(run, { py: signed16(d) });
    case G3D_CMD.POS_Z:
      return patched(run, { pz: signed16(d) });
    case G3D_CMD.DRAW: {
      const shape = d & 7;
      if (shape >= G3D_SHAPES.length || r.back.length >= G3D_LIST_MAX) return run;
      const entry = [G3D_ENTRY_SHAPE, shape, (d >> 4) & 3, r.colour, r.rx, r.ry, r.rz, r.scale, r.px, r.py, r.pz];
      return { ...r, back: [...r.back, entry] };
    }
    case G3D_CMD.VERTEX_X:
      return patched(run, { vx: signed16(d) });
    case G3D_CMD.VERTEX_Y:
      return patched(run, { vy: signed16(d) });
    case G3D_CMD.VERTEX_Z:
      return { ...r, verts: [...r.verts, r.vx, r.vy, signed16(d)].slice(-9) };
    case G3D_CMD.TRIANGLE: {
      if (r.verts.length < 9 || r.back.length >= G3D_LIST_MAX) return run;
      const flags = ((d >> 4) & 3) | (d & 64 ? 4 : 0);
      const entry = [G3D_ENTRY_TRIANGLE, flags, r.colour, r.rx, r.ry, r.rz, r.scale, r.px, r.py, r.pz, ...r.verts];
      return { ...r, back: [...r.back, entry] };
    }
    case G3D_CMD.PRESENT:
      return { ...r, front: r.back, frames: r.frames + 1 };
    default:
      return run;
  }
}

// ---- Settings

export type G3dColorModel = Exclude<VideoColorModel, 'rgb888'>;
/** The RGB video's colour models that fit in the 16-bit DATA input */
export const G3D_COLOR_MODELS = VIDEO_COLOR_MODELS.filter((m) => m.bits <= 16) as { id: G3dColorModel; circ: string; bits: number }[];
export const G3D_RESOLUTIONS: readonly [number, number][] = [
  [32, 32], [64, 64], [128, 128], [160, 120], [256, 192], [256, 256],
];
export const G3D_SCALE_MAX = 4;

export interface G3dConfig {
  width: number;
  height: number;
  color: G3dColorModel;
  scale: number;
}

/** What the part keeps in comp.state.part: its settings and, once it ran a command, its run state */
export interface G3dPartState extends G3dConfig {
  run?: G3dRun;
}

export function getG3dConfig(comp: CircuitComponentInstance): G3dConfig {
  const s = (comp.state.part ?? {}) as Partial<G3dPartState>;
  const res = G3D_RESOLUTIONS.find(([w, h]) => w === s.width && h === s.height) ?? [64, 64];
  return {
    width: res[0],
    height: res[1],
    color: G3D_COLOR_MODELS.some((m) => m.id === s.color) ? s.color! : 'rgb565',
    scale: clampRange(s.scale ?? 2, 1, G3D_SCALE_MAX),
  };
}

/** The run state of a part (undefined: power-on) */
export const g3dRunOf = (comp: CircuitComponentInstance): G3dRun | undefined => (comp.state.part as G3dPartState | undefined)?.run;

/** The part state for settings and a run, its keys always in this order */
export function g3dPartState(cfg: G3dConfig, run: G3dRun | undefined): G3dPartState {
  const s: G3dPartState = { width: cfg.width, height: cfg.height, color: cfg.color, scale: cfg.scale };
  if (run) s.run = run;
  return s;
}

/**
 * The part state after one evaluation: RST at 1 goes back to power-on; otherwise a write (a clock edge with WE at 1
 * and CMD and DATA defined, -1 = undefined) runs the command. The same object when nothing changes.
 */
export function g3dStep(comp: CircuitComponentInstance, rst: boolean, write: boolean, cmd: number, data: number): unknown {
  const part = comp.state.part as G3dPartState | undefined;
  const run = part?.run;
  if (rst) return run ? g3dPartState(getG3dConfig(comp), undefined) : part;
  if (!write || cmd < 0 || data < 0) return part;
  const next = g3dCommand(run, cmd, data);
  return next === run ? part : g3dPartState(getG3dConfig(comp), next);
}

// ---- Pins and layout

/** Key of a pin inside its part ('clk', 'data', ...): the pin id without the part id prefix */
export const g3dPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

export const G3D_PIN_KEYS = ['rst', 'clk', 'we', 'cmd', 'data'] as const;
const PIN_LABELS: Record<string, string> = { rst: 'RST', clk: 'CLK', we: 'WE', cmd: 'CMD', data: 'DATA' };
const PIN_WIDTHS: Record<string, number> = { cmd: 4, data: 16 };

/** Body size and pin points (unrotated, from the top-left corner): the screen 14 in, the pins along the bottom edge */
export function g3dGeometry(cfg: G3dConfig): { width: number; height: number; screen: number; pins: Record<string, { x: number; y: number }> } {
  const screen = 2 * cfg.scale;
  const width = Math.max(200, Math.ceil((screen * cfg.width + 28) / 20) * 20);
  const height = Math.ceil((screen * cfg.height + 44) / 20) * 20;
  const at = (x: number) => ({ x, y: height });
  return { width, height, screen, pins: { rst: at(40), clk: at(60), we: at(80), cmd: at(120), data: at(140) } };
}

type DefaultPin = { id: string; name: string; type: 'input'; relX: number; relY: number; width?: number };

/** The default size and pins (the catalog entry) */
export function defaultG3d(): { width: number; height: number; inputs: DefaultPin[] } {
  const g = g3dGeometry(getG3dConfig({ state: {} } as CircuitComponentInstance));
  return {
    width: g.width,
    height: g.height,
    inputs: G3D_PIN_KEYS.map((k) => ({
      id: k,
      name: PIN_LABELS[k],
      type: 'input' as const,
      relX: g.pins[k].x,
      relY: g.pins[k].y,
      ...(PIN_WIDTHS[k] ? { width: PIN_WIDTHS[k] } : {}),
    })),
  };
}

export function g3dSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = g3dGeometry(getG3dConfig(comp));
  return { width: g.width, height: g.height };
}

export function g3dPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = g3dGeometry(getG3dConfig(comp));
  const at = (p: CircuitPin) => g.pins[g3dPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/**
 * New settings; the pins keep their ids (and their fixed widths), the run state stays (the pictures are display
 * lists, drawn again at the new size or in the new colours). The pins are not placed: the caller places them.
 */
export function configureG3d(comp: CircuitComponentInstance, patch: Partial<G3dConfig>): CircuitComponentInstance {
  const old = getG3dConfig(comp);
  const res = G3D_RESOLUTIONS.find(([w, h]) => w === (patch.width ?? old.width) && h === (patch.height ?? old.height));
  const cfg: G3dConfig = {
    width: res ? res[0] : old.width,
    height: res ? res[1] : old.height,
    color: G3D_COLOR_MODELS.some((m) => m.id === patch.color) ? patch.color! : old.color,
    scale: clampRange(patch.scale ?? old.scale, 1, G3D_SCALE_MAX),
  };
  const oldPins = new Map<string, CircuitPin>();
  for (const p of comp.inputs) oldPins.set(g3dPinKey(comp, p), p);
  const inputs = G3D_PIN_KEYS.map((key): CircuitPin => {
    const prev = oldPins.get(key);
    const base: CircuitPin = prev ?? { id: `${comp.id}_${key}`, name: PIN_LABELS[key], type: 'input', value: 'X', x: comp.x, y: comp.y };
    return { ...pinWithWidth(base, PIN_WIDTHS[key] ?? 1), name: PIN_LABELS[key] };
  });
  return { ...comp, inputs, outputs: [], state: { ...comp.state, part: g3dPartState(cfg, g3dRunOf(comp)) } };
}
