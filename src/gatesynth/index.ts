// v6: HDL turned into gate circuits (docs/design/v6-hdl-to-gates.md). A StoredNetlist written by the gate script
// (hdl yosysGateScript; synthesizeVerilog with gates: true) -> gate graph -> IC definitions of the gate library.
import type { HdlToolRun, StoredNetlist } from '../hdl/types';
import { netlistFromStored } from '../hdl/stored';
import { GATE_NETLIST_OPAQUE } from '../hdl/yosysBlif';
import type { GateBuild, GateBuildOptions } from './build';
import { buildGateCircuit } from './tree';
import { readGateGraph, type GateGraph } from './graph';
import { hdlToGatesWith, type HdlGatesOptions, type HdlGatesResult } from './pipeline';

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

export { hdlToGatesWith, type GateBuilder, type GateSynthNote, type HdlGatesOptions, type HdlGatesPhase, type HdlGatesResult } from './pipeline';

/**
 * HDL source -> gate-library ICs, built in place (pipeline.ts hdlToGatesWith with storedToGates). A memory no library
 * part takes makes it synthesize again with every memory as flip-flops, and say so in a note. Other rule errors are
 * thrown as GateSynthError.
 */
export function hdlToGates(run: HdlToolRun, source: string, build: GateBuildOptions, options: HdlGatesOptions): Promise<HdlGatesResult> {
  return hdlToGatesWith(run, source, build, options, storedToGates);
}
