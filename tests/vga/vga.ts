// Unit tests of the VGA parts (src/parts/vgaTiming, vgaMonitor, vgaText) and their example circuits (src/presets/vga):
// exact timing counts per line and frame for every mode, sync polarity, the monitor's lock / unlock / no signal / out
// of range, known characters to known pixels, the examples on the compiled kernel, and the circuits built from
// standard parts against the built-in parts clock for clock. Prints the simulation rates of the examples.
//
// Bundled and run by run.mjs (npm run test:vga). Not part of the app build.
import '../fast-diff/det';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';
import { createClockRunner, setKernelRuns, simulateCircuit, tickClocks } from '../../src/utils/circuitEngine';
import { createComponentInstance, pinKey, updatePinPositions } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { kernelSimulate } from '../../src/kernel/engine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { hTotalOf, timingOfMode, vgaMode, VGA_MODES, vTotalOf, type VgaTiming } from '../../src/parts/vgaTiming/modes';
import { configureGen, genNext, genOutputs } from '../../src/parts/vgaTiming/model';
import {
  HS_FLAG,
  MON_LOCKED,
  MON_NO_SIGNAL,
  MON_OUT_OF_RANGE,
  MON_SEARCHING,
  NO_SIGNAL_CLOCKS,
  configureMon,
  monGuess,
  monSample,
  monWindow,
  type MonRun,
} from '../../src/parts/vgaMonitor/model';
import { VIDEO_PAGE_SIZE, videoShownPages } from '../../src/parts/rgbVideo/model';
import { FL_BACK, FL_BAR, FL_SIZE, flBarAt } from '../../src/presets/frameLatch';
import { FONT_8X8, fontRow } from '../../src/parts/vgaText/font';
import { STYLE_BLOCK, STYLE_SHOWN, TEXT_LAYOUTS, cellOf, TEXT_PALETTE, TEXT_POWER_ON, TEXT_REG, textCell, textEdge, textPixel, type TextRegs } from '../../src/parts/vgaText/model';
import { gatesTextController } from '../../src/presets/vga';
import { suggestMapping } from '../../src/fpga/map/suggest';
import { generateVerilog, generateVHDL } from '../../src/utils/hdlGenerator';
import type { BoardDefinition, BoardIo } from '../../src/fpga/board/model';
import type { MappablePart } from '../../src/fpga/map/model';
import { testPatternWords, fbAddress } from '../../src/presets/vga/content';

type C = CircuitComponentInstance;
type W = CircuitWire;

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

// ---- 1. Timing: exact counts per line and frame for every mode

for (const m of VGA_MODES) {
  const t = timingOfMode(m);
  const ht = hTotalOf(t);
  const vt = vTotalOf(t);
  let x = 0;
  let y = 0;
  let lineClocks = 0;
  let hsClocks = 0;
  let deClocks = 0;
  let vsLines = 0;
  let fs = 0;
  const lines = new Set<number>();
  for (let i = 0; i < ht * vt; i++) {
    const o = genOutputs(t, x, y);
    if (y === 0) {
      lineClocks++;
      if (o.hs === m.hPol) hsClocks++;
    }
    if (o.de) deClocks++;
    if (x === 0 && o.vs === m.vPol) vsLines++;
    fs += o.fs;
    lines.add(y);
    ({ x, y } = genNext(t, x, y, false));
  }
  check(`${m.id}: back to 0 after a frame`, x === 0 && y === 0);
  check(`${m.id}: ${ht} clocks per line`, lineClocks === ht, String(lineClocks));
  check(`${m.id}: ${vt} lines per frame`, lines.size === vt);
  check(`${m.id}: HS pulse ${m.h[1]} clocks`, hsClocks === m.h[1], String(hsClocks));
  check(`${m.id}: VS pulse ${m.v[1]} lines`, vsLines === m.v[1], String(vsLines));
  check(`${m.id}: DE on ${m.width}x${m.height} pixels`, deClocks === m.width * m.height);
  check(`${m.id}: one frame start`, fs === 1);
  check(`${m.id}: refresh at the nominal clock`, Math.abs(m.clockHz / (ht * vt) - m.refresh) < 0.1);
  // the pulse starts after the visible pixels and the front porch
  check(`${m.id}: HS at ${m.width + m.h[0]}`, genOutputs(t, m.width + m.h[0], 0).hs === m.hPol && genOutputs(t, m.width + m.h[0] - 1, 0).hs !== m.hPol);
}
check('640x480 is 800 x 525, both pulses negative', (() => {
  const m = vgaMode('640x480')!;
  const t = timingOfMode(m);
  return hTotalOf(t) === 800 && vTotalOf(t) === 525 && m.hPol === 0 && m.vPol === 0;
})());
check('640x400 is 800 x 449, VS positive', (() => {
  const m = vgaMode('640x400')!;
  return vTotalOf(timingOfMode(m)) === 449 && m.hPol === 0 && m.vPol === 1;
})());
{
  const t: VgaTiming = { ...timingOfMode(vgaMode('40x30')!), hPol: 1, vPol: 1 };
  check('positive polarity: HS 1 only in the pulse', genOutputs(t, 0, 0).hs === 0 && genOutputs(t, 41, 0).hs === 1);
  check('reset sets the counters to 0', JSON.stringify(genNext(t, 17, 9, true)) === '{"x":0,"y":0}');
}

