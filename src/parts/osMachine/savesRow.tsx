// The OS machine window's saves row (profile V, the save store; saves.ts): the loaded program's saves, which outlive
// the machine (a reset, the next day), with their sizes, and a Clear button that asks once more before it removes
// them all. Shown for the built-in Doom, and for another program once it has saved something.
import { useEffect, useState, type ReactNode } from 'react';
import { Save, Trash2 } from 'lucide-react';
import { clearProgramSaves } from './saves';
import type { MachineRuntime } from './runtime';
import { t } from './text';

/** How long the Clear button waits for the second click */
const CONFIRM_MS = 3000;

const kb = (n: number): string => `${Math.max(1, Math.round(n / 1024))} KB`;

export function SavesRow({ rt, dark }: { rt: MachineRuntime; dark: boolean }): ReactNode {
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (!confirm) return;
    const id = setTimeout(() => setConfirm(false), CONFIRM_MS);
    return () => clearTimeout(id);
  }, [confirm]);
  const p = rt.saves;
  if (!p || (p.files.size === 0 && p.store !== 'doom')) return null;
  const files = [...p.files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  const btn = `inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-xs font-semibold cursor-pointer ${
    confirm ? 'bg-red-600 text-white border-red-600 hover:bg-red-500' : dark ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600' : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300'
  }`;
  return (
    <div data-os-machine="saves" data-saves-store={p.store} data-saves-files={files.map(([n, b]) => `${n}:${b.length}`).join(' ')} className="flex flex-wrap items-center gap-2 px-3 pt-1 text-[11px]">
      <span className={`inline-flex items-center gap-1 ${sub}`} title={t('saves.title', { store: p.store })}>
        <Save size={13} /> {t('saves.label')}
      </span>
      <span data-os-machine="saves-list" className="font-mono">
        {files.length === 0 ? t('saves.none') : files.map(([n, b]) => `${n} (${kb(b.length)})`).join(', ')}
      </span>
      {p.error && <span className="text-red-500">{t('saves.error', { message: p.error })}</span>}
      {files.length > 0 && (
        <button
          type="button"
          data-os-machine="saves-clear"
          className={btn}
          onClick={() => {
            if (!confirm) return setConfirm(true);
            setConfirm(false);
            clearProgramSaves(p);
          }}
          title={t('saves.clearTitle')}
        >
          <Trash2 size={12} /> {confirm ? t('saves.clearConfirm') : t('saves.clear')}
        </button>
      )}
    </div>
  );
}
