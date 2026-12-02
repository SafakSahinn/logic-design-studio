// The "Program" attribute row of the PLA: a button that opens the program window (a double-click on the part opens it
// too), with the number of rows.
import type { ReactNode } from 'react';
import type { PartEditorProps } from '../registry';
import { getPlaConfig } from './model';
import { t } from './text';

export function PlaProgramRow({ comp, dark, openDialog }: PartEditorProps): ReactNode {
  const btn = dark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200';
  return (
    <button
      type="button"
      data-pla="edit-program"
      onClick={openDialog}
      className={`px-1.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${btn}`}
      title={t('attributes.program.title')}
    >
      {t('row.button', { rows: getPlaConfig(comp).rows.length })}
    </button>
  );
}