// ---- 2. The monitor's sync processor, fed by the timing model

const noRaster = { write() {}, clear() {} };
/** A raster in a Map, for the pixel checks */
function mapRaster() {
  const px = new Map<number, number>();
  let clears = 0;
  return { px, clears: () => clears, raster: { write: (i: number, v: number) => void px.set(i, v), clear: () => (px.clear(), clears++) } };
}
/** Feeds `frames` frames of a timing (colour of each visible pixel from `colour`) into the monitor */
function feed(run: MonRun | undefined, t: VgaTiming, frames: number, raster = noRaster, colour = (x: number, y: number) => (x * 7 + y * 13) & 0xffffff, from = { x: 0, y: 0 }): MonRun {
  let { x, y } = from;
  let r = run;
  for (let i = 0; i < hTotalOf(t) * vTotalOf(t) * frames; i++) {
    const o = genOutputs(t, x, y);
    r = monSample(r, o.hs, o.vs, o.de ? colour(x, y) : 0, raster);
    ({ x, y } = genNext(t, x, y, false));
  }
  return r!;
}

for (const id of ['640x480', '320x240', '160x120', '80x60', '40x30', '320x200']) {
  const m = vgaMode(id)!;
  const r = feed(undefined, timingOfMode(m), 4);
  check(`monitor locks on ${id}`, r.status === MON_LOCKED && r.mode === id, `${r.status} ${r.mode}`);
  check(`monitor ${id}: polarities`, r.hPol === m.hPol && r.vPol === m.vPol);
}
{
  const t = timingOfMode(vgaMode('80x60')!);
  // a known mode: the frame start is found when the first pulse ends, one clean frame then locks
  const early = feed(undefined, t, 1);
  check('monitor not locked after 1 frame', early.status === MON_SEARCHING, String(early.status));
  const ras2 = mapRaster();
  const two = feed(undefined, t, 2, ras2.raster);
  check('known mode: locked after 2 frames', two.status === MON_LOCKED && two.mode === '80x60', `${two.status} ${two.mode}`);
  {
    // detecting: the frame being measured is drawn already (with the measured line length, rows from the frame start)
    const ras = mapRaster();
    const half = feed(undefined, t, 1.5, ras.raster);
    const w = monWindow({ ...half, mode: '80x60' } as MonRun)!;
    let drawn = 0;
    for (let x = 0; x < 80; x++) if (((ras.px.get(w.y * 100 + w.x + x) ?? 0) & 0xffffff) === ((x * 7) & 0xffffff)) drawn++;
    check('detecting: searching, drawn with the measured line length', half.status === MON_SEARCHING && half.lockL === 0 && half.pvL === 100, `${half.status} ${half.pvL}`);
    check('detecting: the first visible row is drawn in its place', drawn === 80, String(drawn));
    check('detecting: the picture already points to the mode', monGuess(half)?.id === '80x60');
  }
  {
    // locking on the timing drawn while detecting keeps the picture: right after the lock every pixel is there
    const w = monWindow(two)!;
    let bad = 0;
    for (let y = 0; y < 60; y++)
      for (let x = 0; x < 80; x++) if (((ras2.px.get((w.y + y) * two.lockL + w.x + x) ?? 0) & 0xffffff) !== ((x * 7 + y * 13) & 0xffffff)) bad++;
    check('lock keeps the picture drawn while detecting', bad === 0 && ras2.clears() === 1, `${bad} wrong, ${ras2.clears()} clears`);
  }
  const ras = mapRaster();
  const r = feed(undefined, t, 6, ras.raster);
  const win = monWindow(r)!;
  check('80x60 window from sync + back porch', win.x === 18 && win.y === 5 && win.width === 80 && win.height === 60);
  let bad = 0;
  for (let y = 0; y < 60; y++)
    for (let x = 0; x < 80; x++) {
      const v = (ras.px.get((win.y + y) * r.lockL + win.x + x) ?? 0) & 0xffffff;
      if (v !== ((x * 7 + y * 13) & 0xffffff)) bad++;
    }
  check('80x60: every visible pixel in its place', bad === 0, `${bad} wrong`);
  check('80x60: the HS pulse is at the start of a raster line', ((ras.px.get(0) ?? 0) & HS_FLAG) !== 0 && ((ras.px.get(12) ?? 0) & HS_FLAG) === 0);
  // inverted polarities lock too (multisync)
  const inv = feed(undefined, { ...t, hPol: 1, vPol: 1 }, 4);
  check('inverted polarity locks, polarity seen', inv.status === MON_LOCKED && inv.hPol === 1 && inv.vPol === 1);
  // another timing: unlocked at once, rolls (beam runs on), locks again on the new mode
  const t2 = timingOfMode(vgaMode('40x30')!);
  let x = 0;
  let y = 0;
  let rr = r;
  let unlockedAt = -1;
  for (let i = 0; i < hTotalOf(t2) * 3; i++) {
    const o = genOutputs(t2, x, y);
    rr = monSample(rr, o.hs, o.vs, 0, noRaster);
    if (unlockedAt < 0 && rr.status === MON_SEARCHING) unlockedAt = i;
    ({ x, y } = genNext(t2, x, y, false));
  }
  check('a new line length unlocks within a line', unlockedAt >= 0 && unlockedAt < hTotalOf(t2) * 2, String(unlockedAt));
  check('unlocked, the beam keeps the old timing', rr.lockL === 100 && rr.lockF === 66);
  const relock = feed(rr, t2, 4);
  check('locks again on the new mode', relock.status === MON_LOCKED && relock.mode === '40x30');
  // a stopped HS: no signal after NO_SIGNAL_CLOCKS
  let s = r;
  let at = -1;
  for (let i = 0; i < NO_SIGNAL_CLOCKS + 10; i++) {
    s = monSample(s, 1, 1, 0, noRaster);
    if (at < 0 && s.status === MON_NO_SIGNAL) at = i;
  }
  check('no signal when HS stops', at > NO_SIGNAL_CLOCKS - 900 && at <= NO_SIGNAL_CLOCKS + 1, String(at));
  check('no signal forgets the timing', s.lockL === 0 && s.mode === '');
  check('a steady no signal keeps its object', monSample(s, 1, 1, 0, noRaster) === s);
  // an unknown timing: out of range, but locked on it
  const odd: VgaTiming = { width: 50, height: 30, hfp: 3, hs: 5, hbp: 4, vfp: 2, vs: 2, vbp: 3, hPol: 0, vPol: 0 };
  const o = feed(undefined, odd, 4);
  check('unknown timing: out of range', o.status === MON_OUT_OF_RANGE && o.lockL === 62 && o.lockF === 37);
  // power on anywhere in the frame (in the VS pulse too), both polarities: a known mode locks within 2 frames + a
  // line, and every visible pixel is in its place a frame later
  {
    let late = 0;
    let wrong = 0;
    for (const pol of [0, 1] as const)
      for (let y0 = 0; y0 < vTotalOf(t); y0++) {
        const tp = { ...t, hPol: pol, vPol: pol };
        const ras = mapRaster();
        const r2 = feed(undefined, tp, 2 + 1 / vTotalOf(t), ras.raster, undefined, { x: 37, y: y0 });
        if (r2.status !== MON_LOCKED || r2.mode !== '80x60') late++;
        const r3 = feed(r2, tp, 1, ras.raster, undefined, { x: 37, y: (y0 + 2 * vTotalOf(t) + 1) % vTotalOf(t) });
        const w = monWindow(r3);
        if (!w) {
          wrong++;
          continue;
        }
        for (let y = 0; y < 60; y++)
          for (let x = 0; x < 80; x++) if (((ras.px.get((w.y + y) * r3.lockL + w.x + x) ?? 0) & 0xffffff) !== ((x * 7 + y * 13) & 0xffffff)) wrong++;
      }
    check('power on at any line, either polarity: locked within 2 frames', late === 0, `${late} late`);
    check('power on at any line, either polarity: picture in place', wrong === 0, `${wrong} wrong`);
  }
  const o2 = feed(undefined, odd, 2);
  check('unknown timing: two stable frames needed (not locked after 2)', o2.status === MON_SEARCHING && o2.lastFrame === 37, `${o2.status} ${o2.lastFrame}`);
  const o3 = feed(undefined, odd, 3);
  check('unknown timing: out of range after 3', o3.status === MON_OUT_OF_RANGE, String(o3.status));
  // no VS at all: never locks
  let nv: MonRun | undefined;
  x = 0;
  y = 0;
  for (let i = 0; i < 6600 * 4; i++) {
    const g = genOutputs(t, x, y);
    nv = monSample(nv, g.hs, 1, 0, noRaster);
    ({ x, y } = genNext(t, x, y, false));
  }
  check('no VS: searching, line length known', nv!.status === MON_SEARCHING && nv!.lastLine === 100 && nv!.lastFrame === 0);
}

