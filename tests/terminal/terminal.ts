// Unit tests of the UART and Terminal parts and the terminal screen (src/parts/uart, src/parts/terminal,
// src/terminal): UART bit timing at several divisors, 8N1 frames, FIFOs and overrun, framing errors, the ANSI parser,
// CR / LF / backspace, scrollback, circuits on the engine and the compiled kernel alike, and the example circuits.
//
// Bundled and run by run.mjs (npm run test:terminal). Not part of the app build.
import '../fast-diff/det';
import { UART_POWER_ON, uartEdge, uartFrameBits, uartHostByte, uartOutputs, uartTxLevel, type UartConfig, type UartRun } from '../../src/parts/uart/core';
import { ATTR_BOLD, ATTR_DEFAULT, ATTR_INVERSE, attrBg, attrFg, termBlank, termFeedText, termResize, termRuns, termText, type TermOptions, type TermScreen } from '../../src/terminal/screen';
import { TERM_CLEAR, inboxType, resetInboxForTests } from '../../src/terminal/inbox';
import { keyToBytes, textToBytes } from '../../src/terminal/keys';
import { generateVerilog, generateVHDL } from '../../src/utils/hdlGenerator';
import { setKernelRuns, simulateCircuit, tickClocks } from '../../src/utils/circuitEngine';
import { createComponentInstance, pinKey, updatePinPositions } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { kernelSimulate } from '../../src/kernel/engine';
import { configureUart } from '../../src/parts/uart/model';
import { HELLO_MESSAGE } from '../../src/parts/terminal/demo';
import { configureTerm, termScreenOf, type TermConfig } from '../../src/parts/terminal/model';
import type { CircuitComponentInstance, CircuitWire } from '../../src/types/circuit';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

// ---- UART core: bit timing

const cfgOf = (div: number, depth = 16): UartConfig => ({ div, depth });
const idle = { rx: 1 as const, wr: false, din: 0, rd: false };

for (const div of [1, 2, 3, 4, 7, 16]) {
  const cfg = cfgOf(div);
  const byte = 0xa5;
  let run: UartRun = uartEdge(UART_POWER_ON, cfg, { ...idle, wr: true, din: byte });
  const levels: number[] = [uartTxLevel(run)];
  const busy: boolean[] = [uartOutputs(run, cfg).txbusy];
  for (let e = 1; e < 10 * div + 4; e++) {
    run = uartEdge(run, cfg, idle);
    levels.push(uartTxLevel(run));
    busy.push(uartOutputs(run, cfg).txbusy);
  }
  const want = uartFrameBits(byte).flatMap((b) => Array<number>(div).fill(b));
  check(`tx timing div ${div}: frame`, levels.slice(0, 10 * div).join('') === want.join(''), `${levels.join('')} vs ${want.join('')}`);
  check(`tx timing div ${div}: idle after`, levels.slice(10 * div).every((l) => l === 1));
  check(`tx timing div ${div}: busy for 10N edges`, busy.slice(0, 10 * div).every(Boolean) && busy.slice(10 * div).every((b) => !b));
}

/** Two UARTs, A's TX into B's RX (B reads the level A drove before the edge), bytes written to A when TXRDY */
function link(divA: number, divB: number, bytes: number[], opt: { depthB?: number; read?: boolean; edges?: number } = {}) {
  const ca = cfgOf(divA);
  const cb = cfgOf(divB, opt.depthB ?? 16);
  let a = UART_POWER_ON;
  let b = UART_POWER_ON;
  const got: number[] = [];
  let i = 0;
  let ferr = false;
  let ovr = false;
  const edges = opt.edges ?? (bytes.length + 2) * 10 * Math.max(divA, divB) + 20;
  for (let e = 0; e < edges; e++) {
    const line = uartTxLevel(a);
    const oa = uartOutputs(a, ca);
    const ob = uartOutputs(b, cb);
    const wr = i < bytes.length && oa.txrdy;
    const rd = opt.read !== false && ob.rxav;
    if (rd) got.push(ob.dout);
    a = uartEdge(a, ca, { rx: 1, wr, din: wr ? bytes[i] : 0, rd: false });
    if (wr) i++;
    b = uartEdge(b, cb, { rx: line, wr: false, din: 0, rd });
    ferr ||= b.ferr;
    ovr ||= b.ovr;
  }
  return { got, ferr, ovr, b };
}

