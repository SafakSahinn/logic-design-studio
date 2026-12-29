// v6: the gate graph, read from the BLIF the gate script writes (docs/design/v6-hdl-to-gates.md sections 3 - 5).
//
// The yosys gate script (hdl/yosysBlif.ts yosysGateScript) leaves only these lines in a model:
//   .subckt $_AND_ / $_OR_ / $_XOR_ / $_NAND_ / $_NOR_ / $_XNOR_ A= B= Y=, $_NOT_ A= Y=, $_MUX_ A= B= S= Y=
//   .subckt $_DFF_P_ C= D= Q=, $_DFF_PP0_ / $_DFF_PP1_ C= D= Q= R=   (sequential, milestone M2)
//   .subckt $mem_v2 ... with its .param lines                          (memories, milestone M3, readMemory)
//   .names $false / $true / $undef                                     (the constants)
//   .names a b + "1 1"                                                 (b is a: a renamed net)
// Anything else (a cover yosys did not map, a latch) is an error with its line, so a circuit is never built from a
// netlist this reader only half understood.
//
// This folder must not import React or the app's UI; it runs in Node (tests) and in the simulation worker.
import { NET_FALSE, NET_TRUE, NET_UNDEF, type NetlistPort } from '../netlist';
import { netLabel } from './label';

/** A combinational cell of the gate library */
export type GateOp = 'and' | 'or' | 'xor' | 'nand' | 'nor' | 'xnor' | 'not' | 'mux';

export interface GateCell {
  op: GateOp;
  /** Input nets: A, B for the 2-input gates; A for NOT; A (S = 0), B (S = 1), S for the multiplexer */
  ins: string[];
  out: string;
}

/** A rising-edge D flip-flop with at most one asynchronous clear (R, load 0) or preset (R, load 1) */
export interface GateFlipFlop {
  clock: string;
  d: string;
  q: string;
  clear?: string;
  preset?: string;
}

/** A memory's asynchronous read port: the word at `addr` on `data` (nets LSB first) */
export interface GateMemoryRead {
  addr: string[];
  data: string[];
}

/** A memory's write port on the rising edge of `clock`: `enable` per data bit */
export interface GateMemoryWrite {
  clock: string;
  addr: string[];
  data: string[];
  enable: string[];
}

/** A memory ($mem_v2) whose read ports are all asynchronous (the gate script takes clocked reads' registers out) */
export interface GateMemory {
  /** The HDL's name of the memory ('' when yosys made it up) */
  name: string;
  width: number;
  abits: number;
  /** Words */
  size: number;
  /** Initial words (undefined bits 0), undefined when none is given */
  init?: number[];
  reads: GateMemoryRead[];
  writes: GateMemoryWrite[];
}

export interface GateGraph {
  top: string;
  /** In the HDL's declaration order; bits LSB first, '' = not connected */
  inputs: NetlistPort[];
  outputs: NetlistPort[];
  cells: GateCell[];
  flipFlops: GateFlipFlop[];
  memories: GateMemory[];
}

/** Error of the v6 generator. `code` selects the translated text, `params` fills it */
export class GateSynthError extends Error {
  readonly code: string;
  readonly line: number | undefined;
  readonly params: Record<string, string | number>;

  constructor(code: string, message: string, params: Record<string, string | number> = {}, line?: number) {
    super(line === undefined ? message : `line ${line}: ${message}`);
    this.name = 'GateSynthError';
    this.code = code;
    this.line = line;
    this.params = params;
  }
}

/** Constant nets every front end may use without driving them */
export const CONST_NETS = new Set([NET_FALSE, NET_TRUE, NET_UNDEF]);

const GATES: Record<string, { op: GateOp; pins: string[] }> = {
  $_AND_: { op: 'and', pins: ['A', 'B'] },
  $_OR_: { op: 'or', pins: ['A', 'B'] },
  $_XOR_: { op: 'xor', pins: ['A', 'B'] },
  $_NAND_: { op: 'nand', pins: ['A', 'B'] },
  $_NOR_: { op: 'nor', pins: ['A', 'B'] },
  $_XNOR_: { op: 'xnor', pins: ['A', 'B'] },
  $_NOT_: { op: 'not', pins: ['A'] },
  $_MUX_: { op: 'mux', pins: ['A', 'B', 'S'] },
};

