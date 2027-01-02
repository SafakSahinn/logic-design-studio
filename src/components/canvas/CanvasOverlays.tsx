import type { Dispatch, SetStateAction } from 'react';
import { Copy, Cpu, Edit3, Hand, Maximize2, MousePointer, RotateCw, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { tc } from '../canvasText';
import { COMPONENT_CATALOG } from '../../utils/componentModel';
import type { CircuitComponentInstance } from '../../types/circuit';

// The floating bar over one selected part: its name and label, rename (an image: pick the picture), rotate, copy, delete
export function SelectionBar({ components, selectedCompIds, handleOpenRename, openImagePicker, handleRotateSelected, handleDuplicateSelected, handleDeleteSelected }: {
  components: CircuitComponentInstance[];
  selectedCompIds: string[];
  handleOpenRename: () => void;
  openImagePicker: (ids: string[]) => void;
  handleRotateSelected: () => void;
  handleDuplicateSelected: () => void;
  handleDeleteSelected: () => void;
}) {
  return (
    <>
      {selectedCompIds.length === 1 && (() => {
        const selectedComp = components.find((c) => c.id === selectedCompIds[0]);
        if (!selectedComp) return null;
        const meta = COMPONENT_CATALOG[selectedComp.type];

        return (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 bg-slate-900/90 hover:bg-slate-900 text-white px-4 py-2 rounded-2xl shadow-2xl backdrop-blur-md border border-slate-700/80 flex items-center gap-3 text-xs animate-in fade-in slide-in-from-top-3 duration-150">
            {/* Component Name & Type Pill */}
            <div className="flex items-center gap-2 pr-2 border-r border-slate-700">
              <span className="w-2 h-2 rounded-full bg-blue-400" />
              <span className="font-extrabold text-slate-100 max-w-[140px] truncate">
                {selectedComp.label || meta.name}
              </span>
            </div>

            {/* Actions: Rename, Rotate, Duplicate, Delete */}
            <div className="flex items-center gap-1">
              <button
                onClick={selectedComp.type === 'image' ? () => openImagePicker([selectedComp.id]) : handleOpenRename}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer transition-colors"
                title={selectedComp.type === 'image' ? tc('pill.pickImage') : tc('pill.rename')}
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleRotateSelected}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer transition-colors"
                title={tc('pill.rotate')}
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleDuplicateSelected}
                className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer transition-colors"
                title={tc('pill.duplicate')}
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleDeleteSelected}
                className="p-1.5 rounded-lg hover:bg-rose-950/60 text-rose-400 hover:text-rose-200 cursor-pointer transition-colors"
                title={tc('pill.delete')}
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        );
      })()}
    </>
  );
}