{
  const bytes = [0x00, 0xff, 0x55, 0xaa, 0x48, 0x69, 0x0d, 0x0a, 0x80, 0x01];
  for (const div of [1, 2, 3, 4, 5, 8, 13, 16]) {
    const r = link(div, div, bytes);
    check(`loopback div ${div}`, r.got.join() === bytes.join() && !r.ferr && !r.ovr, `${r.got.join()} ferr=${r.ferr}`);
  }
  // a baud rate that does not match gives framing errors (or wrong bytes)
  const bad = link(4, 7, bytes);
  check('mismatched baud: framing error or garbage', bad.ferr || bad.got.join() !== bytes.join());
  // RX FIFO of 2 never read: the first two kept, then overrun; RD takes the head and clears OVR
  const full = link(2, 2, [1, 2, 3, 4], { depthB: 2, read: false });
  check('overrun: FIFO keeps the first bytes', full.b.rxq.join() === '1,2', full.b.rxq.join());
  check('overrun: OVR set', full.b.ovr);
  const after = uartEdge(full.b, cfgOf(2, 2), { ...idle, rd: true });
  check('RD pops the head and clears OVR', after.rxq.join() === '2' && !after.ovr);
}

{
  // TX FIFO of 2: three writes in a row while the first frame goes; the fourth is dropped (TXRDY 0)
  const cfg = cfgOf(4, 2);
  let run: UartRun = UART_POWER_ON;
  const rdy: boolean[] = [];
  for (let k = 0; k < 4; k++) {
    rdy.push(uartOutputs(run, cfg).txrdy);
    run = uartEdge(run, cfg, { ...idle, wr: true, din: 0x30 + k });
  }
  check('tx fifo: first byte on the line at once, two queued', run.txByte === 0x30 && run.txq.join() === '49,50', run.txq.join());
  check('tx fifo: TXRDY drops when full', rdy.join() === 'true,true,true,false' && !uartOutputs(run, cfg).txrdy, rdy.join());
  // the frames follow back to back: 3 x 40 edges
  let frames = '';
  for (let e = 0; e < 120; e++) {
    frames += uartTxLevel(run);
    run = uartEdge(run, cfg, idle);
  }
  // recorded from the fourth write's edge on: 3 edges into the first frame
  const want = ([0x30, 0x31, 0x32].map((b) => uartFrameBits(b).map((x) => String(x).repeat(4)).join('')).join('') + '111').slice(3, 123);
  check('tx fifo: frames back to back', frames === want, frames);
  check('tx fifo: history', run.txTotal === 3 && run.txHist.join() === '48,49,50');
}

{
  // a 1-edge glitch on RX (div 8) is no start bit; a host byte goes straight into the RX FIFO
  const cfg = cfgOf(8);
  let run = uartEdge(UART_POWER_ON, cfg, { ...idle, rx: 0 });
  for (let e = 0; e < 20; e++) run = uartEdge(run, cfg, idle);
  check('glitch is not a start bit', run.rxq.length === 0 && run.rxSt === 0 && !run.ferr);
  const h = uartHostByte(run, cfgOf(8, 1), 65);
  check('host byte into the RX FIFO', h !== null && h.rxq.join() === '65');
  check('host byte refused when full', h !== null && uartHostByte(h, cfgOf(8, 1), 66) === null);
  check('idle edge keeps the run object', uartEdge(UART_POWER_ON, cfg, idle) === UART_POWER_ON);
  // SMP marks the sampling edges: start check after N / 2, then 9 more every N
  let r2 = UART_POWER_ON;
  const smp: number[] = [];
  const frame = uartFrameBits(0x3c).flatMap((b) => Array<number>(8).fill(b));
  for (let e = 0; e < frame.length + 8; e++) {
    r2 = uartEdge(r2, cfg, { ...idle, rx: (frame[e] ?? 1) as 0 | 1 });
    if (r2.rxSmp) smp.push(e);
  }
  check('SMP: sampling edges in the middle of each bit', smp.join() === [4, 12, 20, 28, 36, 44, 52, 60, 68, 76].join(), smp.join());
  check('SMP: byte received', r2.rxq.join() === String(0x3c));
}

