// VGA timing generator model: settings, pins, layout and the counters.
//
// Two counters, one pixel per clock: X counts the pixels of a line (0 .. hTotal - 1), Y the lines of a frame
// (0 .. vTotal - 1, one step when X wraps). Everything else is decoded from them:
//   HS  at its active level while width + hfp <= X < width + hfp + hs (the horizontal sync pulse)
//   VS  at its active level while height + vfp <= Y < height + vfp + vs (the vertical sync pulse)
//   DE  1 while X < width and Y < height: the pixel is visible ("display enable"); 0 in the porches and pulses
//   FS  1 for the first pixel of a frame only (X = 0, Y = 0)
// On a rising clock edge the counters step; with RST at 1 they go back to 0 instead (a synchronous reset).
// The state is the two counters and the settings in comp.state.part (a new object on every change).
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { pinWithWidth } from '../shared/widePin';
import { counterBits, hTotalOf, timingOfMode, vgaMode, VGA_H_TOTAL_MAX, VGA_MODES, VGA_V_TOTAL_MAX, vTotalOf, type VgaTiming } from './modes';

/** The settings: a mode of the table, or 'custom' with its own numbers */
export interface VgaGenConfig {
  mode: string;
  hPol: 0 | 1;
  vPol: 0 | 1;
  /** Custom timing: width, front porch, sync, back porch; then the same in lines */
  custom: readonly number[];
}

/** What the part keeps in comp.state.part: its settings and its counters */
export interface VgaGenState extends VgaGenConfig {
  x: number;
  y: number;
}

export const CUSTOM_KEYS = ['width', 'hfp', 'hs', 'hbp', 'height', 'vfp', 'vs', 'vbp'] as const;
/** A small custom timing to start from (8 x 6 pixels, so a frame is 12 x 9 = 108 clocks) */
const CUSTOM_DEFAULT = [8, 1, 2, 1, 6, 1, 1, 1];

const clampInt = (n: unknown, lo: number, hi: number, dflt: number): number => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : dflt;
};

/** A custom timing kept within the limits: every number at least 1, the totals at most VGA_H/V_TOTAL_MAX */
export function fitCustom(c: readonly unknown[] | undefined): number[] {
  const n = CUSTOM_DEFAULT.map((d, i) => clampInt(c?.[i], 1, i < 4 ? VGA_H_TOTAL_MAX : VGA_V_TOTAL_MAX, d));
  for (const [from, max] of [[0, VGA_H_TOTAL_MAX], [4, VGA_V_TOTAL_MAX]] as const) {
    // too long: the visible part gives way
    const over = n[from] + n[from + 1] + n[from + 2] + n[from + 3] - max;
    if (over > 0) n[from] = Math.max(1, n[from] - over);
  }
  return n;
}

export function getGenConfig(comp: CircuitComponentInstance): VgaGenConfig {
  const s = (comp.state.part ?? {}) as Partial<VgaGenState>;
  const mode = s.mode === 'custom' || vgaMode(s.mode ?? '') ? s.mode! : '160x120';
  const m = vgaMode(mode);
  return {
    mode,
    hPol: s.hPol === 0 || s.hPol === 1 ? s.hPol : (m?.hPol ?? 0),
    vPol: s.vPol === 0 || s.vPol === 1 ? s.vPol : (m?.vPol ?? 0),
    custom: fitCustom(s.custom),
  };
}

/** The timing the settings give */
export function genTiming(cfg: VgaGenConfig): VgaTiming {
  const m = vgaMode(cfg.mode);
  if (m) return { ...timingOfMode(m), hPol: cfg.hPol, vPol: cfg.vPol };
  const c = cfg.custom;
  return { width: c[0], hfp: c[1], hs: c[2], hbp: c[3], height: c[4], vfp: c[5], vs: c[6], vbp: c[7], hPol: cfg.hPol, vPol: cfg.vPol };
}

/** The counters of a part (0, 0 at power-on) */
export function genCounters(comp: CircuitComponentInstance): { x: number; y: number } {
  const s = comp.state.part as Partial<VgaGenState> | undefined;
  return { x: s?.x ?? 0, y: s?.y ?? 0 };
}

/** The part state for settings and counters, its keys always in this order */
export function genState(cfg: VgaGenConfig, x: number, y: number): VgaGenState {
  return { mode: cfg.mode, hPol: cfg.hPol, vPol: cfg.vPol, custom: cfg.custom, x, y };
}

/** The outputs decoded from the counters */
export function genOutputs(t: VgaTiming, x: number, y: number): { hs: 0 | 1; vs: 0 | 1; de: 0 | 1; fs: 0 | 1 } {
  const hIn = x >= t.width + t.hfp && x < t.width + t.hfp + t.hs;
  const vIn = y >= t.height + t.vfp && y < t.height + t.vfp + t.vs;
  return {
    hs: (hIn ? t.hPol : 1 - t.hPol) as 0 | 1,
    vs: (vIn ? t.vPol : 1 - t.vPol) as 0 | 1,
    de: x < t.width && y < t.height ? 1 : 0,
    fs: x === 0 && y === 0 ? 1 : 0,
  };
}

/** The counters after one clock edge (RST: back to 0); counters out of range (new settings) start over */
export function genNext(t: VgaTiming, x: number, y: number, rst: boolean): { x: number; y: number } {
  if (rst) return { x: 0, y: 0 };
  const ht = hTotalOf(t);
  const vt = vTotalOf(t);
  if (x >= ht || y >= vt) return { x: 0, y: 0 };
  if (x + 1 < ht) return { x: x + 1, y };
  return { x: 0, y: y + 1 < vt ? y + 1 : 0 };
}

