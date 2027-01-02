import { useState } from 'react';
import { Search, X } from 'lucide-react';
import { tc } from '../canvasText';

// One row of the palette: a part, a custom IC, another sheet as a chip, or an annotation, with what choosing it does
export interface PaletteItem {
  id: string;
  title: string;
  description: string;
  tag: string;
  action: () => void;
}

// The Spotlight command palette (Ctrl + K): a search over the simulator's palette items, moved through with the arrow keys and run with Enter or a click. The query and the highlighted row live here, so each opening starts empty.
export function SpotlightDialog({ itemsFor, onClose }: { itemsFor: (query: string) => PaletteItem[]; onClose: () => void }) {
  const [paletteQuery, setPaletteQuery] = useState<string>('');
  const [paletteIndex, setPaletteIndex] = useState<number>(0);
  const filteredPaletteItems = itemsFor(paletteQuery);
  const paletteActiveIdx = Math.min(paletteIndex, Math.max(0, filteredPaletteItems.length - 1));
  const runPaletteItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    item.action();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-start justify-center pt-20 px-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-3xl shadow-2xl border border-slate-200/90 w-full max-w-xl overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col max-h-[75vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-3 bg-slate-50/50">
          <Search className="w-5 h-5 text-blue-600 shrink-0" />
          <input
            autoFocus
            type="text"
            placeholder={tc('palette.searchPlaceholder')}
            value={paletteQuery}
            onChange={(e) => {
              setPaletteQuery(e.target.value);
              setPaletteIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const n = filteredPaletteItems.length;
                if (n > 0) {
                  const next = (paletteActiveIdx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
                  setPaletteIndex(next);
                  document.getElementById(`palette-item-${next}`)?.scrollIntoView({ block: 'nearest' });
                }
              }
              if (e.key === 'Enter') runPaletteItem(filteredPaletteItems[paletteActiveIdx]);
            }}
            className="w-full text-sm font-semibold text-slate-800 placeholder:text-slate-400 outline-none bg-transparent"
          />
          <button
            onClick={onClose}
            className="p-1 hover:bg-slate-200/80 text-slate-400 hover:text-slate-600 rounded-lg text-xs"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results List */}
        <div className="overflow-y-auto p-3 divide-y divide-slate-100 flex-1">
          {filteredPaletteItems.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 font-medium">
              {tc('palette.noMatch', { query: paletteQuery })}
            </div>
          ) : (
            filteredPaletteItems.map((item, idx) => (
              <button
                key={`${item.id}_${idx}`}
                id={`palette-item-${idx}`}
                data-palette-item={item.id}
                onClick={() => runPaletteItem(item)}
                onMouseEnter={() => setPaletteIndex(idx)}
                className={`w-full px-3 py-2.5 ${idx === paletteActiveIdx ? 'bg-blue-50/70' : ''} hover:bg-blue-50/70 rounded-xl flex items-center justify-between text-left cursor-pointer transition-colors group`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200 group-hover:bg-blue-600 group-hover:text-white group-hover:border-blue-600 transition-colors shrink-0">
                    {item.tag}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-800 group-hover:text-blue-900 truncate">
                      {item.title}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {item.description}
                    </div>
                  </div>
                </div>
                <span className="text-[10px] text-slate-400 group-hover:text-blue-600 font-medium shrink-0 ml-2">
                  Enter ↵
                </span>
              </button>
            ))
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
          <div className="flex items-center gap-2">
            <span>{tc('palette.navigate')} <kbd className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-600">↑ ↓</kbd>, <kbd className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-600">Enter</kbd> {tc('palette.toAdd')}</span>
          </div>
          <span>{tc('palette.close')} <kbd className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-600">Esc</kbd></span>
        </div>
      </div>
    </div>
  );
}
