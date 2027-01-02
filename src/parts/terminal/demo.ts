// Example circuits of the UART and the Terminal, and a UART built only from standard parts (counters, a shift
// register, J-K and D flip-flops, gates, splitters), step by step (docs/uart-from-gates.md):
//
//   terminal_uart_hello  a counter steps a ROM that holds a message with ANSI colours; the UART sends it to a Terminal
//   terminal_uart_echo   what is typed in the Terminal goes to the UART and straight back (RXAV and TXRDY -> RD, WR)
//   uart_gates_tx        step 1: a transmitter from standard parts sends the byte on 8 switches at a button press
//   uart_gates_rx        step 2: a receiver from standard parts shows the typed bytes on hex digits
//   uart_gates_echo      step 3: both together echo what is typed, like terminal_uart_echo with no UART part
//
// The gate-built UART runs 4 clock cycles a bit (a 2-bit baud counter), 8N1, with the same timing as the UART part:
// its TX waveform matches the UART part's bit for bit (tests/terminal). The labels come from presetLocales by part id.
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../../types/circuit';
import {
  configureMem,
  configureRam,
  createComponentInstance,
  pinKey,
  setBitWidth,
  updatePinPositions,
} from '../../utils/componentModel';
import { configureSplitter } from '../splitter/model';
import { configureUart } from '../uart/model';
import { configureTerm, type TermConfig } from './model';

type C = CircuitComponentInstance;

/** Clock rate of the examples and the gate UART's clock cycles a bit */
export const TERMINAL_DEMO_HZ = 1000;
export const GATE_UART_DIV = 4;

/** The message of terminal_uart_hello (bytes, ANSI escapes included) */
export const HELLO_MESSAGE =
  '\x1b[1;32mHello\x1b[0m from a \x1b[1;33mUART\x1b[0m!\r\n' +
  'Each byte: a start bit, 8 data bits\r\n' +
  'and a stop bit, 4 clock cycles each.\r\n' +
  '\x1b[36mPress the button to send it again.\x1b[0m\r\n';

class Sheet {
  components: C[] = [];
  wires: CircuitWire[] = [];
  private readonly prefix: string;
  constructor(prefix: string) {
    this.prefix = prefix;
  }

  add(type: string, x: number, y: number, id: string, conf?: (c: C) => C, state?: Record<string, unknown>): C {
    let c = createComponentInstance(type as never, x, y, '', `${this.prefix}_${id}`);
    if (conf) c = conf(c);
    if (state) c = { ...c, state: { ...c.state, ...state } };
    c = updatePinPositions(c);
    this.components.push(c);
    return c;
  }

  pin(c: C, key: string): CircuitPin {
    const p = [...c.inputs, ...c.outputs].find((q) => pinKey(c, q) === key);
    if (!p) throw new Error(`preset pin ${c.id}.${key}`);
    return p;
  }

  link(a: C, ak: string, b: C, bk: string): void {
    this.wires.push({ id: `w${this.wires.length + 1}`, fromCompId: a.id, fromPinId: this.pin(a, ak).id, toCompId: b.id, toPinId: this.pin(b, bk).id, value: 0 });
  }

  /** A pin given as part and key */
  wire([a, ak]: [C, string], [b, bk]: [C, string]): void {
    this.link(a, ak, b, bk);
  }
}

type Pin = [C, string];

const terminal = (patch: Partial<TermConfig>) => (c: C) => configureTerm(c, { cols: 40, rows: 12, div: GATE_UART_DIV, ...patch });
const clockState = { frequencyHz: TERMINAL_DEMO_HZ };
const width = (w: number) => (c: C) => setBitWidth(c, w);
const constant = (w: number, v: number) => ({ conf: width(w), state: { constValue: v } });

