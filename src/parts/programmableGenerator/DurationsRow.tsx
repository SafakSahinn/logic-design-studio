// The "Durations" row of the attribute panel: opens the duration editor, or clears every duration (evolution's
// "Clear contents"). Both go through the attribute's set(), so they are undoable like any other edit.
import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { PartEditorProps } from '../registry';
import { pgStateCount } from './model';
import PgEditor from './PgEditor';
import { t } from './text';

/** The value the row applies: the editor's durations, or 'clear' */
export interface PgDurationsEdit {
  high: number[];
  low: number[];
  cleared: boolean;
}
export const PG_CLEAR = 'clear';

export function PgDurationsRow({ comp, apply, dark, notify }: PartEditorProps) {
  const [open, setOpen] = useState(false);
  const btn = `px-1.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
    dark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
  }`;
  return (
    <div className="flex flex-wrap gap-1">
      <button onClick={() => setOpen(true)} className={btn} title={t('attributes.pgDurations.editTitle')}>
        {t('attributes.pgDurations.edit', { count: pgStateCount(comp) })}
      </button>
      <button
        onClick={() => {
          apply(PG_CLEAR);
          notify(t('attributes.pgDurations.cleared'));
        }}
        className={btn}
        title={t('attributes.pgDurations.clearTitle')}
      >
        {t('attributes.pgDurations.clear')}
      </button>
      {open &&
        createPortal(
          <PgEditor
            comp={comp}
            dark={dark}
            onSave={(high, low, cleared) => {
              const edit: PgDurationsEdit = { high, low, cleared };
              apply(JSON.stringify(edit));
              setOpen(false);
              notify(t('attributes.pgDurations.saved'));
            }}
            onClose={() => setOpen(false)}
          />,
          document.body
        )}
    </div>
  );
}
