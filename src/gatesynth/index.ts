// v6: HDL turned into gate circuits (docs/design/v6-hdl-to-gates.md). A StoredNetlist written by the gate script
// (hdl yosysGateScript; synthesizeVerilog with gates: true) -> gate graph -> IC definitions of the gate library.
import type { StoredNetlist } from '../hdl/types';
import { netlistFromStored } from '../hdl/stored';
import { buildGateCircuit, type GateBuild, type GateBuildOptions } from './build';
import { readGateGraph, type GateGraph } from './graph';

export { buildGateCircuit, GATESYNTH_COLOR, netLabel, type GateBuild, type GateBuildOptions, type GateBuildStats } from './build';
export { CONST_NETS, GateSynthError, readGateGraph, type GateCell, type GateFlipFlop, type GateGraph, type GateOp } from './graph';

/** The gate graph of a stored gate netlist, its ports in the HDL's declaration order */
export function gateGraphOf(stored: StoredNetlist): GateGraph {
  const n = netlistFromStored(stored);
  return readGateGraph(stored.blif, stored.top, n.inputs, n.outputs);
}

/** A stored gate netlist as IC definitions of the gate library */
export function storedToGates(stored: StoredNetlist, options: GateBuildOptions): GateBuild {
  return buildGateCircuit(gateGraphOf(stored), options);
}
