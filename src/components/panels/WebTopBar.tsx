import type { Dispatch, RefObject, SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, BarChart3, Binary, Bug, Code2, Cpu, Download, FileCode, FileText, FlaskConical, Grid, Image as ImageIcon, Keyboard, Moon, Package, Pause, Play, Redo2, RotateCcw, Search, Sparkles, Square, StepForward, StickyNote, Sun, Table, Timer, Undo2, Upload, Volume2, VolumeX, Workflow } from 'lucide-react';
import { tc } from '../canvasText';
import { ClockRateSelect } from '../ClockRateSelect';
import { TIMING_KEYS } from '../timingKeys';
import { CLOCK_BUTTON_RATES, SOUND_MAX_HZ, formatHz } from '../../parts/clock/model';
import type { SimulationSettings } from '../../utils/simulationSettings';
import { RV32I_PROGRAM_NAMESPACE } from '../../rv32iProgram';
import { OWN_ISA_NAMESPACE } from '../../ownIsa';
import { RV32I_DEBUG_NAMESPACE } from '../../rv32iDebug';

/** A note in the status area: its text, its tooltip */
type BarNote = { text: string; tip: string };
type Toggle = Dispatch<SetStateAction<boolean>>;

/** What the web top bar shows */
export interface WebTopBarView {
  cadTheme: 'light' | 'dark';
  isRunning: boolean;
  clockHz: number;
  /** Bumped to open the clock list's custom-rate field */
  clockCustomRequest: number;
  simSettings: SimulationSettings;
  fastFallback: boolean;
  fastOnEngine: boolean;
  clockLagNote: BarNote | null;
  rv32iHaltNote: (BarNote & { ok: boolean }) | null;
  testbenchText: string;
  showWaveform: boolean;
  historyStack: readonly unknown[];
  redoStack: readonly unknown[];
  hasConflictError: boolean;
  hasOscillation: boolean;
  snapToGrid: boolean;
  isSoundMuted: boolean;
  soundRateMutedShown: boolean;
  selectedPresetId: string | null;
}

/** What the web top bar does: the simulator's setters and handlers */
export interface WebTopBarActions {
  setIsRunning: (running: boolean) => void;
  handleSingleStep: () => void;
  setClockHz: (hz: number) => void;
  changeSimSettings: (patch: Partial<SimulationSettings>) => void;
  setShowTruthTable: (show: boolean) => void;
  setShowSynthesizer: (show: boolean) => void;
  setShowWaveform: Toggle;
  setHdlActiveTab: (tab: 'verilog' | 'vhdl' | 'fpga') => void;
  setShowHdlModal: (show: boolean) => void;
  setShowFsmModal: (show: boolean) => void;
  handleAutoGenerateTestbench: () => void;
  setShowTestbenchModal: (show: boolean) => void;
  handleOpenHexEditor: (compId?: string) => void;
  setShowRv32iProgram: (show: boolean) => void;
  setShowOwnIsa: (show: boolean) => void;
  setShowRv32iDebug: (show: boolean) => void;
  handleOpenStatsModal: () => void;
  setShowSubcircuitModal: (show: boolean) => void;
  setShowDatasheetModal: (show: boolean) => void;
  /** The hidden file field that opens a project */
  fileInputRef: RefObject<HTMLInputElement | null>;
  handleExportJSON: () => void;
  handleExportPNG: () => void;
  handleExportSVG: () => void;
  handleUndo: () => void;
  handleRedo: () => void;
  setShowCommandPalette: (show: boolean) => void;
  setSnapToGrid: (snap: boolean) => void;
  toggleCadTheme: () => void;
  handleAddAnnotation: (type: 'frame' | 'note') => void;
  setIsSoundMuted: (muted: boolean) => void;
  handleLoadPreset: (presetId: string) => void;
  handleClearCanvas: () => void;
  setShowShortcutsModal: (show: boolean) => void;
}