// ---- Screen

const O: TermOptions = { lineEnd: 'lf', bsErase: true, scrollback: 3 };
const scr = (text: string, cols = 10, rows = 3, opt: TermOptions = O) => termFeedText(termBlank(cols, rows), text, opt);
const rowsOf = (s: TermScreen) => s.lines.map((l) => l.t.replace(/\s+$/, ''));

{
  let s = scr('Hello\r\nWorld');
  check('text and CR LF', rowsOf(s).join('|') === 'Hello|World|' && s.cx === 5 && s.cy === 1);
  s = scr('ab\ncd');
  check("LF alone: new line ('lf' mode)", rowsOf(s).join('|') === 'ab|cd|');
  s = scr('ab\ncd', 10, 3, { ...O, lineEnd: 'strict' });
  check('LF alone: down only (strict)', rowsOf(s).join('|') === 'ab|  cd|');
  s = scr('ab\rcd\r\nef', 10, 3, { ...O, lineEnd: 'cr' });
  check("CR = new line, CR LF once ('cr' mode)", rowsOf(s).join('|') === 'ab|cd|ef', rowsOf(s).join('|'));
  s = scr('abcd\rX');
  check('CR returns to the start', rowsOf(s)[0] === 'Xbcd');
  s = scr('abc\b\bX');
  check('backspace erases', rowsOf(s)[0] === 'aX' && s.cx === 2, rowsOf(s)[0]);
  s = scr('abc\b\bX', 10, 3, { ...O, bsErase: false });
  check('backspace only moves', rowsOf(s)[0] === 'aXc');
  s = scr('abc\b \b');
  check('BS space BS', rowsOf(s)[0] === 'ab' && s.cx === 2);
  s = scr('a\tb');
  check('tab to column 8', s.lines[0].t.indexOf('b') === 8);
  s = scr('0123456789ab');
  check('wrap at the last column', rowsOf(s).join('|') === '0123456789|ab|');
  s = scr('0123456789');
  check('pending wrap: cursor stays on the last column', s.cy === 0 && s.cx === 9 && s.wrap);
  s = scr('0123456789\r\n');
  check('pending wrap: CR LF makes one new line', s.cy === 1 && s.cx === 0);
  s = scr('1\n2\n3\n4\n5\n6');
  check('scroll: last rows on the screen', rowsOf(s).join('|') === '4|5|6');
  check('scrollback keeps the last lines', s.sb.map((l) => l.t.trim()).join('|') === '1|2|3');
  s = scr('1\n2\n3\n4\n5\n6\n7');
  check('scrollback limit', s.sb.length === 3 && s.sb[0].t.trim() === '2');
  check('text with scrollback', termText(s, true) === '2\n3\n4\n5\n6\n7');
  s = scr('abc\fX');
  check('form feed clears', rowsOf(s).join('|') === 'X||' && s.cx === 1 && s.cy === 0);
}

