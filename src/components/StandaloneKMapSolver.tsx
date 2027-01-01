import React, { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { LogicValue } from '../types/logic';
import { solveKMap, getGridConfig } from '../utils/kmapSolver';
import { extractVariables, evaluateExpression } from '../utils/booleanParser';
import { Copy, Check, RotateCcw } from 'lucide-react';
import { tp } from './panelText';

interface StandaloneKMapSolverProps {
  initialValues?: Record<number, LogicValue>;
  initialNumVars?: number;
  isDark?: boolean;
}

/**
 * Group colours: the dot in a covered cell, the outline of the highlighted group and the term badge.
 * The class names are written out in full so that Tailwind keeps them.
 */
const SWATCHES = [
  { dot: 'bg-blue-500', ring: 'ring-blue-500', light: 'bg-blue-100 text-blue-800', dark: 'bg-blue-500/20 text-blue-200' },
  { dot: 'bg-emerald-500', ring: 'ring-emerald-500', light: 'bg-emerald-100 text-emerald-800', dark: 'bg-emerald-500/20 text-emerald-200' },
  { dot: 'bg-amber-500', ring: 'ring-amber-500', light: 'bg-amber-100 text-amber-800', dark: 'bg-amber-500/20 text-amber-200' },
  { dot: 'bg-rose-500', ring: 'ring-rose-500', light: 'bg-rose-100 text-rose-800', dark: 'bg-rose-500/20 text-rose-200' },
  { dot: 'bg-teal-500', ring: 'ring-teal-500', light: 'bg-teal-100 text-teal-800', dark: 'bg-teal-500/20 text-teal-200' },
  { dot: 'bg-indigo-500', ring: 'ring-indigo-500', light: 'bg-indigo-100 text-indigo-800', dark: 'bg-indigo-500/20 text-indigo-200' },
  { dot: 'bg-orange-500', ring: 'ring-orange-500', light: 'bg-orange-100 text-orange-800', dark: 'bg-orange-500/20 text-orange-200' },
  { dot: 'bg-cyan-500', ring: 'ring-cyan-500', light: 'bg-cyan-100 text-cyan-800', dark: 'bg-cyan-500/20 text-cyan-200' },
];

export const StandaloneKMapSolver: React.FC<StandaloneKMapSolverProps> = ({
  initialValues,
  initialNumVars = 4,
  isDark = false,
}) => {
  useTranslation(); // re-render on a language change
  const [numVars, setNumVars] = useState<number>(initialNumVars);
  const [inputMode, setInputMode] = useState<'grid' | 'minterms' | 'expression'>('grid');

  // Cell values for K-Map (0, 1, X)
  const [values, setValues] = useState<Record<number, LogicValue>>(() => {
    if (initialValues) return initialValues;
    return {
      0: 1, 2: 1, 8: 1, 10: 1, // default 4 corners example
      1: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0,
      9: 0, 11: 0, 12: 0, 13: 0, 14: 0, 15: 0,
    };
  });

  // Minterm string inputs
  const [mintermsInput, setMintermsInput] = useState<string>('0, 2, 8, 10');
  const [dontCaresInput, setDontCaresInput] = useState<string>('');
  const [mintermError, setMintermError] = useState<string | null>(null);

  // Boolean Expression input
  const [expressionInput, setExpressionInput] = useState<string>("A'B' + CD + A'C");
  const [exprError, setExprError] = useState<string | null>(null);

  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const config = useMemo(() => getGridConfig(numVars), [numVars]);

  // Solver engine: at most 16 cells, so it runs on every render and its explanations follow the UI language
  const solution = solveKMap(values, numVars);

  const activeGroupId = hoveredGroupId ?? selectedGroupId;
  const activeGroupIdx = solution.selectedGroups.findIndex((g) => g.id === activeGroupId);
  const activeSwatch = activeGroupIdx >= 0 ? SWATCHES[activeGroupIdx % SWATCHES.length] : null;

  const toggleCell = (mIndex: number) => {
    setValues((prev) => {
      const cur = prev[mIndex] ?? 0;
      let next: LogicValue = 1;
      if (cur === 0) next = 1;
      else if (cur === 1) next = 'X';
      else next = 0;
      return { ...prev, [mIndex]: next };
    });
  };

  const changeNumVars = (v: number) => {
    setNumVars(v);
    const total = Math.pow(2, v);
    const newVals: Record<number, LogicValue> = {};
    for (let i = 0; i < total; i++) {
      newVals[i] = values[i] ?? 0;
    }
    setValues(newVals);
  };

  // Apply Minterms input
  const applyMinterms = () => {
    const total = Math.pow(2, numVars);
    const newVals: Record<number, LogicValue> = {};
    for (let i = 0; i < total; i++) newVals[i] = 0;

    // Reject anything that is not a whole minterm index of this map instead of silently dropping it
    const bad: string[] = [];
    const parseNums = (str: string) =>
      str
        .split(/[,;\s]+/)
        .filter((s) => s.length > 0)
        .filter((s) => {
          const ok = /^\d+$/.test(s) && Number(s) < total;
          if (!ok) bad.push(s);
          return ok;
        })
        .map(Number);

    const mList = parseNums(mintermsInput);
    const dList = parseNums(dontCaresInput);
    if (bad.length > 0) {
      setMintermError(tp('tools.kmap.badInput', { items: bad.join(', '), vars: numVars, max: total - 1 }));
      return;
    }
    const both = mList.filter((m) => dList.includes(m));
    if (both.length > 0) {
      setMintermError(tp('tools.kmap.inBoth', { items: both.join(', ') }));
      return;
    }
    setMintermError(null);

    mList.forEach((m) => {
      newVals[m] = 1;
    });
    dList.forEach((d) => {
      newVals[d] = 'X';
    });

    setValues(newVals);
  };

  // Apply Boolean expression
  const applyExpression = () => {
    setExprError(null);
    try {
      const vars = extractVariables(expressionInput);
      if (vars.length === 0) {
        setExprError(tp('tools.kmap.noVars'));
        return;
      }

      // The map's variables are A, B, C, D: the size follows the highest letter used ("A + C" needs A, B, C)
      const mapVars = ['A', 'B', 'C', 'D'];
      const unsupported = vars.filter((v) => !mapVars.includes(v));
      if (unsupported.length > 0) {
        setExprError(tp('tools.kmap.unsupportedVars', { vars: unsupported.join(', ') }));
        return;
      }
      const neededVars = Math.max(2, ...vars.map((v) => mapVars.indexOf(v) + 1));
      if (neededVars !== numVars) {
        setNumVars(neededVars);
      }

      const total = Math.pow(2, neededVars);
      const activeVarNames = ['A', 'B', 'C', 'D'].slice(0, neededVars);
      const newVals: Record<number, LogicValue> = {};

      for (let i = 0; i < total; i++) {
        const bin = i.toString(2).padStart(neededVars, '0');
        const varValues: Record<string, number> = {};
        for (let v = 0; v < neededVars; v++) {
          varValues[activeVarNames[v]] = parseInt(bin[v], 10);
        }
        const out = evaluateExpression(expressionInput, varValues);
        newVals[i] = out as LogicValue;
      }

      setValues(newVals);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : tp('tools.kmap.syntaxError');
      setExprError(msg);
    }
  };

  const clearAll = () => {
    const total = Math.pow(2, numVars);
    const reset: Record<number, LogicValue> = {};
    for (let i = 0; i < total; i++) reset[i] = 0;
    setValues(reset);
    setMintermsInput('');
    setDontCaresInput('');
    setSelectedGroupId(null);
  };

  const togglePin = (id: string) => setSelectedGroupId((prev) => (prev === id ? null : id));

  // Theme classes: the solver sits in the app's own tool dialog, in the light or the dark theme
  const th = isDark
    ? {
        muted: 'text-slate-400',
        strong: 'text-slate-100',
        panel: 'bg-slate-950/50 border-slate-800',
        line: 'border-slate-800',
        input: 'bg-slate-950 border-slate-700 text-slate-100 focus:border-blue-500',
        seg: 'bg-slate-950 border-slate-700',
        segOn: 'bg-slate-700 text-white',
        segOff: 'text-slate-400 hover:text-slate-100',
        tab: 'text-slate-400 hover:text-slate-100 border-transparent',
        tabOn: 'text-blue-300 border-blue-400',
        chip: 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200',
        copy: 'text-slate-500 hover:text-slate-100 hover:bg-slate-700',
        warn: 'bg-red-950/60 border-red-800 text-red-300',
        primary: 'bg-blue-600 hover:bg-blue-500 text-white',
        accent: 'text-blue-300',
        // map
        mapLine: 'border-slate-700',
        mapHead: 'bg-slate-800/80 text-slate-300',
        mapCorner: 'bg-slate-800 text-slate-300',
        cell0: 'bg-slate-900 hover:bg-slate-800',
        cell1: 'bg-blue-500/15 hover:bg-blue-500/25',
        cellX: 'bg-amber-500/10 hover:bg-amber-500/20',
        val0: 'text-slate-600',
        val1: 'text-blue-300',
        valX: 'text-amber-300',
        index: 'text-slate-500',
        // groups
        group: 'border-slate-800 hover:bg-slate-800/60',
        groupOn: 'border-blue-500/60 bg-blue-500/10',
        term: 'hover:bg-slate-700',
        termOn: 'bg-blue-600 text-white',
      }
    : {
        muted: 'text-slate-500',
        strong: 'text-slate-900',
        panel: 'bg-slate-50 border-slate-200',
        line: 'border-slate-200',
        input: 'bg-white border-slate-300 text-slate-900 focus:border-blue-500',
        seg: 'bg-slate-100 border-slate-200',
        segOn: 'bg-white text-blue-700 shadow-xs',
        segOff: 'text-slate-600 hover:text-slate-900',
        tab: 'text-slate-500 hover:text-slate-900 border-transparent',
        tabOn: 'text-blue-700 border-blue-600',
        chip: 'bg-white hover:bg-blue-50 border-slate-200 text-slate-700',
        copy: 'text-slate-400 hover:text-slate-900 hover:bg-slate-200',
        warn: 'bg-red-50 border-red-200 text-red-700',
        primary: 'bg-blue-600 hover:bg-blue-700 text-white',
        accent: 'text-blue-700',
        // map
        mapLine: 'border-slate-300',
        mapHead: 'bg-slate-100 text-slate-600',
        mapCorner: 'bg-slate-200/80 text-slate-600',
        cell0: 'bg-white hover:bg-slate-50',
        cell1: 'bg-blue-50 hover:bg-blue-100',
        cellX: 'bg-amber-50 hover:bg-amber-100',
        val0: 'text-slate-300',
        val1: 'text-blue-700',
        valX: 'text-amber-700',
        index: 'text-slate-400',
        // groups
        group: 'border-slate-200 hover:bg-slate-50',
        groupOn: 'border-blue-400 bg-blue-50/70',
        term: 'hover:bg-blue-100',
        termOn: 'bg-blue-600 text-white',
      };
  const inputCls = `w-full border rounded-md px-2.5 py-1.5 font-mono text-sm focus:outline-none transition-colors ${th.input}`;
  const labelCls = `text-xs font-medium ${th.muted}`;
  const segBtn = (on: boolean) =>
    `px-2.5 py-1 rounded text-xs font-semibold cursor-pointer transition-colors select-none ${on ? th.segOn : th.segOff}`;
  const primaryBtn = `px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer transition-colors shrink-0 ${th.primary}`;
  const badge = (idx: number) => {
    const s = SWATCHES[idx % SWATCHES.length];
    return isDark ? s.dark : s.light;
  };

  const copyButton = (id: string, text: string) => (
    <button
      type="button"
      data-kmap-copy={id}
      title={tp('tools.kmap.copy')}
      onClick={() => {
        navigator.clipboard?.writeText(text).catch(() => {});
        setCopied(id);
        window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1200);
      }}
      className={`p-1 rounded cursor-pointer transition-colors ${th.copy}`}
    >
      {copied === id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
    </button>
  );

  const errorBox = (msg: string) => (
    <div className={`px-3 py-2 border rounded-md text-xs font-semibold ${th.warn}`}>{msg}</div>
  );

  // The corner cells and the wrapped edges are neighbours too; the note names the cells of this map size
  const adjacencyNote =
    numVars === 4 ? tp('tools.kmap.torusText4') : numVars === 3 ? tp('tools.kmap.torusText3') : tp('tools.kmap.torusText2');

  return (
    <div className="space-y-3 text-sm" data-kmap>
      {/* Tabs (how the map is filled) with the variable count and Clear on the right */}
      <div className={`flex flex-wrap items-end justify-between gap-2 border-b ${th.line}`}>
        <div className="flex gap-1">
          {[
            { id: 'grid' as const, label: tp('tools.kmap.modeGrid') },
            { id: 'minterms' as const, label: tp('tools.kmap.modeMinterms') },
            { id: 'expression' as const, label: tp('tools.kmap.modeExpr') },
          ].map((t) => (
            <button
              key={t.id}
              data-kmap-tab={t.id}
              onClick={() => setInputMode(t.id)}
              className={`px-3 py-1.5 -mb-px border-b-2 text-xs font-semibold cursor-pointer transition-colors select-none ${
                inputMode === t.id ? th.tabOn : th.tab
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 pb-1.5">
          <span className={labelCls}>{tp('tools.kmap.varCountTitle')}</span>
          <div className={`flex items-center gap-0.5 p-0.5 rounded-md border ${th.seg}`}>
            {[2, 3, 4].map((v) => (
              <button
                key={v}
                data-kmap-vars={v}
                title={['A, B', 'A, B, C', 'A, B, C, D'][v - 2]}
                onClick={() => changeNumVars(v)}
                className={`${segBtn(numVars === v)} font-mono`}
              >
                {v}
              </button>
            ))}
          </div>
          <button
            data-kmap-clear
            onClick={clearAll}
            title={tp('tools.kmap.clear')}
            className={`px-2 py-1 rounded-md border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${th.chip}`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{tp('tools.kmap.clear')}</span>
          </button>
        </div>
      </div>

      {/* Minterm list input */}
      {inputMode === 'minterms' && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end">
            <div className="space-y-1">
              <label className={`${labelCls} block`}>
                {tp('tools.kmap.mintermsLabel')} <span className="opacity-70">· {tp('tools.kmap.validRange', { max: Math.pow(2, numVars) - 1 })}</span>
              </label>
              <input
                type="text"
                data-kmap-input="minterms"
                value={mintermsInput}
                onChange={(e) => setMintermsInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applyMinterms()}
                placeholder={tp('tools.kmap.mintermsPlaceholder')}
                className={inputCls}
              />
            </div>
            <div className="space-y-1">
              <label className={`${labelCls} block`}>
                {tp('tools.kmap.dontCaresLabel')} <span className="opacity-70">· {tp('tools.kmap.optional')}</span>
              </label>
              <input
                type="text"
                data-kmap-input="dontcares"
                value={dontCaresInput}
                onChange={(e) => setDontCaresInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applyMinterms()}
                placeholder={tp('tools.kmap.dontCaresPlaceholder')}
                className={inputCls}
              />
            </div>
            <button data-kmap-apply="minterms" onClick={applyMinterms} className={primaryBtn}>
              {tp('tools.kmap.applyMinterms')}
            </button>
          </div>
          {mintermError && errorBox(mintermError)}
        </div>
      )}

      {/* Boolean expression input */}
      {inputMode === 'expression' && (
        <div className="space-y-2">
          <div className="space-y-1">
            <label className={`${labelCls} block`}>{tp('tools.kmap.exprLabel')}</label>
            <div className="flex gap-2">
              <input
                type="text"
                data-kmap-input="expression"
                value={expressionInput}
                onChange={(e) => setExpressionInput(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && applyExpression()}
                placeholder={tp('tools.kmap.exprPlaceholder')}
                className={inputCls}
              />
              <button data-kmap-apply="expression" onClick={applyExpression} className={primaryBtn}>
                {tp('tools.kmap.applyExpr')}
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={labelCls}>{tp('tools.kmap.symbols')}</span>
            {[
              { sym: "'", label: "' (NOT)" },
              { sym: ' + ', label: '+ (OR)' },
              { sym: ' · ', label: '· (AND)' },
              { sym: ' ⊕ ', label: '⊕ (XOR)' },
              { sym: '(', label: '(' },
              { sym: ')', label: ')' },
            ].map((b) => (
              <button
                key={b.label}
                onClick={() => setExpressionInput((p) => p + b.sym)}
                className={`px-2 py-0.5 rounded border font-mono text-xs cursor-pointer transition-colors ${th.chip}`}
              >
                {b.label}
              </button>
            ))}
          </div>
          {exprError && errorBox(exprError)}
        </div>
      )}

      {/* Map on the left, the results on the right */}
      <div className="grid grid-cols-1 md:grid-cols-[auto_1fr] gap-4 items-start">
        <div className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3">
            <span className={`text-xs ${th.muted}`}>
              {tp('tools.kmap.gridHint')} <strong className="font-mono">0 → 1 → X</strong>
            </span>
            <span className={`text-xs font-mono ${th.muted}`} data-kmap-counts>
              1: <strong className={th.val1}>{solution.minterms.length}</strong>
              {solution.dontCares.length > 0 && (
                <>
                  {' '}· X: <strong className={th.valX}>{solution.dontCares.length}</strong>
                </>
              )}
            </span>
          </div>

          <table className={`border-collapse font-mono select-none border ${th.mapLine}`} data-kmap-grid>
            <thead>
              <tr>
                <th className={`relative w-14 h-9 border text-xs font-bold ${th.mapLine} ${th.mapCorner}`}>
                  <span className="absolute bottom-0.5 left-1.5">{config.rowVars.join('')}</span>
                  <span className="opacity-40">/</span>
                  <span className={`absolute top-0.5 right-1.5 ${th.accent}`}>{config.colVars.join('')}</span>
                </th>
                {config.colCodes.map((code) => (
                  <th key={code} className={`w-14 h-9 border text-xs font-bold ${th.mapLine} ${th.mapHead} ${th.accent}`}>
                    {code}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {config.grid.map((rowCells, rIdx) => (
                <tr key={config.rowCodes[rIdx]}>
                  <th className={`w-14 h-14 border text-xs font-bold ${th.mapLine} ${th.mapHead}`}>{config.rowCodes[rIdx]}</th>
                  {rowCells.map((minterm) => {
                    const val = values[minterm] ?? 0;
                    const inActive =
                      activeGroupId !== null &&
                      solution.selectedGroups.some((g) => g.id === activeGroupId && g.cells.includes(minterm));
                    return (
                      <td
                        key={minterm}
                        data-kmap-cell={minterm}
                        onClick={() => toggleCell(minterm)}
                        title={`m${minterm} = ${minterm.toString(2).padStart(numVars, '0')}`}
                        className={`relative w-14 h-14 p-0 border text-center cursor-pointer transition-colors ${th.mapLine} ${
                          val === 1 ? th.cell1 : val === 'X' ? th.cellX : th.cell0
                        } ${inActive && activeSwatch ? `ring-2 ring-inset ${activeSwatch.ring}` : ''}`}
                      >
                        <span className={`absolute top-0.5 left-1 text-[10px] leading-none ${th.index}`}>m{minterm}</span>
                        <span className="absolute top-1 right-1 flex gap-0.5">
                          {solution.selectedGroups.map((g, gIdx) =>
                            g.cells.includes(minterm) ? (
                              <span key={g.id} className={`w-1.5 h-1.5 rounded-full ${SWATCHES[gIdx % SWATCHES.length].dot}`} />
                            ) : null
                          )}
                        </span>
                        <span className={`text-xl font-bold ${val === 1 ? th.val1 : val === 'X' ? th.valX : th.val0}`}>{val}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className={`text-[11px] leading-snug max-w-[18.5rem] ${th.muted}`}>{adjacencyNote}</p>
        </div>

        <div className="space-y-3 min-w-0">
          {/* Minimal SOP and POS */}
          <div className={`grid grid-cols-[max-content_1fr_auto] gap-x-3 gap-y-1.5 px-3 py-2 rounded-md border ${th.panel}`}>
            <span className={`${labelCls} self-center`}>{tp('tools.kmap.sopTitle')}</span>
            <span className={`font-mono text-sm font-bold flex flex-wrap items-center gap-0.5 ${th.strong}`} data-kmap-sop>
              <span className={th.muted}>F =&nbsp;</span>
              {solution.selectedGroups.length > 0 ? (
                solution.selectedGroups.map((grp, idx) => (
                  <React.Fragment key={grp.id}>
                    {idx > 0 && <span className={th.muted}>&nbsp;+&nbsp;</span>}
                    <span
                      onClick={() => togglePin(grp.id)}
                      onMouseEnter={() => setHoveredGroupId(grp.id)}
                      onMouseLeave={() => setHoveredGroupId(null)}
                      title={tp('tools.kmap.termTitle')}
                      className={`px-1 rounded cursor-pointer transition-colors ${activeGroupId === grp.id ? th.termOn : th.term}`}
                    >
                      {grp.term}
                    </span>
                  </React.Fragment>
                ))
              ) : (
                <span>{solution.simplifiedSOP}</span>
              )}
            </span>
            <span className="self-center">{copyButton('sop', `F = ${solution.simplifiedSOP}`)}</span>

            <span className={`${labelCls} self-center`}>{tp('tools.kmap.posTitle')}</span>
            <span className={`font-mono text-sm font-semibold break-all select-all self-center ${th.strong}`} data-kmap-pos>
              <span className={th.muted}>F = </span>
              {solution.simplifiedPOS}
            </span>
            <span className="self-center">{copyButton('pos', `F = ${solution.simplifiedPOS}`)}</span>
          </div>

          {/* Prime implicant groups of the minimal cover */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className={`text-xs font-bold ${th.strong}`}>
                {tp('tools.kmap.groupsTitle', { groups: solution.selectedGroups.length })}
              </h4>
              <span className={`text-xs ${th.muted}`}>{tp('tools.kmap.groupsHint')}</span>
            </div>
            {solution.selectedGroups.length === 0 ? (
              <p className={`text-xs ${th.muted}`}>{tp('tools.kmap.noGroups')}</p>
            ) : (
              <div className="space-y-1.5 max-h-72 overflow-y-auto">
                {solution.selectedGroups.map((grp, idx) => (
                  <div
                    key={grp.id}
                    data-kmap-group={idx}
                    onClick={() => togglePin(grp.id)}
                    onMouseEnter={() => setHoveredGroupId(grp.id)}
                    onMouseLeave={() => setHoveredGroupId(null)}
                    className={`px-2.5 py-1.5 rounded-md border cursor-pointer transition-colors ${
                      activeGroupId === grp.id ? th.groupOn : th.group
                    }`}
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${SWATCHES[idx % SWATCHES.length].dot}`} />
                      <span className={`px-1.5 rounded font-mono text-xs font-bold ${badge(idx)}`}>{grp.term}</span>
                      <span className={`text-xs font-semibold ${th.strong}`}>
                        {tp('tools.kmap.groupSize', { size: grp.cells.length })}
                      </span>
                      <span className={`text-[11px] font-mono ${th.muted}`}>[{grp.cells.map((c) => `m${c}`).join(', ')}]</span>
                      {selectedGroupId === grp.id && (
                        <span className={`ml-auto text-[10px] font-bold ${th.accent}`}>{tp('tools.kmap.pinned')}</span>
                      )}
                    </div>
                    <p className={`text-xs leading-snug mt-0.5 ${th.muted}`}>{grp.explanation}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
