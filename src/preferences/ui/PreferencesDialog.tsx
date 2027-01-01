// The Settings > Preferences… window: a list of sections on the left (Display, Top bar tools, Performance; a new
// section is one more SECTIONS entry and one more panel) and the section's settings on the right. The toolbox icon style lives in the
// preferences store; theme, language, canvas pattern and the component palette are the app's own state, which the
// caller passes in with its setters, so the window and the old controls always show the same value. The backdrop is
// not blurred, so a change shows at once in the window behind.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Gauge, Monitor, PanelTop, RotateCcw, Settings, X, type LucideIcon } from 'lucide-react';
import { SUPPORTED_LANGUAGES, currentLanguage, setLanguage } from '../../i18n';
import { ToolboxIconInStyle } from '../../components/icons/toolboxIcons';
import { tc } from '../../components/canvasText';
import { RIBBON_TOOLS, type RibbonToolGroup } from '../../components/ribbonTools';
import {
  DEFAULT_RIBBON_HIDDEN,
  PREFERENCES_NAMESPACE,
  TOOLBOX_ICON_STYLES,
  setPreference,
  setRibbonToolShown,
  usePreference,
  type ToolboxIconStyle,
} from '../index';

export type GridPattern = 'dots' | 'lines' | 'clean';
/** The component palette: the full library, folded to its strip of group icons, or not on screen at all */
export type ToolboxMode = 'shown' | 'collapsed' | 'hidden';

export interface PreferencesDialogProps {
  dark: boolean;
  onClose: () => void;
  onThemeChange: (theme: 'light' | 'dark') => void;
  gridMode: GridPattern;
  onGridModeChange: (mode: GridPattern) => void;
  toolbox: ToolboxMode;
  onToolboxChange: (mode: ToolboxMode) => void;
}

type SectionId = 'display' | 'toolbar' | 'performance';
const SECTIONS: { id: SectionId; icon: LucideIcon }[] = [
  { id: 'display', icon: Monitor },
  { id: 'toolbar', icon: PanelTop },
  { id: 'performance', icon: Gauge },
];

/** Toolbox groups shown in the icon style previews */
const PREVIEW_ICONS = ['wiring', 'gates', 'memory', 'displays', 'soc'];
const GRID_PATTERNS: GridPattern[] = ['dots', 'lines', 'clean'];
const GRID_KEYS: Record<GridPattern, string> = { dots: 'gridDots', lines: 'gridLines', clean: 'gridClean' };

