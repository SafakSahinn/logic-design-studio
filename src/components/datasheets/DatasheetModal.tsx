// The IC datasheets window (Tools > Datasheets, the ribbon's Datasheets button): a searchable list of every sheet by
// toolbox group on the left, the selected sheet on the right (overview, DIP pinout, pin table, truth table, features,
// notes) and a button that places the chip's part on the canvas. Moved out of CircuitSimulator.tsx (Datasheets
// stage 5); the sheets themselves: src/utils/icDatasheets.ts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Cpu, FileText, Plus, Search, X } from 'lucide-react';
import type { CircuitComponentInstance, ComponentType } from '../../types/circuit';
import { currentLanguage } from '../../i18n';
import {
  DATASHEETS,
  DATASHEET_GROUPS,
  datasheetGroup,
  datasheetGroupTitle,
  datasheetMatches,
  localizedDatasheet,
  type ICDatasheet,
  type ICPin,
} from '../../utils/icDatasheets';
import { tc } from '../canvasText';

export interface DatasheetModalProps {
  dark: boolean;
  onClose: () => void;
  /** Places the sheet's part on the canvas (the window closes afterwards) */
  onAdd: (type: ComponentType, setup?: (c: CircuitComponentInstance) => CircuitComponentInstance) => void;
}

/** The sheet shown when the window opens: the last one picked (kept while the app runs) */
let lastSheetId = '74hc283';

/** Colours of the window in the light and the dark theme */
function themeOf(dark: boolean) {
  return dark
    ? {
        panel: 'bg-slate-900 border-slate-700 text-slate-100',
        header: 'bg-slate-800/70 border-slate-700',
        title: 'text-slate-100',
        sub: 'text-slate-400',
        muted: 'text-slate-500',
        border: 'border-slate-700',
        list: 'bg-slate-900/60 border-slate-700',
        groupHead: 'bg-slate-900/95 text-slate-400',
        item: 'bg-slate-800 text-slate-200 hover:bg-slate-700 border-slate-700',
        itemCode: 'bg-slate-700 text-slate-100',
        itemName: 'text-slate-300',
        input: 'bg-slate-800 border-slate-600 text-slate-100 placeholder:text-slate-500',
        body: 'bg-slate-900',
        card: 'bg-slate-800/60 border-slate-700',
        h: 'text-slate-200',
        text: 'text-slate-300',
        chipArea: 'bg-slate-950/40 border-slate-700',
        leg: 'bg-slate-500',
        notch: 'bg-slate-900 border-slate-500',
        chipBody: 'bg-black border-slate-500',
        tableHead: 'bg-slate-800 text-slate-300 border-slate-700',
        tableRowA: 'bg-slate-900',
        tableRowB: 'bg-slate-800/50',
        divide: 'divide-slate-800',
        pinNo: 'text-slate-500',
        note: 'bg-amber-950/40 border-amber-800/70 text-amber-200',
        appNote: 'bg-indigo-950/50 border-indigo-800/70 text-indigo-200',
        closeX: 'text-slate-400 hover:text-slate-100 hover:bg-slate-700',
        closeBtn: 'bg-slate-700 hover:bg-slate-600 text-white',
        badge: 'bg-indigo-900/60 text-indigo-200',
        catBadge: 'bg-slate-700 text-slate-200',
        pin: {
          in: 'bg-emerald-950/60 text-emerald-300 border-emerald-700',
          out: 'bg-blue-950/60 text-blue-300 border-blue-700',
          ctrl: 'bg-amber-950/60 text-amber-300 border-amber-700',
          io: 'bg-violet-950/60 text-violet-300 border-violet-700',
          nc: 'bg-slate-800 text-slate-500 border-slate-600 border-dashed',
          pwr: 'bg-red-950/60 text-red-300 border-red-700',
        },
      }
    : {
        panel: 'bg-white border-slate-200 text-slate-900',
        header: 'bg-slate-50 border-slate-200',
        title: 'text-slate-800',
        sub: 'text-slate-500',
        muted: 'text-slate-400',
        border: 'border-slate-200',
        list: 'bg-slate-50 border-slate-200',
        groupHead: 'bg-slate-50/95 text-slate-500',
        item: 'bg-white text-slate-700 hover:bg-slate-100 border-slate-200/80',
        itemCode: 'bg-slate-100 text-slate-800',
        itemName: 'text-slate-600',
        input: 'bg-white border-slate-200 text-slate-900 placeholder:text-slate-400',
        body: 'bg-white',
        card: 'bg-slate-50 border-slate-200/80',
        h: 'text-slate-800',
        text: 'text-slate-600',
        chipArea: 'bg-slate-900/5 border-slate-200/80',
        leg: 'bg-slate-400',
        notch: 'bg-slate-200 border-slate-700',
        chipBody: 'bg-slate-900 border-slate-700',
        tableHead: 'bg-slate-100/80 text-slate-700 border-slate-200',
        tableRowA: 'bg-white',
        tableRowB: 'bg-slate-50/60',
        divide: 'divide-slate-100',
        pinNo: 'text-slate-400',
        note: 'bg-amber-50 border-amber-200 text-amber-900',
        appNote: 'bg-indigo-50/70 border-indigo-200/80 text-indigo-900',
        closeX: 'text-slate-400 hover:text-slate-700 hover:bg-slate-200',
        closeBtn: 'bg-slate-800 hover:bg-slate-900 text-white',
        badge: 'bg-indigo-100 text-indigo-700',
        catBadge: 'bg-slate-200/80 text-slate-700',
        pin: {
          in: 'bg-emerald-50 text-emerald-700 border-emerald-300',
          out: 'bg-blue-50 text-blue-700 border-blue-300',
          ctrl: 'bg-amber-50 text-amber-700 border-amber-300',
          io: 'bg-violet-50 text-violet-700 border-violet-300',
          nc: 'bg-slate-50 text-slate-400 border-slate-300 border-dashed',
          pwr: 'bg-red-50 text-red-700 border-red-300',
        },
      };
}
type Theme = ReturnType<typeof themeOf>;

