// v6 milestones M1 - M2: a gate graph -> one IC sheet of the gate library (docs/design/v6-hdl-to-gates.md sections 5 - 8).
//
// The sheet keeps the gate library rules (presets/rv32i/gates/lib.ts): only 1-bit gates, NOTs, splitters and library
// ICs (the MUX2 bit cell) inside, no constant part (constants come in on the ONE / ZERO input ports), so the IC is
// pure and the kernel flattens it. Layout: input ports in column 0, their bit splitters in column 1, each gate in the
// column of its logic level, the output joins and ports after the deepest level; inside a column the gates are
// ordered by the mean place of their sources (a barycentre pass), which keeps most wires short and straight.
//
// Flip-flops (M2) sit next to the input splitters, their clock, clear and preset straight on 1-bit input ports (the
// rules are checked here, with errors that name the register and the fix). Partitioning into ICs of at most 70 parts
// (milestone M4) is not here yet.
import type { CustomSubcircuit } from '../types/circuit';
import { NET_FALSE, NET_TRUE, NET_UNDEF } from '../netlist';
import { Sheet, type Pin } from '../presets/rv32i/sheet';
import { bitsOf, busOf, place } from '../presets/rv32i/gates/lib';
import { mux2Cell } from '../presets/rv32i/gates/mux';
import { GateSynthError, type GateCell, type GateGraph } from './graph';
import { netLabel } from './label';

export { netLabel };

export interface GateBuildOptions {
  /** The IC definition's id */
  id: string;
  /** Its name (default: the top module's) */
  name?: string;
  chipCode?: string;
  description?: string;
  color?: string;
}

export interface GateBuildStats {
  gates: number;
  nots: number;
  muxes: number;
  /** ANDs of a bit with itself in front of an output port (see the outputs below) */
  buffers: number;
  flipFlops: number;
  /** Parts on the sheet, ports and splitters included */
  parts: number;
  /** Logic levels (the deepest gate's) */
  depth: number;
  /** Constant bits yosys left undefined, built as 0 */
  undefinedBits: number;
}

export interface GateBuild {
  top: CustomSubcircuit;
  /** Every IC definition the top one needs, each after the ICs it holds, the top one last */
  defs: CustomSubcircuit[];
  /**
   * Input ports added for a clear or preset the logic also reads (extra port -> the design's port): the outer circuit
   * drives each from the same signal as its design port
   */
  dataPorts: Record<string, string>;
  /** Names of the constant input ports the top IC has (drive them with a 1 and a 0); undefined when not needed */
  onePort?: string;
  zeroPort?: string;
  stats: GateBuildStats;
}

/** The generated ICs' default colour */
export const GATESYNTH_COLOR = '#0d9488';



/** A port name not taken by the design's own ports */
function freeName(base: string, taken: Set<string>): string {
  let name = base;
  while (taken.has(name)) name = `${name}_`;
  taken.add(name);
  return name;
}

/**
 * Each multiplexer gets its select inverted (the MUX2 cell's SN input) by one NOT per select net, an existing NOT on it
 * when the design has one. The inverse becomes the multiplexer's fourth input (A, B, S, SN), so it is placed before it.
 */
function withSelectInverses(cells: GateCell[]): GateCell[] {
  const inverse = new Map<string, string>();
  for (const c of cells) if (c.op === 'not' && !inverse.has(c.ins[0])) inverse.set(c.ins[0], c.out);
  const added: GateCell[] = [];
  const out = cells.map((c) => {
    if (c.op !== 'mux') return c;
    const s = c.ins[2];
    let sn: string;
    if (s === NET_TRUE) sn = NET_FALSE;
    else if (s === NET_FALSE || s === NET_UNDEF) sn = NET_TRUE;
    else {
      sn = inverse.get(s) ?? `$gatesynth$sn$${s}`;
      if (!inverse.has(s)) {
        inverse.set(s, sn);
        added.push({ op: 'not', ins: [s], out: sn });
      }
    }
    return { ...c, ins: [c.ins[0], c.ins[1], s, sn] };
  });
  return [...out, ...added];
}

