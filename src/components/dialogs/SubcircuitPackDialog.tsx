import { useMemo, useState } from 'react';
import { Check, Copy, Cpu, Download, Package, Plus, X } from 'lucide-react';
import { tc } from '../canvasText';
import { buildSubcircuitFromSelection } from '../../utils/subcircuitManager';
import { repairWires } from '../../utils/wiringEngine';
import type { CircuitComponentInstance, CircuitWire, CustomSubcircuit, SubcircuitPortDefinition } from '../../types/circuit';

// The IC packager window: the ports, inner parts and wires the selection (or the whole sheet) would become as a custom IC, a preview of the chip, and saving it to the library or exporting it as JSON. The name and description stay in the simulator, so the window reopens with them.
export function SubcircuitPackDialog({ subcircuitName, setSubcircuitName, subcircuitDesc, setSubcircuitDesc, components, wires, packagingTarget, onSave, onClose }: {
  subcircuitName: string;
  setSubcircuitName: (name: string) => void;
  subcircuitDesc: string;
  setSubcircuitDesc: (desc: string) => void;
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  packagingTarget: CircuitComponentInstance[];
  onSave: () => void;
  onClose: () => void;
}) {
  const [subcircuitCopied, setSubcircuitCopied] = useState<boolean>(false);

  // Subcircuit Packaging Analysis: the very ports packaging will make
  const subcircuitAnalysis = useMemo(() => {
    const empty = { inputs: [] as SubcircuitPortDefinition[], outputs: [] as SubcircuitPortDefinition[], internalCount: 0, wireCount: 0, def: null as CustomSubcircuit | null };
    if (packagingTarget.length === 0) return empty;
    const def = buildSubcircuitFromSelection('', '', '', packagingTarget, repairWires(wires, components), components);
    const portComps = new Set(def.ports.map((p) => p.targetCompId));
    return {
      inputs: def.ports.filter((p) => p.type === 'input'),
      outputs: def.ports.filter((p) => p.type === 'output'),
      internalCount: def.components.filter((c) => !portComps.has(c.id)).length,
      wireCount: def.wires.length,
      def,
    };
  }, [packagingTarget, components, wires]);

  const handleExportSubcircuitJSON = () => {
    const pkg = {
      format: 'LogicDesign-Subcircuit-Package',
      version: '1.0',
      name: subcircuitName.trim() || 'CUSTOM_IC',
      description: subcircuitDesc.trim(),
      exportedAt: new Date().toISOString(),
      interface: {
        inputs: subcircuitAnalysis.inputs.map((p) => ({ id: p.targetCompId, name: p.name, width: p.width ?? 1 })),
        outputs: subcircuitAnalysis.outputs.map((p) => ({ id: p.targetCompId, name: p.name, width: p.width ?? 1 })),
      },
      circuit: {
        components: subcircuitAnalysis.def?.components ?? [],
        wires: subcircuitAnalysis.def?.wires ?? [],
      },
    };
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(subcircuitName.trim() || 'custom_ic').toLowerCase().replace(/\s+/g, '_')}_package.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySubcircuitJSON = () => {
    const pkg = {
      format: 'LogicDesign-Subcircuit-Package',
      version: '1.0',
      name: subcircuitName.trim() || 'CUSTOM_IC',
      description: subcircuitDesc.trim(),
      interface: {
        inputs: subcircuitAnalysis.inputs.map((p) => ((p.width ?? 1) > 1 ? `${p.name}[${p.width}]` : p.name)),
        outputs: subcircuitAnalysis.outputs.map((p) => ((p.width ?? 1) > 1 ? `${p.name}[${p.width}]` : p.name)),
      },
      stats: {
        totalComponents: subcircuitAnalysis.def?.components.length ?? 0,
        wireCount: subcircuitAnalysis.wireCount,
      },
      circuit: { components: subcircuitAnalysis.def?.components ?? [], wires: subcircuitAnalysis.def?.wires ?? [] },
    };
    navigator.clipboard.writeText(JSON.stringify(pkg, null, 2));
    setSubcircuitCopied(true);
    setTimeout(() => setSubcircuitCopied(false), 2000);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-100 text-blue-700 rounded-2xl shadow-xs">
              <Package className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-extrabold text-slate-800 text-base flex items-center gap-2">
                {tc('packager.title')}
                <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-[10px] font-mono font-bold rounded-full">
                  {tc('packager.badge')}
                </span>
              </h3>
              <p className="text-xs text-slate-500">
                {tc('packager.subtitle')}
              </p>
            </div>
          </div>
          <button
            onClick={() => onClose()}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {components.length === 0 ? (
            <div className="text-center py-12 px-4 space-y-3">
              <div className="w-14 h-14 bg-slate-100 rounded-3xl flex items-center justify-center mx-auto text-slate-400">
                <Package className="w-7 h-7" />
              </div>
              <h4 className="font-bold text-slate-700 text-sm">{tc('packager.emptyTitle')}</h4>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                {tc('packager.emptyBody')}
              </p>
            </div>
          ) : (
            <>
              {/* IC Configuration Fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {tc('packager.name')}
                  </label>
                  <input
                    type="text"
                    value={subcircuitName}
                    onChange={(e) => setSubcircuitName(e.target.value.toUpperCase())}
                    placeholder={tc('packager.namePh')}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono font-bold text-xs text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    {tc('packager.desc')}
                  </label>
                  <input
                    type="text"
                    value={subcircuitDesc}
                    onChange={(e) => setSubcircuitDesc(e.target.value)}
                    placeholder={tc('packager.descPh')}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Circuit Analysis Stats */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 bg-emerald-50/70 border border-emerald-200/80 rounded-2xl text-center">
                  <div className="text-emerald-700 text-lg font-mono font-extrabold">
                    {subcircuitAnalysis.inputs.length}
                  </div>
                  <div className="text-[10.5px] font-bold text-emerald-800">{tc('packager.inPorts')}</div>
                  <div className="text-[9px] text-emerald-600">{tc('packager.inKinds')}</div>
                </div>
                <div className="p-3 bg-blue-50/70 border border-blue-200/80 rounded-2xl text-center">
                  <div className="text-blue-700 text-lg font-mono font-extrabold">
                    {subcircuitAnalysis.outputs.length}
                  </div>
                  <div className="text-[10.5px] font-bold text-blue-800">{tc('packager.outPorts')}</div>
                  <div className="text-[9px] text-blue-600">{tc('packager.outKinds')}</div>
                </div>
                <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-2xl text-center">
                  <div className="text-indigo-700 text-lg font-mono font-extrabold">
                    {subcircuitAnalysis.internalCount}
                  </div>
                  <div className="text-[10.5px] font-bold text-indigo-800">{tc('packager.internal')}</div>
                  <div className="text-[9px] text-indigo-600">{tc('packager.internalHint')}</div>
                </div>
                <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-2xl text-center">
                  <div className="text-amber-700 text-lg font-mono font-extrabold">
                    {subcircuitAnalysis.wireCount}
                  </div>
                  <div className="text-[10.5px] font-bold text-amber-800">{tc('packager.wires')}</div>
                  <div className="text-[9px] text-amber-600">{tc('packager.wiresHint')}</div>
                </div>
              </div>

              {/* Live Chip Packaging Preview */}
              <div>
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                  <Cpu className="w-4 h-4 text-blue-600" />
                  <span>{tc('packager.preview')}</span>
                </h4>

                <div className="p-6 bg-slate-900 rounded-2xl border border-slate-800 flex items-center justify-center min-h-[160px] shadow-inner">
                  <div className="flex items-center gap-3">
                    {/* Input Pins on the left */}
                    <div className="flex flex-col gap-2">
                      {subcircuitAnalysis.inputs.length === 0 ? (
                        <span className="text-[10px] text-slate-500 italic">{tc('packager.noInputs')}</span>
                      ) : (
                        subcircuitAnalysis.inputs.map((port) => (
                          <div key={port.id} className="flex items-center gap-1.5">
                            <span className="px-2 py-0.5 bg-emerald-950 text-emerald-400 border border-emerald-800 rounded text-[10px] font-mono font-bold">
                              {port.name}
                              {(port.width ?? 1) > 1 && <span className="text-emerald-200/80 font-semibold">[{port.width}]</span>}
                            </span>
                            <div className="w-4 h-0.5 bg-emerald-500" />
                          </div>
                        ))
                      )}
                    </div>

                    {/* Chip Box */}
                    <div className="w-44 py-5 px-4 bg-slate-800 border-2 border-indigo-500/70 rounded-xl text-center shadow-lg relative flex flex-col items-center">
                      <div className="w-6 h-2 bg-slate-900 rounded-b-full border border-slate-700 -mt-5 mb-2" />
                      <div className="font-mono font-black text-indigo-300 text-sm tracking-wider">
                        {subcircuitName.trim() || 'CUSTOM_IC'}
                      </div>
                      <div className="text-[9px] text-slate-400 font-mono mt-0.5">
                        {subcircuitAnalysis.inputs.length} IN / {subcircuitAnalysis.outputs.length} OUT
                      </div>
                      <div className="text-[8px] text-indigo-400 font-mono mt-2 uppercase tracking-widest border border-indigo-900/60 bg-indigo-950/50 px-2 py-0.5 rounded">
                        SUBCIRCUIT BLOCK
                      </div>
                    </div>

                    {/* Output Pins on the right */}
                    <div className="flex flex-col gap-2">
                      {subcircuitAnalysis.outputs.length === 0 ? (
                        <span className="text-[10px] text-slate-500 italic">{tc('packager.noOutputs')}</span>
                      ) : (
                        subcircuitAnalysis.outputs.map((port) => (
                          <div key={port.id} className="flex items-center gap-1.5">
                            <div className="w-4 h-0.5 bg-blue-500" />
                            <span className="px-2 py-0.5 bg-blue-950 text-blue-400 border border-blue-800 rounded text-[10px] font-mono font-bold">
                              {port.name}
                              {(port.width ?? 1) > 1 && <span className="text-blue-200/80 font-semibold">[{port.width}]</span>}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Save to Live Component Library Option */}
              <div className="p-4 bg-gradient-to-r from-blue-50 to-indigo-50 rounded-2xl border border-blue-200 space-y-3">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div>
                    <h5 className="font-extrabold text-xs text-blue-900 flex items-center gap-1.5">
                      <Package className="w-4 h-4 text-blue-600" />
                      <span>{tc('packager.addLib')}</span>
                    </h5>
                    <p className="text-[11px] text-blue-700/80 mt-0.5">
                      {tc('packager.addLibBody')}
                    </p>
                  </div>
                  <button
                    onClick={onSave}
                    className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-2 transition-colors shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{tc('packager.saveLib')}</span>
                  </button>
                </div>
              </div>

              {/* Export Options */}
              <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-3">
                <h5 className="font-bold text-xs text-slate-800">{tc('packager.export')}</h5>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    onClick={handleExportSubcircuitJSON}
                    className="px-4 py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-2 transition-colors"
                  >
                    <Download className="w-4 h-4" />
                    <span>{tc('packager.download')}</span>
                  </button>

                  <button
                    onClick={handleCopySubcircuitJSON}
                    className="px-4 py-2.5 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-300 shadow-2xs cursor-pointer flex items-center gap-2 transition-colors"
                  >
                    {subcircuitCopied ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-600" />
                        <span className="text-emerald-700">{tc('packager.copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4 text-slate-500" />
                        <span>{tc('packager.copy')}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <span className="text-[11px] text-slate-500">
            {tc('packager.footer')}
          </span>
          <div className="flex items-center gap-2">
            <button
              onClick={() => onClose()}
              className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer transition-colors"
            >
              {tc('dialog.close')}
            </button>
            {components.length > 0 && (
              <button
                onClick={onSave}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs flex items-center gap-1.5"
              >
                <Package className="w-4 h-4" />
                <span>{tc('packager.saveUse')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
