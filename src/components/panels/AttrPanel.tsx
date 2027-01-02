import { Fragment } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { tc } from '../canvasText';
import { AttrSelect } from '../AttrSelect';
import { formatEng, getPart, parseEng, partFixedLabel } from '../../parts';
import type { GatesDialogRequest } from '../../hdlGates';
import { APPEARANCE_STYLE_OPTIONS, appearanceWithStyle } from '../../utils/appearanceEdit';
import { getComponentAttributes, parseHexAttr, parseIntAttr, resolveAttrOptions, type AttrDef, type AttrValue } from '../../utils/componentAttributes';
import { COMPONENT_CATALOG, getImageConfig, imageShownSize } from '../../utils/componentModel';
import { MAX_PART_DELAY, parseDelayInput, partDelayDefaults } from '../../utils/partDelay';
import type { SimulationSettings } from '../../utils/simulationSettings';
import { peekSubcircuitDefinition } from '../../utils/subcircuitManager';
import type { CircuitComponentInstance, CustomSubcircuit, SubcircuitAppearance, SubcircuitAppearanceStyle } from '../../types/circuit';

// The attribute panel (attribute table) over the canvas: the label, delay and attributes of the selected part, or the common ones of every selected part of one type, plus the rows of some types (memory contents, IC appearance, terminal, image tools). It folds to its title row; the simulator keeps that, remembered per browser, and unfolds it to edit a text.
export function AttrPanel({ attrPanelCollapsed, setAttrPanelCollapsed, components, selectedCompIds, clockHz, cadTheme, desktopMode, timing, customSubcircuits, handleApplyAttribute, applyAttrRef, showToast, handleSetLabel, handleSetDelay, handleOpenHexEditor, openImagePicker, runImageTool, applySubcircuitAppearance, setAppearanceEditDefId, setPartDialogCompId, setGatesRequest, openTerminalWindow }: {
  attrPanelCollapsed: boolean;
  setAttrPanelCollapsed: (update: (collapsed: boolean) => boolean) => void;
  components: CircuitComponentInstance[];
  selectedCompIds: string[];
  clockHz: number;
  cadTheme: 'light' | 'dark';
  desktopMode: boolean;
  timing: SimulationSettings['timing'];
  customSubcircuits: CustomSubcircuit[];
  handleApplyAttribute: (def: AttrDef, value: AttrValue, targetIds: string[]) => void;
  applyAttrRef: { current: (def: AttrDef, value: AttrValue, targetIds: string[]) => void };
  showToast: (msg: string) => void;
  handleSetLabel: (compId: string, label: string) => void;
  handleSetDelay: (ids: string[], delay: number | null) => void;
  handleOpenHexEditor: (compId?: string) => void;
  openImagePicker: (ids: string[]) => void;
  runImageTool: (compId: string, tool: 'reset' | 'optimize' | 'white') => void;
  applySubcircuitAppearance: (defId: string, appearance: SubcircuitAppearance | undefined) => void;
  setAppearanceEditDefId: (defId: string) => void;
  setPartDialogCompId: (compId: string) => void;
  setGatesRequest: (req: GatesDialogRequest) => void;
  openTerminalWindow: (compId: string) => void;
}) {
  const targets = components.filter((c) => selectedCompIds.includes(c.id));
  if (targets.length === 0 || targets.some((c) => c.type !== targets[0].type)) return null;
  const first = targets[0];
  const meta = COMPONENT_CATALOG[first.type];
  if (!meta) return null;
  const single = targets.length === 1;
  const ids = targets.map((c) => c.id);
  const ctx = { clockHz };
  const defs = getComponentAttributes(first.type).filter((d) => (single || !d.singleOnly) && (!d.visible || targets.every((c) => d.visible!(c))));
  const dark = cadTheme === 'dark';
  const rowLabel = dark ? 'text-slate-400' : 'text-slate-500';
  const fieldCls = `w-full text-[11px] font-mono rounded-md px-1.5 py-1 border outline-none ${
    dark ? 'bg-slate-800 text-slate-200 border-slate-600 focus:border-blue-500' : 'bg-white text-slate-800 border-slate-300 focus:border-blue-500'
  }`;
  const btnCls = (on: boolean) =>
    `px-1.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
      on ? 'bg-blue-600 text-white' : dark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
    }`;
  const title = single ? first.label || meta?.name || first.type : `${targets.length} × ${meta?.name ?? first.type}`;

  const renderValue = (def: AttrDef) => {
    const values = targets.map((c) => def.get(c));
    const common = values.every((v) => v === values[0]) ? values[0] : undefined;
    const options = resolveAttrOptions(def, first, ctx);
    switch (def.kind) {
      case 'select':
        return (
          <AttrSelect
            key={ids.join('|')}
            def={def}
            options={options}
            common={common}
            apply={(v) => handleApplyAttribute(def, v, ids)}
            className={fieldCls}
          />
        );
      case 'buttons':
        return (
          <div className="flex flex-wrap gap-1" title={def.title}>
            {options.map((o) =>
              o.swatch ? (
                <button
                  key={String(o.value)}
                  onClick={() => handleApplyAttribute(def, o.value, ids)}
                  className={`w-4 h-4 rounded-full border cursor-pointer transition-transform ${
                    common === o.value ? `ring-2 ${dark ? 'ring-white' : 'ring-slate-700'} scale-110` : 'opacity-70 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: o.swatch, borderColor: o.swatch }}
                  title={o.title ?? o.label}
                />
              ) : (
                <button
                  key={String(o.value)}
                  onClick={() => handleApplyAttribute(def, o.value, ids)}
                  className={btnCls(common === o.value)}
                  title={o.title}
                >
                  {o.label}
                </button>
              )
            )}
          </div>
        );
      case 'hex': {
        const shown = common === undefined ? '' : Number(common).toString(16);
        return (
          <input
            key={`${ids.join('|')}:${shown}`}
            defaultValue={shown}
            placeholder={common === undefined ? '—' : undefined}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                (e.target as HTMLInputElement).value = shown;
                (e.target as HTMLInputElement).blur();
              }
            }}
            onBlur={(e) => {
              if (e.target.value.trim() === '' && common === undefined) return;
              const n = parseHexAttr(e.target.value);
              if (n === undefined) {
                e.target.value = shown;
                showToast(tc('attr.badHex'));
                return;
              }
              handleApplyAttribute(def, n, ids);
            }}
            className={fieldCls}
            title={def.title}
          />
        );
      }
      case 'int': {
        const shown = common === undefined ? '' : String(common);
        return (
          <input
            key={`${ids.join('|')}:${shown}`}
            defaultValue={shown}
            inputMode="numeric"
            placeholder={common === undefined ? '—' : undefined}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                (e.target as HTMLInputElement).value = shown;
                (e.target as HTMLInputElement).blur();
              }
            }}
            onBlur={(e) => {
              if (e.target.value.trim() === '' && common === undefined) return;
              const n = parseIntAttr(e.target.value);
              if (n === undefined) {
                e.target.value = shown;
                showToast(tc('attr.badInt'));
                return;
              }
              handleApplyAttribute(def, n, ids);
            }}
            className={fieldCls}
            title={def.title}
          />
        );
      }
      case 'multiline': {
        // Text box: Enter is a new line; Ctrl+Enter or leaving the box applies, Escape undoes the typing
        const shown = common === undefined ? '' : String(common);
        return (
          <textarea
            id={`attr-${def.key}`}
            key={`${ids.join('|')}:${shown}`}
            defaultValue={shown}
            rows={Math.min(6, Math.max(2, shown.split('\n').length))}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.target as HTMLTextAreaElement).blur();
              if (e.key === 'Escape') {
                (e.target as HTMLTextAreaElement).value = shown;
                (e.target as HTMLTextAreaElement).blur();
              }
            }}
            onBlur={(e) => {
              if (e.target.value === shown) return;
              handleApplyAttribute(def, e.target.value, ids);
            }}
            className={`${fieldCls} font-sans resize-y`}
            title={tc('attr.multilineTip', { title: def.title ?? '' })}
          />
        );
      }
      case 'text': {
        const shown = common === undefined ? '' : String(common);
        return (
          <input
            key={`${ids.join('|')}:${shown}`}
            defaultValue={shown}
            maxLength={def.maxLength}
            placeholder={common === undefined ? '—' : undefined}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                (e.target as HTMLInputElement).value = shown;
                (e.target as HTMLInputElement).blur();
              }
            }}
            onBlur={(e) => {
              if (e.target.value === shown || (e.target.value.trim() === '' && common === undefined)) return;
              handleApplyAttribute(def, e.target.value, ids);
            }}
            className={fieldCls}
            title={def.title}
          />
        );
      }
      case 'eng': {
        // Resistance / capacitance: free text (10k, 4.7uF; a bare number is the stored kΩ / pF) plus presets
        const unit = def.unit ?? 'kohm';
        const shown = common === undefined ? '' : formatEng(Number(common), unit);
        const listId = `eng-${def.key}`;
        return (
          <>
            <input
              key={`${ids.join('|')}:${shown}`}
              defaultValue={shown}
              list={listId}
              placeholder={common === undefined ? '—' : undefined}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') {
                  (e.target as HTMLInputElement).value = shown;
                  (e.target as HTMLInputElement).blur();
                }
              }}
              onBlur={(e) => {
                const text = e.target.value.trim();
                if (text === shown || (text === '' && common === undefined)) return;
                const n = parseEng(text, unit);
                if (n === undefined) {
                  e.target.value = shown;
                  showToast(unit === 'kohm' ? tc('attr.badResistance') : tc('attr.badCapacitance'));
                  return;
                }
                handleApplyAttribute(def, n, ids);
              }}
              className={fieldCls}
              title={def.title}
            />
            <datalist id={listId}>
              {options.map((o) => (
                <option key={String(o.value)} value={o.label} />
              ))}
            </datalist>
          </>
        );
      }
      case 'flags': {
        // On when every selected part has the flag; a click sets or clears it on all of them
        const sets = values.map((v) => new Set(String(v).split(',').filter((t) => t !== '')));
        return (
          <div className="flex flex-wrap gap-1" title={def.title}>
            {options.map((o) => {
              const on = sets.every((s) => s.has(String(o.value)));
              return (
                <button
                  key={String(o.value)}
                  onClick={() => handleApplyAttribute(def, `${on ? '-' : '+'}${o.value}`, ids)}
                  className={btnCls(on)}
                  title={o.title}
                >
                  {o.label}
                </button>
              );
            })}
          </div>
        );
      }
      case 'editor': {
        // A registry part's own editor; it applies through the ref so a value set after an await
        // (a tool run) reaches the newest state
        const Editor = def.editor;
        const opens = getPart(first.type)?.dialog?.attribute === def.key;
        return Editor && single ? (
          <Editor
            key={first.id}
            comp={first}
            dark={dark}
            apply={(v) => applyAttrRef.current(def, v, ids)}
            notify={(text) => showToast(text)}
            openDialog={opens ? () => setPartDialogCompId(first.id) : undefined}
            expandToGates={
              desktopMode
                ? (req) => setGatesRequest({ kind: 'part', compId: first.id, partName: first.label || (first.state.part as { netlist?: { top?: string } } | undefined)?.netlist?.top || req.language, ...req })
                : undefined
            }
          />
        ) : null;
      }
      case 'info':
        return (
          <span className={`text-[11px] font-mono ${dark ? 'text-slate-300' : 'text-slate-700'}`} title={def.title}>
            {common === undefined ? '—' : typeof common === 'number' ? tc('attr.bits', { bits: common }) : common}
          </span>
        );
      case 'image': {
        // picture source shown as none / "[PNG Data]" / the file's name
        const src = common === undefined ? undefined : String(common);
        const shown =
          src === undefined
            ? '—'
            : src === ''
              ? tc('attr.imageNone')
              : src.startsWith('data:image/')
                ? tc('attr.imageData', { format: (src.slice(11, Math.max(11, src.indexOf(';'))) || tc('attr.imageFallback')).toUpperCase() })
                : (src.split(/[\\/]/).pop() ?? src);
        return (
          <div className="flex items-center gap-1 min-w-0" title={def.title}>
            <span className={`text-[11px] font-mono truncate flex-1 min-w-0 ${dark ? 'text-slate-300' : 'text-slate-700'}`}>{shown}</span>
            <button onClick={() => openImagePicker(ids)} className={btnCls(false)} title={tc('attr.pickImageTip')}>
              {tc('attr.pickImage')}
            </button>
            <button
              onClick={() => handleApplyAttribute(def, '', ids)}
              disabled={values.every((v) => v === '')}
              className={`${btnCls(false)} disabled:opacity-40 disabled:cursor-default`}
              title={tc('attr.removeImageTip')}
            >
              {tc('attr.removeImage')}
            </button>
          </div>
        );
      }
    }
  };

  const contentsRow = single && (first.type === 'ram' || first.type === 'rom' || first.type === 'dualRam') ? (
    <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
      <span className={`text-[11px] font-semibold ${rowLabel}`}>{tc('attr.contents')}</span>
      <button onClick={() => handleOpenHexEditor(first.id)} className={btnCls(false)} title={tc('attr.contentsTip')}>
        {tc('attr.edit')}
      </button>
    </div>
  ) : null;
  const imageToolsRow = single && first.type === 'image' && (() => {
    const ok = !!imageShownSize(getImageConfig(first).src);
    const cls = `${btnCls(false)} disabled:opacity-40 disabled:cursor-default`;
    return (
      <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
        <span className={`text-[11px] font-semibold ${rowLabel}`}>{tc('attr.tools')}</span>
        <div className="flex flex-wrap gap-1">
          <button disabled={!ok} onClick={() => runImageTool(first.id, 'reset')} className={cls} title={tc('attr.naturalSizeTip')}>
            {tc('attr.naturalSize')}
          </button>
          <button
            disabled={!ok}
            onClick={() => runImageTool(first.id, 'optimize')}
            className={cls}
            title={tc('attr.optimizeTip')}
          >
            {tc('attr.optimize')}
          </button>
          <button
            disabled={!ok}
            onClick={() => runImageTool(first.id, 'white')}
            className={cls}
            title={tc('attr.whiteClearTip')}
          >
            {tc('attr.whiteClear')}
          </button>
        </div>
      </div>
    );
  })();
  const appearDef = first.type === 'subcircuit' && targets.every((c) => c.state.subcircuitId === first.state.subcircuitId)
    ? customSubcircuits.find((d) => d.id === first.state.subcircuitId) ?? peekSubcircuitDefinition(first.state.subcircuitId)
    : undefined;
  const appearanceRows = appearDef && (
    <>
      <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
        <span className={`text-[11px] font-semibold ${rowLabel}`} title={tc('attr.appearanceTip')}>{tc('attr.appearance')}</span>
        <select
          id="attr-appearance"
          value={appearDef.appearance?.style ?? 'chip'}
          onChange={(e) => applySubcircuitAppearance(appearDef.id, appearanceWithStyle(appearDef, e.target.value as SubcircuitAppearanceStyle))}
          className={fieldCls}
        >
          {APPEARANCE_STYLE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value} title={o.title}>{o.label}</option>
          ))}
        </select>
      </div>
      {appearDef.appearance?.style === 'nameStrip' && (
        <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
          <span className={`text-[11px] font-semibold ${rowLabel}`}>{tc('attr.fixedSize')}</span>
          <div className="flex gap-1" title={tc('attr.fixedSizeTip')}>
            {[false, true].map((v) => (
              <button
                key={String(v)}
                onClick={() => applySubcircuitAppearance(appearDef.id, { ...appearDef.appearance!, fixedSize: v || undefined })}
                className={btnCls(!!appearDef.appearance?.fixedSize === v)}
              >
                {v ? tc('attr.yes') : tc('attr.no')}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
        <span className={`text-[11px] font-semibold ${rowLabel}`}>{tc('attr.drawing')}</span>
        <button id="attr-appearance-edit" onClick={() => setAppearanceEditDefId(appearDef.id)} className={btnCls(false)} title={tc('attr.editAppearanceTip')}>
          {tc('side.editAppearance')}
        </button>
      </div>
    </>
  );
  // Delay (Aşama 7g-3b): empty = the type's default, shown as the placeholder (a range when outputs differ);
  // dimmed in unit-delay mode, where the engine ignores it
  const delayDefaults = partDelayDefaults(targets);
  const delayValues = targets.map((c) => c.state.delay);
  const delayCommon = delayValues.every((v) => v === delayValues[0]) ? delayValues[0] : 'mixed';
  const delayText = typeof delayCommon === 'number' ? String(delayCommon) : '';
  const unitTiming = timing !== 'timed';
  const delayRow = delayDefaults && (
    <div className={`grid grid-cols-[5.5rem_1fr] items-center gap-2 ${unitTiming ? 'opacity-50' : ''}`}>
      <span className={`text-[11px] font-semibold ${rowLabel}`} title={tc('attr.delayTip')}>{tc('attr.delay')}</span>
      <input
        id="attr-delay"
        key={`${ids.join(',')}:${String(delayCommon)}`}
        defaultValue={delayText}
        inputMode="numeric"
        onChange={(e) => {
          e.currentTarget.dataset.edited = '1';
        }}
        placeholder={
          delayCommon === 'mixed'
            ? tc('attr.delayMixed')
            : delayDefaults.min === delayDefaults.max
              ? String(delayDefaults.min)
              : `${delayDefaults.min}–${delayDefaults.max}`
        }
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            (e.target as HTMLInputElement).value = delayText;
            delete (e.target as HTMLInputElement).dataset.edited;
            (e.target as HTMLInputElement).blur();
          }
        }}
        onBlur={(e) => {
          const input = e.target;
          // Unchanged text: no edit. With mixed values the field starts empty, so emptying it after an
          // edit clears every part's delay, while just leaving it changes nothing.
          if (input.value.trim() === delayText && !(delayCommon === 'mixed' && input.dataset.edited)) return;
          const delay = parseDelayInput(input.value);
          if (delay === undefined) {
            input.value = delayText;
            delete input.dataset.edited;
            showToast(tc('attr.delayInvalid', { max: MAX_PART_DELAY }));
            return;
          }
          handleSetDelay(ids, delay);
        }}
        className={fieldCls}
        title={unitTiming ? `${tc('attr.delayTip')}\n${tc('attr.delayUnitTip')}` : tc('attr.delayTip')}
      />
    </div>
  );
  const terminalRow = single && first.type === 'telnet' && (
    <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
      <span className={`text-[11px] font-semibold ${rowLabel}`}>Terminal</span>
      <button onClick={() => openTerminalWindow(first.id)} className={btnCls(false)} title={tc('attr.terminalTip')}>
        {tc('attr.open')}
      </button>
    </div>
  );

  return (
    <div
      className={`absolute top-16 right-4 z-30 w-72 max-w-[calc(100%-2rem)] max-h-[calc(100%-9rem)] flex flex-col rounded-2xl border shadow-xl backdrop-blur-md text-xs animate-in fade-in duration-150 ${
        dark ? 'bg-slate-900/95 border-slate-700 text-slate-100' : 'bg-white/95 border-slate-200 text-slate-900'
      }`}
      onMouseDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      <button
        onClick={() => {
          setAttrPanelCollapsed((v) => {
            try {
              localStorage.setItem('lds.attrPanelCollapsed', v ? '0' : '1');
            } catch {
              /* storage blocked: the panel just doesn't remember */
            }
            return !v;
          });
        }}
        className={`flex items-center gap-2 px-3 py-2 text-left cursor-pointer ${attrPanelCollapsed ? '' : `border-b ${dark ? 'border-slate-700' : 'border-slate-200'}`}`}
        title={attrPanelCollapsed ? tc('attr.show') : tc('attr.hide')}
      >
        <SlidersHorizontal className="w-3.5 h-3.5 text-blue-500 shrink-0" />
        <span className="font-extrabold shrink-0">{tc('attr.title')}</span>
        <span className={`truncate min-w-0 flex-1 ${rowLabel}`}>{title}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform ${attrPanelCollapsed ? '-rotate-90' : ''}`} />
      </button>
      {!attrPanelCollapsed && (
        <div className="overflow-y-auto px-3 py-2 space-y-2">
          {single && !getPart(first.type)?.noLabel && (
            <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
              <span className={`text-[11px] font-semibold ${rowLabel}`}>{tc('attr.label')}</span>
              <input
                key={`${first.id}:${first.label || ''}`}
                defaultValue={first.label || ''}
                placeholder={meta?.name}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') {
                    (e.target as HTMLInputElement).value = first.label || '';
                    (e.target as HTMLInputElement).blur();
                  }
                }}
                onBlur={(e) => handleSetLabel(first.id, e.target.value.trim())}
                className={`${fieldCls} font-sans`}
                readOnly={partFixedLabel(first.type) !== undefined}
                title={partFixedLabel(first.type) !== undefined ? tc('attr.labelFixedTip') : tc('attr.labelTip')}
              />
            </div>
          )}
          {delayRow}
          {defs.map((def) => (
            <Fragment key={def.key}>
              {/* RAM / ROM contents: just above the label placement row */}
              {def.key === 'labelPos' && contentsRow}
              <div className={def.stacked ? 'space-y-1' : 'grid grid-cols-[5.5rem_1fr] items-center gap-2'}>
                <span className={`text-[11px] font-semibold ${rowLabel}`} title={def.title}>{def.label}</span>
                {renderValue(def)}
              </div>
            </Fragment>
          ))}
          {appearanceRows}
          {terminalRow}
          {imageToolsRow}
          {defs.length === 0 && !single && (
            <p className={`text-[11px] ${rowLabel}`}>{tc('attr.noCommon')}</p>
          )}
        </div>
      )}
    </div>
  );
}