export function buildGateCircuit(graph: GateGraph, options: GateBuildOptions): GateBuild {
  const cells = withSelectInverses(graph.cells);

  // ---- drivers and logic levels ----
  const driver = new Map<string, number>(); // net -> cell index
  const inputNets = new Set<string>();
  for (const p of graph.inputs) for (const b of p.bits) if (b) inputNets.add(b);
  cells.forEach((c, i) => {
    if (driver.has(c.out) || inputNets.has(c.out)) throw new GateSynthError('multipleDrivers', `net ${c.out} has more than one driver`, { net: c.out });
    driver.set(c.out, i);
  });
  const ffNets = new Set<string>();
  for (const f of graph.flipFlops) {
    if (driver.has(f.q) || inputNets.has(f.q) || ffNets.has(f.q)) throw new GateSynthError('multipleDrivers', `net ${f.q} has more than one driver`, { net: f.q });
    ffNets.add(f.q);
  }
  /** Nets no gate drives: the input ports' bits and the flip-flops' outputs (level 0 for the logic) */
  const sourceNets = new Set([...inputNets, ...ffNets]);
  const isConst = (net: string) => net === NET_TRUE || net === NET_FALSE || net === NET_UNDEF;
  const level = new Array<number>(cells.length).fill(-1);
  const levelOfNet = (net: string): number => {
    const d = driver.get(net);
    return d === undefined ? 0 : level[d];
  };
  {
    // iterative depth-first walk (designs of thousands of gates would overflow a recursive one)
    const state = new Uint8Array(cells.length); // 0 new, 1 on the stack, 2 done
    for (let root = 0; root < cells.length; root++) {
      if (state[root]) continue;
      const stack: number[] = [root];
      while (stack.length) {
        const i = stack[stack.length - 1];
        if (state[i] === 0) {
          state[i] = 1;
          for (const net of cells[i].ins) {
            const d = driver.get(net);
            if (d === undefined) {
              if (!isConst(net) && !sourceNets.has(net)) throw new GateSynthError('undrivenNet', `net ${net} has no driver`, { net });
              continue;
            }
            if (state[d] === 1) throw new GateSynthError('combinationalLoop', `a combinational loop runs through ${netLabel(net) || net}`, { net });
            if (state[d] === 0) stack.push(d);
          }
        } else {
          stack.pop();
          if (state[i] === 2) continue;
          state[i] = 2;
          let l = 0;
          for (const net of cells[i].ins) l = Math.max(l, levelOfNet(net));
          level[i] = l + 1;
        }
      }
    }
  }
  const depth = level.reduce((a, b) => Math.max(a, b), 0);

  // ---- clocks, clears and presets straight on input ports (docs/design/v6-hdl-to-gates.md section 6.2) ----
  // The kernel flattens an IC with flip-flops only when each one's CLK, CLR and PRE sit on an input port's net, never
  // behind a gate (kernel/flatten.ts edgePlan): each must be a 1-bit input port of the design.
  const bitPort = new Map<string, string>(); // net of a 1-bit input port -> its name
  for (const p of graph.inputs) if (p.bits.length === 1 && p.bits[0]) bitPort.set(p.bits[0], p.name);
  const control = new Map<string, 'clock' | 'clear' | 'preset'>();
  const checkControl = (net: string, role: 'clock' | 'clear' | 'preset', q: string) => {
    const name = netLabel(net) || net;
    const reg = netLabel(q) || q;
    const was = control.get(net);
    if (bitPort.has(net)) {
      if (was && (was === 'clock') !== (role === 'clock')) {
        throw new GateSynthError('clockAsReset', `${name} is both a clock and an asynchronous reset`, { signal: name });
      }
      control.set(net, was ?? role);
      return;
    }
    const d = driver.get(net);
    if (d !== undefined && cells[d].op === 'not' && bitPort.has(cells[d].ins[0])) {
      const port = bitPort.get(cells[d].ins[0])!;
      if (role === 'clock') throw new GateSynthError('fallingEdgeClock', `${reg} is clocked on the falling edge of ${port}; use the rising edge (posedge)`, { register: reg, signal: port });
      throw new GateSynthError('activeLowReset', `${reg} has an active-low asynchronous ${role} on ${port}; use an active-high one (posedge ${port}, if (${port}))`, { register: reg, signal: port, role });
    }
    if (inputNets.has(net)) throw new GateSynthError('controlInBus', `the ${role} of ${reg} is a bit of a bus port; give it a 1-bit input port of its own`, { register: reg, role });
    if (role === 'clock') throw new GateSynthError('clockFromLogic', `the clock of ${reg} is made by logic or a flip-flop (a gated or divided clock); clock every register from one input port and use a clock enable`, { register: reg, signal: name });
    throw new GateSynthError('resetFromLogic', `the asynchronous ${role} of ${reg} is made by logic; take it from an input port, or make it synchronous`, { register: reg, signal: name, role });
  };
  for (const f of graph.flipFlops) {
    checkControl(f.clock, 'clock', f.q);
    if (f.clear) checkControl(f.clear, 'clear', f.q);
    if (f.preset) checkControl(f.preset, 'preset', f.q);
  }
  // a control net also read as data: a clock never; a clear or preset through a second input port the outer circuit
  // drives from the same signal (dataPorts), so the port on the flip-flops stays straight
  const dataUse = new Set<string>();
  for (const c of cells) for (const n of c.ins) if (control.has(n)) dataUse.add(n);
  for (const f of graph.flipFlops) if (control.has(f.d)) dataUse.add(f.d);
  for (const p of graph.outputs) for (const b of p.bits) if (control.has(b)) dataUse.add(b);
  for (const n of dataUse) {
    if (control.get(n) === 'clock') throw new GateSynthError('clockAsData', `the clock ${bitPort.get(n)} is also read as data; registers only may use the clock`, { signal: bitPort.get(n)! });
  }

  // ---- the sheet ----
  const s = new Sheet(options.id, { route: true });
  const taken = new Set([...graph.inputs, ...graph.outputs].map((p) => p.name));
  const pinOf = new Map<string, Pin>();
  /** Mean place of a net's source, for the barycentre order */
  const rank = new Map<string, number>();
  let order = 0;
  const inBuses: { pin: Pin; width: number; bits: string[] }[] = [];
  /** The input port's pin on a control net, for the flip-flops (pinOf: the pin the logic reads, a data port's) */
  const controlPin = new Map<string, Pin>();
  const dataPorts: Record<string, string> = {};
  for (const p of graph.inputs) {
    const width = p.bits.length;
    const pin = s.input(p.name, width);
    if (width === 1) {
      const net = p.bits[0];
      if (net) {
        pinOf.set(net, pin);
        rank.set(net, order);
        if (control.has(net)) controlPin.set(net, pin);
        if (dataUse.has(net)) {
          const data = freeName(`${p.name}_data`, taken);
          dataPorts[data] = p.name;
          pinOf.set(net, s.input(data));
        }
      }
      order++;
    } else inBuses.push({ pin, width, bits: p.bits });
  }
  let undefinedBits = 0;
  const usesConst = (net: string) => isConst(net);
  const needOne = cells.some((c) => c.ins.some((n) => n === NET_TRUE)) || graph.outputs.some((p) => p.bits.includes(NET_TRUE)) || graph.flipFlops.some((f) => f.d === NET_TRUE);
  const needZero =
    cells.some((c) => c.ins.some((n) => n === NET_FALSE || n === NET_UNDEF)) ||
    graph.outputs.some((p) => p.bits.some((b) => !b || b === NET_FALSE || b === NET_UNDEF)) ||
    graph.flipFlops.some((f) => f.d === NET_FALSE || f.d === NET_UNDEF);
  const onePort = needOne ? freeName('ONE', taken) : undefined;
  const zeroPort = needZero ? freeName('ZERO', taken) : undefined;
  const one = onePort ? s.input(onePort) : undefined;
  const zero = zeroPort ? s.input(zeroPort) : undefined;
  s.col(1);
  for (const b of inBuses) {
    const bits = bitsOf(s, b.pin, b.width);
    b.bits.forEach((net, i) => {
      if (!net) return;
      pinOf.set(net, bits[i]);
      rank.set(net, order + i);
    });
    order += b.width;
  }
  // the flip-flops next to the input splitters: their outputs feed the logic to the right, which feeds back their D
  const ffParts = graph.flipFlops.map((f, k) => {
    const ff = s.add('flipFlopD', { id: `ff${k}`, label: netLabel(f.q) });
    pinOf.set(f.q, [ff, 'q']);
    rank.set(f.q, order++);
    return ff;
  });
  const source = (net: string): Pin => {
    if (net === NET_TRUE) return one!;
    if (net === NET_FALSE) return zero!;
    if (net === NET_UNDEF) {
      undefinedBits++;
      return zero!;
    }
    const pin = pinOf.get(net);
    if (!pin) throw new GateSynthError('undrivenNet', `net ${net} has no driver`, { net });
    return pin;
  };
  const rankOf = (c: GateCell): number => {
    const rs = c.ins.filter((n) => !usesConst(n)).map((n) => rank.get(n) ?? 0);
    return rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
  };

  const byLevel: number[][] = Array.from({ length: depth + 1 }, () => []);
  level.forEach((l, i) => byLevel[l].push(i));
  let gates = 0;
  let nots = 0;
  let muxes = 0;
  let muxDef: CustomSubcircuit | undefined;
  for (let l = 1; l <= depth; l++) {
    s.col(1 + l);
    const here = byLevel[l].map((i) => ({ i, r: rankOf(cells[i]) })).sort((a, b) => a.r - b.r || a.i - b.i);
    here.forEach(({ i, r }) => {
      const c = cells[i];
      const label = netLabel(c.out);
      let out: Pin;
      if (c.op === 'not') {
        out = s.not(source(c.ins[0]));
        nots++;
      } else if (c.op === 'mux') {
        muxDef ??= mux2Cell();
        const y = place(s, muxDef, label, `mux${i}`, { D0: source(c.ins[0]), D1: source(c.ins[1]), S: source(c.ins[2]), SN: source(c.ins[3]) });
        out = y('Y');
        muxes++;
      } else if (c.op === 'xnor') {
        const g = s.add('xnor', { label });
        s.link(source(c.ins[0]), [g, 'in0']);
        s.link(source(c.ins[1]), [g, 'in1']);
        out = [g, 'out'];
        gates++;
      } else {
        out = s.gate(c.op, c.ins.map(source), 1, [], label);
        gates++;
      }
      pinOf.set(c.out, out);
      rank.set(c.out, r);
    });
  }

  // ---- the flip-flops' inputs ----
  graph.flipFlops.forEach((f, k) => {
    const ff = ffParts[k];
    s.link(source(f.d), [ff, 'd']);
    s.link(controlPin.get(f.clock)!, [ff, 'clk']);
    if (f.clear) s.link(controlPin.get(f.clear)!, [ff, 'clr']);
    if (f.preset) s.link(controlPin.get(f.preset)!, [ff, 'pre']);
  });

  // ---- outputs ----
  // The kernel joins a port's inner net to the outer one (kernel/flatten.ts joinsHold): a net may carry one port only.
  // A 1-bit output straight on an input port's net (y = a, a constant) or on a net another output already carries
  // (two outputs of one signal) gets a buffer, an AND of the bit with itself.
  const joinCol = 2 + depth;
  const portNet = new Set<string>();
  for (const p of graph.inputs) if (p.bits.length === 1 && p.bits[0]) portNet.add(`${p.bits[0]}`);
  let buffers = 0;
  const outOnce = (net: string, pin: Pin): Pin => {
    if (net && !isConst(net) && !portNet.has(net)) {
      portNet.add(net);
      return pin;
    }
    s.col(joinCol);
    buffers++;
    return s.gate('and', [pin, pin], 1, [], netLabel(net));
  };
  for (const p of graph.outputs) {
    const width = p.bits.length;
    const bits = p.bits.map((b) => (b ? source(b) : zero!));
    if (width === 1) s.output(p.name, outOnce(p.bits[0], bits[0]), 1, joinCol + 1);
    else {
      s.col(joinCol);
      s.output(p.name, busOf(s, bits), width, joinCol + 1);
    }
  }

  const top = s.toSubcircuit(
    options.id,
    options.name ?? graph.top,
    options.chipCode ?? graph.top.toUpperCase().slice(0, 12),
    options.description ?? `${graph.top}, generated from HDL as gates`,
    options.color ?? GATESYNTH_COLOR,
  );
  return {
    top,
    defs: [...(muxDef ? [muxDef] : []), top],
    dataPorts,
    ...(onePort ? { onePort } : {}),
    ...(zeroPort ? { zeroPort } : {}),
    stats: { gates, nots, muxes, buffers, flipFlops: graph.flipFlops.length, parts: top.components.length, depth, undefinedBits },
  };
}