// ---- 3. Text: font and pixel pipeline

{
  check('font: space is blank', [...FONT_8X8.slice(0x20 * 8, 0x21 * 8)].every((b) => b === 0));
  check("font: 'A' rows", [0, 1, 2, 3, 4, 5, 6, 7].map((r) => fontRow(0x41, r)).join() === [0x38, 0x44, 0x44, 0x7c, 0x44, 0x44, 0x44, 0].join());
  check('font: every printable character but space has pixels', Array.from({ length: 94 }, (_, i) => 0x21 + i).every((c) => [0, 1, 2, 3, 4, 5, 6, 7].some((r) => fontRow(c, r) !== 0)));
  check('font: full block', [0, 1, 2, 3, 4, 5, 6, 7].every((r) => fontRow(0x7f, r) === 0xff));
  check('font: mosaic 0x89 (top left + bottom right)', fontRow(0x89, 0) === 0xf0 && fontRow(0x89, 7) === 0x0f);
  // ISO-8859-9: every code from 0xA1 has pixels, 0xA0 is blank; the Turkish letters
  const glyph = (c: number) => [0, 1, 2, 3, 4, 5, 6, 7].map((r) => fontRow(c, r));
  check('font: 0xA0 (no-break space) is blank', glyph(0xa0).every((b) => b === 0));
  check('font: every code 0xA1-0xFF has pixels', Array.from({ length: 95 }, (_, i) => 0xa1 + i).every((c) => glyph(c).some((b) => b !== 0)));
  check('font: dotless ı (0xFD) is i without its dot', glyph(0xfd).join() === [0, 0, ...glyph(0x69).slice(2)].join() && fontRow(0x69, 0) !== 0);
  check('font: İ (0xDD) has a dot over the I', fontRow(0xdd, 0) !== 0 && fontRow(0xdd, 1) === 0 && fontRow(0xdd, 2) !== 0);
  check('font: ç ş Ç Ş (0xE7 0xFE 0xC7 0xDE) have a cedilla in row 7', [0xe7, 0xfe, 0xc7, 0xde].every((c) => fontRow(c, 7) !== 0));
  check('font: ç ö ü (0xE7 0xF6 0xFC) are c o u below row 1', [[0xe7, 0x63], [0xf6, 0x6f], [0xfc, 0x75]].every(([a, l]) => glyph(a).slice(2, 7).join() === glyph(l).slice(2, 7).join()));
  check('font: ğ (0xF0) is g under an accent', glyph(0xf0).slice(2).join() === glyph(0x67).slice(2).join() && fontRow(0xf0, 0) !== 0);

  const l = TEXT_LAYOUTS.find((x) => x.id === '20x15')!;
  const cells = new Map<number, number>();
  const mem = { read: (i: number) => cells.get(i) ?? 0, write: (i: number, w: number) => void cells.set(i, w) };
  let regs: TextRegs = { ...TEXT_POWER_ON, style: 0 };
  regs = textEdge(l, regs, true, false, 21, textCell(0x41, 14, 1), -1, mem);
  check('bus write into a cell', cells.get(21) === 0x1e41);
  // 'A' in row 1, column 1: pixels (8..15, 8..15)
  let bad = 0;
  for (let gy = 0; gy < 8; gy++)
    for (let gx = 0; gx < 8; gx++) {
      const on = (fontRow(0x41, gy) >> (7 - gx)) & 1;
      if (textPixel(l, regs, mem.read, 8 + gx, 8 + gy) !== TEXT_PALETTE[on ? 14 : 1]) bad++;
    }
  check("'A' drawn yellow on blue at its pixels", bad === 0, `${bad} wrong`);
  check('outside the screen: black', textPixel(l, regs, mem.read, 160, 0) === 0 && textPixel(l, regs, mem.read, 0, 120) === 0);
  regs = textEdge(l, regs, true, true, TEXT_REG.START, 20, -1, mem);
  check('START scrolls a row up', textPixel(l, regs, mem.read, 8, 3) === TEXT_PALETTE[1] && textPixel(l, regs, mem.read, 9, 3) === TEXT_PALETTE[14]);
  regs = textEdge(l, regs, true, true, TEXT_REG.START, 0, -1, mem);
  regs = textEdge(l, regs, true, true, TEXT_REG.CURSOR, 0, -1, mem);
  regs = textEdge(l, regs, true, true, TEXT_REG.STYLE, STYLE_SHOWN | STYLE_BLOCK, -1, mem);
  check('block cursor inverts the cell', textPixel(l, regs, mem.read, 0, 0) === TEXT_PALETTE[0] && cells.get(0) === undefined);
  regs = textEdge(l, regs, true, true, TEXT_REG.STYLE, STYLE_SHOWN, -1, mem);
  check('underline cursor: last two pixel rows', textPixel(l, regs, mem.read, 0, 6) === TEXT_PALETTE[0] && textPixel(l, regs, mem.read, 0, 5) === TEXT_PALETTE[0]);
  regs = textEdge(l, regs, true, true, TEXT_REG.FILL, textCell(0x2e, 2, 4), -1, mem);
  check('FILL writes every cell', [...Array(300).keys()].every((i) => cells.get(i) === textCell(0x2e, 2, 4)) && !cells.has(300));
  const r0 = textEdge(l, regs, false, false, 0, 0, 50, mem);
  const r1 = textEdge(l, r0, false, false, 0, 0, 0, mem);
  check('frame count when PY goes back', r1.frames === regs.frames + 1);
  check('no write while WE is 0', textEdge(l, r1, false, false, 5, 0x1234, 0, mem) === r1 && cells.get(5) !== 0x1234);
}

