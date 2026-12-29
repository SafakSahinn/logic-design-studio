// The "Expand to gates…" attribute row of the HDL parts (Verilog / VHDL Entity, v6 M6): one button that asks the
// canvas to open its generation window (src/hdlGates GatesDialog) for the part's text. Texts from the part's own
// namespace: "gates.button" and "gates.title".
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { Cpu } from 'lucide-react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { HdlGatesRequest, PartEditorProps } from '../registry';

export function gatesRow(ns: string, read: (comp: CircuitComponentInstance) => HdlGatesRequest): ComponentType<PartEditorProps> {
  return function GatesRow({ comp, dark, expandToGates }: PartEditorProps) {
    const { t } = useTranslation(ns);
    if (!expandToGates) return null;
    return (
      <button
        type="button"
        onClick={() => expandToGates(read(comp))}
        title={t('gates.title')}
        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${
          dark ? 'bg-slate-800 hover:bg-slate-700 text-teal-300 border-slate-600' : 'bg-white hover:bg-teal-50 text-teal-700 border-slate-300'
        }`}
      >
        <Cpu size={14} /> {t('gates.button')}
      </button>
    );
  };
}
