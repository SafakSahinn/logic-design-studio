// VGA monitor model: settings, pins, layout and the sync processor that rebuilds the picture from the signals.
//
// The monitor sees what a real one sees: HS, VS and the colour lines, sampled once per pixel clock (the rising edge
// of CLK; a real monitor makes that clock itself from HS with a PLL). It knows nothing of the circuit's counters:
//   - Polarity: a sync line's active level is the one it spends less time at (the pulse is short), so both polarities
//     work, as on a real multisync monitor. The leading edge of a pulse (into the active level) is the sync event.
//   - Measuring: clocks from one HS edge to the next is the line length, HS edges from one VS edge to the next the
//     frame's line count. A frame whose lines were all as long as the last one and whose line count repeats is stable.
//   - Polarity as soon as it is certain: the first run of a level is cut short by power on, so it is only a lower bound.
//     When the first whole pulse ends shorter than that, it was the pulse: its leading edge (already passed) was the
//     frame start, and the lines since then count from it. A frame is measured one frame after power on, not two.
//   - Locking: a clean frame (every line as long as the one before) whose timing is in the mode table
//     (vgaTiming/modes.ts) locks at once and is shown as that mode, as a monitor's mode table locks a standard mode
//     quickly. Any other timing needs two stable measurements in a row and is then "out of range" (its signal view
//     still shows it). A line or a frame of another length unlocks it at once.
//   - Detecting: before the first lock the frame being measured is drawn already, with the line length measured and the
//     lines counted from the frame start, so the picture builds up while the OSD still says it is detecting; locking
//     on that timing keeps it.
//   - The beam: locked, it follows the sync edges (a line starts at each HS edge, a frame at each VS edge). Unlocked
//     after a lock, it runs on by itself with the old line length and line count, ignoring the sync edges, as a CRT's
//     sweep oscillators do: a signal of another timing then rolls and tears across the screen until the monitor locks
//     on it (after one clean frame of a known mode, two of an unknown one).
//   - No signal: HS has not changed for NO_SIGNAL_CLOCKS clocks (or never did): the monitor forgets the timing and
//     blanks the screen.
// The raster is every sample of a frame, sync and porches included (stride = line length, from the HS edge), each a
// 0xRRGGBB pixel with HS_FLAG / VS_FLAG set while that pulse was active; it is kept in comp.state.videoPages like the
// RGB video's pixels. The picture view shows the mode's visible part (from sync + back porch on), the signal view the
// whole raster with the pulses tinted.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';
import { pinWithWidth } from '../shared/widePin';
import { VGA_H_TOTAL_MAX, VGA_MODES, VGA_V_TOTAL_MAX, hTotalOf, timingOfMode, vgaMode, vgaModeOfTotals, type VgaMode } from '../vgaTiming/modes';

export const MON_NO_SIGNAL = 0;
export const MON_SEARCHING = 1;
export const MON_LOCKED = 2;
export const MON_OUT_OF_RANGE = 3;

/** Clocks without an HS change after which the monitor reports no signal */
export const NO_SIGNAL_CLOCKS = 4096;
/** HS edges without a VS edge after which the line count is forgotten (no vertical sync) */
const V_LOST_LINES = VGA_V_TOTAL_MAX + 64;
/** Run lengths are counted up to this (enough for any frame) */
const RUN_CAP = 1 << 24;

export const HS_FLAG = 1 << 24;
export const VS_FLAG = 1 << 25;