{
  let s = scr('abc\x1b[2;5HZ');
  check('ESC[r;cH', rowsOf(s)[1] === '    Z' && s.cy === 1 && s.cx === 5);
  s = scr('\x1b[3;3Hx\x1b[Ay\x1b[2Dz\x1b[Bw\x1b[5Cv');
  check('cursor A B C D', rowsOf(s).join('|') === '|  zy|  xw     v', JSON.stringify(rowsOf(s)));
  s = scr('\x1b[99;99HE');
  check('cursor clamped', s.lines[2].t[9] === 'E');
  s = scr('aaaaa\r\nbbbbb\r\nccccc\x1b[2;3H\x1b[J');
  check('ESC[J erases to the end', rowsOf(s).join('|') === 'aaaaa|bb|');
  s = scr('aaaaa\r\nbbbbb\r\nccccc\x1b[2;3H\x1b[1J');
  check('ESC[1J erases to the cursor', rowsOf(s).join('|') === '|   bb|ccccc', JSON.stringify(rowsOf(s)));
  s = scr('aaaaa\r\nbbbbb\x1b[2J');
  check('ESC[2J clears, the cursor stays', rowsOf(s).join('|') === '||' && s.cy === 1 && s.cx === 5);
  s = scr('abcdef\x1b[4D\x1b[K');
  check('ESC[K erases to the end of the line', rowsOf(s)[0] === 'ab');
  s = scr('abcdef\x1b[4D\x1b[1K');
  check('ESC[1K erases to the cursor', rowsOf(s)[0] === '   def');
  s = scr('abcdef\x1b[2K');
  check('ESC[2K erases the line', rowsOf(s)[0] === '');
  s = scr('a\x1b[31mb\x1b[1;44mc\x1b[0md');
  const a = s.lines[0].a!;
  check('SGR: default', a[0] === ATTR_DEFAULT && a[3] === ATTR_DEFAULT);
  check('SGR 31: red text', attrFg(a[1]) === 1 && attrBg(a[1]) === 16);
  check('SGR 1;44: bold, blue background, red kept', attrFg(a[2]) === 1 && attrBg(a[2]) === 4 && (a[2] & ATTR_BOLD) !== 0);
  s = scr('\x1b[92;7mx\x1b[38;5;3;48;5;12my');
  check('SGR bright and inverse', attrFg(s.lines[0].a![0]) === 10 && (s.lines[0].a![0] & ATTR_INVERSE) !== 0);
  check('SGR 38;5 / 48;5', attrFg(s.lines[0].a![1]) === 3 && attrBg(s.lines[0].a![1]) === 12);
  const runs = termRuns(scr('ab\x1b[32mcd\x1b[mef').lines[0]);
  check('runs by attribute', runs.map((r) => r.text.trim()).join('|') === 'ab|cd|ef', runs.map((r) => r.text).join('|'));
  check('plain line has no attributes', scr('plain').lines[0].a === undefined);
  s = scr('ab\x1b[sxyz\x1b[uQ');
  check('save / restore cursor', rowsOf(s)[0] === 'abQyz');
  s = scr('ab\x1b7\r\n\x1b8Q');
  check('ESC 7 / 8', rowsOf(s).join('|') === 'abQ||');
  s = scr('\x1b[?25l');
  check('hide cursor', s.hide);
  s = scr('\x1b[?25l\x1b[?25h');
  check('show cursor', !s.hide);
  s = scr('abc\x1bcX');
  check('ESC c resets', rowsOf(s).join('|') === 'X||');
  s = scr('a\x1b[5zb\x1b]c');
  check('unknown sequences ignored', rowsOf(s)[0] === 'ab' || rowsOf(s)[0] === 'abc', rowsOf(s)[0]);
  // a sequence split over two feeds
  s = termFeedText(termFeedText(termBlank(10, 3), 'x\x1b[3', O), '1my', O);
  check('sequence across feeds', attrFg(s.lines[0].a![1]) === 1 && s.lines[0].t.startsWith('xy'));
  s = scr('1\r\n2\r\n3\x1b[1;1H\x1bMtop');
  check('reverse index scrolls down at the top', rowsOf(s).join('|') === 'top|1|2', JSON.stringify(rowsOf(s)));
  check('same screen for no bytes', termFeedText(s, '', O) === s);
  // resize keeps the top-left and the cursor's row
  const big = scr('l1\r\nl2\r\nl3', 10, 3);
  const small = termResize(big, 4, 2, O);
  check('resize: rows above the cursor into the scrollback', rowsOf(small).join('|') === 'l2|l3' && small.cy === 1 && small.cols === 4);
  check('resize: wider', termResize(big, 20, 5, O).lines[0].t.length === 20);
}

{
  check('keys: Enter CR / LF / CRLF', keyToBytes({ key: 'Enter', ctrlKey: false, altKey: false, metaKey: false })!.join() === '13' && keyToBytes({ key: 'Enter', ctrlKey: false, altKey: false, metaKey: false }, 'crlf')!.join() === '13,10');
  check('keys: Ctrl+C', keyToBytes({ key: 'c', ctrlKey: true, altKey: false, metaKey: false })!.join() === '3');
  check('keys: arrow', keyToBytes({ key: 'ArrowUp', ctrlKey: false, altKey: false, metaKey: false })!.join() === '27,91,65');
  check('keys: Shift alone sends nothing', keyToBytes({ key: 'Shift', ctrlKey: false, altKey: false, metaKey: false }) === null);
  check('paste: line breaks and wide characters', textToBytes('a\r\nb\nç€', 'lf').join() === '97,10,98,10,231,63');
}