interface Line {
  no: number;
  words: string[];
}

/** The model's lines, comments removed and '\' continuations joined */
function linesOf(text: string): Line[] {
  const out: Line[] = [];
  let pending: Line | null = null;
  const raws = text.split(/\r?\n/);
  for (let i = 0; i < raws.length; i++) {
    let s = raws[i];
    const hash = s.indexOf('#');
    if (hash >= 0) s = s.slice(0, hash);
    const cont = /\\\s*$/.test(s);
    if (cont) s = s.replace(/\\\s*$/, '');
    const words = s.trim().split(/\s+/).filter(Boolean);
    if (pending) pending.words.push(...words);
    else pending = { no: i + 1, words };
    if (!cont) {
      if (pending.words.length) out.push(pending);
      pending = null;
    }
  }
  if (pending && pending.words.length) out.push(pending);
  return out;
}

/** "A=net" pairs of a .subckt line */
function pinsOf(words: string[], line: number): Map<string, string> {
  const pins = new Map<string, string>();
  for (const w of words) {
    const eq = w.indexOf('=');
    if (eq <= 0) throw new GateSynthError('blifSyntax', `a pin of the form name=net was expected, got ${w}`, { token: w }, line);
    pins.set(w.slice(0, eq), w.slice(eq + 1));
  }
  return pins;
}

/** A .param value of the form yosys writes it: a binary number (MSB first, x / z for undefined bits) or a "string" */
type ParamValue = string;

/** A parameter as a number (undefined bits 0) */
function paramNumber(params: Map<string, ParamValue>, name: string, line: number): number {
  const v = params.get(name);
  if (v === undefined || !/^[01xz]+$/.test(v)) throw new GateSynthError('blifSyntax', `the memory has no parameter ${name}`, { token: name }, line);
  return parseInt(v.replace(/[xz]/g, '0'), 2);
}

/** A parameter's bit i (LSB = 0) */
const paramBit = (params: Map<string, ParamValue>, name: string, i: number): string => {
  const v = params.get(name) ?? '';
  return v[v.length - 1 - i] ?? '0';
};

/**
 * A memory cell ($mem_v2) as a GateMemory, or a GateSynthError 'memoryShape' when it is a shape no library part takes
 * (the generator then maps it to flip-flops: yosysGateScript with memories 'flipFlops')
 */
