// The "Matrix" attribute row of the PLA ROM: a button that opens the matrix window (a double-click on the part opens it
// too).
import type { ReactNode } from 'react';
import type { PartEditorProps } from '../registry';
import { t } from './text';

export function PlaRomMatrixRow({ dark, openDialog }: PartEditorProps): ReactNode {
  const btn = dark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200';
  return (
    <button
      type="button"
      data-plarom="edit-matrix"
      onClick={openDialog}
      className={`px-1.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${btn}`}
      title={t('attributes.matrix.title')}
    >
      {t('row.button')}
    </button>
  );
}
