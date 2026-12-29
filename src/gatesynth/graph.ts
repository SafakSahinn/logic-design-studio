// v6: the gate graph, read from the BLIF the gate script writes (docs/design/v6-hdl-to-gates.md sections 3 - 5).
//
// The yosys gate script (hdl/yosysBlif.ts yosysGateScript) leaves only these lines in a model:
//   .subckt $_AND_ / $_OR_ / $_XOR_ / $_NAND_ / $_NOR_ / $_XNOR_ A= B= Y=, $_NOT_ A= Y=, $_MUX_ A= B= S= Y=
//   .subckt $_DFF_P_ C= D= Q=, $_DFF_PP0_ / $_DFF_PP1_ C= D= Q= R=   (sequential, milestone M2)
//   .subckt $mem_v2 ...                                                (memories, milestone M3)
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

export interface GateGraph {
  top: string;
  /** In the HDL's declaration order; bits LSB first, '' = not connected */
  inputs: NetlistPort[];
  outputs: NetlistPort[];
  cells: GateCell[];
  flipFlops: GateFlipFlop[];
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

/**
 * Reads the gate BLIF of one flat model. `inputs` / `outputs` are the top module's ports in declaration order (from
 * the StoredNetlist), with their bit nets as yosys named them.
 */
export function readGateGraph(blif: string, top: string, inputs: NetlistPort[], outputs: NetlistPort[]): GateGraph {
  const cells: GateCell[] = [];
  const flipFlops: GateFlipFlop[] = [];
  /** renamed net -> the net it is */
  const alias = new Map<string, string>();
  const lines = linesOf(blif);
  let models = 0;
  for (let i = 0; i < lines.length; i++) {
    const { no, words } = lines[i];
    const head = words[0];
    if (!head.startsWith('.')) throw new GateSynthError('blifSyntax', `unexpected ${head}`, { token: head }, no);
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
        if (type === '$mem_v2') throw new GateSynthError('memory', 'memories are not turned into parts yet');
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
  };
}
