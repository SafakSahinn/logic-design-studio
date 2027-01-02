import { useRef, useState, type MouseEvent } from 'react';
import { ChevronLeft, ChevronRight, Layers, Plus, Search, Shapes, Trash2, X } from 'lucide-react';
import { tc } from '../canvasText';
import { partToolboxName } from '../../parts';
import { COMPONENT_CATALOG } from '../../utils/componentModel';
import type { ComponentCategory, ComponentType, CustomSubcircuit } from '../../types/circuit';
import type { CircuitSheet } from '../CircuitSimulator';

/** Short toolbox name of a part type: the part's own texts */
const compactNameOf = (type: string): { label: string; badge?: string } | undefined => partToolboxName(type);

// The web page's part palette over the canvas: category tabs and a search over the parts, then one scrolling row of part buttons (in the custom category: the other sheets and the library's ICs, each placeable as a chip, and the packager)
export function PaletteBar({ cadTheme, activeCategory, setActiveCategory, customSubcircuits, sheets, activeSheetId, handleAddComponent, handleAddSubcircuit, handleAddSheetAsSubcircuit, handleDeleteSubcircuit, setAppearanceEditDefId, onOpenPackager }: {
  cadTheme: 'light' | 'dark';
  activeCategory: ComponentCategory;
  setActiveCategory: (category: ComponentCategory) => void;
  customSubcircuits: CustomSubcircuit[];
  sheets: CircuitSheet[];
  activeSheetId: string;
  handleAddComponent: (type: ComponentType) => void;
  handleAddSubcircuit: (subDef: CustomSubcircuit) => void;
  handleAddSheetAsSubcircuit: (sheet: CircuitSheet) => void;
  handleDeleteSubcircuit: (subId: string, e: MouseEvent) => void;
  setAppearanceEditDefId: (defId: string) => void;
  onOpenPackager: () => void;
}) {
  const [paletteSearch, setPaletteSearch] = useState<string>('');

  // Palette horizontal scroll track ref & helper (Fixed non-jumping toolbar)
  const paletteScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollPalette = (direction: 'left' | 'right') => {
    if (paletteScrollRef.current) {
      paletteScrollRef.current.scrollBy({
        left: direction === 'left' ? -240 : 240,
        behavior: 'smooth',
      });
    }
  };

  return (
    <div className={`px-4 py-2 border-b flex flex-col gap-1.5 select-none transition-colors ${
      cadTheme === 'dark' ? 'bg-[#0F172A] border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
    }`}>
      {/* Top row: Category Selector Tabs & Quick Search */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 shrink-0 mr-1">
            <Plus className="w-3.5 h-3.5 text-blue-500" /> {tc('webbar.parts')}
          </span>

          {/* Category tabs */}
          {!paletteSearch.trim() && (
            <div className={`flex items-center gap-1 p-0.5 rounded-xl border text-xs shrink-0 ${
              cadTheme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-100 border-slate-200'
            }`}>
              {[
                { id: 'gates' as const, label: tc('webcat.gates') },
                { id: 'inputs' as const, label: tc('webcat.inputs') },
                { id: 'outputs' as const, label: tc('webcat.outputs') },
                { id: 'combinational' as const, label: tc('webcat.combinational') },
                { id: 'arithmetic' as const, label: tc('webcat.arithmetic') },
                { id: 'sequential' as const, label: tc('webcat.sequential') },
                { id: 'ttl' as const, label: tc('webcat.ttl') },
                { id: 'custom' as const, label: tc('webcat.custom', { ics: customSubcircuits.length }) },
              ].map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer focus:outline-none select-none whitespace-nowrap ${
                    activeCategory === cat.id
                      ? cadTheme === 'dark'
                        ? 'bg-blue-600 text-white font-bold shadow-xs'
                        : 'bg-white text-blue-700 shadow-2xs font-bold'
                      : cadTheme === 'dark'
                      ? 'text-slate-400 hover:text-slate-100'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Quick Search Input */}
        <div className="relative shrink-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            placeholder={tc('webbar.partSearch')}
            value={paletteSearch}
            onChange={(e) => setPaletteSearch(e.target.value)}
            className={`pl-8 pr-7 py-1 rounded-xl text-xs focus:outline-hidden focus:ring-2 focus:ring-blue-500 w-44 sm:w-56 font-medium border ${
              cadTheme === 'dark'
                ? 'bg-slate-800/90 border-slate-700 text-slate-100 placeholder:text-slate-500'
                : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400'
            }`}
          />
          {paletteSearch && (
            <button
              onClick={() => setPaletteSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-0.5"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Bottom row: Component Buttons in a strictly fixed-height, smooth horizontal track */}
      <div className="relative flex items-center w-full">
        {/* Scroll Left Button */}
        <button
          onClick={() => scrollPalette('left')}
          className={`shrink-0 w-6 h-8 mr-1 rounded-lg flex items-center justify-center cursor-pointer transition-colors shadow-2xs ${
            cadTheme === 'dark' ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
          }`}
          title={tc('webbar.scrollLeft')}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>

        {/* Scrollable Track - STRICT CONSTANT HEIGHT TO PREVENT CANVAS JUMPING */}
        <div
          ref={paletteScrollRef}
          onWheel={(e) => {
            if (e.deltaY !== 0 && paletteScrollRef.current) {
              paletteScrollRef.current.scrollLeft += e.deltaY;
            }
          }}
          className="h-8 min-h-[32px] max-h-[32px] flex items-center gap-1.5 overflow-x-auto scrollbar-none flex-nowrap w-full scroll-smooth py-0"
        >
          {activeCategory === 'custom' && !paletteSearch.trim() ? (
            <>
              {/* Project Sheets that can be instantiated as ICs */}
              {sheets.filter((s) => s.id !== activeSheetId).map((sheet) => (
                <button
                  key={`sheet_btn_${sheet.id}`}
                  onClick={() => handleAddSheetAsSubcircuit(sheet)}
                  className="shrink-0 h-8 px-2.5 bg-indigo-900 hover:bg-indigo-800 text-white rounded-lg border border-indigo-700 hover:border-indigo-400 flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs whitespace-nowrap active:scale-95"
                  title={tc('webbar.sheetChipTip', { name: sheet.name })}
                >
                  <span className="px-1 py-0.2 bg-indigo-500 text-white rounded text-[10px] font-mono font-bold">
                    {tc('palette.tagSheet')}
                  </span>
                  <span className="text-xs font-bold text-indigo-100">{sheet.name}</span>
                  <Layers className="w-3 h-3 text-indigo-300" />
                </button>
              ))}

              {customSubcircuits.map((sub) => (
                <div
                  key={sub.id}
                  onClick={() => handleAddSubcircuit(sub)}
                  className="shrink-0 h-8 px-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg border border-slate-700 hover:border-blue-400 flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs group whitespace-nowrap active:scale-95"
                  title={tc('webbar.icTip', { description: sub.description, inputs: sub.ports.filter((p) => p.type === 'input').length, outputs: sub.ports.filter((p) => p.type === 'output').length })}
                >
                  <span className="px-1 py-0.2 bg-blue-600/90 text-blue-100 rounded text-[10px] font-mono font-black">
                    {sub.chipCode || 'IC'}
                  </span>
                  <span className="text-xs font-bold text-slate-200">{sub.name}</span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {sub.ports.filter((p) => p.type === 'input').length}in/{sub.ports.filter((p) => p.type === 'output').length}out
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setAppearanceEditDefId(sub.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-blue-300 text-slate-400 transition-opacity ml-1"
                    title={tc('side.editAppearance')}
                  >
                    <Shapes className="w-3 h-3" />
                  </button>
                  {!sub.id.startsWith('sub_builtin_') && (
                    <button
                      onClick={(e) => handleDeleteSubcircuit(sub.id, e)}
                      className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-rose-400 text-slate-400 transition-opacity ml-1"
                      title={tc('webbar.deleteIc')}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              ))}
              <button
                onClick={onOpenPackager}
                className={`shrink-0 h-8 px-2.5 text-xs font-bold rounded-lg border border-dashed flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs whitespace-nowrap active:scale-95 ${
                  cadTheme === 'dark'
                    ? 'bg-blue-950/40 hover:bg-blue-900/60 text-blue-300 border-blue-700/60'
                    : 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-300'
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tc('webbar.packNew')}</span>
              </button>
            </>
          ) : (
            <>
              {Object.values(COMPONENT_CATALOG)
                .filter((meta) => {
                  if (meta.type === 'subcircuit') return false;
                  if (paletteSearch.trim()) {
                    const q = paletteSearch.toLowerCase();
                    return (
                      meta.name.toLowerCase().includes(q) ||
                      meta.type.toLowerCase().includes(q) ||
                      meta.description.toLowerCase().includes(q)
                    );
                  }
                  return meta.category === activeCategory;
                })
                .map((meta) => {
                  const compact = compactNameOf(meta.type);
                  return (
                    <button
                      key={meta.type}
                      onClick={() => handleAddComponent(meta.type)}
                      className={`shrink-0 h-8 px-2.5 text-xs font-semibold rounded-lg border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs select-none whitespace-nowrap active:scale-95 ${
                        cadTheme === 'dark'
                          ? 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700 hover:border-blue-400'
                          : 'bg-slate-50 hover:bg-blue-50 text-slate-800 hover:text-blue-700 border-slate-200 hover:border-blue-300'
                      }`}
                      title={`${meta.name}: ${meta.description}`}
                    >
                      <span>{compact?.label || meta.name}</span>
                      {compact?.badge && (
                        <span className={`px-1 py-0.2 text-[10px] font-mono font-bold rounded ${
                          cadTheme === 'dark'
                            ? 'bg-slate-900 text-blue-400'
                            : 'bg-slate-200/80 text-slate-500 group-hover:bg-blue-100 group-hover:text-blue-700'
                        }`}>
                          {compact.badge}
                        </span>
                      )}
                    </button>
                  );
                })}

              {/* Also include custom subcircuits in search matches if user types search query */}
              {paletteSearch.trim() &&
                customSubcircuits
                  .filter((sub) => {
                    const q = paletteSearch.toLowerCase();
                    return (
                      sub.name.toLowerCase().includes(q) ||
                      (sub.chipCode && sub.chipCode.toLowerCase().includes(q)) ||
                      sub.description.toLowerCase().includes(q)
                    );
                  })
                  .map((sub) => (
                    <button
                      key={sub.id}
                      onClick={() => handleAddSubcircuit(sub)}
                      className="shrink-0 h-8 px-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs whitespace-nowrap active:scale-95"
                      title={sub.description}
                    >
                      <span className="px-1.5 py-0.2 bg-blue-600 text-white rounded text-[10px] font-mono font-bold">
                        {sub.chipCode}
                      </span>
                      <span className="text-xs font-bold">{sub.name}</span>
                    </button>
                  ))}
            </>
          )}
        </div>

        {/* Scroll Right Button */}
        <button
          onClick={() => scrollPalette('right')}
          className={`shrink-0 w-6 h-8 ml-1 rounded-lg flex items-center justify-center cursor-pointer transition-colors shadow-2xs ${
            cadTheme === 'dark' ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
          }`}
          title={tc('webbar.scrollRight')}
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
