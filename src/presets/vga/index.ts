// The VGA example circuits:
//   vga_test_pattern     the built-in VGA timing generator, a frame buffer ROM holding a test pattern and the VGA monitor
//   vga_text_demo        the built-in VGA text controller written by a small sequencer (counter + ROM of bus writes),
//                        its pixels through PX / PY into the VGA monitor
//   vga_timing_gates     the timing generator built only from standard parts (two counters, constants, comparators,
//                        gates), drawing a pattern from X / Y into the VGA monitor
//   vga_text_gates       a text mode built only from standard parts: the timing generator above as an IC, then
//                        character ROM -> font ROM -> bit selector -> pixel, into the VGA monitor
// docs/vga-from-gates.md (and .tr.md) walks through building the last two by hand. Parts are placed by the sheet
// builder (no two overlap), so only the order of the columns is chosen here.
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit } from '../../types/circuit';
import { configureArith, configureMem, configureRam } from '../../utils/componentModel';
import { configureBitSelector } from '../../parts/bitSelector/model';
import { configureMon } from '../../parts/vgaMonitor/model';
import { FONT_8X8 } from '../../parts/vgaText/font';
import { configureText } from '../../parts/vgaText/model';
import { configureGen } from '../../parts/vgaTiming/model';
import { counterBits, hTotalOf, timingOfMode, vgaMode, vTotalOf, type VgaTiming } from '../../parts/vgaTiming/modes';
import { memPagesOf } from '../rv32i/template';
import { Sheet, type Pin } from '../rv32i/sheet';
import { gatesTextCodes, testPatternWords, textDemoProgram } from './content';

type Built = { components: CircuitComponentInstance[]; wires: CircuitWire[]; subcircuits?: CustomSubcircuit[] };

/** Clock rate of the examples (the simulator runs as fast as it can when it cannot keep up) */
const CLOCK_HZ = 100000;

/** A ROM of 2^addrBits words of dataBits bits holding `words` */
function rom(sh: Sheet, addr: Pin, addrBits: number, dataBits: number, words: readonly number[], label: string, id: string): Pin {
  const r = sh.add('rom', { label, id, configure: (c) => configureRam(c, { addrWidth: addrBits, dataWidth: dataBits }), state: { memPages: memPagesOf(words) } });
  sh.link(addr, [r, 'a']);
  return [r, 'd'];
}

function monitor(sh: Sheet, clk: Pin, hs: Pin, vs: Pin, rgb: [Pin, Pin, Pin], label: string, id: string): CircuitComponentInstance {
  const m = sh.add('vgaMonitor', { label, id, configure: (c) => configureMon(c, { bits: 4, size: 'm' }) });
  sh.link(clk, [m, 'clk']);
  sh.link(hs, [m, 'hs']);
  sh.link(vs, [m, 'vs']);
  sh.link(rgb[0], [m, 'r']);
  sh.link(rgb[1], [m, 'g']);
  sh.link(rgb[2], [m, 'b']);
  return m;
}

// ---- 1. Test pattern: generator -> frame buffer ROM -> monitor

export function vgaTestPatternPreset(): Built {
  const sh = new Sheet('vtp');
  const clk = sh.add('clock', { col: 0, id: 'clk', label: 'CLK', state: { frequencyHz: CLOCK_HZ } });
  const gen = sh.add('vgaTiming', { col: 1, id: 'gen', label: 'VGA timing', configure: (c) => configureGen(c, { mode: '80x60' }) });
  sh.link([clk, 'out'], [gen, 'clk']);
  // address = Y[5:0] X[6:0]: a row of the frame buffer is 128 words
  sh.col(2);
  const [y6] = sh.slice([gen, 'y'], 7, [[0, 5]], 'Y[5:0]');
  const addr = sh.concat([[[gen, 'x'], 7], [y6, 6]], 'Y X');
  sh.col(3);
  const data = rom(sh, addr, 13, 12, testPatternWords(), 'Frame buffer', 'fb');
  sh.col(4);
  const [b, g, r] = sh.slice(data, 12, [[0, 3], [4, 7], [8, 11]], 'R G B');
  sh.col(5);
  monitor(sh, [clk, 'out'], [gen, 'hs'], [gen, 'vs'], [r, g, b], 'VGA monitor', 'mon');
  sh.finish();
  return { components: sh.comps, wires: sh.wires };
}

// ---- 2. Text controller written by a sequencer