/** The sync processor's registers */
export interface MonRun {
  /** Last sampled HS / VS level (-1: none yet) */
  hs: number;
  vs: number;
  /** Clocks of the current HS level, and of the last high and low run (0: not seen) */
  hRun: number;
  hHi: number;
  hLo: number;
  vRun: number;
  vHi: number;
  vLo: number;
  /** Clocks since the last HS edge (-1: none seen), the last line length measured (0: none) */
  lineLen: number;
  lastLine: number;
  /** A line of the current frame was not as long as the one before it */
  lineVar: boolean;
  /** HS edges since the last VS edge (-1: none seen), the last line count measured (0: none) */
  lines: number;
  lastFrame: number;
  /** Stable frames in a row (see the top of this file) */
  frameOk: number;
  /** HS edges since the last VS level change (for the frame start found after the pulse, see the top of this file) */
  vEdgeLines: number;
  /** Line length the picture is drawn with while detecting (0: none) */
  pvL: number;
  /** MON_NO_SIGNAL .. MON_OUT_OF_RANGE */
  status: number;
  /** Timing locked on (also kept while unlocked: the beam runs on with it): line length, line count, mode id ('' none) */
  lockL: number;
  lockF: number;
  mode: string;
  /** Sync polarities when it locked (active level) */
  hPol: number;
  vPol: number;
  /** Beam position: clock in the line, line in the frame */
  bx: number;
  by: number;
}

export const MON_POWER_ON: MonRun = Object.freeze({
  hs: -1,
  vs: -1,
  hRun: 0,
  hHi: 0,
  hLo: 0,
  vRun: 0,
  vHi: 0,
  vLo: 0,
  lineLen: -1,
  lastLine: 0,
  lineVar: false,
  lines: -1,
  lastFrame: 0,
  frameOk: 0,
  vEdgeLines: 0,
  pvL: 0,
  status: MON_NO_SIGNAL,
  lockL: 0,
  lockF: 0,
  mode: '',
  hPol: 0,
  vPol: 0,
  bx: 0,
  by: 0,
});

/** Active level of a sync line from its last runs: the shorter one (-1 until both levels were seen) */
export const activeLevel = (hi: number, lo: number): number => (hi > 0 && lo > 0 ? (lo <= hi ? 0 : 1) : -1);

/** Where the step's pixels go: write one (index in the raster, value; written only when it differs), clear all */
export interface MonRaster {
  write(i: number, value: number): void;
  clear(): void;
}

/**
 * One sample (a rising clock edge): HS and VS as levels (0 / 1), the colour as 0xRRGGBB. Returns the registers after
 * it (the same object when nothing changed) and writes the beam's pixel / clears the raster through `raster`.
 */