// The floating bar over a group selection: how many parts and wires, rotate, copy, delete
export function MultiSelectionBar({ selectedCompIds, selectedWireIds, handleRotateSelected, handleDuplicateSelected, handleDeleteSelected }: {
  selectedCompIds: string[];
  selectedWireIds: string[];
  handleRotateSelected: () => void;
  handleDuplicateSelected: () => void;
  handleDeleteSelected: () => void;
}) {
  return (
    <>
      {selectedCompIds.length > 1 && (
        <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 bg-slate-900/95 text-white px-4 py-2 rounded-2xl shadow-2xl backdrop-blur-md border border-slate-700/80 flex items-center gap-3 text-xs animate-in fade-in slide-in-from-top-3 duration-150">
          <div className="flex items-center gap-2 pr-3 border-r border-slate-700">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-extrabold text-slate-100">{tc('pill.selectedParts', { parts: selectedCompIds.length })}</span>
            {selectedWireIds.length > 0 && (
              <span className="text-slate-400 text-[11px]">{tc('pill.selectedWires', { wires: selectedWireIds.length })}</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleRotateSelected}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors text-xs font-semibold"
              title={tc('pill.rotateAll')}
            >
              <RotateCw className="w-3.5 h-3.5 text-blue-400" />
              <span>{tc('pill.rotateShort')}</span>
            </button>
            <button
              onClick={handleDuplicateSelected}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors text-xs font-semibold"
              title={tc('pill.duplicateAll')}
            >
              <Copy className="w-3.5 h-3.5 text-emerald-400" />
              <span>{tc('pill.duplicateShort')}</span>
            </button>
            <button
              onClick={handleDeleteSelected}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white cursor-pointer transition-colors text-xs font-semibold shadow-xs"
              title={tc('pill.deleteAll')}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{tc('pill.deleteAllShort')}</span>
            </button>
          </div>
        </div>
      )}
    </>
  );
}

// The live Boolean expression of each output, over the canvas's lower right corner; it opens the truth table
export function ExpressionHud({ cadTheme, hudExpressions, setShowTruthTable }: {
  cadTheme: 'light' | 'dark';
  hudExpressions: { [outputName: string]: string };
  setShowTruthTable: (show: boolean) => void;
}) {
  return (
    <>
      {Object.keys(hudExpressions).length > 0 && (
        <div className={`absolute bottom-16 right-4 z-20 px-3.5 py-2 rounded-2xl shadow-xl backdrop-blur-md border flex items-center gap-2.5 text-xs animate-in fade-in select-none ${
          cadTheme === 'dark'
            ? 'bg-slate-900/95 border-slate-700 text-slate-200'
            : 'bg-white/95 border-indigo-200 text-indigo-950'
        }`}>
          <div className="flex items-center gap-1.5 font-bold text-[11px] uppercase tracking-wider text-indigo-500">
            <Cpu className="w-3.5 h-3.5 text-indigo-500" />
            <span className="hidden sm:inline">{tc('controls.formula')}</span>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto max-w-[360px]">
            {Object.entries(hudExpressions).map(([name, expr]) => (
              <div
                key={name}
                className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-2 py-0.5 rounded-lg border font-mono text-[11px] ${
                  cadTheme === 'dark'
                    ? 'bg-slate-800 border-slate-700 text-cyan-300'
                    : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                }`}
              >
                <span className="font-extrabold">{name}</span>
                <span className="opacity-50">=</span>
                <span className="font-black">{expr}</span>
              </div>
            ))}
          </div>
          <button
            onClick={() => setShowTruthTable(true)}
            className="text-[11px] font-semibold text-indigo-500 hover:text-indigo-400 hover:underline cursor-pointer ml-1"
            title={tc('controls.tableTip')}
          >
            {tc('controls.table')}
          </button>
        </div>
      )}
    </>
  );
}

// The canvas's lower right controls: select / pan mode, zoom out and in, reset the view, the grid look
export function ZoomControls({ cadTheme, canvasMode, setCanvasMode, zoom, setZoom, handleResetView, gridMode, setGridMode }: {
  cadTheme: 'light' | 'dark';
  canvasMode: 'select' | 'pan';
  setCanvasMode: (mode: 'select' | 'pan') => void;
  zoom: number;
  setZoom: Dispatch<SetStateAction<number>>;
  handleResetView: () => void;
  gridMode: 'dots' | 'lines' | 'clean';
  setGridMode: Dispatch<SetStateAction<'dots' | 'lines' | 'clean'>>;
}) {
  return (
    <>
      <div className={`absolute bottom-4 right-4 backdrop-blur-md px-2 py-1.5 rounded-2xl border text-xs shadow-md flex items-center gap-1.5 select-none transition-colors ${
        cadTheme === 'dark' ? 'bg-slate-900/95 border-slate-800 text-slate-300' : 'bg-white/95 border-slate-200 text-slate-700'
      }`}>
        {/* Tool Mode: Selection (Arrow) vs Hand / Pan Tool (Hand) */}
        <div className={`flex items-center gap-0.5 p-0.5 rounded-xl border ${
          cadTheme === 'dark' ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-100 border-slate-200'
        }`}>
          <button
            onClick={() => setCanvasMode('select')}
            className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
              canvasMode === 'select'
                ? 'bg-blue-600 text-white shadow-2xs font-bold'
                : cadTheme === 'dark'
                ? 'text-slate-400 hover:text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            title={tc('controls.selectMode')}
          >
            <MousePointer className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setCanvasMode('pan')}
            className={`p-1.5 rounded-lg cursor-pointer transition-colors flex items-center gap-1 ${
              canvasMode === 'pan'
                ? 'bg-blue-600 text-white shadow-2xs font-bold'
                : cadTheme === 'dark'
                ? 'text-slate-400 hover:text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
            title={tc('controls.panModeTip')}
          >
            <Hand className="w-3.5 h-3.5" />
            <span className="text-[10px] font-bold hidden sm:inline">{tc('controls.panMode')}</span>
          </button>
        </div>
        <div className={`w-[1px] h-4 mx-0.5 ${cadTheme === 'dark' ? 'bg-slate-800' : 'bg-slate-200'}`} />

        <button
          onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
          className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
            cadTheme === 'dark' ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
          }`}
          title={tc('controls.zoomOut')}
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span className={`font-mono font-bold text-[11px] px-1 min-w-[42px] text-center ${
          cadTheme === 'dark' ? 'text-slate-300' : 'text-slate-700'
        }`}>
          {Math.round(zoom * 100)}%
        </span>
        <button
          onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.1).toFixed(2))))}
          className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
            cadTheme === 'dark' ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
          }`}
          title={tc('controls.zoomIn')}
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <div className={`w-[1px] h-4 mx-0.5 ${cadTheme === 'dark' ? 'bg-slate-800' : 'bg-slate-200'}`} />
        <button
          onClick={handleResetView}
          className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
            cadTheme === 'dark' ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
          }`}
          title={tc('controls.resetView')}
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
        <div className={`w-[1px] h-4 mx-0.5 ${cadTheme === 'dark' ? 'bg-slate-800' : 'bg-slate-200'}`} />
        <button
          onClick={() => setGridMode((m) => (m === 'dots' ? 'lines' : m === 'lines' ? 'clean' : 'dots'))}
          className={`px-2 py-1 rounded-lg font-mono font-bold text-[10px] cursor-pointer transition-colors flex items-center gap-1 ${
            cadTheme === 'dark' ? 'hover:bg-slate-800 text-slate-400 hover:text-blue-400' : 'hover:bg-slate-100 text-slate-600 hover:text-indigo-600'
          }`}
          title={tc('controls.gridTip', { pattern: gridMode === 'dots' ? tc('controls.gridDotted') : gridMode === 'lines' ? tc('controls.gridSquared') : tc('controls.gridPlain') })}
        >
          <span>{gridMode === 'dots' ? tc('controls.gridDots') : gridMode === 'lines' ? tc('controls.gridLines') : tc('controls.gridClean')}</span>
        </button>
      </div>
    </>
  );
}