// ---- 4. Circuits: engine and kernel alike on a small circuit

function link(wires: W[], from: C, fk: string, to: C, tk: string) {
  const a = [...from.inputs, ...from.outputs].find((p) => pinKey(from, p) === fk)!;
  const b = [...to.inputs, ...to.outputs].find((p) => pinKey(to, p) === tk)!;
  wires.push({ id: `w${wires.length}`, fromCompId: from.id, fromPinId: a.id, toCompId: to.id, toPinId: b.id, value: 0 });
}
{
  const clk = createComponentInstance('clock', 0, 0, '', 'c_clk');
  const gen = updatePinPositions(configureGen(createComponentInstance('vgaTiming', 100, 0, '', 'c_gen'), { mode: 'custom', custom: [8, 1, 2, 1, 6, 1, 1, 1] }));
  const mon = updatePinPositions(configureMon(createComponentInstance('vgaMonitor', 400, 0, '', 'c_mon'), { bits: 8 }));
  const wires: W[] = [];
  link(wires, clk, 'out', gen, 'clk');
  link(wires, clk, 'out', mon, 'clk');
  link(wires, gen, 'hs', mon, 'hs');
  link(wires, gen, 'vs', mon, 'vs');
  link(wires, gen, 'x', mon, 'r');
  link(wires, gen, 'y', mon, 'g');
  const run = (kernel: boolean) => {
    setKernelRuns(false);
    const sim = (c: C[], w: W[]) => (kernel ? kernelSimulate(c, w)! : simulateCircuit(c, w, undefined, { timing: 'fast' }));
    let s = sim([clk, gen, mon], wires);
    const states: string[] = [];
    for (let t = 0; t < 900; t++) {
      s = sim(tickClocks(s.components), s.wires);
      states.push(JSON.stringify(s.components.map((c) => [c.state, c.outputs.map((o) => o.bits ?? o.value)])));
    }
    return { states, comps: s.components };
  };
  const e = run(false);
  const k = run(true);
  check('custom timing circuit: kernel runs it', kernelSimulate([clk, gen, mon], wires) !== undefined);
  check('custom timing circuit: engine and kernel alike, tick by tick', e.states.every((s, i) => s === k.states[i]), String(e.states.findIndex((s, i) => s !== k.states[i])));
  const m = e.comps.find((c) => c.id === 'c_mon')!;
  const r = (m.state.part as { run: MonRun }).run;
  check('custom timing: out of range, measured 12 x 9', r.status === MON_OUT_OF_RANGE && r.lockL === 12 && r.lockF === 9, `${r.status} ${r.lockL} ${r.lockF}`);
}