export function monSample(run: MonRun | undefined, hs: number, vs: number, rgb: number, raster: MonRaster): MonRun {
  const prev = run ?? MON_POWER_ON;
  const r: MonRun = { ...prev };

  // ---- HS: runs, polarity, the leading edge
  let hsEdge = false;
  if (r.hs < 0) {
    r.hs = hs;
    r.hRun = 1;
  } else if (hs !== r.hs) {
    if (r.hs === 1) r.hHi = r.hRun;
    else r.hLo = r.hRun;
    r.hs = hs;
    r.hRun = 1;
    hsEdge = hs === activeLevel(r.hHi, r.hLo);
  } else if (r.hRun < RUN_CAP) r.hRun++;
  // ---- VS: the same in clocks
  let vsEdge = false;
  let vsChange = false;
  /** The VS edge was found late (the pulse just ended): the lines since it, -1 none */
  let vsLate = -1;
  if (r.vs < 0) {
    r.vs = vs;
    r.vRun = 1;
  } else if (vs !== r.vs) {
    const known = r.vHi > 0 && r.vLo > 0;
    const ended = r.vs;
    if (r.vs === 1) r.vHi = r.vRun;
    else r.vLo = r.vRun;
    r.vs = vs;
    r.vRun = 1;
    vsChange = true;
    const act = activeLevel(r.vHi, r.vLo);
    vsEdge = vs === act;
    // polarity just found, and the run that ended (whole, shorter than the cut first one) was the pulse
    if (!known && act >= 0 && act === ended) vsLate = 0;
  } else if (r.vRun < RUN_CAP) r.vRun++;

  // ---- No signal: HS stands still
  if (r.hRun > NO_SIGNAL_CLOCKS) {
    if (r.status !== MON_NO_SIGNAL || r.lastLine !== 0 || r.lineLen !== -1) {
      Object.assign(r, { lineLen: -1, lastLine: 0, lineVar: false, lines: -1, lastFrame: 0, frameOk: 0, pvL: 0, status: MON_NO_SIGNAL, lockL: 0, lockF: 0, mode: '', bx: 0, by: 0 });
      raster.clear();
    }
    r.hRun = NO_SIGNAL_CLOCKS + 1;
    // (a VS standing still too stops counting: a steady no signal changes nothing)
    if (r.vRun > NO_SIGNAL_CLOCKS) r.vRun = NO_SIGNAL_CLOCKS + 1;
    return same(prev, r);
  }
  if (r.status === MON_NO_SIGNAL && r.hHi > 0 && r.hLo > 0) r.status = MON_SEARCHING;

  // ---- Line measurement on the HS edge
  if (r.lineLen >= 0) r.lineLen++;
  if (hsEdge) {
    if (r.lineLen > 0) {
      if (r.lastLine > 0 && r.lineLen !== r.lastLine) r.lineVar = true;
      r.lastLine = r.lineLen;
      if ((r.status === MON_LOCKED || r.status === MON_OUT_OF_RANGE) && r.lineLen !== r.lockL) r.status = MON_SEARCHING;
    }
    r.lineLen = 0;
    if (r.lines >= 0) r.lines++;
    if (r.vEdgeLines < RUN_CAP) r.vEdgeLines++;
    if (r.lines > V_LOST_LINES) {
      r.lines = -1;
      r.lastFrame = 0;
      r.frameOk = 0;
      if (r.status !== MON_NO_SIGNAL) r.status = MON_SEARCHING;
    }
  }
  // ---- Frame measurement and locking on the VS edge
  if (vsLate >= 0) {
    vsLate = r.vEdgeLines;
    vsEdge = true;
  }
  if (vsChange) r.vEdgeLines = 0;
  let lockedNow = false;
  if (vsEdge) {
    const late = Math.max(0, vsLate);
    if (r.lines >= 0) {
      const measured = r.lines - late;
      const clean = !r.lineVar && r.lastLine > 0;
      const good = clean && measured === r.lastFrame;
      r.frameOk = good ? r.frameOk + 1 : 0;
      r.lastFrame = measured;
      const wasSynced = r.status === MON_LOCKED || r.status === MON_OUT_OF_RANGE;
      const hPol = Math.max(0, activeLevel(r.hHi, r.hLo));
      const vPol = Math.max(0, activeLevel(r.vHi, r.vLo));
      const m = clean ? vgaModeOfTotals(r.lastLine, measured, hPol, vPol) : undefined;
      if (wasSynced) {
        if (measured !== r.lockF) r.status = MON_SEARCHING;
      } else if (r.frameOk >= 1 || m) {
        const L = r.lastLine;
        const F = measured;
        // the picture drawn while detecting is already this timing's
        if ((L !== r.lockL || F !== r.lockF) && !(r.lockL === 0 && r.pvL === L)) raster.clear();
        Object.assign(r, { status: m ? MON_LOCKED : MON_OUT_OF_RANGE, lockL: L, lockF: F, mode: m?.id ?? '', hPol, vPol, pvL: 0 });
        lockedNow = true;
      }
    }
    r.lineVar = false;
    r.lines = late;
  }

  // ---- The beam
  const L = r.lockL;
  const F = r.lockF;
  if (r.status === MON_LOCKED || r.status === MON_OUT_OF_RANGE) {
    if (lockedNow) {
      r.bx = Math.max(0, r.lineLen);
      r.by = 0;
    } else {
      if (hsEdge) {
        r.bx = 0;
        r.by++;
      } else r.bx++;
      if (vsEdge) r.by = 0;
      // a line or frame longer than the locked one: the sync came late, the beam runs on by itself
      if (r.bx >= L || r.by >= F) {
        r.status = MON_SEARCHING;
        if (r.bx >= L) {
          r.bx = 0;
          r.by++;
        }
        if (r.by >= F) r.by = 0;
      }
    }
  } else if (r.status === MON_SEARCHING && L > 0) {
    r.bx++;
    if (r.bx >= L) {
      r.bx = 0;
      r.by++;
    }
    if (r.by >= F) r.by = 0;
  }
  const flags = () => (hs === activeLevel(r.hHi, r.hLo) ? HS_FLAG : 0) | (vs === activeLevel(r.vHi, r.vLo) ? VS_FLAG : 0);
  if (L > 0 && r.status !== MON_NO_SIGNAL && L <= VGA_H_TOTAL_MAX && r.bx < L && r.by < F) raster.write(r.by * L + r.bx, (rgb & 0xffffff) | flags());
  else if (L === 0 && r.status === MON_SEARCHING && r.lines >= 0 && r.lastLine > 0 && r.lastLine <= VGA_H_TOTAL_MAX) {
    // detecting: the frame being measured, with the line length measured, from the frame start on
    if (r.pvL !== r.lastLine) {
      raster.clear();
      r.pvL = r.lastLine;
    }
    if (r.lineLen >= 0 && r.lineLen < r.pvL && r.lines < VGA_V_TOTAL_MAX) raster.write(r.lines * r.pvL + r.lineLen, (rgb & 0xffffff) | flags());
  }
  return same(prev, r);
}