export function terminalHelloPreset(): { components: C[]; wires: CircuitWire[] } {
  const s = new Sheet('th');
  const msg = [...HELLO_MESSAGE].map((ch) => 256 | (ch.charCodeAt(0) & 255));
  const clk = s.add('clock', 40, 60, 'clk', undefined, clockState);
  const again = s.add('pushbutton', 40, 200, 'again');
  const vcc = s.add('vcc', 60, 320, 'vcc');
  const cnt = s.add('counter', 180, 60, 'cnt', (c) => configureMem(c, { width: 8 }));
  const rom = s.add('rom', 360, 60, 'rom', (c) => configureRam(c, { addrWidth: 8, dataWidth: 9 }), { memPages: { 0: Array.from({ length: 256 }, (_, i) => msg[i] ?? 0) } });
  const split = s.add('splitter', 580, 80, 'split', (c) => configureSplitter(c, { incoming: 9, fanout: 2, bitEnd: [...Array<number>(8).fill(1), 2] }));
  const and = s.add('and', 660, 220, 'and');
  const probe = s.add('probe', 660, 20, 'byte', undefined, { radix: '16' });
  const uart = s.add('uart', 800, 40, 'uart', (c) => configureUart(c, { div: GATE_UART_DIV }));
  const term = s.add('terminal', 1100, 40, 'term', terminal({}));
  s.link(clk, 'out', cnt, 'clk');
  s.link(again, 'out', cnt, 'clr');
  s.link(vcc, 'out', cnt, 'ud');
  s.link(cnt, 'q', rom, 'a');
  s.link(rom, 'd', split, 'in0');
  s.link(split, 'out0', uart, 'din');
  s.link(split, 'out0', probe, 'in');
  // WR (and the next address) while the word is a character (bit 8) and the UART has room
  s.link(split, 'out1', and, 'in0');
  s.link(uart, 'txrdy', and, 'in1');
  s.link(and, 'out', uart, 'wr');
  s.link(and, 'out', cnt, 'ct');
  s.link(clk, 'out', uart, 'clk');
  s.link(again, 'out', uart, 'rst');
  s.link(clk, 'out', term, 'clk');
  s.link(again, 'out', term, 'rst');
  s.link(uart, 'tx', term, 'rx');
  s.link(term, 'tx', uart, 'rx');
  return { components: s.components, wires: s.wires };
}

export function terminalEchoPreset(): { components: C[]; wires: CircuitWire[] } {
  const s = new Sheet('te');
  const clk = s.add('clock', 40, 60, 'clk', undefined, clockState);
  const and = s.add('and', 120, 200, 'and');
  const probe = s.add('probe', 80, 300, 'byte', undefined, { radix: '16' });
  const uart = s.add('uart', 300, 40, 'uart', (c) => configureUart(c, { div: GATE_UART_DIV }));
  const term = s.add('terminal', 600, 40, 'term', terminal({}));
  const osc = s.add('digitalOscilloscope', 300, 420, 'osc', undefined, { oscStates: 30 });
  s.link(clk, 'out', uart, 'clk');
  s.link(clk, 'out', term, 'clk');
  s.link(term, 'tx', uart, 'rx');
  s.link(uart, 'tx', term, 'rx');
  // echo: a byte waiting and room to send it -> read it (RD) and write it back (WR) on the same edge
  s.link(uart, 'rxav', and, 'in0');
  s.link(uart, 'txrdy', and, 'in1');
  s.link(and, 'out', uart, 'rd');
  s.link(and, 'out', uart, 'wr');
  s.link(uart, 'dout', uart, 'din');
  s.link(uart, 'dout', probe, 'in');
  // the oscilloscope: the line from the terminal, where the UART samples it, and the line back
  s.link(clk, 'out', osc, 'clk');
  s.link(term, 'tx', osc, 'in1');
  s.link(uart, 'smp', osc, 'in2');
  s.link(uart, 'tx', osc, 'in3');
  return { components: s.components, wires: s.wires };
}

// ---- The UART from standard parts

