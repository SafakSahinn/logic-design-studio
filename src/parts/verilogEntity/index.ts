// Verilog Entity (Aşama 6c): a Verilog / SystemVerilog design synthesized to a gate netlist by Yosys (src/hdl)
// and simulated by the netlist engine.
//
// The usual HDL-IP libraries have only VHDL Entity and BLIF Circuit; this part adds Verilog.
// Here Yosys runs when the user asks: the installed program on the desktop, its WebAssembly build on the web.
// The netlist is stored in the part, so a file opens and simulates without running Yosys again.
import { registerNamespace } from '../../i18n';
import { levelOf, readNetlistOutputs, signalOf, stepNetlist } from '../../netlist';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { BODY_WIDTH, bodyHeight, bodySize, decodeRun, encodeRun, pinPoints, pinsMatch } from '../shared/netlistPart';
import { drawVerilogEntity } from './draw';
import { VerilogEditorRow } from './editor';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { errorText, t } from './text';
import { applyEditorCommand, defaultPins, netlistEntry, newPartState, partState, setParameters, synthStatus, type VerilogPartState } from './model';
import { EDGE_ALL_LEVEL } from '../shared/edgeRoles';
import { gatesRow } from '../shared/gatesRow';

registerNamespace(partNamespace(PART_ID), { en, tr });

/** The part steps its netlist on each evaluation; with none (or one whose pins no longer match) its outputs are x */
function simulateVerilog(comp: CircuitComponentInstance, ctx: SimContext): void {
  const state = partState(comp);
  const entry = state.netlist && netlistEntry(state.netlist);
  if (!entry || !entry.ok || !pinsMatch(comp, entry.compiled)) {
    comp.outputs.forEach((p, i) => ctx.setBitsOut(i, Array.from({ length: p.width ?? 1 }, () => 'X' as const)));
    return;
  }
  const c = entry.compiled;
  const run = decodeRun(c, state.run);
  const inputs = comp.inputs.map((p, i) => {
    const bits = (p.width ?? 1) > 1 ? (p.bits ?? []) : [ctx.raw[i]];
    return Array.from({ length: p.width ?? 1 }, (_, b) => levelOf(bits[b] ?? 'Z'));
  });
  stepNetlist(c, run, inputs);
  readNetlistOutputs(c, run).forEach((levels, i) => ctx.setBitsOut(i, levels.map(signalOf)));
  const encoded = encodeRun(run);
  if (encoded !== state.run) comp.state.part = { ...(comp.state.part as VerilogPartState | undefined ?? newPartState()), run: encoded } satisfies VerilogPartState;
}

/** "Expand to gates…" (v6): the part's text and its parameters as written */
const GatesRow = gatesRow(partNamespace(PART_ID), (comp) => {
  const s = partState(comp);
  return { language: 'verilog', source: s.verilog, settings: s.parameters };
});

/** The netlist row: what simulates now */
function statusText(comp: CircuitComponentInstance): string {
  const s = partState(comp);
  const status = synthStatus(s);
  const errors = (s.diagnostics ?? []).filter((d) => d.severity === 'error').length;
  if (!s.netlist) return status === 'failed' ? t('status.failed', { count: errors }) : t('status.none');
  const entry = netlistEntry(s.netlist);
  if (!entry.ok) return t('status.broken', { message: errorText(entry.error) });
  const runs = pinsMatch(comp, entry.compiled);
  if (status === 'failed') return runs ? t('status.failedRunning', { count: errors }) : t('status.failed', { count: errors });
  if (status === 'stale') return runs ? t('status.stale') : t('status.staleMismatch');
  return t('status.ok', { top: s.netlist.top, inputs: s.netlist.inputs.length, outputs: s.netlist.outputs.length, cells: entry.compiled.stats.cells });
}

const defaults = defaultPins();

registerPart({
  id: PART_ID,
  category: 'combinational',
  group: 'hdl',
  width: BODY_WIDTH,
  height: bodyHeight(Math.max(defaults.inputs.length, defaults.outputs.length)),
  inputs: defaults.inputs,
  outputs: defaults.outputs,
  size: bodySize,
  pinPoints,
  draw: drawVerilogEntity,
  attributes: [
    {
      key: 'verilog',
      kind: 'editor',
      singleOnly: true,
      editor: VerilogEditorRow,
      get: (comp) => partState(comp).verilog,
      set: (comp, value) => applyEditorCommand(comp, value),
    },
    {
      key: 'parameters',
      kind: 'text',
      maxLength: 400,
      get: (comp) => partState(comp).parameters,
      set: (comp, value) => setParameters(comp, value),
    },
    {
      key: 'gates',
      kind: 'editor',
      singleOnly: true,
      editor: GatesRow,
      get: () => '',
    },
    {
      key: 'status',
      kind: 'info',
      get: statusText,
    },
  ],
  edge: EDGE_ALL_LEVEL,
  simulate: simulateVerilog,
  // Only a part with no netlist yet runs on the compiled kernel: its outputs are x and it keeps no state (the v6
  // samples hold their core's Verilog in one beside the generated ICs). One with a netlist keeps its circuit on the
  // engine, as before (its simulate reads wide inputs from the pins)
  kernel: { compile: (comp, k, io) => (partState(comp).netlist ? undefined : compileSimulate(simulateVerilog)(comp, k, io)) },
  resetState(comp) {
    const state = comp.state.part as VerilogPartState | undefined;
    if (state?.run !== undefined) {
      const { run: _run, ...rest } = state;
      comp.state.part = rest satisfies VerilogPartState;
    }
  },
});