export function vgaTextDemoPreset(): Built {
  const sh = new Sheet('vtx');
  const clk = sh.add('clock', { col: 0, id: 'clk', label: 'CLK', state: { frequencyHz: CLOCK_HZ } });
  const again = sh.add('pushbutton', { col: 0, id: 'again', label: 'Write again' });
  const program = textDemoProgram();
  // the sequencer: a counter steps through the program once and stays at its end (words of 0 there: WE = 0)
  const cnt = sh.add('counter', { col: 1, id: 'seq', label: 'Sequencer', configure: (c) => configureMem(c, { width: 7 }), state: { counterGoal: 'stay' } });
  sh.link([clk, 'out'], [cnt, 'clk']);
  sh.link([again, 'out'], [cnt, 'clr']);
  sh.col(2);
  const word = rom(sh, [cnt, 'q'], 7, 27, program, 'Bus writes', 'prog');
  sh.col(3);
  const [data, addr, rs, we] = sh.slice(word, 27, [[0, 15], [16, 24], [25, 25], [26, 26]], 'WE RS ADDR DATA');
  const gen = sh.add('vgaTiming', { col: 3, id: 'gen', label: 'VGA timing', configure: (c) => configureGen(c, { mode: '160x120' }) });
  sh.link([clk, 'out'], [gen, 'clk']);
  const txt = sh.add('vgaText', { col: 4, id: 'txt', label: 'VGA text', configure: (c) => configureText(c, { layout: '20x15', scale: 2, bits: 4 }) });
  sh.link([clk, 'out'], [txt, 'clk']);
  sh.link(we, [txt, 'we']);
  sh.link(rs, [txt, 'rs']);
  sh.link(addr, [txt, 'addr']);
  sh.link(data, [txt, 'data']);
  sh.link([gen, 'x'], [txt, 'px']);
  sh.link([gen, 'y'], [txt, 'py']);
  sh.col(5);
  monitor(sh, [clk, 'out'], [gen, 'hs'], [gen, 'vs'], [[txt, 'r'], [txt, 'g'], [txt, 'b']], 'VGA monitor', 'mon');
  sh.finish();
  return { components: sh.comps, wires: sh.wires };
}

// ---- 3. The timing generator from standard parts

/**
 * The timing generator of a timing from standard parts on a sheet: an X counter (0 .. hTotal - 1, wraps), a Y counter
 * that counts when X wraps (its carry: X at its maximum), and comparators against constants for the decoders:
 *   HS = (X < hStart) OR NOT (X < hEnd)   high outside the pulse: negative polarity
 *   VS = (Y < vStart) OR NOT (Y < vEnd)
 *   DE = (X < width) AND (Y < height)
 */
export function timingFromGates(sh: Sheet, clk: Pin, t: VgaTiming, col: number): { hs: Pin; vs: Pin; de: Pin; x: Pin; y: Pin; xw: number; yw: number } {
  const ht = hTotalOf(t);
  const vt = vTotalOf(t);
  const xw = counterBits(ht);
  const yw = counterBits(vt);
  sh.col(col);
  const cx = sh.add('counter', { id: 'cnt_x', label: 'X (pixel)', configure: (c) => configureMem(c, { width: xw }), state: { counterMax: ht - 1 } });
  const cy = sh.add('counter', { id: 'cnt_y', label: 'Y (line)', configure: (c) => configureMem(c, { width: yw }), state: { counterMax: vt - 1 } });
  sh.link(clk, [cx, 'clk']);
  sh.link(clk, [cy, 'clk']);
  sh.link([cx, 'carry'], [cy, 'ct']);
  // X < n / Y < n: an unsigned comparator against a constant, its "<" output
  const below = (v: Pin, w: number, n: number, name: string): Pin => {
    const k = sh.constant(n, w, String(n));
    const c = sh.add('comparator', { label: name, configure: (p) => configureArith(p, { width: w }), state: { arithMode: 'unsigned' } });
    sh.link(v, [c, 'a']);
    sh.link(k, [c, 'b']);
    return [c, 'lt'];
  };
  sh.col(col + 1);
  const xs0 = below([cx, 'q'], xw, t.width + t.hfp, `X < ${t.width + t.hfp}`);
  const xs1 = below([cx, 'q'], xw, t.width + t.hfp + t.hs, `X < ${t.width + t.hfp + t.hs}`);
  const xv = below([cx, 'q'], xw, t.width, `X < ${t.width}`);
  const ys0 = below([cy, 'q'], yw, t.height + t.vfp, `Y < ${t.height + t.vfp}`);
  const ys1 = below([cy, 'q'], yw, t.height + t.vfp + t.vs, `Y < ${t.height + t.vfp + t.vs}`);
  const yv = below([cy, 'q'], yw, t.height, `Y < ${t.height}`);
  sh.col(col + 2);
  const hs = sh.gate('or', [xs0, xs1], 1, [1], 'HS');
  const vs = sh.gate('or', [ys0, ys1], 1, [1], 'VS');
  const de = sh.gate('and', [xv, yv], 1, [], 'DE');
  return { hs, vs, de, x: [cx, 'q'], y: [cy, 'q'], xw, yw };
}