/**
 * Transmitter (part ids tx_*): BUSY is a J-K flip-flop (J = WR, K = DONE), so WR starts a frame only while idle.
 * START = WR and not BUSY loads the shift register with the frame (stop 1, data bits 7..0, start 0: the last stage,
 * which is OUT, holds the start bit) and clears both counters. While BUSY the 2-bit baud counter counts; its carry
 * (value 3) and BUSY make TICK once every 4 cycles: the register shifts (a 1 comes in) and the bit counter counts.
 * TICK while the bit counter is at 9 (bits 3 and 0) is DONE: the stop bit has had its 4 cycles and BUSY clears.
 * TX = OUT or not BUSY, so the line idles at 1 (also at power-on, when the register holds zeros).
 */
export function gateTransmitter(s: Sheet, x: number, y: number, clk: Pin, din: Pin, wr: Pin): { tx: Pin; ready: Pin } {
  const vcc = s.add('vcc', x, y + 460, 'tx_vcc');
  const gnd = s.add('gnd', x + 120, y + 460, 'tx_gnd');
  const zero2 = s.add('constant', x + 120, y + 20, 'tx_zero2', constant(2, 0).conf, constant(2, 0).state);
  const zero4 = s.add('constant', x + 120, y + 160, 'tx_zero4', constant(4, 0).conf, constant(4, 0).state);
  const busy = s.add('flipFlopJK', x, y + 300, 'tx_busy');
  const start = s.add('and', x + 120, y + 300, 'tx_start');
  const baud = s.add('counter', x + 220, y, 'tx_baud', (c) => configureMem(c, { width: 2 }));
  const tick = s.add('and', x + 380, y + 20, 'tx_tick');
  const bits = s.add('counter', x + 220, y + 140, 'tx_bits', (c) => configureMem(c, { width: 4 }));
  const bsplit = s.add('splitter', x + 380, y + 160, 'tx_bsplit', (c) => configureSplitter(c, { incoming: 4, fanout: 4 }));
  const last = s.add('and', x + 480, y + 160, 'tx_last');
  const done = s.add('and', x + 580, y + 160, 'tx_done');
  const dsplit = s.add('splitter', x + 220, y + 300, 'tx_dsplit', (c) => configureSplitter(c, { incoming: 8, fanout: 8 }));
  const sr = s.add('shiftRegister', x + 340, y + 300, 'tx_sr', (c) => configureMem(c, { width: 1, length: 10, parallel: true }));
  const out = s.add('or', x + 620, y + 320, 'tx_out');
  s.wire(wr, [busy, 'j']);
  s.link(done, 'out', busy, 'k');
  s.wire(clk, [busy, 'clk']);
  s.wire(wr, [start, 'in0']);
  s.link(busy, 'qn', start, 'in1');
  for (const [c, z] of [
    [baud, zero2],
    [bits, zero4],
  ] as const) {
    s.wire(clk, [c, 'clk']);
    s.link(start, 'out', c, 'ld');
    s.link(z, 'out', c, 'd');
    s.link(vcc, 'out', c, 'ud');
  }
  s.link(busy, 'q', baud, 'ct');
  s.link(baud, 'carry', tick, 'in0');
  s.link(busy, 'q', tick, 'in1');
  s.link(tick, 'out', bits, 'ct');
  s.link(bits, 'q', bsplit, 'in0');
  s.link(bsplit, 'out3', last, 'in0');
  s.link(bsplit, 'out0', last, 'in1');
  s.link(tick, 'out', done, 'in0');
  s.link(last, 'out', done, 'in1');
  // the frame: stage 9 (OUT) start bit 0, stages 8..1 data bits 0..7, stage 0 stop bit 1
  s.wire(din, [dsplit, 'in0']);
  s.link(gnd, 'out', sr, 'd9');
  for (let i = 0; i < 8; i++) s.link(dsplit, `out${i}`, sr, `d${8 - i}`);
  s.link(vcc, 'out', sr, 'd0');
  s.link(vcc, 'out', sr, 'in');
  s.link(start, 'out', sr, 'ld');
  s.link(tick, 'out', sr, 'sh');
  s.wire(clk, [sr, 'clk']);
  s.link(sr, 'out', out, 'in0');
  s.link(busy, 'qn', out, 'in1');
  return { tx: [out, 'out'], ready: [busy, 'qn'] };
}