// ---- 5. The examples on the clock runner (fast mode, the kernel)

const FAST = { timing: 'fast' } as const;
/** A clock runner on a circuit: step() ticks once (half a clock period) */
function runner(comps: C[], wires: W[], kernel = true) {
  setKernelRuns(kernel);
  const s = simulateCircuit(comps, wires, undefined, FAST);
  const rn = createClockRunner();
  rn.resume(s.components, s.wires, FAST);
  return {
    step() {
      if (rn.tick().levelChanged) rn.run();
    },
    word: (id: string, idx = 0) => rn.outputWord(id, idx),
    hand: () => rn.hand(),
  };
}
const preset = (id: string) => CIRCUIT_PRESETS.find((p) => p.id === id)!;
for (const p of CIRCUIT_PRESETS) p.subcircuits?.forEach(registerSubcircuit);
const rates: string[] = [];
function timed<T>(name: string, ticks: number, f: () => T): T {
  // (det.ts freezes performance.now: the process clock measures)
  const t0 = process.hrtime.bigint();
  const r = f();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  rates.push(`${name}: ${ticks} ticks in ${ms.toFixed(0)} ms = ${Math.round((ticks / ms) * 1000).toLocaleString('en')} ticks/s (${Math.round((ticks / 2 / ms) * 1000).toLocaleString('en')} pixels/s)`);
  return r;
}
const monRun = (comps: C[], id: string) => (comps.find((c) => c.id === id)!.state.part as { run?: MonRun }).run;
const monPixel = (comps: C[], id: string, x: number, y: number) => {
  const c = comps.find((q) => q.id === id)!;
  const r = monRun(comps, id)!;
  const w = monWindow(r)!;
  const i = (w.y + y) * r.lockL + w.x + x;
  return (c.state.videoPages?.[Math.floor(i / VIDEO_PAGE_SIZE)]?.[i % VIDEO_PAGE_SIZE] ?? 0) & 0xffffff;
};

