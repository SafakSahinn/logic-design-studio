// v6: HDL turned into gate circuits (docs/design/v6-hdl-to-gates.md). A StoredNetlist written by the gate script
// (hdl yosysGateScript; synthesizeVerilog with gates: true) -> gate graph -> IC definitions of the gate library.
import type { HdlDiagnostic, HdlToolRun, StoredNetlist } from '../hdl/types';
import { netlistFromStored } from '../hdl/stored';
import { GATE_NETLIST_OPAQUE } from '../hdl/yosysBlif';
import { synthesizeVerilog, type VerilogSynthOptions } from '../hdl/verilog/synth';
import { synthesizeVhdl, type VhdlSynthOptions } from '../hdl/vhdl/synth';
import type { GateBuild, GateBuildOptions } from './build';
import { buildGateCircuit } from './tree';
import { GateSynthError, readGateGraph, type GateGraph } from './graph';

export { buildSheet, GATESYNTH_COLOR, netLabel, type GateBuild, type GateBuildOptions, type GateBuildStats } from './build';
export { buildGateCircuit, SHEET_LIMIT } from './tree';
export {
  CONST_NETS,
  GateSynthError,
  readGateGraph,
  type GateCell,
  type GateFlipFlop,
  type GateGraph,
  type GateMemory,
  type GateMemoryRead,
  type GateMemoryWrite,
  type GateOp,
} from './graph';

/** The gate graph of a stored gate netlist, its ports in the HDL's declaration order */
export function gateGraphOf(stored: StoredNetlist): GateGraph {
  const n = netlistFromStored(stored, { opaque: GATE_NETLIST_OPAQUE });
  return readGateGraph(stored.blif, stored.top, n.inputs, n.outputs);
}

/** A stored gate netlist as IC definitions of the gate library */
export function storedToGates(stored: StoredNetlist, options: GateBuildOptions): GateBuild {
  return buildGateCircuit(gateGraphOf(stored), options);
}

/** Something the user should know about a generated circuit. `code` selects the translated text, `params` fills it */
export interface GateSynthNote {
  code: 'memoryFlipFlops';
  message: string;
  params: Record<string, string | number>;
}

export type HdlGatesResult =
  | { ok: true; build: GateBuild; netlist: StoredNetlist; notes: GateSynthNote[]; diagnostics: HdlDiagnostic[] }
  | { ok: false; stage: string; diagnostics: HdlDiagnostic[] };

export interface HdlGatesOptions {
  language: 'verilog' | 'vhdl';
  /** Verilog parameters / VHDL generics and the abort signal, as the synthesis takes them */
  synth?: Omit<VerilogSynthOptions, 'gates' | 'gateMemories'> & Omit<VhdlSynthOptions, 'gates' | 'gateMemories'>;
}

/**
 * HDL source -> gate-library ICs. A memory no library part takes (several write ports, write enables per bit, an
 * asynchronous write; GateSynthError 'memoryShape') makes it synthesize again with every memory as flip-flops and
 * multiplexers, and say so in a note. Other rule errors are thrown as GateSynthError.
 */
export async function hdlToGates(run: HdlToolRun, source: string, build: GateBuildOptions, options: HdlGatesOptions): Promise<HdlGatesResult> {
  const synth = (gateMemories: 'parts' | 'flipFlops') =>
    options.language === 'vhdl'
      ? synthesizeVhdl(run, source, { ...options.synth, gates: true, gateMemories })
      : synthesizeVerilog(run, source, { ...options.synth, gates: true, gateMemories });
  const first = await synth('parts');
  if (!first.ok) return first;
  try {
    return { ok: true, build: storedToGates(first.netlist, build), netlist: first.netlist, notes: [], diagnostics: first.diagnostics };
  } catch (e) {
    if (!(e instanceof GateSynthError) || e.code !== 'memoryShape') throw e;
    const again = await synth('flipFlops');
    if (!again.ok) return again;
    const note: GateSynthNote = { code: 'memoryFlipFlops', message: `${e.message}: the memories are built as flip-flops`, params: { ...e.params } };
    return { ok: true, build: storedToGates(again.netlist, build), netlist: again.netlist, notes: [note], diagnostics: again.diagnostics };
  }
}