// ---- Circuits on the engine and the kernel

type C = CircuitComponentInstance;
type W = CircuitWire;

function build(p: string) {
  const comps: C[] = [];
  const wires: W[] = [];
  const add = (type: string, id: string, conf?: (c: C) => C, x = 100 * comps.length, y = 100): C => {
    let c = createComponentInstance(type as never, x, y, '', `${p}_${id}`);
    if (conf) c = conf(c);
    c = updatePinPositions(c);
    comps.push(c);
    return c;
  };
  const pin = (c: C, key: string) => {
    const q = [...c.inputs, ...c.outputs].find((x) => pinKey(c, x) === key);
    if (!q) throw new Error(`pin ${c.id}.${key}`);
    return q;
  };
  const wire = (a: C, ak: string, b: C, bk: string) =>
    wires.push({ id: `${p}_w${wires.length}`, fromCompId: a.id, fromPinId: pin(a, ak).id, toCompId: b.id, toPinId: pin(b, bk).id, value: 0 } as W);
  return { comps, wires, add, wire };
}

/** Runs `ticks` clock ticks on the engine (fast mode) or the kernel; `feed(tick)` may type bytes between ticks */
function run(comps: C[], wires: W[], ticks: number, kernel: boolean, feed?: (tick: number) => void) {
  setKernelRuns(false);
  const sim = (c: C[], w: W[]) => (kernel ? kernelSimulate(c, w)! : simulateCircuit(c, w, undefined, { timing: 'fast' }));
  let s = sim(comps, wires);
  for (let t = 0; t < ticks; t++) {
    feed?.(t);
    s = sim(tickClocks(s.components), s.wires);
  }
  return s;
}

/** Runs on both, typing the same bytes, and checks they agree; returns the engine's components */
function both(name: string, comps: C[], wires: W[], ticks: number, typed: Record<number, [string, number[]]> = {}) {
  const go = (kernel: boolean) => {
    resetInboxForTests();
    return run(comps, wires, ticks, kernel, (t) => {
      const e = typed[t];
      if (e) inboxType(e[0], e[1]);
    });
  };
  const e = go(false);
  const k = go(true);
  check(`${name}: kernel runs it`, !!kernelSimulate(comps, wires));
  const strip = (cs: C[]) => JSON.stringify(cs.map((c) => ({ id: c.id, state: c.state, out: c.outputs.map((o) => o.bits ?? o.value) })));
  check(`${name}: engine and kernel alike`, strip(e.components) === strip(k.components));
  return e.components;
}

const bytesOf = (s: string) => [...s].map((c) => c.charCodeAt(0));

{
  // UART echo: Terminal TX -> UART RX; RXAV and TXRDY -> RD and WR, DOUT -> DIN; UART TX -> Terminal RX
  for (const div of [1, 3, 4]) {
    const b = build(`echo${div}`);
    const clk = b.add('clock', 'clk');
    const uart = b.add('uart', 'uart', (c) => configureUart(c, { div }));
    const term = b.add('terminal', 'term', (c) => configureTerm(c, { div, cols: 20, rows: 4 }));
    const and = b.add('and', 'and');
    b.wire(clk, 'out', uart, 'clk');
    b.wire(clk, 'out', term, 'clk');
    b.wire(term, 'tx', uart, 'rx');
    b.wire(uart, 'tx', term, 'rx');
    b.wire(uart, 'rxav', and, and.inputs.length ? pinKey(and, and.inputs[0]) : 'in0');
    b.wire(uart, 'txrdy', and, pinKey(and, and.inputs[1]));
    b.wire(and, pinKey(and, and.outputs[0]), uart, 'rd');
    b.wire(and, pinKey(and, and.outputs[0]), uart, 'wr');
    b.wire(uart, 'dout', uart, 'din');
    const termId = term.id;
    const out = both(`echo div ${div}`, b.comps, b.wires, 2 * 10 * div * 8 + 60, { 2: [termId, bytesOf('Hi!\r')] });
    const t = out.find((c) => c.id === termId)!;
    const rows = termScreenOf(t).lines.map((l) => l.t.trimEnd());
    check(`echo div ${div}: typed text comes back`, rows[0] === 'Hi!' && termScreenOf(t).cy === 0 && termScreenOf(t).cx === 0, JSON.stringify(rows));
  }
}

