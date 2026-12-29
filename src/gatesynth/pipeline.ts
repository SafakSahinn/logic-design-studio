// v6: the HDL -> gate-IC pipeline with the IC builder passed in, so the app can run the builder in a worker
// (src/hdlGates) while the tests and index.ts hdlToGates run it in place. Imports no builder code itself: the app's
// main thread loads this file without the gate builder and the parts it uses.
import type { HdlDiagnostic, HdlToolRun, StoredNetlist } from '../hdl/types';
import { synthesizeVerilog, type VerilogSynthOptions } from '../hdl/verilog/synth';
import { synthesizeVhdl, type VhdlSynthOptions } from '../hdl/vhdl/synth';
import type { GateBuild, GateBuildOptions } from './build';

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
  /** Told when a stage starts: the synthesis, the IC build, and both again with memories as flip-flops */
  onPhase?(phase: HdlGatesPhase): void;
}

export type HdlGatesPhase = 'synth' | 'build' | 'synthFlipFlops' | 'buildFlipFlops';

/** Builds the ICs of a stored gate netlist (index.ts storedToGates, or the same in a worker); may throw GateSynthError */
export type GateBuilder = (stored: StoredNetlist, options: GateBuildOptions) => GateBuild | Promise<GateBuild>;

/** A GateSynthError, also one rebuilt from a worker's message (matched by name and code, not by class) */
const isMemoryShape = (e: unknown): e is Error & { params: Record<string, string | number> } =>
  e instanceof Error && e.name === 'GateSynthError' && (e as Error & { code?: string }).code === 'memoryShape';

/**
 * HDL source -> gate-library ICs. A memory no library part takes (several write ports, write enables per bit, an
 * asynchronous write; GateSynthError 'memoryShape') makes it synthesize again with every memory as flip-flops and
 * multiplexers, and say so in a note. Other rule errors are thrown as GateSynthError.
 */
export async function hdlToGatesWith(
  run: HdlToolRun,
  source: string,
  build: GateBuildOptions,
  options: HdlGatesOptions,
  builder: GateBuilder,
): Promise<HdlGatesResult> {
  const synth = (gateMemories: 'parts' | 'flipFlops') =>
    options.language === 'vhdl'
      ? synthesizeVhdl(run, source, { ...options.synth, gates: true, gateMemories })
      : synthesizeVerilog(run, source, { ...options.synth, gates: true, gateMemories });
  options.onPhase?.('synth');
  const first = await synth('parts');
  if (!first.ok) return first;
  try {
    options.onPhase?.('build');
    return { ok: true, build: await builder(first.netlist, build), netlist: first.netlist, notes: [], diagnostics: first.diagnostics };
  } catch (e) {
    if (!isMemoryShape(e)) throw e;
    options.onPhase?.('synthFlipFlops');
    const again = await synth('flipFlops');
    if (!again.ok) return again;
    const note: GateSynthNote = { code: 'memoryFlipFlops', message: `${e.message}: the memories are built as flip-flops`, params: { ...e.params } };
    options.onPhase?.('buildFlipFlops');
    return { ok: true, build: await builder(again.netlist, build), netlist: again.netlist, notes: [note], diagnostics: again.diagnostics };
  }
}
