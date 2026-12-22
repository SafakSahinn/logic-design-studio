// The desktop component library (left toolbox): presets, the part groups and the user's ICs. A memoized component of
// its own: a running clock re-renders the canvas every frame, and drawing the whole library each time (hundreds of
// rows, a translation per row) cost about a millisecond of every frame. Its actions go through a ref, so the rows
// always call the simulator's current handlers.
import { memo, type RefObject } from 'react';
import { ChevronDown, ChevronUp, Search, Shapes, Zap } from 'lucide-react';
import { partToolboxName } from '../parts';
import type { ComponentType, CustomSubcircuit } from '../types/circuit';
import { CIRCUIT_PRESETS } from '../utils/circuitEngine';
import { tc } from './canvasText';
import { ToolboxIcon } from './icons/toolboxIcons';

/** What the library's rows do (the simulator's current handlers) */
export interface DesktopToolboxActions {
  setSearch: (text: string) => void;
  toggleCategory: (id: string) => void;
  openPresets: () => void;
  loadPreset: (id: string) => void;
  addPart: (type: ComponentType) => void;
  addSubcircuit: (sub: CustomSubcircuit) => void;
  editAppearance: (id: string) => void;
}

export interface DesktopLeftToolboxProps {
  isDark: boolean;
  /** The UI language: a new one draws the library again */
  lang: string;
  search: string;
  categoryOpen: Record<string, boolean>;
  groups: readonly { id: string; title: string; types: ComponentType[] }[];
  subcircuits: readonly CustomSubcircuit[];
  actions: RefObject<DesktopToolboxActions>;
}

