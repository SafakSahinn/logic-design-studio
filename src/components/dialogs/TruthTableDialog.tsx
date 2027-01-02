import { Cpu, Download, Sparkles, Table, X } from 'lucide-react';
import { tc } from '../canvasText';
import { te } from '../../utils/engineText';
import { joinKMapVarNames } from '../../utils/kmapSolver';
import { truthTableColumnTerms } from '../../logic/truthTable';
import { synthesizeCircuitFromBooleanExpression } from '../../logic/synthesis';
import { minimizeBooleanExpression } from '../../logic/minimize';
import type { CircuitComponentInstance, CircuitWire, TruthTableData, TruthTableEntry } from '../../types/circuit';

// Header cells over the truth-table columns: one spanning the bits of each wide part (A[7..0]), an
// empty one over each run of 1-bit columns
const truthColumnGroups = (cols: TruthTableData['inputs']): { label: string; span: number }[] => {
  const out: { label: string; span: number; key: string }[] = [];
  cols.forEach((c) => {
    const key = c.group !== undefined ? `g:${c.compId}:${c.group}` : '';
    const last = out[out.length - 1];
    if (last && last.key === key) last.span++;
    else out.push({ key, span: 1, label: c.group !== undefined ? `${c.group}[${(c.width ?? 1) - 1}..0]` : '' });
  });
  return out;
};

// Truth-table / K-map cell: hover text and colour of the non-binary entries
const truthEntryTitle = (v: TruthTableEntry): string | undefined =>
  v === 'E'
    ? tc('truth.entryConflict')
    : v === '@'
    ? tc('truth.entryOscillation')
    : v === '-'
    ? tc('truth.entryUndefined')
    : undefined;
const truthEntryTextClass = (v: TruthTableEntry): string =>
  v === 1
    ? 'text-emerald-700 font-extrabold'
    : v === 'E' || v === '@'
    ? 'text-red-600 font-extrabold'
    : v === '-'
    ? 'text-indigo-500 font-bold'
    : 'text-slate-400';