function readMemory(pins: Map<string, string>, params: Map<string, ParamValue>, line: number): GateMemory {
  const num = (name: string) => paramNumber(params, name, line);
  const width = num('WIDTH');
  const abits = num('ABITS');
  const size = num('SIZE');
  const nRead = num('RD_PORTS');
  const nWrite = num('WR_PORTS');
  const memid = params.get('MEMID') ?? '';
  // ("\\m": a public name, "$mem$..." one yosys made up)
  const name = netLabel(memid.replace(/^"|"$/g, '').replace(/^\\+/, ''));
  const shape = (why: string) => new GateSynthError('memoryShape', `the memory ${name || '(unnamed)'} ${why}`, { memory: name, why }, line);
  /** Pin bit i of a bus pin (yosys writes a 1-bit bus without the index) */
  const bit = (pin: string, i: number, n: number): string => {
    const net = pins.get(`${pin}[${i}]`) ?? (n === 1 ? pins.get(pin) : undefined);
    if (net === undefined) throw new GateSynthError('missingPin', `$mem_v2 has no pin ${pin}[${i}]`, { cell: '$mem_v2', pin: `${pin}[${i}]` }, line);
    return net;
  };
  const bus = (pin: string, from: number, count: number, total: number) => Array.from({ length: count }, (_, i) => bit(pin, from + i, total));
  if (num('OFFSET') !== 0) throw shape('starts at an address other than 0');
  if (width < 1 || width > 32) throw shape(`is ${width} bits wide (a library memory holds 1 to 32)`);
  if (abits > 24) throw shape(`has ${abits} address bits (a library memory has at most 24)`);
  if (nWrite > 1) throw shape(`has ${nWrite} write ports (a library memory has one)`);
  if (nRead < 1) throw shape('is never read');
  const reads: GateMemoryRead[] = [];
  for (let k = 0; k < nRead; k++) {
    if (paramBit(params, 'RD_CLK_ENABLE', k) !== '0') throw shape('has a clocked read port left in it');
    if (paramBit(params, 'RD_WIDE_CONTINUATION', k) === '1') throw shape('has a read port wider than its words');
    reads.push({ addr: bus('RD_ADDR', k * abits, abits, nRead * abits), data: bus('RD_DATA', k * width, width, nRead * width) });
  }
  const writes: GateMemoryWrite[] = [];
  for (let k = 0; k < nWrite; k++) {
    if (paramBit(params, 'WR_CLK_ENABLE', k) !== '1') throw shape('is written without a clock (an asynchronous write)');
    if (paramBit(params, 'WR_WIDE_CONTINUATION', k) === '1') throw shape('has a write port wider than its words');
    const clock = bit('WR_CLK', k, nWrite);
    if (paramBit(params, 'WR_CLK_POLARITY', k) !== '1') {
      const reg = name || 'a memory';
      throw new GateSynthError('fallingEdgeClock', `${reg} is clocked on the falling edge of ${netLabel(clock) || clock}; use the rising edge (posedge)`, { register: reg, signal: netLabel(clock) || clock }, line);
    }
    writes.push({ clock, addr: bus('WR_ADDR', k * abits, abits, nWrite * abits), data: bus('WR_DATA', k * width, width, nWrite * width), enable: bus('WR_EN', k * width, width, nWrite * width) });
  }
  // initial words: INIT holds SIZE words, word 0 in the low bits
  const initText = params.get('INIT') ?? '';
  let init: number[] | undefined;
  if (/[01]/.test(initText)) {
    init = [];
    for (let w = 0; w < size; w++) {
      let v = 0;
      for (let b = 0; b < width; b++) if (initText[initText.length - 1 - (w * width + b)] === '1') v += 2 ** b;
      init.push(v);
    }
  }
  return { name, width, abits, size, ...(init ? { init } : {}), reads, writes };
}

/**
 * Reads the gate BLIF of one flat model. `inputs` / `outputs` are the top module's ports in declaration order (from
 * the StoredNetlist), with their bit nets as yosys named them.
 */