for (const id of ['vga_test_pattern', 'vga_text_demo', 'vga_timing_gates', 'vga_text_gates']) {
  const p = preset(id);
  check(`${id}: registered`, !!p && p.category === 'music_graphics');
  check(`${id}: on the kernel`, !!p && kernelSimulate(p.components, p.wires) !== undefined);
}
{
  const p = preset('vga_test_pattern');
  const ticks = 2 * 6600 * 6;
  const rn = runner(p.components, p.wires);
  timed('vga_test_pattern (80x60, kernel)', ticks, () => {
    for (let t = 0; t < ticks; t++) rn.step();
  });
  const comps = rn.hand().components;
  const r = monRun(comps, 'vtp_mon');
  check('test pattern: monitor locked on 80x60', r?.status === MON_LOCKED && r.mode === '80x60', `${r?.status} ${r?.mode}`);
  const words = testPatternWords();
  const c8 = (w: number) => ((w >> 8) & 15) * 17 * 65536 + ((w >> 4) & 15) * 17 * 256 + (w & 15) * 17;
  let bad = 0;
  for (let y = 0; y < 60; y++) for (let x = 0; x < 80; x++) if (monPixel(comps, 'vtp_mon', x, y) !== c8(words[fbAddress(x, y, 7)])) bad++;
  check('test pattern: the monitor shows the frame buffer pixel for pixel', bad === 0, `${bad} wrong`);
}
{
  const p = preset('vga_text_demo');
  const ticks = 2 * 26400 * 6;
  const rn = runner(p.components, p.wires);
  timed('vga_text_demo (160x120, kernel)', ticks, () => {
    for (let t = 0; t < ticks; t++) rn.step();
  });
  const comps = rn.hand().components;
  const r = monRun(comps, 'vtx_mon');
  check('text demo: monitor locked on 160x120', r?.status === MON_LOCKED && r.mode === '160x120');
  const txt = comps.find((c) => c.id === 'vtx_txt')!;
  const l = TEXT_LAYOUTS.find((x) => x.id === '20x15')!;
  const regs = { ...(txt.state.part as { regs: TextRegs }).regs, style: 0 };
  const read = (i: number) => cellOf(txt.state.memPages, i);
  const at4 = (rgb: number) => (((rgb >> 20) & 15) * 17 * 65536 + ((rgb >> 12) & 15) * 17 * 256 + ((rgb >> 4) & 15) * 17) >>> 0;
  check("text demo: 'H' of Hello in row 9", (read(9 * 20 + 1) & 255) === 0x48);
  let bad = 0;
  // rows away from the cursor (row 13)
  for (let y = 0; y < 100; y++) for (let x = 0; x < 160; x++) if (monPixel(comps, 'vtx_mon', x, y) !== at4(textPixel(l, regs, read, x, y))) bad++;
  check('text demo: the monitor shows the text pixel for pixel', bad === 0, `${bad} wrong`);
}

// ---- 6. Built from standard parts: clock for clock against the built-in parts

