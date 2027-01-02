import { useState } from 'react';
import { Edit3, X } from 'lucide-react';
import { tc } from '../canvasText';
import { partFixedLabel } from '../../parts';
import type { CircuitComponentInstance } from '../../types/circuit';

export type LabelPos = NonNullable<CircuitComponentInstance['state']['labelPos']>;

// The Rename window of a part: its label and where the label sits. It starts from the part's own values; a part whose label is fixed (its HDL name) shows it read-only.
export function RenameDialog({ component, onSave, onClose }: {
  component: CircuitComponentInstance | undefined;
  onSave: (label: string, labelPos: LabelPos) => void;
  onClose: () => void;
}) {
  const [renameInputVal, setRenameInputVal] = useState<string>(component?.label || '');
  const [renameLabelPos, setRenameLabelPos] = useState<LabelPos>(component?.state.labelPos || 'bottom');
  const labelFixed = partFixedLabel(component?.type ?? '') !== undefined;
  const handleSaveRename = () => onSave(renameInputVal, renameLabelPos);

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl max-w-sm w-full border border-slate-200 shadow-2xl p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
            <Edit3 className="w-4 h-4 text-blue-600" />
            <span>{tc('rename.title')}</span>
          </h3>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1">{tc('rename.label')}</label>
          <input
            type="text"
            value={renameInputVal}
            onChange={(e) => setRenameInputVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveRename();
              if (e.key === 'Escape') onClose();
            }}
            autoFocus
            readOnly={labelFixed}
            title={labelFixed ? tc('attr.labelFixedTip') : undefined}
            placeholder={tc('rename.placeholder')}
            className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono focus:border-blue-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="text-xs font-semibold text-slate-600 block mb-1.5">{tc('rename.position')}</label>
          <div className="grid grid-cols-4 gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-semibold text-slate-600">
            {(['bottom', 'top', 'center', 'hidden'] as const).map((pos) => (
              <button
                key={pos}
                type="button"
                onClick={() => setRenameLabelPos(pos)}
                className={`py-1 rounded-lg text-center font-medium cursor-pointer transition-colors ${
                  renameLabelPos === pos ? 'bg-white text-blue-600 shadow-xs font-bold' : 'hover:text-slate-900'
                }`}
              >
                {pos === 'bottom' ? tc('rename.bottom') : pos === 'top' ? tc('rename.top') : pos === 'center' ? tc('rename.center') : tc('rename.hidden')}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
          >
            {tc('dialog.cancel')}
          </button>
          <button
            onClick={handleSaveRename}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold cursor-pointer shadow-2xs"
          >
            {tc('dialog.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
