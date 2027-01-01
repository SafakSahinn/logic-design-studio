// The desktop ribbon under the menu bar: file actions, undo / redo, the run controls and clock rate, exports and the
// analysis tools. A memoized component of its own: a running clock re-renders the simulator every batch, and drawing
// the ribbon each time (about sixty elements, a translation per label) cost over half a millisecond of every batch.
// Its actions go through a ref, so the buttons always call the simulator's current handlers.
import { Fragment, memo, type RefObject } from 'react';
import {
  Activity,
  Download,
  FilePlus,
  FolderOpen,
  Image as ImageIcon,
  Moon,
  Pause,
  Play,
  Redo2,
  Save,
  StepForward,
  Sun,
  Trash2,
  Undo2,
} from 'lucide-react';
import { CLOCK_BUTTON_RATES, formatHz } from '../parts/clock/model';
import { tc } from './canvasText';
import { ClockRateSelect } from './ClockRateSelect';
import { usePreference } from '../preferences/store';
import { RIBBON_TOOLS, RIBBON_TOOL_BASE, RIBBON_TOOL_GROUPS, type RibbonToolGroup } from './ribbonTools';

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
  openRv32iProgram: () => void;
  openOwnIsa: () => void;
  openRv32iDebug: () => void;
  openTerminal: () => void;
  openMediaConvert: () => void;
  openFpga: () => void;
  openPresets: () => void;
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
  const hidden = usePreference('ribbonHidden');
  const shownTools = RIBBON_TOOLS.filter((tool) => !hidden.includes(tool.id));
  const divider = (key: string) => <div key={key} className={`w-[1px] h-4 mx-0.5 shrink-0 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />;
  // One group's buttons; a divider opens a run of divider-marked tools (the library's helpers) after other buttons
  const renderGroup = (group: RibbonToolGroup) =>
    shownTools
      .filter((tool) => tool.group === group)
      .map((tool, i, list) => {
        const Icon = tool.icon;
        return (
          <Fragment key={tool.id}>
            {tool.divider && i > 0 && !list[i - 1].divider && divider(`${tool.id}-divider`)}
            <button
              data-ribbon-tool={tool.id}
              onClick={() => actions.current[tool.action]()}
              className={`${tool.base ?? RIBBON_TOOL_BASE} ${tool.colors(isDark, tool.id === 'scope' && showWaveform)}`}
              title={tc(tool.tipKey)}
            >
              <Icon className={tool.iconClass} />
              <span>{tc(tool.labelKey)}</span>
              {tool.pulse && <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />}
            </button>
          </Fragment>
        );
      });
  const shownGroups = RIBBON_TOOL_GROUPS.filter((group) => shownTools.some((tool) => tool.group === group));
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

      {/* Tier 2: the tools the ribbonHidden preference does not hide, in one row that wraps onto more lines when it
          does not fit: the analysis and processor groups from the left, the library group on the right */}
      {shownTools.length > 0 && (
        <div data-ribbon-tools className={`min-h-9 py-[5px] border-b flex flex-wrap items-center gap-x-1 gap-y-1 2xl:gap-x-1.5 px-3 text-xs ${
          isDark ? 'bg-[#090E1A] border-slate-800' : 'bg-slate-50 border-slate-200'
        }`}>
          {shownGroups[0] === 'analysis' && (
            <span className="hidden 2xl:inline text-[10px] whitespace-nowrap uppercase font-bold tracking-wider text-slate-400 mr-1">
              {tc('toolbar.analysisSuite')}
            </span>
          )}
          {shownGroups.map((group, i) => (
            <Fragment key={group}>
              {group === 'library' ? (
                // The library tools stay together at the right end of the line they fit on
                <div data-ribbon-group={group} className="ml-auto flex items-center gap-1 2xl:gap-1.5 shrink-0">
                  {renderGroup(group)}
                </div>
              ) : (
                <>
                  {i > 0 && divider(`${group}-divider`)}
                  {renderGroup(group)}
                </>
              )}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
});
