import { BarChart3, Copy, X } from 'lucide-react';
import { tc } from '../canvasText';
import type { CircuitAnalysisReport } from '../../utils/circuitAnalyzer';

// The Circuit Statistics dialog: the CMOS transistor count, critical path depth and per-type breakdown of the circuit's analysis report, with a button that copies the report as text.
export function StatsDialog({ report: statsReport, onClose, showToast }: {
  report: CircuitAnalysisReport;
  onClose: () => void;
  showToast: (msg: string) => void;
}) {
  const handleCopyStatsReport = () => {
    const lines = [
      tc('stats.title'),
      tc('stats.totalComponents', { totalComponents: statsReport.totalComponents }),
      tc('stats.totalTransistors', { totalCMOSTransistors: statsReport.totalCMOSTransistors }),
      tc('stats.criticalPath', { criticalPathDepth: statsReport.criticalPathDepth }),
      tc('stats.io', { inputCount: statsReport.inputCount, outputCount: statsReport.outputCount }),
      tc('stats.kinds', { combinationalCount: statsReport.combinationalCount, sequentialCount: statsReport.sequentialCount }),
      tc('stats.totalWires', { totalWires: statsReport.totalWires }),
      ``,
      tc('stats.breakdown'),
      ...statsReport.breakdown.map((b) => tc('stats.breakdownRow', { gateType: b.gateType, units: b.count, transistorsPerUnit: b.transistorsPerUnit, totalTransistors: b.totalTransistors })),
    ];
    navigator.clipboard.writeText(lines.join('\n'));
    showToast(tc('toast.statsCopied'));
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
      <div data-stats-modal className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shadow-xs">
              <BarChart3 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-800">
                {tc('statsModal.title')}
              </h3>
              <p className="text-[11px] text-slate-400">
                {tc('statsModal.subtitle')}
              </p>
            </div>
          </div>
          <button
            data-stats-close
            onClick={onClose}
            className="p-1.5 hover:bg-slate-200/80 text-slate-400 hover:text-slate-600 rounded-xl transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Content */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Summary Metric Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 bg-indigo-50/70 border border-indigo-100 rounded-2xl text-center">
              <div className="text-2xl font-mono font-black text-indigo-600">
                {statsReport.totalCMOSTransistors}
              </div>
              <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-wider mt-0.5">
                {tc('statsModal.cardTransistors')}
              </div>
            </div>

            <div className="p-3.5 bg-amber-50/70 border border-amber-100 rounded-2xl text-center">
              <div className="text-2xl font-mono font-black text-amber-600">
                {statsReport.criticalPathDepth}
              </div>
              <div className="text-[10px] font-bold text-amber-600 uppercase tracking-wider mt-0.5">
                {tc('statsModal.cardCritical')}
              </div>
            </div>

            <div className="p-3.5 bg-emerald-50/70 border border-emerald-100 rounded-2xl text-center">
              <div className="text-2xl font-mono font-black text-emerald-600">
                {statsReport.gateCount}
              </div>
              <div className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider mt-0.5">
                {tc('statsModal.cardGates')}
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-center">
              <div className="text-2xl font-mono font-black text-slate-700">
                {statsReport.totalWires}
              </div>
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mt-0.5">
                {tc('statsModal.cardNets')}
              </div>
            </div>
          </div>

          {/* Sub-metrics Pills */}
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
              <span className="text-slate-500">{tc('statsModal.ioLabel')}</span>
              <span className="font-mono font-bold text-slate-800">
                {tc('statsModal.ioValue', { inputCount: statsReport.inputCount, outputCount: statsReport.outputCount })}
              </span>
            </div>
            <div className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
              <span className="text-slate-500">{tc('statsModal.combLabel')}</span>
              <span className="font-mono font-bold text-slate-800">
                {tc('statsModal.units', { units: statsReport.combinationalCount })}
              </span>
            </div>
            <div className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
              <span className="text-slate-500">{tc('statsModal.seqLabel')}</span>
              <span className="font-mono font-bold text-slate-800">
                {tc('statsModal.units', { units: statsReport.sequentialCount })}
              </span>
            </div>
          </div>

          {/* Gate & Component Breakdown Table */}
          <div>
            <h4 className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-2">
              <span>{tc('statsModal.tableTitle')}</span>
              <span className="text-[10px] font-normal text-slate-400">
                {tc('statsModal.tableNote')}
              </span>
            </h4>
            {statsReport.breakdown.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-2xl">
                {tc('statsModal.empty')}
              </div>
            ) : (
              <div className="border border-slate-200 rounded-2xl overflow-hidden max-h-56 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-bold text-slate-500 border-b border-slate-200 sticky top-0">
                    <tr>
                      <th className="px-4 py-2">{tc('statsModal.colType')}</th>
                      <th className="px-3 py-2 text-center">{tc('statsModal.colCount')}</th>
                      <th className="px-3 py-2 text-right">{tc('statsModal.colUnit')}</th>
                      <th className="px-4 py-2 text-right">{tc('statsModal.colTotal')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                    {statsReport.breakdown.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                        <td className="px-4 py-2 font-medium text-slate-800">{row.gateType}</td>
                        <td className="px-3 py-2 text-center text-slate-600">{row.count}</td>
                        <td className="px-3 py-2 text-right text-slate-500">{row.transistorsPerUnit} T</td>
                        <td className="px-4 py-2 text-right font-bold text-indigo-600">{row.totalTransistors} T</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-700 text-xs">
                    <tr>
                      <td className="px-4 py-2.5">{tc('statsModal.grandTotal')}</td>
                      <td className="px-3 py-2.5 text-center font-mono">{statsReport.totalComponents}</td>
                      <td className="px-3 py-2.5 text-right font-mono text-slate-400">-</td>
                      <td className="px-4 py-2.5 text-right font-mono text-indigo-700">{statsReport.totalCMOSTransistors} T</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
          <button
            onClick={handleCopyStatsReport}
            className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
          >
            <Copy className="w-3.5 h-3.5 text-slate-500" />
            <span>{tc('statsModal.copy')}</span>
          </button>

          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
          >
            {tc('dialog.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