// The web page's two-row top bar over the canvas. Row 1: run, step and the clock rate, the timing mode and noise, the
// status notes, then the analysis windows, the chips' programs, packaging and files. Row 2: undo/redo, search, the
// circuit warnings, then the grid, the theme, annotations, sound, reset/clear and the shortcuts. Everything it does is
// a simulator action; the desktop app shows the ribbon instead.
export function WebTopBar({ view, actions }: { view: WebTopBarView; actions: WebTopBarActions }) {
  const { cadTheme, isRunning, clockHz, clockCustomRequest, simSettings, fastFallback, fastOnEngine, clockLagNote, rv32iHaltNote, testbenchText, showWaveform, historyStack, redoStack, hasConflictError, hasOscillation, snapToGrid, isSoundMuted, soundRateMutedShown, selectedPresetId } = view;
  const { setIsRunning, handleSingleStep, setClockHz, changeSimSettings, setShowTruthTable, setShowSynthesizer, setShowWaveform, setHdlActiveTab, setShowHdlModal, setShowFsmModal, handleAutoGenerateTestbench, setShowTestbenchModal, handleOpenHexEditor, setShowRv32iProgram, setShowOwnIsa, setShowRv32iDebug, handleOpenStatsModal, setShowSubcircuitModal, setShowDatasheetModal, fileInputRef, handleExportJSON, handleExportPNG, handleExportSVG, handleUndo, handleRedo, setShowCommandPalette, setSnapToGrid, toggleCadTheme, handleAddAnnotation, setIsSoundMuted, handleLoadPreset, handleClearCanvas, setShowShortcutsModal } = actions;
  const { t: tRv32iProgram } = useTranslation(RV32I_PROGRAM_NAMESPACE);
  const { t: tOwnIsa } = useTranslation(OWN_ISA_NAMESPACE);
  const { t: tRv32iDebug } = useTranslation(RV32I_DEBUG_NAMESPACE);
  return (
    <>
            {/* Top Control Bar: Tier 1 - Simulation & Analysis Suite */}
      <div className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shadow-2xs transition-colors ${
        cadTheme === 'dark' ? 'bg-[#0F172A] border-slate-800' : 'bg-white border-slate-200'
      }`}>
        {/* Section 1: Core Simulation Engine Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setIsRunning(!isRunning)}
            className={`px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-xs transition-all focus:outline-none select-none ${
              isRunning
                ? 'bg-amber-500 hover:bg-amber-600 text-white active:scale-95'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95'
            }`}
          >
            {isRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            <span>{isRunning ? tc('sim.stop') : tc('sim.run')}</span>
          </button>

          <button
            onClick={handleSingleStep}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border shadow-2xs flex items-center gap-1.5 cursor-pointer transition-colors select-none ${
              cadTheme === 'dark'
                ? 'bg-slate-800 hover:bg-slate-700 text-blue-300 border-slate-700'
                : 'bg-slate-50 hover:bg-blue-50 text-blue-700 border-slate-200'
            }`}
            title={tc('toolbar.stepTip')}
          >
            <StepForward className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{tc('toolbar.step')}</span>
          </button>

          {/* Clock Frequency Segmented Control */}
          <div className={`flex items-center gap-1 p-0.5 rounded-xl border text-xs ${
            cadTheme === 'dark'
              ? 'bg-slate-800/90 border-slate-700 text-slate-300'
              : 'bg-slate-100/80 border-slate-200 text-slate-600'
          }`}>
            <span className="px-1.5 text-[11px] font-semibold flex items-center gap-1">
              <Activity className="w-3 h-3 text-blue-500" />
              <span className="hidden md:inline">{tc('toolbar.clock')}</span>
            </span>
            {CLOCK_BUTTON_RATES.map((hz) => (
              <button
                key={hz}
                onClick={() => setClockHz(hz)}
                className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer transition-colors outline-none focus:outline-none focus:ring-0 focus-visible:outline-none select-none ${
                  clockHz === hz
                    ? cadTheme === 'dark'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white text-blue-700 shadow-xs'
                    : cadTheme === 'dark'
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {formatHz(hz, true)}
              </button>
            ))}
            <ClockRateSelect
              clockHz={clockHz}
              setClockHz={setClockHz}
              dataName="data-web-clock-more"
              editRequest={clockCustomRequest}
              classFor={(active) =>
                `px-1.5 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer outline-none focus:outline-none focus:ring-0 border-0 ${
                  active
                    ? cadTheme === 'dark'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white text-blue-700 shadow-xs'
                    : cadTheme === 'dark'
                    ? 'bg-transparent text-slate-400 hover:text-slate-100'
                    : 'bg-transparent text-slate-500 hover:text-slate-800'
                }`
              }
            />
          </div>

          {/* Timing mode and delay noise (Aşama 7g-3), saved with the project */}
          <div className={`flex items-center gap-1 p-0.5 rounded-xl border text-xs ${
            cadTheme === 'dark'
              ? 'bg-slate-800/90 border-slate-700 text-slate-300'
              : 'bg-slate-100/80 border-slate-200 text-slate-600'
          }`}>
            <span className="px-1.5 text-[11px] font-semibold flex items-center gap-1">
              <Timer className="w-3 h-3 text-blue-500" />
              <span className="hidden md:inline">{tc('toolbar.timing')}</span>
            </span>
            {(['unit', 'timed', 'fast'] as const).map((mode) => (
              <button
                key={mode}
                data-web-timing={mode}
                onClick={() => changeSimSettings({ timing: mode })}
                title={tc(TIMING_KEYS[mode].menuTip)}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors outline-none focus:outline-none focus:ring-0 focus-visible:outline-none select-none ${
                  simSettings.timing === mode
                    ? cadTheme === 'dark'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white text-blue-700 shadow-xs'
                    : cadTheme === 'dark'
                    ? 'text-slate-400 hover:text-slate-100'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tc(TIMING_KEYS[mode].status)}
              </button>
            ))}
            <button
              data-web-noise
              disabled={simSettings.timing !== 'timed'}
              aria-pressed={simSettings.noise}
              onClick={() => changeSimSettings({ noise: !simSettings.noise })}
              title={tc('menu.delayNoiseTip')}
              className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-colors outline-none focus:outline-none focus:ring-0 focus-visible:outline-none select-none ${
                simSettings.timing !== 'timed'
                  ? 'text-slate-400 opacity-50 cursor-not-allowed'
                  : simSettings.noise
                  ? cadTheme === 'dark'
                    ? 'bg-blue-600 text-white shadow-xs cursor-pointer'
                    : 'bg-white text-blue-700 shadow-xs cursor-pointer'
                  : cadTheme === 'dark'
                  ? 'text-slate-400 hover:text-slate-100 cursor-pointer'
                  : 'text-slate-500 hover:text-slate-800 cursor-pointer'
              }`}
            >
              {tc('toolbar.noise')}
            </button>
            {simSettings.timing === 'fast' && fastFallback && (
              <span
                data-web-fast-fallback
                title={tc('status.fastFallbackTip')}
                className={`px-1.5 text-[11px] font-semibold cursor-help ${cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'}`}
              >
                {tc('status.fastFallback')}
              </span>
            )}
            {simSettings.timing === 'fast' && !fastFallback && fastOnEngine && (
              <span
                data-web-fast-engine
                title={tc('status.fastEngineTip')}
                className={`px-1.5 text-[11px] font-semibold cursor-help ${cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'}`}
              >
                {tc('status.fastEngine')}
              </span>
            )}
            {clockLagNote && (
              <span
                data-web-clock-lag
                title={clockLagNote.tip}
                className={`px-1.5 text-[11px] font-semibold cursor-help ${cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'}`}
              >
                {clockLagNote.text}
              </span>
            )}
            {rv32iHaltNote && (
              <span
                data-web-rv32i-halt
                title={rv32iHaltNote.tip}
                className={`px-1.5 text-[11px] font-semibold cursor-help ${
                  rv32iHaltNote.ok ? (cadTheme === 'dark' ? 'text-emerald-400' : 'text-emerald-600') : cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'
                }`}
              >
                {rv32iHaltNote.text}
              </span>
            )}
          </div>
        </div>

        {/* Section 2: Analysis & Engineering Suite */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 hidden xl:inline-block mr-1">
            {tc('toolbar.analysisSuite')}
          </span>

          {/* Truth Table */}
          <button
            onClick={() => setShowTruthTable(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-indigo-950/60 hover:bg-indigo-900/80 text-indigo-300 border-indigo-800/60'
                : 'bg-indigo-50/80 hover:bg-indigo-100 text-indigo-700 border-indigo-200/80'
            }`}
            title={tc('toolbar.truthTableTip')}
          >
            <Table className="w-3.5 h-3.5 text-indigo-400" />
            <span className="hidden sm:inline">{tc('toolbar.truthTable')}</span>
            <span className="sm:hidden">{tc('webbar.tableShort')}</span>
          </button>

          {/* Boolean Logic Synthesizer */}
          <button
            onClick={() => setShowSynthesizer(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-amber-950/60 hover:bg-amber-900/80 text-amber-300 border-amber-800/60'
                : 'bg-amber-50/80 hover:bg-amber-100 text-amber-800 border-amber-200/80'
            }`}
            title={tc('toolbar.synthTip')}
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden sm:inline">{tc('toolbar.synth')}</span>
            <span className="sm:hidden">{tc('webbar.synthShort')}</span>
          </button>

          {/* Scope / Waveform */}
          <button
            onClick={() => setShowWaveform((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              showWaveform
                ? 'bg-slate-900 text-cyan-300 border-slate-700'
                : cadTheme === 'dark'
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
            }`}
            title={tc('toolbar.scopeTip')}
          >
            <Activity className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden sm:inline">{tc('toolbar.scope')}</span>
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
          </button>

          {/* HDL & FPGA */}
          <button
            onClick={() => {
              setHdlActiveTab('verilog');
              setShowHdlModal(true);
            }}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-300 border-emerald-800/60'
                : 'bg-emerald-50/80 hover:bg-emerald-100 text-emerald-800 border-emerald-200/80'
            }`}
            title={tc('toolbar.hdlTip')}
          >
            <FileCode className="w-3.5 h-3.5 text-emerald-400" />
            <span className="hidden lg:inline">HDL & FPGA</span>
            <span className="lg:hidden">HDL</span>
          </button>

          {/* FSM Designer */}
          <button
            onClick={() => setShowFsmModal(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-pink-950/60 hover:bg-pink-900/80 text-pink-300 border-pink-800/60'
                : 'bg-pink-50/80 hover:bg-pink-100 text-pink-700 border-pink-200/80'
            }`}
            title={tc('toolbar.fsmTip')}
          >
            <Workflow className="w-3.5 h-3.5 text-pink-400" />
            <span className="hidden md:inline">{tc('toolbar.fsm')}</span>
            <span className="md:hidden">FSM</span>
          </button>

          {/* Testbench */}
          <button
            onClick={() => {
              if (!testbenchText) handleAutoGenerateTestbench();
              setShowTestbenchModal(true);
            }}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-violet-950/60 hover:bg-violet-900/80 text-violet-300 border-violet-800/60'
                : 'bg-violet-50/80 hover:bg-violet-100 text-violet-700 border-violet-200/80'
            }`}
            title={tc('toolbar.testbenchTip')}
          >
            <FlaskConical className="w-3.5 h-3.5 text-violet-400" />
            <span className="hidden md:inline">Testbench</span>
          </button>

          {/* Hex Memory Matrix */}
          <button
            onClick={() => handleOpenHexEditor()}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-sky-950/60 hover:bg-sky-900/80 text-sky-300 border-sky-800/60'
                : 'bg-sky-50/80 hover:bg-sky-100 text-sky-800 border-sky-200/80'
            }`}
            title={tc('toolbar.hexTip')}
          >
            <Binary className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden md:inline">{tc('toolbar.hex')}</span>
          </button>

          {/* The RV32I template's C / C++ program window: edit, load an ELF (C-4b; the desktop menu has it under Tools) */}
          <button
            data-rv32i-program-open-web
            onClick={() => setShowRv32iProgram(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60'
                : 'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80'
            }`}
            title={tRv32iProgram('menu')}
          >
            <Code2 className="w-3.5 h-3.5 text-blue-400" />
            <span className="hidden md:inline">C / C++</span>
          </button>
          {/* The own-processor program window (v2.0 B) */}
          <button
            data-own-isa-open-web
            onClick={() => setShowOwnIsa(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-violet-950/60 hover:bg-violet-900/80 text-violet-300 border-violet-800/60'
                : 'bg-violet-50/80 hover:bg-violet-100 text-violet-700 border-violet-200/80'
            }`}
            title={tOwnIsa('menu')}
          >
            <Cpu className="w-3.5 h-3.5 text-violet-400" />
            <span className="hidden md:inline">ISA</span>
          </button>
          {/* The RV32I debugger (C-5) */}
          <button
            data-rv32i-debug-open-web
            onClick={() => setShowRv32iDebug(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60'
                : 'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80'
            }`}
            title={tRv32iDebug('menu')}
          >
            <Bug className="w-3.5 h-3.5 text-blue-400" />
          </button>

          {/* Circuit Statistics & CMOS Transistor Report */}
          <button
            onClick={handleOpenStatsModal}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60'
                : 'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80'
            }`}
            title={tc('toolbar.statsTip')}
          >
            <BarChart3 className="w-3.5 h-3.5 text-blue-400" />
            <span className="hidden xl:inline">{tc('toolbar.stats')}</span>
            <span className="xl:hidden">{tc('webbar.statsShort')}</span>
          </button>
        </div>

        {/* Section 3: Subcircuits, Datasheets & Persistence */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            onClick={() => setShowSubcircuitModal(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-blue-950/70 hover:bg-blue-900/90 text-blue-300 border-blue-800/60'
                : 'bg-gradient-to-r from-blue-50 to-indigo-50 hover:from-blue-100 hover:to-indigo-100 text-blue-800 border-blue-200'
            }`}
            title={tc('toolbar.packTip')}
          >
            <Package className="w-3.5 h-3.5 text-blue-400" />
            <span className="hidden sm:inline">{tc('toolbar.pack')}</span>
          </button>

          <button
            onClick={() => setShowDatasheetModal(true)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
            }`}
            title={tc('toolbar.datasheetsTip')}
          >
            <FileText className="w-3.5 h-3.5 text-indigo-400" />
            <span className="hidden sm:inline">Datasheets</span>
          </button>

          {/* Save / Load / Export cluster */}
          <div className={`flex items-center gap-0.5 p-1 rounded-xl border shadow-2xs ${
            cadTheme === 'dark' ? 'bg-slate-800/90 border-slate-700' : 'bg-slate-100/90 border-slate-200'
          }`}>
            <button
              onClick={handleExportJSON}
              className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'text-slate-300 hover:text-white hover:bg-slate-700' : 'text-slate-700 hover:text-blue-700 hover:bg-white'
              }`}
              title={tc('webbar.saveJsonTip')}
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{tc('webbar.save')}</span>
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'text-slate-300 hover:text-white hover:bg-slate-700' : 'text-slate-700 hover:text-blue-700 hover:bg-white'
              }`}
              title={tc('webbar.loadJsonTip')}
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{tc('webbar.load')}</span>
            </button>
            <button
              onClick={handleExportPNG}
              className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'text-slate-300 hover:text-emerald-400 hover:bg-slate-700' : 'text-slate-700 hover:text-emerald-700 hover:bg-white'
              }`}
              title={tc('webbar.pngTip')}
            >
              <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden md:inline">PNG</span>
            </button>
            <button
              onClick={handleExportSVG}
              className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'text-slate-300 hover:text-indigo-400 hover:bg-slate-700' : 'text-slate-700 hover:text-indigo-700 hover:bg-white'
              }`}
              title={tc('webbar.svgTip')}
            >
              <Download className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden md:inline">SVG</span>
            </button>
          </div>
        </div>
      </div>

      {/* Top Control Bar: Tier 2 - Canvas Tools & Editing Operations (Strict non-jumping stable row) */}
      <div className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2.5 text-xs transition-colors ${
        cadTheme === 'dark' ? 'bg-[#090D16] border-slate-800 text-slate-300' : 'bg-slate-50/95 border-slate-200 text-slate-700'
      }`}>
        {/* Left: History & Search */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Undo / Redo */}
          <div className={`flex items-center gap-0.5 p-0.5 rounded-xl border shadow-2xs ${
            cadTheme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
          }`}>
            <button
              onClick={handleUndo}
              disabled={historyStack.length === 0}
              className={`p-1.5 sm:px-2 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors select-none ${
                historyStack.length > 0
                  ? cadTheme === 'dark'
                    ? 'text-slate-200 hover:text-blue-400 hover:bg-slate-700 cursor-pointer'
                    : 'text-slate-700 hover:text-blue-700 hover:bg-slate-100 cursor-pointer'
                  : 'text-slate-400 opacity-40 cursor-not-allowed'
              }`}
              title={tc('webbar.undoTip')}
            >
              <Undo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tc('webbar.undo')}</span>
            </button>
            <button
              onClick={handleRedo}
              disabled={redoStack.length === 0}
              className={`p-1.5 sm:px-2 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors select-none ${
                redoStack.length > 0
                  ? cadTheme === 'dark'
                    ? 'text-slate-200 hover:text-blue-400 hover:bg-slate-700 cursor-pointer'
                    : 'text-slate-700 hover:text-blue-700 hover:bg-slate-100 cursor-pointer'
                  : 'text-slate-400 opacity-40 cursor-not-allowed'
              }`}
              title={tc('webbar.redoTip')}
            >
              <Redo2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tc('webbar.redo')}</span>
            </button>
          </div>

          {/* Spotlight / Command Palette */}
          <button
            onClick={() => setShowCommandPalette(true)}
            className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-medium flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs border border-slate-700"
            title={tc('webbar.searchTip')}
          >
            <Search className="w-3.5 h-3.5 text-blue-400" />
            <span>{tc('webbar.search')}</span>
            <kbd className="hidden sm:inline-block px-1.5 py-0.2 bg-slate-800 border border-slate-700 rounded text-[10px] font-mono text-slate-300">Ctrl+K</kbd>
          </button>

          {/* Contention Alert */}
          {hasConflictError && (
            <div className="px-2.5 py-1 bg-rose-500/10 text-rose-400 border border-rose-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 animate-pulse shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
              <span>{tc('webbar.shortCircuit')}</span>
            </div>
          )}

          {/* Oscillation Alert */}
          {hasOscillation && (
            <div
              className="px-2.5 py-1 bg-rose-500/10 text-rose-400 border border-rose-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 animate-pulse shadow-2xs"
              title={tc('webbar.oscillationTip')}
            >
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
              <span>{tc('webbar.oscillation')}</span>
            </div>
          )}
        </div>

        {/* Center/Right: Canvas Display, Routing & Step 5 Theme Toggle */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Snap to Grid */}
          <button
            onClick={() => setSnapToGrid(!snapToGrid)}
            className={`px-2.5 py-1 rounded-xl font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
              snapToGrid
                ? cadTheme === 'dark'
                  ? 'bg-indigo-950/60 text-indigo-300 border-indigo-800/60'
                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                : cadTheme === 'dark'
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-400 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-500 border-slate-200'
            }`}
            title={tc('webbar.snapTip')}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>{snapToGrid ? tc('webbar.snapOn') : tc('webbar.snapOff')}</span>
          </button>

          {/* Step 5: CAD Engineering Theme Toggle (Açık vs Koyu CAD / Neon Hatlar) */}
          <button
            onClick={toggleCadTheme}
            className={`px-2.5 py-1 rounded-xl font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs select-none ${
              cadTheme === 'dark'
                ? 'bg-amber-400/10 text-amber-300 border-amber-400/30 hover:bg-amber-400/20'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
            }`}
            title={tc('webbar.themeTip')}
          >
            {cadTheme === 'dark' ? <Moon className="w-3.5 h-3.5 text-amber-300" /> : <Sun className="w-3.5 h-3.5 text-amber-500" />}
            <span>{cadTheme === 'dark' ? tc('webbar.darkCad') : tc('webbar.lightCad')}</span>
          </button>

          {/* Annotation Buttons */}
          <div className={`flex items-center gap-0.5 p-0.5 rounded-xl border shadow-2xs ${
            cadTheme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
          }`}>
            <button
              onClick={() => handleAddAnnotation('frame')}
              className={`px-2 py-1 rounded-lg font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'text-slate-300 hover:text-blue-400 hover:bg-slate-700' : 'text-slate-700 hover:text-blue-700 hover:bg-blue-50'
              }`}
              title={tc('palette.addFrame')}
            >
              <Square className="w-3.5 h-3.5 text-blue-500" />
              <span className="hidden sm:inline">{tc('webbar.frame')}</span>
            </button>
            <button
              onClick={() => handleAddAnnotation('note')}
              className={`px-2 py-1 rounded-lg font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'text-slate-300 hover:text-amber-400 hover:bg-slate-700' : 'text-slate-700 hover:text-amber-700 hover:bg-amber-50'
              }`}
              title={tc('palette.addNote')}
            >
              <StickyNote className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">{tc('webbar.note')}</span>
            </button>
          </div>

          {/* Audio Mute/Unmute */}
          <button
            onClick={() => setIsSoundMuted(!isSoundMuted)}
            className={`p-1.5 sm:px-2.5 sm:py-1 rounded-xl font-semibold border flex items-center gap-1 cursor-pointer transition-colors shadow-2xs ${
              isSoundMuted
                ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                : cadTheme === 'dark'
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
            }`}
            data-web-sound
            title={`${isSoundMuted ? tc('webbar.unmute') : tc('webbar.mute')}\n${tc('menu.soundRateNote', { hz: formatHz(SOUND_MAX_HZ) })}`}
          >
            {isSoundMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5 text-blue-500" />}
            <span className="hidden sm:inline">{isSoundMuted ? tc('webbar.muted') : tc('webbar.sound')}</span>
            {soundRateMutedShown && !isSoundMuted && (
              <span data-web-sound-rate className={`text-[10px] font-semibold ${cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'}`}>
                {tc('webbar.soundRateMuted', { hz: formatHz(SOUND_MAX_HZ) })}
              </span>
            )}
          </button>

          {/* Reset Canvas / Load Preset */}
          <button
            onClick={() => {
              if (selectedPresetId) handleLoadPreset(selectedPresetId);
              else handleClearCanvas();
            }}
            className={`px-2 py-1 rounded-xl font-semibold border flex items-center gap-1 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
            }`}
            title={tc('webbar.resetTip')}
          >
            <RotateCcw className="w-3 h-3 text-slate-400" />
            <span className="hidden sm:inline">{tc('webbar.reset')}</span>
          </button>

          {/* Clear Canvas */}
          <button
            onClick={handleClearCanvas}
            className={`px-2 py-1 rounded-xl font-semibold border flex items-center gap-1 cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-300 border-slate-700 hover:border-rose-800'
                : 'bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border-slate-200 hover:border-rose-200'
            }`}
            title={tc('webbar.clearTip')}
          >
            <span>{tc('webbar.clear')}</span>
          </button>

          {/* Shortcuts Guide */}
          <button
            onClick={() => setShowShortcutsModal(true)}
            className={`p-1.5 rounded-xl border flex items-center justify-center cursor-pointer transition-colors shadow-2xs ${
              cadTheme === 'dark'
                ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
            }`}
            title={tc('webbar.shortcutsTip')}
          >
            <Keyboard className="w-3.5 h-3.5 text-indigo-400" />
          </button>
        </div>
      </div>
    </>
  );
}
