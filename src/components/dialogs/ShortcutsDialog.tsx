import { Keyboard, X } from 'lucide-react';
import { tc } from '../canvasText';

// The Keyboard Shortcuts guide: the canvas keys and mouse gestures, with Ctrl + B listed only in the desktop layout, which has the toolbox.
export function ShortcutsDialog({ desktopMode, onClose }: { desktopMode: boolean; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150">
        {/* Modal Header */}
        <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-indigo-100 text-indigo-700 rounded-xl">
              <Keyboard className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-800 text-base">{tc('shortcuts.title')}</h3>
              <p className="text-xs text-slate-500">{tc('shortcuts.subtitle')}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-lg cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              { key: tc('shortcuts.kSpaceTap'), desc: tc('shortcuts.runPause') },
              { key: tc('shortcuts.kStep'), desc: tc('shortcuts.step') },
              { key: 'Delete / Backspace', desc: tc('shortcuts.delete') },
              { key: 'Ctrl + Z', desc: tc('shortcuts.undo') },
              { key: 'Ctrl + Y', desc: tc('shortcuts.redo') },
              { key: 'Ctrl + D', desc: tc('shortcuts.duplicate') },
              { key: 'R', desc: tc('shortcuts.rotate') },
              { key: 'Ctrl + C / X / V', desc: tc('shortcuts.clipboard') },
              { key: tc('shortcuts.kShiftClick'), desc: tc('shortcuts.multiSelect') },
              { key: tc('shortcuts.kLeftDrag'), desc: tc('shortcuts.marquee') },
              { key: tc('shortcuts.kRightHand'), desc: tc('shortcuts.pan') },
              { key: tc('shortcuts.kSpaceHold'), desc: tc('shortcuts.panShortcut') },
              { key: '+ / -', desc: tc('shortcuts.zoom') },
              { key: '0', desc: tc('shortcuts.resetView') },
              { key: 'Esc', desc: tc('shortcuts.escape') },
              { key: tc('shortcuts.kDoubleClick'), desc: tc('shortcuts.rename') },
              ...(desktopMode ? [{ key: 'Ctrl + B', desc: tc('shortcuts.toolbox') }] : []),
            ].map((item, idx) => (
              <div
                key={idx}
                className="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between gap-2"
              >
                <span className="text-slate-600 font-medium">{item.desc}</span>
                <kbd className="px-2 py-1 bg-white border border-slate-300 rounded-md font-mono text-[11px] font-bold text-slate-800 shadow-2xs whitespace-nowrap">
                  {item.key}
                </kbd>
              </div>
            ))}
          </div>

          <div className="p-3 bg-blue-50/70 rounded-2xl border border-blue-200 text-blue-900 leading-relaxed text-[11.5px]">
            💡 <strong>{tc('shortcuts.tipLabel')}</strong>{tc('shortcuts.tip')}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
          >
            {tc('shortcuts.ok')}
          </button>
        </div>
      </div>
    </div>
  );
}
