// The desktop ribbon under the menu bar: file actions, undo / redo, the run controls and clock rate, exports and the
// analysis tools. A memoized component of its own: a running clock re-renders the simulator every batch, and drawing
// the ribbon each time (about sixty elements, a translation per label) cost over half a millisecond of every batch.
// Its actions go through a ref, so the buttons always call the simulator's current handlers.
import { memo, type RefObject } from 'react';
import {
  Activity,
  BarChart3,
  Binary,
  Calculator,
  Download,
  FileCode,
  FilePlus,
  FileText,
  FlaskConical,
  FolderOpen,
  Image as ImageIcon,
  Moon,
  Package,
  Pause,
  Play,
  Redo2,
  Save,
  Sparkles,
  StepForward,
  Sun,
  Table,
  Trash2,
  Undo2,
  Workflow,
} from 'lucide-react';
import { CLOCK_BUTTON_RATES, formatHz } from '../parts/clock/model';
import { tc } from './canvasText';
import { ClockRateSelect } from './ClockRateSelect';

/** What the ribbon's buttons do (the simulator's current handlers) */
export interface DesktopRibbonActions {
  clearCanvas: () => void;
  openFile: () => void;
  exportJson: () => void;
  undo: () => void;
  redo: () => void;
  deleteSelected: () => void;
  toggleRunning: () => void;
  singleStep: () => void;
  setClockHz: (hz: number) => void;
  exportPng: () => void;
  exportSvg: () => void;
  toggleTheme: () => void;
  openTruthTable: () => void;
  openSynthesizer: () => void;
  toggleWaveform: () => void;
  openFsm: () => void;
  openTestbench: () => void;
  openHexEditor: () => void;
  openHdl: () => void;
  openStats: () => void;
  openPack: () => void;
  openDatasheets: () => void;
  openKMap: () => void;
  openNumberConverter: () => void;
}

export interface DesktopRibbonProps {
  isDark: boolean;
  /** The UI language: a new one draws the ribbon again */
  lang: string;
  isRunning: boolean;
  clockHz: number;
  /** A new value opens the custom clock rate field (the Simulation menu's "Custom…") */
  clockCustomRequest: number;
  canUndo: boolean;
  canRedo: boolean;
  showWaveform: boolean;
  actions: RefObject<DesktopRibbonActions>;
}

