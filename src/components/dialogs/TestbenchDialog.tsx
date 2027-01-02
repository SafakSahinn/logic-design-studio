import { Download, FlaskConical, Play, X } from 'lucide-react';
import { tc } from '../canvasText';
import type { TestbenchResult } from '../../utils/testVectorRunner';

// The Test Vector window: the vector text, a run with the project's simulation settings, the pass / fail table, and the Verilog / VHDL testbench downloads. Running, generating and downloading stay in the simulator, which owns the circuit.
export function TestbenchDialog({ testbenchText, setTestbenchText, testbenchResult, handleRunTestbench, handleAutoGenerateTestbench, handleDownloadTestbench, onClose }: {
  testbenchText: string;
  setTestbenchText: (text: string) => void;
  testbenchResult: TestbenchResult | null;
  handleRunTestbench: () => void;
  handleAutoGenerateTestbench: () => void;
  handleDownloadTestbench: (lang: 'verilog' | 'vhdl') => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-violet-50 to-purple-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-violet-600 text-white rounded-2xl shadow-xs">
              <FlaskConical className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-900 text-base">
                {tc('tbench.title')}
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                {tc('tbench.subtitle')}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-700">
              {tc('tbench.vector')}
            </label>
            <button
              onClick={handleAutoGenerateTestbench}
              className="px-3 py-1 bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 rounded-lg text-xs font-bold transition-colors cursor-pointer"
            >
              {tc('tbench.generate')}
            </button>
          </div>

          <textarea
            value={testbenchText}
            onChange={(e) => setTestbenchText(e.target.value)}
            placeholder={tc('tbench.placeholder')}
            wrap="off"
            spellCheck={false}
            className="w-full h-44 p-3.5 bg-slate-950 text-emerald-300 font-mono text-xs rounded-2xl border border-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500 shadow-inner whitespace-pre overflow-auto"
          />

          {/* Action Toolbar */}
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-slate-500">
              {tc('tbench.note')}
            </span>
            <button
              onClick={handleRunTestbench}
              className="px-5 py-2 bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs flex items-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{tc('tbench.run')}</span>
            </button>
          </div>
          <div className="flex items-center justify-end gap-2">
            <span className="text-[11px] text-slate-500 mr-auto">{tc('tbench.hdlNote')}</span>
            <button
              onClick={() => handleDownloadTestbench('verilog')}
              className="whitespace-nowrap shrink-0 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              <span>Verilog Testbench (.v)</span>
            </button>
            <button
              onClick={() => handleDownloadTestbench('vhdl')}
              className="whitespace-nowrap shrink-0 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
            >
              <Download className="w-3.5 h-3.5 text-slate-500" />
              <span>VHDL Testbench (.vhd)</span>
            </button>
          </div>

          {/* Problems that stopped the test */}
          {testbenchResult?.errors && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 space-y-1">
              <div className="font-bold">{tc('tbench.unreadable')}</div>
              {testbenchResult.errors.map((e, i) => (
                <div key={i} className="font-mono">{e}</div>
              ))}
            </div>
          )}

          {/* Testbench Results Report */}
          {testbenchResult && !testbenchResult.errors && (
            <div className="space-y-3 pt-3 border-t border-slate-200">
              <div className="grid grid-cols-4 gap-2.5">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl text-center">
                  <div className="text-lg font-mono font-black text-slate-800">
                    {testbenchResult.totalTests}
                  </div>
                  <div className="text-[10px] font-bold text-slate-500 uppercase">{tc('tbench.total')}</div>
                </div>
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-center">
                  <div className="text-lg font-mono font-black text-emerald-700">
                    {testbenchResult.passedTests}
                  </div>
                  <div className="text-[10px] font-bold text-emerald-700 uppercase">{tc('tbench.passed')}</div>
                </div>
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-center">
                  <div className="text-lg font-mono font-black text-rose-700">
                    {testbenchResult.failedTests}
                  </div>
                  <div className="text-[10px] font-bold text-rose-700 uppercase">{tc('tbench.failed')}</div>
                </div>
                <div className="p-3 bg-violet-50 border border-violet-200 rounded-2xl text-center">
                  <div className="text-lg font-mono font-black text-violet-700">
                    {tc('tbench.rate', { successRate: testbenchResult.successRate })}
                  </div>
                  <div className="text-[10px] font-bold text-violet-700 uppercase">
                    {testbenchResult.durationMs}ms
                  </div>
                </div>
              </div>

              {/* Results Table */}
              <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-2xl">
                <table className="w-full text-xs font-mono">
                  <thead className="bg-slate-100 border-b border-slate-200 text-slate-700 text-[10.5px]">
                    <tr>
                      <th className="p-2 text-center w-10">#</th>
                      {testbenchResult.rows.some((r) => r.set) && <th className="p-2 text-center w-14">set/seq</th>}
                      <th className="p-2 text-center">{tc('tbench.colInputs')}</th>
                      <th className="p-2 text-center">{tc('tbench.colExpected')}</th>
                      <th className="p-2 text-center">{tc('tbench.colActual')}</th>
                      <th className="p-2 text-center w-20">{tc('tbench.colResult')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {testbenchResult.rows.map((row) => (
                      <tr
                        key={row.index}
                        className={row.passed ? 'hover:bg-emerald-50/40' : 'bg-rose-50/40'}
                      >
                        <td className="p-1.5 text-center text-slate-400 text-[10px]" title={row.line ? tc('tbench.lineTip', { line: row.line }) : undefined}>{row.index}</td>
                        {testbenchResult.rows.some((r) => r.set) && (
                          <td className="p-1.5 text-center text-slate-400 text-[10px]">{row.set ? `${row.set}/${row.seq}` : '-'}</td>
                        )}
                        <td className="p-1.5 text-center text-slate-700">
                          {Object.entries(row.inputValues)
                            .map(([k, v]) => `${k}:${v}`)
                            .join(' ')}
                        </td>
                        <td className="p-1.5 text-center text-slate-600 font-bold">
                          {Object.values(row.expectedOutputs).join(' ')}
                        </td>
                        <td className="p-1.5 text-center font-bold text-slate-900">
                          {row.actualOutputs ? Object.values(row.actualOutputs).join(' ') : '-'}
                        </td>
                        <td className="p-1.5 text-center" title={row.mismatches?.join('\n') || undefined}>
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
                              row.passed
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                : 'bg-rose-100 text-rose-800 border border-rose-300'
                            }`}
                          >
                            {row.passed ? tc('tbench.pass') : tc('tbench.fail')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
          >
            {tc('dialog.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
