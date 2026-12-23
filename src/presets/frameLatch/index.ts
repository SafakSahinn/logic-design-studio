// The frame latch examples: tearing on the RGB Video and its fix, built only from standard parts.
//   frame_latch_tearing  a scan (X, Y counters) paints a white bar on blue, one pixel per clock; a frame counter P
//                        moves the bar 4 pixels right at the end of every frame. The latch is off: the screen shows
//                        the painted image as it is drawn, so the bar is broken where the old frame meets the new one
//   frame_latch_vsync    the same circuit with the frame latch on; FR = (X = 0) AND (Y = 0), 1 for the clock after the
//                        last pixel of a frame is painted, so the screen only ever shows whole frames
// docs/frame-latch.md (and .tr.md) walks through both. Parts are placed by the sheet builder (no two overlap).
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { configureArith, configureMem, configureVideo } from '../../utils/circuitEngine';
import { Sheet } from '../rv32i/sheet';

type Built = { components: CircuitComponentInstance[]; wires: CircuitWire[] };

/** Screen size (pixels a side): a frame takes FL_SIZE^2 clocks */
export const FL_SIZE = 32;
/** Pixel clock: about 4 frames a second, slow enough to watch a frame being drawn (tearing), fast enough to move */
export const FL_CLOCK_HZ = 4096;
/** Colours of the 8-colour model (DATA bit 2 = R, 1 = G, 0 = B) */
export const FL_BAR = 7;
export const FL_BACK = 1;
/** Column where the bar of frame p starts: X[4:2] = P[2:0] (4 pixels wide, 8 places) */
export const flBarAt = (x: number, p: number): boolean => x >> 2 === (p & 7);

export function frameLatchPreset(latch: boolean): Built {
  const sh = new Sheet(latch ? 'flv' : 'flt');
  const clk = sh.add('clock', { col: 0, id: 'clk', label: 'CLK', state: { frequencyHz: FL_CLOCK_HZ } });
  const we = sh.constant(1, 1, 'WE = 1');
  // the scan: X counts the pixels of a row, Y counts once per row (X's carry), P once per frame (both carries)
  sh.col(1);
  const cx = sh.add('counter', { id: 'cnt_x', label: 'X', configure: (c) => configureMem(c, { width: 5 }) });
  const cy = sh.add('counter', { id: 'cnt_y', label: 'Y', configure: (c) => configureMem(c, { width: 5 }) });
  sh.link([clk, 'out'], [cx, 'clk']);
  sh.link([clk, 'out'], [cy, 'clk']);
  sh.link([cx, 'carry'], [cy, 'ct']);
  sh.col(2);
  const last = sh.gate('and', [[cx, 'carry'], [cy, 'carry']], 1, [], 'last pixel');
  const cp = sh.add('counter', { id: 'cnt_p', label: 'P', configure: (c) => configureMem(c, { width: 3 }) });
  sh.link([clk, 'out'], [cp, 'clk']);
  sh.link(last, [cp, 'ct']);
  // the picture: the pixel is in the bar when X[4:2] = P
  sh.col(3);
  const [xBar] = sh.slice([cx, 'q'], 5, [[2, 4]], 'X[4:2]');
  const cmp = sh.add('comparator', { id: 'bar', label: 'X[4:2] = P', configure: (c) => configureArith(c, { width: 3 }), state: { arithMode: 'unsigned' } });
  sh.link(xBar, [cmp, 'a']);
  sh.link([cp, 'q'], [cmp, 'b']);
  const back = sh.constant(FL_BACK, 3, 'blue');
  const bar = sh.constant(FL_BAR, 3, 'white');
  sh.col(4);
  const data = sh.mux([cmp, 'eq'], 1, [back, bar], 3, 'colour');
  let fr: readonly [CircuitComponentInstance, string] | undefined;
  if (latch) {
    // end of frame: the counters are back at (0, 0), so the frame's last pixel has just been painted
    const at0 = (v: CircuitComponentInstance, id: string, name: string) => {
      const r = sh.add('rangeCheck', { id, label: name, configure: (c) => configureArith(c, { width: 5 }) });
      sh.link([v, 'q'], [r, 'in']);
      return [r, 'hit'] as const;
    };
    sh.col(3);
    const x0 = at0(cx, 'x0', 'X = 0');
    const y0 = at0(cy, 'y0', 'Y = 0');
    sh.col(4);
    fr = sh.gate('and', [x0, y0], 1, [], 'FR');
  }
  sh.col(5);
  const scr = sh.add('rgbVideo', {
    id: 'scr',
    label: 'Screen',
    configure: (c) => configureVideo(c, { width: FL_SIZE, height: FL_SIZE, scale: 6, color: 'rgb111', cursor: false, frame: latch }),
    state: { labelPos: 'top' },
  });
  sh.link([clk, 'out'], [scr, 'clk']);
  sh.link(we, [scr, 'we']);
  sh.link([cx, 'q'], [scr, 'x']);
  sh.link([cy, 'q'], [scr, 'y']);
  sh.link(data, [scr, 'data']);
  if (fr) sh.link(fr, [scr, 'fr']);
  sh.finish();
  return { components: sh.comps, wires: sh.wires };
}