/**
 * Receiver (part ids rx_*): BUSY is a J-K flip-flop set by a 0 on RX while idle (START = not RX and not BUSY) and
 * cleared by END. START loads the 2-bit baud counter with 2, so its carry (3) comes 2 cycles after the start edge, in
 * the middle of the start bit, and every 4 cycles after it: SAMPLE = carry and BUSY. Each SAMPLE shifts RX into a
 * 9-stage shift register and counts the bit counter (0 start, 1-8 data, 9 stop). SAMPLE at count 9 is END: the
 * register's stages 7..0 hold data bits 0..7 then (stage 0 the newest), an 8-bit register keeps them (DOUT) and the
 * RXAV J-K flip-flop turns on until RD.
 */
export function gateReceiver(s: Sheet, x: number, y: number, clk: Pin, rx: Pin, rd: Pin): { dout: Pin; rxav: Pin } {
  const vcc = s.add('vcc', x, y + 460, 'rx_vcc');
  const two = s.add('constant', x + 120, y + 20, 'rx_two', constant(2, 2).conf, constant(2, 2).state);
  const zero4 = s.add('constant', x + 120, y + 160, 'rx_zero4', constant(4, 0).conf, constant(4, 0).state);
  const inv = s.add('not', x, y + 220, 'rx_not');
  const busy = s.add('flipFlopJK', x, y + 300, 'rx_busy');
  const start = s.add('and', x + 120, y + 300, 'rx_start');
  const baud = s.add('counter', x + 220, y, 'rx_baud', (c) => configureMem(c, { width: 2 }));
  const sample = s.add('and', x + 380, y + 20, 'rx_sample');
  const bits = s.add('counter', x + 220, y + 140, 'rx_bits', (c) => configureMem(c, { width: 4 }));
  const bsplit = s.add('splitter', x + 380, y + 160, 'rx_bsplit', (c) => configureSplitter(c, { incoming: 4, fanout: 4 }));
  const last = s.add('and', x + 480, y + 160, 'rx_last');
  const end = s.add('and', x + 580, y + 160, 'rx_end');
  const sr = s.add('shiftRegister', x + 220, y + 300, 'rx_sr', (c) => configureMem(c, { width: 1, length: 9, parallel: true }));
  const join = s.add('splitter', x + 560, y + 300, 'rx_join', (c) => ({ ...configureSplitter(c, { incoming: 8, fanout: 8 }), rotation: 180 }));
  const data = s.add('register', x + 640, y + 280, 'rx_data', (c) => configureMem(c, { width: 8 }));
  const av = s.add('flipFlopJK', x + 640, y + 420, 'rx_av');
  s.wire(rx, [inv, 'in']);
  s.link(inv, 'out', busy, 'j');
  s.link(end, 'out', busy, 'k');
  s.wire(clk, [busy, 'clk']);
  s.link(inv, 'out', start, 'in0');
  s.link(busy, 'qn', start, 'in1');
  for (const [c, v] of [
    [baud, two],
    [bits, zero4],
  ] as const) {
    s.wire(clk, [c, 'clk']);
    s.link(start, 'out', c, 'ld');
    s.link(v, 'out', c, 'd');
    s.link(vcc, 'out', c, 'ud');
  }
  s.link(busy, 'q', baud, 'ct');
  s.link(baud, 'carry', sample, 'in0');
  s.link(busy, 'q', sample, 'in1');
  s.link(sample, 'out', bits, 'ct');
  s.link(bits, 'q', bsplit, 'in0');
  s.link(bsplit, 'out3', last, 'in0');
  s.link(bsplit, 'out0', last, 'in1');
  s.link(sample, 'out', end, 'in0');
  s.link(last, 'out', end, 'in1');
  s.wire(rx, [sr, 'in']);
  s.link(sample, 'out', sr, 'sh');
  s.wire(clk, [sr, 'clk']);
  // data bit i is stage 7 - i when END comes (before the stop bit shifts in)
  for (let i = 0; i < 8; i++) s.link(sr, `q${7 - i}`, join, `out${i}`);
  s.link(join, 'in0', data, 'd');
  s.link(end, 'out', data, 'en');
  s.wire(clk, [data, 'clk']);
  s.link(end, 'out', av, 'j');
  s.wire(rd, [av, 'k']);
  s.wire(clk, [av, 'clk']);
  return { dout: [data, 'q'], rxav: [av, 'q'] };
}