export function vgaTimingGatesPreset(): Built {
  const sh = new Sheet('vtg');
  const clk = sh.add('clock', { col: 0, id: 'clk', label: 'CLK', state: { frequencyHz: CLOCK_HZ } });
  const t = timingOfMode(vgaMode('80x60')!);
  const g = timingFromGates(sh, [clk, 'out'], t, 1);
  // colour from the counters: R = X[6:3], G = Y[5:2], B = 8, all gated by DE (black in the blanking)
  sh.col(4);
  const [xr] = sh.slice(g.x, g.xw, [[3, 6]], 'X[6:3]');
  const [yg] = sh.slice(g.y, g.yw, [[2, 5]], 'Y[5:2]');
  const de4 = sh.extend(g.de, 1, 4, 'sign', 'DE ×4');
  const blue = sh.constant(8, 4, '8');
  sh.col(5);
  const r = sh.gate('and', [xr, de4], 4, [], 'R');
  const gg = sh.gate('and', [yg, de4], 4, [], 'G');
  const b = sh.gate('and', [blue, de4], 4, [], 'B');
  sh.col(6);
  monitor(sh, [clk, 'out'], g.hs, g.vs, [r, gg, b], 'VGA monitor', 'mon');
  sh.finish();
  return { components: sh.comps, wires: sh.wires };
}

// ---- 4. A text mode from standard parts

/** The timing generator of a mode from standard parts as an IC: CLK in; HS, VS, DE, X, Y out */
export function timingIc(modeId: string): CustomSubcircuit {
  const t = timingOfMode(vgaMode(modeId)!);
  const sh = new Sheet(`vtic_${modeId}`);
  const clk = sh.input('CLK');
  const g = timingFromGates(sh, clk, t, 1);
  sh.output('HS', g.hs);
  sh.output('VS', g.vs);
  sh.output('DE', g.de);
  sh.output('X', g.x, g.xw);
  sh.output('Y', g.y, g.yw);
  return sh.toSubcircuit(`sub_vga_timing_${modeId}`, `VGA timing ${modeId}`, 'VGA-TIM', `VGA timing generator ${modeId} from counters, comparators and gates`, '#0f766e');
}

export function vgaTextGatesPreset(): Built {
  const mode = '160x120';
  const ic = timingIc(mode);
  const t = timingOfMode(vgaMode(mode)!);
  const xw = counterBits(hTotalOf(t));
  const yw = counterBits(vTotalOf(t));
  const sh = new Sheet('vtt');
  const clk = sh.add('clock', { col: 0, id: 'clk', label: 'CLK', state: { frequencyHz: CLOCK_HZ } });
  sh.col(1);
  const tim = sh.ic(ic, 'VGA timing (IC)', 'tim');
  sh.link([clk, 'out'], tim.in('CLK'));
  // pixel X = column * 8 + px, Y = row * 8 + gy
  sh.col(2);
  const [px, col] = sh.slice(tim.out('X'), xw, [[0, 2], [3, 7]], 'col px');
  const [gy, row] = sh.slice(tim.out('Y'), yw, [[0, 2], [3, 6]], 'row gy');
  sh.col(3);
  const charAddr = sh.concat([[col, 5], [row, 4]], 'row col');
  const code = rom(sh, charAddr, 9, 8, gatesTextCodes(), 'Character ROM', 'chars');
  sh.col(4);
  const fontAddr = sh.concat([[gy, 3], [code, 8]], 'code gy');
  const fontRow = rom(sh, fontAddr, 11, 8, [...FONT_8X8], 'Font ROM', 'font');
  // bit 7 of a font row is the leftmost pixel: select bit 7 - px (NOT of the 3 bits)
  const sel = sh.not(px, 3);
  sh.col(5);
  const bs = sh.add('bitSelector', { label: 'Pixel bit', configure: (c) => configureBitSelector(c, { dataWidth: 8, groupWidth: 1 }) });
  sh.link(fontRow, [bs, 'in0']);
  sh.link(sel, [bs, 'in1']);
  const lit = sh.gate('and', [[bs, 'out0'], tim.out('DE')], 1, [], 'Pixel AND DE');
  const white = sh.extend(lit, 1, 4, 'sign', 'Pixel ×4');
  sh.col(6);
  monitor(sh, [clk, 'out'], tim.out('HS'), tim.out('VS'), [white, white, white], 'VGA monitor', 'mon');
  sh.finish();
  return { components: sh.comps, wires: sh.wires, subcircuits: [ic] };
}

/** A text controller set as the text pipeline from standard parts shows it (for the cycle-by-cycle comparison) */
export function gatesTextController(c: CircuitComponentInstance): CircuitComponentInstance {
  const t = configureText(c, { layout: '20x15', bits: 4 });
  const codes = gatesTextCodes();
  const cells = Array.from({ length: 300 }, (_, i) => codes[Math.floor(i / 20) * 32 + (i % 20)] | (15 << 8));
  const part = t.state.part as { regs: object };
  return { ...t, state: { ...t.state, memPages: memPagesOf(cells), part: { ...part, regs: { ...part.regs, style: 0 } } } };
}
