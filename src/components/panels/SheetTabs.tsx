import { useState } from 'react';
import { Copy, Edit3, FileText, Layers, Plus, X } from 'lucide-react';
import { tc } from '../canvasText';
import type { CircuitSheet } from '../CircuitSimulator';

// The sheet tabs over the canvas: switch, add, duplicate, rename (double-click or the pencil) and delete a sheet (a sheet with content asks with a second click), and the part / wire counts of the open sheet
export function SheetTabs({ cadTheme, sheets, activeSheetId, pendingDeleteSheetId, componentCount, wireCount, handleSwitchSheet, handleAddSheet, handleDuplicateSheet, handleDeleteSheet, onRenameSheet }: {
  cadTheme: 'light' | 'dark';
  sheets: Pick<CircuitSheet, 'id' | 'name'>[];
  activeSheetId: string;
  pendingDeleteSheetId: string | null;
  componentCount: number;
  wireCount: number;
  handleSwitchSheet: (sheetId: string) => void;
  handleAddSheet: () => void;
  handleDuplicateSheet: (sheetId: string) => void;
  handleDeleteSheet: (sheetId: string) => void;
  onRenameSheet: (sheetId: string, name: string) => void;
}) {
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [editingSheetName, setEditingSheetName] = useState<string>('');

  // Rename Circuit Sheet (an empty name keeps the old one)
  const handleRenameSheet = (sheetId: string, newName: string) => {
    const trimmed = newName.trim();
    if (trimmed) onRenameSheet(sheetId, trimmed);
    setEditingSheetId(null);
  };

  return (
    <div className={`border-b px-4 py-2 flex flex-wrap items-center justify-between gap-3 select-none transition-colors ${
      cadTheme === 'dark' ? 'bg-[#090D16] border-slate-800 text-slate-300' : 'bg-slate-100/90 border-slate-200 text-slate-600'
    }`}>
      {/* Left: Sheet Tabs List */}
      <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 max-w-full">
        <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 mr-1">
          <Layers className="w-3.5 h-3.5 text-blue-500" />
          {tc('webbar.sheets')}
        </span>

        {sheets.map((sheet) => {
          const isActive = sheet.id === activeSheetId;
          const isEditing = editingSheetId === sheet.id;

          return (
            <div
              key={sheet.id}
              data-sheet-tab={sheet.id}
              data-sheet-active={isActive}
              onClick={() => !isEditing && handleSwitchSheet(sheet.id)}
              className={`group flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all border ${
                isActive
                  ? cadTheme === 'dark'
                    ? 'bg-slate-800 text-blue-400 border-blue-500/50 shadow-xs'
                    : 'bg-white text-blue-700 border-blue-300 shadow-xs'
                  : cadTheme === 'dark'
                  ? 'bg-slate-900/60 text-slate-400 border-slate-800 hover:bg-slate-800 hover:text-slate-200'
                  : 'bg-slate-200/60 text-slate-600 border-slate-200/80 hover:bg-white hover:text-slate-800'
              }`}
            >
              <FileText className={`w-3.5 h-3.5 ${isActive ? 'text-blue-500' : 'text-slate-400'}`} />

              {isEditing ? (
                <input
                  autoFocus
                  type="text"
                  value={editingSheetName}
                  onChange={(e) => setEditingSheetName(e.target.value)}
                  onBlur={() => handleRenameSheet(sheet.id, editingSheetName)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRenameSheet(sheet.id, editingSheetName);
                    if (e.key === 'Escape') setEditingSheetId(null);
                  }}
                  className="px-1.5 py-0.5 bg-blue-50 border border-blue-400 rounded text-xs font-bold text-blue-900 outline-none w-28"
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <span
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setEditingSheetId(sheet.id);
                    setEditingSheetName(sheet.name);
                  }}
                  title={tc('webbar.sheetRenameHint')}
                  className="max-w-[120px] truncate"
                >
                  {sheet.name}
                </span>
              )}

              {/* Tab Actions */}
              {isActive && !isEditing && (
                <div className="flex items-center gap-1 ml-0.5">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingSheetId(sheet.id);
                      setEditingSheetName(sheet.name);
                    }}
                    className="p-0.5 hover:text-blue-400 text-blue-300/80 rounded hover:bg-blue-500/10"
                    title={tc('webbar.sheetRename')}
                  >
                    <Edit3 className="w-3 h-3" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDuplicateSheet(sheet.id);
                    }}
                    className="p-0.5 hover:text-blue-400 text-blue-300/80 rounded hover:bg-blue-500/10"
                    title={tc('webbar.sheetDuplicate')}
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                </div>
              )}

              {sheets.length > 1 && !isEditing && (
                pendingDeleteSheetId === sheet.id ? (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteSheet(sheet.id);
                    }}
                    className="px-1.5 py-0.5 ml-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold"
                    title={tc('webbar.sheetDeleteConfirmTip')}
                  >
                    {tc('webbar.sheetDeleteConfirm')}
                  </button>
                ) : (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteSheet(sheet.id);
                    }}
                    className="p-0.5 hover:text-rose-400 text-slate-400 rounded hover:bg-rose-500/10 ml-0.5"
                    title={tc('webbar.sheetDelete')}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )
              )}
            </div>
          );
        })}

        {/* Add New Sheet Button */}
        <button
          data-sheet-add
          onClick={handleAddSheet}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-dashed transition-all cursor-pointer shadow-2xs ${
            cadTheme === 'dark'
              ? 'bg-slate-800/80 hover:bg-slate-800 text-slate-300 hover:text-blue-400 border-slate-700 hover:border-blue-500'
              : 'bg-white hover:bg-blue-50 text-slate-600 hover:text-blue-700 border-slate-300 hover:border-blue-400'
          }`}
          title={tc('webbar.sheetAddTip')}
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{tc('webbar.sheetAdd')}</span>
        </button>
      </div>

      {/* Right: Quick Sheet Controls & Stats */}
      <div className="flex items-center gap-3 text-xs font-medium text-slate-400">
        <div className={`flex items-center gap-2 px-2.5 py-1 rounded-lg border shadow-2xs ${
          cadTheme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
        }`}>
          <span className={`font-mono font-bold ${cadTheme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>{componentCount}</span>
          <span className="text-[11px] text-slate-400">{tc('webbar.gatesCount')}</span>
          <span className="text-slate-400 opacity-50">|</span>
          <span className={`font-mono font-bold ${cadTheme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>{wireCount}</span>
          <span className="text-[11px] text-slate-400">{tc('webbar.wiresCount')}</span>
        </div>

        {/* Wire Crossing Jumper Toggle */}

      </div>
    </div>
  );
}