const LEGEND: { type: ICPin['type']; dot: string; key: string }[] = [
  { type: 'in', dot: 'bg-emerald-500', key: 'datasheet.legendIn' },
  { type: 'out', dot: 'bg-blue-500', key: 'datasheet.legendOut' },
  { type: 'ctrl', dot: 'bg-amber-500', key: 'datasheet.legendCtrl' },
  { type: 'pwr', dot: 'bg-red-500', key: 'datasheet.legendPower' },
  { type: 'io', dot: 'bg-violet-500', key: 'datasheet.legendIo' },
  { type: 'nc', dot: 'bg-slate-400', key: 'datasheet.legendNc' },
];

/** Tooltip of a pin: "Pin 3 (1Y): Output 1Y" */
const pinTip = (p: ICPin) => tc('datasheet.pinTip', { pin: p.pin, label: p.label, desc: p.desc });

/** One pin of the DIP drawing: number, label badge and leg, mirrored on the right side */
function PinRow({ p, side, th }: { p: ICPin; side: 'left' | 'right'; th: Theme }) {
  const no = (
    <span className={`text-[10px] font-mono w-4 shrink-0 ${side === 'left' ? 'text-right' : 'text-left'} ${th.pinNo}`}>{p.pin}</span>
  );
  const badge = (
    <span
      className={`w-16 sm:w-[68px] shrink-0 py-0.5 rounded font-mono font-bold text-[10px] sm:text-[11px] border shadow-2xs truncate text-center ${th.pin[p.type]}`}
    >
      {p.label}
    </span>
  );
  const leg = <div className={`w-3.5 sm:w-4 h-1 rounded-sm shrink-0 ${th.leg}`} />;
  return (
    <div className="flex items-center gap-1.5 sm:gap-2 h-7" title={pinTip(p)} data-datasheet-pin={p.pin}>
      {side === 'left' ? [no, badge, leg] : [leg, badge, no]}
    </div>
  );
}