export const DesktopLeftToolbox = memo(function DesktopLeftToolbox({ isDark, search, categoryOpen, groups, subcircuits, actions }: DesktopLeftToolboxProps) {
  const q = search.trim().toLowerCase();
  return (
    <div className={`w-64 h-full border-r flex flex-col shrink-0 select-none overflow-hidden text-xs transition-colors ${
      isDark ? 'bg-[#0B0F19] border-slate-800 text-slate-200' : 'bg-slate-50 border-slate-200 text-slate-800'
    }`}>
      {/* Header & Search */}
      <div className={`p-2.5 border-b space-y-2 ${isDark ? 'border-slate-800 bg-[#0B0F19]' : 'border-slate-200 bg-white'}`}>
        <div className="flex items-center justify-between font-bold uppercase tracking-wider text-[11px]">
          <span className={isDark ? 'text-slate-400' : 'text-slate-600'}>{tc('side.library')}</span>
          <span className={`font-mono px-1.5 py-0.2 rounded text-[9px] ${isDark ? 'bg-blue-950 text-blue-400' : 'bg-blue-100 text-blue-700'}`}>
            CAD
          </span>
        </div>
        <div className="relative">
          <Search className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
          <input
            type="text"
            placeholder={tc('side.searchPlaceholder')}
            value={search}
            onChange={(e) => actions.current.setSearch(e.target.value)}
            className={`w-full pl-8 pr-2.5 py-1 rounded-lg text-xs outline-none transition-colors border ${
              isDark
                ? 'bg-slate-900 border-slate-800 text-slate-200 placeholder-slate-500 focus:border-blue-500'
                : 'bg-slate-50 border-slate-200 text-slate-800 placeholder-slate-400 focus:bg-white focus:border-blue-500'
            }`}
          />
        </div>
      </div>

      {/* Scrollable Categories List */}
      <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
        {/* Circuit Presets (Hazır Devreler) Collapsible Section */}
        <div
          className={`rounded-xl overflow-hidden border transition-colors ${
            isDark
              ? 'border-amber-900/60 bg-amber-950/20'
              : 'border-amber-200/90 bg-amber-50/40 shadow-2xs'
          }`}
        >
          <button
            onClick={() => actions.current.toggleCategory('presets')}
            className={`w-full px-2.5 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
              isDark
                ? 'hover:bg-amber-900/40 text-amber-300 font-semibold'
                : 'hover:bg-amber-100/70 text-amber-900 font-bold'
            }`}
          >
            <div className="flex items-center gap-2">
              <span className="text-sm">⚡</span>
              <span className="text-xs">{tc('side.presets')}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className={`text-[9.5px] font-mono px-1.5 py-0.2 rounded-full font-bold ${
                isDark ? 'bg-amber-900/60 text-amber-300' : 'bg-amber-200 text-amber-900'
              }`}>
                {CIRCUIT_PRESETS.length}
              </span>
              {categoryOpen['presets'] ? (
                <ChevronUp className="w-3.5 h-3.5 text-amber-500" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-amber-500" />
              )}
            </div>
          </button>

          {categoryOpen['presets'] && (
            <div className={`p-1 space-y-1 border-t ${
              isDark ? 'border-amber-900/40 bg-slate-950/40' : 'border-amber-100 bg-white'
            }`}>
              {/* Button to open full modal */}
              <button
                onClick={() => actions.current.openPresets()}
                className={`w-full py-1 px-2 rounded-lg text-center font-bold text-[11px] transition-colors border flex items-center justify-center gap-1.5 cursor-pointer ${
                  isDark
                    ? 'bg-amber-600/20 hover:bg-amber-600/30 border-amber-700/60 text-amber-300'
                    : 'bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-900'
                }`}
              >
                <Zap className="w-3 h-3 fill-amber-500 text-amber-500" />
                <span>{tc('side.allPresets')}</span>
              </button>

              {/* Quick presets list */}
              <div className="space-y-0.5 max-h-48 overflow-y-auto pr-0.5">
                {CIRCUIT_PRESETS.map((preset) => (
                  <div
                    key={preset.id}
                    onClick={() => actions.current.loadPreset(preset.id)}
                    className={`px-2 py-1 rounded-lg border transition-all cursor-pointer flex items-center justify-between text-xs ${
                      isDark
                        ? 'border-transparent hover:bg-amber-600/20 hover:text-amber-200 text-slate-300'
                        : 'border-transparent hover:bg-amber-50 hover:text-amber-900 text-slate-700'
                    }`}
                    title={preset.description}
                  >
                    <span className="truncate font-medium">{preset.name}</span>
                    <span className={`text-[9px] font-mono shrink-0 px-1 rounded ${
                      isDark ? 'bg-slate-800 text-slate-400' : 'bg-slate-100 text-slate-500'
                    }`}>
                      {tc('side.presetParts', { parts: preset.components.length })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Built-in Categories */}
        {groups.map((group) => {
          const isOpen = categoryOpen[group.id] || !!q;
          const filteredTypes = group.types.filter((t) => {
            if (!q) return true;
            const meta = partToolboxName(t);
            const label = meta?.label || t;
            const badge = meta?.badge || '';
            return (
              t.toLowerCase().includes(q) ||
              label.toLowerCase().includes(q) ||
              badge.toLowerCase().includes(q)
            );
          });

          if (q && filteredTypes.length === 0) return null;

          return (
            <div
              key={group.id}
              className={`rounded-xl overflow-hidden border transition-colors ${
                isDark
                  ? 'border-slate-800/80 bg-slate-900/40'
                  : 'border-slate-200/90 bg-white shadow-2xs'
              }`}
            >
              <button
                onClick={() => actions.current.toggleCategory(group.id)}
                className={`w-full px-2.5 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                  isDark
                    ? 'hover:bg-slate-800/70 text-slate-300 font-semibold'
                    : 'hover:bg-slate-100 text-slate-800 font-bold'
                }`}
              >
                <div className="flex items-center gap-2">
                  <ToolboxIcon id={group.id} className="w-4 h-4 shrink-0" />
                  <span className="text-xs">{group.title}</span>
                </div>
                {isOpen ? <ChevronUp className="w-3.5 h-3.5 text-slate-400" /> : <ChevronDown className="w-3.5 h-3.5 text-slate-400" />}
              </button>

              {isOpen && (
                <div className={`p-1 space-y-0.5 border-t ${
                  isDark ? 'border-slate-800/60 bg-slate-950/30' : 'border-slate-100 bg-slate-50/60'
                }`}>
                  {filteredTypes.map((type) => {
                    const meta = partToolboxName(type) || { label: type };
                    return (
                      <div
                        key={type}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/logic-component', type);
                        }}
                        onClick={() => actions.current.addPart(type)}
                        className={`px-2 py-1 rounded-lg border transition-all cursor-pointer flex items-center justify-between group text-xs ${
                          isDark
                            ? 'border-transparent hover:bg-blue-600/20 hover:text-blue-300 hover:border-blue-500/30 text-slate-300'
                            : 'border-transparent hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 text-slate-700'
                        }`}
                        title={tc('side.dragTip')}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <span className={`w-1.5 h-1.5 rounded-full shrink-0 group-hover:scale-125 transition-transform ${
                            isDark ? 'bg-blue-400' : 'bg-blue-600'
                          }`} />
                          <span className="font-medium truncate group-hover:font-semibold">
                            {meta.label}
                          </span>
                        </div>
                        {meta.badge && (
                          <span className={`text-[9.5px] font-mono px-1.5 py-0.2 rounded shrink-0 transition-colors ${
                            isDark
                              ? 'bg-slate-800 text-slate-400 group-hover:bg-blue-900/80 group-hover:text-blue-200'
                              : 'bg-slate-100 text-slate-500 group-hover:bg-blue-100 group-hover:text-blue-700'
                          }`}>
                            {meta.badge}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        {/* Custom Subcircuits (User ICs) */}
        {subcircuits.length > 0 && (
          <div className={`rounded-xl overflow-hidden border transition-colors ${
            isDark ? 'border-purple-900/50 bg-purple-950/20' : 'border-purple-200 bg-purple-50/50 shadow-2xs'
          }`}>
            <button
              onClick={() => actions.current.toggleCategory('subcircuits')}
              className={`w-full px-2.5 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                isDark ? 'hover:bg-purple-900/30 text-purple-300' : 'hover:bg-purple-100/60 text-purple-900 font-bold'
              }`}
            >
              <div className="flex items-center gap-2">
                <ToolboxIcon id="subcircuits" className="w-4 h-4 shrink-0" />
                <span>{tc('side.myIcs')}</span>
              </div>
              {categoryOpen['subcircuits'] ? (
                <ChevronUp className="w-3.5 h-3.5 text-purple-400" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-purple-400" />
              )}
            </button>

            {categoryOpen['subcircuits'] && (
              <div className={`p-1 space-y-0.5 border-t ${
                isDark ? 'border-purple-900/40 bg-slate-950/40' : 'border-purple-100 bg-white'
              }`}>
                {subcircuits.map((sub) => (
                  <div
                    key={sub.id}
                    onClick={() => actions.current.addSubcircuit(sub)}
                    className={`px-2 py-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-between text-xs ${
                      isDark ? 'hover:bg-purple-600/30 text-slate-300 hover:text-purple-200' : 'hover:bg-purple-100 text-purple-900'
                    }`}
                    title={sub.description}
                  >
                    <span className="font-medium truncate">{sub.name}</span>
                    <span className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          actions.current.editAppearance(sub.id);
                        }}
                        className={`p-0.5 rounded cursor-pointer ${isDark ? 'text-purple-300 hover:bg-purple-800/60' : 'text-purple-700 hover:bg-purple-200'}`}
                        title={tc('side.editAppearance')}
                        data-appear-edit={sub.id}
                      >
                        <Shapes className="w-3 h-3" />
                      </button>
                      <span className="text-[10px] font-mono px-1.5 py-0.2 bg-purple-600 text-white rounded font-bold">
                        {sub.chipCode || 'IC'}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
});