export function readGateGraph(blif: string, top: string, inputs: NetlistPort[], outputs: NetlistPort[]): GateGraph {
  const cells: GateCell[] = [];
  const flipFlops: GateFlipFlop[] = [];
  const memCells: { pins: Map<string, string>; params: Map<string, ParamValue>; line: number }[] = [];
  /** The .param lines that follow a memory cell go to it */
  let paramsOf: Map<string, ParamValue> | undefined;
  /** renamed net -> the net it is */
  const alias = new Map<string, string>();
  const lines = linesOf(blif);
  let models = 0;
  for (let i = 0; i < lines.length; i++) {
    const { no, words } = lines[i];
    const head = words[0];
    if (!head.startsWith('.')) throw new GateSynthError('blifSyntax', `unexpected ${head}`, { token: head }, no);
    if (head === '.param') {
      paramsOf?.set(words[1] ?? '', words.slice(2).join(' '));
      continue;
    }
    paramsOf = undefined;
    switch (head) {
      case '.model':
        if (++models > 1) throw new GateSynthError('blifModels', 'the gate netlist must have one flat model', {}, no);
        break;
      case '.inputs':
      case '.outputs':
      case '.end':
        break;
      case '.names': {
        const nets = words.slice(1);
        const rows: string[] = [];
        while (i + 1 < lines.length && !lines[i + 1].words[0].startsWith('.')) rows.push(lines[++i].words.join(' '));
        if (nets.length === 1 && CONST_NETS.has(nets[0])) break;
        if (nets.length === 2 && rows.length === 1 && rows[0] === '1 1') {
          if (nets[1] !== nets[0]) alias.set(nets[1], nets[0]);
          break;
        }
        if (nets.length === 1 && rows.length <= 1) {
          // a constant on a named net: "1" or nothing (0)
          alias.set(nets[0], rows[0] === '1' ? NET_TRUE : NET_FALSE);
          break;
        }
        throw new GateSynthError('lutCell', `a logic cover yosys did not map to gates drives ${nets[nets.length - 1]}`, { net: nets[nets.length - 1] }, no);
      }
      case '.subckt': {
        const type = words[1] ?? '';
        const pins = pinsOf(words.slice(2), no);
        const pin = (name: string) => {
          const net = pins.get(name);
          if (net === undefined) throw new GateSynthError('missingPin', `${type} has no pin ${name}`, { cell: type, pin: name }, no);
          return net;
        };
        const g = GATES[type];
        if (g) {
          cells.push({ op: g.op, ins: g.pins.map(pin), out: pin('Y') });
          break;
        }
        if (type === '$_DFF_P_') {
          flipFlops.push({ clock: pin('C'), d: pin('D'), q: pin('Q') });
          break;
        }
        if (type === '$_DFF_PP0_' || type === '$_DFF_PP1_') {
          const ff: GateFlipFlop = { clock: pin('C'), d: pin('D'), q: pin('Q') };
          if (type === '$_DFF_PP0_') ff.clear = pin('R');
          else ff.preset = pin('R');
          flipFlops.push(ff);
          break;
        }
        // (no line for these: it would be the BLIF's, not the HDL's)
        if (type === '$mem_v2') {
          paramsOf = new Map();
          memCells.push({ pins, params: paramsOf, line: no });
          break;
        }
        if (/^\$_DLATCH/.test(type)) throw new GateSynthError('latch', `a latch is inferred on ${netLabel(pins.get('Q') ?? '') || 'a signal'}: a combinational always block leaves it unassigned on some path (an if without else, a case without default)`, { signal: netLabel(pins.get('Q') ?? '') });
        if (/^\$_(SR|DFFSR|ALDFF)/.test(type)) throw new GateSynthError('setAndReset', `${netLabel(pins.get('Q') ?? '') || 'a register'} has both an asynchronous set and reset (or an asynchronous load); keep one of them`, { signal: netLabel(pins.get('Q') ?? '') });
        throw new GateSynthError('unknownCell', `unknown cell ${type}`, { cell: type });
      }
      case '.latch':
        throw new GateSynthError('latch', 'the design keeps a latch');
      default:
        // timing and attribute directives carry nothing the circuit needs
        break;
    }
  }

  // follow renamings to the net that is driven
  const resolve = (net: string): string => {
    let n = net;
    for (let k = 0; k < 10_000 && alias.has(n); k++) n = alias.get(n)!;
    return n;
  };
  const fixPorts = (ports: NetlistPort[]) => ports.map((p) => ({ name: p.name, bits: p.bits.map((b) => (b ? resolve(b) : b)) }));
  const memories = memCells.map((m) => readMemory(m.pins, m.params, m.line)).map((m) => ({
    ...m,
    reads: m.reads.map((r) => ({ addr: r.addr.map(resolve), data: r.data })),
    writes: m.writes.map((w) => ({ clock: resolve(w.clock), addr: w.addr.map(resolve), data: w.data.map(resolve), enable: w.enable.map(resolve) })),
  }));
  return {
    top,
    inputs: inputs.map((p) => ({ name: p.name, bits: [...p.bits] })),
    outputs: fixPorts(outputs),
    cells: cells.map((c) => ({ ...c, ins: c.ins.map(resolve), out: c.out })),
    flipFlops: flipFlops.map((f) => ({
      clock: resolve(f.clock),
      d: resolve(f.d),
      q: f.q,
      ...(f.clear ? { clear: resolve(f.clear) } : {}),
      ...(f.preset ? { preset: resolve(f.preset) } : {}),
    })),
    memories,
  };
}
