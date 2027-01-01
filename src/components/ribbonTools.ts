// The tool buttons of the desktop ribbon's lower row, in one list: DesktopRibbon draws the ones the ribbonHidden
// preference does not hide, in this order; Settings > Preferences… lists them all with a checkbox each. Every tool
// here is in the Tools menu too, so hiding a button never hides its tool.
import {
  Activity,
  BarChart3,
  Binary,
  Bug,
  Calculator,
  CircuitBoard,
  Code2,
  Cpu,
  FileCode,
  FileText,
  FlaskConical,
  Hash,
  Image as ImageIcon,
  Package,
  Sparkles,
  SquareTerminal,
  Table,
  Workflow,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { RIBBON_TOOL_IDS, type RibbonToolId } from '../preferences/store';
import type { DesktopRibbonActions } from './DesktopRibbon';

/** The row's groups, in its order: the analysis tools, the processor and system tools, then (on the right) the
 * library tools and helpers */
export type RibbonToolGroup = 'analysis' | 'processor' | 'library';
export const RIBBON_TOOL_GROUPS: readonly RibbonToolGroup[] = ['analysis', 'processor', 'library'];

export interface RibbonTool {
  id: RibbonToolId;
  group: RibbonToolGroup;
  icon: LucideIcon;
  /** Classes of the icon (size and colour) */
  iconClass: string;
  /** Canvas text keys of the button's label and its tooltip */
  labelKey: string;
  tipKey: string;
  /** What a click does */
  action: Exclude<keyof DesktopRibbonActions, 'setClockHz'>;
  /** The button's colours: dark or light theme, and for a toggle whether its panel is open */
  colors: (dark: boolean, active: boolean) => string;
  /** Layout classes, when not the row's usual ones */
  base?: string;
  /** A thin divider before the button (when a shown button of its group comes before it): the helpers of the
   * library group */
  divider?: boolean;
  /** A pulsing dot after the label (the oscilloscope) */
  pulse?: boolean;
}

/** Layout classes shared by the row's buttons */
export const RIBBON_TOOL_BASE =
  'px-1.5 2xl:px-2.5 py-1 rounded-xl text-xs font-semibold border flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors shadow-2xs';

const tinted = (darkClasses: string, lightClasses: string) => (dark: boolean) => (dark ? darkClasses : lightClasses);

const TOOLS: Record<RibbonToolId, Omit<RibbonTool, 'id'>> = {
  truthTable: {
    group: 'analysis',
    icon: Table,
    iconClass: 'w-3.5 h-3.5 text-indigo-400',
    labelKey: 'toolbar.truthTable',
    tipKey: 'toolbar.truthTableTip',
    action: 'openTruthTable',
    colors: tinted(
      'bg-indigo-950/60 hover:bg-indigo-900/80 text-indigo-300 border-indigo-800/60',
      'bg-indigo-50/80 hover:bg-indigo-100 text-indigo-700 border-indigo-200/80',
    ),
  },
  synth: {
    group: 'analysis',
    icon: Sparkles,
    iconClass: 'w-3.5 h-3.5 text-amber-400',
    labelKey: 'toolbar.synth',
    tipKey: 'toolbar.synthTip',
    action: 'openSynthesizer',
    colors: tinted(
      'bg-amber-950/60 hover:bg-amber-900/80 text-amber-300 border-amber-800/60',
      'bg-amber-50/80 hover:bg-amber-100 text-amber-800 border-amber-200/80',
    ),
  },
  scope: {
    group: 'analysis',
    icon: Activity,
    iconClass: 'w-3.5 h-3.5 text-cyan-400',
    labelKey: 'toolbar.scope',
    tipKey: 'toolbar.scopeTip',
    action: 'toggleWaveform',
    colors: (dark, active) =>
      active
        ? 'bg-slate-900 text-cyan-300 border-slate-700'
        : dark
          ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
          : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200',
    pulse: true,
  },
  fsm: {
    group: 'analysis',
    icon: Workflow,
    iconClass: 'w-3.5 h-3.5 text-pink-400',
    labelKey: 'toolbar.fsm',
    tipKey: 'toolbar.fsmTip',
    action: 'openFsm',
    colors: tinted(
      'bg-pink-950/60 hover:bg-pink-900/80 text-pink-300 border-pink-800/60',
      'bg-pink-50/80 hover:bg-pink-100 text-pink-700 border-pink-200/80',
    ),
  },
  testbench: {
    group: 'analysis',
    icon: FlaskConical,
    iconClass: 'w-3.5 h-3.5 text-violet-400',
    labelKey: 'toolbar.testbench',
    tipKey: 'toolbar.testbenchTip',
    action: 'openTestbench',
    colors: tinted(
      'bg-violet-950/60 hover:bg-violet-900/80 text-violet-300 border-violet-800/60',
      'bg-violet-50/80 hover:bg-violet-100 text-violet-700 border-violet-200/80',
    ),
  },
  hex: {
    group: 'analysis',
    icon: Binary,
    iconClass: 'w-3.5 h-3.5 text-sky-400',
    labelKey: 'toolbar.hex',
    tipKey: 'toolbar.hexTip',
    action: 'openHexEditor',
    colors: tinted(
      'bg-sky-950/60 hover:bg-sky-900/80 text-sky-300 border-sky-800/60',
      'bg-sky-50/80 hover:bg-sky-100 text-sky-800 border-sky-200/80',
    ),
  },
  hdl: {
    group: 'analysis',
    icon: FileCode,
    iconClass: 'w-3.5 h-3.5 text-emerald-400',
    labelKey: 'toolbar.hdl',
    tipKey: 'toolbar.hdlTip',
    action: 'openHdl',
    colors: tinted(
      'bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-300 border-emerald-800/60',
      'bg-emerald-50/80 hover:bg-emerald-100 text-emerald-800 border-emerald-200/80',
    ),
  },
  stats: {
    group: 'analysis',
    icon: BarChart3,
    iconClass: 'w-3.5 h-3.5 text-blue-400',
    labelKey: 'toolbar.stats',
    tipKey: 'toolbar.statsTip',
    action: 'openStats',
    colors: tinted(
      'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60',
      'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80',
    ),
  },
  rv32iProgram: {
    group: 'processor',
    icon: Code2,
    iconClass: 'w-3.5 h-3.5 text-blue-400',
    labelKey: 'toolbar.rv32iProgram',
    tipKey: 'toolbar.rv32iProgramTip',
    action: 'openRv32iProgram',
    colors: tinted(
      'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60',
      'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80',
    ),
  },
  ownIsa: {
    group: 'processor',
    icon: Cpu,
    iconClass: 'w-3.5 h-3.5 text-violet-400',
    labelKey: 'toolbar.ownIsa',
    tipKey: 'toolbar.ownIsaTip',
    action: 'openOwnIsa',
    colors: tinted(
      'bg-violet-950/60 hover:bg-violet-900/80 text-violet-300 border-violet-800/60',
      'bg-violet-50/80 hover:bg-violet-100 text-violet-700 border-violet-200/80',
    ),
  },
  rv32iDebug: {
    group: 'processor',
    icon: Bug,
    iconClass: 'w-3.5 h-3.5 text-rose-400',
    labelKey: 'toolbar.rv32iDebug',
    tipKey: 'toolbar.rv32iDebugTip',
    action: 'openRv32iDebug',
    colors: tinted(
      'bg-rose-950/60 hover:bg-rose-900/80 text-rose-300 border-rose-800/60',
      'bg-rose-50/80 hover:bg-rose-100 text-rose-700 border-rose-200/80',
    ),
  },
  terminal: {
    group: 'processor',
    icon: SquareTerminal,
    iconClass: 'w-3.5 h-3.5 text-emerald-500',
    labelKey: 'toolbar.terminal',
    tipKey: 'toolbar.terminalTip',
    action: 'openTerminal',
    colors: tinted(
      'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700',
      'bg-white hover:bg-slate-100 text-slate-700 border-slate-200',
    ),
  },
  mediaConvert: {
    group: 'processor',
    icon: ImageIcon,
    iconClass: 'w-3.5 h-3.5 text-fuchsia-400',
    labelKey: 'toolbar.mediaConvert',
    tipKey: 'toolbar.mediaConvertTip',
    action: 'openMediaConvert',
    colors: tinted(
      'bg-fuchsia-950/60 hover:bg-fuchsia-900/80 text-fuchsia-300 border-fuchsia-800/60',
      'bg-fuchsia-50/80 hover:bg-fuchsia-100 text-fuchsia-700 border-fuchsia-200/80',
    ),
  },
  fpga: {
    group: 'processor',
    icon: CircuitBoard,
    iconClass: 'w-3.5 h-3.5 text-teal-400',
    labelKey: 'toolbar.fpga',
    tipKey: 'toolbar.fpgaTip',
    action: 'openFpga',
    colors: tinted(
      'bg-teal-950/60 hover:bg-teal-900/80 text-teal-300 border-teal-800/60',
      'bg-teal-50/80 hover:bg-teal-100 text-teal-800 border-teal-200/80',
    ),
  },
  presets: {
    group: 'library',
    icon: Zap,
    iconClass: 'w-3.5 h-3.5 text-amber-500 fill-amber-500',
    labelKey: 'toolbar.presets',
    tipKey: 'toolbar.presetsTip',
    action: 'openPresets',
    colors: tinted(
      'bg-yellow-950/60 hover:bg-yellow-900/80 text-yellow-300 border-yellow-800/60',
      'bg-yellow-50/80 hover:bg-yellow-100 text-yellow-800 border-yellow-200/80',
    ),
  },
  pack: {
    group: 'library',
    icon: Package,
    iconClass: 'w-3.5 h-3.5 text-blue-400',
    labelKey: 'toolbar.pack',
    tipKey: 'toolbar.packTip',
    action: 'openPack',
    colors: tinted(
      'bg-blue-950/70 hover:bg-blue-900/90 text-blue-300 border-blue-800/60',
      'bg-gradient-to-r from-blue-50 to-indigo-50 hover:from-blue-100 hover:to-indigo-100 text-blue-800 border-blue-200',
    ),
  },
  datasheets: {
    group: 'library',
    icon: FileText,
    iconClass: 'w-3.5 h-3.5 text-indigo-400',
    labelKey: 'toolbar.datasheets',
    tipKey: 'toolbar.datasheetsTip',
    action: 'openDatasheets',
    colors: tinted(
      'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700',
      'bg-white hover:bg-slate-100 text-slate-700 border-slate-200',
    ),
  },
  numberConverter: {
    group: 'library',
    icon: Hash,
    iconClass: 'w-3.5 h-3.5 text-green-500',
    labelKey: 'toolbar.numberConverter',
    tipKey: 'toolbar.numberConverterTip',
    action: 'openNumberConverter',
    colors: tinted(
      'bg-green-950/60 hover:bg-green-900/80 text-green-300 border-green-800/60',
      'bg-green-50/80 hover:bg-green-100 text-green-800 border-green-200/80',
    ),
    divider: true,
  },
  kmap: {
    group: 'library',
    icon: Calculator,
    iconClass: 'w-3.5 h-3.5 text-blue-500',
    labelKey: 'toolbar.kmap',
    tipKey: 'menu.kmap',
    action: 'openKMap',
    colors: tinted(
      'bg-blue-950/70 hover:bg-blue-900 border-blue-800 text-blue-300',
      'bg-blue-50 hover:bg-blue-100 border-blue-200 text-blue-700',
    ),
    base: 'px-1.5 2xl:px-2 py-1 rounded-xl text-xs font-semibold flex items-center gap-1 shrink-0 whitespace-nowrap transition-colors cursor-pointer border',
    divider: true,
  },
};

/** Every ribbon tool, in the ribbon's order */
export const RIBBON_TOOLS: readonly RibbonTool[] = RIBBON_TOOL_IDS.map((id) => ({ id, ...TOOLS[id] }));
