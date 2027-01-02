import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Download, FileCode, FlaskConical, X } from 'lucide-react';
import { tc } from '../canvasText';
import { generateVerilog, generateVHDL } from '../../utils/hdlGenerator';
import { HdlFpgaTab } from '../../fpga/ui/HdlFpgaTab';
import type { BoardMapping } from '../../fpga/map/model';
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';

// The HDL window: the circuit as Verilog or VHDL (copy, download, or a testbench from the test vector), and the FPGA tab. The language and the open tab stay in the simulator, which opens the window on Verilog.
export function HdlDialog({ hdlLang, setHdlLang, hdlActiveTab, setHdlActiveTab, currentCircuitName, components, wires, fpgaMapping, clockHz, onOpenFpgaMap, goToFpgaPart, downloadTextFile, handleDownloadTestbench, showToast, onClose }: {
  hdlLang: 'verilog' | 'vhdl';
  setHdlLang: (lang: 'verilog' | 'vhdl') => void;
  hdlActiveTab: 'verilog' | 'vhdl' | 'fpga';
  setHdlActiveTab: (tab: 'verilog' | 'vhdl' | 'fpga') => void;
  currentCircuitName: string;
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  fpgaMapping: BoardMapping | null;
  clockHz: number;
  onOpenFpgaMap: () => void;
  goToFpgaPart: (compId: string) => void;
  downloadTextFile: (fileName: string, text: string) => void;
  handleDownloadTestbench: (lang: 'verilog' | 'vhdl') => void;
  showToast: (msg: string) => void;
  onClose: () => void;
}) {
  const { t: tFpga } = useTranslation('fpga');
  const [hdlCopied, setHdlCopied] = useState<boolean>(false);

  // The HDL of the circuit: made only while the HDL window shows it, in the language it shows (a running clock makes
  // a new parts list every frame, and generating both languages for each one took a quarter of the frame)
  const generateHdlCode = (lang: 'verilog' | 'vhdl') => (lang === 'verilog' ? generateVerilog : generateVHDL)(currentCircuitName, components, wires);
  const shownHdlCode = useMemo(
    () => (hdlLang === 'verilog' ? generateVerilog : generateVHDL)(currentCircuitName, components, wires),
    [hdlLang, currentCircuitName, components, wires]
  );

  const handleCopyHdlCode = () => {
    const code = generateHdlCode(hdlLang);
    navigator.clipboard.writeText(code);
    setHdlCopied(true);
    setTimeout(() => setHdlCopied(false), 2000);
  };

  const handleDownloadHdlFile = () => {
    const isV = hdlLang === 'verilog';
    const code = generateHdlCode(hdlLang);
    const ext = isV ? 'v' : 'vhd';
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentCircuitName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-100 text-emerald-700 rounded-2xl shadow-xs">
              <FileCode className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-800 text-base flex items-center gap-2">
                {tc('hdlGen.title')}
                <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-mono font-bold rounded-full">
                  FPGA & ASIC Ready
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                {tc('hdlGen.subtitle')}
              </p>
            </div>
          </div>
          <button
            onClick={() => onClose()}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Language Switcher & Action Toolbar */}
        <div className="p-4 bg-slate-100/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-slate-200 text-xs shadow-2xs">
            <button
              onClick={() => {
                setHdlActiveTab('verilog');
                setHdlLang('verilog');
              }}
              className={`px-3.5 py-1.5 rounded-lg font-mono font-bold transition-all cursor-pointer ${
                hdlActiveTab === 'verilog'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              Verilog HDL (.v)
            </button>
            <button
              onClick={() => {
                setHdlActiveTab('vhdl');
                setHdlLang('vhdl');
              }}
              className={`px-3.5 py-1.5 rounded-lg font-mono font-bold transition-all cursor-pointer ${
                hdlActiveTab === 'vhdl'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              VHDL (.vhd)
            </button>
            <button
              onClick={() => setHdlActiveTab('fpga')}
              className={`px-3.5 py-1.5 rounded-lg font-mono font-bold transition-all cursor-pointer ${
                hdlActiveTab === 'fpga'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              {tFpga('hdl.tab')}
            </button>
          </div>

          {hdlActiveTab === 'fpga' ? null : (
            <div className="flex items-center gap-2">
              <button
                onClick={handleCopyHdlCode}
                className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
              >
                {hdlCopied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700 font-bold">{tc('hdlGen.copied')}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-slate-500" />
                    <span>{tc('hdlGen.copy')}</span>
                  </>
                )}
              </button>

              <button
                onClick={() => handleDownloadTestbench(hdlLang === 'verilog' ? 'verilog' : 'vhdl')}
                className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                title={tc('hdlGen.tbTip')}
              >
                <FlaskConical className="w-3.5 h-3.5 text-violet-500" />
                <span>{tc('hdlGen.tbDownload')}</span>
              </button>

              <button
                onClick={handleDownloadHdlFile}
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{hdlLang === 'verilog' ? tc('hdlGen.downloadVerilog') : tc('hdlGen.downloadVhdl')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Code Display Area */}
        {hdlActiveTab === 'fpga' ? (
          <HdlFpgaTab
            circuitName={currentCircuitName}
            components={components}
            wires={wires}
            mapping={fpgaMapping}
            defaultClockHz={clockHz}
            onOpenMap={onOpenFpgaMap}
            onGoToPart={goToFpgaPart}
            onDownload={downloadTextFile}
            onToast={showToast}
          />
        ) : (
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-950">
            <pre className="font-mono text-xs text-emerald-300 leading-relaxed whitespace-pre selection:bg-emerald-700 selection:text-white">
              <code>{shownHdlCode}</code>
            </pre>
          </div>
        )}

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <span className="text-xs text-slate-500 font-medium">
            {hdlActiveTab === 'fpga'
              ? tFpga('hdl.footer')
              : tc('hdlGen.footer')}
          </span>
          <button
            onClick={() => onClose()}
            className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
          >
            {tc('dialog.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
