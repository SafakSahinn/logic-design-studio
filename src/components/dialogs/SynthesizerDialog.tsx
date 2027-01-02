import { useMemo } from 'react';
import { FileCode, Sparkles, Table, X } from 'lucide-react';
import { tc } from '../canvasText';
import { solveKMap } from '../../utils/kmapSolver';
import type { LogicValue } from '../../types/logic';

// What the synthesizer window was left showing. The simulator keeps it, so the window reopens where it was.
export interface SynthesizerDraft {
  mode: 'expression' | 'truthTable';
  expr: string;
  varsCount: 2 | 3 | 4;
  truthValues: Record<number, LogicValue>;
  gateType: 'standard' | 'nand' | 'nor';
  placement: 'replace' | 'append';
  error: string | null;
}

// The Boolean synthesizer window: a circuit from a typed Boolean expression, or from a truth table through its minimal SOP, built from standard, NAND-only or NOR-only gates. The simulator places the result.
export function SynthesizerDialog({ draft, setDraft, onBuild, onClose }: {
  draft: SynthesizerDraft;
  setDraft: (update: (d: SynthesizerDraft) => SynthesizerDraft) => void;
  onBuild: (expr: string, gateType: SynthesizerDraft['gateType'], placement: SynthesizerDraft['placement']) => void;
  onClose: () => void;
}) {
  const { mode: synthMode, expr: synthExprInput, varsCount: synthVarsCount, truthValues: synthTruthValues, gateType: synthGateType, placement: synthPlacement, error: synthError } = draft;
  const setSynthMode = (mode: SynthesizerDraft['mode']) => setDraft((d) => ({ ...d, mode }));
  const setSynthExprInput = (expr: string) => setDraft((d) => ({ ...d, expr }));
  const setSynthVarsCount = (varsCount: SynthesizerDraft['varsCount']) => setDraft((d) => ({ ...d, varsCount }));
  const setSynthTruthValues = (v: Record<number, LogicValue> | ((prev: Record<number, LogicValue>) => Record<number, LogicValue>)) =>
    setDraft((d) => ({ ...d, truthValues: typeof v === 'function' ? v(d.truthValues) : v }));
  const setSynthGateType = (gateType: SynthesizerDraft['gateType']) => setDraft((d) => ({ ...d, gateType }));
  const setSynthPlacement = (placement: SynthesizerDraft['placement']) => setDraft((d) => ({ ...d, placement }));
  const setSynthError = (error: string | null) => setDraft((d) => ({ ...d, error }));

  // Live K-Map minimal SOP calculation for the Truth Table synthesis tab
  const liveSolvedKMap = useMemo(() => {
    try {
      return solveKMap(synthTruthValues, synthVarsCount);
    } catch {
      return null;
    }
  }, [synthTruthValues, synthVarsCount]);

  // Run the synthesizer: the typed expression, or the truth table's minimal SOP, goes to the simulator to be built
  const handleRunSynthesizer = () => {
    try {
      setSynthError(null);
      let exprToBuild = synthExprInput;
      if (synthMode === 'truthTable') {
        const solved = liveSolvedKMap?.simplifiedSOP;
        if (!solved || solved === '0' || solved === '1') {
          if (solved === '0') throw new Error(tc('synth.always0'));
          if (solved === '1') throw new Error(tc('synth.always1'));
          throw new Error(tc('synth.needOne'));
        }
        exprToBuild = solved;
      }
      onBuild(exprToBuild, synthGateType, synthPlacement);
    } catch (err: unknown) {
      setSynthError(err instanceof Error ? err.message : tc('synth.parseFailed'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-amber-50 to-orange-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-amber-500 text-white shadow-xs">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-900 text-base">
                {tc('synth.title')}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {tc('synth.subtitle')}
              </p>
            </div>
          </div>
          <button
            onClick={() => onClose()}
            className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex border-b border-slate-200 bg-slate-50 px-6 pt-3 gap-2">
          <button
            onClick={() => setSynthMode('expression')}
            className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 cursor-pointer flex items-center gap-1.5 ${
              synthMode === 'expression'
                ? 'border-amber-600 text-amber-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <FileCode className="w-3.5 h-3.5" />
            <span>{tc('synth.tabExpr')}</span>
          </button>
          <button
            onClick={() => setSynthMode('truthTable')}
            className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 cursor-pointer flex items-center gap-1.5 ${
              synthMode === 'truthTable'
                ? 'border-amber-600 text-amber-900'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Table className="w-3.5 h-3.5" />
            <span>{tc('synth.tabTable')}</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {synthMode === 'expression' ? (
            <>
              {/* Formula Input */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 block">
                  {tc('synth.function')}
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={synthExprInput}
                    onChange={(e) => {
                      setSynthExprInput(e.target.value);
                      if (synthError) setSynthError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRunSynthesizer();
                      if (e.key === 'Escape') onClose();
                    }}
                    placeholder={tc('synth.placeholder')}
                    autoFocus
                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-mono font-bold text-slate-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-200/50 focus:outline-none transition-all shadow-inner"
                  />
                </div>
              </div>

              {/* Quick Formula Preset Pills */}
              <div className="space-y-2">
                <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                  {tc('synth.quick')}
                </span>
                <div className="flex flex-wrap gap-2">
                  {[
                    { label: "F = A · B + C'", expr: "A * B + C'" },
                    { label: "Y = (A + B) · C'", expr: "(A + B) * C'" },
                    { label: "Sum = A ⊕ B ⊕ Cin", expr: "A ^ B ^ Cin" },
                    { label: "Carry = A·B + Cin·(A⊕B)", expr: "A * B + Cin * (A ^ B)" },
                    { label: "Majority = AB + BC + AC", expr: "A * B + B * C + A * C" },
                    { label: "XNOR = (A ⊕ B)'", expr: "(A ^ B)'" },
                  ].map((p, idx) => (
                    <button
                      key={idx}
                      onClick={() => {
                        setSynthExprInput(p.expr);
                        setSynthError(null);
                      }}
                      className="px-3 py-1.5 rounded-xl text-xs font-mono font-semibold bg-slate-100 hover:bg-amber-100 hover:text-amber-900 text-slate-700 border border-slate-200 hover:border-amber-300 transition-colors cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Syntax Operator Reference */}
              <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-xs space-y-2">
                <span className="font-bold text-slate-700 block">{tc('synth.operators')}</span>
                <div className="grid grid-cols-2 gap-2 text-slate-600 font-mono text-[11px]">
                  <div><strong className="text-slate-800">{tc('synth.opAnd')}</strong> <code>*</code>, <code>&</code>{tc('synth.opOr')}<code>AB</code></div>
                  <div><strong className="text-slate-800">{tc('synth.opOrLabel')}</strong> <code>+</code>, <code>|</code></div>
                  <div><strong className="text-slate-800">{tc('synth.opNot')}</strong> <code>A'</code>, <code>!A</code>, <code>~A</code></div>
                  <div><strong className="text-slate-800">{tc('synth.opXor')}</strong> <code>^</code>, <code>⊕</code></div>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Truth Table Config */}
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700">{tc('synth.varCount')}</label>
                  <div className="flex gap-1.5">
                    {([2, 3, 4] as const).map((num) => (
                      <button
                        key={num}
                        onClick={() => {
                          setSynthVarsCount(num);
                          const total = Math.pow(2, num);
                          const nextVals: Record<number, LogicValue> = {};
                          for (let i = 0; i < total; i++) {
                            nextVals[i] = (synthTruthValues[i] ?? 0) as LogicValue;
                          }
                          setSynthTruthValues(nextVals);
                        }}
                        className={`px-3 py-1 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                          synthVarsCount === num
                            ? 'bg-amber-600 text-white'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                        }`}
                      >
                        {tc('synth.vars', { vars: num, names: ['A, B', 'A, B, C', 'A, B, C, D'][num - 2] })}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Interactive Truth Table Grid */}
                <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-2xl">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-100 sticky top-0 border-b border-slate-200 text-slate-700 font-mono text-[11px]">
                      <tr>
                        <th className="p-2 text-center w-12">m</th>
                        {['A', 'B', 'C', 'D'].slice(0, synthVarsCount).map((v) => (
                          <th key={v} className="p-2 text-center">{v}</th>
                        ))}
                        <th className="p-2 text-center font-bold text-amber-800 w-24">{tc('synth.outF')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 font-mono">
                      {Array.from({ length: Math.pow(2, synthVarsCount) }).map((_, idx) => {
                        const bin = idx.toString(2).padStart(synthVarsCount, '0');
                        const val = synthTruthValues[idx] ?? 0;
                        return (
                          <tr key={idx} className="hover:bg-amber-50/40 transition-colors">
                            <td className="p-2 text-center text-slate-400 text-[10px]">m{idx}</td>
                            {bin.split('').map((bit, bIdx) => (
                              <td key={bIdx} className="p-2 text-center text-slate-700 font-bold">{bit}</td>
                            ))}
                            <td className="p-1.5 text-center">
                              <button
                                onClick={() => {
                                  setSynthTruthValues((prev) => ({
                                    ...prev,
                                    [idx]: prev[idx] === 1 ? 0 : 1,
                                  }));
                                }}
                                className={`w-12 py-1 rounded-lg font-bold text-xs cursor-pointer transition-all ${
                                  val === 1
                                    ? 'bg-amber-500 text-white shadow-2xs font-black'
                                    : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                                }`}
                              >
                                {val}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Live Solved K-Map Equation Preview */}
                <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-2xl flex items-center justify-between gap-3">
                  <div>
                    <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">
                      {tc('synth.kmapSimplified')}
                    </span>
                    <span className="font-mono text-sm font-extrabold text-amber-950">
                      F = {liveSolvedKMap?.simplifiedSOP || '0'}
                    </span>
                  </div>
                  <span className="text-[10px] bg-white px-2.5 py-1 rounded-lg border border-amber-200 text-amber-700 font-mono font-bold shrink-0">
                    {tc('synth.minterms', { minterms: Object.values(synthTruthValues).filter((v) => v === 1).length })}
                  </span>
                </div>
              </div>
            </>
          )}

          {/* Common Synthesis Parameters (Gate Family & Placement) */}
          <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Gate Family Preference */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 block">
                {tc('synth.gateFamily')}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { id: 'standard' as const, label: tc('synth.familyStandard') },
                  { id: 'nand' as const, label: tc('synth.familyNand') },
                  { id: 'nor' as const, label: tc('synth.familyNor') },
                ].map((g) => (
                  <button
                    key={g.id}
                    onClick={() => setSynthGateType(g.id)}
                    className={`p-2 rounded-xl text-center text-[10.5px] font-bold border transition-colors cursor-pointer ${
                      synthGateType === g.id
                        ? 'bg-amber-100 border-amber-400 text-amber-900 font-extrabold'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Placement Mode */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700 block">
                {tc('synth.placement')}
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {[
                  { id: 'replace' as const, label: tc('synth.placeReplace') },
                  { id: 'append' as const, label: tc('synth.placeAppend') },
                ].map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setSynthPlacement(p.id)}
                    className={`p-2 rounded-xl text-center text-[10.5px] font-bold border transition-colors cursor-pointer ${
                      synthPlacement === p.id
                        ? 'bg-amber-100 border-amber-400 text-amber-900 font-extrabold'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {synthError && (
            <p className="text-xs font-semibold text-rose-600 flex items-center gap-1.5 bg-rose-50 p-2.5 rounded-xl border border-rose-200">
              <span>⚠</span>
              <span>{synthError}</span>
            </p>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">
            {synthPlacement === 'replace'
              ? tc('synth.replaceNote')
              : tc('synth.appendNote')}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onClose()}
              className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer transition-colors"
            >
              {tc('dialog.cancel')}
            </button>
            <button
              onClick={handleRunSynthesizer}
              className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{tc('synth.run')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