// The Truth Table window: the table of the circuit's outputs over every input combination (a row click applies its inputs to the switches), the Karnaugh map of one output with its minimal expression, CSV export, and a circuit synthesised from that expression. The table itself, the open tab and the chosen output stay in the simulator, so the window reopens where it was.
export function TruthTableDialog({ truthTableData, truthModalTab, setTruthModalTab, kmapSelectedOutputIdx, setKmapSelectedOutputIdx, handleApplyInputsFromKMap, handleExportTruthTableCSV, onPlaceCircuit, showToast, onClose }: {
  truthTableData: TruthTableData | null;
  truthModalTab: 'table' | 'kmap';
  setTruthModalTab: (tab: 'table' | 'kmap') => void;
  kmapSelectedOutputIdx: number;
  setKmapSelectedOutputIdx: (idx: number) => void;
  handleApplyInputsFromKMap: (inputValues: number[], columns: TruthTableData['inputs']) => void;
  handleExportTruthTableCSV: () => void;
  onPlaceCircuit: (components: CircuitComponentInstance[], wires: CircuitWire[]) => void;
  showToast: (msg: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-50 text-blue-700 rounded-2xl border border-blue-200">
              <Table className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-900 text-lg">{tc('truth.title')}</h3>
              <p className="text-xs text-slate-500">{tc('truth.subtitle')}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            {/* Export CSV Button */}
            <button
              onClick={handleExportTruthTableCSV}
              className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200 flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
              title={tc('truth.csvTip')}
            >
              <Download className="w-3.5 h-3.5 text-blue-600" />
              <span className="hidden sm:inline">{tc('truth.csv')}</span>
            </button>

            {/* Tabs */}
            <div className="flex items-center gap-1 bg-slate-200/80 p-1 rounded-xl text-xs font-semibold">
              <button
                onClick={() => setTruthModalTab('table')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  truthModalTab === 'table' ? 'bg-white text-blue-700 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tc('truth.tabTable')}
              </button>
              <button
                onClick={() => setTruthModalTab('kmap')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  truthModalTab === 'kmap' ? 'bg-white text-indigo-700 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tc('truth.tabKmap')}
              </button>
            </div>
            <button
              onClick={onClose}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto flex-1">
          {!truthTableData || truthTableData.inputs.length === 0 ? (
            <div className="p-8 text-center text-slate-500 text-sm space-y-2">
              <p className="font-semibold text-slate-700">{tc('truth.noAnalysis')}</p>
              {truthTableData?.notes?.map((n) => (
                <p key={n} className="text-amber-800">⚠ {n}</p>
              ))}
              <p>{tc('truth.needLead')}<strong>{tc('truth.needSwitch')}</strong>{tc('truth.needTail')}</p>
            </div>
          ) : truthModalTab === 'table' ? (
            <div className="space-y-4">
              {truthTableData.notes && truthTableData.notes.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-[11px] text-amber-900 space-y-1">
                  {truthTableData.notes.map((n) => (
                    <p key={n}>⚠ {n}</p>
                  ))}
                </div>
              )}
              {/* Derived Boolean Expressions */}
              {truthTableData.booleanExpressions && Object.keys(truthTableData.booleanExpressions).length > 0 && (
                <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-indigo-900 uppercase tracking-wider">
                    <Cpu className="w-4 h-4 text-indigo-600" />
                    <span>{tc('truth.derived')}</span>
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    {Object.entries(truthTableData.booleanExpressions).map(([outName, expr]) => (
                      <div
                        key={outName}
                        className="bg-white px-3 py-1.5 rounded-xl border border-indigo-200 shadow-2xs font-mono text-xs flex items-center gap-2"
                      >
                        <span className="font-bold text-indigo-700">{outName}</span>
                        <span className="text-slate-400">=</span>
                        <span className="font-extrabold text-slate-900 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                          {expr}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-center border-collapse text-xs">
                  <thead>
                    {/* Parts wider than 1 bit: their name over their bit columns (A[7..0]) */}
                    {[...truthTableData.inputs, ...truthTableData.outputs].some((c) => c.group) && (
                      <tr className="bg-slate-50 border-b border-slate-200">
                        {truthColumnGroups(truthTableData.inputs).map((g, idx) => (
                          <th
                            key={`gi${idx}`}
                            colSpan={g.span}
                            className="py-1 px-2 font-mono font-bold text-[10px] text-blue-800 border-r border-slate-200"
                          >
                            {g.label}
                          </th>
                        ))}
                        {truthColumnGroups(truthTableData.outputs).map((g, idx) => (
                          <th
                            key={`go${idx}`}
                            colSpan={g.span}
                            className="py-1 px-2 font-mono font-bold text-[10px] text-emerald-800 border-r border-slate-200"
                          >
                            {g.label}
                          </th>
                        ))}
                        <th colSpan={2} />
                      </tr>
                    )}
                    <tr className="bg-slate-100/80 border-b border-slate-200">
                      {truthTableData.inputs.map((inp, idx) => (
                        <th key={idx} className="py-2.5 px-3 font-mono font-bold text-blue-700 border-r border-slate-200">
                          {inp.name}
                        </th>
                      ))}
                      {truthTableData.outputs.map((out, idx) => (
                        <th key={idx} className="py-2.5 px-3 font-mono font-bold text-emerald-700 border-r border-slate-200 last:border-r-0">
                          {out.name}
                        </th>
                      ))}
                      <th className="py-2.5 px-3 font-semibold text-slate-500">{tc('truth.colState')}</th>
                      <th className="py-2.5 px-2 font-semibold text-slate-500">{tc('truth.colApply')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono">
                    {truthTableData.rows.map((row, rIdx) => (
                      <tr
                        key={rIdx}
                        className={`transition-colors ${
                          row.isCurrentState ? 'bg-emerald-50/90 font-bold' : 'hover:bg-slate-50'
                        }`}
                      >
                        {row.inputValues.map((v, cIdx) => (
                          <td key={cIdx} className="py-2 px-3 border-r border-slate-100">
                            <span className={v === 1 ? 'text-blue-700 font-extrabold' : 'text-slate-400'}>
                              {v}
                            </span>
                          </td>
                        ))}
                        {row.outputValues.map((v, cIdx) => (
                          <td
                            key={cIdx}
                            title={truthEntryTitle(v)}
                            className={`py-2 px-3 border-r border-slate-100 last:border-r-0 ${
                              v === 'E' || v === '@' ? 'bg-red-100' : ''
                            }`}
                          >
                            <span className={truthEntryTextClass(v)}>{v}</span>
                          </td>
                        ))}
                        <td className="py-2 px-3">
                          {row.isCurrentState ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-sans font-bold bg-emerald-100 text-emerald-800">
                              {tc('truth.live')}
                            </span>
                          ) : (
                            <span className="text-slate-300">-</span>
                          )}
                        </td>
                        <td className="py-2 px-2">
                          <button
                            onClick={() => {
                              handleApplyInputsFromKMap(row.inputValues.map((v) => (v === 1 ? 1 : 0)), truthTableData.inputs);
                              showToast(tc('truth.applied', { index: rIdx, bits: row.inputValues.join('') }));
                            }}
                            className="px-2 py-0.5 text-[10px] font-sans font-bold bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white rounded-md border border-blue-200 transition-colors cursor-pointer"
                            title={tc('truth.tryTip')}
                          >
                            {tc('truth.try')}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] text-slate-500">
                {tc('truth.liveNote')}
              </p>
            </div>
          ) : (
            /* Karnaugh Map (K-Map) Tab */
            (() => {
              const inputsCount = truthTableData.inputs.length;
              const activeOut = truthTableData.outputs[kmapSelectedOutputIdx] || truthTableData.outputs[0];
              if (!activeOut) return null;

              if (inputsCount > 4) {
                return (
                  <div className="p-8 text-center text-slate-600 text-sm space-y-2">
                    <p className="font-bold text-slate-800">{tc('truth.kmapLimit')}</p>
                    <p>{tc('truth.kmapLimitBody', { inputs: inputsCount })}</p>
                    {/* Quine-McCluskey still minimises up to 6 inputs, only the map itself is left out */}
                    {truthTableData.minimalExpressions && Object.keys(truthTableData.minimalExpressions).length > 0 && (
                      <div className="mt-4 text-left bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-2">
                        <span className="font-extrabold text-indigo-950 text-xs block">
                          {tc('truth.qmMinimal')}
                        </span>
                        {truthTableData.outputs.map((out) => {
                          const m = truthTableData.minimalExpressions?.[out.name];
                          if (!m) return null;
                          return (
                            <div key={out.id} className="font-mono text-xs text-indigo-900 bg-white px-2.5 py-1 rounded-lg border border-indigo-200 break-words">
                              <strong>{out.name}</strong> = {m.expression}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              }

              const GRAY_2 = [
                { label: '00', vals: [0, 0] },
                { label: '01', vals: [0, 1] },
                { label: '11', vals: [1, 1] },
                { label: '10', vals: [1, 0] },
              ];

              let rowDefs: { label: string; vals: number[] }[] = [];
              let colDefs: { label: string; vals: number[] }[] = [];
              let rowVarName = '';
              let colVarName = '';

              if (inputsCount === 1) {
                rowVarName = truthTableData.inputs[0].name;
                colVarName = '';
                rowDefs = [{ label: '0', vals: [0] }, { label: '1', vals: [1] }];
                colDefs = [{ label: '-', vals: [] }];
              } else if (inputsCount === 2) {
                rowVarName = truthTableData.inputs[0].name;
                colVarName = truthTableData.inputs[1].name;
                rowDefs = [{ label: '0', vals: [0] }, { label: '1', vals: [1] }];
                colDefs = [{ label: '0', vals: [0] }, { label: '1', vals: [1] }];
              } else if (inputsCount === 3) {
                rowVarName = truthTableData.inputs[0].name;
                colVarName = joinKMapVarNames([truthTableData.inputs[1].name, truthTableData.inputs[2].name]);
                rowDefs = [{ label: '0', vals: [0] }, { label: '1', vals: [1] }];
                colDefs = GRAY_2;
              } else {
                rowVarName = joinKMapVarNames([truthTableData.inputs[0].name, truthTableData.inputs[1].name]);
                colVarName = joinKMapVarNames([truthTableData.inputs[2].name, truthTableData.inputs[3].name]);
                rowDefs = GRAY_2;
                colDefs = GRAY_2;
              }

              const { minterms, dontCares } = truthTableColumnTerms(truthTableData.rows, kmapSelectedOutputIdx);

              return (
                <div className="space-y-5">
                  {/* Output switcher if multiple outputs */}
                  {truthTableData.outputs.length > 1 && (
                    <div className="flex items-center gap-2 flex-wrap bg-slate-50 p-2 rounded-2xl border border-slate-200">
                      <span className="text-xs font-bold text-slate-500 pl-1">{tc('truth.output')}</span>
                      {truthTableData.outputs.map((out, idx) => (
                        <button
                          key={out.id}
                          onClick={() => setKmapSelectedOutputIdx(idx)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold cursor-pointer transition-colors ${
                            kmapSelectedOutputIdx === idx
                              ? 'bg-indigo-600 text-white shadow-2xs'
                              : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                          }`}
                        >
                          {out.name}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* K-Map Matrix Table */}
                  <div className="flex justify-center p-2">
                    <div className="inline-block border-2 border-slate-300 rounded-2xl overflow-hidden shadow-xs bg-white">
                      <table className="border-collapse text-center font-mono">
                        <thead>
                          <tr>
                            <th className="p-3 bg-slate-100 text-slate-700 text-xs font-extrabold border-b-2 border-r-2 border-slate-300">
                              <span className="text-indigo-600">{rowVarName}</span> \ <span className="text-cyan-600">{colVarName}</span>
                            </th>
                            {colDefs.map((col, cIdx) => (
                              <th key={cIdx} className="px-5 py-2.5 bg-slate-100 text-cyan-700 font-black text-xs border-b-2 border-r border-slate-200 last:border-r-0">
                                {col.label}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rowDefs.map((row, rIdx) => (
                            <tr key={rIdx}>
                              <td className="px-4 py-3 bg-slate-100 text-indigo-700 font-black text-xs border-b border-r-2 border-slate-300 last:border-b-0">
                                {row.label}
                              </td>
                              {colDefs.map((col, cIdx) => {
                                const combinedInputs = [...row.vals, ...col.vals];
                                const matchingRow = truthTableData.rows.find((r) =>
                                  r.inputValues.slice(0, inputsCount).every((v, i) => v === combinedInputs[i])
                                );
                                const val: TruthTableEntry = matchingRow ? matchingRow.outputValues[kmapSelectedOutputIdx] : 0;
                                const isErrorCell = val === 'E' || val === '@';
                                const isLiveActive = matchingRow ? matchingRow.isCurrentState : false;
                                const mIndex = combinedInputs.reduce((acc, bit, idx) => acc + (bit ? Math.pow(2, inputsCount - 1 - idx) : 0), 0);

                                return (
                                  <td
                                    key={cIdx}
                                    onClick={() => handleApplyInputsFromKMap(combinedInputs, truthTableData.inputs)}
                                    title={`${truthEntryTitle(val) ? `${truthEntryTitle(val)}\n` : ''}${tc('truth.cellTip', { index: mIndex, rowVar: rowVarName, row: row.label, colVar: colVarName, col: col.label })}`}
                                    className={`relative px-7 py-5 border-b border-r border-slate-200 last:border-r-0 transition-all cursor-pointer hover:ring-2 hover:ring-indigo-400 hover:z-10 ${
                                      isLiveActive
                                        ? `ring-2 ring-blue-500 ring-inset ${isErrorCell ? 'bg-red-100' : 'bg-blue-50/70'}`
                                        : isErrorCell
                                        ? 'bg-red-100 hover:bg-red-200'
                                        : val === 1
                                        ? 'bg-emerald-50/80 hover:bg-emerald-100 font-black'
                                        : 'bg-white hover:bg-slate-50'
                                    }`}
                                  >
                                    <span className={`text-base font-black ${val === 1 ? 'text-emerald-600' : truthEntryTextClass(val)}`}>
                                      {val}
                                    </span>
                                    <span className="absolute bottom-1 right-1.5 text-[9px] font-sans text-slate-400 select-none">
                                      m{mIndex}
                                    </span>
                                    {isLiveActive && (
                                      <span className="absolute top-1 left-1.5 w-1.5 h-1.5 rounded-full bg-blue-500 animate-ping" />
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Educational SOP & Minimized Formula */}
                  <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-3 text-xs">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                      <span className="font-bold text-indigo-950">{tc('truth.canonicalSop')}</span>
                      <span className="font-mono font-bold text-indigo-700 bg-white px-2.5 py-1 rounded-lg border border-indigo-200 shadow-2xs">
                        {activeOut.name} = Σm({minterms.length > 0 ? minterms.join(', ') : '∅'})
                        {dontCares.length > 0 && ` + d(${dontCares.join(', ')})`}
                      </span>
                    </div>

                    {/* Minimal SOP via Quine-McCluskey / K-Map */}
                    {truthTableData.minimalExpressions?.[activeOut.name] && (
                      <div className="pt-2 border-t border-indigo-200/60 space-y-2">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <div>
                            <span className="font-extrabold text-indigo-950 block">{tc('truth.minimal')}</span>
                            <span className="text-[11px] text-slate-500">{tc('truth.minimalHint')}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-black text-indigo-900 bg-white px-3 py-1.5 rounded-xl border border-indigo-300 shadow-xs text-sm">
                              {activeOut.name} = {truthTableData.minimalExpressions[activeOut.name].expression}
                            </span>
                            {truthTableData.minimalExpressions[activeOut.name].expression !== '0' &&
                             truthTableData.minimalExpressions[activeOut.name].expression !== '1' && (
                              <button
                                onClick={() => {
                                  try {
                                    // Synthesise with one-letter variables (input names may be words like
                                    // "Cin", which the parser would read as C·i·n), then give the
                                    // switches their real names back
                                    const outIdx = truthTableData.outputs.findIndex((o) => o.name === activeOut.name);
                                    const terms = truthTableColumnTerms(truthTableData.rows, outIdx);
                                    const letters = truthTableData.inputs.map((_, k) => String.fromCharCode(65 + k));
                                    const expr = minimizeBooleanExpression(letters, terms.minterms, terms.dontCares).expression;
                                    const synthesized = synthesizeCircuitFromBooleanExpression(expr);
                                    const renamed = synthesized.components.map((c) => {
                                      const letter = c.type === 'switch' ? letters.find((l) => c.label === te('expression.input', { name: l })) : undefined;
                                      const original = letter ? truthTableData.inputs[letter.charCodeAt(0) - 65]?.name : undefined;
                                      return original ? { ...c, label: original } : c;
                                    });
                                    onPlaceCircuit(renamed, synthesized.wires);
                                    showToast(tc('truth.synthDone', { name: activeOut.name, expr }));
                                  } catch (err: unknown) {
                                    console.error('Synthesis error:', err);
                                    showToast(err instanceof Error ? err.message : tc('truth.synthFailed'));
                                  }
                                }}
                                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-xs flex items-center gap-1.5"
                                title={tc('truth.synthTip')}
                              >
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>{tc('truth.synth')}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Prime Implicants Badges */}
                        {truthTableData.minimalExpressions[activeOut.name].primeImplicants.length > 0 && (
                          <div className="flex items-center gap-1.5 flex-wrap pt-1 text-[11px]">
                            <span className="font-bold text-slate-500">{tc('truth.primes')}</span>
                            {truthTableData.minimalExpressions[activeOut.name].primeImplicants.map((pi, pIdx) => (
                              <span
                                key={pIdx}
                                className="px-2 py-0.5 bg-white border border-indigo-200 text-indigo-800 rounded-lg font-mono font-bold text-[11px]"
                              >
                                {pi}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {truthTableData.booleanExpressions?.[activeOut.name] &&
                     truthTableData.booleanExpressions[activeOut.name] !== truthTableData.minimalExpressions?.[activeOut.name]?.expression && (
                      <div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-indigo-200/50">
                        <span className="font-bold text-slate-600">{tc('truth.structural')}</span>
                        <span className="font-mono text-slate-700 bg-white/70 px-2 py-0.5 rounded-lg border border-slate-200 text-[11px]">
                          {activeOut.name} = {truthTableData.booleanExpressions[activeOut.name]}
                        </span>
                      </div>
                    )}

                    <p className="text-[11px] text-indigo-900/70 pt-1 leading-relaxed">
                      {tc('truth.grayNote')}
                    </p>
                  </div>
                </div>
              );
            })()
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
          >
            {tc('dialog.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