export function uartGatesTxPreset(): { components: C[]; wires: CircuitWire[] } {
  const s = new Sheet('gt');
  const clk = s.add('clock', 40, 60, 'clk', undefined, clockState);
  const sw = s.add('switch', 40, 200, 'byte', width(8), { inputValue: 0x41 });
  const btn = s.add('pushbutton', 40, 360, 'send');
  const edge = s.add('flipFlopD', 140, 440, 'edge');
  const wr = s.add('and', 160, 340, 'wr');
  // one WR per press: the button now and not on the edge before (a D flip-flop remembers it)
  s.link(btn, 'out', edge, 'd');
  s.link(clk, 'out', edge, 'clk');
  s.link(btn, 'out', wr, 'in0');
  s.link(edge, 'qn', wr, 'in1');
  const { tx, ready } = gateTransmitter(s, 280, 40, [clk, 'out'], [sw, 'out'], [wr, 'out']);
  const led = s.add('led', 1040, 560, 'ready');
  s.wire(ready, [led, 'in']);
  const term = s.add('terminal', 1100, 40, 'term', terminal({}));
  s.link(clk, 'out', term, 'clk');
  s.wire(tx, [term, 'rx']);
  return { components: s.components, wires: s.wires };
}

export function uartGatesRxPreset(): { components: C[]; wires: CircuitWire[] } {
  const s = new Sheet('gr');
  const clk = s.add('clock', 40, 60, 'clk', undefined, clockState);
  const term = s.add('terminal', 40, 640, 'term', terminal({ echo: true }));
  const btn = s.add('pushbutton', 120, 200, 'read');
  const { dout, rxav } = gateReceiver(s, 280, 40, [clk, 'out'], [term, 'tx'], [btn, 'out']);
  s.link(clk, 'out', term, 'clk');
  const hex = s.add('probe', 1080, 260, 'dout', undefined, { radix: '16' });
  const led = s.add('led', 1080, 460, 'rxav');
  s.wire(dout, [hex, 'in']);
  s.wire(rxav, [led, 'in']);
  return { components: s.components, wires: s.wires };
}

export function uartGatesEchoPreset(): { components: C[]; wires: CircuitWire[] } {
  const s = new Sheet('ge');
  const clk = s.add('clock', 40, 60, 'clk', undefined, clockState);
  const term = s.add('terminal', 1100, 40, 'term', terminal({}));
  const echo = s.add('and', 160, 620, 'echo');
  // a received byte and an idle transmitter: send it back (WR) and take it (RD) on the same edge
  const { dout, rxav } = gateReceiver(s, 280, 40, [clk, 'out'], [term, 'tx'], [echo, 'out']);
  const { tx, ready } = gateTransmitter(s, 280, 620, [clk, 'out'], dout, [echo, 'out']);
  s.wire(rxav, [echo, 'in0']);
  s.wire(ready, [echo, 'in1']);
  s.link(clk, 'out', term, 'clk');
  s.wire(tx, [term, 'rx']);
  return { components: s.components, wires: s.wires };
}
