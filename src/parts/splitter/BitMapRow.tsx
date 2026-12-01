// The "Bit distribution" row of the attribute panel: a toggle that shows one drop-down per incoming bit (Logisim
// bit0..bitN; 0 = the bit goes to no end) and two buttons that spread the bits in ascending / descending order.
// Every change goes through the attribute's set() as the bit ends joined by ',', so it is undoable.
import { useState } from 'react';
import type { PartEditorProps } from '../registry';
import { getSplitterConfig, splitterDistribution } from './model';
import { t } from './text';

export function SplitterBitMapRow({ comp, apply, dark }: PartEditorProps) {
  const [open, setOpen] = useState(false);
  const cfg = getSplitterConfig(comp);
  const ends = Array.from({ length: cfg.fanout }, (_, i) => i + 1);
  const btnCls = (on: boolean) =>
    `px-1.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
      on ? 'bg-blue-600 text-white' : dark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
    }`;
  const fieldCls = `w-full text-[11px] font-mono rounded-md px-1.5 py-1 border outline-none ${
    dark ? 'bg-slate-800 text-slate-200 border-slate-600 focus:border-blue-500' : 'bg-white text-slate-800 border-slate-300 focus:border-blue-500'
  }`;
  return (
    <div>
      <button onClick={() => setOpen((v) => !v)} className={btnCls(open)} title={t('attributes.bitEnd.title')}>
        {open ? t('attributes.bitEnd.hide') : t('attributes.bitEnd.show', { bits: cfg.bitEnd.length })}
      </button>
      {open && (
        <div className="mt-1.5">
          <div className="flex gap-1 mb-1.5">
            <button
              onClick={() => apply(splitterDistribution(cfg.fanout, cfg.bitEnd.length, true).join(','))}
              className={`flex-1 ${btnCls(false)}`}
              title={t('attributes.bitEnd.ascendingTitle')}
            >
              {t('attributes.bitEnd.ascending')}
            </button>
            <button
              onClick={() => apply(splitterDistribution(cfg.fanout, cfg.bitEnd.length, false).join(','))}
              className={`flex-1 ${btnCls(false)}`}
              title={t('attributes.bitEnd.descendingTitle')}
            >
              {t('attributes.bitEnd.descending')}
            </button>
          </div>
          <div className="max-h-56 overflow-y-auto pr-1 space-y-1">
            {cfg.bitEnd.map((e, i) => (
              <label key={i} className="flex items-center justify-between gap-2 text-[11px]">
                <span className={`font-mono ${dark ? 'text-slate-300' : 'text-slate-600'}`}>{t('attributes.bitEnd.bit', { bit: i })}</span>
                <select
                  value={e}
                  onChange={(ev) => {
                    const next = [...cfg.bitEnd];
                    next[i] = Number(ev.target.value);
                    apply(next.join(','));
                  }}
                  className={`${fieldCls} !w-auto`}
                >
                  <option value={0}>{t('attributes.bitEnd.none')}</option>
                  {ends.map((n) => (
                    <option key={n} value={n}>
                      {t('attributes.bitEnd.end', { end: n })}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