{
  // Parallel terminal: typed bytes on DOUT / AV, written back through DIN / WE (AV drives WE and RE)
  const b = build('par');
  const clk = b.add('clock', 'clk');
  const term = b.add('terminal', 'term', (c) => configureTerm(c, { mode: 'parallel', cols: 16, rows: 2 } as Partial<TermConfig>));
  b.wire(clk, 'out', term, 'clk');
  b.wire(term, 'dout', term, 'din');
  b.wire(term, 'av', term, 'we');
  b.wire(term, 'av', term, 're');
  const out = both('parallel loop', b.comps, b.wires, 40, { 1: [term.id, bytesOf('ok\r\nyes')] });
  const rows = termScreenOf(out.find((c) => c.id === term.id)!).lines.map((l) => l.t.trimEnd());
  check('parallel loop: text written', rows.join('|') === 'ok|yes', rows.join('|'));
  // local echo and the window's clear
  const echoT = b.comps.map((c) => (c.id === term.id ? configureTerm(c, { echo: true }) : c));
  const noLoop = { comps: echoT, wires: b.wires.filter((w) => w.toPinId.endsWith('_clk')) };
  const out2 = both('local echo', noLoop.comps, noLoop.wires, 20, { 1: [term.id, bytesOf('ab')] });
  check('local echo writes typed bytes', termScreenOf(out2.find((c) => c.id === term.id)!).lines[0].t.startsWith('ab'));
  const out3 = both('window clear', noLoop.comps, noLoop.wires, 30, { 1: [term.id, bytesOf('ab')], 12: [term.id, [TERM_CLEAR]] });
  check('TERM_CLEAR blanks the screen', termScreenOf(out3.find((c) => c.id === term.id)!).lines[0].t.trim() === '');
}

// ---- HDL