/** prev when r has the same values (a step that changed nothing keeps its object) */
function same(prev: MonRun, r: MonRun): MonRun {
  for (const k in r) if (r[k as keyof MonRun] !== prev[k as keyof MonRun]) return r;
  return prev;
}

/** A colour channel of `bits` bits (undefined: -1) as 0..255 */
export const channel8 = (value: number, bits: number): number => (value < 0 ? 0 : Math.round(((value & ((1 << bits) - 1)) * 255) / ((1 << bits) - 1)));

// ---- Settings

export const MON_BITS = [1, 2, 4, 8] as const;
export const MON_VIEWS = ['picture', 'signal'] as const;
export const MON_SIZES = ['s', 'm', 'l'] as const;
export type MonView = (typeof MON_VIEWS)[number];
export type MonSize = (typeof MON_SIZES)[number];
const PANEL: Record<MonSize, [number, number]> = { s: [160, 120], m: [320, 240], l: [640, 480] };

export interface MonConfig {
  /** Bits per colour channel */
  bits: number;
  view: MonView;
  size: MonSize;
}

/** What the part keeps in comp.state.part: its settings and, once it sampled, the sync processor's registers */
export interface MonPartState extends MonConfig {
  run?: MonRun;
}

export function getMonConfig(comp: CircuitComponentInstance): MonConfig {
  const s = (comp.state.part ?? {}) as Partial<MonPartState>;
  return {
    bits: MON_BITS.includes(s.bits as never) ? s.bits! : 4,
    view: MON_VIEWS.includes(s.view as never) ? s.view! : 'picture',
    size: MON_SIZES.includes(s.size as never) ? s.size! : 'm',
  };
}

export const monRunOf = (comp: CircuitComponentInstance): MonRun | undefined => (comp.state.part as MonPartState | undefined)?.run;

/** The part state for settings and registers, its keys always in this order */
export function monPartState(cfg: MonConfig, run: MonRun | undefined): MonPartState {
  const s: MonPartState = { bits: cfg.bits, view: cfg.view, size: cfg.size };
  if (run) s.run = run;
  return s;
}

/** The visible window of a mode in the raster: from sync + back porch on */
export const modeWindow = (m: VgaMode): { x: number; y: number; width: number; height: number } => ({ x: m.h[1] + m.h[2], y: m.v[1] + m.v[2], width: m.width, height: m.height });

/** The visible window of the locked mode in the raster */
export function monWindow(run: MonRun | undefined): { x: number; y: number; width: number; height: number } | null {
  const m = run?.mode ? vgaMode(run.mode) : undefined;
  return m ? modeWindow(m) : null;
}

/**
 * While detecting (drawing with pvL): the mode the measurements so far point to. The line length and the polarities
 * seen, and the line count once a frame was measured; none for a timing outside the table.
 */