export const DesktopRibbon = memo(function DesktopRibbon({ isDark, isRunning, clockHz, clockCustomRequest, canUndo, canRedo, showWaveform, actions }: DesktopRibbonProps) {
  return (
    <div className={`flex flex-col select-none transition-colors shrink-0 ${
      isDark ? 'bg-[#0D1322] text-slate-300' : 'bg-white text-slate-700'
    }`}>
      {/* Tier 1: Core Operations, Simulation & View (Eski Temel Format) */}
      <div className={`h-9 border-b flex items-center justify-between px-3 text-xs ${
        isDark ? 'border-slate-800' : 'border-slate-200 shadow-2xs'
      }`}>
        {/* Left: File actions, Undo/Redo & Simulation */}
        <div className="flex items-center gap-1.5">
          {/* File Quick Actions */}
          <div className="flex items-center gap-0.5">
            <button
              onClick={() => actions.current.clearCanvas()}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isDark ? 'hover:bg-slate-800 text-slate-300 hover:text-white' : 'hover:bg-slate-100 text-slate-700 hover:text-slate-900'
              }`}
              title={tc('toolbar.newCircuit')}
            >
              <FilePlus className="w-3.5 h-3.5 text-blue-500" />
            </button>
            <button
              onClick={() => actions.current.openFile()}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isDark ? 'hover:bg-slate-800 text-slate-300 hover:text-white' : 'hover:bg-slate-100 text-slate-700 hover:text-slate-900'
              }`}
              title={tc('toolbar.openCircuit')}
            >
              <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
            </button>
            <button
              onClick={() => actions.current.exportJson()}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isDark ? 'hover:bg-slate-800 text-slate-300 hover:text-white' : 'hover:bg-slate-100 text-slate-700 hover:text-slate-900'
              }`}
              title={tc('toolbar.saveJson')}
            >
              <Save className="w-3.5 h-3.5 text-emerald-500" />
            </button>
          </div>

          <div className={`w-[1px] h-4 mx-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />

          {/* Undo / Redo / Delete */}
          <div className="flex items-center gap-0.5">
            <button
              onClick={() => actions.current.undo()}
              disabled={!canUndo}
              className={`p-1.5 rounded-lg transition-colors disabled:opacity-30 cursor-pointer ${
                isDark ? 'hover:bg-slate-800 text-slate-300 hover:text-white' : 'hover:bg-slate-100 text-slate-700 hover:text-slate-900'
              }`}
              title={tc('toolbar.undo')}
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => actions.current.redo()}
              disabled={!canRedo}
              className={`p-1.5 rounded-lg transition-colors disabled:opacity-30 cursor-pointer ${
                isDark ? 'hover:bg-slate-800 text-slate-300 hover:text-white' : 'hover:bg-slate-100 text-slate-700 hover:text-slate-900'
              }`}
              title={tc('toolbar.redo')}
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => actions.current.deleteSelected()}
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                isDark ? 'hover:bg-red-900/50 text-slate-300 hover:text-red-300' : 'hover:bg-red-50 text-slate-700 hover:text-red-600'
              }`}
              title={tc('toolbar.deleteSelected')}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className={`w-[1px] h-4 mx-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />

          {/* Simulation Engine Controls */}
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => actions.current.toggleRunning()}
              data-toolbar-run={isRunning ? 'running' : 'stopped'}
              className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shadow-xs transition-all focus:outline-none select-none ${
                isRunning
                  ? 'bg-amber-500 hover:bg-amber-600 text-white active:scale-95'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95'
              }`}
            >
              {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              <span>{isRunning ? tc('sim.stop') : tc('sim.run')}</span>
            </button>

            <button
              onClick={() => actions.current.singleStep()}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold border shadow-2xs flex items-center gap-1 cursor-pointer transition-colors select-none ${
                isDark
                  ? 'bg-slate-800 hover:bg-slate-700 text-blue-300 border-slate-700'
                  : 'bg-slate-50 hover:bg-blue-50 text-blue-700 border-slate-200'
              }`}
              title={tc('toolbar.stepTip')}
            >
              <StepForward className="w-3.5 h-3.5 text-blue-500" />
              <span>{tc('toolbar.step')}</span>
            </button>

            {/* Clock Frequency Segmented Control */}
            <div className={`flex items-center gap-0.5 p-0.5 rounded-lg border text-xs ${
              isDark
                ? 'bg-slate-800/90 border-slate-700 text-slate-300'
                : 'bg-slate-100/80 border-slate-200 text-slate-600'
            }`}>
              <span className="px-1 text-[10.5px] font-semibold flex items-center gap-1">
                <Activity className="w-3 h-3 text-blue-500" />
                <span>{tc('toolbar.clock')}</span>
              </span>
              {CLOCK_BUTTON_RATES.map((hz) => (
                <button
                  key={hz}
                  onClick={() => actions.current.setClockHz(hz)}
                  className={`px-1.5 py-0.5 rounded text-[10.5px] font-mono font-bold cursor-pointer transition-colors outline-none select-none ${
                    clockHz === hz
                      ? isDark
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-white text-blue-700 shadow-xs'
                      : isDark
                      ? 'text-slate-400 hover:text-slate-100'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {formatHz(hz, true)}
                </button>
              ))}
              <ClockRateSelect
                clockHz={clockHz}
                setClockHz={(hz) => actions.current.setClockHz(hz)}
                dataName="data-toolbar-clock-more"
                editRequest={clockCustomRequest}
                classFor={(active) =>
                  `px-1 py-0.5 rounded text-[10.5px] font-mono font-bold cursor-pointer outline-none border-0 ${
                    active
                      ? isDark
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-white text-blue-700 shadow-xs'
                      : isDark
                      ? 'bg-transparent text-slate-400 hover:text-slate-100'
                      : 'bg-transparent text-slate-500 hover:text-slate-800'
                  }`
                }
              />
            </div>
          </div>
        </div>

        {/* Right: Export Cluster & View Controls */}
        <div className="flex items-center gap-1.5">
          {/* Quick Export Cluster */}
          <div className={`flex items-center gap-0.5 p-0.5 rounded-lg border shadow-2xs ${
            isDark ? 'bg-slate-800/90 border-slate-700' : 'bg-slate-100/90 border-slate-200'
          }`}>
            <button
              onClick={() => actions.current.exportPng()}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                isDark ? 'text-slate-300 hover:text-emerald-400 hover:bg-slate-700' : 'text-slate-700 hover:text-emerald-700 hover:bg-white'
              }`}
              title={tc('toolbar.downloadPng')}
            >
              <ImageIcon className="w-3 h-3 text-emerald-400" />
              <span>PNG</span>
            </button>
            <button
              onClick={() => actions.current.exportSvg()}
              className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                isDark ? 'text-slate-300 hover:text-indigo-400 hover:bg-slate-700' : 'text-slate-700 hover:text-indigo-700 hover:bg-white'
              }`}
              title={tc('toolbar.downloadSvg')}
            >
              <Download className="w-3 h-3 text-indigo-400" />
              <span>SVG</span>
            </button>
          </div>

          <div className={`w-[1px] h-4 mx-1 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />

          <button
            onClick={() => actions.current.toggleTheme()}
            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
              isDark ? 'hover:bg-slate-800 text-amber-400' : 'hover:bg-slate-100 text-indigo-600'
            }`}
            title={tc('toolbar.themeTip', { mode: isDark ? tc('toolbar.toLight') : tc('toolbar.toDark') })}
          >
            {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-600" />}
          </button>

        </div>
      </div>

      {/* Tier 2: Alt Sıra - Analiz & Mühendislik Suite (Yeni Eklenenler) */}
      <div data-ribbon-tools className={`h-9 border-b flex items-center justify-between px-3 text-xs ${
        isDark ? 'bg-[#090E1A] border-slate-800' : 'bg-slate-50 border-slate-200'
      }`}>
        {/* Left: Analiz Suite Butonları */}
        <div className="flex items-center gap-1 2xl:gap-1.5 min-w-0 overflow-hidden">
          <span className="hidden 2xl:inline text-[10px] whitespace-nowrap uppercase font-bold tracking-wider text-slate-400 mr-1">
            {tc('toolbar.analysisSuite')}
          </span>

          {/* Doğruluk Tablosu */}
          <button
            onClick={() => actions.current.openTruthTable()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-indigo-950/60 hover:bg-indigo-900/80 text-indigo-300 border-indigo-800/60'
                : 'bg-indigo-50/80 hover:bg-indigo-100 text-indigo-700 border-indigo-200/80'
            }`}
            title={tc('toolbar.truthTableTip')}
          >
            <Table className="w-3.5 h-3.5 text-indigo-400" />
            <span>{tc('toolbar.truthTable')}</span>
          </button>

          {/* Boole Sentez */}
          <button
            onClick={() => actions.current.openSynthesizer()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-amber-950/60 hover:bg-amber-900/80 text-amber-300 border-amber-800/60'
                : 'bg-amber-50/80 hover:bg-amber-100 text-amber-800 border-amber-200/80'
            }`}
            title={tc('toolbar.synthTip')}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>{tc('toolbar.synth')}</span>
          </button>

          {/* Osiloskop */}
          <button
            onClick={() => actions.current.toggleWaveform()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              showWaveform
                ? 'bg-slate-900 text-cyan-300 border-slate-700'
                : isDark
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
            }`}
            title={tc('toolbar.scopeTip')}
          >
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span>{tc('toolbar.scope')}</span>
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
          </button>

          {/* FSM Tasarla */}
          <button
            onClick={() => actions.current.openFsm()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-pink-950/60 hover:bg-pink-900/80 text-pink-300 border-pink-800/60'
                : 'bg-pink-50/80 hover:bg-pink-100 text-pink-700 border-pink-200/80'
            }`}
            title={tc('toolbar.fsmTip')}
          >
            <Workflow className="w-3.5 h-3.5 text-pink-400" />
            <span>{tc('toolbar.fsm')}</span>
          </button>

          {/* Testbench */}
          <button
            onClick={() => actions.current.openTestbench()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-violet-950/60 hover:bg-violet-900/80 text-violet-300 border-violet-800/60'
                : 'bg-violet-50/80 hover:bg-violet-100 text-violet-700 border-violet-200/80'
            }`}
            title={tc('toolbar.testbenchTip')}
          >
            <FlaskConical className="w-3.5 h-3.5 text-violet-400" />
            <span>Testbench</span>
          </button>

          {/* Hex Bellek */}
          <button
            onClick={() => actions.current.openHexEditor()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-sky-950/60 hover:bg-sky-900/80 text-sky-300 border-sky-800/60'
                : 'bg-sky-50/80 hover:bg-sky-100 text-sky-800 border-sky-200/80'
            }`}
            title={tc('toolbar.hexTip')}
          >
            <Binary className="w-3.5 h-3.5 text-sky-400" />
            <span>{tc('toolbar.hex')}</span>
          </button>

          {/* HDL & FPGA */}
          <button
            onClick={() => actions.current.openHdl()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-300 border-emerald-800/60'
                : 'bg-emerald-50/80 hover:bg-emerald-100 text-emerald-800 border-emerald-200/80'
            }`}
            title={tc('toolbar.hdlTip')}
          >
            <FileCode className="w-3.5 h-3.5 text-emerald-400" />
            <span>HDL & FPGA</span>
          </button>

          {/* İstatistik & CMOS */}
          <button
            onClick={() => actions.current.openStats()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60'
                : 'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80'
            }`}
            title={tc('toolbar.statsTip')}
          >
            <BarChart3 className="w-3.5 h-3.5 text-blue-400" />
            <span>{tc('toolbar.stats')}</span>
          </button>
        </div>

        {/* Right: Entegre Paketleme, Datasheets, K-Map & Sayı Dönüşümü */}
        <div className="flex items-center gap-1 2xl:gap-1.5 shrink-0 ml-1">
          {/* IC Paketle */}
          <button
            onClick={() => actions.current.openPack()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-blue-950/70 hover:bg-blue-900/90 text-blue-300 border-blue-800/60'
                : 'bg-gradient-to-r from-blue-50 to-indigo-50 hover:from-blue-100 hover:to-indigo-100 text-blue-800 border-blue-200'
            }`}
            title={tc('toolbar.packTip')}
          >
            <Package className="w-3.5 h-3.5 text-blue-400" />
            <span>{tc('toolbar.pack')}</span>
          </button>

          {/* Datasheets */}
          <button
            onClick={() => actions.current.openDatasheets()}
            className={`px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs ${
              isDark
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
            }`}
            title={tc('toolbar.datasheetsTip')}
          >
            <FileText className="w-3.5 h-3.5 text-indigo-400" />
            <span>Datasheets</span>
          </button>

          <div className={`w-[1px] h-4 mx-0.5 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />

          {/* K-Map */}
          <button
            onClick={() => actions.current.openKMap()}
            className={`px-1.5 2xl:px-2 py-1 rounded-xl text-xs font-semibold flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors cursor-pointer border ${
              isDark
                ? 'bg-blue-950/70 hover:bg-blue-900 border-blue-800 text-blue-300'
                : 'bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-700'
            }`}
            title={tc('menu.kmap')}
          >
            <Calculator className="w-3.5 h-3.5 text-blue-500" />
            <span>K-Map</span>
          </button>

          {/* Sayı Dönüşümü */}
          <button
            onClick={() => actions.current.openNumberConverter()}
            className={`px-1.5 2xl:px-2 py-1 rounded-xl text-xs font-semibold flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors cursor-pointer border ${
              isDark
                ? 'bg-emerald-950/70 hover:bg-emerald-900 border-emerald-800 text-emerald-300'
                : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-200 text-emerald-700'
            }`}
            title={tc('toolbar.baseTip')}
          >
            <Binary className="w-3.5 h-3.5 text-emerald-500" />
            <span>{tc('toolbar.base')}</span>
          </button>
        </div>
      </div>
    </div>
  );
});
