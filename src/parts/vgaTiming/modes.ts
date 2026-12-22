// VGA video modes: the timing table the VGA timing generator produces, the VGA monitor recognises and the VGA text
// controller's screen sizes follow.
//
// A line is `width` visible pixels, then the front porch, the horizontal sync pulse and the back porch (one pixel per
// clock); a frame is `height` visible lines, then the same three parts counted in lines. The sync pulse is at its
// active level (0 for a negative polarity, 1 for a positive one) during its pixels / lines, at the other level
// everywhere else.
//
// The two real modes are the standard ones (VESA DMT / IBM VGA): 640x480 at 60 Hz and 640x400 at 70 Hz (the text
// mode's line count), both with a 25.175 MHz pixel clock. The smaller ones are this program's teaching modes: the
// 640-pixel timings scaled down (half, a quarter, an eighth, a sixteenth; each porch and pulse at least one pixel /
// line), so a frame takes few enough clocks to watch it drawn in the simulator. A real monitor shows no picture for
// them (their line rate is far below VGA's 31.5 kHz at any clock the simulator reaches); the VGA monitor part knows
// them as well.

export interface VgaMode {
  /** Mode id (the stored attribute value) */
  id: string;
  width: number;
  height: number;
  /** Front porch, sync pulse, back porch in pixels */
  h: readonly [number, number, number];
  /** Front porch, sync pulse, back porch in lines */
  v: readonly [number, number, number];
  /** Active level of the sync pulses: 0 negative polarity, 1 positive */
  hPol: 0 | 1;
  vPol: 0 | 1;
  /** Refresh rate the mode is made for, and the pixel clock that gives it (Hz) */
  refresh: number;
  clockHz: number;
  /** A standard VGA mode (a real monitor shows it); else one of this program's teaching modes */
  real: boolean;
}

/** The modes, the real ones first */
export const VGA_MODES: readonly VgaMode[] = [
  { id: '640x480', width: 640, height: 480, h: [16, 96, 48], v: [10, 2, 33], hPol: 0, vPol: 0, refresh: 59.94, clockHz: 25_175_000, real: true },
  { id: '640x400', width: 640, height: 400, h: [16, 96, 48], v: [12, 2, 35], hPol: 0, vPol: 1, refresh: 70.09, clockHz: 25_175_000, real: true },
  { id: '320x240', width: 320, height: 240, h: [8, 48, 24], v: [5, 1, 16], hPol: 0, vPol: 0, refresh: 60, clockHz: 6_288_000, real: false },
  { id: '320x200', width: 320, height: 200, h: [8, 48, 24], v: [6, 1, 18], hPol: 0, vPol: 1, refresh: 70, clockHz: 6_300_000, real: false },
  { id: '160x120', width: 160, height: 120, h: [4, 24, 12], v: [3, 1, 8], hPol: 0, vPol: 0, refresh: 60, clockHz: 1_584_000, real: false },
  { id: '80x60', width: 80, height: 60, h: [2, 12, 6], v: [1, 1, 4], hPol: 0, vPol: 0, refresh: 60, clockHz: 396_000, real: false },
  { id: '40x30', width: 40, height: 30, h: [1, 6, 3], v: [1, 1, 2], hPol: 0, vPol: 0, refresh: 60, clockHz: 102_000, real: false },
];

/** A timing: the visible size, the porches and pulses, the polarities (as VgaMode, without the names) */
export interface VgaTiming {
  width: number;
  height: number;
  hfp: number;
  hs: number;
  hbp: number;
  vfp: number;
  vs: number;
  vbp: number;
  hPol: 0 | 1;
  vPol: 0 | 1;
}

/** Pixels per line and lines per frame */
export const hTotalOf = (t: VgaTiming): number => t.width + t.hfp + t.hs + t.hbp;
export const vTotalOf = (t: VgaTiming): number => t.height + t.vfp + t.vs + t.vbp;

export function timingOfMode(m: VgaMode): VgaTiming {
  return { width: m.width, height: m.height, hfp: m.h[0], hs: m.h[1], hbp: m.h[2], vfp: m.v[0], vs: m.v[1], vbp: m.v[2], hPol: m.hPol, vPol: m.vPol };
}

export const vgaMode = (id: string): VgaMode | undefined => VGA_MODES.find((m) => m.id === id);

/** Limits of a custom timing: every part at least 1, a line at most 2048 pixels, a frame at most 1024 lines */
export const VGA_H_TOTAL_MAX = 2048;
export const VGA_V_TOTAL_MAX = 1024;

/**
 * The mode a monitor recognises from what it measured: pixels per line and lines per frame. Two modes with the same
 * totals would be told apart by the sync polarities (as VGA told 350, 400 and 480 lines apart); the table has none.
 */
export function vgaModeOfTotals(hTotal: number, vTotal: number, hPol: number, vPol: number): VgaMode | undefined {
  const same = VGA_MODES.filter((m) => hTotalOf(timingOfMode(m)) === hTotal && vTotalOf(timingOfMode(m)) === vTotal);
  return same.find((m) => m.hPol === hPol && m.vPol === vPol) ?? same[0];
}

/** Bits of a counter that counts 0 .. n - 1 (at least 1) */
export const counterBits = (n: number): number => Math.max(1, 32 - Math.clz32(Math.max(1, n - 1)));

/** Refresh rate a timing gives at a pixel clock (Hz) */
export const refreshAt = (t: VgaTiming, clockHz: number): number => clockHz / (hTotalOf(t) * vTotalOf(t));