{
  // the timing generator from counters and comparators against the built-in generator on the same clock
  const p = preset('vga_timing_gates');
  const clk = p.components.find((c) => c.id === 'vtg_clk')!;
  const ref = updatePinPositions(configureGen(createComponentInstance('vgaTiming', 3000, 0, '', 'ref_gen'), { mode: '80x60' }));
  const wires = [...p.wires];
  link(wires, clk, 'out', ref, 'clk');
  const comps = [...p.components, ref];
  const byLabel = (label: string) => comps.find((c) => c.label === label)!.id;
  const ids = { hs: byLabel('HS'), vs: byLabel('VS'), de: byLabel('DE') };
  const rn = runner(comps, wires);
  const ticks = 2 * 6600 * 6;
  let bad = 0;
  let first = '';
  timed('vga_timing_gates + built-in generator (kernel)', ticks, () => {
    for (let t = 0; t < ticks; t++) {
      rn.step();
      const got = [rn.word(ids.hs), rn.word(ids.vs), rn.word(ids.de), rn.word('vtg_cnt_x'), rn.word('vtg_cnt_y')].join();
      const want = [rn.word('ref_gen', 0), rn.word('ref_gen', 1), rn.word('ref_gen', 2), rn.word('ref_gen', 3), rn.word('ref_gen', 4)].join();
      if (got !== want) {
        bad++;
        if (!first) first = `tick ${t}: gates ${got}, built-in ${want}`;
      }
    }
  });
  check('timing from gates = built-in generator, clock for clock (HS VS DE X Y)', bad === 0, `${bad} ticks differ; ${first}`);
  const r = monRun(rn.hand().components, 'vtg_mon');
  check('timing from gates: monitor locked on 80x60', r?.status === MON_LOCKED && r.mode === '80x60');
}
{
  // the text pipeline from ROMs and a bit selector against the built-in text controller fed by the built-in generator
  const p = preset('vga_text_gates');
  const clk = p.components.find((c) => c.id === 'vtt_clk')!;
  const gen = updatePinPositions(configureGen(createComponentInstance('vgaTiming', 3000, 0, '', 'ref_gen'), { mode: '160x120' }));
  const txt = updatePinPositions(gatesTextController(createComponentInstance('vgaText', 3300, 0, '', 'ref_txt')));
  const mon = updatePinPositions(configureMon(createComponentInstance('vgaMonitor', 3000, 600, '', 'ref_mon'), { bits: 4 }));
  const wires = [...p.wires];
  link(wires, clk, 'out', gen, 'clk');
  link(wires, clk, 'out', txt, 'clk');
  link(wires, clk, 'out', mon, 'clk');
  link(wires, gen, 'x', txt, 'px');
  link(wires, gen, 'y', txt, 'py');
  link(wires, gen, 'hs', mon, 'hs');
  link(wires, gen, 'vs', mon, 'vs');
  link(wires, txt, 'r', mon, 'r');
  link(wires, txt, 'g', mon, 'g');
  link(wires, txt, 'b', mon, 'b');
  const comps = [...p.components, gen, txt, mon];
  const pix = comps.find((c) => c.label === 'Pixel ×4')!.id;
  const rn = runner(comps, wires);
  const ticks = 2 * 26400 * 6;
  let bad = 0;
  let first = '';
  timed('vga_text_gates + built-in generator and text controller (kernel)', ticks, () => {
    for (let t = 0; t < ticks; t++) {
      rn.step();
      const got = [rn.word('vtt_tim', 0), rn.word('vtt_tim', 1), rn.word(pix)].join();
      const want = [rn.word('ref_gen', 0), rn.word('ref_gen', 1), rn.word('ref_txt', 0)].join();
      if (got !== want) {
        bad++;
        if (!first) first = `tick ${t}: gates ${got}, built-in ${want}`;
      }
    }
  });
  check('text from gates = built-in text controller, clock for clock (HS VS pixel)', bad === 0, `${bad} ticks differ; ${first}`);
  const out = rn.hand().components;
  const a = monRun(out, 'vtt_mon');
  const b = monRun(out, 'ref_mon');
  check('text from gates: both monitors locked on 160x120', a?.mode === '160x120' && b?.mode === '160x120' && a.status === MON_LOCKED && b.status === MON_LOCKED);
  let diff = 0;
  for (let y = 0; y < 120; y++) for (let x = 0; x < 160; x++) if (monPixel(out, 'vtt_mon', x, y) !== monPixel(out, 'ref_mon', x, y)) diff++;
  check('text from gates: the two monitors show the same picture', diff === 0, `${diff} pixels differ`);
}

// ---- 7. The engine's fast mode against the kernel over whole frames (kernel-diff compares the first ticks)

for (const [id, ticks] of [['vga_test_pattern', 2 * 6600 * 3], ['vga_timing_gates', 2 * 6600 * 3]] as const) {
  const p = preset(id);
  const end = (kernel: boolean) => {
    const rn = runner(p.components, p.wires, kernel);
    for (let t = 0; t < ticks; t++) rn.step();
    return JSON.stringify(rn.hand().components.map((c) => [c.id, c.state, c.outputs.map((o) => o.bits ?? o.value)]));
  };
  const e = timed(`${id} on the engine (fast mode, no kernel)`, ticks, () => end(false));
  const k = end(true);
  check(`${id}: engine and kernel end ${ticks / 2} clocks alike`, e === k);
}
setKernelRuns(true);

// ---- 8. FPGA: the monitor's ports go on the board's VGA connector (resources as on the DE10-Lite)