/** The DIP package seen from the top: pin 1 top-left, counting down the left side and up the right side */
function ChipDrawing({ ds, th }: { ds: ICDatasheet; th: Theme }) {
  const half = Math.ceil(ds.pins.length / 2);
  const left = ds.pins.slice(0, half);
  const right = ds.pins.slice(half).reverse();
  return (
    <div className={`p-4 rounded-2xl border flex justify-center items-center overflow-x-auto ${th.chipArea}`}>
      <div className="flex items-stretch gap-1 sm:gap-2">
        <div className="flex flex-col justify-around py-3 items-end">
          {left.map((p) => (
            <PinRow key={p.pin} p={p} side="left" th={th} />
          ))}
        </div>
        <div className={`w-36 sm:w-44 rounded-xl border-2 shadow-xl py-4 px-3 flex flex-col items-center justify-between relative text-center shrink-0 ${th.chipBody}`}>
          <div className={`w-8 h-4 rounded-b-full border-b-2 mb-2 -mt-4 shadow-inner ${th.notch}`} />
          <div className="my-auto space-y-1">
            <p className="font-mono font-extrabold text-slate-100 text-sm tracking-wider">{ds.code}</p>
            <p className="text-[9px] font-mono text-slate-400 tracking-wide">{tc('datasheet.package', { pins: ds.pins.length })}</p>
            <p className="text-[9px] text-indigo-300 tracking-wide">{tc('datasheet.topView')}</p>
          </div>
          {/* Pin 1 mark: the top-left corner, next to pin 1 */}
          <div className="absolute top-2 left-2 w-2 h-2 rounded-full bg-slate-500" title={tc('datasheet.pin1Dot')} />
        </div>
        <div className="flex flex-col justify-around py-3 items-start">
          {right.map((p) => (
            <PinRow key={p.pin} p={p} side="right" th={th} />
          ))}
        </div>
      </div>
    </div>
  );
}

/** Pin table in pin order: 1 .. n/2 in the first column, the rest in the second; long descriptions wrap */
function PinTable({ ds, th }: { ds: ICDatasheet; th: Theme }) {
  const half = Math.ceil(ds.pins.length / 2);
  const column = (pins: ICPin[]) => (
    <div className={`divide-y ${th.divide}`}>
      {pins.map((p) => (
        <div key={p.pin} className="px-3.5 py-1.5 flex items-start gap-2.5 text-[11px]">
          <span className={`w-5 shrink-0 text-right font-mono font-bold ${th.pinNo}`}>{p.pin}</span>
          <span className={`w-16 shrink-0 font-mono font-bold break-all ${th.h}`}>{p.label}</span>
          <span className={`flex-1 ${th.text}`}>{p.desc}</span>
        </div>
      ))}
    </div>
  );
  return (
    <div data-datasheet-pin-table className={`mt-3 overflow-hidden border rounded-2xl shadow-2xs ${th.border}`}>
      <div className={`px-4 py-2 border-b text-[11px] font-bold uppercase tracking-wider flex items-center justify-between ${th.tableHead}`}>
        <span>{tc('datasheet.pinTable')}</span>
        <span className={`text-[10px] font-normal normal-case ${th.muted}`}>{tc('datasheet.pinCount', { pins: ds.pins.length })}</span>
      </div>
      <div className={`grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x ${th.divide} ${th.body}`}>
        {column(ds.pins.slice(0, half))}
        {column(ds.pins.slice(half))}
      </div>
    </div>
  );
}