{
  const p = CIRCUIT_PRESETS.find((x) => x.id === 'terminal_uart_echo')!;
  const v = generateVerilog('echo', p.components, p.wires);
  const h = generateVHDL('echo', p.components, p.wires);
  check('HDL: a Verilog module for the UART', /module lds_uart_d4_f16 \(/.test(v) && /lds_uart_d4_f16 u_\w+/.test(v), v.slice(0, 400));
  check('HDL: a VHDL entity for the UART', /entity lds_uart_d4_f16 is/.test(h) && /entity work\.lds_uart_d4_f16|: lds_uart_d4_f16|lds_uart_d4_f16 port map|work\.lds_uart_d4_f16/i.test(h));
  check('HDL: the UART is not reported as missing', !/uart[^\n]*(no HDL|not convert)/i.test(v));
  const u = createComponentInstance('uart' as never, 0, 0, '', 'hx');
  const one = generateVerilog('one', [updatePinPositions(configureUart(u, { div: 7, depth: 1 }))], []);
  check('HDL: divisor and depth in the module', /module lds_uart_d7_f1 /.test(one) && /16'd7/.test(one) && /16'd3/.test(one) && /\(txn < 1\)/.test(one), one.slice(0, 300));
}

// ---- Example circuits

const preset = (id: string) => CIRCUIT_PRESETS.find((p) => p.id === id)!;
const byId = (cs: C[], suffix: string) => cs.find((c) => c.id.endsWith(suffix))!;
const screenRows = (cs: C[], suffix: string) => termScreenOf(byId(cs, suffix)).lines.map((l) => l.t.trimEnd());
const outLevel = (c: C, k: string) => {
  const p = c.outputs.find((q) => pinKey(c, q) === k)!;
  return p.bits ? p.bits.join('') : String(p.value);
};

/**
 * Runs `ticks` ticks on the engine or the kernel; between ticks `step(tick, comps)` may change parts (a button) and
 * type bytes; `probe(comps)` is called after every tick
 */
function drive(comps: C[], wires: W[], ticks: number, kernel: boolean, step?: (t: number, cs: C[]) => C[], probe?: (cs: C[]) => void) {
  resetInboxForTests();
  setKernelRuns(false);
  const sim = (c: C[], w: W[]) => (kernel ? kernelSimulate(c, w)! : simulateCircuit(c, w, undefined, { timing: 'fast' }));
  let s = sim(comps, wires);
  for (let t = 0; t < ticks; t++) {
    const cs = step ? step(t, s.components) : s.components;
    s = sim(tickClocks(cs), s.wires);
    probe?.(s.components);
  }
  return s.components;
}

const setState = (cs: C[], suffix: string, patch: Record<string, unknown>) => cs.map((c) => (c.id.endsWith(suffix) ? { ...c, state: { ...c.state, ...patch } } : c));

{
  // Hello: the first line arrives with its colours
  const p = preset('terminal_uart_hello');
  for (const kernel of [false, true]) {
    const cs = drive(p.components, p.wires, 14000, kernel);
    const rows = screenRows(cs, '_term');
    check(`hello (${kernel ? 'kernel' : 'engine'}): first line`, rows[0] === 'Hello from a UART!', JSON.stringify(rows.slice(0, 2)));
    check(
      `hello (${kernel ? 'kernel' : 'engine'}): the whole message once`,
      JSON.stringify(rows.slice(0, 5)) === JSON.stringify(['Hello from a UART!', 'Each byte: a start bit, 8 data bits', 'and a stop bit, 4 clock cycles each.', 'Press the button to send it again.', '']),
      JSON.stringify(rows.slice(0, 5)),
    );
    check(`hello (${kernel ? 'kernel' : 'engine'}): it fits the ROM`, HELLO_MESSAGE.length <= 255 && [...HELLO_MESSAGE].every((ch) => ch.length === 1));
    const a = termScreenOf(byId(cs, '_term')).lines[0].a;
    check(`hello (${kernel ? 'kernel' : 'engine'}): coloured`, !!a && attrFg(a[0]) === 2 && attrFg(a[13]) === 3, JSON.stringify(a?.slice(0, 16)));
  }
}

{
  // Echo presets: typed text comes back, through the UART part and through the gate UART, engine and kernel alike
  for (const id of ['terminal_uart_echo', 'uart_gates_echo']) {
    const p = preset(id);
    const term = p.components.find((c) => c.type === 'terminal')!;
    const onKernel = !!kernelSimulate(p.components, p.wires);
    if (!onKernel) console.log(`  ${id}: not on the kernel (${[...new Set(p.components.map((c) => c.type))].join(', ')})`);
    const res = [false, onKernel].map((kernel) => drive(p.components, p.wires, 1200, kernel, (t, cs) => (t === 3 && inboxType(term.id, bytesOf('Gates!\r')), cs)));
    const rows = screenRows(res[0], '_term');
    check(`${id}: echo`, rows[0] === 'Gates!' && termScreenOf(byId(res[0], '_term')).cx === 0, JSON.stringify(rows.slice(0, 2)));
    check(`${id}: engine and kernel alike`, JSON.stringify(res[0].map((c) => c.state)) === JSON.stringify(res[1].map((c) => c.state)));
  }
}

{
  // Gate transmitter against the UART part, fed the same DIN, WR and clock: the same TX level after every tick
  const p = preset('uart_gates_tx');
  const b = { comps: [...p.components], wires: [...p.wires] };
  const clk = byId(b.comps, '_clk');
  const sw = byId(b.comps, '_byte');
  const wr = byId(b.comps, '_wr');
  let uart = createComponentInstance('uart' as never, 1400, 900, '', 'cmp_uart');
  uart = updatePinPositions(configureUart(uart, { div: 4 }));
  b.comps.push(uart);
  const pinOf = (c: C, k: string) => [...c.inputs, ...c.outputs].find((q) => pinKey(c, q) === k)!;
  const add = (a: C, ak: string, k: string) => b.wires.push({ id: `cmp_w${b.wires.length}`, fromCompId: a.id, fromPinId: pinOf(a, ak).id, toCompId: uart.id, toPinId: pinOf(uart, k).id, value: 0 } as W);
  add(clk, 'out', 'clk');
  add(sw, 'out', 'din');
  add(wr, 'out', 'wr');
  const presses: [number, number, number][] = [
    [4, 30, 0x41],
    [200, 210, 0x00],
    [400, 420, 0xff],
    [600, 640, 0x5a],
    [690, 700, 0x81],
  ];
  for (const kernel of [false, true]) {
    let gate = '';
    let part = '';
    const cs = drive(
      b.comps,
      b.wires,
      900,
      kernel,
      (t, cs0) => {
        let cs1 = cs0;
        for (const [on, off, v] of presses) {
          if (t === on - 2) cs1 = setState(cs1, '_byte', { inputValue: v });
          if (t === on) cs1 = setState(cs1, '_send', { on: true });
          if (t === off) cs1 = setState(cs1, '_send', { on: false });
        }
        return cs1;
      },
      (cs1) => {
        gate += outLevel(byId(cs1, '_tx_out'), 'out');
        part += outLevel(byId(cs1, 'cmp_uart'), 'tx');
      },
    );
    const name = kernel ? 'kernel' : 'engine';
    check(`gate TX = UART TX bit for bit (${name})`, gate === part && gate.includes('0'), `\n${gate}\n${part}`);
    check(`gate TX frames reach the terminal (${name})`, screenRows(cs, '_term')[0].startsWith('A'), JSON.stringify(screenRows(cs, '_term')[0]));
    check(`gate TX: five frames (${name})`, (gate.match(/10{1,}/g) ?? []).length >= 5);
  }
}

{
  // Gate receiver against the UART part on the same RX line: RXAV rises on the same tick with the same byte
  const p = preset('uart_gates_rx');
  const b = { comps: [...p.components], wires: [...p.wires] };
  const term = byId(b.comps, '_term');
  const clk = byId(b.comps, '_clk');
  let uart = createComponentInstance('uart' as never, 1400, 900, '', 'cmp_uart');
  uart = updatePinPositions(configureUart(uart, { div: 4 }));
  b.comps.push(uart);
  const pinOf = (c: C, k: string) => [...c.inputs, ...c.outputs].find((q) => pinKey(c, q) === k)!;
  b.wires.push({ id: 'cmp_w1', fromCompId: clk.id, fromPinId: pinOf(clk, 'out').id, toCompId: uart.id, toPinId: pinOf(uart, 'clk').id, value: 0 } as W);
  b.wires.push({ id: 'cmp_w2', fromCompId: term.id, fromPinId: pinOf(term, 'tx').id, toCompId: uart.id, toPinId: pinOf(uart, 'rx').id, value: 0 } as W);
  for (const byte of [0x48, 0xa5, 0x00, 0xff, 0x0d]) {
    let gateAt = -1;
    let partAt = -1;
    let gateByte = '';
    let partByte = '';
    let tick = 0;
    drive(
      b.comps,
      b.wires,
      140,
      false,
      (t, cs) => (t === 2 && inboxType(term.id, [byte]), cs),
      (cs) => {
        tick++;
        const g = byId(cs, '_rx_av');
        const u = byId(cs, 'cmp_uart');
        if (gateAt < 0 && outLevel(g, 'q') === '1') {
          gateAt = tick;
          gateByte = outLevel(byId(cs, '_rx_data'), 'q');
        }
        if (partAt < 0 && outLevel(u, 'rxav') === '1') {
          partAt = tick;
          partByte = outLevel(u, 'dout');
        }
      },
    );
    check(`gate RX = UART RX, byte ${byte}`, gateAt > 0 && gateAt === partAt && gateByte === partByte && gateByte === byte.toString(2).padStart(8, '0').split('').reverse().join(''), `${gateAt}/${partAt} ${gateByte}/${partByte}`);
  }
}

// ---- Example circuits

for (const id of ['terminal_uart_hello', 'terminal_uart_echo', 'uart_gates_tx', 'uart_gates_rx', 'uart_gates_echo']) {
  check(`preset ${id} registered`, CIRCUIT_PRESETS.some((p) => p.id === id));
}

console.log(`terminal: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