function colors(dark: boolean) {
  return dark
    ? { panel: 'bg-slate-900 border-slate-700 text-slate-100', head: 'border-slate-700 bg-slate-800/60', nav: 'border-slate-700 bg-slate-950/40', btn: 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-600', sub: 'text-slate-400', active: 'bg-blue-900/60 text-white', navItem: 'text-slate-300 hover:bg-slate-800', seg: 'border-slate-600 bg-slate-800', segOn: 'bg-blue-600 text-white', segOff: 'text-slate-300 hover:bg-slate-700', card: 'border-slate-700 hover:border-slate-500', cardOn: 'border-blue-500 ring-2 ring-blue-500/40', strip: 'bg-slate-900/80 text-slate-300', divider: 'border-slate-800' }
    : { panel: 'bg-white border-slate-200 text-slate-900', head: 'border-slate-200 bg-slate-50', nav: 'border-slate-200 bg-slate-50/60', btn: 'bg-white hover:bg-slate-100 text-slate-700 border-slate-300', sub: 'text-slate-500', active: 'bg-blue-100 text-blue-900', navItem: 'text-slate-700 hover:bg-slate-100', seg: 'border-slate-300 bg-white', segOn: 'bg-blue-600 text-white', segOff: 'text-slate-600 hover:bg-slate-100', card: 'border-slate-200 hover:border-slate-400', cardOn: 'border-blue-500 ring-2 ring-blue-500/30', strip: 'bg-white text-slate-800', divider: 'border-slate-100' };
}

/** The data-* test hook of a control */
const hook = (name: string) => ({ 'data-preferences': name });

export function PreferencesDialog(props: PreferencesDialogProps) {
  const { dark, onClose } = props;
  const { t } = useTranslation(PREFERENCES_NAMESPACE);
  const c = colors(dark);
  const [section, setSection] = useState<SectionId>('display');
  const panelRef = useRef<HTMLDivElement>(null);

  // Focus moves into the window (so Esc works at once) and back to where it was when the window closes
  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus();
    return () => before?.focus();
  }, []);

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-900/40 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={t('dialog.title')}
        {...hook('dialog')}
        className={`rounded-2xl w-full max-w-3xl max-h-[90vh] border shadow-2xl overflow-hidden flex flex-col outline-none ${c.panel}`}
      >
        <div className={`px-4 py-2.5 border-b flex items-center gap-2 ${c.head}`}>
          <Settings size={16} />
          <h2 className="font-semibold text-sm truncate flex-1">{t('dialog.title')}</h2>
          <button type="button" {...hook('close')} className={`p-1.5 rounded-lg border cursor-pointer ${c.btn}`} onClick={onClose} aria-label={t('dialog.close')} title={t('dialog.close')}>
            <X size={16} />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <nav aria-label={t('dialog.sections')} className={`w-44 shrink-0 border-r p-2 flex flex-col gap-1 ${c.nav}`}>
            {SECTIONS.map(({ id, icon: Icon }) => (
              <button
                key={id}
                type="button"
                data-preferences-section={id}
                aria-current={id === section ? 'page' : undefined}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 cursor-pointer ${id === section ? c.active : c.navItem}`}
                onClick={() => setSection(id)}
              >
                <Icon size={14} />
                <span>{t(`section.${id}`)}</span>
              </button>
            ))}
          </nav>
          <div className="flex-1 min-w-0 overflow-y-auto p-4">
            {section === 'display' && <DisplaySection {...props} />}
            {section === 'toolbar' && <ToolbarSection dark={dark} />}
            {section === 'performance' && <PerformanceSection dark={dark} />}
          </div>
        </div>
      </div>
    </div>
  );
}

function DisplaySection({ dark, onThemeChange, gridMode, onGridModeChange, toolbox, onToolboxChange }: PreferencesDialogProps) {
  const { t } = useTranslation(PREFERENCES_NAMESPACE);
  const c = colors(dark);
  const iconStyle = usePreference('toolboxIconStyle');
  const language = currentLanguage();

  const setting = (name: string, label: string, hint: string, control: ReactNode) => (
    <div {...hook(name)} className={`py-3 border-b last:border-b-0 flex flex-col gap-2 ${c.divider}`}>
      <div>
        <div className="text-xs font-semibold">{label}</div>
        <div className={`text-[11px] ${c.sub}`}>{hint}</div>
      </div>
      {control}
    </div>
  );
  /** A segmented control of mutually exclusive options */
  const segmented = <V extends string | boolean>(name: string, value: V, options: { value: V; label: string }[], set: (v: V) => void) => (
    <div role="radiogroup" className={`inline-flex self-start rounded-lg border overflow-hidden text-xs font-semibold ${c.seg}`}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          data-preferences-option={`${name}:${String(o.value)}`}
          className={`px-3 py-1 cursor-pointer transition-colors ${o.value === value ? c.segOn : c.segOff}`}
          onClick={() => set(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );

  return (
    <div>
      {setting(
        'iconStyle',
        t('display.iconStyle'),
        t('display.iconStyleHint'),
        <div role="radiogroup" className="grid grid-cols-2 gap-3">
          {TOOLBOX_ICON_STYLES.map((style: ToolboxIconStyle) => (
            <button
              key={style}
              type="button"
              role="radio"
              aria-checked={style === iconStyle}
              data-preferences-option={`iconStyle:${style}`}
              className={`rounded-xl border p-2 flex flex-col gap-2 text-left cursor-pointer transition-colors ${style === iconStyle ? c.cardOn : c.card}`}
              onClick={() => setPreference('toolboxIconStyle', style)}
            >
              <span className="text-xs font-semibold flex items-center gap-1.5">
                <span className={`w-3 h-3 rounded-full border-2 ${style === iconStyle ? 'border-blue-500 bg-blue-500' : 'border-slate-400'}`} />
                {t(`display.${style}`)}
              </span>
              <span className={`rounded-lg px-2 py-1.5 flex items-center justify-around ${c.strip}`}>
                {PREVIEW_ICONS.map((id) => (
                  <ToolboxIconInStyle key={id} id={id} style={style} className="w-6 h-6" />
                ))}
              </span>
            </button>
          ))}
        </div>,
      )}
      {setting(
        'theme',
        t('display.theme'),
        t('display.themeHint'),
        segmented('theme', dark ? 'dark' : 'light', [
          { value: 'light', label: t('display.light') },
          { value: 'dark', label: t('display.dark') },
        ], onThemeChange),
      )}
      {setting(
        'language',
        t('display.language'),
        t('display.languageHint'),
        segmented('language', language, SUPPORTED_LANGUAGES.map((l) => ({ value: l, label: t(`display.languageNames.${l}`) })), setLanguage),
      )}
      {setting(
        'grid',
        t('display.grid'),
        t('display.gridHint'),
        segmented('grid', gridMode, GRID_PATTERNS.map((g) => ({ value: g, label: t(`display.${GRID_KEYS[g]}`) })), onGridModeChange),
      )}
      {setting(
        'toolbox',
        t('display.toolbox'),
        t('display.toolboxHint'),
        segmented('toolbox', toolbox, [
          { value: 'shown', label: t('display.shown') },
          { value: 'collapsed', label: t('display.collapsed') },
          { value: 'hidden', label: t('display.hidden') },
        ], onToolboxChange),
      )}
    </div>
  );
}

const RIBBON_GROUPS: RibbonToolGroup[] = ['analysis', 'library'];

/** Which tools the top bar's lower row shows: a checkbox per tool, in the ribbon's order and groups */
function ToolbarSection({ dark }: { dark: boolean }) {
  const { t } = useTranslation(PREFERENCES_NAMESPACE);
  const c = colors(dark);
  const hidden = usePreference('ribbonHidden');
  const isDefault = hidden.length === DEFAULT_RIBBON_HIDDEN.length && DEFAULT_RIBBON_HIDDEN.every((id) => hidden.includes(id));
  return (
    <div {...hook('ribbonTools')} className="py-3 flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="text-xs font-semibold">{t('toolbar.tools')}</div>
          <div className={`text-[11px] ${c.sub}`}>{t('toolbar.toolsHint')}</div>
        </div>
        <button
          type="button"
          {...hook('ribbonToolsRestore')}
          disabled={isDefault}
          className={`shrink-0 px-2.5 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-default ${c.btn}`}
          onClick={() => setPreference('ribbonHidden', DEFAULT_RIBBON_HIDDEN)}
        >
          <RotateCcw size={13} />
          {t('toolbar.restore')}
        </button>
      </div>
      {RIBBON_GROUPS.map((group) => (
        <div key={group} className="flex flex-col gap-1.5">
          <div className={`text-[10px] uppercase font-bold tracking-wider ${c.sub}`}>{t(`toolbar.${group}`)}</div>
          <div className="grid grid-cols-2 gap-1.5">
            {RIBBON_TOOLS.filter((tool) => tool.group === group).map((tool) => {
              const on = !hidden.includes(tool.id);
              const Icon = tool.icon;
              return (
                <label
                  key={tool.id}
                  data-preferences-ribbon-tool={tool.id}
                  title={tc(tool.tipKey)}
                  className={`rounded-lg border px-2.5 py-1.5 flex items-center gap-2 text-xs cursor-pointer transition-colors ${c.card}`}
                >
                  <input type="checkbox" className="sr-only" checked={on} onChange={(e) => setRibbonToolShown(tool.id, e.target.checked)} />
                  <span
                    aria-hidden
                    className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${on ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-400'}`}
                  >
                    {on && <Check size={11} strokeWidth={3} />}
                  </span>
                  <Icon className={tool.iconClass} />
                  <span className="font-semibold truncate">{tc(tool.labelKey)}</span>
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function PerformanceSection({ dark }: { dark: boolean }) {
  const { t } = useTranslation(PREFERENCES_NAMESPACE);
  const c = colors(dark);
  const simWorker = usePreference('simWorker');
  const kernelIsland = usePreference('kernelIsland');
  const row = (key: 'simWorker' | 'kernelIsland', value: boolean) => (
    <div {...hook(key)} className={`py-3 flex flex-col gap-2 ${c.divider}`}>
      <div>
        <div className="text-xs font-semibold">{t(`performance.${key}`)}</div>
        <div className={`text-[11px] ${c.sub}`}>{t(`performance.${key}Hint`)}</div>
      </div>
      <div role="radiogroup" className={`inline-flex self-start rounded-lg border overflow-hidden text-xs font-semibold ${c.seg}`}>
        {[false, true].map((on) => (
          <button
            key={String(on)}
            type="button"
            role="radio"
            aria-checked={on === value}
            data-preferences-option={`${key}:${String(on)}`}
            className={`px-3 py-1 cursor-pointer transition-colors ${on === value ? c.segOn : c.segOff}`}
            onClick={() => setPreference(key, on)}
          >
            {t(on ? 'performance.on' : 'performance.off')}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <div>
      {row('simWorker', simWorker)}
      {row('kernelIsland', kernelIsland)}
    </div>
  );
}
