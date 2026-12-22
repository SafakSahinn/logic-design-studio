// Attribute panel row of a Terminal part or a UART: opens the part's terminal window.
import { SquareTerminal } from 'lucide-react';
import type { PartEditorProps } from '../../parts/registry';
import { tt } from '../text';
import { openTerminalWindow } from './store';

export function OpenTerminalWindowRow({ comp, dark }: PartEditorProps) {
  return (
    <button
      type="button"
      onClick={() => openTerminalWindow(comp.id)}
      className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
        dark ? 'border-slate-600 bg-slate-800 text-slate-100 hover:bg-slate-700' : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
      }`}
      title={tt('openTip')}
    >
      <SquareTerminal className="w-3.5 h-3.5 text-emerald-500" />
      {tt('open')}
    </button>
  );
}