/** The selected sheet */
function SheetView({ ds, th, onAdd }: { ds: ICDatasheet; th: Theme; onAdd: DatasheetModalProps['onAdd'] }) {
  const h4 = `text-xs font-bold uppercase tracking-wider ${th.h}`;
  return (
    <div data-datasheet-sheet={ds.id} className={`flex-1 overflow-y-auto p-5 sm:p-7 space-y-6 ${th.body}`}>
      <div className={`flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl border ${th.card}`}>
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1 flex-wrap">
            <h2 className={`text-xl font-extrabold font-mono tracking-tight ${th.title}`}>{ds.code}</h2>
            <span className={`px-2.5 py-0.5 font-bold text-xs rounded-full ${th.badge}`}>{tc('datasheet.package', { pins: ds.pins.length })}</span>
            <span className={`px-2.5 py-0.5 font-semibold text-xs rounded-full ${th.catBadge}`}>{ds.category}</span>
          </div>
          <p className={`text-xs font-medium ${th.text}`}>{ds.name}</p>
        </div>
        {ds.simulatorCompType && (
          <button
            data-datasheet-add
            onClick={() => ds.simulatorCompType && onAdd(ds.simulatorCompType, ds.simulatorSetup)}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-2 transition-colors shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>{ds.simulatorNote ? tc('datasheet.addSimplified') : tc('datasheet.add')}</span>
          </button>
        )}
      </div>

      {ds.simulatorNote && (
        <div className={`p-3 rounded-xl border text-xs leading-relaxed ${th.note}`}>
          <strong>{tc('datasheet.differs')}</strong> {ds.simulatorNote}
        </div>
      )}

      <div>
        <h4 className={`${h4} mb-1.5`}>{tc('datasheet.overview')}</h4>
        <p className={`text-xs leading-relaxed p-3 rounded-xl border ${th.card} ${th.text}`}>{ds.description}</p>
      </div>

      <div>
        <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
          <h4 className={`${h4} flex items-center gap-2`}>
            <Cpu className="w-4 h-4 text-indigo-500" />
            <span>{tc('datasheet.pinout')}</span>
          </h4>
          <div className={`flex items-center gap-3 text-[10px] font-medium flex-wrap ${th.sub}`}>
            {LEGEND.filter((l) => l.type !== 'io' && l.type !== 'nc' || ds.pins.some((p) => p.type === l.type)).map((l) => (
              <span key={l.type} className="flex items-center gap-1">
                <span className={`w-2.5 h-2.5 rounded-full inline-block ${l.dot}`} /> {tc(l.key)}
              </span>
            ))}
          </div>
        </div>
        <ChipDrawing ds={ds} th={th} />
        <PinTable ds={ds} th={th} />
      </div>

      {ds.truthTableRows.length > 0 && (
        <div>
          <h4 className={`${h4} mb-2`}>{tc('datasheet.truthTable')}</h4>
          <div className={`overflow-x-auto border rounded-2xl shadow-2xs ${th.border}`}>
            <table className="w-full text-xs text-left">
              <thead className={`font-bold border-b ${th.tableHead}`}>
                <tr>
                  {ds.truthTableHeaders.map((head, i) => (
                    <th key={i} className="px-3.5 py-2 font-mono text-[11px]">
                      {head}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={`divide-y font-mono text-[11px] ${th.divide}`}>
                {ds.truthTableRows.map((row, r) => (
                  <tr key={r} className={r % 2 === 0 ? th.tableRowA : th.tableRowB}>
                    {row.map((cell, c) => (
                      <td key={c} className={`px-3.5 py-2 whitespace-nowrap ${th.text}`}>
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ds.features.length > 0 && (
        <div>
          <h4 className={`${h4} mb-2`}>{tc('datasheet.features')}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {ds.features.map((feat, i) => (
              <div key={i} className={`p-2.5 rounded-xl border flex items-start gap-2 text-xs ${th.card} ${th.text}`}>
                <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                <span>{feat}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {ds.applicationNotes && (
        <div className={`p-4 border rounded-2xl text-xs leading-relaxed ${th.appNote}`}>
          💡 <strong>{ds.generated ? tc('datasheet.basicSheet') : tc('datasheet.appNote')}</strong> {ds.applicationNotes}
        </div>
      )}
    </div>
  );
}

export default function DatasheetModal({ dark, onClose, onAdd }: DatasheetModalProps) {
  const { i18n } = useTranslation(); // re-render on a language change
  const language = currentLanguage();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(lastSheetId);
  const th = themeOf(dark);

  // Escape closes the window (the canvas shortcuts are off while it is open); the parent makes a new onClose on every
  // render, the listener reads the current one
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const sheets = useMemo(() => DATASHEETS.map((d) => localizedDatasheet(d, language)), [language]);
  // The sheets that match the search; the right pane shows the selected one, or the first match when the selection
  // is filtered out, or nothing when no sheet matches
  const list = sheets.filter((ds) => datasheetMatches(ds, search, language));
  const active = list.find((ds) => ds.id === selectedId) ?? list[0];
  useEffect(() => {
    lastSheetId = selectedId;
  }, [selectedId]);

  return (
    <div
      data-datasheet-modal
      lang={i18n.language}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`rounded-3xl shadow-2xl border max-w-5xl w-full h-[88vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150 ${th.panel}`}>
        {/* Header */}
        <div className={`p-4 sm:p-5 border-b flex items-center justify-between ${th.header}`}>
          <div className="flex items-center gap-3">
            <div className={`p-2.5 rounded-2xl shadow-xs ${th.badge}`}>
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h3 className={`font-extrabold text-base flex items-center gap-2 ${th.title}`}>
                {tc('datasheet.title')}
                <span className={`px-2 py-0.5 text-[10px] font-mono font-bold rounded-full ${th.badge}`}>{tc('datasheet.badge')}</span>
              </h3>
              <p className={`text-xs ${th.sub}`}>{tc('datasheet.subtitle')}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            title={tc('dialog.close')}
            aria-label={tc('dialog.close')}
            className={`p-1.5 rounded-xl cursor-pointer transition-colors ${th.closeX}`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 flex overflow-hidden">
          {/* The list */}
          <div className={`w-72 sm:w-80 border-r flex flex-col shrink-0 ${th.list}`}>
            <div className={`p-3 border-b ${th.border}`}>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder={tc('datasheet.search')}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className={`w-full pl-8 pr-3 py-1.5 border rounded-xl text-xs focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-medium ${th.input}`}
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-2 pb-2">
              {list.length === 0 && (
                <p data-datasheet-empty className={`px-2 py-6 text-center text-xs ${th.sub}`}>
                  {tc('datasheet.noMatch', { query: search.trim() })}
                </p>
              )}
              {DATASHEET_GROUPS.map((group) => {
                const inGroup = list.filter((ds) => datasheetGroup(ds) === group);
                if (inGroup.length === 0) return null;
                const groupTitle = datasheetGroupTitle(group, language);
                return (
                  <div key={group} data-datasheet-group={group}>
                    <div className={`sticky top-0 z-10 -mx-2 px-3 pt-2.5 pb-1.5 backdrop-blur-xs text-[10px] font-bold uppercase tracking-wider flex items-center justify-between ${th.groupHead}`}>
                      <span>{groupTitle}</span>
                      <span className="font-mono font-semibold">{inGroup.length}</span>
                    </div>
                    <div className="space-y-1">
                      {inGroup.map((ds) => {
                        const selected = ds.id === active?.id;
                        return (
                          <button
                            key={ds.id}
                            data-datasheet-item={ds.id}
                            onClick={() => setSelectedId(ds.id)}
                            title={ds.name}
                            className={`w-full text-left p-2.5 rounded-xl transition-all cursor-pointer border ${
                              selected ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs' : th.item
                            }`}
                          >
                            <div className="flex items-center justify-between mb-1 gap-2">
                              <span className={`font-mono font-extrabold text-xs px-2 py-0.5 rounded-md ${selected ? 'bg-indigo-700/60 text-white' : th.itemCode}`}>
                                {ds.code}
                              </span>
                              {ds.category !== groupTitle && (
                                <span className={`text-[10px] font-semibold truncate ${selected ? 'text-indigo-200' : th.muted}`}>{ds.category}</span>
                              )}
                            </div>
                            <p className={`text-[11px] line-clamp-2 font-medium ${selected ? 'text-indigo-100' : th.itemName}`}>{ds.name}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* The selected sheet */}
          {active ? (
            <SheetView ds={active} th={th} onAdd={onAdd} />
          ) : (
            <div className={`flex-1 flex items-center justify-center p-8 text-xs ${th.body} ${th.muted}`}>{tc('datasheet.noMatchPane')}</div>
          )}
        </div>

        {/* Footer */}
        <div className={`p-4 border-t flex items-center justify-between ${th.header}`}>
          <span className={`text-xs ${th.sub}`}>{tc('datasheet.footer', { n: DATASHEETS.length })}</span>
          <button onClick={onClose} className={`px-5 py-2 font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs ${th.closeBtn}`}>
            {tc('dialog.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