/**
 * The part state after one evaluation: on a rising edge the counters step (or reset); the same object when nothing
 * changes
 */
export function genStep(comp: CircuitComponentInstance, edge: boolean, rst: boolean): unknown {
  const part = comp.state.part as VgaGenState | undefined;
  if (!edge) return part;
  const cfg = getGenConfig(comp);
  const { x, y } = genCounters(comp);
  const n = genNext(genTiming(cfg), x, y, rst);
  return part && n.x === x && n.y === y ? part : genState(cfg, n.x, n.y);
}

// ---- Pins and layout

/** Key of a pin inside its part ('clk', 'hs', ...): the pin id without the part id prefix */
export const genPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

export const GEN_INPUT_KEYS = ['clk', 'rst'] as const;
export const GEN_OUTPUT_KEYS = ['hs', 'vs', 'de', 'x', 'y', 'fs'] as const;
const PIN_LABELS: Record<string, string> = { clk: 'CLK', rst: 'RST', hs: 'HS', vs: 'VS', de: 'DE', x: 'X', y: 'Y', fs: 'FS' };

/** Width of a pin for a timing: X and Y as wide as their counters, the rest 1 bit */
export function genPinWidth(key: string, t: VgaTiming): number {
  if (key === 'x') return counterBits(hTotalOf(t));
  if (key === 'y') return counterBits(vTotalOf(t));
  return 1;
}

/** Body size and pin points (unrotated, from the top-left corner): inputs on the left, outputs on the right */
export const GEN_WIDTH = 140;
export const GEN_HEIGHT = 140;
export const GEN_PINS: Record<string, { x: number; y: number }> = {
  clk: { x: 0, y: 40 },
  rst: { x: 0, y: 100 },
  hs: { x: GEN_WIDTH, y: 20 },
  vs: { x: GEN_WIDTH, y: 40 },
  de: { x: GEN_WIDTH, y: 60 },
  x: { x: GEN_WIDTH, y: 80 },
  y: { x: GEN_WIDTH, y: 100 },
  fs: { x: GEN_WIDTH, y: 120 },
};

type DefaultPin = { id: string; name: string; type: 'input' | 'output'; relX: number; relY: number; width?: number };

/** The default pins (the catalog entry) */
export function defaultGen(): { inputs: DefaultPin[]; outputs: DefaultPin[] } {
  const t = genTiming(getGenConfig({ state: {} } as CircuitComponentInstance));
  const pin = (k: string, type: 'input' | 'output'): DefaultPin => {
    const w = genPinWidth(k, t);
    return { id: k, name: PIN_LABELS[k], type, relX: GEN_PINS[k].x, relY: GEN_PINS[k].y, ...(w > 1 ? { width: w } : {}) };
  };
  return { inputs: GEN_INPUT_KEYS.map((k) => pin(k, 'input')), outputs: GEN_OUTPUT_KEYS.map((k) => pin(k, 'output')) };
}

export function genPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const at = (p: CircuitPin) => GEN_PINS[genPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: comp.outputs.map(at) };
}

/**
 * New settings: the pins keep their ids, X and Y take the widths of the new counters, the counters start over when
 * the timing changed. A new mode takes that mode's polarities unless the patch gives its own. The pins are not
 * placed: the caller places them.
 */
export function configureGen(comp: CircuitComponentInstance, patch: Partial<VgaGenConfig>): CircuitComponentInstance {
  const old = getGenConfig(comp);
  const mode = patch.mode === 'custom' || vgaMode(patch.mode ?? '') ? patch.mode! : old.mode;
  const m = vgaMode(mode);
  const modeChanged = mode !== old.mode;
  const cfg: VgaGenConfig = {
    mode,
    hPol: patch.hPol ?? (modeChanged && m ? m.hPol : old.hPol),
    vPol: patch.vPol ?? (modeChanged && m ? m.vPol : old.vPol),
    custom: fitCustom(patch.custom ?? old.custom),
  };
  const t = genTiming(cfg);
  const { x, y } = genCounters(comp);
  const keep = x < hTotalOf(t) && y < vTotalOf(t) && hTotalOf(t) === hTotalOf(genTiming(old)) && vTotalOf(t) === vTotalOf(genTiming(old));
  const oldPins = new Map<string, CircuitPin>();
  for (const p of [...comp.inputs, ...comp.outputs]) oldPins.set(genPinKey(comp, p), p);
  const make = (key: string, type: 'input' | 'output'): CircuitPin => {
    const prev = oldPins.get(key);
    const base: CircuitPin = prev ?? { id: `${comp.id}_${key}`, name: PIN_LABELS[key], type, value: 'X', x: comp.x, y: comp.y };
    return { ...pinWithWidth(base, genPinWidth(key, t)), name: PIN_LABELS[key] };
  };
  return {
    ...comp,
    inputs: GEN_INPUT_KEYS.map((k) => make(k, 'input')),
    outputs: GEN_OUTPUT_KEYS.map((k) => make(k, 'output')),
    state: { ...comp.state, part: genState(cfg, keep ? x : 0, keep ? y : 0) },
  };
}

/** Mode ids in the attribute's order: the table's, then 'custom' */
export const GEN_MODE_IDS = [...VGA_MODES.map((m) => m.id), 'custom'];