export function monGuess(run: MonRun | undefined): VgaMode | undefined {
  if (!run || run.pvL <= 0) return undefined;
  const hPol = Math.max(0, activeLevel(run.hHi, run.hLo));
  const vPol = Math.max(0, activeLevel(run.vHi, run.vLo));
  if (run.lastFrame > 0) return vgaModeOfTotals(run.pvL, run.lastFrame, hPol, vPol);
  const same = VGA_MODES.filter((m) => hTotalOf(timingOfMode(m)) === run.pvL);
  return same.find((m) => m.hPol === hPol && m.vPol === vPol) ?? same[0];
}

// ---- Pins and layout

export const monPinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

export const MON_PIN_KEYS = ['clk', 'hs', 'vs', 'r', 'g', 'b'] as const;
const PIN_LABELS: Record<string, string> = { clk: 'CLK', hs: 'HS', vs: 'VS', r: 'R', g: 'G', b: 'B' };
const isColour = (k: string) => k === 'r' || k === 'g' || k === 'b';

/** Body size, panel (screen) box and pin points: the panel 14 in, the status line under it, the pins along the bottom */
export function monGeometry(cfg: MonConfig): { width: number; height: number; panel: { x: number; y: number; width: number; height: number }; pins: Record<string, { x: number; y: number }> } {
  const [pw, ph] = PANEL[cfg.size];
  const width = Math.max(220, Math.ceil((pw + 28) / 20) * 20);
  const height = Math.ceil((ph + 28 + 30) / 20) * 20;
  const at = (x: number) => ({ x, y: height });
  return {
    width,
    height,
    panel: { x: Math.round((width - pw) / 2), y: 14, width: pw, height: ph },
    pins: { clk: at(40), hs: at(80), vs: at(100), r: at(140), g: at(160), b: at(180) },
  };
}

type DefaultPin = { id: string; name: string; type: 'input'; relX: number; relY: number; width?: number };

export function defaultMon(): { width: number; height: number; inputs: DefaultPin[] } {
  const cfg = getMonConfig({ state: {} } as CircuitComponentInstance);
  const g = monGeometry(cfg);
  return {
    width: g.width,
    height: g.height,
    inputs: MON_PIN_KEYS.map((k) => ({
      id: k,
      name: PIN_LABELS[k],
      type: 'input' as const,
      relX: g.pins[k].x,
      relY: g.pins[k].y,
      ...(isColour(k) && cfg.bits > 1 ? { width: cfg.bits } : {}),
    })),
  };
}

export function monSize(comp: CircuitComponentInstance): { width: number; height: number } {
  const g = monGeometry(getMonConfig(comp));
  return { width: g.width, height: g.height };
}

export function monPinPoints(comp: CircuitComponentInstance): { inputs: { x: number; y: number }[]; outputs: { x: number; y: number }[] } {
  const g = monGeometry(getMonConfig(comp));
  const at = (p: CircuitPin) => g.pins[monPinKey(comp, p)] ?? { x: 0, y: 0 };
  return { inputs: comp.inputs.map(at), outputs: [] };
}

/** New settings; the pins keep their ids (R / G / B take the channel width), the registers and the raster stay */
export function configureMon(comp: CircuitComponentInstance, patch: Partial<MonConfig>): CircuitComponentInstance {
  const old = getMonConfig(comp);
  const cfg: MonConfig = {
    bits: MON_BITS.includes(patch.bits as never) ? patch.bits! : old.bits,
    view: MON_VIEWS.includes(patch.view as never) ? patch.view! : old.view,
    size: MON_SIZES.includes(patch.size as never) ? patch.size! : old.size,
  };
  const oldPins = new Map<string, CircuitPin>();
  for (const p of comp.inputs) oldPins.set(monPinKey(comp, p), p);
  const inputs = MON_PIN_KEYS.map((key): CircuitPin => {
    const prev = oldPins.get(key);
    const base: CircuitPin = prev ?? { id: `${comp.id}_${key}`, name: PIN_LABELS[key], type: 'input', value: 'X', x: comp.x, y: comp.y };
    return { ...pinWithWidth(base, isColour(key) ? cfg.bits : 1), name: PIN_LABELS[key] };
  });
  return { ...comp, inputs, outputs: [], state: { ...comp.state, part: monPartState(cfg, monRunOf(comp)) } };
}