{
  const io = (label: string, x: number, pins: string[]) => ({ kind: pins.length > 1 ? 'portIo' : 'pin', label, rect: { x, y: 0, width: 10, height: 10 }, inputPins: [], outputPins: [], ioPins: pins }) as unknown as BoardIo;
  const board = {
    name: 'VGA_TEST',
    fpga: { clock: { pin: 'CLK', frequency: 50e6 } },
    components: [
      io('LED_R', 0, ['L0', 'L1', 'L2', 'L3']),
      io('VGA_RED', 10, ['R0', 'R1', 'R2', 'R3']),
      io('VGA_GREEN', 20, ['G0', 'G1', 'G2', 'G3']),
      io('VGA_BLUE', 30, ['B0', 'B1', 'B2', 'B3']),
      io('VGA_HS', 40, ['HS']),
      io('VGA_VS', 50, ['VS']),
    ],
  } as unknown as BoardDefinition;
  const part = (bits: number): MappablePart => ({
    compId: 'mon',
    type: 'vgaMonitor',
    label: 'mon',
    boardMapKey: '/mon',
    pins: ['hs', 'vs', 'r', 'g', 'b'].flatMap((k) => {
      const w = k.length === 2 ? 1 : bits;
      return Array.from({ length: w }, (_, bit) => ({ port: `vga_mon_${k}`, bit, width: w, dir: 'out' as const }));
    }),
  });
  const pinOf = (bits: number) => {
    const { mapping } = suggestMapping(board, [part(bits)]);
    return mapping.parts.mon.map((t) => (t?.kind === 'pin' ? board.components.find((c) => `${c.rect.x}_${c.rect.y}` === t.io)!.ioPins[t.pin] : t?.kind ?? '-')).join(' ');
  };
  check('FPGA: 4-bit colours on the VGA connector', pinOf(4) === 'HS VS R0 R1 R2 R3 G0 G1 G2 G3 B0 B1 B2 B3', pinOf(4));
  check('FPGA: 8-bit colours drop their low bits', pinOf(8) === 'HS VS open open open open R0 R1 R2 R3 open open open open G0 G1 G2 G3 open open open open B0 B1 B2 B3', pinOf(8));
  check('FPGA: 2-bit colours on the high bits', pinOf(2) === 'HS VS R2 R3 G2 G3 B2 B3', pinOf(2));
}

// ---- 9. HDL: the timing generator is synthesizable, the monitor becomes output ports

{
  const p = preset('vga_test_pattern');
  const v = generateVerilog('vtp', p.components, p.wires);
  const d = generateVHDL('vtp', p.components, p.wires);
  if (process.env.VGA_HDL) console.log(v, d);
  check('Verilog: the generator counts on the clock edge', /always @\(posedge/.test(v) && /hcount|h_count|hcnt/i.test(v));
  check('Verilog: HS / VS / R / G / B output ports', ['hs', 'vs', 'r', 'g', 'b'].every((k) => new RegExp(`output\\s+(wire\\s+)?(\\[\\d+:0\\]\\s*)?vga_\\w*_${k}\\b`).test(v)));
  check('VHDL: rising_edge and the output ports', /rising_edge/.test(d) && ['hs', 'vs', 'r', 'g', 'b'].every((k) => new RegExp(`vga_\\w*_${k}\\s*:\\s*out`, 'i').test(d)));
}

// ---- 10. Frame latch examples (src/presets/frameLatch): tearing without the latch, whole frames with it

{
  // the frames the screen shows, sampled every 61 ticks over 6 frames: a whole frame is frame p's picture in every
  // row; a torn one is anything else (rows of two frames, the row being painted half old and half new)
  const rgb111 = (v: number) => ((v & 4 ? 0xff0000 : 0) | (v & 2 ? 0xff00 : 0) | (v & 1 ? 0xff : 0)) >>> 0;
  const rowFrame = (pages: Record<string, number[]> | undefined, y: number): number => {
    for (let p = 0; p < 8; p++) {
      let ok = true;
      for (let x = 0; x < FL_SIZE && ok; x++) {
        const i = y * FL_SIZE + x;
        ok = (pages?.[Math.floor(i / VIDEO_PAGE_SIZE)]?.[i % VIDEO_PAGE_SIZE] ?? 0) === rgb111(flBarAt(x, p) ? FL_BAR : FL_BACK);
      }
      if (ok) return p;
    }
    return -1;
  };
  const watch = (id: string) => {
    const p = preset(id);
    check(`${id}: registered`, !!p && p.category === 'music_graphics');
    check(`${id}: on the kernel`, !!p && kernelSimulate(p.components, p.wires) !== undefined);
    const rn = runner(p.components, p.wires);
    const frameTicks = 2 * FL_SIZE * FL_SIZE;
    let torn = 0;
    let whole = 0;
    const seen = new Set<number>();
    for (let t = 1; t <= 6 * frameTicks; t++) {
      rn.step();
      // from the second frame on (the first one is drawn over a black screen)
      if (t < frameTicks + 8 || t % 61) continue;
      const scr = rn.hand().components.find((c) => c.id.endsWith('_scr'))!;
      const rows = Array.from({ length: FL_SIZE }, (_, y) => rowFrame(videoShownPages(scr), y));
      if (rows[0] !== -1 && rows.every((r) => r === rows[0])) {
        whole++;
        seen.add(rows[0]);
      } else torn++;
    }
    return { torn, whole, frames: seen.size };
  };
  const off = watch('frame_latch_tearing');
  check('frame latch off: the screen tears (rows of two frames)', off.torn > 100, JSON.stringify(off));
  const on = watch('frame_latch_vsync');
  check('frame latch on: the shown frame never mixes two frames', on.torn === 0 && on.whole > 150, JSON.stringify(on));
  check('frame latch on: the bar moves (several whole frames shown)', on.frames >= 4, JSON.stringify(on));
}

for (const r of rates) console.log(`  rate ${r}`);
console.log(`vga: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
