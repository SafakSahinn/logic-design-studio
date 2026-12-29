// v6 M6: one generation, HDL text -> stamped IC definitions (docs/design/v6-hdl-to-gates.md section 9). The synthesis
// runs through the tool runner (yosys native on the desktop, or its WebAssembly build in the tool worker), the IC build
// in the gate builder worker (client.ts); the builder is passed in so the tests run it in place.
import { parseGenericSettings, parseParamSettings } from '../hdl';
import type { HdlDiagnostic, HdlToolRun } from '../hdl/types';
import type { GateBuild } from '../gatesynth/build';
import { hdlToGatesWith, type GateBuilder, type GateSynthNote, type HdlGatesPhase } from '../gatesynth/pipeline';
import { fingerprint } from '../parts/shared/netlistPart';
import type { CustomSubcircuit, SubcircuitOrigin } from '../types/circuit';
import { generatedBase, stampOrigin } from './origin';

export interface GatesJob {
  language: 'verilog' | 'vhdl';
  source: string;
  /** Parameters (Verilog) or generics (VHDL) as written, e.g. "W=8, N=2" */
  settings: string;
  /** What the HDL belongs to (SubcircuitOrigin.source): 'part:<id>' or 'file:<name>' */
  sourceKey: string;
}

export type GatesOutcome =
  | {
      ok: true;
      build: GateBuild;
      /** build.defs with their origin stamped */
      defs: CustomSubcircuit[];
      base: string;
      origin: Omit<SubcircuitOrigin, 'contentHash' | 'generator'>;
      notes: GateSynthNote[];
      diagnostics: HdlDiagnostic[];
      seconds: number;
    }
  | { ok: false; kind: 'settings'; message: string }
  | { ok: false; kind: 'synth'; diagnostics: HdlDiagnostic[] };

export async function generateGates(
  job: GatesJob,
  run: HdlToolRun,
  builder: GateBuilder,
  opts: { signal?: AbortSignal; onPhase?(phase: HdlGatesPhase): void } = {},
): Promise<GatesOutcome> {
  const started = performance.now();
  let synth;
  try {
    synth = job.language === 'vhdl' ? { generics: parseGenericSettings(job.settings) } : { parameters: parseParamSettings(job.settings) };
  } catch (e) {
    return { ok: false, kind: 'settings', message: e instanceof Error ? e.message : String(e) };
  }
  // the ids follow the top module, known once the synthesis has run
  const named: GateBuilder = (stored, options) => builder(stored, { ...options, id: generatedBase(stored.top, job.sourceKey), name: stored.top });
  const r = await hdlToGatesWith(run, job.source, { id: 'pending' }, { language: job.language, synth: { ...synth, signal: opts.signal }, onPhase: opts.onPhase }, named);
  if (!r.ok) return { ok: false, kind: 'synth', diagnostics: r.diagnostics };
  const base = r.build.top.id;
  const origin = {
    source: job.sourceKey,
    top: r.netlist.top,
    hdlHash: fingerprint(`${job.settings.replace(/\s+/g, '')}\u0000${job.source}`),
    options: { language: job.language, parameters: job.settings },
  };
  return {
    ok: true,
    build: r.build,
    defs: stampOrigin(r.build.defs, base, origin),
    base,
    origin,
    notes: r.notes,
    diagnostics: r.diagnostics,
    seconds: (performance.now() - started) / 1000,
  };
}
