import {
  snapTo10,
  snapPt10,
  DIR_NONE,
  computeWireDirection,
  getWiringToolSegments,
  computeWireShortening,
  moveWireSegment,
  repairWires,
  rerouteWiresToRemappedPins,
  getConnectedWireIds,
  getInternalWires,
  translateWiresForMovedComponents,
  computeGroupDragDeltas,
  getWireOrthogonalSegments,
  segmentsToSvgPath,
  getClosestPointOnWire,
  computeCircuitJunctions,
  type WirePoint,
  type WireDirection,
} from '../utils/wiringEngine';
// Edits leave an IC sheet's pin-to-pin wires as they are unless the edit is about them (wiringEngine keepPinWires)
const KEEP_PIN_WIRES = { keepPinWires: true } as const;
/**
 * Characters above which the autosave leaves out the ICs' inner state (projectReplacerWithoutIcState): far below the
 * storage's room (about 50 M characters on the desktop, shared with the IC library), above the gate-level presets'
 */
const AUTOSAVE_IC_STATE_LIMIT = 20_000_000;
import { version as APP_VERSION } from '../../package.json';
import { addLegacyReports, emptyLegacyReport, legacyMemoryNote, upgradeLegacyCircuit } from '../utils/legacyMemory';
import { hasVideoImages, projectReplacer, projectReplacerWithoutIcState, projectReplacerWithoutImages, projectReviver } from '../utils/projectCodec';
import {
  DEFAULT_CLOCK_HZ,
  DEFAULT_SIMULATION_SETTINGS,
  readClockHz,
  readSimulationSettings,
  simulationOptionsOf,
  type SimulationSettings,
} from '../utils/simulationSettings';
import { MAX_PART_DELAY, parseDelayInput, partDelayDefaults, withPartDelay } from '../utils/partDelay';
import { moveJoinsNets } from '../utils/moveNetGuard';
import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import { flushSync } from 'react-dom';
import type {
  ComponentType,
  CircuitComponentInstance,
  CircuitWire,
  CircuitPin,
  ComponentCategory,
  CircuitAnnotation,
  TruthTableEntry,
  TruthTableData,
  CircuitPreset,
} from '../types/circuit';
import {
  COMPONENT_CATALOG,
  createComponentInstance,
  updatePinPositions,
  simulateCircuit,
  simulateCircuitStep,
  CIRCUIT_PRESETS,
  generateTruthTable,
  applyTruthTableInputs,
  generateBooleanExpressions,
  synthesizeCircuitFromBooleanExpression,
  getInputSignalNames,
  isInputVariable,
  minimizeBooleanExpression,
  truthTableColumnTerms,
  RAM_TYPES,
  pinKey as plexerPinKey,
  wallClockNow,
  toggleDipSwitch,
  getIo5cConfig,
  keyboardAccepts,
  keyboardKey,
  keyboardType,
  telnetOutgoing,
  telnetReceive,
  setJoystick,
  setKeypadKey,
  togglePortPin,
  getComponentSize,
  tickClocks,
  createClockRunner,
  partsReachedFrom,
  configureImage,
  getImageConfig,
  imageShownSize,
  subcircuitLayoutOf,
} from '../utils/circuitEngine';
import { CHIPTUNE_NOTE_FREQS, PART_TOOLBOX_GROUPS, type CanvasActions, copyParts, setIcHost, toneGeneratorSamples, toneGeneratorSounding, getToneGeneratorConfig, getPart, isClockPart, onSimulationRequest, partFixedLabel, partName, partSize, partToolboxName, partsInGroup, setSliderPosition, sliderPosition, sliderPositionAt, toolboxGroupTitle, type ToolboxGroup, variantsAfterBase } from '../parts';
import { AppearanceShapesSvg } from './AppearanceShapes';
import { resolveDynamicLive, resolveDynamicTemplate } from '../utils/dynamicElements';
import AppearanceEditor from './AppearanceEditor';
import { APPEARANCE_STYLE_OPTIONS, appearanceWithStyle, relayoutInstances } from '../utils/appearanceEdit';
import { IMAGE_FILE_ACCEPT, clipboardImageSource, fileToImageSource, optimizeImageSource, whiteTransparentSource } from '../utils/imageOps';
import {
  Play,
  Pause,
  StepForward,
  RotateCcw,
  Trash2,
  Shapes,
  Cpu,
  Activity,
  Plus,
  Undo2,
  Redo2,
  RotateCw,
  Copy,
  Edit3,
  Table,
  X,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Download,
  Upload,
  Image as ImageIcon,
  Sparkles,
  Keyboard,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Search,
  BookOpen,
  Volume2,
  VolumeX,
  FileText,
  Package,
  Check,
  Grid,
  FileCode,
  Code2,
  FlaskConical,
  Workflow,
  Binary,
  Layers,
  StickyNote,
  Square,
  Moon,
  Sun,
  BarChart3,
  Hand,
  MousePointer,
  Bug,
  SquareTerminal,
} from 'lucide-react';
import { analyzeCircuit, type CircuitAnalysisReport } from '../utils/circuitAnalyzer';
import { DATASHEETS, DATASHEET_GROUPS, datasheetGroup, datasheetGroupTitle, datasheetMatches, localizedDatasheet } from '../utils/icDatasheets';

// Locale keys for the gallery card category badge (the raw ids are internal).
const PRESET_CATEGORY_LABEL_KEYS: Record<string, string> = {
  arithmetic: 'webcat.arithmetic',
  sequential: 'gallery.catSequential',
  basic: 'gallery.catBasic',
  bus: 'gallery.catBus',
  music_graphics: 'gallery.catMedia',
  processor: 'gallery.catProcessor',
  gate_level: 'gallery.catGateLevel',
};
import { StandaloneKMapSolver } from './StandaloneKMapSolver';
import { StandaloneNumberConverter } from './StandaloneNumberConverter';
import {
  Calculator,
  FolderOpen,
  FilePlus,
  Save,
  Info,
  GraduationCap,
  Zap,
  SlidersHorizontal,
  Timer,
} from 'lucide-react';
import {
  applyAttribute,
  getComponentAttributes,
  parseHexAttr,
  parseIntAttr,
  resolveAttrOptions,
  imageEditAttr,
  imageSrcAttr,
  type AttrDef,
  type AttrValue,
} from '../utils/componentAttributes';
import { generateVerilog, generateVHDL } from '../utils/hdlGenerator';
import { getLdsNet, type LdsNetStatus } from '../utils/telnetNet';
import { TelnetTerminalWindow } from './TelnetTerminalWindow';
import {
  TTL_CHIPS, TTL_GROUPS, formatEng, parseEng, setTtlRunning, ttlChipOf, ttlGroupTitle, ttlNextDeadline, ttlNow,
} from '../parts';
import { generateVerilogTestbench, generateVhdlTestbench } from '../utils/hdlTestbench';
import { CLOCK_BUTTON_RATES, CLOCK_RATES, SOUND_MAX_HZ, formatHz, roughHz } from '../parts/clock/model';
import {
  getAllSubcircuits,
  deleteCustomSubcircuit,
  deleteCustomSubcircuits,
  createSubcircuitInstance,
  packageSelectionIntoSubcircuit,
  buildSubcircuitFromSelection,
  saveCustomSubcircuit,
  getSubcircuitDefinition,
  peekSubcircuitDefinition,
  withPortWidths,
  installPresetSubcircuits,
  installMissingPresetSubcircuits,
  saveCustomSubcircuits,
} from '../utils/subcircuitManager';
import { GatesDialog, besidePoint, hdlGatesText, placeGates, probeInstance, staleICs, type GatesDialogRequest, type GatesPlaceRequest } from '../hdlGates';
import type { CustomSubcircuit, SubcircuitAppearance, SubcircuitAppearanceStyle, SubcircuitPortDefinition } from '../types/circuit';
import { bitsToNumber, bitsToString, type LogicValue, type SignalValue } from '../types/logic';
import { joinKMapVarNames, solveKMap } from '../utils/kmapSolver';
import { generateVCD, type WaveformValue } from '../utils/vcdGenerator';
import {
  CHRONO_DEFAULT_LIMIT,
  emptyChronoLog,
  limitChrono,
  recordChrono,
  sameChronoValues,
  editChronoSelection,
  flattenChronoTree,
  resolveChronoSelection,
  selectedChronoSignals,
  sortChronoGroups,
  waveSymbol,
  type ChronoLog,
  type ChronoSettings,
  type ChronoSlice,
  type ChronoSignal,
  type ChronoTreeNode,
} from '../utils/chronogram';
import { ChronogramPanel } from './ChronogramPanel';
import { useChronoLogFile } from './useChronoLogFile';
import { useTranslation } from 'react-i18next';
import { tc } from './canvasText';
import { te } from '../utils/engineText';
import i18n, { SUPPORTED_LANGUAGES } from '../i18n';
import MemoryHexEditor from './MemoryHexEditor';

// A custom IC with a drawn appearance (classic / name on top / custom): its shapes, a dashed frame when selected.
// The IC part (src/parts/subcircuit) draws the chip look itself and asks here for the drawn one.
setIcHost({
  drawAppearance(comp, { isSelected, dark }) {
    const layout = subcircuitLayoutOf(comp);
    if (!layout) return null;
    return (
      <g>
        <title>{`${comp.state.subcircuitCode || 'IC'} · ${comp.state.subcircuitName || comp.label || ''}`}</title>
        <rect x={0} y={0} width={layout.width} height={layout.height} fill="transparent" stroke={isSelected ? '#3b82f6' : 'none'} strokeWidth={1.5} strokeDasharray="4,3" />
        <AppearanceShapesSvg
          shapes={layout.shapes}
          dark={dark}
          dyn={(s) => {
            // A dynamic element shows the part inside this instance's state; its settings from the definition until then
            const live = resolveDynamicLive(comp, s.path);
            const def = peekSubcircuitDefinition(comp.state.subcircuitId);
            return { live, target: live ?? (def ? resolveDynamicTemplate(def, s.path) : null) };
          }}
        />
      </g>
    );
  },
});

/**
 * A saved part this version can draw and simulate. Parts of an unknown type (the fixed 4-bit parts removed in
 * Aşama 3h, the 16x16 RGB matrix removed in 5d-4, a newer version, a hand-edited file) would crash the renderer, so
 * loaders drop them.
 */
const isKnownPart = (c: CircuitComponentInstance | null | undefined): c is CircuitComponentInstance =>
  !!c && !!COMPONENT_CATALOG[c.type] && Array.isArray(c.inputs) && Array.isArray(c.outputs);

/** Parts whose contents the hex editor opens */
// The parts the scans below look for inside ICs (icMayHold: an IC that cannot hold one is not opened)
const isTtlChipType = (type: string): boolean => !!ttlChipOf(type);
const wakesOnClock = (type: string): boolean => !!getPart(type)?.wakeAt;
const isToneGeneratorType = (type: string): boolean => type === 'toneGenerator';

const HEX_EDITABLE_TYPES = new Set<ComponentType>(['ram', 'rom', 'dualRam']);
/** What a user looks at and presses: a preset too big to show whole opens framed on these (frameCircuit) */
const FRAMED_PART_TYPES = new Set<string>(['dotMatrix', 'rgbVideo', 'vgaMonitor', 'vgaText', 'graphics3d', 'tileSprite', 'terminal', 'tty', 'hexDigit', 'sevenSegment', 'sevenSegmentSmall', 'ledBar', 'led', 'ledSmall', 'rgbLed', 'pushbutton', 'pushbuttonSmall', 'joystick', 'buzzer', 'keyboard', 'asciiKeyboard']);
const FRAMED_SCREEN_TYPES = new Set<string>(['dotMatrix', 'rgbVideo', 'vgaMonitor', 'vgaText', 'graphics3d', 'tileSprite', 'terminal']);
/** Screens a chip on the RV32I console's expansion bus draws on: framed before the console's own (larger) screens, which
 *  stay dark while a program works such a chip */
const FRAMED_FIRST_SCREEN_TYPES = new Set<string>(['vgaMonitor', 'tileSprite', 'terminal']);

// Dictionary keys of the timing modes (Aşama 7g-3, fast mode 7g-5d): menu item, its tooltip, status bar word
const TIMING_KEYS: Record<SimulationSettings['timing'], { menu: string; menuTip: string; status: string }> = {
  unit: { menu: 'menu.timingUnit', menuTip: 'menu.timingUnitTip', status: 'status.timingUnit' },
  timed: { menu: 'menu.timingTimed', menuTip: 'menu.timingTimedTip', status: 'status.timingTimed' },
  fast: { menu: 'menu.timingFast', menuTip: 'menu.timingFastTip', status: 'status.timingFast' },
};
import { buildExportSvg } from '../utils/canvasExport';
import { WireCanvas, WireLookPaths, type WireToDraw } from './wireCanvas';
import { junctionLook, wireLook } from './wireLook';
import { hideDrawing, partOffView, useElementSize, type CanvasView } from './partCulling';
import { FpgaDialog } from '../fpga/ui/FpgaDialog';
import { HdlFpgaTab } from '../fpga/ui/HdlFpgaTab';
import type { BoardMapping } from '../fpga';
import { readSheetMappings } from '../fpga/map/persist';
import { RV32I_PROGRAM_NAMESPACE, parseRv32iProgram, serializeRv32iProgram, type Rv32iProgram } from '../rv32iProgram';
import { FAST_CLOCK_HZ as RV32I_FAST_CLOCK_HZ } from '../rv32iProgram/speed';
import { ProgramDialog as Rv32iProgramDialog } from '../rv32iProgram/ui/ProgramDialog';
import { haltMessage, rv32iHaltOf } from '../rv32iProgram/halt';
import { OWN_ISA_NAMESPACE, isOwnReset, ownLoad, parseOwnIsaProject, type OwnAsmResult, type OwnIsaProject, type OwnLoadOutcome } from '../ownIsa';
import { OwnIsaDialog } from '../ownIsa/ui/OwnIsaDialog';
import { MEDIA_CONVERT_NAMESPACE } from '../mediaConvert';
import { TerminalWindows, openTerminalFor, openTerminalWindow as openSerialTerminalWindow, TERMINAL_NAMESPACE } from '../terminal';
import { MediaConvertDialog } from '../mediaConvert/ui/MediaConvertDialog';
import { PREFERENCES_NAMESPACE, usePreference } from '../preferences';
import { SimWorkerSession, noteInputRun, noteWholeEdit, savedLists, simWorkerAvailable } from '../simWorker/client';
import { layWireGeometry, placeMovedParts } from '../utils/dragPlacement';
import { PreferencesDialog } from '../preferences/ui/PreferencesDialog';
import { LessonCanvasMarks, LessonMode, LessonToolboxPulse, lessonFileRef, openLessonList, restoreLessonRef, subscribeLessonSession, type LessonHost } from '../lessons/ui';
import { tl } from '../lessons/text';
import type { IsaModel } from '../isa';
import { findRv32iTemplate, isRv32iReset, rv32iImageFromElf, rv32iMemBytesOf, rv32iMemSizesOf, withLoadedPagesRestored, withRv32iImage, type Rv32iImageResult } from '../rv32iProgram/load';
import { RV32I_DEBUG_NAMESPACE, findDebugTarget, findPcProbe, findTrapProbes, hasRoleEntries, imemProgram, listReader, parseBreakpoints, probeWord, serializeBreakpoints, stepInstruction, templateProfiler, watchPc, withDebugRole, type BreakWatch, type DebugRole, type OutputReader } from '../rv32iDebug';
import { TraceDialog } from '../trace/ui/TraceDialog';
import { setCanvasGdbHost } from '../rv32iDebug/gdb';
import { DebuggerWindow as Rv32iDebuggerWindow } from '../rv32iDebug/ui/DebuggerWindow';
import { DebugRoleBadge, DebugRoleItems, DebugRoleMenu } from '../rv32iDebug/ui/RoleMenu';
import { ToolboxIcon } from './icons/toolboxIcons';
import { DesktopLeftToolbox, type DesktopToolboxActions } from './DesktopLeftToolbox';
import { DesktopRibbon, type DesktopRibbonActions } from './DesktopRibbon';
import { AttrSelect } from './AttrSelect';
import { ClockRateSelect } from './ClockRateSelect';
import { ClockBudget } from './clockBudget';
import { icMayHold } from '../utils/icContents';
import {
  runCircuitTestbench,
  generateExhaustiveTestVector,
  type TestbenchResult,
} from '../utils/testVectorRunner';
import {
  FSM_PRESETS,
  synthesizeFSM,
  validateFSM,
  type FSMState,
  type FSMTransition,
} from '../utils/fsmSynthesizer';

export interface CircuitSheet {
  id: string;
  name: string;
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  annotations?: CircuitAnnotation[];
  /** chronogram signal selection, time source and display bases */
  chrono?: ChronoSettings;
}

// Pin dot colour per signal value (blue = floating/unknown, red = error)
const pinDotFill = (v: SignalValue): string =>
  v === 1 ? '#16a34a' : v === 'E' ? '#ef4444' : v === 'Z' || v === 'X' ? '#4f46e5' : '#64748b';


// Header cells over the truth-table columns: one spanning the bits of each wide part (A[7..0]), an
// empty one over each run of 1-bit columns
const truthColumnGroups = (cols: TruthTableData['inputs']): { label: string; span: number }[] => {
  const out: { label: string; span: number; key: string }[] = [];
  cols.forEach((c) => {
    const key = c.group !== undefined ? `g:${c.compId}:${c.group}` : '';
    const last = out[out.length - 1];
    if (last && last.key === key) last.span++;
    else out.push({ key, span: 1, label: c.group !== undefined ? `${c.group}[${(c.width ?? 1) - 1}..0]` : '' });
  });
  return out;
};

// Truth-table / K-map cell: hover text and colour of the non-binary entries
const truthEntryTitle = (v: TruthTableEntry): string | undefined =>
  v === 'E'
    ? tc('truth.entryConflict')
    : v === '@'
    ? tc('truth.entryOscillation')
    : v === '-'
    ? tc('truth.entryUndefined')
    : undefined;
const truthEntryTextClass = (v: TruthTableEntry): string =>
  v === 1
    ? 'text-emerald-700 font-extrabold'
    : v === 'E' || v === '@'
    ? 'text-red-600 font-extrabold'
    : v === '-'
    ? 'text-indigo-500 font-bold'
    : 'text-slate-400';

// Probe display bases

/**
 * Adds the parts of the component registry (Aşama 6+) to the desktop toolbox: each into its built-in group, or
 * into a group of registry parts listed after the built-in groups and before the TTL groups.
 */
function withPartGroups<G extends { id: string; title: string; types: ComponentType[] }>(groups: G[]) {
  // A part the group already names keeps its place in the list
  const merged = groups.map((g) => {
    // A compact variant follows its full-size part, wherever the registry appends it
    const types = variantsAfterBase([...g.types, ...partsInGroup(g.id as ToolboxGroup).filter((t) => !g.types.includes(t))]);
    // A copy that keeps getters (the TTL group titles follow the UI language)
    return Object.defineProperties({ ...g }, { ...Object.getOwnPropertyDescriptors(g), types: { value: types, enumerable: true, writable: true, configurable: true } });
  });
  const extra = PART_TOOLBOX_GROUPS.filter((g) => partsInGroup(g).length > 0).map((g) => ({
    id: g,
    // a getter, so the title follows the UI language although the list is memoized
    get title() {
      return toolboxGroupTitle(g);
    },
    types: partsInGroup(g) as ComponentType[],
  }));
  const ttlAt = merged.findIndex((g) => g.id.startsWith('ttl_'));
  const at = ttlAt < 0 ? merged.length : ttlAt;
  return [...merged.slice(0, at), ...extra, ...merged.slice(at)];
}

/** Short toolbox name of a part type: the part's own texts */
const compactNameOf = (type: string): { label: string; badge?: string } | undefined => partToolboxName(type);

/**
 * Chronogram, part-delay timing: the slices of the canvas run that made a list of parts (times from the start of the
 * first run not recorded yet; end: the time after its last slice), kept until the chronogram records that list
 */
// The canvas run loop (7g-5e): the time a frame may spend on clock ticks, the longest gap between two frames that is
// caught up (a hidden window's pause is not), the tolerance two ticks of different rates count as one step within, and
// the least time a step is taken to cost
// (while the run falls behind its ticks, the time a batch may run comes from the display frames: clockBudget.ts)
const CLOCK_FRAME_BUDGET_MS = 10;
const CLOCK_MAX_FRAME_MS = 100;
// While the clock runs, the active sheet takes a copy of the canvas at most this often (the sheet sync effect)
const SHEET_SYNC_RUNNING_MS = 1000;
const CLOCK_EPS_MS = 1e-6;
const CLOCK_MIN_STEP_MS = 0.001;
// A batch React has not shown after this long is given up (the loop goes on)
const CLOCK_STUCK_MS = 1000;
// The most steps a frame takes
const CLOCK_MAX_STEPS = 100000;
// The real-speed note (7g-5e-3): ticks are counted over windows of this length; a rate is noted below this share of
// its target and the note goes once every rate is back above the higher share; rates that tick fewer times than
// CLOCK_LAG_MIN_TICKS in a window are not judged (too few to count)
const CLOCK_LAG_WINDOW_MS = 1000;
const CLOCK_LAG_SHOW = 0.8;
const CLOCK_LAG_HIDE = 0.9;
const CLOCK_LAG_MIN_TICKS = 20;
/** A rate running below its target: the target and the measured rate (two significant digits), slowest first */
type ClockLag = { hz: number; actual: number }[];
/** The chronogram's probe of the circuit: its signals (top level and the subcircuit tree), the selected ones, the
 * values to record, and the clocks that can be the time source with the chosen one */
type ChronoProbe = {
  topLevel: ChronoSignal[];
  tree: ChronoTreeNode;
  signals: ChronoSignal[];
  values: Record<string, WaveformValue>;
  clocks: { key: string; name: string }[];
  clockKey: string | null;
};
/**
 * A frame's clock steps: the time of each in the frame and the rates it ticks; done: how many steps the run took;
 * made: the parts list the run made; abandoned: given up before its run (which then changes nothing)
 */
type ClockBatch = {
  rates: number[];
  dt: number;
  ats: number[];
  ticks: number[][];
  complete: boolean;
  done?: number;
  made?: CircuitComponentInstance[];
  abandoned?: boolean;
  /** The frame time the batch was made at (the real-speed window counts its ticks only if it began by then) */
  born?: number;
  /** The time its run took (ms), set by the first run */
  spent?: number;
  /** When React committed the parts it made (performance.now()) */
  shownAt?: number;
  /** The RV32I debugger (C-5b): the PC before the batch and after its run, and the breakpoint the run stopped at */
  pcFrom?: number | null;
  pcTo?: number | null;
  hit?: number;
  /** The wires the run made, for the wires updater queued right after the parts' one (each call of the parts' updater
   * sets it anew; unset: the wires stay as they are) */
  wires?: CircuitWire[];
};
/**
 * Move each rate's phase on by the simulated time of the steps that ran: the whole frame when all of its steps ran,
 * else up to the last step that ran (the clocks then all slow down alike; the steps after it come again)
 */
function settleClockBatch(phases: Record<string, number>, batch: ClockBatch): Map<number, number> {
  const done = batch.done ?? 0;
  const time = done === batch.ats.length && batch.complete ? batch.dt : done > 0 ? batch.ats[done - 1] : 0;
  const ticked = new Map<number, number>();
  for (let i = 0; i < done; i++) for (const hz of batch.ticks[i]) ticked.set(hz, (ticked.get(hz) ?? 0) + 1);
  for (const hz of batch.rates) phases[hz] = Math.max(0, (phases[hz] ?? 0) + time - (ticked.get(hz) ?? 0) * (500 / hz));
  return ticked;
}
const chronoSlicesOf = new WeakMap<CircuitComponentInstance[], { slices: ChronoSlice[]; end: number }>();
/** The chronogram values of the parts' own rows (top level only: inner circuits keep the slot's final values) */
const hasChronoRows = (c: CircuitComponentInstance): boolean => !!getPart(c.type)?.chrono;
function chronoSliceValues(comps: CircuitComponentInstance[]): Record<string, WaveformValue> {
  const values: Record<string, WaveformValue> = {};
  for (const c of comps) getPart(c.type)?.chrono?.rows(c, '').forEach((r) => (values[r.key] = r.value));
  return values;
}

export interface LogicCircuitSimulatorProps {
  desktopMode?: boolean;
}

/** Colours of a note or a frame: border, body, header and text */
const ANNOTATION_COLORS = {
  blue: { border: '#3b82f6', bg: '#eff6ff', header: '#2563eb', text: '#1e40af' },
  emerald: { border: '#10b981', bg: '#ecfdf5', header: '#059669', text: '#065f46' },
  amber: { border: '#f59e0b', bg: '#fffbeb', header: '#d97706', text: '#92400e' },
  purple: { border: '#a855f7', bg: '#faf5ff', header: '#7c3aed', text: '#5b21b6' },
  rose: { border: '#f43f5e', bg: '#fff1f2', header: '#e11d48', text: '#9f1239' },
  slate: { border: '#64748b', bg: '#f8fafc', header: '#475569', text: '#1e293b' },
};
const annotationColors = (color: CircuitAnnotation['color']) => ANNOTATION_COLORS[color || 'blue'];

export const LogicCircuitSimulator: React.FC<LogicCircuitSimulatorProps> = ({ desktopMode = false }) => {
  // Re-render on a UI language change: registry parts read their texts (palette, attribute rows) while rendering
  useTranslation();
  // Step 5: CAD Engineering Theme ('light' vs 'dark' / Neon CAD mode)
  const [cadTheme, setCadTheme] = useState<'light' | 'dark'>(() => {
    try {
      return (localStorage.getItem('logic_cad_theme') as 'light' | 'dark') || 'light';
    } catch {
      return 'light';
    }
  });

  // Desktop EDA CAD Mode State & Modals
  const [activeDesktopMenu, setActiveDesktopMenu] = useState<string | null>(null);
  const [showKMapModal, setShowKMapModal] = useState<boolean>(false);
  const [showNumberConverterModal, setShowNumberConverterModal] = useState<boolean>(false);
  const [showAboutModal, setShowAboutModal] = useState<boolean>(false);
  // Splitter bit distribution list in the attribute panel
  // Attribute panel folded to its title row (remembered per browser)
  const [attrPanelCollapsed, setAttrPanelCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('lds.attrPanelCollapsed') === '1';
    } catch {
      return false;
    }
  });
  // Telnet parts (Aşama 5c-2b): open terminal windows (last = on top), TCP server status per port (desktop),
  // the app-wide network setting and where each window's screen was last cleared (telnetTxCount)
  const [terminalWins, setTerminalWins] = useState<{ id: string; x: number; y: number }[]>([]);
  const [netStatus, setNetStatus] = useState<Record<number, LdsNetStatus>>({});
  const [netLan, setNetLan] = useState<boolean>(false);
  const [terminalClearedAt, setTerminalClearedAt] = useState<Record<string, number>>({});
  const [showPresetsModal, setShowPresetsModal] = useState<boolean>(false);
  const [presetModalSearch, setPresetModalSearch] = useState<string>('');
  const [presetFilterCat, setPresetFilterCat] = useState<string>('all');
  const [showLeftToolbox, setShowLeftToolbox] = useState<boolean>(true);
  // The library folded to its strip of group icons (remembered per browser); hidden (above) takes it away entirely
  const [toolboxCollapsed, setToolboxCollapsedState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('lds.toolboxCollapsed') === '1';
    } catch {
      return false;
    }
  });
  const setToolboxCollapsed = (collapsed: boolean) => {
    setToolboxCollapsedState(collapsed);
    try {
      localStorage.setItem('lds.toolboxCollapsed', collapsed ? '1' : '0');
    } catch {
      // storage unavailable: the state still applies for this session
    }
  };
  /** Ctrl+B: a hidden library comes back unfolded, a shown one folds or unfolds */
  const toggleToolboxCollapsed = () => {
    if (!showLeftToolbox) {
      setShowLeftToolbox(true);
      setToolboxCollapsed(false);
    } else setToolboxCollapsed(!toolboxCollapsed);
  };
  const [desktopToolboxSearch, setDesktopToolboxSearch] = useState<string>('');
  const [toolboxCategoryOpen, setToolboxCategoryOpen] = useState<Record<string, boolean>>({
    presets: false,
    wiring: false,
    gates: true,
    plexers: false,
    arithmetic: false,
    memory: false,
    displays: false,
    audio: false,
    subcircuits: false,
  });

  const toggleToolboxCategory = (catId: string) => {
    setToolboxCategoryOpen((prev) => ({ ...prev, [catId]: !prev[catId] }));
  };

  const handleAddComponentAt = (type: ComponentType, posX: number, posY: number) => {
    recordHistory();
    // Keep the drop point unless the part would land on other parts/wires, then use the nearest free spot
    const spot = findFreeSpot(updatePinPositions(createComponentInstance(type, 0, 0)), { x: posX, y: posY });
    const newComp = updatePinPositions(createComponentInstance(type, spot.x, spot.y));
    commitCircuit([...components, newComp], wires);
    setSelectedCompId(newComp.id);
    setSelectedWireId(null);
  };

  const handleCanvasDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const compType = e.dataTransfer.getData('application/logic-component') as ComponentType;
    if (!compType) return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const clientX = e.clientX - rect.left;
    const clientY = e.clientY - rect.top;
    const canvasX = Math.round(((clientX - panOffset.x) / zoom) / 20) * 20;
    const canvasY = Math.round(((clientY - panOffset.y) / zoom) / 20) * 20;
    handleAddComponentAt(compType, canvasX, canvasY);
  };

  const toggleCadTheme = () => {
    setCadTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem('logic_cad_theme', next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  // Canvas starts clean / empty by default (no preset preloaded)
  const [components, setComponents] = useState<CircuitComponentInstance[]>([]);
  const [wires, setWires] = useState<CircuitWire[]>([]);

  // Annotations (Çerçeveler & Yapışkan Notlar)
  const [annotations, setAnnotations] = useState<CircuitAnnotation[]>([]);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  // Inline editor for a note/frame title or a note's body text (opened by double-click)
  const [editingAnnotation, setEditingAnnotation] = useState<{ id: string; field: 'title' | 'text'; draft: string } | null>(null);
  const cancelAnnotationEditRef = useRef(false);

  // Command Palette / Spotlight Quick Search (Ctrl+K)
  const [showCommandPalette, setShowCommandPalette] = useState<boolean>(false);
  const [paletteQuery, setPaletteQuery] = useState<string>('');
  const [paletteIndex, setPaletteIndex] = useState<number>(0);

  // Palette horizontal scroll track ref & helper (Fixed non-jumping toolbar)
  const paletteScrollRef = useRef<HTMLDivElement | null>(null);
  const scrollPalette = (direction: 'left' | 'right') => {
    if (paletteScrollRef.current) {
      paletteScrollRef.current.scrollBy({
        left: direction === 'left' ? -240 : 240,
        behavior: 'smooth',
      });
    }
  };

  // Default wire type (1-Bit standard vs 4-Bit Multi-bit bus)

  // Ref to prevent clearing box selection on background click
  const didDragSelectionBoxRef = useRef<boolean>(false);

  // Multi-Sheet Project Workspace Tabs (Sekmeli Çoklu Çalışma Sayfaları)
  const [sheets, setSheets] = useState<CircuitSheet[]>([
    { id: 'sheet_1', name: tc('sheet.main'), components: [], wires: [], annotations: [] },
  ]);
  const [activeSheetId, setActiveSheetId] = useState<string>('sheet_1');
  const [editingSheetId, setEditingSheetId] = useState<string | null>(null);
  const [editingSheetName, setEditingSheetName] = useState<string>('');


  // Simulation mode: running continuously vs paused/step-by-step
  const [isRunning, setIsRunning] = useState<boolean>(true);
  // The global clock rate travels with the project (file and autosave) since 1.1.2
  const [clockHz, setClockHz] = useState<number>(DEFAULT_CLOCK_HZ);
  // Counts the Simulation menu's "Custom…" picks: each one opens the toolbar's custom rate field
  const [clockCustomRequest, setClockCustomRequest] = useState(0);
  // The C / C++ program of the RV32I template (v2.0 C-3c): saved with the project (file and autosave); null = none
  const [rv32iProgram, setRv32iProgram] = useState<Rv32iProgram | null>(null);
  // The own-processor project (v2.0 B): ISA description, sources and target memories, saved in the circuit file
  const [ownIsaProject, setOwnIsaProject] = useState<OwnIsaProject | null>(null);
  const [stepCount, setStepCount] = useState<number>(0);

  // Selected preset (null by default for clean start)
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);

  // Active wiring state (direction-locked orthogonal segment drawing)
  const [wiringFrom, setWiringFrom] = useState<{
    compId: string;
    pinId: string;
    pinType: 'input' | 'output';
    x: number;
    y: number;
    direction?: WireDirection;
    hasDragged?: boolean;
    clickedWireId?: string;
    branchPoint?: { x: number; y: number };
    sourceWireId?: string;
    extendingWireId?: string;
    waypoints?: { x: number; y: number }[];
  } | null>(null);

  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Selected components & wires for multi-selection, deletion, rotation, or group dragging
  const [selectedCompIds, setSelectedCompIds] = useState<string[]>([]);
  const [selectedWireIds, setSelectedWireIds] = useState<string[]>([]);
  const selectedCompId = selectedCompIds.length === 1 ? selectedCompIds[0] : null;

  // Box Selection Marquee
  const [selectionBox, setSelectionBox] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);

  // Group drag initial offsets
  const dragGroupOffsetsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const dragRafRef = useRef<number | null>(null);
  const pendingDragCoordsRef = useRef<{ x: number; y: number } | null>(null);
  const [showClearConfirmModal, setShowClearConfirmModal] = useState<boolean>(false);

  // Backward compatibility setter wrappers
  const setSelectedCompId = (id: string | null) => {
    setSelectedCompIds(id ? [id] : []);
  };
  const setSelectedWireId = (id: string | null) => {
    setSelectedWireIds(id ? [id] : []);
  };

  // Wire Routing Style: Orthogonal (Manhattan / 90 degrees) vs Bezier (Curved)

  // Zoom & Pan Viewport State (Canvas Navigation)
  const [zoom, setZoom] = useState<number>(1);
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  /** Each sheet's zoom and pan while another one is shown (this session only: not saved with the project) */
  const sheetViewsRef = useRef(new Map<string, { zoom: number; pan: { x: number; y: number } }>());
  const [isPanning, setIsPanning] = useState<boolean>(false);
  const [canvasMode, setCanvasMode] = useState<'select' | 'pan'>('select');
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isSpacePressedRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Truth table & Karnaugh Map modal state
  const [showTruthTable, setShowTruthTable] = useState<boolean>(false);
  const [truthModalTab, setTruthModalTab] = useState<'table' | 'kmap'>('table');
  const [kmapSelectedOutputIdx, setKmapSelectedOutputIdx] = useState<number>(0);

  // Audio Buzzer & Web Audio refs (Shared singleton AudioContext to prevent exceeding hardware limits)
  const sharedAudioCtxRef = useRef<AudioContext | null>(null);
  const buzzerOscRef = useRef<OscillatorNode | null>(null);
  const buzzerGainRef = useRef<GainNode | null>(null);
  const buzzerLastStepRef = useRef<{ note: number; count: number; clockVal: boolean }>({
    note: -1,
    count: -1,
    clockVal: false,
  });

  const getAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') return null;
    try {
      if (!sharedAudioCtxRef.current) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        sharedAudioCtxRef.current = new AudioCtx();
      }
      if (sharedAudioCtxRef.current.state === 'suspended') {
        sharedAudioCtxRef.current.resume().catch(() => {});
      }
      return sharedAudioCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  // Waveform / Timing Scope State (Zamanlama Diyagramı)
  const [showWaveform, setShowWaveform] = useState<boolean>(false);
  const [isWaveformPaused, setIsWaveformPaused] = useState<boolean>(false);
  const [chronoLog, setChronoLog] = useState<ChronoLog>(() => emptyChronoLog());
  const [chronoLimit, setChronoLimit] = useState<number>(CHRONO_DEFAULT_LIMIT);
  // The active sheet's chronogram settings live on the sheet, so the autosave and the project file keep them:
  // - time source: undefined = automatic (the first clock by location, step mode without clocks), null = step mode
  // - selection: keys in display order + the top-level keys known then; null = automatic (every top-level loggable
  //   signal in the default order)
  // - display base of wide signals by key (unset = hexadecimal)
  const activeChrono = sheets.find((s) => s.id === activeSheetId)?.chrono;
  const chronoClockChoice = activeChrono?.clock;
  const chronoSelection = activeChrono?.selection ?? null;
  const chronoRadix = activeChrono?.radix;
  const updateChrono = (patch: Partial<ChronoSettings>) =>
    setSheets((prev) => prev.map((s) => (s.id === activeSheetId ? { ...s, chrono: { ...s.chrono, ...patch } } : s)));
  // Another sheet is another circuit: its log starts over (one log model per circuit state)
  useEffect(() => {
    setChronoLog(emptyChronoLog());
  }, [activeSheetId]);

  // Rename modal state
  const [renameModalCompId, setRenameModalCompId] = useState<string | null>(null);
  const [renameInputVal, setRenameInputVal] = useState<string>('');
  const [renameLabelPos, setRenameLabelPos] = useState<'top' | 'bottom' | 'center' | 'hidden'>('bottom');

  // Circuit Statistics & CMOS Transistor Report Modal state
  const [showStatsModal, setShowStatsModal] = useState<boolean>(false);
  const [statsReport, setStatsReport] = useState<CircuitAnalysisReport | null>(null);

  const handleOpenStatsModal = () => {
    const report = analyzeCircuit(components, wires);
    setStatsReport(report);
    setShowStatsModal(true);
  };

  const handleCopyStatsReport = () => {
    if (!statsReport) return;
    const lines = [
      tc('stats.title'),
      tc('stats.totalComponents', { totalComponents: statsReport.totalComponents }),
      tc('stats.totalTransistors', { totalCMOSTransistors: statsReport.totalCMOSTransistors }),
      tc('stats.criticalPath', { criticalPathDepth: statsReport.criticalPathDepth }),
      tc('stats.io', { inputCount: statsReport.inputCount, outputCount: statsReport.outputCount }),
      tc('stats.kinds', { combinationalCount: statsReport.combinationalCount, sequentialCount: statsReport.sequentialCount }),
      tc('stats.totalWires', { totalWires: statsReport.totalWires }),
      ``,
      tc('stats.breakdown'),
      ...statsReport.breakdown.map((b) => tc('stats.breakdownRow', { gateType: b.gateType, units: b.count, transistorsPerUnit: b.transistorsPerUnit, totalTransistors: b.totalTransistors })),
    ];
    navigator.clipboard.writeText(lines.join('\n'));
    showToast(tc('toast.statsCopied'));
  };

  // Boolean Logic Synthesizer Modal state (Boole İfadesinden ve Doğruluk Tablosundan Devre Sentezi)
  const [showSynthesizer, setShowSynthesizer] = useState<boolean>(false);
  const [synthMode, setSynthMode] = useState<'expression' | 'truthTable'>('expression');
  const [synthExprInput, setSynthExprInput] = useState<string>("A * B + C'");
  const [synthVarsCount, setSynthVarsCount] = useState<2 | 3 | 4>(3);
  const [synthTruthValues, setSynthTruthValues] = useState<Record<number, LogicValue>>({
    0: 0, 1: 0, 2: 1, 3: 0, 4: 1, 5: 1, 6: 0, 7: 1
  });
  const [synthGateType, setSynthGateType] = useState<'standard' | 'nand' | 'nor'>('standard');
  const [synthPlacement, setSynthPlacement] = useState<'replace' | 'append'>('replace');
  const [synthError, setSynthError] = useState<string | null>(null);

  // Floating Toast Notification state
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  // A newer toast restarts the timer, so an older one cannot hide it early
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((msg: string, durationMs = 3000) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), durationMs);
  }, []);

  // Keyboard Shortcuts Modal state
  const [showShortcutsModal, setShowShortcutsModal] = useState<boolean>(false);

  // Audio mute state
  const [isSoundMuted, setIsSoundMuted] = useState<boolean>(false);

  // IC Datasheet Viewer Modal state
  const [showDatasheetModal, setShowDatasheetModal] = useState<boolean>(false);
  const [selectedDatasheetId, setSelectedDatasheetId] = useState<string>('74hc283');
  const [datasheetSearch, setDatasheetSearch] = useState<string>('');
  // Escape closes the datasheets window (the canvas shortcuts are off while it is open)
  useEffect(() => {
    if (!showDatasheetModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowDatasheetModal(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showDatasheetModal]);

  // Subcircuit / Custom IC Packaging Modal state
  const [showSubcircuitModal, setShowSubcircuitModal] = useState<boolean>(false);
  const [subcircuitName, setSubcircuitName] = useState<string>(() => tc('subcircuit.defaultName'));
  const [subcircuitDesc, setSubcircuitDesc] = useState<string>(() => tc('subcircuit.defaultDesc'));
  const [subcircuitCopied, setSubcircuitCopied] = useState<boolean>(false);
  const [customSubcircuits, setCustomSubcircuits] = useState<CustomSubcircuit[]>(() => getAllSubcircuits());

  // HDL Code Generator Modal state (Verilog / VHDL / FPGA Constraints)
  const [showHdlModal, setShowHdlModal] = useState<boolean>(false);
  const [hdlLang, setHdlLang] = useState<'verilog' | 'vhdl'>('verilog');
  const [hdlActiveTab, setHdlActiveTab] = useState<'verilog' | 'vhdl' | 'fpga'>('verilog');
  const [hdlCopied, setHdlCopied] = useState<boolean>(false);
  // FPGA board map dialog; the mapping of each sheet (in memory; saved with the project in Aşama 6i-5)
  const [showFpgaDialog, setShowFpgaDialog] = useState<boolean>(false);
  // The C / C++ program window of the RV32I template (v2.0 step C-3c-2)
  const [showRv32iProgram, setShowRv32iProgram] = useState<boolean>(false);
  const [showOwnIsa, setShowOwnIsa] = useState<boolean>(false);
  const [showMediaConvert, setShowMediaConvert] = useState<boolean>(false);
  const [showPreferences, setShowPreferences] = useState<boolean>(false);
  // The RV32I debugger (v2.0 step C-5): its window, the breakpoints (byte addresses) and the one the run stopped at
  const [showRv32iDebug, setShowRv32iDebug] = useState<boolean>(false);
  const [rv32iBreakpoints, setRv32iBreakpoints] = useState<ReadonlySet<number>>(() => new Set());
  const [rv32iDebugHit, setRv32iDebugHit] = useState<number | null>(null);
  const { t: tRv32iDebug } = useTranslation(RV32I_DEBUG_NAMESPACE);
  // The profiler of the debugged processor (v4 F1): while it records, the run loop samples the PC after every run
  const rv32iProfiler = templateProfiler();
  const rv32iProfiling = rv32iProfiler.running;
  const [showRv32iProfile, setShowRv32iProfile] = useState<boolean>(false);
  const rv32iImem = useMemo(() => {
    if (!rv32iProfiling && !showRv32iProfile) return undefined;
    const id = findDebugTarget(components).imem;
    return id ? components.find((c) => c.id === id) : undefined;
  }, [components, rv32iProfiling, showRv32iProfile]);
  rv32iProfiler.setMemory(rv32iImem);
  // its trap unit (none on the plain template: the window then says it cannot take traps)
  const rv32iTrapProbes = useMemo(() => (rv32iProfiling || showRv32iProfile ? findTrapProbes(components) : null), [components, rv32iProfiling, showRv32iProfile]);
  rv32iProfiler.setTrapUnit(rv32iTrapProbes);
  // (one object per loaded program: the Profile window starts afresh on a new one)
  const rv32iSymbols = rv32iImem?.state.programSymbols;
  const rv32iImemBytes = rv32iImem ? rv32iMemBytesOf(rv32iImem) : undefined;
  const rv32iProfileProgram = useMemo(() => imemProgram(rv32iSymbols, rv32iImemBytes), [rv32iSymbols, rv32iImemBytes]);
  // What the run loop watches: the PC and the breakpoints (null without breakpoints or the profiler, so the loop reads
  // nothing), the PC its last run left, and what a hit does
  const rv32iPcProbe = useMemo(() => (rv32iBreakpoints.size || rv32iProfiling ? findPcProbe(components) : null), [components, rv32iBreakpoints, rv32iProfiling]);
  const rv32iWatchRef = useRef<BreakWatch | null>(null);
  rv32iWatchRef.current = rv32iPcProbe ? { pc: rv32iPcProbe, breakpoints: rv32iBreakpoints, ...(rv32iProfiling ? { sample: (pc: number | null, outputs: OutputReader) => rv32iProfiler.feed(pc, outputs) } : {}) } : null;
  const rv32iLastPcRef = useRef<number | null | undefined>(undefined);
  const rv32iBreakRef = useRef<(pc: number) => void>(() => {});
  const { t: tRv32iProgram } = useTranslation(RV32I_PROGRAM_NAMESPACE);
  const { t: tOwnIsa } = useTranslation(OWN_ISA_NAMESPACE);
  const { t: tMediaConvert } = useTranslation(MEDIA_CONVERT_NAMESPACE);
  const { t: tTerminal } = useTranslation(TERMINAL_NAMESPACE);
  const { t: tPreferences } = useTranslation(PREFERENCES_NAMESPACE);
  // How the program on the canvas's RV32I template ended (C-4c): shown in the status bar (desktop), the timing toolbar
  // (web) and the program window until RESET
  const rv32iHalt = useMemo(() => rv32iHaltOf(components), [components]);
  const rv32iHaltNote = (() => {
    if (!rv32iHalt) return null;
    const m = haltMessage(rv32iHalt);
    return { text: tRv32iProgram(m.key, m.params), tip: tRv32iProgram('halt.tip'), ok: rv32iHalt.cause === 'exit' && rv32iHalt.code === 0 };
  })();
  // Set below, once every modal's state is declared
  const canvasCoveredRef = useRef(false);
  const [fpgaMappings, setFpgaMappings] = useState<Record<string, BoardMapping>>({});
  const { t: tFpga } = useTranslation('fpga');

  // The project's simulation settings (Aşama 7g-3): unit or timed delay, delay noise. Every canvas run reads them
  // through a ref, so callbacks made before a change (the clock interval, deferred handlers) run in the new mode;
  // applySimSettings updates the ref at once, so a project that loads simulates in its own mode right away.
  const [simSettings, setSimSettings] = useState<SimulationSettings>(DEFAULT_SIMULATION_SETTINGS);
  // The options object is made once per settings object: the canvas run loop's kept engine goes on only with the same
  // options object (a new one, as after a settings change, starts a new engine)
  const simOptionsMadeRef = useRef<{ settings: SimulationSettings; options: ReturnType<typeof simulationOptionsOf> } | null>(null);
  const optionsOfSettings = (s: SimulationSettings) => {
    const made = simOptionsMadeRef.current;
    if (made && made.settings === s) return made.options;
    const options = simulationOptionsOf(s);
    simOptionsMadeRef.current = { settings: s, options };
    return options;
  };
  const simOptionsRef = useRef(simulationOptionsOf(simSettings));
  simOptionsRef.current = optionsOfSettings(simSettings);
  // The settings last applied, read by code that runs before a re-render (a preset opened at mount, after the restore)
  const simSettingsRef = useRef<SimulationSettings>(DEFAULT_SIMULATION_SETTINGS);
  const applySimSettings = (next: SimulationSettings) => {
    simSettingsRef.current = next;
    simOptionsRef.current = optionsOfSettings(next);
    setSimSettings(next);
  };
  // Part-delay timing with the chronogram recording: the run's slices go with its result, so the chronogram draws
  // what the logged values went through inside the slot (a run on a result not recorded yet goes on after its slices)
  const chronoRecordingRef = useRef(false);
  chronoRecordingRef.current = showWaveform && !isWaveformPaused;
  // Fast mode on a circuit with a loop of combinational parts runs in unit delay (7g-5d): the last run says so, and
  // the status bar (desktop) or the timing toolbar (web) shows a short note. Runs happen inside state updaters, so
  // the state is set only when the answer changes.
  const [fastFallback, setFastFallback] = useState(false);
  const fastFallbackRef = useRef(false);
  const noteFastFallback = (fallback: boolean | undefined) => {
    const next = !!fallback;
    if (fastFallbackRef.current === next) return;
    fastFallbackRef.current = next;
    setFastFallback(next);
  };
  // Fast mode on the engine, not the compiled kernel (v2.0 A-1): a part the kernel does not have yet. Shown only when
  // the loop note is not; a single step (always one engine slice) leaves it as it is
  const [fastOnEngine, setFastOnEngine] = useState(false);
  const fastOnEngineRef = useRef(false);
  const noteFastOnEngine = (onEngine: boolean | undefined) => {
    const next = !!onEngine;
    if (fastOnEngineRef.current === next) return;
    fastOnEngineRef.current = next;
    setFastOnEngine(next);
  };
  // The real-speed note (7g-5e-3): the run loop measures each rate's ticks over a window and notes the rates clearly
  // below their target. Set only when the shown values change
  const [clockLag, setClockLag] = useState<ClockLag | null>(null);
  const clockLagKeyRef = useRef('');
  const noteClockLag = (lag: ClockLag | null) => {
    const key = lag ? lag.map((l) => `${l.hz}:${l.actual}`).join(',') : '';
    if (clockLagKeyRef.current === key) return;
    clockLagKeyRef.current = key;
    setClockLag(lag);
  };
  // The note shows the slowest rate (with its target when that is not the global rate); its tooltip lists them all
  const clockLagNote = (() => {
    if (!clockLag?.length) return null;
    const [worst] = clockLag;
    const actual = formatHz(worst.actual);
    return {
      text: worst.hz === clockHz ? tc('status.clockLag', { actual }) : tc('status.clockLagOf', { target: formatHz(worst.hz), actual }),
      tip:
        clockLag.length === 1
          ? tc('status.clockLagTip', { actual })
          : tc('status.clockLagTipMany', { list: clockLag.map((l) => `${formatHz(l.hz)} → ≈ ${formatHz(l.actual)}`).join(', ') }),
    };
  })();
  const runSim = (comps: CircuitComponentInstance[], ws: CircuitWire[]) => {
    const sim = runSimRecorded(comps, ws);
    noteFastFallback(sim.fastFallback);
    noteFastOnEngine(sim.onEngine);
    return sim;
  };
  // An input the user worked (a click, a key): its run is noted for the simulation worker, which then takes the edit
  // into its running circuit as an input (simWorker/client.ts noteInputRun)
  const runInputSim = (prev: CircuitComponentInstance[], comps: CircuitComponentInstance[], ws: CircuitWire[]) => {
    const sim = runSim(comps, ws);
    noteInputRun({ components: prev, wires: ws }, comps, { components: sim.components, wires: sim.wires });
    return sim;
  };
  const runSimRecorded = (comps: CircuitComponentInstance[], ws: CircuitWire[]) => {
    const options = simOptionsRef.current;
    if (options?.timing !== 'timed' || !chronoRecordingRef.current) return simulateCircuit(comps, ws, undefined, options);
    // Only a run on the very list an earlier unrecorded run made goes on after it; a run on a changed copy of that
    // list (a clock tick) starts afresh, as the chronogram never sees the earlier list's values either
    const earlier = chronoSlicesOf.get(comps);
    const slices: ChronoSlice[] = earlier ? [...earlier.slices] : [];
    const base = earlier?.end ?? 0;
    let last: Record<string, WaveformValue> | undefined;
    const sim = simulateCircuit(comps, ws, undefined, {
      ...options,
      onSlice: (time, snapshot) => {
        // Only the parts with chronogram rows are copied; a slice that changes no logged value is not kept
        const values = chronoSliceValues(snapshot(hasChronoRows));
        if (last && sameChronoValues(last, values)) return;
        last = values;
        slices.push({ time: base + time, values });
      },
    });
    if (slices.length > 0) chronoSlicesOf.set(sim.components, { slices, end: base + (sim.time ?? 0) + 1 });
    return sim;
  };

  // Hex Memory Editor Modal state (RAM & ROM Matrix)
  // Hex editor of a parametric RAM / ROM (paged contents)
  const [memEditorCompId, setMemEditorCompId] = useState<string | null>(null);
  // A registry part's own window (PartDefinition.dialog), opened by double-click or its attribute row
  const [partDialogCompId, setPartDialogCompId] = useState<string | null>(null);
  // v6 "Expand to gates" of an HDL part, or File -> Import HDL as gates (src/hdlGates)
  const [gatesRequest, setGatesRequest] = useState<GatesDialogRequest | null>(null);

  // Automated Test Vector / Testbench Runner state
  const [showTestbenchModal, setShowTestbenchModal] = useState<boolean>(false);
  const [testbenchText, setTestbenchText] = useState<string>('');
  const [testbenchResult, setTestbenchResult] = useState<TestbenchResult | null>(null);

  // FSM State Machine Synthesizer Modal state
  const [showFsmModal, setShowFsmModal] = useState<boolean>(false);
  const [fsmStates, setFsmStates] = useState<FSMState[]>(FSM_PRESETS[0].states);
  const [fsmTransitions, setFsmTransitions] = useState<FSMTransition[]>(FSM_PRESETS[0].transitions);
  const [fsmSelectedPreset, setFsmSelectedPreset] = useState<string>('seq_101');
  // Live excitation / output equations for the FSM dialog (K-map variables A, B, C are Q1, Q0, X)
  // Not memoized: the message is read in the current UI language, and the check is tiny (at most 4 states)
  const fsmProblem = validateFSM(fsmStates, fsmTransitions);
  const fsmEquations = useMemo(() => {
    try {
      const res = synthesizeFSM(fsmStates, fsmTransitions);
      const named = (e: string) => e.replace(/A/g, 'Q1').replace(/B/g, 'Q0').replace(/C/g, 'X');
      return { d1: named(res.d1Expression), d0: named(res.d0Expression), z: named(res.zExpression) };
    } catch {
      return null;
    }
  }, [fsmStates, fsmTransitions]);

  // Preset Shelf Filter & Collapsible State
  const [isPresetsExpanded, setIsPresetsExpanded] = useState<boolean>(false);
  const [presetSearchQuery, setPresetSearchQuery] = useState<string>('');
  const [presetFilter, setPresetFilter] = useState<'all' | 'arithmetic' | 'basic' | 'sequential' | 'bus' | 'music_graphics' | 'processor' | 'gate_level'>('all');

  // Grid Snap State (10px grid snapping toggle)
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);

  // Palette search query
  const [paletteSearch, setPaletteSearch] = useState<string>('');

  // Canvas Grid background pattern style: 'dots' | 'lines' | 'clean'
  const [gridMode, setGridMode] = useState<'dots' | 'lines' | 'clean'>('lines');

  // Wire hover state for floating live signal tooltip
  const [hoveredWireId, setHoveredWireId] = useState<string | null>(null);
  // Wires are drawn on the wire layer (a canvas, wireCanvas.tsx); the picture export turns them into SVG for a moment
  const [wiresAsSvg, setWiresAsSvg] = useState(false);

  // Dragging state for moving components on canvas
  const [draggingCompId, setDraggingCompId] = useState<string | null>(null);

  // Manhattan wire corner / segment dragging state (supports waypoints)
  const [draggingWireJoint, setDraggingWireJoint] = useState<{
    wireId: string;
    type: 'corner1' | 'corner2' | 'segment' | 'waypoint';
    index?: number;
  } | null>(null);
  // Wire drag-to-branch state (pull a branch from anywhere on a wire)
  const wireDragStartRef = useRef<{
    wireId: string;
    fromCompId: string;
    fromPinId: string;
    tap: { x: number; y: number };
    startClientX: number;
    startClientY: number;
    didDrag: boolean;
  } | null>(null);

  const wiringStartTimeRef = useRef<number>(0);
  const canvasMouseUpRef = useRef<((e: React.MouseEvent) => void) | null>(null);
  const wiringFromRef = useRef<object | null>(null);
  // Set when a wire is finished on mouseup, so the click event of that same gesture doesn't start a new wire
  const suppressPinClickRef = useRef<boolean>(false);
  // Wires/components as they were when a segment drag started (segment moves are recomputed from it)
  const segmentDragStartRef = useRef<{
    components: CircuitComponentInstance[];
    wires: CircuitWire[];
    didMove: boolean;
  } | null>(null);

  const draggingWireJointRef = useRef<{
    wireId: string;
    type: 'corner1' | 'corner2' | 'segment' | 'waypoint';
    index?: number;
  } | null>(null);

  // Active component category tab in palette
  const [activeCategory, setActiveCategory] = useState<ComponentCategory>('gates');

  // Undo / Redo History Stacks
  interface HistorySnapshot {
    components: CircuitComponentInstance[];
    wires: CircuitWire[];
    // Notes/frames are added and deleted through the same history, so undo must restore them too
    annotations?: CircuitAnnotation[];
    // Appearances of the subcircuits used on the sheet (by reference: an appearance is never changed in place),
    // so undoing an appearance change puts the old drawing back with the pin places the snapshot was made with
    appearances?: Record<string, SubcircuitAppearance | undefined>;
  }
  const [historyStack, setHistoryStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);
  const dragStartSnapshotRef = useRef<{
    components: CircuitComponentInstance[];
    wires: CircuitWire[];
    didMove: boolean;
  } | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasContainerRef = useRef<HTMLDivElement | null>(null);
  // The canvas size (partCulling.ts) rides on the container's ref
  const { size: canvasSize, observe: observeCanvasSize } = useElementSize();
  const canvasContainerRefCb = useCallback(
    (el: HTMLDivElement | null) => {
      canvasContainerRef.current = el;
      observeCanvasSize(el);
    },
    [observeCanvasSize]
  );

  // Subcircuit appearance editor and the IC right-click menu
  const [appearanceEditDefId, setAppearanceEditDefId] = useState<string | null>(null);
  const [icMenu, setIcMenu] = useState<{ x: number; y: number; defId: string; compId?: string } | null>(null);
  // The debugger's role menu of a part that has no other context menu (v2.0 C-5)
  const [rv32iRoleMenu, setRv32iRoleMenu] = useState<{ x: number; y: number; compId: string } | null>(null);
  // A modal window covers the canvas: the canvas's keyboard shortcuts (Delete, Ctrl+Z, Space, R, paste...) must not
  // change the parts behind it. The floating windows (debugger, chronogram, terminals) leave the canvas usable.
  canvasCoveredRef.current =
    showFpgaDialog || showHdlModal || showRv32iProgram || showOwnIsa || showMediaConvert || showDatasheetModal ||
    showPresetsModal || showKMapModal || showNumberConverterModal || showAboutModal || showTruthTable || showSynthesizer ||
    showShortcutsModal || showSubcircuitModal || showTestbenchModal || showFsmModal || showStatsModal ||
    showClearConfirmModal || showPreferences || showRv32iProfile || !!memEditorCompId || !!gatesRequest ||
    !!appearanceEditDefId || !!renameModalCompId;

  /** The appearances of the subcircuits used by these parts */
  const usedAppearances = (comps: CircuitComponentInstance[]): Record<string, SubcircuitAppearance | undefined> => {
    const out: Record<string, SubcircuitAppearance | undefined> = {};
    for (const c of comps) {
      const id = c.type === 'subcircuit' ? c.state.subcircuitId : undefined;
      if (id && !(id in out)) out[id] = peekSubcircuitDefinition(id)?.appearance;
    }
    return out;
  };

  /**
   * A new appearance for a subcircuit: saved as a new definition object (the layout cache is keyed by it), then
   * every instance in every sheet and inside every other IC is re-laid (anchor kept in place, turned with the
   * anchor's facing) and its wires re-routed to the moved pins. The active sheet's change is one
   * undo step that also brings the old appearance back.
   */
  const applySubcircuitAppearance = (defId: string, appearance: SubcircuitAppearance | undefined, opts?: { skipActive?: boolean }) => {
    const oldDef = peekSubcircuitDefinition(defId);
    if (!oldDef || oldDef.appearance === appearance) return;
    if (!opts?.skipActive) recordHistory();
    const newDef: CustomSubcircuit = { ...oldDef, appearance };
    if (!appearance) delete newDef.appearance;
    saveCustomSubcircuit(newDef);
    for (const d of getAllSubcircuits()) {
      if (d.id === defId) continue;
      const r = relayoutInstances(d.components, d.wires, defId, oldDef, newDef);
      if (r) saveCustomSubcircuit({ ...d, components: r.comps, wires: r.wires });
    }
    setCustomSubcircuits(getAllSubcircuits());
    setSheets((prev) =>
      prev.map((sh) => {
        if (sh.id === activeSheetId) return sh;
        const r = relayoutInstances(sh.components, sh.wires, defId, oldDef, newDef);
        return r ? { ...sh, components: r.comps, wires: r.wires } : sh;
      })
    );
    if (opts?.skipActive) return;
    const r = relayoutInstances(components, wires, defId, oldDef, newDef);
    if (r) {
      const sim = runSim(r.comps, r.wires);
      setComponents(sim.components);
      setWires(sim.wires);
    }
  };

  // Record history snapshot helper
  const recordHistory = useCallback(
    (customComps?: CircuitComponentInstance[], customWires?: CircuitWire[]) => {
      const compsToSave = customComps || components;
      const wiresToSave = customWires || wires;
      // Built now, not inside the updater: that runs later, after the change being recorded (an appearance save
      // changes the definition registry right after this call)
      const snap: HistorySnapshot = {
        components: JSON.parse(JSON.stringify(compsToSave)),
        wires: JSON.parse(JSON.stringify(wiresToSave)),
        annotations: JSON.parse(JSON.stringify(annotations)),
        appearances: usedAppearances(compsToSave),
      };
      setHistoryStack((prev) => [...prev.slice(-30), snap]);
      setRedoStack([]);
    },
    [components, wires, annotations]
  );

  // Put a circuit on the canvas the way every edit does: wire repair + simulation.
  // Synthesised, imported or pasted wires are pin-to-pin connections that still need routing; the sheet's own ones
  // (an IC sheet's generated wires) stay as they are.
  const commitCircuit = (nextComps: CircuitComponentInstance[], nextWires: CircuitWire[]) => {
    const own = new Set(wires);
    const repaired = repairWires(nextWires, nextComps, { keepPinWires: (w) => own.has(w) });
    const sim = runSim(nextComps, repaired);
    setComponents(sim.components);
    setWires(sim.wires);
    return sim;
  };

  // Right-most x used by the current circuit (parts and wires), for appending new blocks beside it
  const getCircuitRightEdge = () => {
    let right = 0;
    for (const c of components) {
      right = Math.max(right, c.x + getComponentSize(c).width, ...[...c.inputs, ...c.outputs].map((p) => p.x));
    }
    for (const w of wires) {
      if (w.startPoint) right = Math.max(right, w.startPoint.x);
      if (w.endPoint) right = Math.max(right, w.endPoint.x);
    }
    return right;
  };

  // Keep active sheet in sync with canvas components, wires, and annotations. A running clock's batches are copied
  // at most once every SHEET_SYNC_RUNNING_MS (and once more after the last one): the copy is a second render of the
  // whole window, which cost each batch as much as showing it. Everything that needs the active sheet reads the canvas
  // itself (export, autosave, sheet switch), so the sheet's copy may lag behind while the clock runs
  const sheetSyncLatestRef = useRef({ components, wires, annotations, activeSheetId });
  sheetSyncLatestRef.current = { components, wires, annotations, activeSheetId };
  const sheetSyncAtRef = useRef(0);
  const sheetSyncTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const syncSheet = () => {
      sheetSyncAtRef.current = performance.now();
      const latest = sheetSyncLatestRef.current;
      setSheets((prev) =>
        prev.map((s) =>
          s.id === latest.activeSheetId ? { ...s, components: latest.components, wires: latest.wires, annotations: latest.annotations } : s
        )
      );
    };
    const batch = clockBatchRef.current;
    const fromRun = !!batch && batch.done !== undefined && batch.made === components;
    const wait = SHEET_SYNC_RUNNING_MS - (performance.now() - sheetSyncAtRef.current);
    if (fromRun && wait > 0) {
      // No sheet render follows: the batch is freed here
      clockBatchPendingRef.current = false;
      if (sheetSyncTimerRef.current === undefined)
        sheetSyncTimerRef.current = setTimeout(() => {
          sheetSyncTimerRef.current = undefined;
          syncSheet();
        }, wait);
      return;
    }
    if (sheetSyncTimerRef.current !== undefined) {
      clearTimeout(sheetSyncTimerRef.current);
      sheetSyncTimerRef.current = undefined;
    }
    syncSheet();
  }, [components, wires, annotations, activeSheetId]);
  useEffect(() => () => clearTimeout(sheetSyncTimerRef.current), []);

  // Undo / Redo: move one snapshot between the two stacks and put it on the canvas. Done outside the state
  // updaters (side effects inside an updater run twice under StrictMode and doubled the other stack)
  const restoreSnapshot = (snap: HistorySnapshot) => {
    // An appearance changed since the snapshot: put it back (other sheets and ICs follow) before placing the pins
    for (const [id, app] of Object.entries(snap.appearances ?? {})) {
      const def = peekSubcircuitDefinition(id);
      if (def && def.appearance !== app) applySubcircuitAppearance(id, app, { skipActive: true });
    }
    const refreshedComps = snap.components.map(updatePinPositions);
    const sim = runSim(refreshedComps, snap.wires);
    setComponents(sim.components);
    setWires(sim.wires);
    if (snap.annotations) setAnnotations(snap.annotations);
    setSelectedAnnotationId(null);
    setSelectedCompId(null);
    setSelectedWireId(null);
    setWiringFrom(null);
  };
  const currentSnapshot = (): HistorySnapshot => ({
    components: JSON.parse(JSON.stringify(components)),
    wires: JSON.parse(JSON.stringify(wires)),
    annotations: JSON.parse(JSON.stringify(annotations)),
    appearances: usedAppearances(components),
  });

  // Undo Handler
  const handleUndo = useCallback(() => {
    if (historyStack.length === 0) return;
    const previous = historyStack[historyStack.length - 1];
    setHistoryStack(historyStack.slice(0, -1));
    const now = currentSnapshot();
    setRedoStack((prevRedo) => [...prevRedo, now]);
    restoreSnapshot(previous);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyStack, components, wires, annotations]);

  // Redo Handler
  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack(redoStack.slice(0, -1));
    const now = currentSnapshot();
    setHistoryStack((prevHistory) => [...prevHistory, now]);
    restoreSnapshot(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [redoStack, components, wires, annotations]);

  // Continuous Clock Generator Loop. A clock with its own clockRateHz (set from its toolbar)
  // runs at that rate, the others follow the global clockHz. Clocks of one rate get a tick
  // together every half period (500 / hz ms) and take the level their high / low durations and
  // phase give for that tick.
  // Programmable generators take the simulation's global tick: they always run at the global clockHz (each ticked
  // part names its rate, PartTick.rateHz)
  const clockRatesKey = components
    .flatMap((c) => {
      const tk = getPart(c.type)?.tick;
      return tk ? [`${c.id}=${tk.rateHz?.(c, clockHz) ?? clockHz}`] : [];
    })
    .join(',');
  // The chiptune buzzer plays one note per clock step; while any clock runs above SOUND_MAX_HZ it follows its input as a
  // level instead (a held note sounds steadily, so a processor's sound register is heard; see the buzzer effect).
  // A tone generator (toneGenerator) then goes silent only when such a clock reaches it through the wires and parts before
  // it (toneRateMuted), so a steady tone or a melody of a slow clock keeps sounding beside a fast clock.
  const soundRateMuted =
    isRunning && clockRatesKey !== '' && clockRatesKey.split(',').some((entry) => Number(entry.slice(entry.lastIndexOf('=') + 1)) > SOUND_MAX_HZ);
  const [toneRateMuted, setToneRateMuted] = useState(false);
  // The notes about it light up only when a sound part is silent for it
  const soundRateMutedShown = isRunning && toneRateMuted;
  // Simulated time since each rate's last tick; kept across effect re-runs (a rate change restarts the loop)
  const clockPhaseRef = useRef<Record<string, number>>({});
  // The run loop in the simulation worker (a preference, off by default): fast mode only, not while the chronogram
  // records or the RV32I debugger watches the PC (those read every run), and not again in a run the worker refused
  const simWorkerPref = usePreference('simWorker');
  const [simWorkerRefused, setSimWorkerRefused] = useState(false);
  const simWorkerSessionRef = useRef<SimWorkerSession | null>(null);
  // (the drag's hold on the worker ends with the drag, however it ends)
  useEffect(() => {
    if (!draggingCompId) simWorkerSessionRef.current?.hold(false);
  }, [draggingCompId]);
  // A snapshot shown frees the worker's next one at once (not a frame later); the next is shown in the next frame
  useEffect(() => {
    simWorkerSessionRef.current?.frame({ components, wires }, performance.now(), false);
  }, [components, wires]);
  if (!isRunning && simWorkerRefused) setSimWorkerRefused(false);
  const simWorkerOn =
    simWorkerPref && !simWorkerRefused && simWorkerAvailable() && simSettings.timing === 'fast' && !(showWaveform && !isWaveformPaused) && !rv32iPcProbe;
  // The wires the canvas shows. Several frames' runs may queue up before React renders, so a run also notes the wires
  // it left for the parts it made (input: the wires the canvas showed then): the next run on those parts goes on from
  // them while the canvas still shows the same wires (an edit in between gives the canvas new wires)
  const wiresRef = useRef(wires);
  wiresRef.current = wires;
  const runWiresOf = useRef(new WeakMap<CircuitComponentInstance[], { input: CircuitWire[]; output: CircuitWire[] }>());
  // Measured time (ms) of a step that runs the circuit and of one that only ticks: they set how many steps a frame
  // takes of each kind
  const simCostRef = useRef(0.5);
  const tickCostRef = useRef(0.01);
  // The last batch of steps a frame handed to React, and how many of them the run took (set when it ran): the clocks'
  // phases move on only by the time of the steps that ran
  const clockBatchRef = useRef<ClockBatch | null>(null);
  // A frame's batch waits until React has shown the last one and run the effects that follow it: batches never queue
  // up, and the effects that follow the parts (the chronogram) see each batch on its own. Every new parts list makes a
  // new copy of the active sheet (the effect below), whose own render comes last: the batch is freed after it, so
  // that render does not merge with the next batch (a chain of updates from effects React warns about)
  const clockBatchPendingRef = useRef(false);
  const clockPendingSinceRef = useRef(0);
  const shownComponentsRef = useRef(components);
  shownComponentsRef.current = components;
  // The canvas's GDB server (v4 F1, desktop): it pauses the clock, runs a runner of its own and shows what it ran to
  const isRunningRef = useRef(isRunning);
  isRunningRef.current = isRunning;
  useEffect(() => {
    setCanvasGdbHost({
      lists: () => ({ components: shownComponentsRef.current, wires: wiresRef.current, options: simOptionsRef.current }),
      apply: (next, nextWires) => {
        rv32iLastPcRef.current = undefined;
        setRv32iDebugHit(null);
        setComponents(next);
        setWires(nextWires);
      },
      pause: () => {
        const was = isRunningRef.current;
        if (was) setIsRunning(false);
        return was;
      },
    });
    return () => setCanvasGdbHost(null);
  }, []);
  // When React committed the batch's parts (the frame budget counts the time up to it as the batch's)
  useLayoutEffect(() => {
    const batch = clockBatchRef.current;
    if (batch && batch.made === components && batch.shownAt === undefined) batch.shownAt = performance.now();
  }, [components]);
  useEffect(() => {
    // Only once the batch has run and the sheet holds what it made (or an edit has already replaced that)
    const batch = clockBatchRef.current;
    if (!batch) {
      clockBatchPendingRef.current = false;
      return;
    }
    if (batch.done === undefined) return;
    const made = batch.made;
    // (with no active sheet the sync writes nowhere: the batch is freed too, else each one waits out CLOCK_STUCK_MS)
    if (!made || shownComponentsRef.current !== made || !sheets.some((sh) => sh.id === activeSheetId) || sheets.some((sh) => sh.components === made))
      clockBatchPendingRef.current = false;
  }, [sheets, activeSheetId]);
  useEffect(() => {
    // A batch the run took before the loop restarted moves the phases now; one still waiting for its run (it is
    // queued, so it runs) does when the next frame finds it done
    const settleLast = () => {
      const batch = clockBatchRef.current;
      if (batch?.done === undefined) return;
      clockBatchRef.current = null;
      settleClockBatch(clockPhaseRef.current, batch);
    };
    settleLast();
    if (!isRunning || !clockRatesKey) return;

    const byRate = new Map<number, Set<string>>();
    clockRatesKey.split(',').forEach((entry) => {
      const at = entry.lastIndexOf('=');
      const hz = Number(entry.slice(at + 1));
      if (!(hz > 0)) return;
      if (!byRate.has(hz)) byRate.set(hz, new Set());
      byRate.get(hz)!.add(entry.slice(0, at));
    });
    const rates = [...byRate.keys()];
    // The simulation worker (Preferences > Performance, off by default): it runs the clock on a copy of its own and
    // this loop only shows what it posts (simWorker/client.ts); a circuit it does not run comes back here
    if (simWorkerOn) {
      const session = new SimWorkerSession(
        {
          lists: { components: shownComponentsRef.current, wires: wiresRef.current },
          options: simOptionsRef.current,
          subcircuits: getAllSubcircuits(),
          rates: [...byRate].map(([hz, ids]) => [hz, [...ids]]),
          phases: { ...clockPhaseRef.current },
        },
        {
          apply(next, base, applied) {
            setComponents((prev) => {
              const on = prev === base.components;
              applied(on);
              return on ? next.components : prev;
            });
            setWires((prev) => (prev === base.wires ? next.wires : prev));
          },
          noteLag: noteClockLag,
          noteFastFallback,
          refused: () => setSimWorkerRefused(true),
        }
      );
      simWorkerSessionRef.current = session;
      // (the page's phase record: one object for the whole life of the page, kept up to date in place)
      const pagePhases = clockPhaseRef.current;
      let shown = requestAnimationFrame(function show(now) {
        shown = requestAnimationFrame(show);
        session.frame({ components: shownComponentsRef.current, wires: wiresRef.current }, now);
      });
      return () => {
        cancelAnimationFrame(shown);
        simWorkerSessionRef.current = null;
        session.end();
        // The next run (here or in the worker) goes on from the phases of the circuit shown, not from the start's
        if (session.phases) Object.assign(pagePhases, session.phases);
        noteClockLag(null);
      };
    }
    // One engine kept from tick to tick while the loop runs (7g-5e-2): it goes on from the lists it last handed out,
    // and starts afresh from any other (an edit, an input click, other settings, React calling an updater again)
    const runner = createClockRunner();
    let last: number | undefined;
    // The real-speed window: when it began and the ticks each rate took in it, against real time (slow frames, the
    // time past CLOCK_MAX_FRAME_MS they do not catch up and frames that wait for React all count as lag). Only a real
    // pause starts a new one: the page hidden (the browser slows or stops its frames), noted by visibilitychange as
    // its frames may not run then. The first frame the page shows again starts the window and catches up none of the
    // pause (no batch of it runs later). A batch's ticks count in the window its frame belongs to: one made before
    // the window began is left out
    let windowFrom: number | undefined;
    let paused = document.hidden;
    const onVisibility = () => {
      if (document.hidden) paused = true;
    };
    document.addEventListener('visibilitychange', onVisibility);
    const windowTicks = new Map<number, number>();
    const countTicks = (batch: ClockBatch, ticked: Map<number, number>) => {
      if (windowFrom === undefined || batch.born === undefined || batch.born < windowFrom) return;
      ticked.forEach((n, hz) => windowTicks.set(hz, (windowTicks.get(hz) ?? 0) + n));
    };
    const judgeWindow = (now: number) => {
      if (paused) {
        windowFrom = undefined;
        if (document.hidden) return;
        paused = false;
        last = undefined;
      }
      if (windowFrom === undefined) {
        windowFrom = now;
        windowTicks.clear();
        return;
      }
      // The window ends where the batch not yet counted began (its ticks go to the next window), else now
      const open = clockBatchRef.current?.born;
      const cut = open !== undefined && open >= windowFrom ? open : now;
      const span = cut - windowFrom;
      if (span < CLOCK_LAG_WINDOW_MS) return;
      const shown = clockLagKeyRef.current !== '';
      const lag: (ClockLag[number] & { share: number })[] = [];
      let behind = false;
      for (const hz of rates) {
        const expected = (2 * hz * span) / 1000;
        if (expected < CLOCK_LAG_MIN_TICKS) continue;
        const share = (windowTicks.get(hz) ?? 0) / expected;
        if (share < (shown ? CLOCK_LAG_HIDE : CLOCK_LAG_SHOW)) behind = true;
        if (share < CLOCK_LAG_HIDE) lag.push({ hz, actual: roughHz((share * expected * 500) / span), share });
      }
      lag.sort((a, b) => a.share - b.share);
      noteClockLag(behind ? lag.map(({ hz, actual }) => ({ hz, actual })) : null);
      windowFrom = cut;
      windowTicks.clear();
    };
    // The time a batch may run while the run is behind, and whether the last batch fell behind its ticks
    const behindBudget = new ClockBudget();
    let behind = false;
    let frame = requestAnimationFrame(function run(now) {
      frame = requestAnimationFrame(run);
      behindBudget.frameAt(now);
      const phases = clockPhaseRef.current;
      judgeWindow(now);
      // The time of a frame that waited is caught up in the next one. A batch React has not run for long is given up:
      // its run, should it still come, leaves the parts as they are
      if (clockBatchPendingRef.current) {
        if (now - clockPendingSinceRef.current < CLOCK_STUCK_MS) return;
        clockBatchPendingRef.current = false;
        const stuck = clockBatchRef.current;
        if (stuck && stuck.done === undefined) stuck.abandoned = true;
      }
      if (clockBatchRef.current) {
        // A batch not run by now never changes the parts: its ticks come again
        const settled = clockBatchRef.current;
        if (settled.done === undefined) settled.abandoned = true;
        // Whether the run is behind its ticks; behind, the budget learns the batch's overhead and display frames
        if (!settled.abandoned && settled.spent !== undefined && settled.born !== undefined) {
          behind = (settled.done ?? 0) < settled.ats.length || !settled.complete;
          if (behind) behindBudget.settle({ born: settled.born, now, spent: settled.spent, shownAt: settled.shownAt });
        }
        countTicks(settled, settleClockBatch(phases, settled));
        clockBatchRef.current = null;
        // The RV32I debugger: the PC the run left, and a breakpoint it stopped at ends the run here
        if (!settled.abandoned && settled.pcTo !== undefined) rv32iLastPcRef.current = settled.pcTo;
        if (!settled.abandoned && settled.hit !== undefined) {
          rv32iBreakRef.current(settled.hit);
          return;
        }
      }
      // A frame runs the ticks that fell due since the last one (a hidden window's pause is not caught up)
      const dt = last === undefined ? 0 : Math.min(now - last, CLOCK_MAX_FRAME_MS);
      last = now;
      // Decide the edges here, outside the state updater, so the updater stays pure (React may call it twice).
      // The frame's ticks of every rate, by time; ticks of several rates at one time make one step. Past the frame's
      // budget the clocks all slow down alike: the simulated time stops at the last step that ran
      // The run stops after maxSims steps that run the circuit (the steps after them come again in the next frame);
      // maxSteps bounds the steps that only tick. While the chronogram records, a frame takes one change of level, as
      // the chronogram records what each render shows
      const next = rates.map((hz) => ({ hz, half: 500 / hz, at: 500 / hz - (phases[hz] ?? 0) }));
      // Behind its ticks, a batch runs for the time its display frames leave it (behindBudget)
      const budget = behind ? behindBudget.next() : CLOCK_FRAME_BUDGET_MS;
      const maxSims = chronoRecordingRef.current ? 1 : Math.max(1, Math.floor(budget / simCostRef.current));
      const maxSteps = Math.max(maxSims, Math.min(CLOCK_MAX_STEPS, Math.floor(budget / tickCostRef.current)));
      const batch: ClockBatch = { rates, dt, ats: [], ticks: [], complete: true, born: now, pcFrom: rv32iLastPcRef.current };
      const watch = rv32iWatchRef.current;
      const steps: Set<string>[][] = [];
      for (;;) {
        let at = Infinity;
        for (const r of next) if (r.at < at) at = r.at;
        if (at > dt + CLOCK_EPS_MS) break;
        if (steps.length >= maxSteps) {
          batch.complete = false;
          break;
        }
        const step: Set<string>[] = [];
        const hzs: number[] = [];
        for (const r of next) {
          if (r.at - at < CLOCK_EPS_MS) {
            step.push(byRate.get(r.hz)!);
            hzs.push(r.hz);
            r.at += r.half;
          }
        }
        steps.push(step);
        batch.ats.push(at);
        batch.ticks.push(hzs);
      }
      if (steps.length === 0) {
        batch.done = 0;
        settleClockBatch(phases, batch);
        return;
      }

      clockBatchRef.current = batch;
      clockBatchPendingRef.current = true;
      clockPendingSinceRef.current = now;
      // The updater notes what the run did on the batch. React calls it again only on the same base (a render it threw
      // away): the circuit has no transitions, so no update before it waits in a lane of its own to be rebased
      setComponents((prev) => {
        batch.wires = undefined;
        if (batch.abandoned) return prev;
        try {
          // The costs are measured on the first of React's calls only
          const measure = batch.done === undefined;
          let simTime = 0;
          const shown = wiresRef.current;
          const known = runWiresOf.current.get(prev);
          let ws = known && (known.input === shown || known.output === shown) ? known.output : shown;
          // Timed runs while the chronogram records keep the run-per-list path: their slices go with the list each run
          // makes (runSimRecorded). Every other run goes on in the kept engine, which hands React one copy at the end.
          // Until a run comes, the ticks are also applied to the list itself: a batch that only ticks (inside a long
          // high / low stretch) shows that list, with only the clocks new and the wires as they were, as a copy of the
          // whole circuit would make every part and wire new (the engine then starts afresh from the next batch's list)
          const options = simOptionsRef.current;
          const recorded = options?.timing === 'timed' && chronoRecordingRef.current;
          let list = prev;
          let done = 0;
          let ran = 0;
          let lastPc = batch.pcFrom;
          batch.hit = undefined;
          // The engine's start afresh (after an edit, a click, a batch that only ticked) is a one-off cost: it is not
          // measured, so it does not slow the next frames down
          if (!recorded) runner.resume(prev, ws, options);
          // The profiler also samples the list it goes on from: a click between batches (the IRQ switch) can enter an
          // interrupt in the cycle it is in, which commits at the next rising edge before any run's sample shows it
          if (watch?.sample && !recorded) watch.sample(runner.outputWord(watch.pc.id, watch.pc.idx), runner);
          const began = performance.now();
          for (const step of steps) {
            done++;
            // A tick that changes no level still has to be counted
            let levelChanged = false;
            if (recorded || ran === 0) {
              const updated = step.reduce((l, ids) => tickClocks(l, ids), list);
              if (updated !== list) levelChanged = updated.some((c, i) => c !== list[i] && c.state.on !== list[i].state.on);
              list = updated;
            }
            if (!recorded) {
              levelChanged = false;
              // Every rate of the step ticks (no short-circuit once one level has changed)
              for (const ids of step) if (runner.tick(ids).levelChanged) levelChanged = true;
            }
            if (!levelChanged) continue;
            const simBegan = performance.now();
            const sim = recorded ? runSimRecorded(list, ws) : runner.run();
            simTime += performance.now() - simBegan;
            noteFastFallback(sim.fastFallback);
            noteFastOnEngine(sim.onEngine);
            if (recorded) {
              list = sim.components;
              ws = sim.wires;
            }
            ran++;
            // The RV32I debugger (C-5b): the PC after every run; a breakpoint stops the batch at this step
            if (watch && !recorded) {
              const w = watchPc(runner, watch, lastPc);
              lastPc = w.pc;
              watch.sample?.(w.pc, runner);
              if (w.hit) {
                batch.hit = w.pc!;
                break;
              }
            }
            if (ran >= maxSims) break;
          }
          if (!recorded && ran > 0) {
            // The copy handed out comes with every batch that runs: it counts with the runs
            const handBegan = performance.now();
            const handed = runner.hand();
            simTime += performance.now() - handBegan;
            list = handed.components;
            ws = handed.wires;
          }
          if (watch) batch.pcTo = lastPc;
          batch.done = done;
          if (measure) {
            batch.spent = performance.now() - began;
            if (ran > 0) simCostRef.current = Math.max(CLOCK_MIN_STEP_MS, (simCostRef.current + simTime / ran) / 2);
            const tickTime = (performance.now() - began - simTime) / done;
            tickCostRef.current = Math.max(CLOCK_MIN_STEP_MS, (tickCostRef.current + tickTime) / 2);
          }
          if (list === prev) {
            // Nothing to show: no render follows to free the next batch
            clockBatchPendingRef.current = false;
            return prev;
          }
          if (ws !== shown) {
            runWiresOf.current.set(list, { input: shown, output: ws });
            batch.wires = ws;
          }
          batch.made = list;
          return list;
        } catch (err) {
          clockBatchPendingRef.current = false;
          throw err;
        }
      });
      // The run's wires go in the same render as its parts: queued after them, this updater runs after theirs (the
      // wires hook comes after the parts hook). A setWires inside the parts' updater would be an update during render,
      // which makes React render the whole simulator twice per batch
      setWires((current) => batch.wires ?? current);
    });

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVisibility);
      settleLast();
      noteClockLag(null);
    };
  }, [isRunning, clockRatesKey, simWorkerOn]);

  // 74123 pulses run on the run clock, which only advances while the simulation runs (they freeze while it stops)
  useEffect(() => {
    setTtlRunning(isRunning);
  }, [isRunning]);

  // When the soonest running 74123 pulse ends (subcircuits included), simulate again so it can end
  useEffect(() => {
    if (!isRunning) return;
    let soonest = Infinity;
    const scan = (list: CircuitComponentInstance[]) => {
      for (const c of list) {
        const chip = ttlChipOf(c.type);
        const t = chip ? ttlNextDeadline(chip, c.state.ttlSeq) : undefined;
        if (t !== undefined && t < soonest) soonest = t;
        if (c.state.subcircuitInternal && icMayHold(c, isTtlChipType)) scan(c.state.subcircuitInternal.components);
      }
    };
    scan(components);
    if (soonest === Infinity) return;
    // Browser timers are coarse (a few ms); a shorter pulse ends on the first wake-up
    const timer = setTimeout(() => {
      setComponents((prev) => {
        const sim = runSim(prev, wires);
        setWires(sim.wires);
        return sim.components;
      });
    }, Math.max(0, Math.ceil(soonest - ttlNow())));
    return () => clearTimeout(timer);
  }, [isRunning, components, wires]);

  // Registry parts ask for a new run when their outputs change outside an edit (a Tcl runtime finished loading). Not
  // while the simulation worker runs the circuit: it runs it on its own (a byte typed into a terminal reaches it
  // through the inbox), and a run of the page's copy, whose quiet ICs' insides lag (simWorker/innerSync.ts), would
  // go to the worker as an edit and put the page's older line levels and part states over its own (a UART frame cut
  // in the middle: characters lost and garbage on a terminal)
  useEffect(
    () =>
      onSimulationRequest(() => {
        if (SimWorkerSession.running) return;
        setComponents((prev) => {
          const sim = runSim(prev, wires);
          setWires(sim.wires);
          return sim.components;
        });
      }),
    [wires]
  );

  // Parts whose outputs change on the wall clock by themselves (a power-on reset pulse ends whether the simulation
  // runs or not; a real-time clock, inside ICs too): simulate again when the soonest one is due
  const partWake = useMemo(() => {
    let soonest = Infinity;
    const now = wallClockNow();
    const scan = (list: CircuitComponentInstance[], top: boolean) => {
      for (const c of list) {
        const t = getPart(c.type)?.wakeAt?.(c, top, now);
        if (t !== undefined && t < soonest) soonest = t;
        if (c.state.subcircuitInternal && icMayHold(c, wakesOnClock)) scan(c.state.subcircuitInternal.components, false);
      }
    };
    scan(components, true);
    return soonest;
  }, [components]);

  useEffect(() => {
    if (partWake === Infinity) return;
    const timer = setTimeout(() => {
      setComponents((prev) => {
        const sim = runSim(prev, wires);
        setWires(sim.wires);
        return sim.components;
      });
    }, Math.max(0, Math.ceil(partWake - wallClockNow()) + 5));
    return () => clearTimeout(timer);
  }, [partWake, components, wires]);

  // Read once at the first render: the mount effect removes it from the address (and may run twice in dev)
  const urlPresetIdRef = useRef<string | null>(
    typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('preset')
  );

  // Initial simulation run & auto-load saved workspace from localStorage or URL preset on mount
  useEffect(() => {
    // A ?preset= link opens that preset on a new sheet next to the saved session (loading it in place used
    // to skip the restore, and the next autosave then overwrote the saved session with the preset)
    const urlPresetId = urlPresetIdRef.current;
    const urlPreset = urlPresetId ? CIRCUIT_PRESETS.find((p) => p.id === urlPresetId) : undefined;
    let restored = false;
    try {
      const saved = localStorage.getItem('logic_workspace_autosave');
      if (saved) {
        const data = JSON.parse(saved, projectReviver);
        // RAM / ROM parts of an older session that follow the old memory rules are converted
        let legacyReport = emptyLegacyReport();
        const upgrade = <T extends { components?: CircuitComponentInstance[]; wires?: CircuitWire[] }>(c: T): T => {
          const r = upgradeLegacyCircuit(c);
          legacyReport = addLegacyReports(legacyReport, r.report);
          return r.circuit;
        };
        if (data && Array.isArray(data.components)) Object.assign(data, upgrade(data));
        if (data && Array.isArray(data.sheets)) data.sheets = data.sheets.map((sh: CircuitSheet) => (sh.id === data.activeSheetId ? sh : upgrade(sh)));
        // Restore when any sheet has content (the active sheet may be an empty one)
        const hasSheetContent =
          Array.isArray(data?.sheets) &&
          data.sheets.some(
            (sh: CircuitSheet) =>
              (sh.components?.length || 0) > 0 || (sh.wires?.length || 0) > 0 || (sh.annotations?.length || 0) > 0
          );
        const hasNotes = Array.isArray(data?.annotations) && data.annotations.length > 0;
        if (data && Array.isArray(data.components) && (data.components.length > 0 || hasNotes || hasSheetContent)) {
          let droppedParts = 0;
          const known = (list: CircuitComponentInstance[] = []) => {
            const kept = list.filter(isKnownPart);
            droppedParts += list.length - kept.length;
            return kept;
          };
          // The session does not carry its ICs: the presets' ones the library lost are taken back from the presets
          const sessionSheets: CircuitSheet[] = Array.isArray(data.sheets) ? data.sheets : [];
          if (installMissingPresetSubcircuits([data.components, ...sessionSheets.map((sh) => sh.components)], CIRCUIT_PRESETS) > 0) {
            setCustomSubcircuits(getAllSubcircuits());
          }
          const refreshedComps = known(data.components).map((c: CircuitComponentInstance) =>
            updatePinPositions({ ...c, x: snapTo10(c.x), y: snapTo10(c.y) })
          );
          // (an IC sheet saved with its generated pin-to-pin wires comes back as it was saved)
          const repaired = repairWires(data.wires || [], refreshedComps, KEEP_PIN_WIRES);
          applySimSettings(readSimulationSettings(data.simulation));
          setClockHz(readClockHz(data.clockHz));
          setRv32iProgram(parseRv32iProgram(data.rv32iProgram));
          setOwnIsaProject(parseOwnIsaProject(data.ownIsaProject));
          setRv32iBreakpoints(parseBreakpoints(data.rv32iBreakpoints));
          restoreLessonRef(data.lesson);
          const sim = runSim(refreshedComps, repaired);
          setComponents(sim.components);
          setWires(sim.wires);
          const savedSheets: CircuitSheet[] = Array.isArray(data.sheets) ? data.sheets : [];
          // A saved active id that names no saved sheet: the canvas gets a sheet of its own (an active id with no
          // sheet left the canvas out of every sheet, and a running clock waited a second for each batch)
          const activeKnown = savedSheets.some((sh) => sh.id === data.activeSheetId);
          const restoredActiveId: string = activeKnown
            ? data.activeSheetId
            : savedSheets.length === 0 || !savedSheets.some((sh) => sh.id === 'sheet_1')
              ? 'sheet_1'
              : `sheet_${Date.now()}`;
          const restoredAnnotations: CircuitAnnotation[] = Array.isArray(data.annotations) ? data.annotations : [];
          // The active sheet's entry gets the restored canvas explicitly: with a preset sheet added below, the
          // sync effect never writes it back
          const activeEntry = { components: sim.components, wires: sim.wires, annotations: restoredAnnotations };
          setSheets(
            savedSheets.length > 0
              ? [
                  ...savedSheets.map((sh: CircuitSheet) =>
                    sh.id === restoredActiveId ? { ...sh, ...activeEntry } : { ...sh, components: known(sh.components) }
                  ),
                  ...(activeKnown ? [] : [{ id: restoredActiveId, name: tc('sheet.main'), ...activeEntry }]),
                ]
              : [{ id: 'sheet_1', name: tc('sheet.main'), ...activeEntry }]
          );
          setActiveSheetId(restoredActiveId);
          setAnnotations(restoredAnnotations);
          setFpgaMappings(readSheetMappings(data.fpgaMappings, savedSheets.length > 0 ? [...savedSheets.map((sh) => sh.id), ...(activeKnown ? [] : [restoredActiveId])] : ['sheet_1']));
          restored = true;
          if (!urlPreset) {
            const memNote = legacyMemoryNote(legacyReport);
            showToast(
              droppedParts > 0
                ? tc('toast.restoredDropped', { droppedParts, memSuffix: memNote ? `; ${memNote}` : '' })
                : memNote
                  ? tc('toast.restoredNote', { memNote })
                  : tc('toast.restored'),
              droppedParts > 0 || memNote ? 8000 : undefined
            );
            return;
          }
        }
      }
    } catch {
      // ignore
    }

    if (urlPreset) {
      // Handled once: a reload must not open the preset on yet another sheet
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('preset');
        window.history.replaceState(window.history.state, '', url.toString());
      } catch {
        // ignore
      }
      if (restored) {
        const newId = `sheet_${Date.now()}`;
        setSheets((prev) => [...prev, { id: newId, name: urlPreset.name, components: [], wires: [], annotations: [] }]);
        setActiveSheetId(newId);
        setAnnotations([]);
        showToast(tc('toast.presetNewSheet', { name: urlPreset.name }));
      }
      // Nothing to undo on a freshly opened sheet
      handleLoadPreset(urlPreset.id, () => {
        setHistoryStack([]);
        setRedoStack([]);
      });
      return;
    }

    const sim = runSim(components, wires);
    setComponents(sim.components);
    setWires(sim.wires);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced Auto-Save to localStorage. A running clock changes the circuit every tick and would push the
  // debounce back forever, so a save is never more than 5 s late, and the page also saves when closed/hidden.
  const autosaveSnapshotRef = useRef({ components, wires, annotations, sheets, activeSheetId, fpgaMappings, simulation: simSettings, clockHz, rv32iProgram, ownIsaProject, rv32iBreakpoints: serializeBreakpoints(rv32iBreakpoints) });
  autosaveSnapshotRef.current = { components, wires, annotations, sheets, activeSheetId, fpgaMappings, simulation: simSettings, clockHz, rv32iProgram, ownIsaProject, rv32iBreakpoints: serializeBreakpoints(rv32iBreakpoints) };
  const lastAutosaveRef = useRef(Date.now());
  const autosaveFullRef = useRef(false);
  const autosaveNoImagesRef = useRef(false);
  // When the last full autosave was too big (AUTOSAVE_IC_STATE_LIMIT) and went without the ICs' inner state; a full one
  // is tried again a minute later (stringifying the full session took 160 ms, 2026-12-29), and the toast is shown once
  const autosaveNoIcStateAtRef = useRef(0);
  const autosaveNoIcStateToldRef = useRef(false);
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const writeAutosave = useCallback(() => {
    const snap = autosaveSnapshotRef.current;
    lastAutosaveRef.current = Date.now();
    try {
      const sheetsHaveContent = snap.sheets.some(
        (s) => s.components.length > 0 || s.wires.length > 0 || (s.annotations || []).length > 0
      );
      if (snap.components.length === 0 && snap.wires.length === 0 && snap.annotations.length === 0 && !sheetsHaveContent && !snap.rv32iProgram && !snap.ownIsaProject) {
        // Cleared workspace: forget the old session instead of restoring it next time
        localStorage.removeItem('logic_workspace_autosave');
        return;
      }
      // the board mappings of the sheets that still exist (FPGA map dialog, .circ boardmap)
      const fpga = readSheetMappings(snap.fpgaMappings, snap.sheets.map((s) => s.id));
      // (while the worker runs the clock: the last snapshot whose ICs' insides are of its time)
      // (the active sheet's entry in `sheets` is left empty: the restore gives it the canvas, components and wires; kept,
      // it doubled the session)
      const sheets = snap.sheets.map((sh) => (sh.id === snap.activeSheetId ? { ...sh, components: [], wires: [] } : sh));
      const data = { ...snap, sheets, ...savedLists({ components: snap.components, wires: snap.wires }), fpgaMappings: fpga, lesson: lessonFileRef(), timestamp: Date.now() };
      const quota = (err: unknown) =>
        err instanceof DOMException && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
      // A session holding a large IC tree (the v6 samples' cores: 34 MB with their ICs' inner state, 0.4 MB without)
      // is saved without that state, so it fits and leaves the storage to the IC library
      let noIcState = Date.now() - autosaveNoIcStateAtRef.current < 60_000;
      let text = noIcState ? '' : JSON.stringify(data, projectReplacer);
      if (noIcState || text.length > AUTOSAVE_IC_STATE_LIMIT) {
        if (!noIcState) autosaveNoIcStateAtRef.current = Date.now();
        noIcState = true;
        text = JSON.stringify(data, projectReplacerWithoutIcState());
        if (!autosaveNoIcStateToldRef.current) {
          autosaveNoIcStateToldRef.current = true;
          showToastRef.current(tc('toast.autosaveNoIcState'), 8000);
        }
      } else {
        autosaveNoIcStateAtRef.current = 0;
        autosaveNoIcStateToldRef.current = false;
      }
      // (for the GUI tests: the size of the last save and whether it kept the ICs' inner state)
      (window as unknown as { __ldsAutosave?: unknown }).__ldsAutosave = { chars: text.length, icState: !noIcState };
      try {
        localStorage.setItem('logic_workspace_autosave', text);
        autosaveNoImagesRef.current = false;
      } catch (err) {
        // Too big with the RGB Video images: keep the circuit (and the other part states), drop only the images
        if (!quota(err) || !hasVideoImages(data)) throw err;
        localStorage.setItem('logic_workspace_autosave', JSON.stringify(data, noIcState ? projectReplacerWithoutIcState(false) : projectReplacerWithoutImages));
        if (!autosaveNoImagesRef.current) {
          autosaveNoImagesRef.current = true;
          showToastRef.current(
            tc('toast.autosaveNoImages'),
            8000
          );
        }
      }
      autosaveFullRef.current = false;
    } catch (err) {
      // quota exceeded or private mode; a full storage (big pictures in Image parts) is said once until a save works
      const full = err instanceof DOMException && (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED');
      if (full && !autosaveFullRef.current) {
        autosaveFullRef.current = true;
        showToastRef.current(
          tc('toast.autosaveFull'),
          8000
        );
      }
    }
  }, []);
  useEffect(() => {
    const overdue = Date.now() - lastAutosaveRef.current > 5000;
    const timer = setTimeout(writeAutosave, overdue ? 0 : 1200);
    return () => clearTimeout(timer);
  }, [components, wires, annotations, sheets, activeSheetId, fpgaMappings, simSettings, clockHz, rv32iProgram, ownIsaProject, rv32iBreakpoints, writeAutosave]);
  // the open lesson and its step go into the autosave too (src/lessons/ui/session.ts)
  useEffect(() => {
    let last = JSON.stringify(lessonFileRef() ?? null);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = subscribeLessonSession(() => {
      const now = JSON.stringify(lessonFileRef() ?? null);
      if (now === last) return;
      last = now;
      clearTimeout(timer);
      timer = setTimeout(writeAutosave, 1200);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [writeAutosave]);
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') writeAutosave();
    };
    window.addEventListener('pagehide', writeAutosave);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', writeAutosave);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [writeAutosave]);

  // Single step tick execution (User requested: "adım adım çalışan")
  const handleSingleStep = () => {
    setStepCount((c) => c + 1);
    setComponents((prevComps) => {
      // One tick for every clock on a manual step
      const withClockTick = tickClocks(prevComps);

      const step = simulateCircuitStep(withClockTick, wires, simOptionsRef.current);
      noteFastFallback(step.fastFallback);
      setWires(step.wires);
      return step.components;
    });
  };

  // Simulation menu: a new timing mode or noise setting takes effect at once, on a fresh run of the circuit
  const changeSimSettings = (patch: Partial<SimulationSettings>) => {
    const next = { ...simSettings, ...patch };
    if (next.timing === simSettings.timing && next.noise === simSettings.noise) return;
    applySimSettings(next);
    const sim = runSim(components, wires);
    setComponents(sim.components);
    setWires(sim.wires);
  };

  // Subtle mechanical toggle audio click synthesis (re-uses shared singleton AudioContext)
  const playSwitchSound = (turnOn: boolean) => {
    if (isSoundMuted) return;
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(turnOn ? 920 : 640, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(140, ctx.currentTime + 0.035);
      gain.gain.setValueAtTime(0.12, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.035);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.035);
      setTimeout(() => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // ignore
        }
      }, 50);
    } catch {
      // Ignore if audio blocked by browser policy
    }
  };

  // Toggle interactive switch directly on canvas (First click selects and opens HUD menu, second click toggles)
  // Click on one bit of a wide switch: flips that bit
  const handleToggleSwitchBit = (e: React.MouseEvent, compId: string, bit: number) => {
    e.stopPropagation();
    if (!selectedCompIds.includes(compId)) {
      setSelectedCompIds([compId]);
      setSelectedWireIds([]);
      return;
    }
    setComponents((prev) => {
      const updated = prev.map((c) => {
        const pokeBit = c.id === compId ? getPart(c.type)?.pokeBit : undefined;
        return pokeBit ? pokeBit(c, bit) : c;
      });
      const sim = runInputSim(prev, updated, wires);
      // The sound follows the bit the part drives now (0 → 1 is "on", 1 → Z or 0 "off")
      const out = sim.components.find((c) => c.id === compId)?.outputs[0];
      playSwitchSound((out?.bits?.[bit] ?? out?.value) === 1);
      setWires(sim.wires);
      return sim.components;
    });
  };

  // Attribute panel: one attribute value for the given parts (all of one type) in one undo step. Wires on
  // pins that moved follow them (a removed pin leaves an open wire end); a state-only change keeps the wires.
  const handleApplyAttribute = (def: AttrDef, value: AttrValue, targetIds: string[]) => {
    // (wires of the parts edited made canonical when the attribute reads them; the sheet's other pin-to-pin wires stay)
    const targetPins = new Set(components.filter((c) => targetIds.includes(c.id)).flatMap((c) => [...c.inputs, ...c.outputs].map((p) => p.id)));
    const base = def.canonicalWires
      ? repairWires(wires, components, { keepPinWires: (w) => !targetPins.has(w.fromPinId) && !targetPins.has(w.toPinId) })
      : wires;
    const res = applyAttribute(def, value, components, targetIds, base);
    if (!res) return;
    recordHistory();
    const nextWires = res.rewire ? rerouteWiresToRemappedPins(base, components, res.comps, res.remap, KEEP_PIN_WIRES) : base;
    const sim = runSim(res.comps, nextWires);
    setComponents(sim.components);
    setWires(sim.wires);
    // A part that grew (e.g. a gate with more inputs) can put a pin onto a wire passing by, which joins it to
    // that wire like dropping a part on a wire does: say so, the user can undo
    if (res.rewire && sim.wires.filter((w) => w.hasConflict).length > wires.filter((w) => w.hasConflict).length) {
      showToast(tc('toast.pinsShorted'), 6000);
    }
  };

  // ---- Image (Aşama 5e): the file chooser, the panel tools and pasting a picture work asynchronously, so they apply
  // through refs to the newest state (a running clock changes the parts meanwhile)
  const applyAttrRef = useRef(handleApplyAttribute);
  applyAttrRef.current = handleApplyAttribute;
  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const imagePickTargetsRef = useRef<string[]>([]);
  const openImagePicker = (ids: string[]) => {
    imagePickTargetsRef.current = ids;
    const el = imageFileInputRef.current;
    if (!el) return;
    el.value = '';
    el.click();
  };
  const handleImageFileChosen = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const src = await fileToImageSource(file);
      if (!imageShownSize(src)) {
        showToast(tc('toast.imageUnreadable'));
        return;
      }
      applyAttrRef.current(imageSrcAttr, src, imagePickTargetsRef.current);
    } catch {
      showToast(tc('toast.imageFileFailed'));
    }
  };
  const imageToolRef = useRef<Record<string, boolean>>({});
  const runImageTool = async (compId: string, tool: 'reset' | 'optimize' | 'white') => {
    const comp = components.find((c) => c.id === compId);
    if (!comp || imageToolRef.current[compId]) return;
    const cfg = getImageConfig(comp);
    const shown = imageShownSize(cfg.src);
    if (!shown) return;
    if (tool === 'reset') {
      applyAttrRef.current(imageEditAttr, JSON.stringify({ width: shown.width, height: shown.height }), [compId]);
      return;
    }
    imageToolRef.current[compId] = true;
    try {
      if (tool === 'optimize') {
        const r = await optimizeImageSource(cfg.src, cfg.width, cfg.height, cfg.scale);
        if (r === 'same') {
          showToast(tc('toast.imageAlreadyFits', { width: shown.width, height: shown.height }));
          return;
        }
        // the picture is replaced; in fit mode the frame takes the new picture size
        const cmd = cfg.scale === 'fit' ? { src: r.src, width: r.to.width, height: r.to.height } : { src: r.src };
        applyAttrRef.current(imageEditAttr, JSON.stringify(cmd), [compId]);
        showToast(tc('toast.imageResampled', { fromWidth: r.from.width, fromHeight: r.from.height, toWidth: r.to.width, toHeight: r.to.height }), 5000);
      } else {
        const src = await whiteTransparentSource(cfg.src);
        applyAttrRef.current(imageSrcAttr, src, [compId]);
        showToast(tc('toast.imageWhiteClear'));
      }
    } catch {
      showToast(tc('toast.imageDecodeFailed'));
    } finally {
      delete imageToolRef.current[compId];
    }
  };
  // A picture pasted from the clipboard becomes a new Image at (100, 100) or the nearest free spot (PNG,
  // the frame set to the picture size)
  const addPastedImage = (src: string, width: number, height: number) => {
    recordHistory();
    const probe = configureImage(createComponentInstance('image', 0, 0), { src, width, height, sized: true });
    const spot = findFreeSpot(probe, { x: 100, y: 100 });
    const comp = { ...probe, x: spot.x, y: spot.y };
    commitCircuit([...components, comp], wires);
    setSelectedCompIds([comp.id]);
    setSelectedWireIds([]);
    showToast(tc('toast.imagePasted', { width, height }));
  };

  // Attribute panel label field (single part)
  const handleSetLabel = (compId: string, label: string) => {
    const comp = components.find((c) => c.id === compId);
    if (!comp || (comp.label || '') === label || partFixedLabel(comp.type) !== undefined) return;
    recordHistory();
    setComponents((prev) => prev.map((c) => (c.id === compId ? { ...c, label } : c)));
  };

  // Attribute panel delay field (Aşama 7g-3b): the parts' own delay for timed runs, or null to clear it
  const handleSetDelay = (ids: string[], delay: number | null) => {
    const next = withPartDelay(components, ids, delay);
    if (next === components) return;
    recordHistory();
    const sim = runSim(next, wires);
    setComponents(sim.components);
    setWires(sim.wires);
  };

  const handleToggleSwitch = (e: React.MouseEvent, compId: string) => {
    e.stopPropagation();
    if (!selectedCompIds.includes(compId)) {
      setSelectedCompIds([compId]);
      setSelectedWireIds([]);
      return;
    }
    setComponents((prev) => {
      // A registry part acts on the click itself (a poke: a power-on reset starts its pulse again, a
      // programmable generator takes one tick of its own), or the click is one tick for every ticked part (a clock,
      // as a poke does: "all clocks tick together")
      const poked = prev.find((c) => c.id === compId);
      const def = poked && getPart(poked.type);
      if (!def?.poke && !def?.tick?.pokeTicksAll) return prev;
      const poke = def.poke;
      const next = poke ? prev.map((c) => (c.id === compId ? poke(c) : c)) : tickClocks(prev);
      const sim = runInputSim(prev, next, wires);
      // A control part sounds like a switch: "on" when its output is 1 now (a switch going to Z is "off")
      if (def.clickControl) playSwitchSound(sim.components.find((c) => c.id === compId)?.outputs[0]?.value === 1);
      setWires(sim.wires);
      return sim.components;
    });
  };

  // DIP Switch individual toggle handler (First click selects, subsequent click toggles)
  const handleToggleDipSwitch = (e: React.MouseEvent, compId: string, switchIdx: number) => {
    e.stopPropagation();
    if (!selectedCompIds.includes(compId)) {
      setSelectedCompIds([compId]);
      setSelectedWireIds([]);
      return;
    }
    setComponents((prev) => {
      let toggledTo = false;
      const updated = prev.map((c) => {
        if (c.id === compId && c.type === 'dipSwitch') {
          const next = toggleDipSwitch(c, switchIdx);
          toggledTo = (((next.state.dipBits ?? 0) >>> switchIdx) & 1) === 1;
          return next;
        }
        return c;
      });
      playSwitchSound(toggledTo);
      const sim = runInputSim(prev, updated, wires);
      setWires(sim.wires);
      return sim.components;
    });
  };

  // Aşama 5a pokes: the part changes its own state, then the circuit runs again
  const pokeComponent = (compId: string, fn: (c: CircuitComponentInstance) => CircuitComponentInstance) => {
    setComponents((prev) => {
      let changed = false;
      const updated = prev.map((c) => {
        if (c.id !== compId) return c;
        const next = fn(c);
        if (next !== c) changed = true;
        return next;
      });
      if (!changed) return prev;
      const sim = runInputSim(prev, updated, wires);
      setWires(sim.wires);
      return sim.components;
    });
  };

  // Pass / two-way switch click (first click selects the part): the lever moves
  const handleExtraSwitch = (e: React.MouseEvent, compId: string) => {
    e.stopPropagation();
    if (!selectedCompIds.includes(compId)) {
      setSelectedCompIds([compId]);
      setSelectedWireIds([]);
      return;
    }
    const cur = components.find((c) => c.id === compId);
    playSwitchSound(!cur?.state.switchClosed);
    pokeComponent(compId, (c) => ({ ...c, state: { ...c.state, switchClosed: !c.state.switchClosed } }));
  };

  // Port I/O pin click (first click selects the part): floating -> 0 -> 1 -> floating
  const handlePortPin = (e: React.MouseEvent, compId: string, pin: number) => {
    e.stopPropagation();
    if (!selectedCompIds.includes(compId)) {
      setSelectedCompIds([compId]);
      setSelectedWireIds([]);
      return;
    }
    pokeComponent(compId, (c) => togglePortPin(c, pin));
  };

  // Matrix keypad: the key goes down on mouse down and up on the next mouse up anywhere (one key at a time)
  const handleKeypadDown = (e: React.MouseEvent, compId: string, row: number, col: number) => {
    if (e.button !== 0 || !selectedCompIds.includes(compId)) return; // the first click selects / drags the part
    e.stopPropagation();
    pokeComponent(compId, (c) => setKeypadKey(c, row, col, true));
    const release = () => {
      window.removeEventListener('mouseup', release);
      pokeComponent(compId, (c) => setKeypadKey(c, row, col, false));
    };
    window.addEventListener('mouseup', release);
  };

  // Joystick: drag the stick (stick units = half our pixels, from the body centre, in screen directions); release
  // puts it back in the middle. Like the other pokes, only a selected joystick takes the drag.
  const handleJoystickDown = (e: React.MouseEvent, comp: CircuitComponentInstance) => {
    if (e.button !== 0 || !selectedCompIds.includes(comp.id) || !svgRef.current) return;
    e.stopPropagation();
    const rect = svgRef.current.getBoundingClientRect();
    const { width, height } = getComponentSize(comp);
    const cx = comp.x + width / 2;
    const cy = comp.y + height / 2;
    const move = (ev: { clientX: number; clientY: number }) => {
      const x = (ev.clientX - rect.left - panOffset.x) / zoom;
      const y = (ev.clientY - rect.top - panOffset.y) / zoom;
      const dx = Math.round((x - cx) / 2);
      const dy = Math.round((y - cy) / 2);
      pokeComponent(comp.id, (c) => (c.state.joyX === Math.max(-14, Math.min(14, dx)) && c.state.joyY === Math.max(-14, Math.min(14, dy)) ? c : setJoystick(c, dx, dy)));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      pokeComponent(comp.id, (c) => ((c.state.joyX ?? 0) === 0 && (c.state.joyY ?? 0) === 0 ? c : setJoystick(c, 0, 0)));
    };
    move(e);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // Slider: a press on the knob (its 12 x 12 hit box) starts a drag that moves the knob with the
  // mouse along the track. Only a selected slider takes it; elsewhere the press selects / moves the part
  const handleSliderDown = (e: React.MouseEvent, comp: CircuitComponentInstance) => {
    if (e.button !== 0 || !selectedCompIds.includes(comp.id) || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const toCanvas = (ev: { clientX: number; clientY: number }) => ({
      x: (ev.clientX - rect.left - panOffset.x) / zoom,
      y: (ev.clientY - rect.top - panOffset.y) / zoom,
    });
    const p0 = toCanvas(e);
    const hit = sliderPositionAt(comp, p0.x, p0.y);
    const knob = sliderPosition(comp);
    if (hit.along < knob + 10 || hit.along > knob + 22 || hit.across < 19 || hit.across > 31) return;
    e.stopPropagation();
    const move = (ev: { clientX: number; clientY: number }) => {
      const p = toCanvas(ev);
      const pos = sliderPositionAt(comp, p.x, p.y).pos;
      pokeComponent(comp.id, (c) => setSliderPosition(c, pos));
    };
    const up = () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // Pushbutton Down/Up handler (anlık bas-bırak buton)
  const handlePushbuttonState = (e: React.MouseEvent, compId: string, isDown: boolean) => {
    e.stopPropagation();
    const currentComp = components.find((c) => c.id === compId);
    const currentlyOn = !!currentComp?.state?.on;
    if (currentlyOn === isDown) return;

    setSelectedCompId(compId);
    playSwitchSound(isDown);
    setComponents((prev) => {
      let changed = false;
      const updated = prev.map((c) => {
        if (c.id === compId) {
          if (!!c.state.on === isDown) return c;
          changed = true;
          return {
            ...c,
            state: { ...c.state, on: isDown },
          };
        }
        return c;
      });
      if (!changed) return prev;
      // The RV32I template's RESET puts a loaded program back (C-4b)
      const sim = runInputSim(prev, isDown && currentComp && (isRv32iReset(currentComp) || (ownIsaProject && isOwnReset(currentComp, ownIsaProject))) ? [...withLoadedPagesRestored(updated)] : updated, wires);
      setWires(sim.wires);
      return sim.components;
    });
  };

  // Loads an ELF into the canvas's RV32I template (C-4b): the program goes into its ROM and RAM, then RESET is
  // pressed and released, which also puts the processor, its registers, the TTY and the counters back
  const handleLoadRv32iElf = (elf: Uint8Array): Rv32iImageResult => {
    const found = findRv32iTemplate(components);
    // (a program for a template of another size says so: outside its ROM / RAM)
    const r = rv32iImageFromElf(elf, 'code' in found ? undefined : rv32iMemSizesOf(components));
    if (!r.ok) return r;
    if ('code' in found) return { ok: false, problem: found };
    recordHistory();
    // (a running worker takes the page's processor as it is: the reset PC and registers, not its own)
    noteWholeEdit();
    setComponents((prev) => {
      const loaded = withRv32iImage(prev, r.image);
      if (!Array.isArray(loaded)) return prev;
      const reset = loaded.find(isRv32iReset);
      const press = (comps: CircuitComponentInstance[], on: boolean) =>
        reset ? comps.map((c) => (c.id === reset.id ? { ...c, state: { ...c.state, on } } : c)) : comps;
      let sim = runSim(press(loaded, true), wires);
      sim = runSim(press(sim.components, false), sim.wires);
      setWires(sim.wires);
      return sim.components;
    });
    return r;
  };

  // Loads a built own-ISA program (v2.0 B) into the memories its project names, then presses and releases its RESET
  const handleLoadOwnIsa = (project: OwnIsaProject, asm: OwnAsmResult, model: IsaModel): OwnLoadOutcome => {
    const out = ownLoad(components, project, asm, model);
    if (!out.ok) return out;
    recordHistory();
    noteWholeEdit();
    const reset = out.components.find((c) => isOwnReset(c, project));
    const press = (comps: CircuitComponentInstance[], on: boolean) =>
      reset ? comps.map((c) => (c.id === reset.id ? { ...c, state: { ...c.state, on } } : c)) : comps;
    let sim = runSim(press(out.components, true), wires);
    sim = runSim(press(sim.components, false), sim.wires);
    setComponents(sim.components);
    setWires(sim.wires);
    return out;
  };

  // The RV32I debugger (C-5): a hit pauses the simulation and shows where
  rv32iBreakRef.current = (pc: number) => {
    setIsRunning(false);
    setRv32iDebugHit(pc);
    setShowRv32iDebug(true);
  };
  useEffect(() => {
    if (isRunning) setRv32iDebugHit(null);
  }, [isRunning]);
  // One instruction: the clocks tick until the PC changes (at most one cycle), from the paused circuit
  const handleRv32iStep = () => {
    setIsRunning(false);
    setRv32iDebugHit(null);
    setComponents((prev) => {
      const probe = findPcProbe(prev);
      if (!probe) return prev;
      const runner = createClockRunner();
      runner.resume(prev, wires, simOptionsRef.current);
      const s = stepInstruction(runner, probe, probeWord(prev, probe));
      if (s.edges === 0) return prev;
      const handed = runner.hand();
      rv32iLastPcRef.current = s.pc;
      rv32iProfiler.feed(s.pc, runner);
      setWires(handed.wires);
      return handed.components;
    });
  };
  // RESET pressed and released: the loaded program comes back and starts from its entry
  const handleRv32iReset = () => {
    setRv32iDebugHit(null);
    rv32iLastPcRef.current = undefined;
    rv32iProfiler.restart();
    noteWholeEdit();
    setComponents((prev) => {
      const reset = prev.find(isRv32iReset);
      if (!reset) return prev;
      const press = (comps: CircuitComponentInstance[], on: boolean) => comps.map((c) => (c.id === reset.id ? { ...c, state: { ...c.state, on } } : c));
      let sim = runSim(press([...withLoadedPagesRestored(prev)], true), wires);
      sim = runSim(press(sim.components, false), sim.wires);
      // The entry is the first instruction: the profiler sees it now, as the run loop's first read may come after
      // the first rising edge (the PC already past it). The sampler starts afresh here, not only in the handler: a
      // run of the ended program queued before this update would otherwise leave its held PC pending as an instruction.
      const probe = findPcProbe(sim.components);
      if (probe) {
        rv32iProfiler.restart();
        rv32iProfiler.feed(probeWord(sim.components, probe), listReader(sim.components));
      }
      setWires(sim.wires);
      return sim.components;
    });
  };
  const handleRv32iToggleBreakpoint = (address: number) =>
    setRv32iBreakpoints((prev) => {
      const next = new Set(prev);
      if (next.has(address >>> 0)) next.delete(address >>> 0);
      else next.add(address >>> 0);
      return next;
    });
  const handleRv32iSetRole = (id: string, role: DebugRole | null) => {
    recordHistory();
    setComponents((prev) => withDebugRole(prev, id, role));
  };

  // ASCII Keyboard character selection / keypress handler
  const handleToggleKeyboardChar = (e: React.MouseEvent, compId: string, char: string) => {
    e.stopPropagation();
    if (!selectedCompIds.includes(compId)) {
      setSelectedCompIds([compId]);
      setSelectedWireIds([]);
      return;
    }
    const code = char.charCodeAt(0);
    recordHistory();
    setComponents((prev) => {
      const updated = prev.map((c) => {
        if (c.id === compId) {
          return {
            ...c,
            state: {
              ...c.state,
              asciiChar: char === '\n' ? '↵' : char === ' ' ? '␣' : char,
              asciiCode: code,
              strobe: true,
            },
          };
        }
        return c;
      });
      const sim = runInputSim(prev, updated, wires);
      setWires(sim.wires);
      return sim.components;
    });
  };

  // The pointer actions above, for the bodies of component-registry parts (DrawContext.actions)
  const canvasActions: CanvasActions = {
    toggle: handleToggleSwitch,
    dipSwitch: handleToggleDipSwitch,
    extraSwitch: handleExtraSwitch,
    portPin: handlePortPin,
    keypadDown: handleKeypadDown,
    joystickDown: handleJoystickDown,
    sliderDown: handleSliderDown,
    button: handlePushbuttonState,
    toggleBit: handleToggleSwitchBit,
    keyboardChar: handleToggleKeyboardChar,
  };
  // The parts' drawings are kept while a part does not change (partDrawCache): what they call goes through these
  // forwarders to this render's handlers, so a kept drawing never calls a stale one
  const canvasActionsRef = useRef(canvasActions);
  canvasActionsRef.current = canvasActions;
  const stableCanvasActions = useMemo<CanvasActions>(() => {
    const out = {} as Record<string, (...a: unknown[]) => void>;
    for (const k of Object.keys(canvasActionsRef.current)) out[k] = (...a: unknown[]) => (canvasActionsRef.current as unknown as Record<string, (...a: unknown[]) => void>)[k](...a);
    return out as unknown as CanvasActions;
  }, []);

  // Web Audio Chiptune Buzzer Tone Generator (Supports 16 Musical Notes, Authentic ADSR Envelope & Sequenced Articulation)
  useEffect(() => {
    const activeBuzzer = components.find(
      (c) => c.type === 'buzzer' && (c.inputs[0]?.value === 1 || c.state.on)
    );
    if (typeof window === 'undefined') return;

    // Above SOUND_MAX_HZ the buzzer follows its input as a level (a processor's sound register, held for a while):
    // a held note sounds steadily and starts again only when the note changes or the input comes back on. The
    // oscillator stays up while the clock runs, so a fast circuit does not rebuild audio nodes on every run.
    if (isRunning && !isSoundMuted && soundRateMuted && components.some((c) => c.type === 'buzzer')) {
      try {
        const ctx = getAudioContext();
        if (!ctx) return;
        if (!buzzerOscRef.current || !buzzerGainRef.current) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'square';
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          buzzerOscRef.current = osc;
          buzzerGainRef.current = gain;
          buzzerLastStepRef.current = { note: -1, count: -1, clockVal: false };
        }
        const gainNode = buzzerGainRef.current;
        const now = ctx.currentTime;
        const noteIdx = activeBuzzer ? (activeBuzzer.state.buzzerNote ?? 9) : -1;
        const freq = noteIdx >= 0 ? (CHIPTUNE_NOTE_FREQS[noteIdx] ?? 659.25) : 0;
        const last = buzzerLastStepRef.current;
        const on = freq > 0;
        if (on && (!last.clockVal || last.note !== noteIdx)) {
          buzzerOscRef.current.frequency.setValueAtTime(freq, now);
          gainNode.gain.cancelScheduledValues(now);
          gainNode.gain.setValueAtTime(0.001, now);
          gainNode.gain.linearRampToValueAtTime(0.04, now + 0.006);
          gainNode.gain.exponentialRampToValueAtTime(0.035, now + 0.025);
        } else if (!on && last.clockVal) {
          gainNode.gain.cancelScheduledValues(now);
          gainNode.gain.setValueAtTime(0.035, now);
          gainNode.gain.linearRampToValueAtTime(0.0001, now + 0.012);
        }
        buzzerLastStepRef.current = { note: noteIdx, count: -1, clockVal: on };
      } catch {
        // autoplay policy
      }
      return;
    }

    if (isRunning && activeBuzzer && !isSoundMuted && !soundRateMuted) {
      try {
        const ctx = getAudioContext();
        if (!ctx) return;

        const noteIdx = activeBuzzer.state.buzzerNote ?? 9;
        const freq = CHIPTUNE_NOTE_FREQS[noteIdx] ?? 659.25;

        // Detect if there is an active clock / counter running in the circuit
        const clockComp = components.find((c) => isClockPart(c.type));
        const counterQ = components.find((c) => c.type === 'counter')?.outputs[0];
        const isClockOn = clockComp ? !!clockComp.state.on : true;
        const currentCount = counterQ
          ? (counterQ.bits ?? [counterQ.value]).reduce<number>((n, b, i) => n + (b === 1 ? 2 ** i : 0), 0)
          : 0;

        // Ensure square wave oscillator and gain node exist
        if (!buzzerOscRef.current || !buzzerGainRef.current) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'square'; // Authentic 8-bit retro pulse/square chiptune waveform
          osc.frequency.setValueAtTime(freq > 0 ? freq : 440, ctx.currentTime);
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          buzzerOscRef.current = osc;
          buzzerGainRef.current = gain;
        }

        const gainNode = buzzerGainRef.current;
        const oscNode = buzzerOscRef.current;
        const now = ctx.currentTime;

        const isNewStep =
          noteIdx !== buzzerLastStepRef.current.note ||
          currentCount !== buzzerLastStepRef.current.count ||
          (clockComp && isClockOn && !buzzerLastStepRef.current.clockVal);

        buzzerLastStepRef.current = {
          note: noteIdx,
          count: currentCount,
          clockVal: isClockOn,
        };

        if (freq === 0) {
          // Mute / rest (silent beat)
          gainNode.gain.cancelScheduledValues(now);
          gainNode.gain.setValueAtTime(0, now);
        } else {
          oscNode.frequency.setValueAtTime(freq, now);

          if (isNewStep) {
            // Authentic 8-bit chiptune envelope:
            // Fast attack, sustained body, and gate release before the next step for crisp note separation
            gainNode.gain.cancelScheduledValues(now);
            gainNode.gain.setValueAtTime(0.001, now);
            gainNode.gain.linearRampToValueAtTime(0.045, now + 0.006); // 6ms attack
            gainNode.gain.exponentialRampToValueAtTime(0.035, now + 0.025); // decay to sustain

            if (clockComp) {
              // Sequencer mode: release at 82% of note beat for crisp retro articulation
              const noteDuration = Math.max(0.06, (1 / (clockComp.state.clockRateHz ?? clockHz)) * 0.82);
              gainNode.gain.setValueAtTime(0.035, now + noteDuration);
              gainNode.gain.linearRampToValueAtTime(0.0001, now + noteDuration + 0.012);
            }
          } else if (!clockComp) {
            // Manual DC circuit sustain (switch/button held)
            gainNode.gain.cancelScheduledValues(now);
            gainNode.gain.setValueAtTime(0.04, now);
          }
        }
      } catch {
        // autoplay policy
      }
    } else {
      if (buzzerOscRef.current) {
        try {
          buzzerOscRef.current.stop();
          buzzerOscRef.current.disconnect();
        } catch {
          // ignore
        }
        buzzerOscRef.current = null;
        buzzerGainRef.current = null;
        buzzerLastStepRef.current = { note: -1, count: -1, clockVal: false };
      }
    }
  }, [components, isRunning, isSoundMuted, soundRateMuted, clockHz, getAudioContext]);

  // Tone generators: each sounding one (inside subcircuits too) loops the clip a sound thread
  // would build for it, made again when its frequency, volume, duty cycle or settings change
  const toneGeneratorSoundsRef = useRef(new Map<string, { src: AudioBufferSourceNode; key: string }>());
  useEffect(() => {
    const want = new Map<string, { key: string; comp: CircuitComponentInstance }>();
    let rateMuted = false;
    if (isRunning && !isSoundMuted) {
      // The parts the clocks above SOUND_MAX_HZ reach (the clocks of the canvas: an IC's own clocks are not ticked); a
      // tone generator inside an IC goes silent with its IC
      const fast = new Set<string>();
      if (soundRateMuted) {
        for (const entry of clockRatesKey.split(',')) {
          const at = entry.lastIndexOf('=');
          if (Number(entry.slice(at + 1)) > SOUND_MAX_HZ) fast.add(entry.slice(0, at));
        }
      }
      // Only a circuit with a sounding tone generator (inside ICs too) needs them: the walk is a topology check of the
      // whole circuit, run for every clock batch
      const sounding = (list: CircuitComponentInstance[]): boolean =>
        list.some((c) =>
          c.type === 'toneGenerator' ? toneGeneratorSounding(c) : c.type === 'subcircuit' && !!c.state.subcircuitInternal && icMayHold(c, isToneGeneratorType) && sounding(c.state.subcircuitInternal.components)
        );
      const reached = sounding(components) ? partsReachedFrom(components, wires, fast) : new Set<string>();
      const walk = (list: CircuitComponentInstance[], path: string, silent: boolean) => {
        for (const c of list) {
          if (c.type === 'toneGenerator') {
            if (!toneGeneratorSounding(c)) continue;
            if (silent || (path === '' && reached.has(c.id))) {
              rateMuted = true;
              continue;
            }
            const g = getToneGeneratorConfig(c);
            const st = c.state;
            want.set(path + c.id, { key: [st.buzzerHz, st.buzzerVol, st.buzzerPw, g.wave, g.channel, g.smoothLevel, g.smoothWidth].join('|'), comp: c });
          } else if (c.type === 'subcircuit' && c.state.subcircuitInternal && icMayHold(c, isToneGeneratorType)) {
            walk(c.state.subcircuitInternal.components, `${path}${c.id}/`, silent || (path === '' && reached.has(c.id)));
          }
        }
      };
      walk(components, '', false);
    }
    setToneRateMuted(rateMuted);
    const playing = toneGeneratorSoundsRef.current;
    for (const [id, s] of playing) {
      if (want.get(id)?.key === s.key) continue;
      try {
        s.src.stop();
        s.src.disconnect();
      } catch {
        // already stopped
      }
      playing.delete(id);
    }
    if (want.size === 0) return;
    const ctx = getAudioContext();
    if (!ctx) return;
    for (const [id, w] of want) {
      if (playing.has(id)) continue;
      const g = getToneGeneratorConfig(w.comp);
      const st = w.comp.state;
      try {
        const snd = toneGeneratorSamples({ hz: st.buzzerHz ?? 0, vol: st.buzzerVol ?? 0, pw: st.buzzerPw ?? 128, wave: g.wave, channel: g.channel, smoothLevel: g.smoothLevel, smoothWidth: g.smoothWidth });
        const buf = ctx.createBuffer(2, snd.left.length, snd.sampleRate);
        buf.getChannelData(0).set(snd.left);
        buf.getChannelData(1).set(snd.right);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        src.connect(ctx.destination);
        src.start();
        playing.set(id, { src, key: w.key });
      } catch {
        // autoplay policy or an unsupported sample rate
      }
    }
  }, [components, wires, isRunning, isSoundMuted, soundRateMuted, clockRatesKey, getAudioContext]);
  useEffect(() => {
    const playing = toneGeneratorSoundsRef.current;
    return () => {
      for (const s of playing.values()) {
        try {
          s.src.stop();
          s.src.disconnect();
        } catch {
          // already stopped
        }
      }
      playing.clear();
    };
  }, []);

  // Clean up audio on unmount
  useEffect(() => {
    return () => {
      if (buzzerOscRef.current) {
        try {
          buzzerOscRef.current.stop();
          buzzerOscRef.current.disconnect();
        } catch {
          // ignore
        }
      }
      if (sharedAudioCtxRef.current) {
        try {
          sharedAudioCtxRef.current.close();
        } catch {
          // ignore
        }
        sharedAudioCtxRef.current = null;
      }
    };
  }, []);

  // Apply a specific input combination from K-Map cell directly to canvas switches
  // `inputValues` holds one bit per truth-table input column (a wide switch has one column per bit)
  const handleApplyInputsFromKMap = useCallback(
    (inputValues: number[], columns: TruthTableData['inputs']) => {
      if (columns.length === 0) return;

      setComponents((prev) => {
        const updated = applyTruthTableInputs(prev, columns, inputValues);
        const sim = runSim(updated, wires);
        setWires(sim.wires);
        return sim.components;
      });
      playSwitchSound(true);
    },
    [wires]
  );



  // Canvas Mouse Coordinates Helper (respecting Zoom and Pan)
  const getCanvasCoords = (e: React.MouseEvent) => {
    if (!svgRef.current) return { x: 0, y: 0 };
    const rect = svgRef.current.getBoundingClientRect();
    const rawX = e.clientX - rect.left;
    const rawY = e.clientY - rect.top;
    return {
      x: Math.round((rawX - panOffset.x) / zoom),
      y: Math.round((rawY - panOffset.y) / zoom),
    };
  };

  // Drag component start (supports single or group dragging)
  const handleComponentMouseDown = (e: React.MouseEvent, comp: CircuitComponentInstance) => {
    e.stopPropagation();
    const coords = getCanvasCoords(e);
    // (the lists themselves: values are never changed in place, so they stay the drag's start)
    dragStartSnapshotRef.current = { components, wires, didMove: false };
    // While the clock runs in the worker, a drag that re-routes wires is posted once, at the release
    simWorkerSessionRef.current?.hold(true);

    let currentSelected = selectedCompIds;
    if (e.shiftKey) {
      if (currentSelected.includes(comp.id)) {
        currentSelected = currentSelected.filter((id) => id !== comp.id);
      } else {
        currentSelected = [...currentSelected, comp.id];
      }
      setSelectedCompIds(currentSelected);
    } else {
      if (!currentSelected.includes(comp.id)) {
        currentSelected = [comp.id];
        setSelectedCompIds([comp.id]);
        setSelectedWireIds([]);
      }
    }

    setDraggingCompId(comp.id);

    // Save relative offsets for all selected components relative to drag origin coords
    const offsets = new Map<string, { x: number; y: number }>();
    components.forEach((c) => {
      if (currentSelected.includes(c.id)) {
        offsets.set(c.id, { x: coords.x - c.x, y: coords.y - c.y });
      }
    });
    dragGroupOffsetsRef.current = offsets;
  };

  // Canvas Mouse Down: Start Pan or Start Box Selection
  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    // Pan trigger: Right Click (e.button === 2), Middle Click (e.button === 1), Hand Tool (canvasMode === 'pan'), Spacebar, or Alt
    if (e.button === 2 || e.button === 1 || isSpacePressedRef.current || e.altKey || (canvasMode === 'pan' && e.button === 0)) {
      if (isSpacePressedRef.current) spaceUsedForPanRef.current = true;
      e.preventDefault();
      setIsPanning(true);
      panStartRef.current = {
        x: e.clientX - panOffset.x,
        y: e.clientY - panOffset.y,
      };
      return;
    }

    // Wiring: if a wire is currently active and user clicks on canvas, finish it at that point
    if (e.button === 0 && wiringFrom) {
      const coords = getCanvasCoords(e);
      finishWireAtPoint(coords);
      return;
    }

    // Normal left-click on canvas: first check if user clicked on or near an existing wire (a wire can start from any wire point)
    if (e.button === 0 && !wiringFrom) {
      const coords = getCanvasCoords(e);

      // Check proximity to any existing wire (<= 10px) so clicking/dragging a wire NEVER triggers selectionBox!
      let bestWire: CircuitWire | null = null;
      let bestTap: WirePoint | null = null;
      let bestDist = 10.5;
      for (const w of wires) {
        const wStart = getWireStartPt(w);
        const wEnd = getWireEndPt(w, wStart);
        const tap = getClosestPointOnWire(w, wStart, wEnd, coords);
        const d = Math.hypot(coords.x - tap.x, coords.y - tap.y);
        if (d < bestDist) {
          bestDist = d;
          bestWire = w;
          bestTap = tap;
        }
      }

      if (bestWire && bestTap) {
        wiringStartTimeRef.current = Date.now();
        setWiringFrom({
          compId: bestWire.fromCompId,
          pinId: bestWire.fromPinId,
          pinType: 'output',
          x: bestTap.x,
          y: bestTap.y,
          direction: DIR_NONE,
          hasDragged: false,
          clickedWireId: bestWire.id,
          branchPoint: bestTap,
          sourceWireId: bestWire.id,
        });
        return;
      }

      didDragSelectionBoxRef.current = false;
      if (!e.shiftKey) {
        setSelectedCompIds([]);
        setSelectedWireIds([]);
        setSelectedAnnotationId(null);
      }
      setSelectionBox({
        startX: coords.x,
        startY: coords.y,
        currentX: coords.x,
        currentY: coords.y,
      });
    }
  };

  // Canvas mouse move: dragging components, panning, box-selecting, or drawing active wire
  const handleCanvasMouseMove = (e: React.MouseEvent) => {
    if (isPanning) {
      setPanOffset({
        x: Math.round(e.clientX - panStartRef.current.x),
        y: Math.round(e.clientY - panStartRef.current.y),
      });
      return;
    }

    const coords = getCanvasCoords(e);
    if (!draggingCompId) setMousePos(coords);

    // Update the wiring tool's locked direction when dragging a wire
    if (wiringFrom) {
      const curSnap = snapPt10(coords);
      const startSnap = snapPt10({ x: wiringFrom.x, y: wiringFrom.y });
      const nextDir = computeWireDirection(startSnap, curSnap, wiringFrom.direction || DIR_NONE);
      const dragged = wiringFrom.hasDragged || curSnap.x !== startSnap.x || curSnap.y !== startSnap.y;
      if (nextDir !== wiringFrom.direction || dragged !== wiringFrom.hasDragged) {
        setWiringFrom((prev) => (prev ? { ...prev, direction: nextDir, hasDragged: dragged } : null));
      }
    }

    const activeDragJoint = draggingWireJointRef.current || draggingWireJoint;
    if (activeDragJoint) {
      const snappedX = snapToGrid ? Math.round(coords.x / 10) * 10 : Math.round(coords.x);
      const snappedY = snapToGrid ? Math.round(coords.y / 10) * 10 : Math.round(coords.y);
      const segStart = segmentDragStartRef.current;
      if (activeDragJoint.type === 'segment' && segStart) {
        // Recompute from the drag-start wires so pin connections get jog wires instead of tearing off
        const moved = moveWireSegment(segStart.wires, segStart.components, activeDragJoint.wireId, {
          x: snappedX,
          y: snappedY,
        });
        if (moved !== segStart.wires) segStart.didMove = true;
        setWires(moved);
        return;
      }
      setWires((prev) => {
        return prev.map((w) => {
          if (w.id === activeDragJoint.wireId) {
            if (activeDragJoint.type === 'waypoint' && activeDragJoint.index !== undefined && w.waypoints) {
              const updatedWps = [...w.waypoints];
              updatedWps[activeDragJoint.index] = { x: snappedX, y: snappedY };
              return { ...w, waypoints: updatedWps };
            }
            return { ...w, elbowX: snappedX };
          }
          return w;
        });
      });
      return;
    }

    if (draggingCompId && dragGroupOffsetsRef.current.size > 0) {
      if (dragStartSnapshotRef.current) {
        dragStartSnapshotRef.current.didMove = true;
      }
      pendingDragCoordsRef.current = coords;

      if (!dragRafRef.current) {
        dragRafRef.current = requestAnimationFrame(() => {
          dragRafRef.current = null;
          const currentCoords = pendingDragCoordsRef.current;
          if (!currentCoords || !dragGroupOffsetsRef.current || dragGroupOffsetsRef.current.size === 0) return;

          const offsets = dragGroupOffsetsRef.current;
          const initialComps = dragStartSnapshotRef.current ? dragStartSnapshotRef.current.components : [];
          const initialWires = dragStartSnapshotRef.current ? dragStartSnapshotRef.current.wires : [];
          const movedCompDeltas = computeGroupDragDeltas(offsets, initialComps, currentCoords, draggingCompId, snapToGrid);

          // (on the lists shown now: while the clock runs, the other parts' states go on under the drag, dragPlacement.ts)
          setComponents((shown) => placeMovedParts(shown, initialComps, movedCompDeltas));

          if (initialWires.length > 0 && movedCompDeltas.size > 0) {
            const translatedWires = translateWiresForMovedComponents(
              initialWires,
              initialComps,
              movedCompDeltas,
              new Set(selectedWireIds),
              KEEP_PIN_WIRES
            );
            if (isRunning) setWires((shown) => layWireGeometry(shown, translatedWires) ?? translatedWires);
            else setWires(translatedWires);
          }
        });
      }
      return;
    }

    if (selectionBox) {
      if (Math.abs(coords.x - selectionBox.startX) > 4 || Math.abs(coords.y - selectionBox.startY) > 4) {
        didDragSelectionBoxRef.current = true;
      }
      setSelectionBox((prev) => (prev ? { ...prev, currentX: coords.x, currentY: coords.y } : null));
    }
  };

  // Canvas mouse up: stop dragging, stop panning, or finalize box selection
  const handleCanvasMouseUp = (e: React.MouseEvent) => {
    if (isNaN(e.clientX)) return;
    if (dragRafRef.current) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }
    if (wiringFrom) {
      const coords = getCanvasCoords(e);
      const startPt = snapPt10({ x: wiringFrom.x, y: wiringFrom.y });
      const endPt = snapPt10(coords);
      const didMove = startPt.x !== endPt.x || startPt.y !== endPt.y || wiringFrom.hasDragged;
      if (didMove) {
        finishWireAtPoint(endPt);
        return;
      } else if (wiringFrom.clickedWireId) {
        // User clicked and released on a wire without dragging -> select that wire!
        const wId = wiringFrom.clickedWireId;
        if (e.shiftKey) {
          setSelectedWireIds((prev) => (prev.includes(wId) ? prev.filter((id) => id !== wId) : [...prev, wId]));
        } else {
          setSelectedWireIds([wId]);
          setSelectedCompIds([]);
        }
        setWiringFrom(null);
        return;
      }
    }
    wireDragStartRef.current = null;
    if (draggingWireJointRef.current || draggingWireJoint) {
      const joint = draggingWireJointRef.current || draggingWireJoint;
      draggingWireJointRef.current = null;
      setDraggingWireJoint(null);
      const segStart = segmentDragStartRef.current;
      segmentDragStartRef.current = null;
      let finalWires = wires;
      if (segStart && joint?.type === 'segment') {
        // Use the release position: a quick flick can end before the last mousemove was rendered
        const upPt = snapPt10(getCanvasCoords(e));
        finalWires = moveWireSegment(segStart.wires, segStart.components, joint.wireId, upPt);
        segStart.didMove = finalWires !== segStart.wires;
      }
      if (!segStart || segStart.didMove) {
        // History must hold the state from before the drag (the live state is already moved)
        if (segStart) recordHistory(segStart.components, segStart.wires);
        else recordHistory();
        const repaired = repairWires(finalWires, components, KEEP_PIN_WIRES);
        const sim = runSim(components, repaired);
        setComponents(sim.components);
        setWires(sim.wires);
      }
    }
    if (isPanning) {
      setIsPanning(false);
    }
    if (draggingCompId) {
      const didMove = !!(dragStartSnapshotRef.current && dragStartSnapshotRef.current.didMove);
      if (didMove && dragStartSnapshotRef.current) {
        const initialComps = dragStartSnapshotRef.current.components;
        const initialWires = dragStartSnapshotRef.current.wires;

        const finalCoords = pendingDragCoordsRef.current || getCanvasCoords(e);
        const offsets = dragGroupOffsetsRef.current;
        const movedCompDeltas = computeGroupDragDeltas(offsets, initialComps, finalCoords, draggingCompId, snapToGrid);

        // (the parts as shown now, the moved ones at their place: the run's states are kept, dragPlacement.ts)
        const finalComps = placeMovedParts(components, initialComps, movedCompDeltas);

        const translatedWires =
          initialWires.length > 0 && movedCompDeltas.size > 0
            ? translateWiresForMovedComponents(initialWires, initialComps, movedCompDeltas, new Set(selectedWireIds), KEEP_PIN_WIRES)
            : initialWires;

        const repaired = repairWires(translatedWires, finalComps, KEEP_PIN_WIRES);
        if (moveJoinsNets({ components: initialComps, wires: initialWires }, { components: finalComps, wires: repaired }, new Set(movedCompDeltas.keys()))) {
          // No route keeps the moved pins off the nets they landed on: the parts stay where they were
          setComponents(initialComps);
          setWires(initialWires);
          showToast(tc('toast.moveWouldJoinNets'));
        } else {
          recordHistory(initialComps, initialWires);
          const sim = runSim(finalComps, repaired);
          setComponents(sim.components);
          setWires(sim.wires);
        }
      } else {
        setWires((prev) => {
          const repaired = repairWires(prev, components, KEEP_PIN_WIRES);
          const sim = runSim(components, repaired);
          setComponents(sim.components);
          return sim.wires;
        });
      }
      pendingDragCoordsRef.current = null;
      dragStartSnapshotRef.current = null;
      setDraggingCompId(null);
      dragGroupOffsetsRef.current.clear();
    }
    if (selectionBox) {
      // Use the release point: a quick drag can end before the last mousemove was rendered
      const upCoords = getCanvasCoords(e);
      const minX = Math.min(selectionBox.startX, upCoords.x);
      const maxX = Math.max(selectionBox.startX, upCoords.x);
      const minY = Math.min(selectionBox.startY, upCoords.y);
      const maxY = Math.max(selectionBox.startY, upCoords.y);

      if (maxX - minX > 5 || maxY - minY > 5) {
        didDragSelectionBoxRef.current = true;
        // Enclosed components (box intersection)
        const enclosedComps = components
          .filter((c) => {
            const { width: compW, height: compH } = getComponentSize(c);
            return (
              c.x + compW >= minX &&
              c.x <= maxX &&
              c.y + compH >= minY &&
              c.y <= maxY
            );
          })
          .map((c) => c.id);

        // Enclosed wires: exact geometric intersection of orthogonal segments with the selection rectangle
        const enclosedWires = wires
          .filter((w) => {
            const startPt = getWireStartPt(w);
            const toP = findPinById(w.toPinId);
            const endPt = toP ? { x: toP.x, y: toP.y } : (w.endPoint || startPt);

            const segs = getWireOrthogonalSegments(w, startPt, endPt);
            return segs.some((s) => {
              if (s.isVertical) {
                return (
                  s.x1 >= minX &&
                  s.x1 <= maxX &&
                  Math.max(s.y1, s.y2) >= minY &&
                  Math.min(s.y1, s.y2) <= maxY
                );
              } else {
                return (
                  s.y1 >= minY &&
                  s.y1 <= maxY &&
                  Math.max(s.x1, s.x2) >= minX &&
                  Math.min(s.x1, s.x2) <= maxX
                );
              }
            });
          })
          .map((w) => w.id);

        setSelectedCompIds((prev) => (e.shiftKey ? Array.from(new Set([...prev, ...enclosedComps])) : enclosedComps));
        setSelectedWireIds((prev) => (e.shiftKey ? Array.from(new Set([...prev, ...enclosedWires])) : enclosedWires));
        setTimeout(() => {
          didDragSelectionBoxRef.current = false;
        }, 150);
      } else {
        didDragSelectionBoxRef.current = false;
      }
      setSelectionBox(null);
    }
  };
  // Latest handlers/state for the window-level mouseup (drags released outside the canvas)
  canvasMouseUpRef.current = handleCanvasMouseUp;
  wiringFromRef.current = wiringFrom;

  // Wheel Zoom: only zoom when Ctrl key is held (standard CAD/Figma convention);
  // normal mouse wheel scrolls the web page up and down naturally without zooming the canvas.
  useEffect(() => {
    const el = canvasContainerRef.current;
    if (!el) return;

    const onWheelNative = (e: WheelEvent) => {
      // If Ctrl is not pressed, do nothing -> let the browser scroll the page smoothly!
      if (!e.ctrlKey) {
        return;
      }
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
      setZoom((prevZoom) => {
        const newZoom = Math.min(2.5, Math.max(0.4, Number((prevZoom * zoomFactor).toFixed(2))));
        setPanOffset((prevPan) => ({
          x: Math.round(mouseX - (mouseX - prevPan.x) * (newZoom / prevZoom)),
          y: Math.round(mouseY - (mouseY - prevPan.y) * (newZoom / prevZoom)),
        }));
        return newZoom;
      });
    };

    el.addEventListener('wheel', onWheelNative, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheelNative);
    };
  }, []);

  // Reset Zoom & Pan to 100% and Center
  const handleResetView = () => {
    setZoom(1);
    setPanOffset({ x: 0, y: 0 });
  };

  // Frame a freshly opened circuit: all of it when it fits at a readable zoom, otherwise the parts a user looks at
  // and presses (screens, digits, LEDs, buttons, joystick), so a game device opens on its screen and keys (and a console
  // with a chip on its bus on that chip's screen)
  // (`wires`: their waypoints count as part of the circuit, so lanes a generator laid out above or below every part,
  // as on the gate-level IC sheets, are not cut off at the edge)
  const frameCircuit = (comps: readonly CircuitComponentInstance[], wires: readonly CircuitWire[] = []) => {
    const el = canvasContainerRef.current;
    if (!el || comps.length === 0) return;
    const vw = el.clientWidth;
    const vh = el.clientHeight;
    if (vw < 100 || vh < 100) return;
    const boxOf = (list: readonly CircuitComponentInstance[]) => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const c of list) {
        const { width, height } = getComponentSize(c);
        x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y);
        x1 = Math.max(x1, c.x + width); y1 = Math.max(y1, c.y + height);
      }
      return { x0: x0 - 40, y0: y0 - 40, x1: x1 + 40, y1: y1 + 60 };
    };
    const zoomFor = (b: { x0: number; y0: number; x1: number; y1: number }) => Math.min(vw / (b.x1 - b.x0), vh / (b.y1 - b.y0));
    // Too big to show whole at 60 %: the largest screen and the parts a user faces around it (its digits, LEDs, keys;
    // a reset key next to the CPU far away stays out), or those parts anywhere when there is no screen
    let box = boxOf(comps);
    for (const w of wires) {
      for (const p of w.waypoints ?? []) {
        box = { x0: Math.min(box.x0, p.x - 40), y0: Math.min(box.y0, p.y - 40), x1: Math.max(box.x1, p.x + 40), y1: Math.max(box.y1, p.y + 40) };
      }
    }
    if (zoomFor(box) < 0.6) {
      const facing = comps.filter((c) => FRAMED_PART_TYPES.has(c.type));
      const area = (c: CircuitComponentInstance) => { const { width, height } = getComponentSize(c); return width * height; };
      const rank = (c: CircuitComponentInstance) => (FRAMED_FIRST_SCREEN_TYPES.has(c.type) ? 0 : 1);
      const screen = facing.filter((c) => FRAMED_SCREEN_TYPES.has(c.type)).sort((a, b) => rank(a) - rank(b) || area(b) - area(a))[0];
      if (screen) {
        const s = boxOf([screen]);
        const reach = Math.max(500, 1.5 * Math.max(s.x1 - s.x0, s.y1 - s.y0));
        box = boxOf(facing.filter((c) => {
          const { width, height } = getComponentSize(c);
          const cx = c.x + width / 2, cy = c.y + height / 2;
          return cx > s.x0 - reach && cx < s.x1 + reach && cy > s.y0 - reach && cy < s.y1 + reach;
        }));
      } else if (facing.length > 0) box = boxOf(facing);
    }
    const z = Math.min(1, Math.max(0.4, Number(zoomFor(box).toFixed(2))));
    setZoom(z);
    setPanOffset({
      x: Math.round(vw / 2 - ((box.x0 + box.x1) / 2) * z),
      y: Math.round(vh / 2 - ((box.y0 + box.y1) / 2) * z),
    });
  };

  // Latest versions of plain handlers the keyboard shortcuts call; the key listener effect
  // is not re-created on every render, so it reads them from here instead of a stale closure
  const pendingPasteRef = useRef(0);
  const shortcutActionsRef = useRef({
    step: () => {},
    resetView: () => {},
    selectedKeyboard: (): string | null => null,
    pokeKeyboard: (_id: string, _fn: (c: CircuitComponentInstance) => CircuitComponentInstance) => {},
    addPastedImage: (_src: string, _w: number, _h: number) => {},
    pasteParts: (): boolean => false,
    newProject: () => {},
    openProject: () => {},
    saveProject: () => {},
    toggleToolbox: () => {},
    hasToolbox: false,
  });
  shortcutActionsRef.current = {
    step: handleSingleStep,
    resetView: handleResetView,
    // the one selected part when it is a keyboard: typing goes into it
    selectedKeyboard: () => {
      if (selectedCompIds.length !== 1) return null;
      const c = components.find((x) => x.id === selectedCompIds[0]);
      return c && c.type === 'keyboard' ? c.id : null;
    },
    pokeKeyboard: pokeComponent,
    addPastedImage: (src, w, h) => addPastedImage(src, w, h),
    pasteParts: () => handlePasteClipboard(),
    newProject: () => handleClearCanvas(),
    openProject: () => fileInputRef.current?.click(),
    saveProject: () => handleExportJSON(),
    toggleToolbox: toggleToolboxCollapsed,
    hasToolbox: desktopMode,
  };

  // ---- Telnet parts (Aşama 5c-2b, 7d-1). Desktop: each part asks the main process for the TCP server on its port
  // (shared per port, see electron/telnetServer.cjs); client bytes go into the port's shared buffer once (the
  // engine keeps every part's copy identical), and the bytes the
  // circuit sends go to the newest client once per port (telnetOutgoing). Web: no sockets, a part's terminal
  // window is a client of its port. Only the parts of the open sheet's top level are served (not inside an IC).
  const ldsNet = useMemo(() => getLdsNet(), []);
  const telnetRef = useRef({ components, poke: pokeComponent });
  telnetRef.current = { components, poke: pokeComponent };
  // per part: the port|mode its server was opened with; telnetOutgoing's marks of the bytes passed on already
  const telnetOpenRef = useRef(new Map<string, string>());
  const telnetSentRef = useRef(new Map<string, number>());
  // bytes from a client (network or terminal window) go into the port's shared buffer once: they are given to one
  // part on the port (one that already uses the shared server, else the first) and the simulation the poke runs
  // copies its buffer to the other parts (giving them to every part added them once per part)
  const telnetReceivePort = useCallback((port: number, bytes: number[]) => {
    const { components: comps, poke } = telnetRef.current;
    const onPort = comps.filter((c) => c.type === 'telnet' && getIo5cConfig(c).telnetPort === port);
    const target = onPort.find((c) => c.state.telnetJoin === `${c.id}|${port}`) ?? onPort[0];
    if (target) poke(target.id, (x) => telnetReceive(x, bytes));
  }, []);

  useEffect(() => {
    if (!ldsNet) return;
    ldsNet
      .getLan()
      .then(setNetLan)
      .catch(() => {});
    const offRx = ldsNet.onRx(telnetReceivePort);
    const offStatus = ldsNet.onStatus((s) =>
      setNetStatus((prev) => {
        const next = { ...prev };
        if (s.closed) delete next[s.port];
        else next[s.port] = s;
        return next;
      })
    );
    const opened = telnetOpenRef.current;
    return () => {
      offRx();
      offStatus();
      for (const id of opened.keys()) ldsNet.close(id);
      opened.clear();
    };
  }, [ldsNet, telnetReceivePort]);

  useEffect(() => {
    const opened = telnetOpenRef.current;
    const sent = telnetSentRef.current;
    const telnets = components.filter((c) => c.type === 'telnet');
    const live = new Set(telnets.map((c) => c.id));
    for (const k of [...sent.keys()]) if (k.startsWith('p:') && !live.has(k.slice(2))) sent.delete(k);
    if (ldsNet) {
      for (const id of [...opened.keys()]) {
        if (!live.has(id)) {
          ldsNet.close(id);
          opened.delete(id);
        }
      }
    }
    for (const c of telnets) {
      const cfg = getIo5cConfig(c);
      if (ldsNet) {
        const key = `${cfg.telnetPort}|${cfg.telnetMode}`;
        if (opened.get(c.id) !== key) {
          ldsNet.open(c.id, cfg.telnetPort, cfg.telnetMode);
          opened.set(c.id, key);
        }
      }
    }
    // bytes sent through a port's shared server, once (a new part or a loaded file passes on no history)
    for (const o of telnetOutgoing(telnets, sent)) if (ldsNet) ldsNet.send(o.id, o.bytes);
    setTerminalWins((prev) => (prev.every((w) => live.has(w.id)) ? prev : prev.filter((w) => live.has(w.id))));
  }, [components, ldsNet]);

  // Terminal window of a Telnet part: opened (or brought to the front) by double-click or the attribute panel
  const openTerminalWindow = useCallback((id: string) => {
    setTerminalWins((prev) => {
      const old = prev.find((w) => w.id === id);
      if (old) return [...prev.filter((w) => w.id !== id), old];
      const n = prev.length % 6;
      return [...prev, { id, x: 140 + n * 28, y: 140 + n * 28 }];
    });
  }, []);

  // Space: a short press starts / pauses the simulation, holding it while dragging pans the canvas
  const spaceUsedForPanRef = useRef(false);

  // Export Circuit Project to JSON File (Multi-Sheet supported)
  // Custom IC definitions used by these parts, including ICs nested inside other ICs
  const collectUsedSubcircuits = (comps: CircuitComponentInstance[]): CustomSubcircuit[] => {
    const found = new Map<string, CustomSubcircuit>();
    const walk = (list: CircuitComponentInstance[]) => {
      for (const c of list) {
        const id = c.type === 'subcircuit' ? c.state.subcircuitId : undefined;
        if (!id || found.has(id)) continue;
        const def = getSubcircuitDefinition(id);
        if (!def) continue;
        found.set(id, def);
        walk(def.components);
      }
    };
    walk(comps);
    return Array.from(found.values());
  };

  const handleExportJSON = () => {
    // (while the worker runs the clock: the last snapshot whose ICs' insides are of its time)
    const saved = savedLists({ components, wires });
    const updatedSheets = sheets.map((s) =>
      s.id === activeSheetId ? { ...s, components: saved.components, wires: saved.wires, annotations } : s
    );
    const data = {
      version: '2.0',
      appName: 'LogicDesign Studio',
      exportedAt: new Date().toISOString(),
      activeSheetId,
      sheets: updatedSheets,
      components: saved.components,
      wires: saved.wires,
      annotations,
      // FPGA board mapping of each sheet (by sheet id)
      fpgaMappings: readSheetMappings(fpgaMappings, updatedSheets.map((s) => s.id)),
      // Simulation settings (Aşama 7g-3): timing mode and delay noise
      simulation: simSettings,
      // The global clock rate (1.1.2); a clock with its own rate keeps it in its part state
      clockHz,
      // The RV32I template's C / C++ sources (v2.0 C-3c); left out when the project has none
      rv32iProgram: rv32iProgram ? serializeRv32iProgram(rv32iProgram) : undefined,
      // The own-processor project (v2.0 B); left out when the project has none
      ownIsaProject: ownIsaProject ?? undefined,
      // The RV32I debugger's breakpoints (v2.0 C-5); left out when there are none
      rv32iBreakpoints: serializeBreakpoints(rv32iBreakpoints),
      // The open lesson (src/lessons): its id, version, step and sheet; left out when none is open
      lesson: lessonFileRef(),
      // The definitions live in this browser's storage only; ship them so the file opens anywhere
      subcircuits: collectUsedSubcircuits(updatedSheets.flatMap((s) => s.components)),
    };
    const blob = new Blob([JSON.stringify(data, projectReplacer, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `devre_projesi_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Subcircuit Packaging Analysis: the very ports packaging will make (selection, or the whole sheet),
  // only while the dialog is open
  const packagingTarget = useMemo(
    () => (selectedCompIds.length > 0 ? components.filter((c) => selectedCompIds.includes(c.id)) : components),
    [components, selectedCompIds]
  );
  const subcircuitAnalysis = useMemo(() => {
    const empty = { inputs: [] as SubcircuitPortDefinition[], outputs: [] as SubcircuitPortDefinition[], internalCount: 0, wireCount: 0, def: null as CustomSubcircuit | null };
    if (!showSubcircuitModal || packagingTarget.length === 0) return empty;
    const def = buildSubcircuitFromSelection('', '', '', packagingTarget, repairWires(wires, components), components);
    const portComps = new Set(def.ports.map((p) => p.targetCompId));
    return {
      inputs: def.ports.filter((p) => p.type === 'input'),
      outputs: def.ports.filter((p) => p.type === 'output'),
      internalCount: def.components.filter((c) => !portComps.has(c.id)).length,
      wireCount: def.wires.length,
      def,
    };
  }, [showSubcircuitModal, packagingTarget, components, wires]);

  const handleExportSubcircuitJSON = () => {
    const pkg = {
      format: 'LogicDesign-Subcircuit-Package',
      version: '1.0',
      name: subcircuitName.trim() || 'CUSTOM_IC',
      description: subcircuitDesc.trim(),
      exportedAt: new Date().toISOString(),
      interface: {
        inputs: subcircuitAnalysis.inputs.map((p) => ({ id: p.targetCompId, name: p.name, width: p.width ?? 1 })),
        outputs: subcircuitAnalysis.outputs.map((p) => ({ id: p.targetCompId, name: p.name, width: p.width ?? 1 })),
      },
      circuit: {
        components: subcircuitAnalysis.def?.components ?? [],
        wires: subcircuitAnalysis.def?.wires ?? [],
      },
    };
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(subcircuitName.trim() || 'custom_ic').toLowerCase().replace(/\s+/g, '_')}_package.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopySubcircuitJSON = () => {
    const pkg = {
      format: 'LogicDesign-Subcircuit-Package',
      version: '1.0',
      name: subcircuitName.trim() || 'CUSTOM_IC',
      description: subcircuitDesc.trim(),
      interface: {
        inputs: subcircuitAnalysis.inputs.map((p) => ((p.width ?? 1) > 1 ? `${p.name}[${p.width}]` : p.name)),
        outputs: subcircuitAnalysis.outputs.map((p) => ((p.width ?? 1) > 1 ? `${p.name}[${p.width}]` : p.name)),
      },
      stats: {
        totalComponents: subcircuitAnalysis.def?.components.length ?? 0,
        wireCount: subcircuitAnalysis.wireCount,
      },
      circuit: { components: subcircuitAnalysis.def?.components ?? [], wires: subcircuitAnalysis.def?.wires ?? [] },
    };
    navigator.clipboard.writeText(JSON.stringify(pkg, null, 2));
    setSubcircuitCopied(true);
    setTimeout(() => setSubcircuitCopied(false), 2000);
  };

  const currentCircuitName = useMemo(() => {
    if (selectedPresetId) {
      const p = CIRCUIT_PRESETS.find((preset) => preset.id === selectedPresetId);
      if (p) return p.name;
    }
    return 'my_digital_circuit';
  }, [selectedPresetId]);

  // The HDL of the circuit: made only while the HDL window shows it, in the language it shows (a running clock makes
  // a new parts list every frame, and generating both languages for each one took a quarter of the frame)
  const generateHdlCode = (lang: 'verilog' | 'vhdl') => (lang === 'verilog' ? generateVerilog : generateVHDL)(currentCircuitName, components, wires);
  const shownHdlCode = useMemo(
    () => (showHdlModal ? (hdlLang === 'verilog' ? generateVerilog : generateVHDL)(currentCircuitName, components, wires) : ''),
    [showHdlModal, hdlLang, currentCircuitName, components, wires]
  );

  const handleCopyHdlCode = () => {
    const code = generateHdlCode(hdlLang);
    navigator.clipboard.writeText(code);
    setHdlCopied(true);
    setTimeout(() => setHdlCopied(false), 2000);
  };

  const handleDownloadHdlFile = () => {
    const isV = hdlLang === 'verilog';
    const code = generateHdlCode(hdlLang);
    const ext = isV ? 'v' : 'vhd';
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentCircuitName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // HDL testbench from the test vector in the testbench window (generated from all inputs when it is empty);
  // it instantiates the module / entity of the HDL file above, so the two are simulated together. The vector is
  // generated in unit delay whatever the project's timing: HDL simulators run the module without part delays
  const handleDownloadTestbench = (lang: 'verilog' | 'vhdl') => {
    const typed = testbenchText.trim();
    const text = typed && !SUPPORTED_LANGUAGES.some((lng) => typed.startsWith(i18n.t('engine:testVector.nothingToTest', { lng }))) ? testbenchText : generateExhaustiveTestVector(components, wires);
    const tb = (lang === 'verilog' ? generateVerilogTestbench : generateVhdlTestbench)(currentCircuitName, components, wires, text);
    if (tb.errors.length) {
      showToast(tc('toast.tbFailed', { error: tb.errors[0] }));
      return;
    }
    const blob = new Blob([tb.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    downloadUrl(url, `${tb.name}.${lang === 'verilog' ? 'v' : 'vhd'}`);
    URL.revokeObjectURL(url);
    showToast(
      tb.notes.length
        ? tc('toast.tbDownloadedNotes', { notes: tb.notes.length })
        : tc('toast.tbDownloaded', { source: typed ? tc('toast.tbSourceTyped') : tc('toast.tbSourceAll') })
    );
  };

  // Saves one text file of the FPGA tab (design, top level or constraints)
  const downloadTextFile = (fileName: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    downloadUrl(url, fileName);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // From the FPGA dialog: select a part and bring it to the middle of the canvas (the dialog closes)
  const goToFpgaPart = (compId: string) => {
    const comp = components.find((c) => c.id === compId);
    setShowFpgaDialog(false);
    setShowHdlModal(false);
    if (!comp) return;
    setSelectedCompIds([compId]);
    setSelectedWireIds([]);
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const { width, height } = getComponentSize(comp);
    setPanOffset({
      x: Math.round(rect.width / 2 - (comp.x + width / 2) * zoom),
      y: Math.round(rect.height / 2 - (comp.y + height / 2) * zoom),
    });
  };

  // VCD Export Handler
  const handleExportVCD = () => {
    if (chronoLog.samples.length === 0 || chronoSignals.length === 0) {
      showToast(tc('toast.noTimingLog'));
      return;
    }
    // the selected signals in their panel order
    const vcdContent = generateVCD(
      chronoLog.samples,
      components,
      chronoSignals.map((s) => s.key),
      // subcircuit signals are named by their path
      Object.fromEntries(chronoSignals.filter((s) => s.key.includes('/')).map((s) => [s.key, s.name]))
    );
    const blob = new Blob([vcdContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentCircuitName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}_waveform.vcd`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(tc('toast.vcdDownloaded'));
  };

  // Open Hex Memory Editor for selected RAM / ROM
  const handleOpenHexEditor = (compId?: string) => {
    const target = compId
      ? components.find((c) => c.id === compId)
      : components.find((c) => selectedCompIds.includes(c.id) && HEX_EDITABLE_TYPES.has(c.type)) ||
        components.find((c) => HEX_EDITABLE_TYPES.has(c.type));

    if (!target) {
      showToast(tc('toast.noMemory'));
      return;
    }
    setMemEditorCompId(target.id);
  };

  // Save a parametric RAM / ROM's edited contents (all-zero pages are left out)
  const handleSaveMemEditor = (pages: Record<string, number[]>) => {
    if (!memEditorCompId) return;
    recordHistory();
    const kept: Record<string, number[]> = {};
    for (const [k, page] of Object.entries(pages)) if (page.some((v) => v !== 0)) kept[k] = page;
    // Contents edited by hand are what RESET keeps: a loaded program's copy is dropped (C-4b)
    const updated = components.map((c) => (c.id === memEditorCompId ? { ...c, state: { ...c.state, memPages: kept, loadedPages: undefined } } : c));
    const sim = runSim(updated, wires);
    setComponents(sim.components);
    setWires(sim.wires);
    setMemEditorCompId(null);
    showToast(tc('toast.memoryUpdated'));
  };

  // Run Testbench Handler: test vectors run with the project's simulation settings, like the canvas (7g-4e)
  const handleRunTestbench = () => {
    try {
      const res = runCircuitTestbench(components, wires, testbenchText, simOptionsRef.current);
      setTestbenchResult(res);
      if (res.errors) showToast(tc('toast.vectorUnreadable', { error: res.errors[0] }));
      else showToast(tc('toast.testDone', { passedTests: res.passedTests, totalTests: res.totalTests, successRate: res.successRate }));
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : tc('toast.tbRunFailed'));
    }
  };

  // Auto-generate testbench text
  const handleAutoGenerateTestbench = () => {
    const generated = generateExhaustiveTestVector(components, wires, simOptionsRef.current);
    setTestbenchText(generated);
    setTestbenchResult(null);
    showToast(tc('toast.vectorGenerated'));
  };

  // FSM table editing: any change turns the loaded preset into a custom machine
  const handleFsmAddState = () => {
    const code = ['00', '01', '10', '11'].find((c) => !fsmStates.some((s) => s.code === c));
    if (!code) return;
    let n = fsmStates.length;
    while (fsmStates.some((s) => s.id === `s${n}`)) n++;
    const id = `s${n}`;
    setFsmStates([...fsmStates, { id, name: `S${n}`, code }]);
    // A new state waits in place until told otherwise
    setFsmTransitions([
      ...fsmTransitions,
      { id: `${id}_x0`, fromStateId: id, toStateId: id, inputX: 0, outputZ: 0 },
      { id: `${id}_x1`, fromStateId: id, toStateId: id, inputX: 1, outputZ: 0 },
    ]);
    setFsmSelectedPreset('custom');
  };

  const handleFsmRemoveState = (stateId: string) => {
    if (fsmStates.length <= 1) return;
    const rest = fsmStates.filter((s) => s.id !== stateId);
    setFsmStates(rest);
    // Transitions into the removed state now go to the first remaining one
    setFsmTransitions(
      fsmTransitions
        .filter((t) => t.fromStateId !== stateId)
        .map((t) => (t.toStateId === stateId ? { ...t, toStateId: rest[0].id } : t))
    );
    setFsmSelectedPreset('custom');
  };

  const handleFsmEditState = (stateId: string, patch: Partial<Pick<FSMState, 'name' | 'code'>>) => {
    setFsmStates(fsmStates.map((s) => (s.id === stateId ? { ...s, ...patch } : s)));
    setFsmSelectedPreset('custom');
  };

  const handleFsmEditTransition = (
    fromStateId: string,
    inputX: 0 | 1,
    patch: Partial<Pick<FSMTransition, 'toStateId' | 'outputZ'>>
  ) => {
    const existing = fsmTransitions.find((t) => t.fromStateId === fromStateId && t.inputX === inputX);
    if (existing) {
      setFsmTransitions(fsmTransitions.map((t) => (t === existing ? { ...t, ...patch } : t)));
    } else {
      setFsmTransitions([
        ...fsmTransitions,
        { id: `${fromStateId}_x${inputX}`, fromStateId, toStateId: fsmStates[0].id, inputX, outputZ: 0, ...patch },
      ]);
    }
    setFsmSelectedPreset('custom');
  };

  // Synthesize FSM onto canvas
  const handleSynthesizeFSM = () => {
    try {
      const startX = components.length > 0 ? snapTo10(getCircuitRightEdge() + 100) : 80;
      const res = synthesizeFSM(fsmStates, fsmTransitions, startX, 80);

      recordHistory();
      commitCircuit([...components, ...res.components], [...wires, ...res.wires]);
      setShowFsmModal(false);
      showToast(tc('toast.fsmDone'));
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : tc('toast.fsmFailed'));
    }
  };

  // Export Truth Table to CSV for lab reports
  const handleExportTruthTableCSV = () => {
    if (!truthTableData || truthTableData.rows.length === 0) return;
    const inHeaders = truthTableData.inputs.map((i) => i.name);
    const outHeaders = truthTableData.outputs.map((o) => o.name);
    const headerLine = [...inHeaders, ...outHeaders].join(',');
    const dataLines = truthTableData.rows.map((r) => [...r.inputValues, ...r.outputValues].join(','));
    const csv = [headerLine, ...dataLines].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dogruluk_tablosu_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(tc('toast.csvDownloaded'));
  };

  // Open a project or circuit file of this program (.json)
  const handleImportJSON = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      const text = (event.target?.result as string) || '';

      // .circ files are no longer opened (the program has its own file format)
      if (file.name.toLowerCase().endsWith('.circ') || text.trim().startsWith('<')) {
        alert(tc('alert.circNotSupported'));
        return;
      }

      // Standard JSON circuit parsing
      try {
        const json = JSON.parse(text, projectReviver);
        // RAM / ROM parts of an older file that follow the old memory rules are converted
        let legacyReport = emptyLegacyReport();
        const upgrade = <T extends { components?: CircuitComponentInstance[]; wires?: CircuitWire[] }>(c: T): T => {
          const r = upgradeLegacyCircuit(c);
          legacyReport = addLegacyReports(legacyReport, r.report);
          return r.circuit;
        };
        // Custom ICs shipped with the file: add the ones this browser does not have yet
        let addedIcs = 0;
        if (Array.isArray(json.subcircuits)) {
          for (const def of json.subcircuits as CustomSubcircuit[]) {
            if (def && def.id && Array.isArray(def.components) && !getSubcircuitDefinition(def.id)) {
              saveCustomSubcircuit(upgrade(def));
              addedIcs++;
            }
          }
        }
        // ICs the file does not ship and the library lost: the presets' ones are taken back from the presets
        const fileSheets: CircuitSheet[] = Array.isArray(json.sheets) ? json.sheets : [];
        addedIcs += installMissingPresetSubcircuits([json.components, ...fileSheets.map((s) => s.components)], CIRCUIT_PRESETS);
        if (addedIcs > 0) setCustomSubcircuits(getAllSubcircuits());
        // Parts of an unknown type (newer version, hand-edited file) would crash the renderer
        let droppedParts = 0;
        const knownParts = (list: CircuitComponentInstance[] = []) =>
          list.filter((c) => {
            const ok = isKnownPart(c);
            if (!ok) droppedParts++;
            return ok;
          });
        const loadNote = () =>
          [
            addedIcs > 0 ? tc('load.icsAdded', { addedIcs }) : '',
            droppedParts > 0 ? tc('load.partsDropped', { droppedParts }) : '',
            legacyMemoryNote(legacyReport),
          ]
            .filter(Boolean)
            .join(', ');
        if (Array.isArray(json.sheets) && json.sheets.length > 0) {
          recordHistory();
          const loadedSheets: CircuitSheet[] = json.sheets.map((s: CircuitSheet) => {
            const up = upgrade({ ...s, components: knownParts(s.components), wires: s.wires || [] });
            return { ...up, components: up.components.map(updatePinPositions) };
          });
          setSheets(loadedSheets);
          sheetViewsRef.current.clear();
          setFpgaMappings(readSheetMappings(json.fpgaMappings, loadedSheets.map((s) => s.id)));
          applySimSettings(readSimulationSettings(json.simulation));
          setClockHz(readClockHz(json.clockHz));
          setRv32iProgram(parseRv32iProgram(json.rv32iProgram));
          setOwnIsaProject(parseOwnIsaProject(json.ownIsaProject));
          setRv32iBreakpoints(parseBreakpoints(json.rv32iBreakpoints));
          restoreLessonRef(json.lesson);
          const firstSheet = loadedSheets.find((s) => s.id === json.activeSheetId) || loadedSheets[0];
          setActiveSheetId(firstSheet.id);
          const sim = runSim(firstSheet.components, firstSheet.wires);
          setComponents(sim.components);
          setWires(sim.wires);
          setAnnotations(firstSheet.annotations || (Array.isArray(json.annotations) ? json.annotations : []));
          setSelectedCompId(null);
          setSelectedWireId(null);
          handleResetView();
          showToast(loadNote() ? tc('toast.projectLoadedNote', { note: loadNote() }) : tc('toast.projectLoaded'), loadNote() ? 6000 : 3000);
        } else if (Array.isArray(json.components) && Array.isArray(json.wires)) {
          recordHistory();
          const up = upgrade({ components: knownParts(json.components), wires: json.wires as CircuitWire[] });
          const refreshedComps = up.components.map(updatePinPositions);
          applySimSettings(DEFAULT_SIMULATION_SETTINGS);
          setClockHz(DEFAULT_CLOCK_HZ);
          setRv32iProgram(null);
          setOwnIsaProject(null);
          setRv32iBreakpoints(new Set());
          const sim = runSim(refreshedComps, up.wires);
          const defaultSheet: CircuitSheet = {
            id: 'sheet_1',
            name: tc('sheet.main'),
            components: sim.components,
            wires: sim.wires,
          };
          setSheets([defaultSheet]);
          sheetViewsRef.current.clear();
          setFpgaMappings({});
          setActiveSheetId('sheet_1');
          setComponents(sim.components);
          setWires(sim.wires);
          setAnnotations(Array.isArray(json.annotations) ? json.annotations : []);
          setSelectedCompId(null);
          setSelectedWireId(null);
          handleResetView();
          showToast(loadNote() ? tc('toast.circuitLoadedNote', { note: loadNote() }) : tc('toast.circuitLoaded'), loadNote() ? 6000 : 3000);
        } else {
          alert(tc('alert.noParts'));
        }
      } catch {
        alert(tc('alert.badFormat'));
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Export Circuit to High-Res PNG Image
  // Standalone picture of the whole circuit (not just the visible part of the canvas)
  const buildCircuitPicture = () => {
    if (!svgRef.current) return null;
    // The export copies the SVG: the wires are drawn as SVG paths for it, and back on the wire layer after it
    flushSync(() => setWiresAsSvg(true));
    let pic: ReturnType<typeof buildExportSvg> = null;
    try {
      pic = buildExportSvg(svgRef.current, { panX: panOffset.x, panY: panOffset.y, zoom }, cadTheme === 'dark' ? '#0b1120' : '#ffffff');
    } finally {
      flushSync(() => setWiresAsSvg(false));
    }
    if (!pic) showToast(tc('toast.nothingToExport'));
    return pic;
  };

  const downloadUrl = (url: string, name: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
  };
  const exportBaseName = () =>
    (currentCircuitName || tc('export.fileBase'))
      .toLocaleLowerCase('tr')
      .replace(/[çğıöşü]/g, (ch) => ({ ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' })[ch] || '_')
      .replace(/[^a-z0-9_]+/g, '_')
      .replace(/^_|_$/g, '') || tc('export.fileBase');

  const handleExportPNG = () => {
    const pic = buildCircuitPicture();
    if (!pic) return;
    const svgBlob = new Blob([pic.markup], { type: 'image/svg+xml;charset=utf-8' });
    const blobURL = URL.createObjectURL(svgBlob);
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      // 2x for sharp text, capped so very large circuits stay within canvas limits
      const scale = Math.min(2, 8000 / Math.max(pic.width, pic.height));
      canvas.width = Math.round(pic.width * scale);
      canvas.height = Math.round(pic.height * scale);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        try {
          downloadUrl(canvas.toDataURL('image/png'), `${exportBaseName()}.png`);
        } catch {
          showToast(tc('toast.pngFailed'));
        }
      }
      URL.revokeObjectURL(blobURL);
    };
    image.onerror = () => {
      URL.revokeObjectURL(blobURL);
      showToast(tc('toast.pngFailed'));
    };
    image.src = blobURL;
  };

  // Export Circuit to High-Res Vector SVG
  const handleExportSVG = () => {
    const pic = buildCircuitPicture();
    if (!pic) return;
    const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${pic.markup}`], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    downloadUrl(url, `${exportBaseName()}.svg`);
    URL.revokeObjectURL(url);
  };

  // Switch Active Circuit Sheet
  // `added`: a sheet added in this same event (not in `sheets` yet: an IC opened for the first time)
  const handleSwitchSheet = (targetSheetId: string, added?: CircuitSheet) => {
    if (targetSheetId === activeSheetId) return;
    const target = added?.id === targetSheetId ? added : sheets.find((s) => s.id === targetSheetId);
    if (!target) return;
    // The view goes with its sheet: the one left keeps its zoom and pan, the one opened gets back its own or, opened
    // for the first time (an IC's sheet), is framed on its parts as a circuit is on open
    sheetViewsRef.current.set(activeSheetId, { zoom, pan: panOffset });
    const view = sheetViewsRef.current.get(targetSheetId);

    // Persist current active sheet before switching
    setSheets((prev) =>
      prev.map((s) => (s.id === activeSheetId ? { ...s, components, wires, annotations } : s))
    );

    setActiveSheetId(targetSheetId);
    const refreshedComps = target.components.map(updatePinPositions);
    const sim = runSim(refreshedComps, target.wires);
    setComponents(sim.components);
    setWires(sim.wires);
    if (view) {
      setZoom(view.zoom);
      setPanOffset(view.pan);
    } else requestAnimationFrame(() => frameCircuit(sim.components, sim.wires));
    // Notes belong to their sheet (otherwise the sync effect would copy this sheet's notes onto the target)
    setAnnotations(target.annotations || []);
    setSelectedAnnotationId(null);
    // Undo history belongs to one sheet: undoing after a switch would paste the other sheet here
    setHistoryStack([]);
    setRedoStack([]);
    setSelectedCompIds([]);
    setSelectedWireIds([]);
    setWiringFrom(null);
  };

  // Add New Circuit Sheet
  const handleAddSheet = () => {
    const newId = `sheet_${Date.now()}`;
    // First free number: after a delete, "Sayfa N+1" may already exist
    let num = sheets.length + 1;
    // a number free in both languages, so a project made in the other language gets no look-alike name
    while (sheets.some((s) => SUPPORTED_LANGUAGES.some((lng) => s.name === i18n.t('canvas:sheet.numbered', { lng, num })))) num++;
    const newName = tc('sheet.numbered', { num });
    setSheets((prev) => [
      ...prev.map((s) => (s.id === activeSheetId ? { ...s, components, wires, annotations } : s)),
      { id: newId, name: newName, components: [], wires: [], annotations: [] },
    ]);
    setActiveSheetId(newId);
    setComponents([]);
    setWires([]);
    setAnnotations([]);
    setSelectedAnnotationId(null);
    // Undo history belongs to one sheet: undoing after a switch would paste the other sheet here
    setHistoryStack([]);
    setRedoStack([]);
    setSelectedCompIds([]);
    setSelectedWireIds([]);
    setWiringFrom(null);
  };

  // Duplicate Sheet with newly generated component & wire IDs
  const handleDuplicateSheet = (sheetId: string) => {
    const source =
      sheetId === activeSheetId
        ? { id: activeSheetId, name: sheets.find((s) => s.id === activeSheetId)?.name || tc('sheet.plain'), components, wires, annotations }
        : sheets.find((s) => s.id === sheetId);
    if (!source) return;

    const newId = `sheet_${Date.now()}`;
    const newName = tc('sheet.copyName', { name: source.name });
    // New ids for parts and pins, same geometry: the copy lives on its own sheet, so nothing has to move
    // (the old version shifted the parts by 20px but not their pins/wires and wired every wire to pin 0).
    const stamp = Date.now();
    const pinIdMap = new Map<string, string>();
    const compIdMap = new Map<string, string>();
    const rawClonedComps = source.components.map((c, idx) => {
      const newCompId = `${c.type}_${stamp}_${idx}_${Math.random().toString(36).substring(2, 6)}`;
      compIdMap.set(c.id, newCompId);
      const clonePin = (pin: CircuitPin) => {
        const newPinId = pin.id.startsWith(`${c.id}_`) ? `${newCompId}${pin.id.slice(c.id.length)}` : `${newCompId}_${pin.id}`;
        pinIdMap.set(pin.id, newPinId);
        return { ...pin, id: newPinId };
      };
      return { ...c, id: newCompId, state: { ...c.state }, inputs: c.inputs.map(clonePin), outputs: c.outputs.map(clonePin) };
    });
    // the copied sheet is another circuit next to the original: part-owned ids (SoC bus ids) are renewed and
    // the copies that name them follow
    const clonedComps = copyParts(rawClonedComps, source.components);
    const mapPinRef = (pinId: string) => pinIdMap.get(pinId) || pinId;
    const clonedWires = source.wires.map((w, idx) => ({
      ...w,
      id: `wire_${stamp}_${idx}`,
      fromCompId: compIdMap.get(w.fromCompId) || w.fromCompId,
      fromPinId: mapPinRef(w.fromPinId),
      toCompId: compIdMap.get(w.toCompId) || w.toCompId,
      toPinId: mapPinRef(w.toPinId),
    }));

    const clonedAnnotations = (source.annotations || []).map((a, idx) => ({ ...a, id: `ann_${stamp}_${idx}` }));
    setSheets((prev) => [
      ...prev.map((s) => (s.id === activeSheetId ? { ...s, components, wires, annotations } : s)),
      { id: newId, name: newName, components: clonedComps, wires: clonedWires, annotations: clonedAnnotations },
    ]);
    setActiveSheetId(newId);
    setComponents(clonedComps);
    setWires(clonedWires);
    setAnnotations(clonedAnnotations);
    setSelectedAnnotationId(null);
    // Undo history belongs to one sheet: undoing after a switch would paste the other sheet here
    setHistoryStack([]);
    setRedoStack([]);
    setSelectedCompIds([]);
    setSelectedWireIds([]);
    setWiringFrom(null);
  };

  // Delete Circuit Sheet (Minimum 1 sheet must remain). Deleting cannot be undone, so a sheet with content
  // asks first: the first click arms its delete button for a few seconds, the second click deletes
  const [pendingDeleteSheetId, setPendingDeleteSheetId] = useState<string | null>(null);
  const pendingDeleteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleDeleteSheet = (sheetId: string) => {
    if (sheets.length <= 1) return;
    const target = sheetId === activeSheetId ? { components, annotations } : sheets.find((s) => s.id === sheetId);
    const hasContent = !!target && (target.components.length > 0 || (target.annotations || []).length > 0);
    if (hasContent && pendingDeleteSheetId !== sheetId) {
      setPendingDeleteSheetId(sheetId);
      if (pendingDeleteTimerRef.current) clearTimeout(pendingDeleteTimerRef.current);
      pendingDeleteTimerRef.current = setTimeout(() => setPendingDeleteSheetId(null), 3000);
      return;
    }
    setPendingDeleteSheetId(null);
    const remaining = sheets.filter((s) => s.id !== sheetId);
    setSheets(remaining);
    if (activeSheetId === sheetId) {
      const nextSheet = remaining[0];
      setActiveSheetId(nextSheet.id);
      const refreshedComps = nextSheet.components.map(updatePinPositions);
      const sim = runSim(refreshedComps, nextSheet.wires);
      setComponents(sim.components);
      setWires(sim.wires);
      setAnnotations(nextSheet.annotations || []);
      setSelectedAnnotationId(null);
      // Undo history belongs to one sheet: undoing after a switch would paste the other sheet here
      setHistoryStack([]);
      setRedoStack([]);
      setSelectedCompIds([]);
      setSelectedWireIds([]);
      setWiringFrom(null);
    }
  };

  // Rename Circuit Sheet
  const handleRenameSheet = (sheetId: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) {
      setEditingSheetId(null);
      return;
    }
    setSheets((prev) =>
      prev.map((s) => (s.id === sheetId ? { ...s, name: trimmed } : s))
    );
    setEditingSheetId(null);
  };

  // Add Annotation (Frame or Sticky Note)
  const handleAddAnnotation = (type: 'frame' | 'note') => {
    const newId = `ann_${Date.now()}`;
    const posX = Math.round((-panOffset.x + 320) / 20) * 20;
    const posY = Math.round((-panOffset.y + 180) / 20) * 20;

    const newAnn: CircuitAnnotation = {
      id: newId,
      type,
      title: type === 'frame' ? tc('annotation.frameTitle') : tc('annotation.noteTitle'),
      text: type === 'note' ? '' : undefined,
      x: Math.max(40, posX),
      y: Math.max(40, posY),
      width: type === 'frame' ? 280 : 180,
      height: type === 'frame' ? 180 : 120,
      color: type === 'frame' ? 'blue' : 'amber',
    };
    recordHistory();
    setAnnotations((prev) => [...prev, newAnn]);
    setSelectedAnnotationId(newId);
    showToast(type === 'frame' ? tc('toast.frameAdded') : tc('toast.noteAdded'));
  };

  // Delete Annotation
  const handleDeleteAnnotation = (id: string) => {
    recordHistory();
    setAnnotations((prev) => prev.filter((a) => a.id !== id));
    if (selectedAnnotationId === id) setSelectedAnnotationId(null);
    if (editingAnnotation?.id === id) setEditingAnnotation(null);
  };

  // Move (drag the body) or resize (drag the corner handle) a note/frame.
  // Pan gestures (right/middle button, Space, Alt, hand tool) fall through to the canvas.
  const handleAnnotationMouseDown = (e: React.MouseEvent, ann: CircuitAnnotation, mode: 'move' | 'resize') => {
    if (e.button !== 0 || wiringFrom || isSpacePressedRef.current || e.altKey || canvasMode === 'pan') return;
    e.stopPropagation();
    setSelectedAnnotationId(ann.id);
    setSelectedCompIds([]);
    setSelectedWireIds([]);

    const start = getCanvasCoords(e);
    const orig = { x: ann.x, y: ann.y, width: ann.width, height: ann.height };
    const minW = ann.type === 'frame' ? 120 : 100;
    const minH = ann.type === 'frame' ? 60 : 60;
    const snap = (v: number) => (snapToGrid ? Math.round(v / 10) * 10 : Math.round(v));
    let recorded = false;

    const onMove = (ev: MouseEvent) => {
      const p = getCanvasCoords(ev as unknown as React.MouseEvent);
      const dx = p.x - start.x;
      const dy = p.y - start.y;
      if (!recorded) {
        // A plain click (or the first click of a double-click) must not create an undo step
        if (Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
        recordHistory();
        recorded = true;
      }
      setAnnotations((prev) =>
        prev.map((a) => {
          if (a.id !== ann.id) return a;
          return mode === 'move'
            ? { ...a, x: snap(orig.x + dx), y: snap(orig.y + dy) }
            : { ...a, width: Math.max(minW, snap(orig.width + dx)), height: Math.max(minH, snap(orig.height + dy)) };
        })
      );
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const startAnnotationEdit = (e: React.MouseEvent, ann: CircuitAnnotation, field: 'title' | 'text') => {
    e.stopPropagation();
    cancelAnnotationEditRef.current = false;
    setSelectedAnnotationId(ann.id);
    setEditingAnnotation({ id: ann.id, field, draft: field === 'title' ? ann.title : ann.text || '' });
  };

  const commitAnnotationEdit = () => {
    const edit = editingAnnotation;
    setEditingAnnotation(null);
    if (!edit || cancelAnnotationEditRef.current) return;
    const ann = annotations.find((a) => a.id === edit.id);
    if (!ann) return;
    // An emptied title keeps the old one; body text may be cleared
    const value = edit.field === 'title' ? edit.draft.trim() || ann.title : edit.draft;
    if ((edit.field === 'title' ? ann.title : ann.text || '') === value) return;
    recordHistory();
    setAnnotations((prev) => prev.map((a) => (a.id === edit.id ? { ...a, [edit.field]: value } : a)));
  };

  const handleAnnotationEditKey = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      cancelAnnotationEditRef.current = true;
      setEditingAnnotation(null);
    } else if (e.key === 'Enter' && (editingAnnotation?.field === 'title' || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      commitAnnotationEdit();
    }
  };

  const setAnnotationColor = (id: string, color: CircuitAnnotation['color']) => {
    const ann = annotations.find((a) => a.id === id);
    if (!ann || ann.color === color) return;
    recordHistory();
    setAnnotations((prev) => prev.map((a) => (a.id === id ? { ...a, color } : a)));
  };

  // Turn another project sheet into a modular IC block and place on active canvas
  const handleAddSheetAsSubcircuit = (sheet: CircuitSheet) => {
    const inputComps = sheet.components.filter((c) =>
      !!getPart(c.type)?.icInput || c.type === 'tunnel'
    );
    const outputComps = sheet.components.filter((c) =>
      ['sevenSegment', 'sevenSegmentSmall', 'tunnel'].includes(c.type) || !!getPart(c.type)?.icOutput
    );

    if (inputComps.length === 0 && outputComps.length === 0) {
      alert(tc('alert.sheetNoPorts', { name: sheet.name }));
      return;
    }

    const inPorts = inputComps.map((c, idx) => ({
      id: `p_in_${idx}`,
      name: c.label || `IN${idx}`,
      type: 'input' as const,
      targetCompId: c.id,
      targetPinId: c.outputs[0]?.id || `${c.id}_out`,
    }));

    const outPorts = outputComps.map((c, idx) => ({
      id: `p_out_${idx}`,
      name: c.label || `OUT${idx}`,
      type: 'output' as const,
      targetCompId: c.id,
      targetPinId: c.inputs[0]?.id || `${c.id}_in`,
    }));

    const subId = `sub_sheet_${sheet.id}`;
    const code = `SHT-${sheet.name.substring(0, 3).toUpperCase()}`;

    const subDef: CustomSubcircuit = {
      id: subId,
      name: sheet.name,
      chipCode: code,
      description: tc('subcircuit.sheetDesc', { name: sheet.name }),
      category: 'custom',
      color: '#4f46e5',
      width: 136,
      height: Math.max(76, (Math.max(inPorts.length, outPorts.length) + 1) * 22),
      ports: withPortWidths([...inPorts, ...outPorts], sheet.components, sheet.wires),
      components: sheet.components,
      wires: sheet.wires,
      createdAt: Date.now(),
    };

    saveCustomSubcircuit(subDef);

    const spot = findFreeSpot(updatePinPositions(createSubcircuitInstance(subDef, 0, 0, sheet.name)));
    const instance = updatePinPositions(createSubcircuitInstance(subDef, spot.x, spot.y, sheet.name));

    recordHistory();
    commitCircuit([...components, instance], wires);
    setSelectedCompIds([instance.id]);
    showToast(tc('toast.sheetIcAdded', { name: sheet.name }));
  };


  // Resolves wire start point snapped to 10px grid
  const getWireStartPt = (wire: CircuitWire): WirePoint => {
    if (wire.startPoint) return snapPt10(wire.startPoint);
    if (wire.branchPoint) return snapPt10(wire.branchPoint);
    if (wire.fromPinId) {
      const fromPin = findPinById(wire.fromPinId);
      if (fromPin) return snapPt10({ x: fromPin.x, y: fromPin.y });
    }
    return { x: 0, y: 0 };
  };

  // Resolves wire end point snapped to 10px grid
  const getWireEndPt = (wire: CircuitWire, startPt: WirePoint): WirePoint => {
    if (wire.endPoint) return snapPt10(wire.endPoint);
    if (wire.toPinId) {
      const toPin = findPinById(wire.toPinId);
      if (toPin) return snapPt10({ x: toPin.x, y: toPin.y });
    }
    return startPt;
  };

  const getClosestPointOnOrthogonalWire = (
    p1: { x: number; y: number },
    p2: { x: number; y: number },
    click: { x: number; y: number },
    elbowX?: number,
    waypoints?: { x: number; y: number }[]
  ): WirePoint => {
    const dummyWire: CircuitWire = {
      id: 'dummy',
      fromCompId: '',
      fromPinId: '',
      toCompId: '',
      toPinId: '',
      value: 0,
      elbowX,
      waypoints,
    };
    return getClosestPointOnWire(dummyWire, p1, p2, click);
  };

  // Wiring tool mouse release: creates 1 or 2 atomic orthogonal segments (or shortens an existing wire),
  // then runs repairWires() (merge collinear + split at T-junctions) and simulates the circuit.
  const finishWireAtPoint = (point: { x: number; y: number }) => {
    if (!wiringFrom) return;

    const startPt = snapPt10({ x: wiringFrom.x, y: wiringFrom.y });
    const endPt = snapPt10(point);

    if (startPt.x === endPt.x && startPt.y === endPt.y) {
      setWiringFrom(null);
      return;
    }

    recordHistory();

    setWires((prev) => {
      // 1. Check computeWireShortening first (dragging an existing wire endpoint inward along itself)
      const shorten = computeWireShortening(prev, startPt, endPt, getWireStartPt, getWireEndPt);
      let candidateWires: CircuitWire[];

      if (shorten) {
        if (shorten.remove) {
          candidateWires = prev.filter((w) => w.id !== shorten.targetWire.id);
        } else {
          candidateWires = prev.map((w) =>
            w.id === shorten.targetWire.id
              ? {
                  ...w,
                  startPoint: shorten.newStart,
                  endPoint: shorten.newEnd,
                  waypoints: undefined,
                }
              : w
          );
        }
      } else {
        // 2. Otherwise compute the 1 or 2 orthogonal segments from the direction-locked L-bend
        const dir = computeWireDirection(startPt, endPt, wiringFrom.direction || DIR_NONE);
        const segs = getWiringToolSegments(startPt, endPt, dir, components, prev);
        if (segs.length === 0) return prev;

        const addedWires: CircuitWire[] = segs.map((seg, idx) => ({
          id: `wire_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 7)}`,
          fromCompId: '',
          fromPinId: `loc_${seg.e0.x}_${seg.e0.y}`,
          toCompId: '',
          toPinId: `loc_${seg.e1.x}_${seg.e1.y}`,
          value: 0,
          startPoint: seg.e0,
          endPoint: seg.e1,
        }));
        candidateWires = [...prev, ...addedWires];
      }

      const repaired = repairWires(candidateWires, components, KEEP_PIN_WIRES);
      const sim = runSim(components, repaired);
      setComponents(sim.components);
      return sim.wires;
    });

    suppressPinClickRef.current = true;
    setWiringFrom(null);
  };

  // Connect active wiring to a component pin using the unified segment + repairWires architecture
  const connectToPin = (_comp: CircuitComponentInstance, pin: CircuitPin) => {
    if (!wiringFrom) return;
    finishWireAtPoint({ x: pin.x, y: pin.y });
  };

  // Click on pin: start or finish connection
  const handlePinClick = (
    e: React.MouseEvent,
    comp: CircuitComponentInstance,
    pin: CircuitPin
  ) => {
    e.stopPropagation();

    // The mouseup of this same gesture already finished a wire on this pin
    if (suppressPinClickRef.current) {
      suppressPinClickRef.current = false;
      return;
    }

    if (!wiringFrom) {
      const snappedPin = snapPt10({ x: pin.x, y: pin.y });
      wiringStartTimeRef.current = Date.now();
      setWiringFrom({
        compId: comp.id,
        pinId: pin.id,
        pinType: pin.type,
        x: snappedPin.x,
        y: snappedPin.y,
        direction: DIR_NONE,
        hasDragged: false,
      });
      setSelectedCompIds([]);
      setSelectedWireIds([]);
      return;
    }

    if (wiringFrom.pinId === pin.id && !wiringFrom.hasDragged) {
      return;
    }

    connectToPin(comp, pin);
  };

  // Mouse up on pin: allows drag-and-drop wiring directly onto a pin
  const handlePinMouseUp = (
    e: React.MouseEvent,
    comp: CircuitComponentInstance,
    pin: CircuitPin
  ) => {
    e.stopPropagation();
    if (wiringFrom) {
      const startPt = snapPt10({ x: wiringFrom.x, y: wiringFrom.y });
      const endPt = snapPt10({ x: pin.x, y: pin.y });
      if (startPt.x !== endPt.x || startPt.y !== endPt.y) {
        connectToPin(comp, pin);
      }
    }
  };

  // Add component from catalog to canvas
  // Free spot for a new part (given as an instance placed at 0,0). A part dropped onto another part or a
  // wire would share pin locations with it and silently short those nets.
  // - with `prefer`: the nearest free spot around that point (drag & drop keeps the user's spot if free)
  // - without: the first free spot in the visible canvas, scanning from its top-left corner
  const findFreeSpot = (probe: CircuitComponentInstance, prefer?: { x: number; y: number }) => {
    const compBox = (c: CircuitComponentInstance) => {
      const { width: w, height: h } = getComponentSize(c);
      const quarterTurn = c.rotation === 90 || c.rotation === 270;
      const cx = c.x + w / 2;
      const cy = c.y + h / 2;
      const hw = (quarterTurn ? h : w) / 2;
      const hh = (quarterTurn ? w : h) / 2;
      return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
    };
    const occupied = components.map(compBox);
    const wireBoxes = wires
      .filter((w) => w.startPoint && w.endPoint)
      .map((w) => ({
        x0: Math.min(w.startPoint!.x, w.endPoint!.x),
        y0: Math.min(w.startPoint!.y, w.endPoint!.y),
        x1: Math.max(w.startPoint!.x, w.endPoint!.x),
        y1: Math.max(w.startPoint!.y, w.endPoint!.y),
      }));
    const size = compBox({ ...probe, x: 0, y: 0 });
    const margin = prefer ? 10 : 30;
    const isFree = (x: number, y: number) => {
      const b = { x0: x + size.x0 - margin, y0: y + size.y0 - margin, x1: x + size.x1 + margin, y1: y + size.y1 + margin };
      const hits = (o: { x0: number; y0: number; x1: number; y1: number }) =>
        o.x0 <= b.x1 && o.x1 >= b.x0 && o.y0 <= b.y1 && o.y1 >= b.y0;
      return x + size.x0 >= 10 && y + size.y0 >= 10 && !occupied.some(hits) && !wireBoxes.some(hits);
    };

    if (prefer) {
      const px = snapTo10(prefer.x);
      const py = snapTo10(prefer.y);
      if (isFree(px, py)) return { x: px, y: py };
      for (let r = 10; r <= 300; r += 10) {
        for (let dx = -r; dx <= r; dx += 10) {
          for (const dy of [-r, r]) {
            if (isFree(px + dx, py + dy)) return { x: px + dx, y: py + dy };
            if (isFree(px + dy, py + dx)) return { x: px + dy, y: py + dx };
          }
        }
      }
      return { x: Math.max(10, px), y: Math.max(10, py) };
    }

    const viewW = (svgRef.current?.clientWidth || 900) / zoom;
    const viewH = (svgRef.current?.clientHeight || 560) / zoom;
    const viewX0 = snapTo10(Math.max(10, -panOffset.x / zoom + 40));
    const viewY0 = snapTo10(Math.max(10, -panOffset.y / zoom + 40));
    for (let y = viewY0; y < viewY0 + Math.max(200, viewH - size.y1 - 40); y += 20) {
      for (let x = viewX0; x < viewX0 + Math.max(200, viewW - size.x1 - 40); x += 20) {
        if (isFree(x, y)) return { x, y };
      }
    }
    // The view is full: just below everything on the sheet
    return {
      x: viewX0,
      y: snapTo10(Math.max(viewY0, ...occupied.map((o) => o.y1 + 40), ...wireBoxes.map((o) => o.y1 + 40))),
    };
  };

  const handleAddComponent = (type: ComponentType, setup?: (c: CircuitComponentInstance) => CircuitComponentInstance) => {
    recordHistory();
    const make = (x: number, y: number) => {
      const c = updatePinPositions(createComponentInstance(type, x, y));
      return setup ? updatePinPositions(setup(c)) : c;
    };
    const spot = findFreeSpot(make(0, 0));
    const newComp = make(spot.x, spot.y);
    commitCircuit([...components, newComp], wires);
    setSelectedCompId(newComp.id);
    setSelectedWireId(null);
  };

  // Delete selected components or wires
  const handleDeleteSelected = useCallback(() => {
    if (selectedCompIds.length > 0 || selectedWireIds.length > 0) {
      recordHistory();
      const compIdsToDelete = new Set(selectedCompIds);
      const wireIdsToDelete = new Set(selectedWireIds);

      const remainingComps = components.filter((c) => !compIdsToDelete.has(c.id));
      const remainingWires = wires.filter((w) => !wireIdsToDelete.has(w.id));

      const repaired = repairWires(remainingWires, remainingComps, KEEP_PIN_WIRES);
      const sim = runSim(remainingComps, repaired);
      setComponents(sim.components);
      setWires(sim.wires);
      setSelectedCompIds([]);
      setSelectedWireIds([]);
    }
  }, [selectedCompIds, selectedWireIds, recordHistory, components, wires]);

  // Rotate selected components 90 degrees clockwise while strictly preserving connected wires
  const handleRotateSelected = useCallback(() => {
    if (selectedCompIds.length === 0) return;
    recordHistory();

    const rotatedComps = components.map((c) => {
      if (selectedCompIds.includes(c.id)) {
        const nextRot = (((c.rotation || 0) + 90) % 360) as 0 | 90 | 180 | 270;
        return updatePinPositions({ ...c, rotation: nextRot });
      }
      return c;
    });

    // Every pin keeps its id; wire chains ending on a rotated pin are re-routed to its new location
    const pinRemap = new Map<string, string | null>();
    for (const c of components) {
      if (!selectedCompIds.includes(c.id)) continue;
      for (const p of [...c.inputs, ...c.outputs]) {
        const sp = snapPt10(p);
        pinRemap.set(`${sp.x},${sp.y}`, p.id);
      }
    }

    const rerouted = rerouteWiresToRemappedPins(wires, components, rotatedComps, pinRemap, KEEP_PIN_WIRES);
    const sim = runSim(rotatedComps, rerouted);
    setComponents(sim.components);
    setWires(sim.wires);
  }, [selectedCompIds, recordHistory, components, wires]);

  // Duplicate selected components and any interconnecting wires
  // In-app clipboard (Ctrl+C / Ctrl+X): parts plus their internal wiring, usable on any sheet
  const clipboardRef = useRef<{ comps: CircuitComponentInstance[]; wires: CircuitWire[] } | null>(null);

  // The selected parts together with ALL their internal wiring (every wire cluster that only touches
  // selected parts, whatever its number of segments)
  const getSelectionWithWiring = () => {
    const canonical = repairWires(wires, components);
    return {
      canonical,
      comps: components.filter((c) => selectedCompIds.includes(c.id)),
      internalWires: getInternalWires(canonical, components, selectedCompIds),
    };
  };

  const handleDuplicateSelected = useCallback(() => {
    if (selectedCompIds.length === 0) return;
    recordHistory();
    const { canonical, comps, internalWires } = getSelectionWithWiring();
    placeCopy(comps, internalWires, canonical, { labelSuffix: ' (Kopya)', allowSamePlace: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompIds, components, wires, recordHistory]);

  const handleCopySelected = useCallback(() => {
    if (selectedCompIds.length === 0) return false;
    const { comps, internalWires } = getSelectionWithWiring();
    clipboardRef.current = JSON.parse(JSON.stringify({ comps, wires: internalWires }));
    showToast(tc('toast.copied', { parts: comps.length }));
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompIds, components, wires, showToast]);

  const handlePasteClipboard = useCallback(() => {
    const clip = clipboardRef.current;
    if (!clip || clip.comps.length === 0) return false;
    recordHistory();
    // Pasting on another (or emptied) sheet keeps the original position when it is free
    placeCopy(clip.comps, clip.wires, repairWires(wires, components), { labelSuffix: '', allowSamePlace: true });
    return true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [components, wires, recordHistory]);

  // Drop a copy of these parts + internal wires on free space (never on the original, so pins and
  // wires cannot short), with fresh ids, and select it
  const placeCopy = (
    selComps: CircuitComponentInstance[],
    internalWires: CircuitWire[],
    canonical: CircuitWire[],
    opts: { labelSuffix: string; allowSamePlace: boolean }
  ) => {

    type Box = { x0: number; y0: number; x1: number; y1: number };
    const compBox = (c: CircuitComponentInstance): Box => {
      const { width: w, height: h } = getComponentSize(c);
      const q = c.rotation === 90 || c.rotation === 270;
      const cx = c.x + w / 2;
      const cy = c.y + h / 2;
      const hw = (q ? h : w) / 2;
      const hh = (q ? w : h) / 2;
      return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh };
    };
    const segBox = (w: CircuitWire): Box => ({
      x0: Math.min(w.startPoint!.x, w.endPoint!.x),
      y0: Math.min(w.startPoint!.y, w.endPoint!.y),
      x1: Math.max(w.startPoint!.x, w.endPoint!.x),
      y1: Math.max(w.startPoint!.y, w.endPoint!.y),
    });
    const groupBoxes = [...selComps.map(compBox), ...internalWires.map(segBox)];
    const sel = {
      x0: Math.min(...groupBoxes.map((b) => b.x0)),
      y0: Math.min(...groupBoxes.map((b) => b.y0)),
      x1: Math.max(...groupBoxes.map((b) => b.x1)),
      y1: Math.max(...groupBoxes.map((b) => b.y1)),
    };
    const obstacles = [...components.map(compBox), ...canonical.filter((w) => w.startPoint && w.endPoint).map(segBox)];
    const GAP = 30;
    const isFree = (dx: number, dy: number) =>
      groupBoxes.every((b) =>
        obstacles.every(
          (o) => o.x1 < b.x0 + dx - GAP || o.x0 > b.x1 + dx + GAP || o.y1 < b.y0 + dy - GAP || o.y0 > b.y1 + dy + GAP
        )
      );
    const stepX = snapTo10(sel.x1 - sel.x0 + 40);
    const stepY = snapTo10(sel.y1 - sel.y0 + 40);
    let offset = { dx: 0, dy: stepY };
    search: for (let k = opts.allowSamePlace ? 0 : 1; k <= 12; k++) {
      for (const cand of [
        { dx: 0, dy: k * stepY },
        { dx: k * stepX, dy: 0 },
        { dx: k * stepX, dy: k * stepY },
      ]) {
        if (isFree(cand.dx, cand.dy)) {
          offset = cand;
          break search;
        }
      }
    }

    const stamp = Date.now();
    const pinIdMap = new Map<string, string>();
    const rawNewComps: CircuitComponentInstance[] = selComps.map((c, idx) => {
      const newId = `comp_${c.type}_${stamp}_${idx}_${Math.random().toString(36).substring(2, 6)}`;
      const clonePin = (pin: CircuitPin) => {
        const newPinId = pin.id.startsWith(`${c.id}_`) ? `${newId}${pin.id.slice(c.id.length)}` : `${newId}_${pin.id}`;
        pinIdMap.set(pin.id, newPinId);
        return { ...pin, id: newPinId };
      };
      return updatePinPositions({
        ...c,
        id: newId,
        label: c.label ? `${c.label}${opts.labelSuffix}` : c.label,
        state: { ...c.state },
        x: c.x + offset.dx,
        y: c.y + offset.dy,
        inputs: c.inputs.map(clonePin),
        outputs: c.outputs.map(clonePin),
      });
    });
    // a registry part may need new unique ids of its own (a SoC bus id); ids still free on the canvas (after a cut)
    // are kept, and pasted parts naming a renewed id follow it
    const newComps = copyParts(rawNewComps, components);
    const newWires: CircuitWire[] = internalWires.map((w, idx) => {
      const a = { x: w.startPoint!.x + offset.dx, y: w.startPoint!.y + offset.dy };
      const b = { x: w.endPoint!.x + offset.dx, y: w.endPoint!.y + offset.dy };
      return {
        ...w,
        id: `wire_${stamp}_${idx}`,
        fromCompId: '',
        fromPinId: pinIdMap.get(w.fromPinId) || `loc_${a.x}_${a.y}`,
        toCompId: '',
        toPinId: pinIdMap.get(w.toPinId) || `loc_${b.x}_${b.y}`,
        startPoint: a,
        endPoint: b,
        value: 0,
      };
    });

    const sim = commitCircuit([...components, ...newComps], [...canonical, ...newWires]);
    setSelectedCompIds(newComps.map((c) => c.id));
    const newWireIds = new Set(newWires.map((w) => w.id));
    setSelectedWireIds(sim.wires.filter((w) => newWireIds.has(w.id)).map((w) => w.id));
  };

  // Text: its label is the (multi-line) text it shows, edited in the attribute panel's text box, which keeps the text's
  // anchor where it is; the one-line rename dialog would move the text and flatten its lines
  const focusTextBox = useCallback(() => {
    setAttrPanelCollapsed(false);
    setTimeout(() => {
      const box = document.getElementById('attr-textText') as HTMLTextAreaElement | null;
      box?.focus();
      box?.select();
    }, 50);
  }, []);

  // Open Rename Modal
  const handleOpenRename = useCallback(() => {
    if (!selectedCompId) return;
    const comp = components.find((c) => c.id === selectedCompId);
    if (!comp) return;
    if (comp.type === 'textLabel') {
      focusTextBox();
      return;
    }
    setRenameModalCompId(selectedCompId);
    setRenameInputVal(comp.label || '');
    setRenameLabelPos(comp.state.labelPos || 'bottom');
  }, [selectedCompId, components, focusTextBox]);

  // Double-click component handler: drill down to subcircuit sheet or open rename modal
  const handleComponentDoubleClick = useCallback(
    (e: React.MouseEvent, comp: CircuitComponentInstance) => {
      e.stopPropagation();
      if (comp.type === 'subcircuit') {
        const targetSheet = sheets.find(
          (s) =>
            s.id === comp.state.subcircuitId ||
            s.name.toLowerCase() === (comp.label || '').toLowerCase() ||
            s.name.toLowerCase() === (comp.state.subcircuitName || '').toLowerCase()
        );
        if (targetSheet) {
          handleSwitchSheet(targetSheet.id);
          showToast(tc('toast.switchedToSheet', { name: targetSheet.name }));
          return;
        }

        // If sheet doesn't exist yet in project tabs, load internal circuit from library!
        const subDef = comp.state.subcircuitId ? getSubcircuitDefinition(comp.state.subcircuitId) : null;
        if (subDef) {
          // An IC saved by an older version may hold parts that no longer exist (16x16 RGB matrix): leave them out
          const parts = subDef.components.filter(isKnownPart);
          const dropped = subDef.components.length - parts.length;
          const newSheet: CircuitSheet = {
            id: subDef.id,
            name: subDef.name,
            components: parts.map(updatePinPositions),
            wires: dropped > 0 ? repairWires(subDef.wires, parts) : subDef.wires,
          };
          setSheets((prev) => [...prev, newSheet]);
          handleSwitchSheet(newSheet.id, newSheet);
          showToast(tc('toast.enteredIc', { name: subDef.name, code: subDef.chipCode || 'IC' }) + (dropped > 0 ? tc('toast.enteredIcDropped', { dropped }) : ''));
          return;
        }
      }
      // A registry part with a window of its own (a PLA's program): double-click opens it
      if (getPart(comp.type)?.dialog) {
        setPartDialogCompId(comp.id);
        return;
      }
      // Image: double-click chooses its picture (it has no label)
      if (comp.type === 'image') {
        openImagePicker([comp.id]);
        return;
      }
      // Text: double-click opens the attribute panel on its text box
      if (comp.type === 'textLabel') {
        focusTextBox();
        return;
      }
      // Telnet: double-click opens its terminal window (the label stays editable in the attribute panel)
      if (comp.type === 'telnet') {
        openTerminalWindow(comp.id);
        return;
      }
      // UART / Terminal: double-click opens the serial terminal window
      if (comp.type === 'terminal' || comp.type === 'uart') {
        openSerialTerminalWindow(comp.id);
        return;
      }
      // Interactive canvas controls should NOT open the rename modal on rapid double-click
      if (getPart(comp.type)?.clickControl) {
        return;
      }
      setRenameModalCompId(comp.id);
      setRenameInputVal(comp.label || '');
      setRenameLabelPos(comp.state.labelPos || 'bottom');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sheets, handleSwitchSheet, showToast, openTerminalWindow, focusTextBox]
  );

  // Save Renamed Label & Position
  const handleSaveRename = () => {
    if (!renameModalCompId) return;
    recordHistory();
    setComponents((prev) =>
      prev.map((c) =>
        c.id === renameModalCompId
          ? {
              ...c,
              // a part whose label is fixed (its HDL name) keeps it, as in the attribute panel
              label: partFixedLabel(c.type) !== undefined ? c.label : renameInputVal.trim(),
              state: { ...c.state, labelPos: renameLabelPos },
            }
          : c
      )
    );
    setRenameModalCompId(null);
  };

  // Live K-Map minimal SOP calculation for the Truth Table synthesis tab
  const liveSolvedKMap = useMemo(() => {
    try {
      return solveKMap(synthTruthValues, synthVarsCount);
    } catch {
      return null;
    }
  }, [synthTruthValues, synthVarsCount]);

  // Run Boolean Logic Synthesizer: parses user expression / truth table and generates layout on canvas
  const handleRunSynthesizer = () => {
    try {
      setSynthError(null);
      let exprToBuild = synthExprInput;
      if (synthMode === 'truthTable') {
        const solved = liveSolvedKMap?.simplifiedSOP;
        if (!solved || solved === '0' || solved === '1') {
          if (solved === '0') throw new Error(tc('synth.always0'));
          if (solved === '1') throw new Error(tc('synth.always1'));
          throw new Error(tc('synth.needOne'));
        }
        exprToBuild = solved;
      }

      const startX = synthPlacement === 'append' && components.length > 0 ? snapTo10(getCircuitRightEdge() + 100) : 80;
      const startY = 80;

      const result = synthesizeCircuitFromBooleanExpression(exprToBuild, {
        gateType: synthGateType,
        offsetX: startX,
        offsetY: startY,
      });

      recordHistory();
      if (synthPlacement === 'append') {
        commitCircuit([...components, ...result.components], [...wires, ...result.wires]);
      } else {
        commitCircuit(result.components, result.wires);
        setPanOffset({ x: 0, y: 0 });
        setZoom(1);
      }
      setSelectedCompIds([]);
      setSelectedWireIds([]);
      setWiringFrom(null);
      setShowSynthesizer(false);
      showToast(tc('toast.synthDone'));
    } catch (err: unknown) {
      setSynthError(err instanceof Error ? err.message : tc('synth.parseFailed'));
    }
  };

  // Add custom subcircuit from library to canvas
  const handleAddSubcircuit = (subDef: CustomSubcircuit) => {
    recordHistory();
    const spot = findFreeSpot(updatePinPositions(createSubcircuitInstance(subDef, 0, 0)));
    const newComp = updatePinPositions(createSubcircuitInstance(subDef, spot.x, spot.y));
    commitCircuit([...components, newComp], wires);
    setSelectedCompId(newComp.id);
    setSelectedWireId(null);
    showToast(tc('toast.icAdded', { name: subDef.name, code: subDef.chipCode || 'IC' }));
  };

  // v6: the generated ICs into the library, the top IC onto the sheet (in place of the HDL part, beside it, or free)
  const handlePlaceGates = (p: GatesPlaceRequest) => {
    saveCustomSubcircuits(p.save);
    // The ICs an earlier run from this source left behind go (origin.ts staleICs): in use means on a sheet, on the
    // active one as it is now and after the placement, or in an undo / redo step (undo then still finds the IC)
    const dropStale = (placed: readonly CircuitComponentInstance[]) => {
      const source = p.top.origin?.source;
      if (!source) return;
      const inUse = new Set<string>();
      const scan = (list: readonly CircuitComponentInstance[]) => {
        for (const c of list) if (c.state.subcircuitId) inUse.add(c.state.subcircuitId);
      };
      for (const sh of sheets) {
        inUse.add(sh.id);
        if (sh.id !== activeSheetId) scan(sh.components);
      }
      scan(components);
      scan(placed);
      for (const snap of [...historyStack, ...redoStack]) scan(snap.components);
      deleteCustomSubcircuits(staleICs(p.save, source, getAllSubcircuits(), inUse));
    };
    if (p.mode === 'library') {
      dropStale(components);
      setCustomSubcircuits(getAllSubcircuits());
      // nothing placed: the circuit runs again with the new definitions under the old ids
      commitCircuit(components, wires);
      setGatesRequest(null);
      showToast(hdlGatesText('updated', { name: p.top.name, ics: p.ics }), 5000);
      return;
    }
    const part = p.compId ? components.find((c) => c.id === p.compId) : undefined;
    // (the HDL part gone meanwhile, e.g. deleted or another sheet open: the IC goes on a free spot)
    const mode = part ? p.mode : 'free';
    const probe = probeInstance(p.top);
    const at = mode === 'replace' ? undefined : findFreeSpot(probe, mode === 'beside' && part ? besidePoint(part) : undefined);
    const r = placeGates({ components, wires, top: p.top, onePort: p.onePort, zeroPort: p.zeroPort, dataPorts: p.dataPorts, mode, partId: part?.id, at });
    dropStale(r.components);
    setCustomSubcircuits(getAllSubcircuits());
    recordHistory();
    commitCircuit(r.components, r.wires);
    setSelectedCompIds([]);
    setSelectedWireIds([]);
    setSelectedCompId(r.icId);
    setSelectedWireId(null);
    setWiringFrom(null);
    setGatesRequest(null);
    showToast(p.copies ? hdlGatesText('placedCopies', { name: p.top.name, ics: p.ics, copies: p.copies }) : hdlGatesText('placed', { name: p.top.name, ics: p.ics }), 5000);
  };

  // Delete custom subcircuit from library
  const handleDeleteSubcircuit = (subId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    deleteCustomSubcircuit(subId);
    setCustomSubcircuits(getAllSubcircuits());
    showToast(tc('toast.icDeleted'));
  };

  // Save selection / canvas as Custom Subcircuit into component library
  const handleSaveSubcircuitToLibrary = () => {
    const targetComps = packagingTarget;

    if (targetComps.length === 0) return;

    const newSub = packageSelectionIntoSubcircuit(
      subcircuitName,
      subcircuitName,
      subcircuitDesc,
      targetComps,
      repairWires(wires, components),
      components
    );

    setCustomSubcircuits(getAllSubcircuits());
    setActiveCategory('custom');
    setShowSubcircuitModal(false);
    showToast(tc('toast.icSaved', { name: newSub.name, chipCode: newSub.chipCode ?? '' }));
  };

  // Chronogram: the loggable signals (one group of rows per part) and their current values, built in one pass so
  // the signal list and the recorded values always agree. Order and time source as the log model's.
  // While the panel is closed nothing records, so the probe is kept as it was (a running clock makes new parts every
  // batch, and building the probe cost about half a millisecond of each); opening the panel builds it anew
  const chronoProbeKept = useRef<ChronoProbe | null>(null);
  const chronoProbe = useMemo((): ChronoProbe => {
    if (!showWaveform && chronoProbeKept.current) return chronoProbeKept.current;
    type Row = Omit<ChronoSignal, 'color'> & { value: WaveformValue; color?: string };
    const groups: { id: string; x: number; y: number; input: boolean; clock: boolean; rows: Row[] }[] = [];
    const inputNames = getInputSignalNames(components);

    const partRows = (c: CircuitComponentInstance, name: string): Row[] => {
      const rows: Row[] = [];
      // Parts of the component registry give their own rows
      const own = getPart(c.type)?.chrono;
      if (own) rows.push(...own.rows(c, name));
      return rows;
    };
    // Button, Clock, input Pin and Random count as inputs
    const isInputPart = (c: CircuitComponentInstance, rows: Row[]) =>
      rows[0].kind === 'clock' || rows[0].kind === 'input' || !!getPart(c.type)?.chrono?.input;

    components.forEach((c) => {
      const rows = partRows(c, inputNames.get(c.id) || c.label || c.type);
      if (rows.length > 0) groups.push({ id: c.id, x: c.x, y: c.y, input: isInputPart(c, rows), clock: false, rows });
    });

    // Time source: the chosen clock, else (automatic) the first clock by location; no clock = step mode
    const clockGroups = groups.filter((g) => g.rows[0].kind === 'clock').sort((a, b) => a.x - b.x || a.y - b.y);
    const clocks = clockGroups.map((g) => ({ key: g.rows[0].key, name: g.rows[0].name.replace(/ \(CLK\)$/, '') }));
    const clockKey =
      chronoClockChoice === null
        ? null
        : clocks.find((c) => c.key === chronoClockChoice)?.key ?? clocks[0]?.key ?? null;
    groups.forEach((g) => (g.clock = g.rows[0].key === clockKey));

    const colors = ['#06b6d4', '#10b981', '#3b82f6', '#8b5cf6', '#f59e0b', '#ec4899', '#14b8a6', '#f43f5e'];
    let cIdx = 0;
    const allValues = new Map<string, WaveformValue>();
    const toSignals = (gs: typeof groups): ChronoSignal[] =>
      sortChronoGroups(gs).flatMap((g) =>
        g.rows.map(({ value, color, ...s }) => {
          allValues.set(s.key, value);
          return { ...s, color: color ?? colors[cIdx++ % colors.length] };
        })
      );
    const topLevel = toSignals(groups);

    // Parts inside subcircuit instances (a tree of components): keys `${instance}/${innerKey}`,
    // names `${instance}/${innerName}`; offered in the signal picker, never selected automatically
    const subNodes = (list: CircuitComponentInstance[], keyPrefix: string, namePrefix: string): ChronoTreeNode[] =>
      list.flatMap((c) => {
        const inner = c.state.subcircuitInternal?.components;
        if (!inner) return [];
        const label = c.label || c.state.subcircuitName || c.type;
        const kp = `${keyPrefix}${c.id}/`;
        const np = `${namePrefix}${label}/`;
        const gs: typeof groups = [];
        inner.forEach((ic) => {
          const rows = partRows(ic, ic.label || ic.type).map((r) => ({ ...r, key: kp + r.key, name: np + r.name }));
          if (rows.length > 0) gs.push({ id: ic.id, x: ic.x, y: ic.y, input: isInputPart(ic, rows), clock: false, rows });
        });
        return [{ id: kp.slice(0, -1), name: np.slice(0, -1), signals: toSignals(gs), children: subNodes(inner, kp, np) }];
      });
    const sheetName = sheets.find((s) => s.id === activeSheetId)?.name || tc('sheet.mainLower');
    const tree: ChronoTreeNode = { id: '', name: sheetName, signals: topLevel, children: subNodes(components, '', '') };

    // Every top-level value is recorded (a signal added later has a history); subcircuit values only while selected
    const selectedKeys = resolveChronoSelection(topLevel, chronoSelection);
    const values: Record<string, WaveformValue> = {};
    topLevel.forEach((s) => (values[s.key] = allValues.get(s.key)!));
    selectedKeys.forEach((k) => {
      if (allValues.has(k)) values[k] = allValues.get(k)!;
    });
    const signals = selectedChronoSignals(flattenChronoTree(tree), selectedKeys);
    return { topLevel, tree, signals, values, clocks, clockKey };
  }, [components, chronoClockChoice, chronoSelection, sheets, activeSheetId, showWaveform]);
  chronoProbeKept.current = chronoProbe;
  const chronoSignals = chronoProbe.signals;

  // Record on every change of the circuit while the panel is open (every propagation that changed a
  // value), also while the simulation is stopped (switch clicks, single steps)
  // (part delays: with the slices of the runs that made these parts, recorded once)
  useEffect(() => {
    if (!showWaveform || isWaveformPaused) return;
    const slices = chronoSlicesOf.get(components)?.slices;
    chronoSlicesOf.delete(components);
    setChronoLog((prev) => recordChrono(prev, chronoProbe.values, chronoProbe.clockKey, chronoLimit, slices));
    // components is read for its slices only; chronoProbe follows it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showWaveform, isWaveformPaused, chronoProbe, chronoLimit]);

  // Log file output: kept here, so closing the panel does not lose it
  const chronoLogFile = useChronoLogFile({
    samples: chronoLog.samples,
    signals: chronoSignals,
    radix: chronoRadix,
    clockKey: chronoProbe.clockKey,
    header: activeChrono?.fileHeader ?? true,
    fileBaseName: currentCircuitName.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
  });

  // Global Keyboard shortcuts: Delete, Backspace, Ctrl+Z, Ctrl+Y, Escape, Ctrl+D, R
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // A modal window (FPGA map, HDL, datasheets, ...) covers the canvas: its shortcuts must not change parts behind it
      if (canvasCoveredRef.current) return;
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT')) {
        return;
      }

      // Keyboard part: while one is selected, typed characters go into its buffer and the
      // canvas shortcuts on those keys (Delete, Backspace, R, + - 0 /, space, arrows) wait; Esc releases it as usual
      const kbdId = shortcutActionsRef.current.selectedKeyboard();
      if (kbdId && !e.altKey) {
        const poke = shortcutActionsRef.current.pokeKeyboard;
        const ctrl = e.ctrlKey || e.metaKey;
        const editKeys: Record<string, 'delete' | 'left' | 'right' | 'home' | 'end'> = { Delete: 'delete', ArrowLeft: 'left', ArrowRight: 'right', Home: 'home', End: 'end' };
        const edit = editKeys[e.key];
        if (edit && !ctrl) {
          e.preventDefault();
          poke(kbdId, (c) => keyboardKey(c, edit));
          return;
        }
        // the control characters the part takes: backspace, newline, form feed (also as Ctrl+H, Ctrl+J, Ctrl+L)
        const ctrlCodes: Record<string, number> = { h: 8, j: 10, l: 12 };
        let code: number | undefined;
        if (!ctrl && e.key === 'Enter') code = 10;
        else if (!ctrl && e.key === 'Backspace') code = 8;
        else if (ctrl && !e.shiftKey && ctrlCodes[e.key.toLowerCase()] !== undefined) code = ctrlCodes[e.key.toLowerCase()];
        else if (!ctrl && e.key.length === 1) code = e.key.charCodeAt(0);
        if (code !== undefined) {
          e.preventDefault();
          const ch = code;
          if (keyboardAccepts(ch)) poke(kbdId, (c) => keyboardType(c, String.fromCharCode(ch)));
          return;
        }
        if (!ctrl && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          return;
        }
        // Ctrl+V pastes text into the buffer (the paste event below), not copied parts
        if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'v') return;
      }

      // ASCII Keyboard direct typing when selected
      if (!e.ctrlKey && !e.metaKey && selectedCompIds.length === 1) {
        const selComp = components.find((c) => c.id === selectedCompIds[0]);
        if (selComp && selComp.type === 'asciiKeyboard') {
          if (e.key.length === 1 || e.key === 'Enter' || e.key === 'Backspace' || e.key === ' ') {
            e.preventDefault();
            const char = e.key === 'Enter' ? '\n' : e.key === 'Backspace' ? '\b' : e.key;
            const code = char.charCodeAt(0);
            recordHistory();
            setComponents((prev) => {
              const updated = prev.map((c) => {
                if (c.id === selComp.id) {
                  return {
                    ...c,
                    state: {
                      ...c.state,
                      asciiChar: char === '\n' ? '↵' : char === '\b' ? '⌫' : char === ' ' ? '␣' : char,
                      asciiCode: code,
                      strobe: true,
                    },
                  };
                }
                return c;
              });
              const sim = runInputSim(prev, updated, wires);
              setWires(sim.wires);
              return sim.components;
            });
            return;
          }
        }
      }

      // Ctrl+N / Ctrl+O / Ctrl+S: the File menu's New, Open and Save (a browser keeps Ctrl+N for itself); Ctrl+B folds
      // or unfolds the component library
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const fileAction = { n: 'newProject', o: 'openProject', s: 'saveProject', b: 'toggleToolbox' } as const;
        const action = fileAction[e.key.toLowerCase() as keyof typeof fileAction];
        // (the library is the desktop layout's: elsewhere Ctrl+B stays the browser's)
        if (action && (action !== 'toggleToolbox' || shortcutActionsRef.current.hasToolbox)) {
          e.preventDefault();
          shortcutActionsRef.current[action]();
          return;
        }
      }

      // Ctrl + Z (Undo)
      if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z') && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
        return;
      }

      // Ctrl + Y or Ctrl + Shift + Z (Redo)
      if (
        (e.ctrlKey || e.metaKey) &&
        (e.key === 'y' || e.key === 'Y' || (e.shiftKey && (e.key === 'z' || e.key === 'Z')))
      ) {
        e.preventDefault();
        handleRedo();
        return;
      }

      // Ctrl + C / Ctrl + X / Ctrl + V (in-app clipboard)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'c' || e.key === 'C')) {
        if (handleCopySelected()) e.preventDefault();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'x' || e.key === 'X')) {
        if (handleCopySelected()) {
          e.preventDefault();
          handleDeleteSelected();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === 'v' || e.key === 'V')) {
        // A picture on the system clipboard wins over copied parts; only the paste event can see it, so
        // the copied parts are pasted there, or here shortly after when the browser sends no paste event
        if (pendingPasteRef.current) clearTimeout(pendingPasteRef.current);
        pendingPasteRef.current = window.setTimeout(() => {
          pendingPasteRef.current = 0;
          shortcutActionsRef.current.pasteParts();
        }, 150);
        return;
      }

      // Ctrl + D (Duplicate)
      if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
        if (selectedCompIds.length > 0) {
          e.preventDefault();
          handleDuplicateSelected();
          return;
        }
      }

      // R key (Rotate 90 degrees)
      if ((e.key === 'r' || e.key === 'R') && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (selectedCompIds.length > 0) {
          e.preventDefault();
          handleRotateSelected();
          return;
        }
      }

      // Ctrl + K or '/' (Spotlight / Command Palette Quick Drop)
      if (((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) || e.key === '/') {
        e.preventDefault();
        setShowCommandPalette((prev) => !prev);
        setPaletteQuery('');
        setPaletteIndex(0);
        return;
      }

      // Space key: hold for pan mode, a short press toggles the simulation on key up
      if (e.code === 'Space') {
        e.preventDefault(); // no page scroll / button activation
        if (!isSpacePressedRef.current) {
          isSpacePressedRef.current = true;
          spaceUsedForPanRef.current = false;
        }
        return;
      }

      // F10: one simulation step
      if (e.key === 'F10') {
        e.preventDefault();
        shortcutActionsRef.current.step();
        return;
      }

      // + / - zoom, 0 resets the view (with Ctrl these stay the browser's own zoom)
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key === '+' || e.key === '=') {
          e.preventDefault();
          setZoom((z) => Math.min(2.5, Number((z + 0.1).toFixed(2))));
          return;
        }
        if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))));
          return;
        }
        if (e.key === '0') {
          e.preventDefault();
          shortcutActionsRef.current.resetView();
          return;
        }
      }

      // Delete or Backspace
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedAnnotationId) {
          e.preventDefault();
          handleDeleteAnnotation(selectedAnnotationId);
          return;
        }
        if (selectedCompIds.length > 0 || selectedWireIds.length > 0) {
          e.preventDefault();
          handleDeleteSelected();
        }
      }

      // Escape
      if (e.key === 'Escape') {
        if (wiringFrom) {
          setWiringFrom(null);
        }
        setSelectedCompIds([]);
        setSelectedWireIds([]);
        setSelectedAnnotationId(null);
        setShowCommandPalette(false);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        const wasPressed = isSpacePressedRef.current;
        isSpacePressedRef.current = false;
        setIsPanning(false);
        const activeEl = document.activeElement;
        const typing = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA');
        if (wasPressed && !spaceUsedForPanRef.current && !typing) setIsRunning((r) => !r);
      }
    };

    // Pasted text goes into a selected keyboard, newlines as 10, characters it does not take dropped; otherwise a
    // picture on the clipboard becomes an Image, else the copied parts are pasted
    const handlePaste = (e: ClipboardEvent) => {
      if (canvasCoveredRef.current) return;
      const activeEl = document.activeElement;
      if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT')) return;
      const kbdId = shortcutActionsRef.current.selectedKeyboard();
      const pending = pendingPasteRef.current !== 0;
      if (pending) {
        clearTimeout(pendingPasteRef.current);
        pendingPasteRef.current = 0;
      }
      if (!kbdId) {
        const item = Array.from(e.clipboardData?.items ?? []).find((it) => it.kind === 'file' && it.type.startsWith('image/'));
        const blob = item?.getAsFile();
        if (blob) {
          e.preventDefault();
          clipboardImageSource(blob)
            .then((r) => shortcutActionsRef.current.addPastedImage(r.src, r.width, r.height))
            .catch(() => {});
          return;
        }
        if (pending && shortcutActionsRef.current.pasteParts()) e.preventDefault();
        return;
      }
      e.preventDefault();
      const text = (e.clipboardData?.getData('text') ?? '').replace(/\r\n?/g, '\n');
      const chars = text
        .split('')
        .filter((ch) => keyboardAccepts(ch.charCodeAt(0)))
        .join('');
      if (chars) shortcutActionsRef.current.pokeKeyboard(kbdId, (c) => keyboardType(c, chars));
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('paste', handlePaste);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('paste', handlePaste);
    };
  }, [
    selectedCompIds,
    selectedWireIds,
    selectedAnnotationId,
    wiringFrom,
    handleUndo,
    handleRedo,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleCopySelected,
    handlePasteClipboard,
    handleRotateSelected,
  ]);

  // Global release for tactile pushbuttons (guarantees buttons never get stuck when mouse leaves window, drags, or opens modal)
  useEffect(() => {
    const handleGlobalRelease = (e: Event) => {
      // A drag released outside the canvas never reaches handleCanvasMouseUp: finish component / segment
      // drags as if released at that point, and drop a wire being drawn instead of leaving it armed
      // (otherwise the next click anywhere would silently finish it there).
      const insideCanvas = e.type === 'mouseup' && !!svgRef.current?.contains(e.target as Node);
      if (!insideCanvas) {
        if (wiringFromRef.current) {
          setWiringFrom(null);
        } else if (e.type === 'mouseup') {
          canvasMouseUpRef.current?.(e as unknown as React.MouseEvent);
        }
      }
      draggingWireJointRef.current = null;
      setDraggingWireJoint(null);
      setComponents((prev) => {
        // Parts held down while pressed (push buttons) are let go
        let released = false;
        const updated = prev.map((c) => {
          const next = getPart(c.type)?.release?.(c);
          if (!next) return c;
          released = true;
          return next;
        });
        if (!released) return prev;
        const sim = runInputSim(prev, updated, wires);
        setWires(sim.wires);
        return sim.components;
      });
    };

    window.addEventListener('mouseup', handleGlobalRelease);
    window.addEventListener('blur', handleGlobalRelease);
    return () => {
      window.removeEventListener('mouseup', handleGlobalRelease);
      window.removeEventListener('blur', handleGlobalRelease);
    };
  }, [wires]);

  // Load Preset. A preset whose ICs are too large to come with the app (the v6 samples) loads them first; a preset
  // chosen meanwhile wins, the late ICs are dropped. `opened` runs once the preset is on the canvas
  const presetLoadRef = useRef(0);
  const handleLoadPreset = (presetId: string, opened?: () => void) => {
    const preset = CIRCUIT_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    const token = ++presetLoadRef.current;
    if (!preset.loadSubcircuits) {
      openPreset(preset);
      opened?.();
      return;
    }
    showToast(tc('toast.presetIcsLoading'), 10000);
    preset.loadSubcircuits().then(
      (defs) => {
        if (token !== presetLoadRef.current) return;
        if (installPresetSubcircuits(defs) > 0) setCustomSubcircuits(getAllSubcircuits());
        openPreset(preset);
        opened?.();
        showToast(tc('toast.presetIcsLoaded', { count: defs.length }));
      },
      (err: unknown) => {
        if (token === presetLoadRef.current) showToast(tc('toast.presetIcsFailed', { message: err instanceof Error ? err.message : String(err) }), 6000);
      },
    );
  };
  const openPreset = (preset: CircuitPreset) => {
    const presetId = preset.id;
    recordHistory();
    setSelectedPresetId(presetId);
    setWiringFrom(null);
    setSelectedCompId(null);
    setSelectedWireId(null);
    setSelectedCompIds([]);
    setSelectedWireIds([]);
    // The ICs the preset's chips are made of join the library first (the processor template)
    if (installPresetSubcircuits(preset.subcircuits) > 0) setCustomSubcircuits(getAllSubcircuits());

    // A preset may name the timing it needs (video circuits run in fast mode on the compiled kernel): applied before
    // the first run, so that run already uses it
    if (preset.timing && preset.timing !== simSettingsRef.current.timing) applySimSettings({ ...simSettingsRef.current, timing: preset.timing });

    const refreshedComps = preset.components.map((c) =>
      updatePinPositions({ ...c, x: snapTo10(c.x), y: snapTo10(c.y) })
    );
    const repaired = repairWires(preset.wires, refreshedComps);
    const sim = runSim(refreshedComps, repaired);
    setComponents(sim.components);
    setWires(sim.wires);
    // (views kept for other sheets belonged to the circuit before)
    sheetViewsRef.current.clear();
    requestAnimationFrame(() => frameCircuit(sim.components));
    // The old circuit's notes would float over the preset (undo brings them back with the old circuit)
    setAnnotations([]);
    setSelectedAnnotationId(null);
    // A preset may open one part's own window with it (the Doom machine's, its display on)
    const dialogId = preset.openDialog;
    if (dialogId && sim.components.some((c) => c.id === dialogId && getPart(c.type)?.dialog)) setPartDialogCompId(dialogId);

    // If preset is music or graphics, set appropriate clock tempo & auto-run
    const clkComp = preset.components.find((c) => c.type === 'clock');
    if (preset.category === 'music_graphics' || presetId.includes('chiptune')) {
      const targetHz = clkComp?.state?.frequencyHz || 4;
      setClockHz(targetHz);
      setIsRunning(true);
      const toastKey =
        preset.id === 'rgb_matrix_gpu_painter'
          ? 'toast.gpuLoaded'
          : preset.id === 'graphics3d_shapes_demo'
            ? 'toast.graphics3dLoaded'
            : preset.id === 'tilesprite_seaside_demo'
              ? 'toast.tileSpriteLoaded'
              : preset.id.startsWith('vga_')
              ? 'toast.vgaLoaded'
              : presetId.includes('chiptune') || preset.components.some((c) => c.type === 'buzzer')
              ? 'toast.musicLoaded'
              : clkComp
              ? 'toast.exampleRunning'
              : 'toast.exampleLoaded'; // no clock (the dot matrix): no clock rate to name
      showToast(tc(toastKey, { targetHz }));
    }
  };

  // Clear Canvas
  const handleClearCanvas = () => {
    recordHistory();
    setComponents([]);
    setWires([]);
    setAnnotations([]);
    setSelectedAnnotationId(null);
    setWiringFrom(null);
    setSelectedCompIds([]);
    setSelectedWireIds([]);
    setRv32iBreakpoints(new Set());
    try {
      localStorage.removeItem('logic_workspace_autosave');
    } catch {}
  };

  // Render Realistic Electronic & ANSI Gate SVG Symbols
  const renderGateBody = (comp: CircuitComponentInstance) => {
    const isSelected = selectedCompIds.includes(comp.id);
    const strokeColor = isSelected
      ? (cadTheme === 'dark' ? '#38bdf8' : '#2563eb')
      : (cadTheme === 'dark' ? '#64748b' : '#334155');
    const strokeWidth = isSelected ? 2.5 : 1.8;
    const fillColor = isSelected
      ? (cadTheme === 'dark' ? '#1e3a8a' : '#eff6ff')
      : 'url(#gateGrad)';
    const gateTextClass = cadTheme === 'dark' ? 'fill-slate-100' : 'fill-slate-800';

    // Parts of the component registry (Aşama 6+)
    const part = getPart(comp.type);
    if (!part) return null;
    if (part.draw) return part.draw(comp, { cadTheme, isSelected, strokeColor, strokeWidth, fillColor, gateTextClass, components, clockHz, actions: stableCanvasActions });
    // No draw() yet: a plain box with the part's name
    const { width, height } = partSize(part, comp);
    return (
      <g filter="url(#gateShadow)">
        <rect x={0} y={0} width={width} height={height} rx={4} fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} />
        <text x={width / 2} y={height / 2 + 4} textAnchor="middle" className={`text-[10px] font-mono font-bold select-none ${gateTextClass}`}>
          {partName(part.id)}
        </text>
      </g>
    );
  };

  // The canvas SVG's patterns, filters and gradients: the same element while the grid and theme stay, so React skips
  // it on every render of a running clock
  const canvasDefs = useMemo(
    () => (
    <defs>
      {/* Canvas Background Grid */}
      <pattern id="gridPattern" width="20" height="20" patternUnits="userSpaceOnUse">
        {gridMode === 'lines' ? (
          <>
            {/* 10px minor grid lines for micro-alignment */}
            <path
              d="M 10 0 L 10 20 M 0 10 L 20 10"
              fill="none"
              stroke={cadTheme === 'dark' ? '#0d1322' : '#f1f5f9'}
              strokeWidth="0.6"
            />
            {/* 20px major squared notebook (kareli defter) lines */}
            <path
              d="M 20 0 L 0 0 0 20"
              fill="none"
              stroke={cadTheme === 'dark' ? '#1e293b' : '#cbd5e1'}
              strokeWidth="1"
            />
          </>
        ) : gridMode === 'dots' ? (
          <>
            {/* Dots placed strictly on square intersection corners */}
            <circle cx="0" cy="0" r="1.3" fill={cadTheme === 'dark' ? '#334155' : '#94a3b8'} />
            <circle cx="20" cy="0" r="1.3" fill={cadTheme === 'dark' ? '#334155' : '#94a3b8'} />
            <circle cx="0" cy="20" r="1.3" fill={cadTheme === 'dark' ? '#334155' : '#94a3b8'} />
            <circle cx="20" cy="20" r="1.3" fill={cadTheme === 'dark' ? '#334155' : '#94a3b8'} />
          </>
        ) : null}
      </pattern>

      {/* Component Drop Shadow */}
      <filter id="gateShadow" x="-15%" y="-15%" width="130%" height="130%">
        <feDropShadow dx="0" dy="2" stdDeviation="2.5" floodColor="#0f172a" floodOpacity={cadTheme === 'dark' ? 0.35 : 0.12} />
      </filter>

      {/* Logic Gate Gradient (clean acrylic white/slate in light mode, dark metallic slate in dark mode) */}
      <linearGradient id="gateGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={cadTheme === 'dark' ? '#1E293B' : '#ffffff'} />
        <stop offset="100%" stopColor={cadTheme === 'dark' ? '#0F172A' : '#f8fafc'} />
      </linearGradient>

      {/* Brushed Aluminum Faceplate */}
      <linearGradient id="metalPlate" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#f1f5f9" />
        <stop offset="50%" stopColor="#e2e8f0" />
        <stop offset="100%" stopColor="#cbd5e1" />
      </linearGradient>

      {/* Chrome Bat Lever */}
      <linearGradient id="metalLever" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#f8fafc" />
        <stop offset="35%" stopColor="#94a3b8" />
        <stop offset="70%" stopColor="#cbd5e1" />
        <stop offset="100%" stopColor="#475569" />
      </linearGradient>

      {/* Quartz Crystal Metallic Case */}
      <linearGradient id="crystalBody" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="30%" stopColor="#e2e8f0" />
        <stop offset="70%" stopColor="#cbd5e1" />
        <stop offset="100%" stopColor="#94a3b8" />
      </linearGradient>

      {/* DIP IC Molded Epoxy Body */}
      <linearGradient id="icBody" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#1e293b" />
        <stop offset="25%" stopColor="#0f172a" />
        <stop offset="85%" stopColor="#020617" />
        <stop offset="100%" stopColor="#0f172a" />
      </linearGradient>

      {/* DIP IC Tinned Silver Pins */}
      <linearGradient id="icPin" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#cbd5e1" />
        <stop offset="50%" stopColor="#f8fafc" />
        <stop offset="100%" stopColor="#94a3b8" />
      </linearGradient>

      {/* Off LED Dome Gradient (top-middle highlight for vertical stance) */}
      <radialGradient id="ledGradOff" cx="50%" cy="30%" r="70%">
        <stop offset="0%" stopColor="#f1f5f9" />
        <stop offset="60%" stopColor="#cbd5e1" />
        <stop offset="100%" stopColor="#94a3b8" />
      </radialGradient>

      {/* Green LED On Gradient & Glow Filter */}
      <radialGradient id="ledGradOnGreen" cx="50%" cy="30%" r="70%">
        <stop offset="0%" stopColor="#bbf7d0" />
        <stop offset="30%" stopColor="#4ade80" />
        <stop offset="75%" stopColor="#22c55e" />
        <stop offset="100%" stopColor="#15803d" />
      </radialGradient>
      <filter id="ledGlowGreen" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#22c55e" floodOpacity="0.8" />
      </filter>

      {/* Red LED On Gradient & Glow Filter */}
      <radialGradient id="ledGradOnRed" cx="50%" cy="30%" r="70%">
        <stop offset="0%" stopColor="#fecaca" />
        <stop offset="30%" stopColor="#f87171" />
        <stop offset="75%" stopColor="#ef4444" />
        <stop offset="100%" stopColor="#991b1b" />
      </radialGradient>
      <filter id="ledGlowRed" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#ef4444" floodOpacity="0.8" />
      </filter>

      {/* Blue LED On Gradient & Glow Filter */}
      <radialGradient id="ledGradOnBlue" cx="50%" cy="30%" r="70%">
        <stop offset="0%" stopColor="#bfdbfe" />
        <stop offset="30%" stopColor="#60a5fa" />
        <stop offset="75%" stopColor="#3b82f6" />
        <stop offset="100%" stopColor="#1d4ed8" />
      </radialGradient>
      <filter id="ledGlowBlue" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#3b82f6" floodOpacity="0.8" />
      </filter>

      {/* Yellow LED On Gradient & Glow Filter */}
      <radialGradient id="ledGradOnYellow" cx="50%" cy="30%" r="70%">
        <stop offset="0%" stopColor="#fef08a" />
        <stop offset="30%" stopColor="#facc15" />
        <stop offset="75%" stopColor="#eab308" />
        <stop offset="100%" stopColor="#a16207" />
      </radialGradient>
      <filter id="ledGlowYellow" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="0" stdDeviation="4" floodColor="#eab308" floodOpacity="0.8" />
      </filter>
    </defs>
    ),
    [gridMode, cadTheme]
  );

  // Pin tooltips: each text translated once per render and filled in per pin (a translation per pin cost a few
  // percent of each frame of a running clock in a large circuit)
  const pinTipFormats = {
    input: tc('overlay.pinInput', { name: '\u0001', value: '\u0002' }),
    output: tc('overlay.pinOutput', { name: '\u0001', value: '\u0002' }),
  };
  const pinTip = (kind: 'input' | 'output', pin: CircuitPin) =>
    pinTipFormats[kind].replace('\u0001', () => pin.name).replace('\u0002', () => String(pin.value));

  // One part on the canvas (its body, label, pins). Its handlers read this render's state and handlers through
  // partLatest, as a kept drawing (partDrawCache) outlives the render that made it
  const partLatest = useRef({ handleComponentMouseDown, handleComponentDoubleClick, handlePinClick, handlePinMouseUp, wiringFrom, selectedCompIds });
  partLatest.current = { handleComponentMouseDown, handleComponentDoubleClick, handlePinClick, handlePinMouseUp, wiringFrom, selectedCompIds };
  const partDrawCacheRef = useRef(new Map<string, { comp: CircuitComponentInstance; key: string; el: React.ReactNode; hidden?: React.ReactNode }>());
  // Each wire's kept SVG (see the wire list) and the handlers it reads at event time
  const wireDrawCacheRef = useRef(
    new Map<string, {
      geo: object; fromCompId: string; fromPinId: string; widths: string; conflict: boolean; labelled: boolean;
      language: string; el: React.ReactNode;
    }>()
  );
  const pinDrawCacheRef = useRef(new Map<string, { key: string; el: React.ReactNode }>());
  // Each wire's shape (end points and SVG path) and what it was made from
  const wireGeoCacheRef = useRef(
    new Map<string, {
      startPoint: CircuitWire['startPoint']; branchPoint: CircuitWire['branchPoint']; endPoint: CircuitWire['endPoint'];
      waypoints: CircuitWire['waypoints']; elbowX: CircuitWire['elbowX'];
      fx?: number; fy?: number; tx?: number; ty?: number; startPt: WirePoint; endPt: WirePoint; pathD: string;
    }>()
  );
  const wireLatest = useRef({ getCanvasCoords, finishWireAtPoint, wiringFrom });
  wireLatest.current = { getCanvasCoords, finishWireAtPoint, wiringFrom };
  // What a part's drawing shows besides the part itself; null: never kept (a Telnet draws its peers; the processor
  // cores and SoC parts draw from runtimes outside the circuit, which move on while the part object stays the same)
  const partDrawKeyOf = (comp: CircuitComponentInstance, isSelected: boolean): string | null =>
    comp.type === 'telnet' || comp.type === 'rv32im' || comp.type === 'nios2' || comp.type.startsWith('soc')
      ? null
      : `${isSelected ? 1 : 0}|${wiringFrom ? wiringFrom.pinId : ''}|${cadTheme}|${i18n.language}|${pinTipFormats.input}|${pinTipFormats.output}|${isClockPart(comp.type) ? clockHz : ''}`;
  // The visible canvas: a kept drawing of a part off view stays as it is (partCulling.ts)
  const partView: CanvasView = { panX: panOffset.x, panY: panOffset.y, zoom, width: canvasSize.width, height: canvasSize.height };
  const renderPart = (comp: CircuitComponentInstance, isSelected: boolean) => {

              const { width: compW, height: compH } = getComponentSize(comp);
              const smallPinDots = !!getPart(comp.type)?.smallPinDots;
              // A pin's drawing is kept while its place, look and tooltip stay the same (a part drawn anew because one
              // pin changed leaves its other pins alone); its handlers use only the part's and pin's ids and places
              const keepPin = (pin: CircuitPin, key: string, draw: () => React.ReactNode) => {
                const id = `${comp.id}\u0000${pin.id}`;
                const kept = pinDrawCacheRef.current.get(id);
                if (kept && kept.key === key) return kept.el;
                const el = draw();
                pinDrawCacheRef.current.set(id, { key, el });
                return el;
              };

              return (
                <g
                  key={comp.id}
                  data-comp-id={comp.id}
                  data-comp-type={comp.type}
                  transform={`translate(${comp.x}, ${comp.y})`}
                  onMouseDown={(e) => {
                    if (e.button === 2) {
                      e.stopPropagation();
                      return;
                    }
                    partLatest.current.handleComponentMouseDown(e, comp);
                  }}
                  onContextMenu={(e) => {
                    const ic = comp.type === 'subcircuit' && comp.state.subcircuitId;
                    if (!ic && !hasRoleEntries(comp)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setSelectedCompIds([comp.id]);
                    setSelectedWireIds([]);
                    if (ic) setIcMenu({ x: e.clientX, y: e.clientY, defId: comp.state.subcircuitId!, compId: comp.id });
                    else setRv32iRoleMenu({ x: e.clientX, y: e.clientY, compId: comp.id });
                  }}
                  onDoubleClick={(e) => partLatest.current.handleComponentDoubleClick(e, comp)}
                  onClick={(e) => {
                    e.stopPropagation();
                    // Shift-click is toggled once in handleComponentMouseDown; toggling again here undid it
                    if (!e.shiftKey) {
                      if (!partLatest.current.selectedCompIds.includes(comp.id)) {
                        setSelectedCompIds([comp.id]);
                        setSelectedWireIds([]);
                      }
                    }
                  }}
                  className="cursor-grab active:cursor-grabbing"
                >
                  {/* Selection Indicator Box */}
                  {isSelected && (
                    <rect
                      x={-6}
                      y={-6}
                      width={compW + 12}
                      height={compH + 12}
                      rx={14}
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth={1.5}
                      strokeDasharray="4,4"
                      transform={comp.rotation ? `rotate(${comp.rotation}, ${compW / 2}, ${compH / 2})` : undefined}
                      className="pointer-events-none"
                    />
                  )}

                  <DebugRoleBadge comp={comp} width={compW} />

                  {/* IC that oscillates inside: red frame */}
                  {comp.state.oscillating && (
                    <rect
                      x={-4}
                      y={-4}
                      width={compW + 8}
                      height={compH + 8}
                      rx={10}
                      fill="none"
                      stroke="#ef4444"
                      strokeWidth={2.5}
                      transform={comp.rotation ? `rotate(${comp.rotation}, ${compW / 2}, ${compH / 2})` : undefined}
                      className="pointer-events-none"
                    />
                  )}

                  {/* Component Shape Body with Rotation */}
                  <g transform={comp.rotation ? `rotate(${comp.rotation}, ${compW / 2}, ${compH / 2})` : undefined}>
                    {renderGateBody(comp)}
                  </g>

                  {/* Component Label Text with Alignment (Top, Bottom, Center, Hidden) */}
                  {/* (a part without a label of its own draws none: a Text's label is the text it draws itself) */}
                  {comp.label && comp.state.labelPos !== 'hidden' && !getPart(comp.type)?.noLabel && (
                    <text
                      x={compW / 2}
                      y={
                        comp.state.labelPos === 'top'
                          ? -10
                          : comp.state.labelPos === 'center'
                          ? compH / 2 + 4
                          : compH + 16
                      }
                      textAnchor="middle"
                      className="text-[10px] font-sans font-semibold fill-slate-500 select-none pointer-events-none"
                    >
                      {comp.label}
                    </text>
                  )}

                  {/* Input Pins */}
                  {comp.inputs.map((pin, pinIdx) => {
                    // A memory's bus input reads back its data pin on the same point: one pin is drawn there
                    if (RAM_TYPES.has(comp.type) && (plexerPinKey(comp, pin) === 'dio' || plexerPinKey(comp, pin) === 'dio1')) return null;
                    // A TTL in/out pin (7447 BI/RBO) is drawn once, by its output half
                    if (ttlChipOf(comp.type) && plexerPinKey(comp, pin).endsWith('in')) return null;
                    const isValidTarget = wiringFrom && wiringFrom.pinId !== pin.id;

                    // Clamped hit radius ensures neighboring pins (e.g. 10px apart on 5-input gates) never overlap
                    let minNeighborDist = 40;
                    for (let i = 0; i < comp.inputs.length; i++) {
                      if (i !== pinIdx) {
                        const dist = Math.hypot(comp.inputs[i].x - pin.x, comp.inputs[i].y - pin.y);
                        if (dist < minNeighborDist) minNeighborDist = dist;
                      }
                    }
                    const hitRadius = Math.max(5, Math.min(10, Math.floor((minNeighborDist - 1) / 2)));
                    const tip = pinTip('input', pin);
                    const pinKey = `${pin.x},${pin.y},${comp.x},${comp.y}|${pin.type}|${hitRadius}|${isValidTarget ? 1 : 0}|${smallPinDots ? 1 : 0}|${pinDotFill(pin.value)}|${tip}`;

                    return keepPin(pin, pinKey, () => (
                      <g
                        key={pin.id}
                        transform={`translate(${pin.x - comp.x}, ${pin.y - comp.y})`}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          suppressPinClickRef.current = false;
                          if (!partLatest.current.wiringFrom && e.button === 0) {
                            const snappedPin = snapPt10({ x: pin.x, y: pin.y });
                            wiringStartTimeRef.current = Date.now();
                            setWiringFrom({
                              compId: comp.id,
                              pinId: pin.id,
                              pinType: pin.type,
                              x: snappedPin.x,
                              y: snappedPin.y,
                              direction: DIR_NONE,
                              hasDragged: false,
                            });
                            setSelectedCompIds([]);
                            setSelectedWireIds([]);
                          }
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          partLatest.current.handlePinClick(e, comp, pin);
                        }}
                        onMouseUp={(e) => {
                          e.stopPropagation();
                          partLatest.current.handlePinMouseUp(e, comp, pin);
                        }}
                        className="cursor-pointer group"
                      >
                        {/* Clamped hit target preventing overlap with adjacent pins */}
                        <circle cx={0} cy={0} r={hitRadius} fill="transparent" pointerEvents="all" />
                        {/* Valid target indicator ring while wiring */}
                        {isValidTarget && (
                          <circle
                            cx={0}
                            cy={0}
                            r={Math.min(9, hitRadius + 3)}
                            fill="rgba(34, 197, 94, 0.2)"
                            stroke="#22c55e"
                            strokeWidth={2}
                            className="animate-pulse pointer-events-none"
                            pointerEvents="none"
                          />
                        )}
                        {/* Pin dot */}
                        <circle
                          cx={0}
                          cy={0}
                          // Small grey dots: the pins are close together and carry no value of their own (a splitter)
                          r={smallPinDots ? 2.5 : 4.5}
                          fill={smallPinDots ? '#94a3b8' : pinDotFill(pin.value)}
                          stroke="#ffffff"
                          strokeWidth={smallPinDots ? 1 : 1.5}
                          className="group-hover:scale-125 transition-transform pointer-events-none"
                          pointerEvents="none"
                        />
                        {/* Pin label tooltip on hover */}
                        <title>{tip}</title>
                      </g>
                    ));
                  })}

                  {/* Output Pins */}
                  {comp.outputs.map((pin, pinIdx) => {
                    const isValidTarget = wiringFrom && wiringFrom.pinId !== pin.id;

                    let minNeighborDist = 40;
                    for (let i = 0; i < comp.outputs.length; i++) {
                      if (i !== pinIdx) {
                        const dist = Math.hypot(comp.outputs[i].x - pin.x, comp.outputs[i].y - pin.y);
                        if (dist < minNeighborDist) minNeighborDist = dist;
                      }
                    }
                    const hitRadius = Math.max(5, Math.min(10, Math.floor((minNeighborDist - 1) / 2)));
                    const tip = pinTip('output', pin);
                    const pinKey = `${pin.x},${pin.y},${comp.x},${comp.y}|${pin.type}|${hitRadius}|${isValidTarget ? 1 : 0}|${smallPinDots ? 1 : 0}|${pinDotFill(pin.value)}|${tip}`;

                    return keepPin(pin, pinKey, () => (
                      <g
                        key={pin.id}
                        transform={`translate(${pin.x - comp.x}, ${pin.y - comp.y})`}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          suppressPinClickRef.current = false;
                          if (!partLatest.current.wiringFrom && e.button === 0) {
                            const snappedPin = snapPt10({ x: pin.x, y: pin.y });
                            wiringStartTimeRef.current = Date.now();
                            setWiringFrom({
                              compId: comp.id,
                              pinId: pin.id,
                              pinType: pin.type,
                              x: snappedPin.x,
                              y: snappedPin.y,
                              direction: DIR_NONE,
                              hasDragged: false,
                            });
                            setSelectedCompIds([]);
                            setSelectedWireIds([]);
                          }
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          partLatest.current.handlePinClick(e, comp, pin);
                        }}
                        onMouseUp={(e) => {
                          e.stopPropagation();
                          partLatest.current.handlePinMouseUp(e, comp, pin);
                        }}
                        className="cursor-pointer group"
                      >
                        <circle cx={0} cy={0} r={hitRadius} fill="transparent" pointerEvents="all" />
                        {isValidTarget && (
                          <circle
                            cx={0}
                            cy={0}
                            r={Math.min(9, hitRadius + 3)}
                            fill="rgba(34, 197, 94, 0.2)"
                            stroke="#22c55e"
                            strokeWidth={2}
                            className="animate-pulse pointer-events-none"
                            pointerEvents="none"
                          />
                        )}
                        <circle
                          cx={0}
                          cy={0}
                          // Small grey dots: the pins are close together and carry no value of their own (a splitter)
                          r={smallPinDots ? 2.5 : 4.5}
                          fill={smallPinDots ? '#94a3b8' : pinDotFill(pin.value)}
                          stroke="#ffffff"
                          strokeWidth={smallPinDots ? 1 : 1.5}
                          className="group-hover:scale-125 transition-transform pointer-events-none"
                          pointerEvents="none"
                        />
                        <title>{tip}</title>
                      </g>
                    ));
                  })}
                </g>
              );
  };

  // Find pin by id. The pins by id are indexed once per parts list: a running clock makes a new list every frame, and
  // the wires' ends (solder dots, wire drawing) looked each pin up by scanning every part
  const pinById = useMemo(() => {
    const map = new Map<string, CircuitPin>();
    // The first part holding an id wins, as the scan did
    for (const c of components) {
      for (const p of c.inputs) if (!map.has(p.id)) map.set(p.id, p);
      for (const p of c.outputs) if (!map.has(p.id)) map.set(p.id, p);
    }
    return map;
  }, [components]);
  const findPinById = (pinId: string): CircuitPin | null => pinById.get(pinId) ?? null;

  // Compute solder dots (locations with >= 3 wire endpoints)
  const circuitJunctions = useMemo(() => {
    return computeCircuitJunctions(wires, getWireStartPt, getWireEndPt, findPinById);
  }, [wires, components]);

  // Error labels ("Uyumsuz genişlik", "ÇAKIŞMA") are drawn once per connected wire group, on its first
  // wire, instead of on every segment
  const errorLabelWireIds = useMemo(() => {
    const labelled = new Set<string>();
    const seen = new Set<string>();
    wires.forEach((w) => {
      if (!(w.widthError || w.hasConflict) || seen.has(w.id)) return;
      getConnectedWireIds(wires, w.id).forEach((id) => seen.add(id));
      labelled.add(w.id);
    });
    return labelled;
  }, [wires]);

  // Wire jumper bridges removed - flat crossings with solder junction dots

  // Generated Truth Table for active circuit: 2^N full simulations, so only while its window is open
  const truthTableData = useMemo(() => {
    return showTruthTable ? generateTruthTable(components, wires) : null;
  }, [showTruthTable, components, wires]);

  // Canvas formula HUD: expressions depend only on the circuit's structure, not on signal values, so a
  // running clock (new component objects every tick) reuses the last result
  const hudExpressionsCacheRef = useRef<{ key: string; value: { [outputName: string]: string } }>({ key: '', value: {} });
  const hudExpressions = useMemo(() => {
    // (no input variable: no expression, and no key of the whole circuit built a frame)
    const cache = hudExpressionsCacheRef.current;
    if (!components.some(isInputVariable)) {
      if (cache.key !== '') cache.value = {};
      cache.key = '';
      return cache.value;
    }
    const pinKey = (p: { id: string; x: number; y: number }) => `${p.id}@${Math.round(p.x)},${Math.round(p.y)}`;
    const key = [
      ...components.map((c) => `${c.id}|${c.type}|${c.label}|${c.inputs.map(pinKey).join(',')}|${c.outputs.map(pinKey).join(',')}`),
      ...wires.map(
        (w) =>
          `${w.fromPinId}>${w.toPinId}|${w.startPoint ? `${Math.round(w.startPoint.x)},${Math.round(w.startPoint.y)}` : ''}|${
            w.endPoint ? `${Math.round(w.endPoint.x)},${Math.round(w.endPoint.y)}` : ''
          }`
      ),
    ].join(';');
    if (cache.key !== key) {
      cache.key = key;
      cache.value = generateBooleanExpressions(components, wires);
    }
    return cache.value;
  }, [components, wires]);

  // Check if any wire is experiencing a contention conflict (0 and 1 driving same net)
  const hasConflictError = useMemo(() => wires.some((w) => w.hasConflict), [wires]);

  // The last simulation did not settle (feedback that keeps flipping, or inside an IC)
  const hasOscillation = useMemo(
    () => wires.some((w) => w.oscillating) || components.some((c) => c.state.oscillating),
    [wires, components]
  );
  // An oscillation stops the clocks; Run again only resumes once the circuit settles
  useEffect(() => {
    if (hasOscillation && isRunning) {
      setIsRunning(false);
      showToast(tc('toast.oscillation'));
    }
  }, [hasOscillation, isRunning, showToast]);

  // Active truth table summary of current canvas
  const canvasSummary = useMemo(() => {
    const inputs = components.filter((c) => isInputVariable(c) || isClockPart(c.type));
    const outputs = components.filter((c) => getPart(c.type)?.boolean?.kind === 'sink');
    return { inputs, outputs };
  }, [components]);

  // Filtered Components & Sheets for Command Palette (Ctrl+K). Rebuilt on every render: the actions close
  // over the current circuit, and a memoised list kept handlers that appended to a stale component list. Built only
  // while the palette is open: the catalog's names and descriptions are translated on every read, which cost a tenth of
  // each frame of a running clock
  const filteredPaletteItems = (() => {
    if (!showCommandPalette) return [];
    const q = paletteQuery.toLocaleLowerCase('tr').trim();
    const has = (text: string | undefined) => !!text && text.toLocaleLowerCase('tr').includes(q);
    const items: {
      id: string;
      title: string;
      description: string;
      tag: string;
      action: () => void;
    }[] = [];

    // 1. Standard Components
    Object.values(COMPONENT_CATALOG).forEach((meta) => {
      if (meta.type === 'subcircuit') return;
      if (!q || has(meta.name) || has(meta.type) || has(meta.description)) {
        items.push({
          id: meta.type,
          title: meta.name,
          description: meta.description,
          tag: meta.category.toUpperCase(),
          action: () => handleAddComponent(meta.type),
        });
      }
    });

    // 2. Custom Subcircuits (ICs)
    customSubcircuits.forEach((sub) => {
      if (!q || has(sub.name) || has(sub.chipCode) || has(sub.description)) {
        items.push({
          id: sub.id,
          title: sub.name,
          description: sub.description,
          tag: sub.chipCode || 'IC',
          action: () => handleAddSubcircuit(sub),
        });
      }
    });

    // 3. Project Sheets as ICs
    sheets.forEach((s) => {
      if (s.id !== activeSheetId && (!q || has(s.name) || has('sayfa') || has('sheet'))) {
        items.push({
          id: `sheet_ic_${s.id}`,
          title: tc('palette.sheetChip', { name: s.name }),
          description: tc('palette.sheetChipDesc', { name: s.name }),
          tag: tc('palette.tagSheet'),
          action: () => handleAddSheetAsSubcircuit(s),
        });
      }
    });

    // 4. Annotations
    if (!q || ['gruplama çerçevesi', 'frame', 'kutu', 'açıklama', 'grouping frame', 'box'].some(has)) {
      items.push({
        id: 'ann_frame_cmd',
        title: tc('palette.addFrame'),
        description: tc('palette.addFrameDesc'),
        tag: tc('palette.tagFrame'),
        action: () => handleAddAnnotation('frame'),
      });
    }
    if (!q || ['yapışkan not', 'note', 'açıklama', 'sticky note'].some(has)) {
      items.push({
        id: 'ann_note_cmd',
        title: tc('palette.addNote'),
        description: tc('palette.addNoteDesc'),
        tag: tc('palette.tagNote'),
        action: () => handleAddAnnotation('note'),
      });
    }

    return items;
  })();
  const paletteActiveIdx = Math.min(paletteIndex, Math.max(0, filteredPaletteItems.length - 1));
  const runPaletteItem = (item: (typeof filteredPaletteItems)[number] | undefined) => {
    if (!item) return;
    item.action();
    setShowCommandPalette(false);
  };

  // DESKTOP EDA: Toolbox Groups for Left Explorer Panel
  const DESKTOP_TOOLBOX_GROUPS = useMemo(() => withPartGroups([
    {
      id: 'wiring',
      get title() {
        return tc('toolbox.wiring');
      },
      types: ['switch', 'switchSmall', 'pushbutton', 'dipSwitch', 'joystick', 'matrixKeypad', 'portIo', 'realTimeClock', 'keyboard', 'telnet', 'clock', 'programmableGenerator', 'vcc', 'gnd', 'constant', 'probe', 'splitter', 'splitter4', 'bitExtender', 'tunnel', 'pullResistor', 'transistor', 'transmissionGate', 'powerOnReset', 'doNotConnect', 'passSwitch', 'twoWaySwitch', 'slider'] as ComponentType[],
    },
    {
      id: 'gates',
      get title() {
        return tc('toolbox.gates');
      },
      types: ['not', 'buffer', 'and', 'or', 'nand', 'nor', 'xor', 'xnor', 'oddParity', 'evenParity', 'triState', 'controlledInverter', 'pla', 'plaRom'] as ComponentType[],
    },
    {
      id: 'plexers',
      get title() {
        return tc('toolbox.plexers');
      },
      types: ['multiplexer', 'demultiplexer', 'decoder', 'priorityEncoder', 'bcdTo7Seg', 'binToBcd', 'bcdToSevenSegment', 'bitSelector'] as ComponentType[],
    },
    {
      id: 'arithmetic',
      get title() {
        return tc('toolbox.arithmetic');
      },
      types: [
        'adder', 'subtractor', 'multiplier', 'divider', 'negator', 'absolute', 'comparator', 'minMax', 'shifter',
        'squareRoot', 'exponentiator', 'bitAdder', 'bitFinder', 'alu', 'rangeCheck', 'halfAdder', 'fullAdder', 'halfSubtractor', 'fullSubtractor',
      ] as ComponentType[],
    },
    {
      id: 'memory',
      get title() {
        return tc('toolbox.memory');
      },
      types: ['flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR', 'srLatch', 'register', 'counter', 'shiftRegister', 'ram', 'dualRam', 'rom', 'random'] as ComponentType[],
    },
    {
      id: 'displays',
      get title() {
        return tc('toolbox.displays');
      },
      types: ['led', 'twoPinLed', 'rgbLed', 'ledBar', 'sevenSegment', 'hexDigit', 'dotMatrix', 'tty', 'rgbVideo', 'graphics3d', 'digitalOscilloscope', 'textLabel', 'image'] as ComponentType[],
    },
    {
      id: 'audio',
      get title() {
        return tc('toolbox.audio');
      },
      types: ['buzzer', 'toneGenerator'] as ComponentType[],
    },
    // TTL chips (Aşama 4), one group per kind, only the kinds that have chips
    ...TTL_GROUPS
      .map((g) => ({
        id: `ttl_${g}`,
        // a getter, so the title follows the UI language although the list is memoized
        get title() {
          return ttlGroupTitle(g);
        },
        // in number order (7400 ... 7487, 74107 ..., 744017 ...)
        types: Object.values(TTL_CHIPS)
          .filter((c) => c.group === g)
          .sort((a, b) => Number(a.id) - Number(b.id))
          .map((c) => `ttl${c.id}` as ComponentType),
      }))
      .filter((g) => g.types.length > 0),
  ]), []);

  // Render Desktop Menu Bar (File, Edit, Simulation, Tools, View, Help)
  const renderDesktopMenuBar = () => {
    const isDark = cadTheme === 'dark';

    return (
      <div className={`h-7 border-b flex items-center px-2 text-xs font-medium select-none relative z-40 transition-colors ${
        isDark ? 'bg-[#0B0F19] border-slate-800 text-slate-300' : 'bg-slate-100/90 border-slate-200 text-slate-700'
      }`}>
        {/* Menus (the window's title bar already shows the app icon and name: the bar starts with File) */}
        <div className="flex items-center gap-1">
          {/* Dosya (File) Menu */}
          <div className="relative">
            <button
              onClick={() => setActiveDesktopMenu(activeDesktopMenu === 'file' ? null : 'file')}
              className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                activeDesktopMenu === 'file'
                  ? 'bg-blue-600 text-white'
                  : isDark
                  ? 'hover:bg-slate-800 text-slate-200'
                  : 'hover:bg-slate-200/80 text-slate-700'
              }`}
            >
              {tc('menu.file')}
            </button>
            {activeDesktopMenu === 'file' && (
              <div className={`absolute top-full left-0 mt-0.5 w-64 rounded-xl shadow-2xl py-1 text-xs border z-50 ${
                isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}>
                <button
                  onClick={() => {
                    handleClearCanvas();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><FilePlus className="w-3.5 h-3.5 text-blue-500" /> {tc('menu.newProject')}</span>
                  <span className="text-[10px] text-slate-400">Ctrl+N</span>
                </button>
                <button
                  onClick={() => {
                    fileInputRef.current?.click();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><FolderOpen className="w-3.5 h-3.5 text-amber-500" /> {tc('menu.openProject')}</span>
                  <span className="text-[10px] text-slate-400">Ctrl+O</span>
                </button>
                <button
                  onClick={() => {
                    handleExportJSON();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><Save className="w-3.5 h-3.5 text-emerald-500" /> {tc('menu.saveProject')}</span>
                  <span className="text-[10px] text-slate-400">Ctrl+S</span>
                </button>
                <div className={`h-[1px] my-1 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                <button
                  onClick={() => {
                    setShowPresetsModal(true);
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><Zap className="w-3.5 h-3.5 text-amber-500 fill-amber-500" /> {tc('menu.presets')}</span>
                  <span className="text-[10px] text-amber-500 font-bold px-1.5 py-0.2 bg-amber-500/10 rounded-full">{CIRCUIT_PRESETS.length}</span>
                </button>
                <button
                  onClick={() => {
                    setGatesRequest({ kind: 'file' });
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><Cpu className="w-3.5 h-3.5 text-teal-500" /> {tc('menu.importHdlGates')}</span>
                  <span className="text-[10px] text-slate-400 font-mono">.v .vhd</span>
                </button>
                <div className={`h-[1px] my-1 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                <button
                  onClick={() => {
                    handleExportPNG();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><ImageIcon className="w-3.5 h-3.5 text-pink-500" /> {tc('menu.saveImage')}</span>
                  <span className="text-[10px] text-slate-400 font-mono">.png</span>
                </button>
                <button
                  onClick={() => {
                    handleExportSVG();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><FileCode className="w-3.5 h-3.5 text-purple-500" /> {tc('menu.saveVector')}</span>
                  <span className="text-[10px] text-slate-400 font-mono">.svg</span>
                </button>
              </div>
            )}
          </div>

          {/* Düzen (Edit) Menu */}
          <div className="relative">
            <button
              onClick={() => setActiveDesktopMenu(activeDesktopMenu === 'edit' ? null : 'edit')}
              className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                activeDesktopMenu === 'edit'
                  ? 'bg-blue-600 text-white'
                  : isDark
                  ? 'hover:bg-slate-800 text-slate-200'
                  : 'hover:bg-slate-200/80 text-slate-700'
              }`}
            >
              {tc('menu.edit')}
            </button>
            {activeDesktopMenu === 'edit' && (
              <div className={`absolute top-full left-0 mt-0.5 w-52 rounded-xl shadow-2xl py-1 text-xs border z-50 ${
                isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}>
                <button
                  onClick={() => {
                    handleUndo();
                    setActiveDesktopMenu(null);
                  }}
                  disabled={historyStack.length === 0}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between disabled:opacity-30 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><Undo2 className="w-3.5 h-3.5" /> {tc('menu.undo')}</span>
                  <span className="text-[10px] text-slate-400">Ctrl+Z</span>
                </button>
                <button
                  onClick={() => {
                    handleRedo();
                    setActiveDesktopMenu(null);
                  }}
                  disabled={redoStack.length === 0}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between disabled:opacity-30 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><Redo2 className="w-3.5 h-3.5" /> {tc('menu.redo')}</span>
                  <span className="text-[10px] text-slate-400">Ctrl+Y</span>
                </button>
                <div className={`h-[1px] my-1 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                <button
                  onClick={() => {
                    handleDeleteSelected();
                    setActiveDesktopMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-red-500 hover:text-white text-red-500 flex items-center justify-between cursor-pointer transition-colors"
                >
                  <span className="flex items-center gap-2"><Trash2 className="w-3.5 h-3.5" /> {tc('menu.deleteSelected')}</span>
                  <span className="text-[10px]">Del</span>
                </button>
                <button
                  onClick={() => {
                    handleClearCanvas();
                    setActiveDesktopMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 hover:bg-red-500 hover:text-white text-red-500 flex items-center justify-between cursor-pointer transition-colors"
                >
                  <span className="flex items-center gap-2"><Trash2 className="w-3.5 h-3.5" /> {tc('menu.clearCanvas')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Simülasyon (Simulation) Menu */}
          <div className="relative">
            <button
              data-desktop-menu="sim"
              onClick={() => setActiveDesktopMenu(activeDesktopMenu === 'sim' ? null : 'sim')}
              className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                activeDesktopMenu === 'sim'
                  ? 'bg-blue-600 text-white'
                  : isDark
                  ? 'hover:bg-slate-800 text-slate-200'
                  : 'hover:bg-slate-200/80 text-slate-700'
              }`}
            >
              {tc('menu.simulation')}
            </button>
            {activeDesktopMenu === 'sim' && (
              <div className={`absolute top-full left-0 mt-0.5 w-64 rounded-xl shadow-2xl py-1 text-xs border z-50 ${
                isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}>
                <button
                  onClick={() => {
                    setIsRunning(!isRunning);
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    {isRunning ? <Pause className="w-3.5 h-3.5 text-amber-500" /> : <Play className="w-3.5 h-3.5 text-emerald-500" />}
                    {isRunning ? tc('sim.stop') : tc('sim.run')}
                  </span>
                  <span className="text-[10px] text-slate-400">{tc('menu.spaceKey')}</span>
                </button>
                <button
                  onClick={() => {
                    handleSingleStep();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span className="flex items-center gap-2"><StepForward className="w-3.5 h-3.5 text-blue-500" /> {tc('menu.step')}</span>
                  <span className="text-[10px] text-slate-400">F10</span>
                </button>
                <div className={`h-[1px] my-1 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                {/* Timing mode and delay noise (Aşama 7g-3), saved with the project */}
                <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase">{tc('menu.timing')}</div>
                {(['unit', 'timed', 'fast'] as const).map((mode) => (
                  <button
                    key={mode}
                    data-sim-timing={mode}
                    onClick={() => {
                      changeSimSettings({ timing: mode });
                      setActiveDesktopMenu(null);
                    }}
                    title={tc(TIMING_KEYS[mode].menuTip)}
                    className={`w-full text-left px-3 py-1 flex items-center justify-between cursor-pointer transition-colors ${
                      simSettings.timing === mode ? 'text-blue-600 font-bold bg-blue-50/50' : isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <span>{tc(TIMING_KEYS[mode].menu)}</span>
                    {simSettings.timing === mode && <Check className="w-3.5 h-3.5 text-blue-600" />}
                  </button>
                ))}
                <button
                  data-sim-noise
                  disabled={simSettings.timing !== 'timed'}
                  onClick={() => {
                    changeSimSettings({ noise: !simSettings.noise });
                    setActiveDesktopMenu(null);
                  }}
                  title={tc('menu.delayNoiseTip')}
                  className={`w-full text-left px-3 py-1 flex items-center justify-between transition-colors ${
                    simSettings.timing !== 'timed'
                      ? 'text-slate-400 cursor-not-allowed'
                      : isDark ? 'hover:bg-slate-800 text-slate-300 cursor-pointer' : 'hover:bg-slate-100 text-slate-700 cursor-pointer'
                  }`}
                >
                  <span>{tc('menu.delayNoise')}</span>
                  {simSettings.noise && <Check className={`w-3.5 h-3.5 ${simSettings.timing === 'timed' ? 'text-blue-600' : 'text-slate-400'}`} />}
                </button>
                <div className={`h-[1px] my-1 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                <div className="px-3 py-1 text-[10px] font-bold text-slate-400 uppercase">{tc('menu.clockFrequency')}</div>
                {CLOCK_RATES.map((hz) => (
                  <button
                    key={hz}
                    data-menu-clock-hz={hz}
                    onClick={() => {
                      setClockHz(hz);
                      setActiveDesktopMenu(null);
                    }}
                    className={`w-full text-left px-3 py-1 flex items-center justify-between cursor-pointer transition-colors ${
                      clockHz === hz ? 'text-blue-600 font-bold bg-blue-50/50' : isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-100 text-slate-700'
                    }`}
                  >
                    <span>{formatHz(hz)}</span>
                    {clockHz === hz && <Check className="w-3.5 h-3.5 text-blue-600" />}
                  </button>
                ))}
                {/* A rate off the list (a preset's own or a typed one) shows checked; "Custom…" opens the toolbar field */}
                {!CLOCK_RATES.includes(clockHz) && (
                  <div data-menu-clock-hz={clockHz} className="w-full px-3 py-1 flex items-center justify-between text-blue-600 font-bold bg-blue-50/50">
                    <span>{formatHz(clockHz)}</span>
                    <Check className="w-3.5 h-3.5 text-blue-600" />
                  </div>
                )}
                <button
                  data-menu-clock-custom
                  onClick={() => {
                    setActiveDesktopMenu(null);
                    setClockCustomRequest((n) => n + 1);
                  }}
                  className={`w-full text-left px-3 py-1 cursor-pointer transition-colors ${isDark ? 'hover:bg-slate-800 text-slate-300' : 'hover:bg-slate-100 text-slate-700'}`}
                >
                  {tc('toolbar.clockCustom')}
                </button>
                <div
                  data-menu-sound-note
                  className={`px-3 pt-1 pb-0.5 text-[10px] leading-snug ${soundRateMutedShown ? 'text-amber-600 font-semibold' : 'text-slate-400'}`}
                >
                  {tc('menu.soundRateNote', { hz: formatHz(SOUND_MAX_HZ) })}
                </div>
              </div>
            )}
          </div>

          {/* Araçlar (Tools) Menu */}
          <div className="relative">
            <button
              onClick={() => setActiveDesktopMenu(activeDesktopMenu === 'tools' ? null : 'tools')}
              className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                activeDesktopMenu === 'tools'
                  ? 'bg-blue-600 text-white'
                  : isDark
                  ? 'hover:bg-slate-800 text-slate-200'
                  : 'hover:bg-slate-200/80 text-slate-700'
              }`}
            >
              {tc('menu.tools')}
            </button>
            {activeDesktopMenu === 'tools' && (
              <div className={`absolute top-full left-0 mt-0.5 w-64 rounded-xl shadow-2xl py-1 text-xs border z-50 ${
                isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}>
                <button
                  onClick={() => {
                    ribbonActions.current.openPresets();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />
                  <span>{tc('menu.presetsCount', { presets: CIRCUIT_PRESETS.length })}</span>
                </button>
                <div className={`h-[1px] my-1 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                <button
                  data-kmap-open-menu
                  onClick={() => {
                    ribbonActions.current.openKMap();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Calculator className="w-3.5 h-3.5 text-blue-500" />
                  <span>{tc('menu.kmap')}</span>
                </button>
                <button
                  data-number-converter-open-menu
                  onClick={() => {
                    ribbonActions.current.openNumberConverter();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Binary className="w-3.5 h-3.5 text-emerald-500" />
                  <span>{tc('menu.numberConverter')}</span>
                </button>
                <button
                  onClick={() => {
                    ribbonActions.current.openTruthTable();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Table className="w-3.5 h-3.5 text-indigo-500" />
                  <span>{tc('menu.truthTable')}</span>
                </button>
                <button
                  onClick={() => {
                    ribbonActions.current.toggleWaveform();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5 text-cyan-500" />
                  <span>{tc('menu.analyzer')}</span>
                </button>
                <button
                  data-fsm-open-menu
                  onClick={() => {
                    ribbonActions.current.openFsm();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Workflow className="w-3.5 h-3.5 text-pink-500" />
                  <span>{tc('menu.fsm')}</span>
                </button>
                <button
                  data-testbench-open-menu
                  onClick={() => {
                    ribbonActions.current.openTestbench();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <FlaskConical className="w-3.5 h-3.5 text-violet-500" />
                  <span>{tc('menu.testbench')}</span>
                </button>
                <button
                  data-hex-editor-open-menu
                  onClick={() => {
                    ribbonActions.current.openHexEditor();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Binary className="w-3.5 h-3.5 text-sky-500" />
                  <span>{tc('menu.hexEditor')}</span>
                </button>
                <button
                  onClick={() => {
                    ribbonActions.current.openHdl();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <FileCode className="w-3.5 h-3.5 text-emerald-500" />
                  <span>{tc('menu.hdl')}</span>
                </button>
                <button
                  data-rv32i-program-open-menu
                  onClick={() => {
                    ribbonActions.current.openRv32iProgram();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Code2 className="w-3.5 h-3.5 text-blue-500" />
                  <span>{tRv32iProgram('menu')}</span>
                </button>
                <button
                  data-own-isa-open-menu
                  onClick={() => {
                    ribbonActions.current.openOwnIsa();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5 text-violet-500" />
                  <span>{tOwnIsa('menu')}</span>
                </button>
                <button
                  data-media-convert-open-menu
                  onClick={() => {
                    ribbonActions.current.openMediaConvert();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5 text-pink-500" />
                  <span>{tMediaConvert('menu')}</span>
                </button>
                <button
                  data-terminal-open-menu
                  onClick={() => {
                    ribbonActions.current.openTerminal();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <SquareTerminal className="w-3.5 h-3.5 text-emerald-500" />
                  <span>{tTerminal('menu')}</span>
                </button>
                <button
                  data-rv32i-debug-open-menu
                  onClick={() => {
                    ribbonActions.current.openRv32iDebug();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Bug className="w-3.5 h-3.5 text-blue-500" />
                  <span>{tRv32iDebug('menu')}</span>
                </button>
                <button
                  data-fpga-open-menu
                  onClick={() => {
                    ribbonActions.current.openFpga();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Cpu className="w-3.5 h-3.5 text-indigo-500" />
                  <span>{tFpga('ui.openMenu')}</span>
                </button>
                <button
                  onClick={() => {
                    ribbonActions.current.openSynthesizer();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  <span>{tc('menu.synth')}</span>
                </button>
                <button
                  onClick={() => {
                    ribbonActions.current.openPack();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Package className="w-3.5 h-3.5 text-purple-500" />
                  <span>{tc('menu.packager')}</span>
                </button>
                <button
                  data-datasheets-open-menu
                  onClick={() => {
                    ribbonActions.current.openDatasheets();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 text-indigo-500" />
                  <span>{tc('menu.datasheets')}</span>
                </button>
                <button
                  data-stats-open-menu
                  onClick={() => {
                    ribbonActions.current.openStats();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2.5 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5 text-teal-500" />
                  <span>{tc('menu.stats')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Görünüm (View) Menu */}
          <div className="relative">
            <button
              onClick={() => setActiveDesktopMenu(activeDesktopMenu === 'view' ? null : 'view')}
              className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                activeDesktopMenu === 'view'
                  ? 'bg-blue-600 text-white'
                  : isDark
                  ? 'hover:bg-slate-800 text-slate-200'
                  : 'hover:bg-slate-200/80 text-slate-700'
              }`}
            >
              {tc('menu.view')}
            </button>
            {activeDesktopMenu === 'view' && (
              <div className={`absolute top-full left-0 mt-0.5 w-56 rounded-xl shadow-2xl py-1 text-xs border z-50 ${
                isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}>
                <button
                  onClick={() => {
                    setShowLeftToolbox(!showLeftToolbox);
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span>{tc('menu.leftPalette')}</span>
                  {showLeftToolbox && <Check className="w-3.5 h-3.5 text-blue-600" />}
                </button>
                <button
                  onClick={() => {
                    setGridMode((m) => (m === 'dots' ? 'lines' : m === 'lines' ? 'clean' : 'dots'));
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span>{tc('menu.gridGuides')}</span>
                  <span className="text-[10px] text-slate-400 font-mono">{gridMode}</span>
                </button>
                <div className={`h-[1px] my-1 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`} />
                <button
                  onClick={() => {
                    handleResetView();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span>{tc('menu.resetView')}</span>
                  <Maximize2 className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => {
                    toggleCadTheme();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center justify-between cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <span>{tc('menu.cadTheme')} ({isDark ? tc('theme.dark') : tc('theme.light')})</span>
                  {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-indigo-600" />}
                </button>
              </div>
            )}
          </div>

          {/* Settings Menu: Preferences… */}
          <div className="relative">
            <button
              data-preferences-menu
              onClick={() => setActiveDesktopMenu(activeDesktopMenu === 'settings' ? null : 'settings')}
              className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                activeDesktopMenu === 'settings'
                  ? 'bg-blue-600 text-white'
                  : isDark
                  ? 'hover:bg-slate-800 text-slate-200'
                  : 'hover:bg-slate-200/80 text-slate-700'
              }`}
            >
              {tPreferences('menu.settings')}
            </button>
            {activeDesktopMenu === 'settings' && (
              <div className={`absolute top-full left-0 mt-0.5 w-56 rounded-xl shadow-2xl py-1 text-xs border z-50 ${
                isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}>
                <button
                  data-preferences-open-menu
                  onClick={() => {
                    setShowPreferences(true);
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-blue-500" />
                  <span>{tPreferences('menu.preferences')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Yardım (Help) Menu */}
          <div className="relative">
            <button
              onClick={() => setActiveDesktopMenu(activeDesktopMenu === 'help' ? null : 'help')}
              className={`px-2.5 py-1 rounded text-xs transition-colors cursor-pointer ${
                activeDesktopMenu === 'help'
                  ? 'bg-blue-600 text-white'
                  : isDark
                  ? 'hover:bg-slate-800 text-slate-200'
                  : 'hover:bg-slate-200/80 text-slate-700'
              }`}
            >
              {tc('menu.help')}
            </button>
            {activeDesktopMenu === 'help' && (
              <div className={`absolute top-full left-0 mt-0.5 w-56 rounded-xl shadow-2xl py-1 text-xs border z-50 ${
                isDark ? 'bg-slate-900 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
              }`}>
                <button
                  data-menu-lessons
                  onClick={() => {
                    openLessonList();
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <GraduationCap className="w-3.5 h-3.5 text-emerald-500" />
                  <span>{tl('ui.menu')}</span>
                </button>
                <button
                  onClick={() => {
                    setShowAboutModal(true);
                    setActiveDesktopMenu(null);
                  }}
                  className={`w-full text-left px-3 py-1.5 flex items-center gap-2 cursor-pointer transition-colors ${
                    isDark ? 'hover:bg-blue-600 hover:text-white' : 'hover:bg-blue-50 hover:text-blue-700'
                  }`}
                >
                  <Info className="w-3.5 h-3.5 text-blue-500" />
                  <span>{tc('menu.about')}</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Dismiss overlay if activeDesktopMenu is open */}
        {activeDesktopMenu && (
          <div
            onClick={() => setActiveDesktopMenu(null)}
            className="fixed inset-0 z-30"
          />
        )}
      </div>
    );
  };

  // Render Desktop Ribbon Quick Toolbar (2-Tier Non-Scrolling Layout)
  // The ribbon: a memoized component (DesktopRibbon.tsx); its buttons call these through a ref
  // Lesson mode's host (src/lessons/ui/host.ts): a stable object whose methods read the current render's state
  const lessonHostImpl = useRef<LessonHost>(null!);
  lessonHostImpl.current = {
    openSheet: (name, starter) => {
      if (starter.addIcs.length) {
        saveCustomSubcircuits(starter.addIcs);
        setCustomSubcircuits(getAllSubcircuits());
      }
      const newId = `sheet_${Date.now()}`;
      sheetViewsRef.current.set(activeSheetId, { zoom, pan: panOffset });
      const comps = starter.components.map(updatePinPositions);
      const sim = runSim(comps, repairWires(starter.wires, comps));
      setSheets((prev) => [
        ...prev.map((s) => (s.id === activeSheetId ? { ...s, components, wires, annotations } : s)),
        { id: newId, name, components: sim.components, wires: sim.wires, annotations: [] },
      ]);
      setActiveSheetId(newId);
      setComponents(sim.components);
      setWires(sim.wires);
      setAnnotations([]);
      setSelectedAnnotationId(null);
      setHistoryStack([]);
      setRedoStack([]);
      setSelectedCompIds([]);
      setSelectedWireIds([]);
      setWiringFrom(null);
      requestAnimationFrame(() => frameCircuit(sim.components, sim.wires));
      return newId;
    },
    resetSheet: (starter) => {
      if (starter.addIcs.length) {
        saveCustomSubcircuits(starter.addIcs);
        setCustomSubcircuits(getAllSubcircuits());
      }
      recordHistory();
      setSelectedCompIds([]);
      setSelectedWireIds([]);
      commitCircuit(starter.components.map(updatePinPositions), starter.wires);
    },
    switchSheet: (id) => handleSwitchSheet(id),
    hasSheet: (id) => id === activeSheetId || sheets.some((s) => s.id === id),
    setParts: (next) => {
      recordHistory();
      const sim = runSim(next, wires);
      setComponents(sim.components);
      setWires(sim.wires);
    },
    addPart: (type) => handleAddComponent(type),
    addIc: (id) => {
      const def = getAllSubcircuits().find((d) => d.id === id);
      if (def) handleAddSubcircuit(def);
    },
    revealToolbox: ({ part, ic }) => {
      const group = ic ? 'subcircuits' : DESKTOP_TOOLBOX_GROUPS.find((g) => g.types.includes(part as ComponentType))?.id;
      if (group) toolboxActions.current?.openGroup(group);
    },
    notify: (text) => showToast(text, 6000),
  };
  const lessonHost = useMemo<LessonHost>(
    () => ({
      openSheet: (...a) => lessonHostImpl.current.openSheet(...a),
      resetSheet: (...a) => lessonHostImpl.current.resetSheet(...a),
      switchSheet: (...a) => lessonHostImpl.current.switchSheet(...a),
      hasSheet: (...a) => lessonHostImpl.current.hasSheet(...a),
      setParts: (...a) => lessonHostImpl.current.setParts(...a),
      addPart: (...a) => lessonHostImpl.current.addPart(...a),
      addIc: (...a) => lessonHostImpl.current.addIc(...a),
      revealToolbox: (...a) => lessonHostImpl.current.revealToolbox(...a),
      notify: (...a) => lessonHostImpl.current.notify(...a),
    }),
    []
  );

  const ribbonActions = useRef<DesktopRibbonActions>(null!);
  ribbonActions.current = {
    clearCanvas: () => handleClearCanvas(),
    openFile: () => fileInputRef.current?.click(),
    exportJson: () => handleExportJSON(),
    undo: () => handleUndo(),
    redo: () => handleRedo(),
    deleteSelected: () => handleDeleteSelected(),
    toggleRunning: () => setIsRunning(!isRunning),
    singleStep: () => handleSingleStep(),
    setClockHz: (hz) => setClockHz(hz),
    exportPng: () => handleExportPNG(),
    exportSvg: () => handleExportSVG(),
    toggleTheme: () => toggleCadTheme(),
    openTruthTable: () => setShowTruthTable(true),
    openSynthesizer: () => setShowSynthesizer(true),
    toggleWaveform: () => setShowWaveform((prev) => !prev),
    openFsm: () => setShowFsmModal(true),
    openTestbench: () => {
      if (!testbenchText) handleAutoGenerateTestbench();
      setShowTestbenchModal(true);
    },
    openHexEditor: () => handleOpenHexEditor(),
    openHdl: () => {
      setHdlActiveTab('verilog');
      setShowHdlModal(true);
    },
    openStats: () => handleOpenStatsModal(),
    openPack: () => setShowSubcircuitModal(true),
    openDatasheets: () => setShowDatasheetModal(true),
    openKMap: () => setShowKMapModal(true),
    openRv32iProgram: () => setShowRv32iProgram(true),
    openOwnIsa: () => setShowOwnIsa(true),
    openRv32iDebug: () => setShowRv32iDebug(true),
    openTerminal: () => {
      if (!openTerminalFor(components, selectedCompIds)) showToast(tTerminal('noTarget'));
    },
    openMediaConvert: () => setShowMediaConvert(true),
    openFpga: () => setShowFpgaDialog(true),
    openPresets: () => setShowPresetsModal(true),
    openNumberConverter: () => setShowNumberConverterModal(true),
  };
  const renderDesktopRibbon = () => (
    <DesktopRibbon
      isDark={cadTheme === 'dark'}
      lang={i18n.language}
      isRunning={isRunning}
      clockHz={clockHz}
      clockCustomRequest={clockCustomRequest}
      canUndo={historyStack.length > 0}
      canRedo={redoStack.length > 0}
      showWaveform={showWaveform}
      actions={ribbonActions}
    />
  );

  // Render Desktop Left Component Toolbox (explorer panel)
  // The component library: a memoized component (DesktopLeftToolbox.tsx); its rows call these through a ref
  const toolboxActions = useRef<DesktopToolboxActions>(null!);
  toolboxActions.current = {
    setSearch: setDesktopToolboxSearch,
    toggleCategory: toggleToolboxCategory,
    openPresets: () => setShowPresetsModal(true),
    loadPreset: handleLoadPreset,
    addPart: (type) => handleAddComponent(type),
    addSubcircuit: handleAddSubcircuit,
    editAppearance: setAppearanceEditDefId,
    setCollapsed: setToolboxCollapsed,
    openGroup: (id) => {
      setToolboxCollapsed(false);
      setToolboxCategoryOpen((prev) => ({ ...prev, [id]: true }));
      requestAnimationFrame(() => document.querySelector(`[data-toolbox-group="${id}"]`)?.scrollIntoView({ block: 'nearest' }));
    },
  };
  const renderDesktopLeftToolbox = () => (
    <DesktopLeftToolbox
      isDark={cadTheme === 'dark'}
      lang={i18n.language}
      collapsed={toolboxCollapsed}
      search={desktopToolboxSearch}
      categoryOpen={toolboxCategoryOpen}
      groups={DESKTOP_TOOLBOX_GROUPS}
      subcircuits={customSubcircuits}
      actions={toolboxActions}
    />
  );

  // Render Desktop Bottom Status Bar - Jitter Free Absolute Center and Tabular-Nums
  const renderDesktopStatusBar = () => {
    const isDark = cadTheme === 'dark';

    return (
      <div className={`h-7 border-t flex items-center justify-between px-3 text-[11px] font-mono select-none transition-colors relative ${
        isDark ? 'bg-[#0B0F19] border-slate-800 text-slate-400' : 'bg-white border-slate-200 text-slate-600 shadow-2xs'
      }`}>
        {/* Left items */}
        {/* Left and right items take equal shares, so the tip sits in the center while there is room; when the left
            items need more (a long timing note), they keep their width and the tip shortens instead of covering them */}
        <div className="flex flex-1 items-center gap-3 whitespace-nowrap">
          {/* Running status badge */}
          <div className="flex items-center gap-1.5 font-bold">
            <span className={`w-2 h-2 rounded-full ${isRunning ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
            <span className={isRunning ? 'text-emerald-600' : 'text-amber-600'}>
              {isRunning ? tc('status.running') : tc('status.paused')}
            </span>
          </div>
          {rv32iHaltNote && (
            <span data-status-rv32i-halt title={rv32iHaltNote.tip} className={`font-bold cursor-help ${rv32iHaltNote.ok ? 'text-emerald-600' : 'text-amber-600'}`}>
              {rv32iHaltNote.text}
            </span>
          )}

          <div className={`w-[1px] h-3.5 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />

          {/* Speed */}
          <span>
            {tc('status.clock')} <strong data-status-clock-hz={clockHz} className={isDark ? 'text-slate-200' : 'text-slate-800'}>{formatHz(clockHz)}</strong>
            {clockLagNote && (
              <span data-status-clock-lag title={clockLagNote.tip} className="ml-1.5 text-amber-600 cursor-help">
                {clockLagNote.text}
              </span>
            )}
          </span>

          <div className={`w-[1px] h-3.5 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />

          {/* Timing mode (Aşama 7g-3) */}
          <span data-status-timing={simSettings.timing}>
            {tc('status.timing')}{' '}
            <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>
              {tc(simSettings.timing === 'timed' && simSettings.noise ? 'status.timingTimedNoise' : TIMING_KEYS[simSettings.timing].status)}
            </strong>
            {simSettings.timing === 'fast' && fastFallback && (
              <span data-status-fast-fallback title={tc('status.fastFallbackTip')} className="ml-1.5 text-amber-600 cursor-help">
                {tc('status.fastFallback')}
              </span>
            )}
            {simSettings.timing === 'fast' && !fastFallback && fastOnEngine && (
              <span data-status-fast-engine title={tc('status.fastEngineTip')} className="ml-1.5 text-amber-600 cursor-help">
                {tc('status.fastEngine')}
              </span>
            )}
          </span>

          <div className={`w-[1px] h-3.5 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />

          {/* Active Sheet */}
          <span>{tc('status.sheet')} <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{sheets.find((s) => s.id === activeSheetId)?.name || tc('status.sheetFallback')}</strong></span>

          <div className={`w-[1px] h-3.5 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />

          {/* Component & Wire counts */}
          <span>{tc('status.parts')} <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{components.length}</strong></span>
          <span>{tc('status.wires')} <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{wires.length}</strong></span>
          <span>{tc('status.steps')} <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{stepCount}</strong></span>
        </div>

        {/* Center tip */}
        <div className="hidden xl:block min-w-0 px-4 truncate pointer-events-none text-center text-slate-400 text-[10px]">
          {tc('status.hint')}
        </div>

        {/* Right items: fixed width tabular-nums to prevent layout shift */}
        <div className="flex flex-1 items-center justify-end gap-3">
          <div className="w-28 text-right tabular-nums whitespace-nowrap">
            <span>X: <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{Math.round(mousePos.x)}</strong> Y: <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{Math.round(mousePos.y)}</strong></span>
          </div>
          <div className={`w-[1px] h-3.5 ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
          <div className="w-16 text-right tabular-nums whitespace-nowrap">
            <span>{tc('status.zoom')} <strong className={isDark ? 'text-slate-200' : 'text-slate-800'}>{Math.round(zoom * 100)}%</strong></span>
          </div>
        </div>
      </div>
    );
  };

  // Render Extra Desktop Modals (K-Map, Number Converter, Presets, About)
  const renderDesktopExtraModals = () => {
    const isDark = cadTheme === 'dark';

    return (
      <>
        {/* Circuit presets gallery modal */}
        {showPresetsModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div className={`rounded-3xl max-w-5xl w-full shadow-2xl flex flex-col max-h-[90vh] overflow-hidden border animate-in fade-in zoom-in-95 duration-150 ${
              isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}>
              {/* Modal Header */}
              <div className={`px-6 py-4 border-b flex items-center justify-between ${isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-amber-500/15 text-amber-500 rounded-2xl border border-amber-500/20">
                    <Zap className="w-5 h-5 fill-amber-500" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base flex items-center gap-2">
                      <span>{tc('gallery.title')}</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full font-mono font-bold ${
                        isDark ? 'bg-amber-500/20 text-amber-300' : 'bg-amber-100 text-amber-800'
                      }`}>
                        {tc('gallery.count', { presets: CIRCUIT_PRESETS.length })}
                      </span>
                    </h3>
                    <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                      {tc('gallery.subtitle')}
                    </p>
                  </div>
                </div>
                <button
                  data-gallery-lessons
                  onClick={() => {
                    setShowPresetsModal(false);
                    openLessonList();
                  }}
                  title={tl('ui.galleryButtonTip')}
                  className="ml-auto mr-2 px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  <GraduationCap className="w-4 h-4" />
                  {tl('ui.galleryButton')}
                </button>
                <button
                  onClick={() => setShowPresetsModal(false)}
                  className={`p-2 rounded-xl cursor-pointer transition-colors ${isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-200 text-slate-500 hover:text-slate-900'}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Search & Category Filter Bar */}
              <div className={`p-4 border-b space-y-3 ${isDark ? 'bg-slate-950/30 border-slate-800' : 'bg-slate-50/50 border-slate-200'}`}>
                <div className="flex flex-col sm:flex-row gap-3 items-center justify-between">
                  {/* Category Pills */}
                  <div className="flex flex-wrap gap-1.5 w-full sm:w-auto">
                    {[
                      { id: 'all', label: tc('web.filterAll'), icon: 'examples' },
                      { id: 'arithmetic', label: tc('webcat.arithmetic'), icon: 'arithmetic' },
                      { id: 'sequential', label: tc('gallery.catSequential'), icon: 'memory' },
                      { id: 'basic', label: tc('gallery.catBasic'), icon: 'gates' },
                      { id: 'bus', label: tc('gallery.catBus'), icon: 'bus' },
                      { id: 'music_graphics', label: tc('gallery.catMedia'), icon: 'displays' },
                      { id: 'processor', label: tc('gallery.catProcessor'), icon: 'soc' },
                      { id: 'gate_level', label: tc('gallery.catGateLevel'), icon: 'gatelevel' },
                    ].map((cat) => {
                      const isActive = presetFilterCat === cat.id;
                      const count = cat.id === 'all'
                        ? CIRCUIT_PRESETS.length
                        : CIRCUIT_PRESETS.filter((p) => (p.category || 'basic') === cat.id).length;
                      return (
                        <button
                          key={cat.id}
                          onClick={() => setPresetFilterCat(cat.id)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
                            isActive
                              ? 'bg-blue-600 text-white shadow-sm'
                              : isDark
                              ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                              : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                          }`}
                        >
                          <ToolboxIcon id={cat.icon} className="w-3.5 h-3.5 shrink-0" />
                          <span>{cat.label}</span>
                          <span className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                            isActive ? 'bg-white/20 text-white' : isDark ? 'bg-slate-900 text-slate-400' : 'bg-slate-100 text-slate-600'
                          }`}>
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Search Input */}
                  <div className="relative w-full sm:w-64 shrink-0">
                    <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${isDark ? 'text-slate-500' : 'text-slate-400'}`} />
                    <input
                      type="text"
                      placeholder={tc('gallery.search')}
                      value={presetModalSearch}
                      onChange={(e) => setPresetModalSearch(e.target.value)}
                      className={`w-full pl-9 pr-3 py-1.5 rounded-xl text-xs outline-none transition-colors border ${
                        isDark
                          ? 'bg-slate-800 border-slate-700 text-slate-200 placeholder-slate-500 focus:border-blue-500'
                          : 'bg-white border-slate-300 text-slate-800 placeholder-slate-400 focus:border-blue-500'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* Presets Grid */}
              <div className="p-6 overflow-y-auto flex-1 max-h-[60vh]">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {CIRCUIT_PRESETS.filter((preset) => {
                    const cat = preset.category || 'basic';
                    if (presetFilterCat !== 'all' && cat !== presetFilterCat) {
                      return false;
                    }
                    if (presetModalSearch.trim()) {
                      const q = presetModalSearch.trim().toLowerCase();
                      return (
                        preset.name.toLowerCase().includes(q) ||
                        preset.description.toLowerCase().includes(q) ||
                        cat.toLowerCase().includes(q)
                      );
                    }
                    return true;
                  }).map((preset) => {
                    const isSelected = selectedPresetId === preset.id;
                    return (
                      <div
                        key={preset.id}
                        className={`rounded-2xl p-4 border flex flex-col justify-between transition-all group ${
                          isSelected
                            ? isDark
                              ? 'border-blue-500 bg-blue-950/20 ring-1 ring-blue-500'
                              : 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-500'
                            : isDark
                            ? 'border-slate-800 bg-slate-950/40 hover:border-slate-700 hover:bg-slate-800/40'
                            : 'border-slate-200 bg-white hover:border-blue-300 hover:shadow-md'
                        }`}
                      >
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <span className={`text-[10px] px-2 py-0.5 rounded-md font-bold ${
                              preset.category === 'arithmetic'
                                ? 'bg-blue-500/15 text-blue-500'
                                : preset.category === 'sequential'
                                ? 'bg-purple-500/15 text-purple-500'
                                : preset.category === 'music_graphics'
                                ? 'bg-pink-500/15 text-pink-500'
                                : preset.category === 'bus'
                                ? 'bg-indigo-500/15 text-indigo-500'
                                : preset.category === 'processor'
                                ? 'bg-orange-500/15 text-orange-500'
                                : preset.category === 'gate_level'
                                ? 'bg-teal-500/15 text-teal-500'
                                : 'bg-emerald-500/15 text-emerald-500'
                            }`}>
                              {tc(PRESET_CATEGORY_LABEL_KEYS[preset.category || 'basic'] ?? 'gallery.catBasic')}
                            </span>
                            <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                              <span>{tc('gallery.parts', { parts: preset.components.length })}</span>
                              <span>·</span>
                              <span>{tc('gallery.wires', { wires: preset.wireCount })}</span>
                            </div>
                          </div>

                          <h4 className="font-bold text-sm leading-snug group-hover:text-blue-500 transition-colors">
                            {preset.name}
                          </h4>

                          <p className={`text-xs leading-relaxed line-clamp-3 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                            {preset.description}
                          </p>
                        </div>

                        <div className="pt-4 mt-2 border-t border-dashed border-slate-200 dark:border-slate-800 flex items-center justify-end">
                          <button
                            onClick={() => {
                              handleLoadPreset(preset.id);
                              setShowPresetsModal(false);
                            }}
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer hover:scale-105 active:scale-95"
                          >
                            <Zap className="w-3.5 h-3.5 fill-current" />
                            <span>{tc('gallery.load')}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Modal Footer */}
              <div className={`p-4 border-t flex items-center justify-between ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                <span className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                  {tc('gallery.footer')}
                </span>
                <button
                  onClick={() => setShowPresetsModal(false)}
                  className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                    isDark ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-200 hover:bg-slate-300 text-slate-700'
                  }`}
                >
                  {tc('dialog.close')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* K-Map Modal */}
        {showKMapModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div className={`rounded-3xl max-w-4xl w-full shadow-2xl flex flex-col max-h-[90vh] overflow-hidden border animate-in fade-in zoom-in-95 duration-150 ${
              isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}>
              <div className={`px-6 py-4 border-b flex items-center justify-between ${isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-blue-500/15 text-blue-600 rounded-xl border border-blue-500/20">
                    <Calculator className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base">{tc('kmap.title')}</h3>
                    <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{tc('kmap.subtitle')}</p>
                  </div>
                </div>
                <button
                  data-kmap-close
                  onClick={() => setShowKMapModal(false)}
                  className={`p-2 rounded-xl cursor-pointer transition-colors ${isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-200 text-slate-500 hover:text-slate-900'}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="px-5 py-4 overflow-y-auto flex-1">
                <StandaloneKMapSolver isDark={isDark} />
              </div>
            </div>
          </div>
        )}

        {/* Number Converter Modal */}
        {showNumberConverterModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div className={`rounded-3xl max-w-4xl w-full shadow-2xl flex flex-col max-h-[90vh] overflow-hidden border animate-in fade-in zoom-in-95 duration-150 ${
              isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}>
              <div className={`px-6 py-4 border-b flex items-center justify-between ${isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-emerald-500/15 text-emerald-600 rounded-xl border border-emerald-500/20">
                    <Binary className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-base">{tc('converter.title')}</h3>
                    <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{tc('converter.subtitle')}</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowNumberConverterModal(false)}
                  className={`p-2 rounded-xl cursor-pointer transition-colors ${isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-200 text-slate-500 hover:text-slate-900'}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="px-5 py-4 overflow-y-auto flex-1">
                <StandaloneNumberConverter isDark={isDark} />
              </div>
            </div>
          </div>
        )}

        {/* About Modal */}
        {showAboutModal && (
          <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
            <div className={`rounded-3xl max-w-lg w-full shadow-2xl flex flex-col overflow-hidden border animate-in fade-in zoom-in-95 duration-150 ${
              isDark ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
            }`}>
              <div className={`p-6 border-b flex items-center justify-between ${isDark ? 'border-slate-800 bg-slate-950/60' : 'border-slate-200 bg-slate-50'}`}>
                <div className="flex items-center gap-3">
                  <div className="p-2.5 bg-blue-600/15 text-blue-600 rounded-2xl border border-blue-600/20">
                    <Cpu className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="font-bold text-lg">Logic Design Studio</h3>
                    <p className="text-xs text-blue-600 font-mono">{tc('about.version', { version: APP_VERSION })}</p>
                  </div>
                </div>
                <button
                  onClick={() => setShowAboutModal(false)}
                  className={`p-2 rounded-xl cursor-pointer transition-colors ${isDark ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-200 text-slate-500 hover:text-slate-900'}`}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className={`p-6 space-y-4 text-xs leading-relaxed ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
                <p>
                  {tc('about.body')}
                </p>
                <div className={`grid grid-cols-2 gap-2.5 p-3 rounded-2xl border font-mono text-[11px] ${
                  isDark ? 'bg-slate-950/80 border-slate-800 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}>
                  {(
                    [
                      ['simulation', 'about.featSim'],
                      ['soc', 'about.featCpu'],
                      ['ttl', 'about.featParts'],
                      ['hdl', 'about.featHdl'],
                      ['fpga', 'about.featFpga'],
                      ['lessons', 'about.featLessons'],
                    ] as const
                  ).map(([icon, key]) => (
                    <div key={key} className="flex items-center gap-2">
                      <ToolboxIcon id={icon} className="w-4 h-4 shrink-0" />
                      <span>{tc(key)}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className={`p-4 border-t flex justify-end ${isDark ? 'bg-slate-950/60 border-slate-800' : 'bg-slate-50 border-slate-200'}`}>
                <button
                  onClick={() => setShowAboutModal(false)}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-semibold cursor-pointer transition-colors shadow-xs"
                >
                  {tc('dialog.close')}
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  };

  return (
    <div className={desktopMode ? `w-screen h-screen overflow-hidden flex flex-col select-none transition-colors ${cadTheme === 'dark' ? 'bg-[#090D16] text-slate-100' : 'bg-slate-50 text-slate-900'}` : "space-y-6 max-w-7xl mx-auto"}>
      {desktopMode ? (
        <>
          {renderDesktopMenuBar()}
          {renderDesktopRibbon()}
        </>
      ) : (
        <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 shadow-xs space-y-6">
        {/* Title and Description */}
        <div className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
            <Cpu className="w-3.5 h-3.5" />
            <span>{tc('web.badge')}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            {tc('web.title')}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed max-w-4xl">
            {tc('web.introLead')}<strong>{tc('web.introStep')}</strong>{tc('web.introTail')}
          </p>
        </div>

        {/* Dedicated Presets Shelf (Açılır / Kapanır Akordeon & Arama Destekli) */}
        <div className="pt-4 border-t border-slate-100 space-y-3">
          {/* Header Row: Title, Badge, Selected Status, and Open/Close Toggle */}
          <div className="flex items-center justify-between flex-wrap gap-2">
            <button
              onClick={() => setIsPresetsExpanded(!isPresetsExpanded)}
              className="flex items-center gap-2.5 text-left group cursor-pointer focus:outline-none"
            >
              <div className="p-1.5 bg-blue-50 text-blue-700 rounded-lg group-hover:bg-blue-100 transition-colors">
                <BookOpen className="w-4 h-4" />
              </div>
              <span className="text-xs font-extrabold text-slate-800 uppercase tracking-wider group-hover:text-blue-600 transition-colors">
                {tc('web.presetsTitle')}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                {tc('web.presetCount', { presets: CIRCUIT_PRESETS.length })}
              </span>
              {selectedPresetId && (
                <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
                  {tc('web.presetLoaded', { name: CIRCUIT_PRESETS.find((p) => p.id === selectedPresetId)?.name.split('(')[0].trim() ?? '' })}
                </span>
              )}
            </button>

            {/* Expand / Collapse Button */}
            <button
              onClick={() => setIsPresetsExpanded(!isPresetsExpanded)}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <span>{isPresetsExpanded ? tc('web.hidePresets') : tc('web.showPresets')}</span>
              {isPresetsExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
          </div>

          {/* Collapsible Content */}
          {isPresetsExpanded && (
            <div className="space-y-3 pt-2 animate-in fade-in slide-in-from-top-2 duration-150">
              {/* Category Filter Pills & Search Input */}
              <div className="flex items-center justify-between flex-wrap gap-2.5 bg-slate-50 p-2.5 rounded-2xl border border-slate-200">
                <div className="flex items-center gap-1 bg-white p-1 rounded-xl text-xs font-semibold border border-slate-200 flex-wrap">
                  {[
                    { id: 'all' as const, label: tc('web.filterAll') },
                    { id: 'music_graphics' as const, label: tc('web.filterMusic') },
                    { id: 'arithmetic' as const, label: tc('web.filterArithmetic') },
                    { id: 'basic' as const, label: tc('web.filterBasic') },
                    { id: 'sequential' as const, label: tc('web.filterSequential') },
                    { id: 'bus' as const, label: tc('web.filterBus') },
                    { id: 'processor' as const, label: tc('web.filterProcessor') },
                    { id: 'gate_level' as const, label: tc('web.filterGateLevel') },
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setPresetFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg transition-colors cursor-pointer text-[11px] ${
                        presetFilter === f.id
                          ? 'bg-blue-600 text-white shadow-2xs font-bold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {/* Instant Search Bar */}
                <div className="relative flex-1 min-w-[180px] max-w-xs">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={presetSearchQuery}
                    onChange={(e) => setPresetSearchQuery(e.target.value)}
                    placeholder={tc('web.presetSearch')}
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500 transition-all shadow-2xs font-medium"
                  />
                  {presetSearchQuery && (
                    <button
                      onClick={() => setPresetSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
                    >
                      ✕
                    </button>
                  )}
                </div>
              </div>

              {/* Presets Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-2.5 max-h-[280px] overflow-y-auto p-1">
                {CIRCUIT_PRESETS
                  .filter((p) => {
                    const matchesCategory = presetFilter === 'all' || p.category === presetFilter;
                    const matchesSearch =
                      !presetSearchQuery.trim() ||
                      p.name.toLowerCase().includes(presetSearchQuery.toLowerCase()) ||
                      p.description.toLowerCase().includes(presetSearchQuery.toLowerCase());
                    return matchesCategory && matchesSearch;
                  })
                  .map((preset) => {
                    const isSelected = selectedPresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        onClick={() => {
                          handleLoadPreset(preset.id);
                        }}
                        className={`p-3 rounded-2xl text-left text-xs transition-all cursor-pointer flex flex-col justify-between border shadow-2xs ${
                          isSelected
                            ? 'bg-blue-50/90 border-blue-400 text-blue-950 ring-2 ring-blue-500/30'
                            : 'bg-white hover:bg-slate-50 text-slate-800 border-slate-200 hover:border-slate-300'
                        }`}
                        title={preset.description}
                      >
                        <div className="flex items-start gap-2">
                          <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${isSelected ? 'bg-blue-600' : 'bg-slate-400'}`} />
                          <div className="space-y-1">
                            <span className="font-bold leading-tight block">{preset.name}</span>
                            <span className="text-[10.5px] text-slate-500 line-clamp-2 leading-relaxed">
                              {preset.description}
                            </span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      </div>
      )}

      {/* Main Simulation Stage Card */}
      <div className={desktopMode ? "flex-1 w-full min-h-0 flex flex-row overflow-hidden relative" : `rounded-3xl border overflow-hidden flex flex-col transition-colors ${
        cadTheme === 'dark'
          ? 'bg-[#0B0F19] border-slate-800 shadow-2xl text-slate-100'
          : 'bg-white border-slate-200 shadow-xs text-slate-900'
      }`}>
        {desktopMode && showLeftToolbox && renderDesktopLeftToolbox()}

        <div className={desktopMode ? "flex-1 min-w-0 h-full flex flex-col overflow-hidden relative" : "flex flex-col w-full"}>
          {!desktopMode && (
            <>
              {/* Top Control Bar: Tier 1 - Simulation & Analysis Suite */}
        <div className={`px-4 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shadow-2xs transition-colors ${
          cadTheme === 'dark' ? 'bg-[#0F172A] border-slate-800' : 'bg-white border-slate-200'
        }`}>
          {/* Section 1: Core Simulation Engine Controls */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => setIsRunning(!isRunning)}
              className={`px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold flex items-center gap-2 cursor-pointer shadow-xs transition-all focus:outline-none select-none ${
                isRunning
                  ? 'bg-amber-500 hover:bg-amber-600 text-white active:scale-95'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white active:scale-95'
              }`}
            >
              {isRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{isRunning ? tc('sim.stop') : tc('sim.run')}</span>
            </button>

            <button
              onClick={handleSingleStep}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border shadow-2xs flex items-center gap-1.5 cursor-pointer transition-colors select-none ${
                cadTheme === 'dark'
                  ? 'bg-slate-800 hover:bg-slate-700 text-blue-300 border-slate-700'
                  : 'bg-slate-50 hover:bg-blue-50 text-blue-700 border-slate-200'
              }`}
              title={tc('toolbar.stepTip')}
            >
              <StepForward className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tc('toolbar.step')}</span>
            </button>

            {/* Clock Frequency Segmented Control */}
            <div className={`flex items-center gap-1 p-0.5 rounded-xl border text-xs ${
              cadTheme === 'dark'
                ? 'bg-slate-800/90 border-slate-700 text-slate-300'
                : 'bg-slate-100/80 border-slate-200 text-slate-600'
            }`}>
              <span className="px-1.5 text-[11px] font-semibold flex items-center gap-1">
                <Activity className="w-3 h-3 text-blue-500" />
                <span className="hidden md:inline">{tc('toolbar.clock')}</span>
              </span>
              {CLOCK_BUTTON_RATES.map((hz) => (
                <button
                  key={hz}
                  onClick={() => setClockHz(hz)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer transition-colors outline-none focus:outline-none focus:ring-0 focus-visible:outline-none select-none ${
                    clockHz === hz
                      ? cadTheme === 'dark'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-white text-blue-700 shadow-xs'
                      : cadTheme === 'dark'
                      ? 'text-slate-400 hover:text-slate-100'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {formatHz(hz, true)}
                </button>
              ))}
              <ClockRateSelect
                clockHz={clockHz}
                setClockHz={setClockHz}
                dataName="data-web-clock-more"
                editRequest={clockCustomRequest}
                classFor={(active) =>
                  `px-1.5 py-1 rounded-lg text-[11px] font-mono font-bold cursor-pointer outline-none focus:outline-none focus:ring-0 border-0 ${
                    active
                      ? cadTheme === 'dark'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-white text-blue-700 shadow-xs'
                      : cadTheme === 'dark'
                      ? 'bg-transparent text-slate-400 hover:text-slate-100'
                      : 'bg-transparent text-slate-500 hover:text-slate-800'
                  }`
                }
              />
            </div>

            {/* Timing mode and delay noise (Aşama 7g-3), saved with the project */}
            <div className={`flex items-center gap-1 p-0.5 rounded-xl border text-xs ${
              cadTheme === 'dark'
                ? 'bg-slate-800/90 border-slate-700 text-slate-300'
                : 'bg-slate-100/80 border-slate-200 text-slate-600'
            }`}>
              <span className="px-1.5 text-[11px] font-semibold flex items-center gap-1">
                <Timer className="w-3 h-3 text-blue-500" />
                <span className="hidden md:inline">{tc('toolbar.timing')}</span>
              </span>
              {(['unit', 'timed', 'fast'] as const).map((mode) => (
                <button
                  key={mode}
                  data-web-timing={mode}
                  onClick={() => changeSimSettings({ timing: mode })}
                  title={tc(TIMING_KEYS[mode].menuTip)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors outline-none focus:outline-none focus:ring-0 focus-visible:outline-none select-none ${
                    simSettings.timing === mode
                      ? cadTheme === 'dark'
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'bg-white text-blue-700 shadow-xs'
                      : cadTheme === 'dark'
                      ? 'text-slate-400 hover:text-slate-100'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tc(TIMING_KEYS[mode].status)}
                </button>
              ))}
              <button
                data-web-noise
                disabled={simSettings.timing !== 'timed'}
                aria-pressed={simSettings.noise}
                onClick={() => changeSimSettings({ noise: !simSettings.noise })}
                title={tc('menu.delayNoiseTip')}
                className={`px-2 py-1 rounded-lg text-[11px] font-bold transition-colors outline-none focus:outline-none focus:ring-0 focus-visible:outline-none select-none ${
                  simSettings.timing !== 'timed'
                    ? 'text-slate-400 opacity-50 cursor-not-allowed'
                    : simSettings.noise
                    ? cadTheme === 'dark'
                      ? 'bg-blue-600 text-white shadow-xs cursor-pointer'
                      : 'bg-white text-blue-700 shadow-xs cursor-pointer'
                    : cadTheme === 'dark'
                    ? 'text-slate-400 hover:text-slate-100 cursor-pointer'
                    : 'text-slate-500 hover:text-slate-800 cursor-pointer'
                }`}
              >
                {tc('toolbar.noise')}
              </button>
              {simSettings.timing === 'fast' && fastFallback && (
                <span
                  data-web-fast-fallback
                  title={tc('status.fastFallbackTip')}
                  className={`px-1.5 text-[11px] font-semibold cursor-help ${cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'}`}
                >
                  {tc('status.fastFallback')}
                </span>
              )}
              {simSettings.timing === 'fast' && !fastFallback && fastOnEngine && (
                <span
                  data-web-fast-engine
                  title={tc('status.fastEngineTip')}
                  className={`px-1.5 text-[11px] font-semibold cursor-help ${cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'}`}
                >
                  {tc('status.fastEngine')}
                </span>
              )}
              {clockLagNote && (
                <span
                  data-web-clock-lag
                  title={clockLagNote.tip}
                  className={`px-1.5 text-[11px] font-semibold cursor-help ${cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'}`}
                >
                  {clockLagNote.text}
                </span>
              )}
              {rv32iHaltNote && (
                <span
                  data-web-rv32i-halt
                  title={rv32iHaltNote.tip}
                  className={`px-1.5 text-[11px] font-semibold cursor-help ${
                    rv32iHaltNote.ok ? (cadTheme === 'dark' ? 'text-emerald-400' : 'text-emerald-600') : cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'
                  }`}
                >
                  {rv32iHaltNote.text}
                </span>
              )}
            </div>
          </div>

          {/* Section 2: Analysis & Engineering Suite */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400 hidden xl:inline-block mr-1">
              {tc('toolbar.analysisSuite')}
            </span>

            {/* Truth Table */}
            <button
              onClick={() => setShowTruthTable(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-indigo-950/60 hover:bg-indigo-900/80 text-indigo-300 border-indigo-800/60'
                  : 'bg-indigo-50/80 hover:bg-indigo-100 text-indigo-700 border-indigo-200/80'
              }`}
              title={tc('toolbar.truthTableTip')}
            >
              <Table className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">{tc('toolbar.truthTable')}</span>
              <span className="sm:hidden">{tc('webbar.tableShort')}</span>
            </button>

            {/* Boolean Logic Synthesizer */}
            <button
              onClick={() => setShowSynthesizer(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-amber-950/60 hover:bg-amber-900/80 text-amber-300 border-amber-800/60'
                  : 'bg-amber-50/80 hover:bg-amber-100 text-amber-800 border-amber-200/80'
              }`}
              title={tc('toolbar.synthTip')}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">{tc('toolbar.synth')}</span>
              <span className="sm:hidden">{tc('webbar.synthShort')}</span>
            </button>

            {/* Scope / Waveform */}
            <button
              onClick={() => setShowWaveform((prev) => !prev)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                showWaveform
                  ? 'bg-slate-900 text-cyan-300 border-slate-700'
                  : cadTheme === 'dark'
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              title={tc('toolbar.scopeTip')}
            >
              <Activity className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">{tc('toolbar.scope')}</span>
              <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
            </button>

            {/* HDL & FPGA */}
            <button
              onClick={() => {
                setHdlActiveTab('verilog');
                setShowHdlModal(true);
              }}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-300 border-emerald-800/60'
                  : 'bg-emerald-50/80 hover:bg-emerald-100 text-emerald-800 border-emerald-200/80'
              }`}
              title={tc('toolbar.hdlTip')}
            >
              <FileCode className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden lg:inline">HDL & FPGA</span>
              <span className="lg:hidden">HDL</span>
            </button>

            {/* FSM Designer */}
            <button
              onClick={() => setShowFsmModal(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-pink-950/60 hover:bg-pink-900/80 text-pink-300 border-pink-800/60'
                  : 'bg-pink-50/80 hover:bg-pink-100 text-pink-700 border-pink-200/80'
              }`}
              title={tc('toolbar.fsmTip')}
            >
              <Workflow className="w-3.5 h-3.5 text-pink-400" />
              <span className="hidden md:inline">{tc('toolbar.fsm')}</span>
              <span className="md:hidden">FSM</span>
            </button>

            {/* Testbench */}
            <button
              onClick={() => {
                if (!testbenchText) handleAutoGenerateTestbench();
                setShowTestbenchModal(true);
              }}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-violet-950/60 hover:bg-violet-900/80 text-violet-300 border-violet-800/60'
                  : 'bg-violet-50/80 hover:bg-violet-100 text-violet-700 border-violet-200/80'
              }`}
              title={tc('toolbar.testbenchTip')}
            >
              <FlaskConical className="w-3.5 h-3.5 text-violet-400" />
              <span className="hidden md:inline">Testbench</span>
            </button>

            {/* Hex Memory Matrix */}
            <button
              onClick={() => handleOpenHexEditor()}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-sky-950/60 hover:bg-sky-900/80 text-sky-300 border-sky-800/60'
                  : 'bg-sky-50/80 hover:bg-sky-100 text-sky-800 border-sky-200/80'
              }`}
              title={tc('toolbar.hexTip')}
            >
              <Binary className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden md:inline">{tc('toolbar.hex')}</span>
            </button>

            {/* The RV32I template's C / C++ program window: edit, load an ELF (C-4b; the desktop menu has it under Tools) */}
            <button
              data-rv32i-program-open-web
              onClick={() => setShowRv32iProgram(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60'
                  : 'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80'
              }`}
              title={tRv32iProgram('menu')}
            >
              <Code2 className="w-3.5 h-3.5 text-blue-400" />
              <span className="hidden md:inline">C / C++</span>
            </button>
            {/* The own-processor program window (v2.0 B) */}
            <button
              data-own-isa-open-web
              onClick={() => setShowOwnIsa(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-violet-950/60 hover:bg-violet-900/80 text-violet-300 border-violet-800/60'
                  : 'bg-violet-50/80 hover:bg-violet-100 text-violet-700 border-violet-200/80'
              }`}
              title={tOwnIsa('menu')}
            >
              <Cpu className="w-3.5 h-3.5 text-violet-400" />
              <span className="hidden md:inline">ISA</span>
            </button>
            {/* The RV32I debugger (C-5) */}
            <button
              data-rv32i-debug-open-web
              onClick={() => setShowRv32iDebug(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60'
                  : 'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80'
              }`}
              title={tRv32iDebug('menu')}
            >
              <Bug className="w-3.5 h-3.5 text-blue-400" />
            </button>

            {/* Circuit Statistics & CMOS Transistor Report */}
            <button
              onClick={handleOpenStatsModal}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-blue-950/60 hover:bg-blue-900/80 text-blue-300 border-blue-800/60'
                  : 'bg-blue-50/80 hover:bg-blue-100 text-blue-700 border-blue-200/80'
              }`}
              title={tc('toolbar.statsTip')}
            >
              <BarChart3 className="w-3.5 h-3.5 text-blue-400" />
              <span className="hidden xl:inline">{tc('toolbar.stats')}</span>
              <span className="xl:hidden">{tc('webbar.statsShort')}</span>
            </button>
          </div>

          {/* Section 3: Subcircuits, Datasheets & Persistence */}
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              onClick={() => setShowSubcircuitModal(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-blue-950/70 hover:bg-blue-900/90 text-blue-300 border-blue-800/60'
                  : 'bg-gradient-to-r from-blue-50 to-indigo-50 hover:from-blue-100 hover:to-indigo-100 text-blue-800 border-blue-200'
              }`}
              title={tc('toolbar.packTip')}
            >
              <Package className="w-3.5 h-3.5 text-blue-400" />
              <span className="hidden sm:inline">{tc('toolbar.pack')}</span>
            </button>

            <button
              onClick={() => setShowDatasheetModal(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              title={tc('toolbar.datasheetsTip')}
            >
              <FileText className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">Datasheets</span>
            </button>

            {/* Save / Load / Export cluster */}
            <div className={`flex items-center gap-0.5 p-1 rounded-xl border shadow-2xs ${
              cadTheme === 'dark' ? 'bg-slate-800/90 border-slate-700' : 'bg-slate-100/90 border-slate-200'
            }`}>
              <button
                onClick={handleExportJSON}
                className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  cadTheme === 'dark' ? 'text-slate-300 hover:text-white hover:bg-slate-700' : 'text-slate-700 hover:text-blue-700 hover:bg-white'
                }`}
                title={tc('webbar.saveJsonTip')}
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden md:inline">{tc('webbar.save')}</span>
              </button>
              <button
                onClick={() => fileInputRef.current?.click()}
                className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  cadTheme === 'dark' ? 'text-slate-300 hover:text-white hover:bg-slate-700' : 'text-slate-700 hover:text-blue-700 hover:bg-white'
                }`}
                title={tc('webbar.loadJsonTip')}
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden md:inline">{tc('webbar.load')}</span>
              </button>
              <button
                onClick={handleExportPNG}
                className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  cadTheme === 'dark' ? 'text-slate-300 hover:text-emerald-400 hover:bg-slate-700' : 'text-slate-700 hover:text-emerald-700 hover:bg-white'
                }`}
                title={tc('webbar.pngTip')}
              >
                <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden md:inline">PNG</span>
              </button>
              <button
                onClick={handleExportSVG}
                className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  cadTheme === 'dark' ? 'text-slate-300 hover:text-indigo-400 hover:bg-slate-700' : 'text-slate-700 hover:text-indigo-700 hover:bg-white'
                }`}
                title={tc('webbar.svgTip')}
              >
                <Download className="w-3.5 h-3.5 text-indigo-400" />
                <span className="hidden md:inline">SVG</span>
              </button>
            </div>
          </div>
        </div>

        {/* Top Control Bar: Tier 2 - Canvas Tools & Editing Operations (Strict non-jumping stable row) */}
        <div className={`px-4 py-2 border-b flex flex-wrap items-center justify-between gap-2.5 text-xs transition-colors ${
          cadTheme === 'dark' ? 'bg-[#090D16] border-slate-800 text-slate-300' : 'bg-slate-50/95 border-slate-200 text-slate-700'
        }`}>
          {/* Left: History & Search */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Undo / Redo */}
            <div className={`flex items-center gap-0.5 p-0.5 rounded-xl border shadow-2xs ${
              cadTheme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
            }`}>
              <button
                onClick={handleUndo}
                disabled={historyStack.length === 0}
                className={`p-1.5 sm:px-2 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors select-none ${
                  historyStack.length > 0
                    ? cadTheme === 'dark'
                      ? 'text-slate-200 hover:text-blue-400 hover:bg-slate-700 cursor-pointer'
                      : 'text-slate-700 hover:text-blue-700 hover:bg-slate-100 cursor-pointer'
                    : 'text-slate-400 opacity-40 cursor-not-allowed'
                }`}
                title={tc('webbar.undoTip')}
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{tc('webbar.undo')}</span>
              </button>
              <button
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                className={`p-1.5 sm:px-2 rounded-lg text-xs font-semibold flex items-center gap-1 transition-colors select-none ${
                  redoStack.length > 0
                    ? cadTheme === 'dark'
                      ? 'text-slate-200 hover:text-blue-400 hover:bg-slate-700 cursor-pointer'
                      : 'text-slate-700 hover:text-blue-700 hover:bg-slate-100 cursor-pointer'
                    : 'text-slate-400 opacity-40 cursor-not-allowed'
                }`}
                title={tc('webbar.redoTip')}
              >
                <Redo2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{tc('webbar.redo')}</span>
              </button>
            </div>

            {/* Spotlight / Command Palette */}
            <button
              onClick={() => {
                setShowCommandPalette(true);
                setPaletteQuery('');
                setPaletteIndex(0);
              }}
              className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-medium flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs border border-slate-700"
              title={tc('webbar.searchTip')}
            >
              <Search className="w-3.5 h-3.5 text-blue-400" />
              <span>{tc('webbar.search')}</span>
              <kbd className="hidden sm:inline-block px-1.5 py-0.2 bg-slate-800 border border-slate-700 rounded text-[10px] font-mono text-slate-300">Ctrl+K</kbd>
            </button>

            {/* Contention Alert */}
            {hasConflictError && (
              <div className="px-2.5 py-1 bg-rose-500/10 text-rose-400 border border-rose-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 animate-pulse shadow-2xs">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                <span>{tc('webbar.shortCircuit')}</span>
              </div>
            )}

            {/* Oscillation Alert */}
            {hasOscillation && (
              <div
                className="px-2.5 py-1 bg-rose-500/10 text-rose-400 border border-rose-500/30 rounded-xl text-xs font-bold flex items-center gap-1.5 animate-pulse shadow-2xs"
                title={tc('webbar.oscillationTip')}
              >
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                <span>{tc('webbar.oscillation')}</span>
              </div>
            )}
          </div>

          {/* Center/Right: Canvas Display, Routing & Step 5 Theme Toggle */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Snap to Grid */}
            <button
              onClick={() => setSnapToGrid(!snapToGrid)}
              className={`px-2.5 py-1 rounded-xl font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs ${
                snapToGrid
                  ? cadTheme === 'dark'
                    ? 'bg-indigo-950/60 text-indigo-300 border-indigo-800/60'
                    : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  : cadTheme === 'dark'
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-400 border-slate-700'
                  : 'bg-white hover:bg-slate-100 text-slate-500 border-slate-200'
              }`}
              title={tc('webbar.snapTip')}
            >
              <Grid className="w-3.5 h-3.5" />
              <span>{snapToGrid ? tc('webbar.snapOn') : tc('webbar.snapOff')}</span>
            </button>

            {/* Step 5: CAD Engineering Theme Toggle (Açık vs Koyu CAD / Neon Hatlar) */}
            <button
              onClick={toggleCadTheme}
              className={`px-2.5 py-1 rounded-xl font-semibold border flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs select-none ${
                cadTheme === 'dark'
                  ? 'bg-amber-400/10 text-amber-300 border-amber-400/30 hover:bg-amber-400/20'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              title={tc('webbar.themeTip')}
            >
              {cadTheme === 'dark' ? <Moon className="w-3.5 h-3.5 text-amber-300" /> : <Sun className="w-3.5 h-3.5 text-amber-500" />}
              <span>{cadTheme === 'dark' ? tc('webbar.darkCad') : tc('webbar.lightCad')}</span>
            </button>

            {/* Annotation Buttons */}
            <div className={`flex items-center gap-0.5 p-0.5 rounded-xl border shadow-2xs ${
              cadTheme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
            }`}>
              <button
                onClick={() => handleAddAnnotation('frame')}
                className={`px-2 py-1 rounded-lg font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  cadTheme === 'dark' ? 'text-slate-300 hover:text-blue-400 hover:bg-slate-700' : 'text-slate-700 hover:text-blue-700 hover:bg-blue-50'
                }`}
                title={tc('palette.addFrame')}
              >
                <Square className="w-3.5 h-3.5 text-blue-500" />
                <span className="hidden sm:inline">{tc('webbar.frame')}</span>
              </button>
              <button
                onClick={() => handleAddAnnotation('note')}
                className={`px-2 py-1 rounded-lg font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                  cadTheme === 'dark' ? 'text-slate-300 hover:text-amber-400 hover:bg-slate-700' : 'text-slate-700 hover:text-amber-700 hover:bg-amber-50'
                }`}
                title={tc('palette.addNote')}
              >
                <StickyNote className="w-3.5 h-3.5 text-amber-400" />
                <span className="hidden sm:inline">{tc('webbar.note')}</span>
              </button>
            </div>

            {/* Audio Mute/Unmute */}
            <button
              onClick={() => setIsSoundMuted(!isSoundMuted)}
              className={`p-1.5 sm:px-2.5 sm:py-1 rounded-xl font-semibold border flex items-center gap-1 cursor-pointer transition-colors shadow-2xs ${
                isSoundMuted
                  ? 'bg-rose-500/10 text-rose-400 border-rose-500/30'
                  : cadTheme === 'dark'
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              data-web-sound
              title={`${isSoundMuted ? tc('webbar.unmute') : tc('webbar.mute')}\n${tc('menu.soundRateNote', { hz: formatHz(SOUND_MAX_HZ) })}`}
            >
              {isSoundMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5 text-blue-500" />}
              <span className="hidden sm:inline">{isSoundMuted ? tc('webbar.muted') : tc('webbar.sound')}</span>
              {soundRateMutedShown && !isSoundMuted && (
                <span data-web-sound-rate className={`text-[10px] font-semibold ${cadTheme === 'dark' ? 'text-amber-400' : 'text-amber-600'}`}>
                  {tc('webbar.soundRateMuted', { hz: formatHz(SOUND_MAX_HZ) })}
                </span>
              )}
            </button>

            {/* Reset Canvas / Load Preset */}
            <button
              onClick={() => {
                if (selectedPresetId) handleLoadPreset(selectedPresetId);
                else handleClearCanvas();
              }}
              className={`px-2 py-1 rounded-xl font-semibold border flex items-center gap-1 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              title={tc('webbar.resetTip')}
            >
              <RotateCcw className="w-3 h-3 text-slate-400" />
              <span className="hidden sm:inline">{tc('webbar.reset')}</span>
            </button>

            {/* Clear Canvas */}
            <button
              onClick={handleClearCanvas}
              className={`px-2 py-1 rounded-xl font-semibold border flex items-center gap-1 cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-slate-800 hover:bg-rose-950/60 text-slate-300 hover:text-rose-300 border-slate-700 hover:border-rose-800'
                  : 'bg-white hover:bg-rose-50 text-slate-700 hover:text-rose-700 border-slate-200 hover:border-rose-200'
              }`}
              title={tc('webbar.clearTip')}
            >
              <span>{tc('webbar.clear')}</span>
            </button>

            {/* Shortcuts Guide */}
            <button
              onClick={() => setShowShortcutsModal(true)}
              className={`p-1.5 rounded-xl border flex items-center justify-center cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-300 border-slate-700'
                  : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
              }`}
              title={tc('webbar.shortcutsTip')}
            >
              <Keyboard className="w-3.5 h-3.5 text-indigo-400" />
            </button>
          </div>
        </div>

        {/* Component Palette Bar (Add Components) - Fixed Height & Non-Jumping */}
        <div className={`px-4 py-2 border-b flex flex-col gap-1.5 select-none transition-colors ${
          cadTheme === 'dark' ? 'bg-[#0F172A] border-slate-800 text-slate-200' : 'bg-white border-slate-200 text-slate-800'
        }`}>
          {/* Top row: Category Selector Tabs & Quick Search */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 shrink-0 mr-1">
                <Plus className="w-3.5 h-3.5 text-blue-500" /> {tc('webbar.parts')}
              </span>

              {/* Category tabs */}
              {!paletteSearch.trim() && (
                <div className={`flex items-center gap-1 p-0.5 rounded-xl border text-xs shrink-0 ${
                  cadTheme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-slate-100 border-slate-200'
                }`}>
                  {[
                    { id: 'gates' as const, label: tc('webcat.gates') },
                    { id: 'inputs' as const, label: tc('webcat.inputs') },
                    { id: 'outputs' as const, label: tc('webcat.outputs') },
                    { id: 'combinational' as const, label: tc('webcat.combinational') },
                    { id: 'arithmetic' as const, label: tc('webcat.arithmetic') },
                    { id: 'sequential' as const, label: tc('webcat.sequential') },
                    { id: 'ttl' as const, label: tc('webcat.ttl') },
                    { id: 'custom' as const, label: tc('webcat.custom', { ics: customSubcircuits.length }) },
                  ].map((cat) => (
                    <button
                      key={cat.id}
                      onClick={() => setActiveCategory(cat.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-all cursor-pointer focus:outline-none select-none whitespace-nowrap ${
                        activeCategory === cat.id
                          ? cadTheme === 'dark'
                            ? 'bg-blue-600 text-white font-bold shadow-xs'
                            : 'bg-white text-blue-700 shadow-2xs font-bold'
                          : cadTheme === 'dark'
                          ? 'text-slate-400 hover:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Search Input */}
            <div className="relative shrink-0">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder={tc('webbar.partSearch')}
                value={paletteSearch}
                onChange={(e) => setPaletteSearch(e.target.value)}
                className={`pl-8 pr-7 py-1 rounded-xl text-xs focus:outline-hidden focus:ring-2 focus:ring-blue-500 w-44 sm:w-56 font-medium border ${
                  cadTheme === 'dark'
                    ? 'bg-slate-800/90 border-slate-700 text-slate-100 placeholder:text-slate-500'
                    : 'bg-slate-50 border-slate-200 text-slate-800 placeholder:text-slate-400'
                }`}
              />
              {paletteSearch && (
                <button
                  onClick={() => setPaletteSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer p-0.5"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Bottom row: Component Buttons in a strictly fixed-height, smooth horizontal track */}
          <div className="relative flex items-center w-full">
            {/* Scroll Left Button */}
            <button
              onClick={() => scrollPalette('left')}
              className={`shrink-0 w-6 h-8 mr-1 rounded-lg flex items-center justify-center cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark' ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
              }`}
              title={tc('webbar.scrollLeft')}
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>

            {/* Scrollable Track - STRICT CONSTANT HEIGHT TO PREVENT CANVAS JUMPING */}
            <div
              ref={paletteScrollRef}
              onWheel={(e) => {
                if (e.deltaY !== 0 && paletteScrollRef.current) {
                  paletteScrollRef.current.scrollLeft += e.deltaY;
                }
              }}
              className="h-8 min-h-[32px] max-h-[32px] flex items-center gap-1.5 overflow-x-auto scrollbar-none flex-nowrap w-full scroll-smooth py-0"
            >
              {activeCategory === 'custom' && !paletteSearch.trim() ? (
                <>
                  {/* Project Sheets that can be instantiated as ICs */}
                  {sheets.filter((s) => s.id !== activeSheetId).map((sheet) => (
                    <button
                      key={`sheet_btn_${sheet.id}`}
                      onClick={() => handleAddSheetAsSubcircuit(sheet)}
                      className="shrink-0 h-8 px-2.5 bg-indigo-900 hover:bg-indigo-800 text-white rounded-lg border border-indigo-700 hover:border-indigo-400 flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs whitespace-nowrap active:scale-95"
                      title={tc('webbar.sheetChipTip', { name: sheet.name })}
                    >
                      <span className="px-1 py-0.2 bg-indigo-500 text-white rounded text-[10px] font-mono font-bold">
                        {tc('palette.tagSheet')}
                      </span>
                      <span className="text-xs font-bold text-indigo-100">{sheet.name}</span>
                      <Layers className="w-3 h-3 text-indigo-300" />
                    </button>
                  ))}

                  {customSubcircuits.map((sub) => (
                    <div
                      key={sub.id}
                      onClick={() => handleAddSubcircuit(sub)}
                      className="shrink-0 h-8 px-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg border border-slate-700 hover:border-blue-400 flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs group whitespace-nowrap active:scale-95"
                      title={tc('webbar.icTip', { description: sub.description, inputs: sub.ports.filter((p) => p.type === 'input').length, outputs: sub.ports.filter((p) => p.type === 'output').length })}
                    >
                      <span className="px-1 py-0.2 bg-blue-600/90 text-blue-100 rounded text-[10px] font-mono font-black">
                        {sub.chipCode || 'IC'}
                      </span>
                      <span className="text-xs font-bold text-slate-200">{sub.name}</span>
                      <span className="text-[10px] text-slate-400 font-mono">
                        {sub.ports.filter((p) => p.type === 'input').length}in/{sub.ports.filter((p) => p.type === 'output').length}out
                      </span>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setAppearanceEditDefId(sub.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-blue-300 text-slate-400 transition-opacity ml-1"
                        title={tc('side.editAppearance')}
                      >
                        <Shapes className="w-3 h-3" />
                      </button>
                      {!sub.id.startsWith('sub_builtin_') && (
                        <button
                          onClick={(e) => handleDeleteSubcircuit(sub.id, e)}
                          className="opacity-0 group-hover:opacity-100 p-0.5 hover:text-rose-400 text-slate-400 transition-opacity ml-1"
                          title={tc('webbar.deleteIc')}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    onClick={() => setShowSubcircuitModal(true)}
                    className={`shrink-0 h-8 px-2.5 text-xs font-bold rounded-lg border border-dashed flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs whitespace-nowrap active:scale-95 ${
                      cadTheme === 'dark'
                        ? 'bg-blue-950/40 hover:bg-blue-900/60 text-blue-300 border-blue-700/60'
                        : 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-300'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{tc('webbar.packNew')}</span>
                  </button>
                </>
              ) : (
                <>
                  {Object.values(COMPONENT_CATALOG)
                    .filter((meta) => {
                      if (meta.type === 'subcircuit') return false;
                      if (paletteSearch.trim()) {
                        const q = paletteSearch.toLowerCase();
                        return (
                          meta.name.toLowerCase().includes(q) ||
                          meta.type.toLowerCase().includes(q) ||
                          meta.description.toLowerCase().includes(q)
                        );
                      }
                      return meta.category === activeCategory;
                    })
                    .map((meta) => {
                      const compact = compactNameOf(meta.type);
                      return (
                        <button
                          key={meta.type}
                          onClick={() => handleAddComponent(meta.type)}
                          className={`shrink-0 h-8 px-2.5 text-xs font-semibold rounded-lg border flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs select-none whitespace-nowrap active:scale-95 ${
                            cadTheme === 'dark'
                              ? 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700 hover:border-blue-400'
                              : 'bg-slate-50 hover:bg-blue-50 text-slate-800 hover:text-blue-700 border-slate-200 hover:border-blue-300'
                          }`}
                          title={`${meta.name}: ${meta.description}`}
                        >
                          <span>{compact?.label || meta.name}</span>
                          {compact?.badge && (
                            <span className={`px-1 py-0.2 text-[10px] font-mono font-bold rounded ${
                              cadTheme === 'dark'
                                ? 'bg-slate-900 text-blue-400'
                                : 'bg-slate-200/80 text-slate-500 group-hover:bg-blue-100 group-hover:text-blue-700'
                            }`}>
                              {compact.badge}
                            </span>
                          )}
                        </button>
                      );
                    })}

                  {/* Also include custom subcircuits in search matches if user types search query */}
                  {paletteSearch.trim() &&
                    customSubcircuits
                      .filter((sub) => {
                        const q = paletteSearch.toLowerCase();
                        return (
                          sub.name.toLowerCase().includes(q) ||
                          (sub.chipCode && sub.chipCode.toLowerCase().includes(q)) ||
                          sub.description.toLowerCase().includes(q)
                        );
                      })
                      .map((sub) => (
                        <button
                          key={sub.id}
                          onClick={() => handleAddSubcircuit(sub)}
                          className="shrink-0 h-8 px-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg border border-slate-700 flex items-center gap-1.5 cursor-pointer transition-all shadow-2xs whitespace-nowrap active:scale-95"
                          title={sub.description}
                        >
                          <span className="px-1.5 py-0.2 bg-blue-600 text-white rounded text-[10px] font-mono font-bold">
                            {sub.chipCode}
                          </span>
                          <span className="text-xs font-bold">{sub.name}</span>
                        </button>
                      ))}
                </>
              )}
            </div>

            {/* Scroll Right Button */}
            <button
              onClick={() => scrollPalette('right')}
              className={`shrink-0 w-6 h-8 ml-1 rounded-lg flex items-center justify-center cursor-pointer transition-colors shadow-2xs ${
                cadTheme === 'dark' ? 'bg-slate-800 hover:bg-slate-700 text-slate-300' : 'bg-slate-100 hover:bg-slate-200 text-slate-600'
              }`}
              title={tc('webbar.scrollRight')}
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        </>
          )}

        {/* Multi-Sheet Project Workspace Tabs Header */}
        <div className={`border-b px-4 py-2 flex flex-wrap items-center justify-between gap-3 select-none transition-colors ${
          cadTheme === 'dark' ? 'bg-[#090D16] border-slate-800 text-slate-300' : 'bg-slate-100/90 border-slate-200 text-slate-600'
        }`}>
          {/* Left: Sheet Tabs List */}
          <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 max-w-full">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1 mr-1">
              <Layers className="w-3.5 h-3.5 text-blue-500" />
              {tc('webbar.sheets')}
            </span>

            {sheets.map((sheet) => {
              const isActive = sheet.id === activeSheetId;
              const isEditing = editingSheetId === sheet.id;

              return (
                <div
                  key={sheet.id}
                  data-sheet-tab={sheet.id}
                  data-sheet-active={isActive}
                  onClick={() => !isEditing && handleSwitchSheet(sheet.id)}
                  className={`group flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer transition-all border ${
                    isActive
                      ? cadTheme === 'dark'
                        ? 'bg-slate-800 text-blue-400 border-blue-500/50 shadow-xs'
                        : 'bg-white text-blue-700 border-blue-300 shadow-xs'
                      : cadTheme === 'dark'
                      ? 'bg-slate-900/60 text-slate-400 border-slate-800 hover:bg-slate-800 hover:text-slate-200'
                      : 'bg-slate-200/60 text-slate-600 border-slate-200/80 hover:bg-white hover:text-slate-800'
                  }`}
                >
                  <FileText className={`w-3.5 h-3.5 ${isActive ? 'text-blue-500' : 'text-slate-400'}`} />

                  {isEditing ? (
                    <input
                      autoFocus
                      type="text"
                      value={editingSheetName}
                      onChange={(e) => setEditingSheetName(e.target.value)}
                      onBlur={() => handleRenameSheet(sheet.id, editingSheetName)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameSheet(sheet.id, editingSheetName);
                        if (e.key === 'Escape') setEditingSheetId(null);
                      }}
                      className="px-1.5 py-0.5 bg-blue-50 border border-blue-400 rounded text-xs font-bold text-blue-900 outline-none w-28"
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <span
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setEditingSheetId(sheet.id);
                        setEditingSheetName(sheet.name);
                      }}
                      title={tc('webbar.sheetRenameHint')}
                      className="max-w-[120px] truncate"
                    >
                      {sheet.name}
                    </span>
                  )}

                  {/* Tab Actions */}
                  {isActive && !isEditing && (
                    <div className="flex items-center gap-1 ml-0.5">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingSheetId(sheet.id);
                          setEditingSheetName(sheet.name);
                        }}
                        className="p-0.5 hover:text-blue-400 text-blue-300/80 rounded hover:bg-blue-500/10"
                        title={tc('webbar.sheetRename')}
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDuplicateSheet(sheet.id);
                        }}
                        className="p-0.5 hover:text-blue-400 text-blue-300/80 rounded hover:bg-blue-500/10"
                        title={tc('webbar.sheetDuplicate')}
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                  )}

                  {sheets.length > 1 && !isEditing && (
                    pendingDeleteSheetId === sheet.id ? (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteSheet(sheet.id);
                        }}
                        className="px-1.5 py-0.5 ml-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-bold"
                        title={tc('webbar.sheetDeleteConfirmTip')}
                      >
                        {tc('webbar.sheetDeleteConfirm')}
                      </button>
                    ) : (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteSheet(sheet.id);
                        }}
                        className="p-0.5 hover:text-rose-400 text-slate-400 rounded hover:bg-rose-500/10 ml-0.5"
                        title={tc('webbar.sheetDelete')}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )
                  )}
                </div>
              );
            })}

            {/* Add New Sheet Button */}
            <button
              data-sheet-add
              onClick={handleAddSheet}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold border border-dashed transition-all cursor-pointer shadow-2xs ${
                cadTheme === 'dark'
                  ? 'bg-slate-800/80 hover:bg-slate-800 text-slate-300 hover:text-blue-400 border-slate-700 hover:border-blue-500'
                  : 'bg-white hover:bg-blue-50 text-slate-600 hover:text-blue-700 border-slate-300 hover:border-blue-400'
              }`}
              title={tc('webbar.sheetAddTip')}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{tc('webbar.sheetAdd')}</span>
            </button>
          </div>

          {/* Right: Quick Sheet Controls & Stats */}
          <div className="flex items-center gap-3 text-xs font-medium text-slate-400">
            <div className={`flex items-center gap-2 px-2.5 py-1 rounded-lg border shadow-2xs ${
              cadTheme === 'dark' ? 'bg-slate-800 border-slate-700' : 'bg-white border-slate-200'
            }`}>
              <span className={`font-mono font-bold ${cadTheme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>{components.length}</span>
              <span className="text-[11px] text-slate-400">{tc('webbar.gatesCount')}</span>
              <span className="text-slate-400 opacity-50">|</span>
              <span className={`font-mono font-bold ${cadTheme === 'dark' ? 'text-slate-200' : 'text-slate-700'}`}>{wires.length}</span>
              <span className="text-[11px] text-slate-400">{tc('webbar.wiresCount')}</span>
            </div>

            {/* Wire Crossing Jumper Toggle */}
            
          </div>
        </div>

        {/* Interactive SVG Canvas */}
        <div
          ref={canvasContainerRefCb}
          data-canvas-container
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleCanvasDrop}
          className={`relative flex-1 w-full h-full min-h-0 overflow-hidden select-none transition-colors ${
            cadTheme === 'dark' ? 'bg-[#070A12]' : 'bg-slate-50/60'
          }`}
          style={desktopMode ? { width: '100%', height: '100%' } : { minHeight: '560px' }}
        >
          {/* Floating Active Wiring Status Pill */}
          {wiringFrom && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 pointer-events-auto flex items-center gap-2.5 px-4 py-2 bg-blue-600/95 text-white rounded-full shadow-lg backdrop-blur-xs border border-blue-400/30 text-xs font-semibold animate-in fade-in slide-in-from-top-2">
              <span className="w-2 h-2 rounded-full bg-emerald-300 animate-ping" />
              <span>{tc('overlay.wiring')}</span>
              <span className="text-blue-200 text-[11px] font-normal">{tc('overlay.wiringHint')}</span>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setWiringFrom(null);
                }}
                className="ml-1 px-2 py-0.5 bg-white/20 hover:bg-white/30 rounded-full text-[11px] font-bold text-white transition-colors cursor-pointer"
              >
                {tc('overlay.cancel')}
              </button>
            </div>
          )}

          <svg
            ref={svgRef}
            className={`w-full h-full ${
              draggingWireJoint
                ? 'cursor-ew-resize select-none'
                : isPanning
                ? 'cursor-grabbing'
                : isSpacePressedRef.current || canvasMode === 'pan'
                ? 'cursor-grab'
                : 'cursor-crosshair'
            }`}
            style={desktopMode ? { width: '100%', height: '100%' } : { minHeight: '560px' }}
            onMouseDown={handleCanvasMouseDown}
            onMouseMove={handleCanvasMouseMove}
            onMouseUp={handleCanvasMouseUp}
            onContextMenu={(e) => {
              e.preventDefault();
            }}
          >
            {/* SVG Filter & Gradient Definitions for Realistic Hardware */}
            {canvasDefs}

            {/* Transform Layer for Pan & Zoom Navigation */}
            <g transform={`translate(${panOffset.x}, ${panOffset.y}) scale(${zoom})`}>
              {/* Extended Grid Background for Pan/Zoom */}
              <rect
                x={-10000}
                y={-10000}
                width={20000}
                height={20000}
                fill="url(#gridPattern)"
                onClick={() => {
                  if (didDragSelectionBoxRef.current) return;
                  if (wiringFrom) return;
                  setSelectedCompIds([]);
                  setSelectedWireIds([]);
                  setSelectedAnnotationId(null);
                }}
              />

            {/* Render Annotations: Grouping Frames & Sticky Notes */}
            {annotations.map((ann) => {
              const isSelected = selectedAnnotationId === ann.id;
              const isFrame = ann.type === 'frame';

              const colors = annotationColors(ann.color);

              return (
                <g
                  key={ann.id}
                  onMouseDown={(e) => handleAnnotationMouseDown(e, ann, 'move')}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedAnnotationId(ann.id);
                    setSelectedCompIds([]);
                    setSelectedWireIds([]);
                  }}
                  className="cursor-move group"
                >
                  {isFrame ? (
                    <>
                      {/* Bounding Box Frame */}
                      <rect
                        x={ann.x}
                        y={ann.y}
                        width={ann.width}
                        height={ann.height}
                        rx={14}
                        fill={colors.bg}
                        fillOpacity={0.4}
                        stroke={colors.border}
                        strokeWidth={isSelected ? 2.5 : 1.5}
                        strokeDasharray={isSelected ? undefined : '6,4'}
                      />
                      {/* Header Badge */}
                      <rect
                        x={ann.x}
                        y={ann.y}
                        width={Math.max(120, ann.title.length * 8 + 36)}
                        height={26}
                        rx={8}
                        fill={colors.header}
                      />
                      <text
                        x={ann.x + 12}
                        y={ann.y + 17}
                        fill="#ffffff"
                        fontSize={11}
                        fontWeight="bold"
                        fontFamily="sans-serif"
                        className="select-none"
                        onDoubleClick={(e) => startAnnotationEdit(e, ann, 'title')}
                      >
                        {ann.title}
                      </text>
                    </>
                  ) : (
                    <>
                      {/* Sticky Note Card */}
                      <rect
                        x={ann.x}
                        y={ann.y}
                        width={ann.width}
                        height={ann.height}
                        rx={10}
                        fill={colors.bg}
                        stroke={colors.border}
                        strokeWidth={isSelected ? 2 : 1}
                        filter="drop-shadow(0 4px 6px rgba(0,0,0,0.06))"
                      />
                      <rect
                        x={ann.x}
                        y={ann.y}
                        width={ann.width}
                        height={22}
                        rx={10}
                        fill={colors.header}
                      />
                      <text
                        x={ann.x + 10}
                        y={ann.y + 15}
                        fill="#ffffff"
                        fontSize={10.5}
                        fontWeight="bold"
                        fontFamily="sans-serif"
                        className="select-none"
                        onDoubleClick={(e) => startAnnotationEdit(e, ann, 'title')}
                      >
                        📌 {ann.title}
                      </text>
                      {/* Body: wrapped multi-line text; double-click to edit */}
                      <foreignObject x={ann.x + 8} y={ann.y + 28} width={Math.max(0, ann.width - 16)} height={Math.max(0, ann.height - 34)}>
                        {editingAnnotation?.id === ann.id && editingAnnotation.field === 'text' ? (
                          <textarea
                            autoFocus
                            value={editingAnnotation.draft}
                            onChange={(e) => setEditingAnnotation({ ...editingAnnotation, draft: e.target.value })}
                            onBlur={commitAnnotationEdit}
                            onKeyDown={handleAnnotationEditKey}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            placeholder={tc('overlay.notePlaceholder')}
                            style={{ width: '100%', height: '100%', resize: 'none', fontSize: 11, fontFamily: 'sans-serif', color: colors.text, background: '#ffffff', border: `1px solid ${colors.border}`, borderRadius: 6, padding: 4, outline: 'none', boxSizing: 'border-box' }}
                          />
                        ) : (
                          <div
                            onDoubleClick={(e) => startAnnotationEdit(e, ann, 'text')}
                            className="select-none"
                            style={{ width: '100%', height: '100%', overflow: 'hidden', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontSize: 11, lineHeight: 1.35, fontFamily: 'sans-serif', color: ann.text ? colors.text : '#94a3b8', fontStyle: ann.text ? 'normal' : 'italic' }}
                          >
                            {ann.text || tc('overlay.noteEmpty')}
                          </div>
                        )}
                      </foreignObject>
                    </>
                  )}

                  {editingAnnotation?.id === ann.id && editingAnnotation.field === 'title' && (
                    <foreignObject x={ann.x + 4} y={ann.y + 2} width={Math.max(80, ann.width - 36)} height={22}>
                      <input
                        autoFocus
                        value={editingAnnotation.draft}
                        onChange={(e) => setEditingAnnotation({ ...editingAnnotation, draft: e.target.value })}
                        onBlur={commitAnnotationEdit}
                        onKeyDown={handleAnnotationEditKey}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                        style={{ width: '100%', height: '100%', fontSize: 11, fontWeight: 'bold', fontFamily: 'sans-serif', color: colors.text, background: '#ffffff', border: `1px solid ${colors.border}`, borderRadius: 6, padding: '0 6px', outline: 'none', boxSizing: 'border-box' }}
                      />
                    </foreignObject>
                  )}
                </g>
              );
            })}

            {/* Render Wires: their strokes go to the wire layer (wireCanvas.tsx) unless the picture export asks for SVG */}
            {(() => {
            const wireStrokes: WireToDraw[] = [];
            const dark = cadTheme === 'dark';
            const wireDrawCache = wireDrawCacheRef.current;
            const wireGeoCache = wireGeoCacheRef.current;
            if (wireDrawCache.size > wires.length || wireGeoCache.size > wires.length) {
              const ids = new Set(wires.map((w) => w.id));
              for (const id of wireDrawCache.keys()) if (!ids.has(id)) wireDrawCache.delete(id);
              for (const id of wireGeoCache.keys()) if (!ids.has(id)) wireGeoCache.delete(id);
            }
            const wireEls = wires.map((wire) => {
              const fromPin = findPinById(wire.fromPinId);
              const toPin = findPinById(wire.toPinId);
              if (!fromPin && !wire.branchPoint && !wire.startPoint) return null;
              if (!toPin && !wire.endPoint) return null;

              // Wire colours (wireLook): only 1-bit wires show 0/1/x levels; the tooltip below tells the value
              const wireWidth = wire.width ?? 1;
              const isMulti = wireWidth > 1;
              const isWidthErr = !!wire.widthError;
              const isHigh = !isMulti && !isWidthErr && wire.value === 1;
              const isError = !isWidthErr && (wire.hasConflict || wire.value === 'E');
              const isSelected = selectedWireIds.includes(wire.id);

              // The wire's shape, kept while what it is made of stays the same (a running clock changes values only)
              const fx = fromPin?.x, fy = fromPin?.y, tx = toPin?.x, ty = toPin?.y;
              let geo = wireGeoCache.get(wire.id);
              if (
                !geo ||
                geo.startPoint !== wire.startPoint || geo.branchPoint !== wire.branchPoint || geo.endPoint !== wire.endPoint ||
                geo.waypoints !== wire.waypoints || geo.elbowX !== wire.elbowX ||
                geo.fx !== fx || geo.fy !== fy || geo.tx !== tx || geo.ty !== ty
              ) {
                const startPt = getWireStartPt(wire);
                const endPt = getWireEndPt(wire, startPt);
                const segs = getWireOrthogonalSegments(wire, startPt, endPt);
                let pathD = segmentsToSvgPath(segs);
                if (
                  fromPin &&
                  snapTo10(fromPin.x) === startPt.x &&
                  snapTo10(fromPin.y) === startPt.y &&
                  (fromPin.x !== startPt.x || fromPin.y !== startPt.y)
                ) {
                  pathD = `M ${fromPin.x},${fromPin.y} L ${startPt.x},${startPt.y} ${pathD}`;
                }
                if (
                  toPin &&
                  snapTo10(toPin.x) === endPt.x &&
                  snapTo10(toPin.y) === endPt.y &&
                  (toPin.x !== endPt.x || toPin.y !== endPt.y)
                ) {
                  pathD = `${pathD} L ${toPin.x},${toPin.y}`;
                }
                geo = {
                  startPoint: wire.startPoint, branchPoint: wire.branchPoint, endPoint: wire.endPoint,
                  waypoints: wire.waypoints, elbowX: wire.elbowX, fx, fy, tx, ty, startPt, endPt, pathD,
                };
                wireGeoCache.set(wire.id, geo);
              }
              const { startPt, endPt, pathD } = geo;

              const defaultMidX = snapTo10((startPt.x + endPt.x) / 2);
              const effectiveMidX = wire.elbowX !== undefined ? snapTo10(wire.elbowX) : defaultMidX;
              const midX = effectiveMidX;
              const midY = snapTo10((startPt.y + endPt.y) / 2);
              const look = wireLook(wire, isSelected, dark);
              if (!wiresAsSvg) wireStrokes.push({ d: pathD, look });
              // The wire's SVG (hit path, error labels) is kept while what it shows stays the same: its look is on
              // the wire layer, so a running clock that only changes values leaves it alone. Selected, hovered, while
              // wiring or for the picture export it is drawn anew (handles, tooltip, values, look paths)
              // (its shape is the geo object; the rest is compared field by field, no key string is built a frame)
              const keepable = !(wiresAsSvg || isSelected || hoveredWireId === wire.id || wiringFrom);
              const widthsShown = isWidthErr ? (wire.widthList ?? []).join('/') : '';
              const conflict = !!wire.hasConflict;
              const labelled = errorLabelWireIds.has(wire.id);
              const keptWire = keepable ? wireDrawCache.get(wire.id) : undefined;
              if (
                keptWire &&
                keptWire.geo === geo &&
                keptWire.fromCompId === wire.fromCompId &&
                keptWire.fromPinId === wire.fromPinId &&
                keptWire.widths === widthsShown &&
                keptWire.conflict === conflict &&
                keptWire.labelled === labelled &&
                keptWire.language === i18n.language
              )
                return keptWire.el;
              const isStraightHoriz = startPt.y === endPt.y && (!wire.waypoints || wire.waypoints.length === 0);
              const isStraightVert = startPt.x === endPt.x && (!wire.waypoints || wire.waypoints.length === 0);

              const wireEl = (
                <g
                  key={wire.id}
                  onMouseEnter={() => setHoveredWireId(wire.id)}
                  onMouseLeave={() => setHoveredWireId(null)}
                  onMouseDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();

                    const latest = wireLatest.current;
                    const clickCoords = latest.getCanvasCoords(e);
                    const tap = getClosestPointOnOrthogonalWire(startPt, endPt, clickCoords, effectiveMidX, wire.waypoints);

                    // If user is already drawing a wire and clicks on this wire, finish the wire here!
                    if (latest.wiringFrom) {
                      latest.finishWireAtPoint(tap);
                      return;
                    }

                    // Wiring tool behaviour:
                    // Pressing and dragging from ANY point on ANY wire (interior or endpoint, selected or unselected)
                    // starts drawing a new wire (or shortening if dragged inward from an endpoint).
                    // If the user releases without dragging, handleCanvasMouseUp selects this wire!
                    wiringStartTimeRef.current = Date.now();
                    setWiringFrom({
                      compId: wire.fromCompId,
                      pinId: wire.fromPinId,
                      pinType: 'output',
                      x: tap.x,
                      y: tap.y,
                      direction: DIR_NONE,
                      hasDragged: false,
                      clickedWireId: wire.id,
                      branchPoint: tap,
                      sourceWireId: wire.id,
                    });
                  }}
                  onMouseUp={(e) => {
                    const { wiringFrom, getCanvasCoords, finishWireAtPoint } = wireLatest.current;
                    if (wiringFrom) {
                      e.stopPropagation();
                      const upCoords = getCanvasCoords(e);
                      const tap = getClosestPointOnOrthogonalWire(startPt, endPt, upCoords, effectiveMidX, wire.waypoints);
                      const wStart = snapPt10({ x: wiringFrom.x, y: wiringFrom.y });
                      if (wStart.x !== tap.x || wStart.y !== tap.y || wiringFrom.hasDragged) {
                        finishWireAtPoint(tap);
                      } else if (wiringFrom.clickedWireId) {
                        const wId = wiringFrom.clickedWireId;
                        if (e.shiftKey) {
                          setSelectedWireIds((prev) =>
                            prev.includes(wId) ? prev.filter((id) => id !== wId) : [...prev, wId]
                          );
                        } else {
                          setSelectedWireIds([wId]);
                          setSelectedCompIds([]);
                        }
                        setWiringFrom(null);
                      }
                    }
                  }}
                  className="cursor-crosshair group"
                >
                  {/* Thick hover/click hitbox along the wire */}
                  <path
                    d={pathD}
                    fill="none"
                    stroke="rgba(0,0,0,0.001)"
                    strokeWidth={18}
                    strokeLinecap="round"
                    pointerEvents="stroke"
                  />
                  {/* Halo, glow and visible stroke: on the wire layer, as SVG for the picture export */}
                  {wiresAsSvg && <WireLookPaths d={pathD} look={look} />}

                  {/* Width mismatch label ("Incompatible widths"), once per wire group */}
                  {isWidthErr && errorLabelWireIds.has(wire.id) && (() => {
                    const label = tc('overlay.widthMismatch', { widths: (wire.widthList ?? []).join(' / ') });
                    const w = label.length * 5.6 + 16;
                    return (
                      <g transform={`translate(${midX}, ${midY})`} className="pointer-events-none select-none">
                        <rect
                          x={-w / 2}
                          y={-10}
                          width={w}
                          height={20}
                          rx={6}
                          fill="#ff7b00"
                          stroke="#ffffff"
                          strokeWidth={1.5}
                          filter="drop-shadow(0 2px 4px rgba(0,0,0,0.35))"
                        />
                        <text x={0} y={3.5} textAnchor="middle" fill="#ffffff" fontSize={9.5} fontWeight="bold" fontFamily="monospace">
                          {label}
                        </text>
                      </g>
                    );
                  })()}

                  {/* Contention Warning Badge */}
                  {wire.hasConflict && errorLabelWireIds.has(wire.id) && (
                    <g transform={`translate(${midX}, ${midY})`} className="pointer-events-none">
                      <rect
                        x={-46}
                        y={-12}
                        width={92}
                        height={24}
                        rx={6}
                        fill="#dc2626"
                        stroke="#ffffff"
                        strokeWidth={1.5}
                        filter="drop-shadow(0 2px 4px rgba(0,0,0,0.35))"
                      />
                      <text
                        x={0}
                        y={4}
                        fill="#ffffff"
                        fontSize={9.5}
                        fontWeight="bold"
                        textAnchor="middle"
                        className="select-none font-mono"
                      >
                        {tc('overlay.conflict')}
                      </text>
                    </g>
                  )}

                  {/* Hover snap dot: subtle 4px preview showing the exact 10px grid point on the wire */}
                  {hoveredWireId === wire.id && !draggingWireJoint && (() => {
                    const tap = getClosestPointOnOrthogonalWire(startPt, endPt, mousePos, effectiveMidX, wire.waypoints);
                    return (
                      <circle
                        cx={tap.x}
                        cy={tap.y}
                        r={4}
                        fill="#3b82f6"
                        stroke="#ffffff"
                        strokeWidth={1.5}
                        className="pointer-events-none"
                      />
                    );
                  })()}

                  {/* Selected Wire Handles: Endpoint squares + Orthogonal segment drag handle */}
                  {isSelected && !wiringFrom && (
                    <g>
                      <rect
                        x={startPt.x - 4}
                        y={startPt.y - 4}
                        width={8}
                        height={8}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth={2}
                        className="pointer-events-none"
                      />
                      <rect
                        x={endPt.x - 4}
                        y={endPt.y - 4}
                        width={8}
                        height={8}
                        fill="#ffffff"
                        stroke="#2563eb"
                        strokeWidth={2}
                        className="pointer-events-none"
                      />
                      {/* Midpoint handle to slide segment orthogonally */}
                      <g
                        transform={`translate(${midX}, ${midY})`}
                        className={isStraightHoriz ? 'cursor-ns-resize' : isStraightVert ? 'cursor-ew-resize' : 'cursor-move'}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          segmentDragStartRef.current = { components, wires, didMove: false };
                          draggingWireJointRef.current = { wireId: wire.id, type: 'segment' };
                          setDraggingWireJoint({ wireId: wire.id, type: 'segment' });
                        }}
                      >
                        <circle cx={0} cy={0} r={12} fill="transparent" />
                        <circle
                          cx={0}
                          cy={0}
                          r={5.5}
                          fill="#2563eb"
                          stroke="#ffffff"
                          strokeWidth={1.8}
                        />
                        <title>{tc('overlay.moveSegment')}</title>
                      </g>
                    </g>
                  )}

                  {/* Selected Wire: Compact Floating Action Pill (Delete) */}
                  {isSelected && selectedWireIds.length === 1 && !wiringFrom && !draggingWireJoint && !draggingWireJointRef.current && (
                    <g
                      transform={`translate(${midX}, ${midY < 55 ? midY + 28 : midY - 28})`}
                      className="select-none"
                      onMouseDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                      }}
                      onMouseUp={(e) => {
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                      }}
                    >
                      <rect
                        x={-15}
                        y={-13}
                        width={30}
                        height={26}
                        rx={13}
                        fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'}
                        stroke={cadTheme === 'dark' ? '#334155' : '#cbd5e1'}
                        strokeWidth={1.5}
                        filter="drop-shadow(0 4px 8px rgba(0,0,0,0.25))"
                      />
                      {/* Delete Wire Segment */}
                      <g
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                        }}
                        onMouseUp={(e) => {
                          e.stopPropagation();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteSelected();
                        }}
                        className="cursor-pointer group/del"
                      >
                        <circle cx={0} cy={0} r={9} fill="#ef4444" className="group-hover/del:opacity-80 transition-opacity" />
                        <path d="M -3,-3 L 3,3 M 3,-3 L -3,3" stroke="#ffffff" strokeWidth={1.8} strokeLinecap="round" />
                        <title>{tc('overlay.deleteSegment')}</title>
                      </g>
                    </g>
                  )}

                  {/* Floating Live Signal Tooltip on Hover */}
                  {hoveredWireId === wire.id && !isSelected && !wire.hasConflict && !isWidthErr && (() => {
                    let tip: string;
                    if (isMulti && wire.bits) {
                      const n = bitsToNumber(wire.bits);
                      tip = `${wireWidth} bit · ${bitsToString(wire.bits)}`;
                      if (n !== undefined) tip += ` = 0x${n.toString(16).toUpperCase().padStart(Math.ceil(wireWidth / 4), '0')}`;
                    } else {
                      const v = wire.value;
                      tip = `1 bit · ${v === 1 ? '1 (HIGH)' : v === 0 ? '0 (LOW)' : v === 'E' ? tc('overlay.bitError') : tc('overlay.bitUndefined')}`;
                    }
                    const w = tip.length * 4.9 + 30;
                    return (
                      <g transform={`translate(${midX}, ${midY - 16})`} className="pointer-events-none select-none">
                        <rect
                          x={-w / 2}
                          y={-10}
                          width={w}
                          height={20}
                          rx={5}
                          fill="#0f172a"
                          stroke="#334155"
                          strokeWidth={1}
                          filter="drop-shadow(0 2px 4px rgba(0,0,0,0.35))"
                        />
                        <circle cx={-w / 2 + 10} cy={0} r={3} fill={isError ? '#ef4444' : isHigh ? '#22c55e' : '#94a3b8'} />
                        <text x={6} y={3.5} textAnchor="middle" fill="#ffffff" fontSize={8} fontWeight="bold" fontFamily="monospace">
                          {tip}
                        </text>
                      </g>
                    );
                  })()}
                </g>
              );
              if (keepable)
                wireDrawCache.set(wire.id, {
                  geo, fromCompId: wire.fromCompId, fromPinId: wire.fromPinId, widths: widthsShown, conflict, labelled,
                  language: i18n.language, el: wireEl,
                });
              return wireEl;
            });
            return (
              <>
                {!wiresAsSvg && <WireCanvas wires={wireStrokes} junctions={circuitJunctions} dark={dark} pan={panOffset} zoom={zoom} />}
                {wireEls}
                {/* Dynamic solder dots (strictly rendered at locations with >= 3 wire endpoints) */}
                {wiresAsSvg &&
                  circuitJunctions.map((j, idx) => {
                    const jl = junctionLook(j, dark);
                    return (
                      <g key={`dynamic_junc_${j.x}_${j.y}_${idx}`} className="pointer-events-none">
                        <circle cx={j.x} cy={j.y} r={jl.r} fill={jl.fill} stroke={jl.ring} strokeWidth={1.5} />
                      </g>
                    );
                  })}
              </>
            );
            })()}

            {/* Dynamic active wire being drawn (direction-locked L-bend preview) */}
            {wiringFrom && (() => {
              const p0 = snapPt10({ x: wiringFrom.x, y: wiringFrom.y });
              const p1 = snapPt10(mousePos);
              if (p0.x === p1.x && p0.y === p1.y) return null;

              const dir = computeWireDirection(p0, p1, wiringFrom.direction || DIR_NONE);
              const segs = getWiringToolSegments(p0, p1, dir, components, wires);
              if (segs.length === 0) return null;

              let previewPath = `M ${segs[0].e0.x},${segs[0].e0.y}`;
              for (const seg of segs) {
                previewPath += ` L ${seg.e1.x},${seg.e1.y}`;
              }

              return (
                <g className="pointer-events-none">
                  {/* Glow Underlay */}
                  <path
                    d={previewPath}
                    fill="none"
                    stroke={cadTheme === 'dark' ? '#0284c7' : '#93c5fd'}
                    strokeWidth={6}
                    strokeOpacity={0.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Main Active Cable */}
                  <path
                    d={previewPath}
                    fill="none"
                    stroke={cadTheme === 'dark' ? '#38bdf8' : '#2563eb'}
                    strokeWidth={3}
                    strokeDasharray="6,4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {/* Start & End Snap Dots */}
                  <circle
                    cx={p0.x}
                    cy={p0.y}
                    r={4}
                    fill={cadTheme === 'dark' ? '#38bdf8' : '#2563eb'}
                  />
                  <circle
                    cx={p1.x}
                    cy={p1.y}
                    r={5}
                    fill="none"
                    stroke={cadTheme === 'dark' ? '#38bdf8' : '#2563eb'}
                    strokeWidth={2}
                  />
                </g>
              );
            })()}

            {/* Render Components */}
            {components.map((comp) => {
              const isSelected = selectedCompIds.includes(comp.id);
              // A part's drawing is kept while the part object and what else it shows stay the same: a running clock
              // hands React the unchanged parts as they were, and drawing every part each frame cost most of the frame
              const drawKey = partDrawKeyOf(comp, isSelected);
              const kept = drawKey === null ? undefined : partDrawCacheRef.current.get(comp.id);
              if (kept && kept.key === drawKey) {
                // Off view the part keeps its last drawing, hidden (partCulling.ts): where the part is and where that
                // drawing sits (a part moved, or one of another sheet with the same id) are both off view; the
                // picture export draws everything
                if (!wiresAsSvg && partOffView(comp, partView) && partOffView(kept.comp, partView))
                  return (kept.hidden ??= hideDrawing(kept.el));
                if (kept.comp === comp) return kept.el;
              }
              const el = renderPart(comp, isSelected);
              if (drawKey !== null) partDrawCacheRef.current.set(comp.id, { comp, key: drawKey, el });
              return el;
            })}
            {(() => {
              const cache = partDrawCacheRef.current;
              if (cache.size > components.length) {
                const ids = new Set(components.map((c) => c.id));
                for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
              }
              const pins = pinDrawCacheRef.current;
              if (pins.size > 64) {
                let count = 0;
                for (const c of components) count += c.inputs.length + c.outputs.length;
                if (pins.size > 2 * count + 64) {
                  const ids = new Set<string>();
                  for (const c of components) for (const p of [...c.inputs, ...c.outputs]) ids.add(`${c.id}\u0000${p.id}`);
                  for (const id of pins.keys()) if (!ids.has(id)) pins.delete(id);
                }
              }
              return null;
            })()}

            {/* Annotation controls (delete bubble, colour swatches, resize handle): drawn above the wires and the parts,
                so a note or a frame that lies under a part can still be deleted, recoloured and resized */}
            {annotations.map((ann) => {
              const isSelected = selectedAnnotationId === ann.id;
              const colors = annotationColors(ann.color);
              return (
                <g key={ann.id} data-annotation-controls={ann.id}>
                  {isSelected && (
                    <g data-export-skip="">
                      {/* Resize handle (bottom-right corner) */}
                      <rect
                        x={ann.x + ann.width - 10}
                        y={ann.y + ann.height - 10}
                        width={12}
                        height={12}
                        rx={3}
                        fill="#ffffff"
                        stroke={colors.border}
                        strokeWidth={1.5}
                        style={{ cursor: 'nwse-resize' }}
                        onMouseDown={(e) => handleAnnotationMouseDown(e, ann, 'resize')}
                      />
                      {/* Colour swatches above the box */}
                      {(['blue', 'emerald', 'amber', 'purple', 'rose', 'slate'] as const).map((c, i) => (
                        <circle
                          key={c}
                          cx={ann.x + 8 + i * 18}
                          cy={ann.y - 12}
                          r={6.5}
                          fill={{ blue: '#3b82f6', emerald: '#10b981', amber: '#f59e0b', purple: '#a855f7', rose: '#f43f5e', slate: '#64748b' }[c]}
                          stroke={ann.color === c ? '#0f172a' : '#ffffff'}
                          strokeWidth={ann.color === c ? 2 : 1.5}
                          style={{ cursor: 'pointer' }}
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            setAnnotationColor(ann.id, c);
                          }}
                        >
                          <title>{tc('overlay.color')}</title>
                        </circle>
                      ))}
                    </g>
                  )}

                  {/* Delete Bubble: Always visible for easy one-click removal */}
                  <g
                    data-export-skip=""
                    transform={`translate(${ann.x + ann.width - 14}, ${ann.y + 13})`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteAnnotation(ann.id);
                    }}
                    className="cursor-pointer hover:scale-110 transition-transform"
                    data-annotation-delete={ann.id}
                  >
                    <circle cx={0} cy={0} r={11} fill="#ef4444" stroke="#ffffff" strokeWidth={1.5} />
                    <path d="M -3.5,-3.5 L 3.5,3.5 M 3.5,-3.5 L -3.5,3.5" stroke="#ffffff" strokeWidth={1.8} strokeLinecap="round" />
                  </g>
                </g>
              );
            })}

            {/* Box Selection Marquee */}
            {selectionBox && (
              <rect
                data-export-skip=""
                x={Math.min(selectionBox.startX, selectionBox.currentX)}
                y={Math.min(selectionBox.startY, selectionBox.currentY)}
                width={Math.abs(selectionBox.currentX - selectionBox.startX)}
                height={Math.abs(selectionBox.currentY - selectionBox.startY)}
                fill="rgba(59, 130, 246, 0.14)"
                stroke="#3b82f6"
                strokeWidth={1.5}
                strokeDasharray="4,4"
                rx={3}
                className="pointer-events-none"
              />
            )}
            <LessonCanvasMarks components={components} />
            </g>
          </svg>
          <LessonToolboxPulse host={lessonHost} />

          {/* Centered Empty Canvas Watermark Overlay */}
          {components.length === 0 && wires.length === 0 && annotations.length === 0 && (
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none select-none text-center p-6 z-10 animate-in fade-in duration-200">
              <div className={`w-16 h-16 rounded-3xl border shadow-md flex items-center justify-center mb-4 backdrop-blur-xs ${
                cadTheme === 'dark'
                  ? 'bg-slate-900/90 border-slate-800 text-slate-500'
                  : 'bg-white/95 border-slate-200/90 text-slate-400'
              }`}>
                <Plus className="w-8 h-8 stroke-[2.5]" />
              </div>
              <h3 className={`font-extrabold text-base sm:text-lg tracking-tight font-sans mb-1.5 ${
                cadTheme === 'dark' ? 'text-slate-300' : 'text-slate-600'
              }`}>
                {tc('overlay.emptyTitle')}
              </h3>
              <p className="text-xs sm:text-sm text-slate-400 max-w-md font-sans leading-relaxed">
                {tc('overlay.emptyHint')}
              </p>
            </div>
          )}

          {/* Floating Component Properties Inspector Bar (Özellikler Paneli) */}
          {selectedCompIds.length === 1 && (() => {
            const selectedComp = components.find((c) => c.id === selectedCompIds[0]);
            if (!selectedComp) return null;
            const meta = COMPONENT_CATALOG[selectedComp.type];

            return (
              <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 bg-slate-900/90 hover:bg-slate-900 text-white px-4 py-2 rounded-2xl shadow-2xl backdrop-blur-md border border-slate-700/80 flex items-center gap-3 text-xs animate-in fade-in slide-in-from-top-3 duration-150">
                {/* Component Name & Type Pill */}
                <div className="flex items-center gap-2 pr-2 border-r border-slate-700">
                  <span className="w-2 h-2 rounded-full bg-blue-400" />
                  <span className="font-extrabold text-slate-100 max-w-[140px] truncate">
                    {selectedComp.label || meta.name}
                  </span>
                </div>

                {/* Actions: Rename, Rotate, Duplicate, Delete */}
                <div className="flex items-center gap-1">
                  <button
                    onClick={selectedComp.type === 'image' ? () => openImagePicker([selectedComp.id]) : handleOpenRename}
                    className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer transition-colors"
                    title={selectedComp.type === 'image' ? tc('pill.pickImage') : tc('pill.rename')}
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={handleRotateSelected}
                    className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer transition-colors"
                    title={tc('pill.rotate')}
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={handleDuplicateSelected}
                    className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-300 hover:text-white cursor-pointer transition-colors"
                    title={tc('pill.duplicate')}
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={handleDeleteSelected}
                    className="p-1.5 rounded-lg hover:bg-rose-950/60 text-rose-400 hover:text-rose-200 cursor-pointer transition-colors"
                    title={tc('pill.delete')}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Multi-Selection Group Action Bar */}
          {selectedCompIds.length > 1 && (
            <div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 bg-slate-900/95 text-white px-4 py-2 rounded-2xl shadow-2xl backdrop-blur-md border border-slate-700/80 flex items-center gap-3 text-xs animate-in fade-in slide-in-from-top-3 duration-150">
              <div className="flex items-center gap-2 pr-3 border-r border-slate-700">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                <span className="font-extrabold text-slate-100">{tc('pill.selectedParts', { parts: selectedCompIds.length })}</span>
                {selectedWireIds.length > 0 && (
                  <span className="text-slate-400 text-[11px]">{tc('pill.selectedWires', { wires: selectedWireIds.length })}</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={handleRotateSelected}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors text-xs font-semibold"
                  title={tc('pill.rotateAll')}
                >
                  <RotateCw className="w-3.5 h-3.5 text-blue-400" />
                  <span>{tc('pill.rotateShort')}</span>
                </button>
                <button
                  onClick={handleDuplicateSelected}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer transition-colors text-xs font-semibold"
                  title={tc('pill.duplicateAll')}
                >
                  <Copy className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{tc('pill.duplicateShort')}</span>
                </button>
                <button
                  onClick={handleDeleteSelected}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-600/90 hover:bg-rose-600 text-white cursor-pointer transition-colors text-xs font-semibold shadow-xs"
                  title={tc('pill.deleteAll')}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{tc('pill.deleteAllShort')}</span>
                </button>
              </div>
            </div>
          )}

          {/* Attribute panel (attribute table): the selected part, or every selected part of one type */}
          {(() => {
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
            const unitTiming = simSettings.timing !== 'timed';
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
                      <React.Fragment key={def.key}>
                        {/* RAM / ROM contents: just above the label placement row */}
                        {def.key === 'labelPos' && contentsRow}
                        <div className={def.stacked ? 'space-y-1' : 'grid grid-cols-[5.5rem_1fr] items-center gap-2'}>
                          <span className={`text-[11px] font-semibold ${rowLabel}`} title={def.title}>{def.label}</span>
                          {renderValue(def)}
                        </div>
                      </React.Fragment>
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
          })()}

          {/* Keyboard Shortcuts Trigger Button */}
          <button
            onClick={() => setShowShortcutsModal(true)}
            className={`absolute bottom-4 left-4 z-20 backdrop-blur-md px-3.5 py-2 rounded-2xl border text-xs shadow-md flex items-center gap-2 cursor-pointer transition-all hover:scale-105 active:scale-95 group ${
              cadTheme === 'dark'
                ? 'bg-slate-900/90 hover:bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                : 'bg-white/95 hover:bg-slate-50 border-slate-200 text-slate-700 hover:text-slate-900'
            }`}
            title={tc('controls.shortcutsTip')}
          >
            <Keyboard className="w-4 h-4 text-indigo-500 group-hover:scale-110 transition-transform" />
            <span className="font-bold text-xs">{tc('controls.shortcuts')}</span>
            <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md border font-semibold ${
              cadTheme === 'dark'
                ? 'bg-slate-800 text-slate-400 border-slate-700'
                : 'bg-slate-100 text-slate-500 border-slate-200'
            }`}>
              {tc('controls.guide')}
            </span>
          </button>

          {/* Floating Live Boolean Algebraic Expression HUD (Non-Jumping) */}
          {Object.keys(hudExpressions).length > 0 && (
            <div className={`absolute bottom-16 right-4 z-20 px-3.5 py-2 rounded-2xl shadow-xl backdrop-blur-md border flex items-center gap-2.5 text-xs animate-in fade-in select-none ${
              cadTheme === 'dark'
                ? 'bg-slate-900/95 border-slate-700 text-slate-200'
                : 'bg-white/95 border-indigo-200 text-indigo-950'
            }`}>
              <div className="flex items-center gap-1.5 font-bold text-[11px] uppercase tracking-wider text-indigo-500">
                <Cpu className="w-3.5 h-3.5 text-indigo-500" />
                <span className="hidden sm:inline">{tc('controls.formula')}</span>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto max-w-[360px]">
                {Object.entries(hudExpressions).map(([name, expr]) => (
                  <div
                    key={name}
                    className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1 px-2 py-0.5 rounded-lg border font-mono text-[11px] ${
                      cadTheme === 'dark'
                        ? 'bg-slate-800 border-slate-700 text-cyan-300'
                        : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                    }`}
                  >
                    <span className="font-extrabold">{name}</span>
                    <span className="opacity-50">=</span>
                    <span className="font-black">{expr}</span>
                  </div>
                ))}
              </div>
              <button
                onClick={() => setShowTruthTable(true)}
                className="text-[11px] font-semibold text-indigo-500 hover:text-indigo-400 hover:underline cursor-pointer ml-1"
                title={tc('controls.tableTip')}
              >
                {tc('controls.table')}
              </button>
            </div>
          )}

                    

                    {/* Floating Clear Canvas Button (Canvas Top-Right) */}
          <button
            onClick={() => setShowClearConfirmModal(true)}
            className={`absolute top-4 right-4 z-20 backdrop-blur-md px-3.5 py-1.5 rounded-2xl border text-xs shadow-md flex items-center gap-1.5 cursor-pointer transition-all hover:scale-105 active:scale-95 font-bold ${
              cadTheme === 'dark'
                ? 'bg-rose-950/80 hover:bg-rose-900 border-rose-800 text-rose-300 hover:text-white'
                : 'bg-white/95 hover:bg-rose-50 border-rose-200 text-rose-600 hover:text-rose-700 shadow-sm'
            }`}
            title={tc('controls.clearTip')}
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-500" />
            <span>{tc('webbar.clear')}</span>
          </button>

          {/* Floating Zoom & Pan Navigation Controls */}
          <div className={`absolute bottom-4 right-4 backdrop-blur-md px-2 py-1.5 rounded-2xl border text-xs shadow-md flex items-center gap-1.5 select-none transition-colors ${
            cadTheme === 'dark' ? 'bg-slate-900/95 border-slate-800 text-slate-300' : 'bg-white/95 border-slate-200 text-slate-700'
          }`}>
            {/* Tool Mode: Selection (Arrow) vs Hand / Pan Tool (Hand) */}
            <div className={`flex items-center gap-0.5 p-0.5 rounded-xl border ${
              cadTheme === 'dark' ? 'bg-slate-800/80 border-slate-700' : 'bg-slate-100 border-slate-200'
            }`}>
              <button
                onClick={() => setCanvasMode('select')}
                className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                  canvasMode === 'select'
                    ? 'bg-blue-600 text-white shadow-2xs font-bold'
                    : cadTheme === 'dark'
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title={tc('controls.selectMode')}
              >
                <MousePointer className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setCanvasMode('pan')}
                className={`p-1.5 rounded-lg cursor-pointer transition-colors flex items-center gap-1 ${
                  canvasMode === 'pan'
                    ? 'bg-blue-600 text-white shadow-2xs font-bold'
                    : cadTheme === 'dark'
                    ? 'text-slate-400 hover:text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
                title={tc('controls.panModeTip')}
              >
                <Hand className="w-3.5 h-3.5" />
                <span className="text-[10px] font-bold hidden sm:inline">{tc('controls.panMode')}</span>
              </button>
            </div>
            <div className={`w-[1px] h-4 mx-0.5 ${cadTheme === 'dark' ? 'bg-slate-800' : 'bg-slate-200'}`} />

            <button
              onClick={() => setZoom((z) => Math.max(0.4, Number((z - 0.1).toFixed(2))))}
              className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
              }`}
              title={tc('controls.zoomOut')}
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className={`font-mono font-bold text-[11px] px-1 min-w-[42px] text-center ${
              cadTheme === 'dark' ? 'text-slate-300' : 'text-slate-700'
            }`}>
              {Math.round(zoom * 100)}%
            </span>
            <button
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.1).toFixed(2))))}
              className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
              }`}
              title={tc('controls.zoomIn')}
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <div className={`w-[1px] h-4 mx-0.5 ${cadTheme === 'dark' ? 'bg-slate-800' : 'bg-slate-200'}`} />
            <button
              onClick={handleResetView}
              className={`p-1.5 rounded-lg cursor-pointer transition-colors ${
                cadTheme === 'dark' ? 'hover:bg-slate-800 text-slate-400 hover:text-white' : 'hover:bg-slate-100 text-slate-600 hover:text-slate-900'
              }`}
              title={tc('controls.resetView')}
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
            <div className={`w-[1px] h-4 mx-0.5 ${cadTheme === 'dark' ? 'bg-slate-800' : 'bg-slate-200'}`} />
            <button
              onClick={() => setGridMode((m) => (m === 'dots' ? 'lines' : m === 'lines' ? 'clean' : 'dots'))}
              className={`px-2 py-1 rounded-lg font-mono font-bold text-[10px] cursor-pointer transition-colors flex items-center gap-1 ${
                cadTheme === 'dark' ? 'hover:bg-slate-800 text-slate-400 hover:text-blue-400' : 'hover:bg-slate-100 text-slate-600 hover:text-indigo-600'
              }`}
              title={tc('controls.gridTip', { pattern: gridMode === 'dots' ? tc('controls.gridDotted') : gridMode === 'lines' ? tc('controls.gridSquared') : tc('controls.gridPlain') })}
            >
              <span>{gridMode === 'dots' ? tc('controls.gridDots') : gridMode === 'lines' ? tc('controls.gridLines') : tc('controls.gridClean')}</span>
            </button>
          </div>
        </div>

        {/* Bottom Bar: Desktop Status Bar vs Web Live Analyzer */}
        {desktopMode ? (
          renderDesktopStatusBar()
        ) : (
          <div className={`p-5 border-t flex flex-wrap items-center justify-between gap-4 text-xs transition-colors ${
          cadTheme === 'dark' ? 'bg-[#090D16] border-slate-800 text-slate-300' : 'bg-slate-50 border-slate-200 text-slate-700'
        }`}>
          <div className="flex items-center gap-6">
            {/* Inputs live status */}
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-500 uppercase tracking-wider">{tc('bottom.liveInputs')}</span>
              <div className="flex items-center gap-1.5 font-mono">
                {canvasSummary.inputs.length === 0 ? (
                  <span className="text-slate-400">{tc('bottom.noInputs')}</span>
                ) : (
                  canvasSummary.inputs.map((inp) => (
                    <span
                      key={inp.id}
                      className={`px-2 py-0.5 rounded-md font-bold text-xs ${
                        inp.state.on ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {inp.label || inp.id}: {inp.state.on ? '1' : '0'}
                    </span>
                  ))
                )}
              </div>
            </div>

            {/* Outputs live status */}
            <div className="flex items-center gap-2">
              <span className="font-bold text-slate-500 uppercase tracking-wider">{tc('bottom.liveOutputs')}</span>
              <div className="flex items-center gap-1.5 font-mono">
                {canvasSummary.outputs.length === 0 ? (
                  <span className="text-slate-400">{tc('bottom.noOutputs')}</span>
                ) : (
                  canvasSummary.outputs.map((out) => {
                    const v: SignalValue = out.inputs[0]?.value ?? 0;
                    return (
                      <span
                        key={out.id}
                        className={`px-2 py-0.5 rounded-md font-bold text-xs ${
                          v === 1
                            ? 'bg-emerald-100 text-emerald-800'
                            : v === 'E'
                            ? 'bg-red-100 text-red-700'
                            : v === 'X' || v === 'Z'
                            ? 'bg-indigo-100 text-indigo-700'
                            : 'bg-slate-200 text-slate-700'
                        }`}
                      >
                        {out.label || out.id}: {waveSymbol(v)}
                      </span>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          <div className="text-slate-500 font-mono text-[11px]">
            {tc('bottom.parts')} <strong>{components.length}</strong> • {tc('bottom.wires')} <strong>{wires.length}</strong> • {tc('bottom.steps')} <strong>{stepCount}</strong>
          </div>
        </div>
        )}
        </div>
        {/* Lesson mode (src/lessons): the panel docked on the right, the lesson list */}
        <LessonMode
          host={lessonHost}
          dark={cadTheme === 'dark'}
          components={components}
          wires={wires}
          activeSheetId={activeSheetId}
          selectedIds={selectedCompIds}
          library={customSubcircuits}
        />
      </div>

      {/* Chronogram (timing diagram) panel */}
      {showWaveform && (
        <ChronogramPanel
          signals={chronoSignals}
          tree={chronoProbe.tree}
          onSelectionChange={(keys) => updateChrono({ selection: keys === null ? null : editChronoSelection(chronoProbe.topLevel, keys) })}
          radix={chronoRadix ?? {}}
          onRadixChange={(key, r) => updateChrono({ radix: { ...chronoRadix, [key]: r } })}
          fileHeader={activeChrono?.fileHeader ?? true}
          onFileHeaderChange={(on) => updateChrono({ fileHeader: on ? undefined : false })}
          fileBaseName={currentCircuitName.toLowerCase().replace(/[^a-z0-9_]/g, '_')}
          logFile={chronoLogFile}
          samples={chronoLog.samples}
          paused={isWaveformPaused}
          clocks={chronoProbe.clocks}
          clockKey={chronoProbe.clockKey}
          limit={chronoLimit}
          onTogglePause={() => setIsWaveformPaused(!isWaveformPaused)}
          onClear={() => setChronoLog(recordChrono(emptyChronoLog(chronoProbe.clockKey), chronoProbe.values, chronoProbe.clockKey, chronoLimit))}
          onExportVCD={handleExportVCD}
          onClose={() => setShowWaveform(false)}
          onClockChange={(key) => updateChrono({ clock: key })}
          onLimitChange={(n) => {
            setChronoLimit(n);
            setChronoLog((prev) => limitChrono(prev, n));
          }}
        />
      )}

      {/* Truth Table Modal */}
      {showTruthTable && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="p-6 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-blue-50 text-blue-700 rounded-2xl border border-blue-200">
                  <Table className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-lg">{tc('truth.title')}</h3>
                  <p className="text-xs text-slate-500">{tc('truth.subtitle')}</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                {/* Export CSV Button */}
                <button
                  onClick={handleExportTruthTableCSV}
                  className="px-2.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200 flex items-center gap-1 cursor-pointer transition-colors shadow-2xs"
                  title={tc('truth.csvTip')}
                >
                  <Download className="w-3.5 h-3.5 text-blue-600" />
                  <span className="hidden sm:inline">{tc('truth.csv')}</span>
                </button>

                {/* Tabs */}
                <div className="flex items-center gap-1 bg-slate-200/80 p-1 rounded-xl text-xs font-semibold">
                  <button
                    onClick={() => setTruthModalTab('table')}
                    className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                      truthModalTab === 'table' ? 'bg-white text-blue-700 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tc('truth.tabTable')}
                  </button>
                  <button
                    onClick={() => setTruthModalTab('kmap')}
                    className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                      truthModalTab === 'kmap' ? 'bg-white text-indigo-700 shadow-2xs font-bold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tc('truth.tabKmap')}
                  </button>
                </div>
                <button
                  onClick={() => setShowTruthTable(false)}
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="p-6 overflow-y-auto flex-1">
              {!truthTableData || truthTableData.inputs.length === 0 ? (
                <div className="p-8 text-center text-slate-500 text-sm space-y-2">
                  <p className="font-semibold text-slate-700">{tc('truth.noAnalysis')}</p>
                  {truthTableData?.notes?.map((n) => (
                    <p key={n} className="text-amber-800">⚠ {n}</p>
                  ))}
                  <p>{tc('truth.needLead')}<strong>{tc('truth.needSwitch')}</strong>{tc('truth.needTail')}</p>
                </div>
              ) : truthModalTab === 'table' ? (
                <div className="space-y-4">
                  {truthTableData.notes && truthTableData.notes.length > 0 && (
                    <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-[11px] text-amber-900 space-y-1">
                      {truthTableData.notes.map((n) => (
                        <p key={n}>⚠ {n}</p>
                      ))}
                    </div>
                  )}
                  {/* Derived Boolean Expressions */}
                  {truthTableData.booleanExpressions && Object.keys(truthTableData.booleanExpressions).length > 0 && (
                    <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-2xl space-y-2">
                      <div className="flex items-center gap-2 text-xs font-bold text-indigo-900 uppercase tracking-wider">
                        <Cpu className="w-4 h-4 text-indigo-600" />
                        <span>{tc('truth.derived')}</span>
                      </div>
                      <div className="flex flex-wrap gap-2.5">
                        {Object.entries(truthTableData.booleanExpressions).map(([outName, expr]) => (
                          <div
                            key={outName}
                            className="bg-white px-3 py-1.5 rounded-xl border border-indigo-200 shadow-2xs font-mono text-xs flex items-center gap-2"
                          >
                            <span className="font-bold text-indigo-700">{outName}</span>
                            <span className="text-slate-400">=</span>
                            <span className="font-extrabold text-slate-900 bg-slate-50 px-2 py-0.5 rounded border border-slate-200">
                              {expr}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                    <table className="w-full text-center border-collapse text-xs">
                      <thead>
                        {/* Parts wider than 1 bit: their name over their bit columns (A[7..0]) */}
                        {[...truthTableData.inputs, ...truthTableData.outputs].some((c) => c.group) && (
                          <tr className="bg-slate-50 border-b border-slate-200">
                            {truthColumnGroups(truthTableData.inputs).map((g, idx) => (
                              <th
                                key={`gi${idx}`}
                                colSpan={g.span}
                                className="py-1 px-2 font-mono font-bold text-[10px] text-blue-800 border-r border-slate-200"
                              >
                                {g.label}
                              </th>
                            ))}
                            {truthColumnGroups(truthTableData.outputs).map((g, idx) => (
                              <th
                                key={`go${idx}`}
                                colSpan={g.span}
                                className="py-1 px-2 font-mono font-bold text-[10px] text-emerald-800 border-r border-slate-200"
                              >
                                {g.label}
                              </th>
                            ))}
                            <th colSpan={2} />
                          </tr>
                        )}
                        <tr className="bg-slate-100/80 border-b border-slate-200">
                          {truthTableData.inputs.map((inp, idx) => (
                            <th key={idx} className="py-2.5 px-3 font-mono font-bold text-blue-700 border-r border-slate-200">
                              {inp.name}
                            </th>
                          ))}
                          {truthTableData.outputs.map((out, idx) => (
                            <th key={idx} className="py-2.5 px-3 font-mono font-bold text-emerald-700 border-r border-slate-200 last:border-r-0">
                              {out.name}
                            </th>
                          ))}
                          <th className="py-2.5 px-3 font-semibold text-slate-500">{tc('truth.colState')}</th>
                          <th className="py-2.5 px-2 font-semibold text-slate-500">{tc('truth.colApply')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono">
                        {truthTableData.rows.map((row, rIdx) => (
                          <tr
                            key={rIdx}
                            className={`transition-colors ${
                              row.isCurrentState ? 'bg-emerald-50/90 font-bold' : 'hover:bg-slate-50'
                            }`}
                          >
                            {row.inputValues.map((v, cIdx) => (
                              <td key={cIdx} className="py-2 px-3 border-r border-slate-100">
                                <span className={v === 1 ? 'text-blue-700 font-extrabold' : 'text-slate-400'}>
                                  {v}
                                </span>
                              </td>
                            ))}
                            {row.outputValues.map((v, cIdx) => (
                              <td
                                key={cIdx}
                                title={truthEntryTitle(v)}
                                className={`py-2 px-3 border-r border-slate-100 last:border-r-0 ${
                                  v === 'E' || v === '@' ? 'bg-red-100' : ''
                                }`}
                              >
                                <span className={truthEntryTextClass(v)}>{v}</span>
                              </td>
                            ))}
                            <td className="py-2 px-3">
                              {row.isCurrentState ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-sans font-bold bg-emerald-100 text-emerald-800">
                                  {tc('truth.live')}
                                </span>
                              ) : (
                                <span className="text-slate-300">-</span>
                              )}
                            </td>
                            <td className="py-2 px-2">
                              <button
                                onClick={() => {
                                  handleApplyInputsFromKMap(row.inputValues.map((v) => (v === 1 ? 1 : 0)), truthTableData.inputs);
                                  showToast(tc('truth.applied', { index: rIdx, bits: row.inputValues.join('') }));
                                }}
                                className="px-2 py-0.5 text-[10px] font-sans font-bold bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white rounded-md border border-blue-200 transition-colors cursor-pointer"
                                title={tc('truth.tryTip')}
                              >
                                {tc('truth.try')}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <p className="text-[11px] text-slate-500">
                    {tc('truth.liveNote')}
                  </p>
                </div>
              ) : (
                /* Karnaugh Map (K-Map) Tab */
                (() => {
                  const inputsCount = truthTableData.inputs.length;
                  const activeOut = truthTableData.outputs[kmapSelectedOutputIdx] || truthTableData.outputs[0];
                  if (!activeOut) return null;

                  if (inputsCount > 4) {
                    return (
                      <div className="p-8 text-center text-slate-600 text-sm space-y-2">
                        <p className="font-bold text-slate-800">{tc('truth.kmapLimit')}</p>
                        <p>{tc('truth.kmapLimitBody', { inputs: inputsCount })}</p>
                        {/* Quine-McCluskey still minimises up to 6 inputs, only the map itself is left out */}
                        {truthTableData.minimalExpressions && Object.keys(truthTableData.minimalExpressions).length > 0 && (
                          <div className="mt-4 text-left bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-2">
                            <span className="font-extrabold text-indigo-950 text-xs block">
                              {tc('truth.qmMinimal')}
                            </span>
                            {truthTableData.outputs.map((out) => {
                              const m = truthTableData.minimalExpressions?.[out.name];
                              if (!m) return null;
                              return (
                                <div key={out.id} className="font-mono text-xs text-indigo-900 bg-white px-2.5 py-1 rounded-lg border border-indigo-200 break-words">
                                  <strong>{out.name}</strong> = {m.expression}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  }

                  const GRAY_2 = [
                    { label: '00', vals: [0, 0] },
                    { label: '01', vals: [0, 1] },
                    { label: '11', vals: [1, 1] },
                    { label: '10', vals: [1, 0] },
                  ];

                  let rowDefs: { label: string; vals: number[] }[] = [];
                  let colDefs: { label: string; vals: number[] }[] = [];
                  let rowVarName = '';
                  let colVarName = '';

                  if (inputsCount === 1) {
                    rowVarName = truthTableData.inputs[0].name;
                    colVarName = '';
                    rowDefs = [{ label: '0', vals: [0] }, { label: '1', vals: [1] }];
                    colDefs = [{ label: '-', vals: [] }];
                  } else if (inputsCount === 2) {
                    rowVarName = truthTableData.inputs[0].name;
                    colVarName = truthTableData.inputs[1].name;
                    rowDefs = [{ label: '0', vals: [0] }, { label: '1', vals: [1] }];
                    colDefs = [{ label: '0', vals: [0] }, { label: '1', vals: [1] }];
                  } else if (inputsCount === 3) {
                    rowVarName = truthTableData.inputs[0].name;
                    colVarName = joinKMapVarNames([truthTableData.inputs[1].name, truthTableData.inputs[2].name]);
                    rowDefs = [{ label: '0', vals: [0] }, { label: '1', vals: [1] }];
                    colDefs = GRAY_2;
                  } else {
                    rowVarName = joinKMapVarNames([truthTableData.inputs[0].name, truthTableData.inputs[1].name]);
                    colVarName = joinKMapVarNames([truthTableData.inputs[2].name, truthTableData.inputs[3].name]);
                    rowDefs = GRAY_2;
                    colDefs = GRAY_2;
                  }

                  const { minterms, dontCares } = truthTableColumnTerms(truthTableData.rows, kmapSelectedOutputIdx);

                  return (
                    <div className="space-y-5">
                      {/* Output switcher if multiple outputs */}
                      {truthTableData.outputs.length > 1 && (
                        <div className="flex items-center gap-2 flex-wrap bg-slate-50 p-2 rounded-2xl border border-slate-200">
                          <span className="text-xs font-bold text-slate-500 pl-1">{tc('truth.output')}</span>
                          {truthTableData.outputs.map((out, idx) => (
                            <button
                              key={out.id}
                              onClick={() => setKmapSelectedOutputIdx(idx)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-mono font-bold cursor-pointer transition-colors ${
                                kmapSelectedOutputIdx === idx
                                  ? 'bg-indigo-600 text-white shadow-2xs'
                                  : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200'
                              }`}
                            >
                              {out.name}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* K-Map Matrix Table */}
                      <div className="flex justify-center p-2">
                        <div className="inline-block border-2 border-slate-300 rounded-2xl overflow-hidden shadow-xs bg-white">
                          <table className="border-collapse text-center font-mono">
                            <thead>
                              <tr>
                                <th className="p-3 bg-slate-100 text-slate-700 text-xs font-extrabold border-b-2 border-r-2 border-slate-300">
                                  <span className="text-indigo-600">{rowVarName}</span> \ <span className="text-cyan-600">{colVarName}</span>
                                </th>
                                {colDefs.map((col, cIdx) => (
                                  <th key={cIdx} className="px-5 py-2.5 bg-slate-100 text-cyan-700 font-black text-xs border-b-2 border-r border-slate-200 last:border-r-0">
                                    {col.label}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {rowDefs.map((row, rIdx) => (
                                <tr key={rIdx}>
                                  <td className="px-4 py-3 bg-slate-100 text-indigo-700 font-black text-xs border-b border-r-2 border-slate-300 last:border-b-0">
                                    {row.label}
                                  </td>
                                  {colDefs.map((col, cIdx) => {
                                    const combinedInputs = [...row.vals, ...col.vals];
                                    const matchingRow = truthTableData.rows.find((r) =>
                                      r.inputValues.slice(0, inputsCount).every((v, i) => v === combinedInputs[i])
                                    );
                                    const val: TruthTableEntry = matchingRow ? matchingRow.outputValues[kmapSelectedOutputIdx] : 0;
                                    const isErrorCell = val === 'E' || val === '@';
                                    const isLiveActive = matchingRow ? matchingRow.isCurrentState : false;
                                    const mIndex = combinedInputs.reduce((acc, bit, idx) => acc + (bit ? Math.pow(2, inputsCount - 1 - idx) : 0), 0);

                                    return (
                                      <td
                                        key={cIdx}
                                        onClick={() => handleApplyInputsFromKMap(combinedInputs, truthTableData.inputs)}
                                        title={`${truthEntryTitle(val) ? `${truthEntryTitle(val)}\n` : ''}${tc('truth.cellTip', { index: mIndex, rowVar: rowVarName, row: row.label, colVar: colVarName, col: col.label })}`}
                                        className={`relative px-7 py-5 border-b border-r border-slate-200 last:border-r-0 transition-all cursor-pointer hover:ring-2 hover:ring-indigo-400 hover:z-10 ${
                                          isLiveActive
                                            ? `ring-2 ring-blue-500 ring-inset ${isErrorCell ? 'bg-red-100' : 'bg-blue-50/70'}`
                                            : isErrorCell
                                            ? 'bg-red-100 hover:bg-red-200'
                                            : val === 1
                                            ? 'bg-emerald-50/80 hover:bg-emerald-100 font-black'
                                            : 'bg-white hover:bg-slate-50'
                                        }`}
                                      >
                                        <span className={`text-base font-black ${val === 1 ? 'text-emerald-600' : truthEntryTextClass(val)}`}>
                                          {val}
                                        </span>
                                        <span className="absolute bottom-1 right-1.5 text-[9px] font-sans text-slate-400 select-none">
                                          m{mIndex}
                                        </span>
                                        {isLiveActive && (
                                          <span className="absolute top-1 left-1.5 w-1.5 h-1.5 rounded-full bg-blue-500 animate-ping" />
                                        )}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      {/* Educational SOP & Minimized Formula */}
                      <div className="bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-3 text-xs">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                          <span className="font-bold text-indigo-950">{tc('truth.canonicalSop')}</span>
                          <span className="font-mono font-bold text-indigo-700 bg-white px-2.5 py-1 rounded-lg border border-indigo-200 shadow-2xs">
                            {activeOut.name} = Σm({minterms.length > 0 ? minterms.join(', ') : '∅'})
                            {dontCares.length > 0 && ` + d(${dontCares.join(', ')})`}
                          </span>
                        </div>

                        {/* Minimal SOP via Quine-McCluskey / K-Map */}
                        {truthTableData.minimalExpressions?.[activeOut.name] && (
                          <div className="pt-2 border-t border-indigo-200/60 space-y-2">
                            <div className="flex items-center justify-between flex-wrap gap-2">
                              <div>
                                <span className="font-extrabold text-indigo-950 block">{tc('truth.minimal')}</span>
                                <span className="text-[11px] text-slate-500">{tc('truth.minimalHint')}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono font-black text-indigo-900 bg-white px-3 py-1.5 rounded-xl border border-indigo-300 shadow-xs text-sm">
                                  {activeOut.name} = {truthTableData.minimalExpressions[activeOut.name].expression}
                                </span>
                                {truthTableData.minimalExpressions[activeOut.name].expression !== '0' &&
                                 truthTableData.minimalExpressions[activeOut.name].expression !== '1' && (
                                  <button
                                    onClick={() => {
                                      try {
                                        // Synthesise with one-letter variables (input names may be words like
                                        // "Cin", which the parser would read as C·i·n), then give the
                                        // switches their real names back
                                        const outIdx = truthTableData.outputs.findIndex((o) => o.name === activeOut.name);
                                        const terms = truthTableColumnTerms(truthTableData.rows, outIdx);
                                        const letters = truthTableData.inputs.map((_, k) => String.fromCharCode(65 + k));
                                        const expr = minimizeBooleanExpression(letters, terms.minterms, terms.dontCares).expression;
                                        const synthesized = synthesizeCircuitFromBooleanExpression(expr);
                                        const renamed = synthesized.components.map((c) => {
                                          const letter = c.type === 'switch' ? letters.find((l) => c.label === te('expression.input', { name: l })) : undefined;
                                          const original = letter ? truthTableData.inputs[letter.charCodeAt(0) - 65]?.name : undefined;
                                          return original ? { ...c, label: original } : c;
                                        });
                                        recordHistory();
                                        commitCircuit(renamed, synthesized.wires);
                                        setSelectedCompIds([]);
                                        setSelectedWireIds([]);
                                        setShowTruthTable(false);
                                        playSwitchSound(true);
                                        showToast(tc('truth.synthDone', { name: activeOut.name, expr }));
                                      } catch (err: unknown) {
                                        console.error('Synthesis error:', err);
                                        showToast(err instanceof Error ? err.message : tc('truth.synthFailed'));
                                      }
                                    }}
                                    className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-xs flex items-center gap-1.5"
                                    title={tc('truth.synthTip')}
                                  >
                                    <Sparkles className="w-3.5 h-3.5" />
                                    <span>{tc('truth.synth')}</span>
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Prime Implicants Badges */}
                            {truthTableData.minimalExpressions[activeOut.name].primeImplicants.length > 0 && (
                              <div className="flex items-center gap-1.5 flex-wrap pt-1 text-[11px]">
                                <span className="font-bold text-slate-500">{tc('truth.primes')}</span>
                                {truthTableData.minimalExpressions[activeOut.name].primeImplicants.map((pi, pIdx) => (
                                  <span
                                    key={pIdx}
                                    className="px-2 py-0.5 bg-white border border-indigo-200 text-indigo-800 rounded-lg font-mono font-bold text-[11px]"
                                  >
                                    {pi}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {truthTableData.booleanExpressions?.[activeOut.name] &&
                         truthTableData.booleanExpressions[activeOut.name] !== truthTableData.minimalExpressions?.[activeOut.name]?.expression && (
                          <div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-indigo-200/50">
                            <span className="font-bold text-slate-600">{tc('truth.structural')}</span>
                            <span className="font-mono text-slate-700 bg-white/70 px-2 py-0.5 rounded-lg border border-slate-200 text-[11px]">
                              {activeOut.name} = {truthTableData.booleanExpressions[activeOut.name]}
                            </span>
                          </div>
                        )}

                        <p className="text-[11px] text-indigo-900/70 pt-1 leading-relaxed">
                          {tc('truth.grayNote')}
                        </p>
                      </div>
                    </div>
                  );
                })()
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                onClick={() => setShowTruthTable(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
              >
                {tc('dialog.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename Component Label Modal */}
      {renameModalCompId && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-sm w-full border border-slate-200 shadow-2xl p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-900 text-base flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-blue-600" />
                <span>{tc('rename.title')}</span>
              </h3>
              <button
                onClick={() => setRenameModalCompId(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1">{tc('rename.label')}</label>
              <input
                type="text"
                value={renameInputVal}
                onChange={(e) => setRenameInputVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSaveRename();
                  if (e.key === 'Escape') setRenameModalCompId(null);
                }}
                autoFocus
                readOnly={partFixedLabel(components.find((c) => c.id === renameModalCompId)?.type ?? '') !== undefined}
                title={partFixedLabel(components.find((c) => c.id === renameModalCompId)?.type ?? '') !== undefined ? tc('attr.labelFixedTip') : undefined}
                placeholder={tc('rename.placeholder')}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-mono focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600 block mb-1.5">{tc('rename.position')}</label>
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-semibold text-slate-600">
                {(['bottom', 'top', 'center', 'hidden'] as const).map((pos) => (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => setRenameLabelPos(pos)}
                    className={`py-1 rounded-lg text-center font-medium cursor-pointer transition-colors ${
                      renameLabelPos === pos ? 'bg-white text-blue-600 shadow-xs font-bold' : 'hover:text-slate-900'
                    }`}
                  >
                    {pos === 'bottom' ? tc('rename.bottom') : pos === 'top' ? tc('rename.top') : pos === 'center' ? tc('rename.center') : tc('rename.hidden')}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                onClick={() => setRenameModalCompId(null)}
                className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold cursor-pointer"
              >
                {tc('dialog.cancel')}
              </button>
              <button
                onClick={handleSaveRename}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold cursor-pointer shadow-2xs"
              >
                {tc('dialog.save')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Boolean logic synthesizer modal (builds a circuit from a Boolean expression or a truth table) */}
      {showSynthesizer && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-amber-50 to-orange-50">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-2xl bg-amber-500 text-white shadow-xs">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base">
                    {tc('synth.title')}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {tc('synth.subtitle')}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowSynthesizer(false)}
                className="p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Mode Switcher Tabs */}
            <div className="flex border-b border-slate-200 bg-slate-50 px-6 pt-3 gap-2">
              <button
                onClick={() => setSynthMode('expression')}
                className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 cursor-pointer flex items-center gap-1.5 ${
                  synthMode === 'expression'
                    ? 'border-amber-600 text-amber-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <FileCode className="w-3.5 h-3.5" />
                <span>{tc('synth.tabExpr')}</span>
              </button>
              <button
                onClick={() => setSynthMode('truthTable')}
                className={`pb-2.5 px-3 text-xs font-bold transition-all border-b-2 cursor-pointer flex items-center gap-1.5 ${
                  synthMode === 'truthTable'
                    ? 'border-amber-600 text-amber-900'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Table className="w-3.5 h-3.5" />
                <span>{tc('synth.tabTable')}</span>
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 overflow-y-auto flex-1">
              {synthMode === 'expression' ? (
                <>
                  {/* Formula Input */}
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-700 block">
                      {tc('synth.function')}
                    </label>
                    <div className="relative">
                      <input
                        type="text"
                        value={synthExprInput}
                        onChange={(e) => {
                          setSynthExprInput(e.target.value);
                          if (synthError) setSynthError(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleRunSynthesizer();
                          if (e.key === 'Escape') setShowSynthesizer(false);
                        }}
                        placeholder={tc('synth.placeholder')}
                        autoFocus
                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-2xl text-sm font-mono font-bold text-slate-900 focus:bg-white focus:border-amber-500 focus:ring-2 focus:ring-amber-200/50 focus:outline-none transition-all shadow-inner"
                      />
                    </div>
                  </div>

                  {/* Quick Formula Preset Pills */}
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                      {tc('synth.quick')}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {[
                        { label: "F = A · B + C'", expr: "A * B + C'" },
                        { label: "Y = (A + B) · C'", expr: "(A + B) * C'" },
                        { label: "Sum = A ⊕ B ⊕ Cin", expr: "A ^ B ^ Cin" },
                        { label: "Carry = A·B + Cin·(A⊕B)", expr: "A * B + Cin * (A ^ B)" },
                        { label: "Majority = AB + BC + AC", expr: "A * B + B * C + A * C" },
                        { label: "XNOR = (A ⊕ B)'", expr: "(A ^ B)'" },
                      ].map((p, idx) => (
                        <button
                          key={idx}
                          onClick={() => {
                            setSynthExprInput(p.expr);
                            setSynthError(null);
                          }}
                          className="px-3 py-1.5 rounded-xl text-xs font-mono font-semibold bg-slate-100 hover:bg-amber-100 hover:text-amber-900 text-slate-700 border border-slate-200 hover:border-amber-300 transition-colors cursor-pointer"
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Syntax Operator Reference */}
                  <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 text-xs space-y-2">
                    <span className="font-bold text-slate-700 block">{tc('synth.operators')}</span>
                    <div className="grid grid-cols-2 gap-2 text-slate-600 font-mono text-[11px]">
                      <div><strong className="text-slate-800">{tc('synth.opAnd')}</strong> <code>*</code>, <code>&</code>{tc('synth.opOr')}<code>AB</code></div>
                      <div><strong className="text-slate-800">{tc('synth.opOrLabel')}</strong> <code>+</code>, <code>|</code></div>
                      <div><strong className="text-slate-800">{tc('synth.opNot')}</strong> <code>A'</code>, <code>!A</code>, <code>~A</code></div>
                      <div><strong className="text-slate-800">{tc('synth.opXor')}</strong> <code>^</code>, <code>⊕</code></div>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Truth Table Config */}
                  <div className="space-y-4">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-700">{tc('synth.varCount')}</label>
                      <div className="flex gap-1.5">
                        {([2, 3, 4] as const).map((num) => (
                          <button
                            key={num}
                            onClick={() => {
                              setSynthVarsCount(num);
                              const total = Math.pow(2, num);
                              const nextVals: Record<number, LogicValue> = {};
                              for (let i = 0; i < total; i++) {
                                nextVals[i] = (synthTruthValues[i] ?? 0) as LogicValue;
                              }
                              setSynthTruthValues(nextVals);
                            }}
                            className={`px-3 py-1 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                              synthVarsCount === num
                                ? 'bg-amber-600 text-white'
                                : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                            }`}
                          >
                            {tc('synth.vars', { vars: num, names: ['A, B', 'A, B, C', 'A, B, C, D'][num - 2] })}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Interactive Truth Table Grid */}
                    <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-2xl">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-100 sticky top-0 border-b border-slate-200 text-slate-700 font-mono text-[11px]">
                          <tr>
                            <th className="p-2 text-center w-12">m</th>
                            {['A', 'B', 'C', 'D'].slice(0, synthVarsCount).map((v) => (
                              <th key={v} className="p-2 text-center">{v}</th>
                            ))}
                            <th className="p-2 text-center font-bold text-amber-800 w-24">{tc('synth.outF')}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 font-mono">
                          {Array.from({ length: Math.pow(2, synthVarsCount) }).map((_, idx) => {
                            const bin = idx.toString(2).padStart(synthVarsCount, '0');
                            const val = synthTruthValues[idx] ?? 0;
                            return (
                              <tr key={idx} className="hover:bg-amber-50/40 transition-colors">
                                <td className="p-2 text-center text-slate-400 text-[10px]">m{idx}</td>
                                {bin.split('').map((bit, bIdx) => (
                                  <td key={bIdx} className="p-2 text-center text-slate-700 font-bold">{bit}</td>
                                ))}
                                <td className="p-1.5 text-center">
                                  <button
                                    onClick={() => {
                                      setSynthTruthValues((prev) => ({
                                        ...prev,
                                        [idx]: prev[idx] === 1 ? 0 : 1,
                                      }));
                                    }}
                                    className={`w-12 py-1 rounded-lg font-bold text-xs cursor-pointer transition-all ${
                                      val === 1
                                        ? 'bg-amber-500 text-white shadow-2xs font-black'
                                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                                    }`}
                                  >
                                    {val}
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Live Solved K-Map Equation Preview */}
                    <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-2xl flex items-center justify-between gap-3">
                      <div>
                        <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">
                          {tc('synth.kmapSimplified')}
                        </span>
                        <span className="font-mono text-sm font-extrabold text-amber-950">
                          F = {liveSolvedKMap?.simplifiedSOP || '0'}
                        </span>
                      </div>
                      <span className="text-[10px] bg-white px-2.5 py-1 rounded-lg border border-amber-200 text-amber-700 font-mono font-bold shrink-0">
                        {tc('synth.minterms', { minterms: Object.values(synthTruthValues).filter((v) => v === 1).length })}
                      </span>
                    </div>
                  </div>
                </>
              )}

              {/* Common Synthesis Parameters (Gate Family & Placement) */}
              <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Gate Family Preference */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 block">
                    {tc('synth.gateFamily')}
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {[
                      { id: 'standard' as const, label: tc('synth.familyStandard') },
                      { id: 'nand' as const, label: tc('synth.familyNand') },
                      { id: 'nor' as const, label: tc('synth.familyNor') },
                    ].map((g) => (
                      <button
                        key={g.id}
                        onClick={() => setSynthGateType(g.id)}
                        className={`p-2 rounded-xl text-center text-[10.5px] font-bold border transition-colors cursor-pointer ${
                          synthGateType === g.id
                            ? 'bg-amber-100 border-amber-400 text-amber-900 font-extrabold'
                            : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600'
                        }`}
                      >
                        {g.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Placement Mode */}
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 block">
                    {tc('synth.placement')}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {[
                      { id: 'replace' as const, label: tc('synth.placeReplace') },
                      { id: 'append' as const, label: tc('synth.placeAppend') },
                    ].map((p) => (
                      <button
                        key={p.id}
                        onClick={() => setSynthPlacement(p.id)}
                        className={`p-2 rounded-xl text-center text-[10.5px] font-bold border transition-colors cursor-pointer ${
                          synthPlacement === p.id
                            ? 'bg-amber-100 border-amber-400 text-amber-900 font-extrabold'
                            : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {synthError && (
                <p className="text-xs font-semibold text-rose-600 flex items-center gap-1.5 bg-rose-50 p-2.5 rounded-xl border border-rose-200">
                  <span>⚠</span>
                  <span>{synthError}</span>
                </p>
              )}
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-[11px] text-slate-500">
                {synthPlacement === 'replace'
                  ? tc('synth.replaceNote')
                  : tc('synth.appendNote')}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowSynthesizer(false)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer transition-colors"
                >
                  {tc('dialog.cancel')}
                </button>
                <button
                  onClick={handleRunSynthesizer}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{tc('synth.run')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Keyboard Shortcuts Guide Modal */}
      {showShortcutsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-lg w-full overflow-hidden flex flex-col max-h-[85vh] animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-indigo-100 text-indigo-700 rounded-xl">
                  <Keyboard className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-800 text-base">{tc('shortcuts.title')}</h3>
                  <p className="text-xs text-slate-500">{tc('shortcuts.subtitle')}</p>
                </div>
              </div>
              <button
                onClick={() => setShowShortcutsModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-lg cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  { key: tc('shortcuts.kSpaceTap'), desc: tc('shortcuts.runPause') },
                  { key: tc('shortcuts.kStep'), desc: tc('shortcuts.step') },
                  { key: 'Delete / Backspace', desc: tc('shortcuts.delete') },
                  { key: 'Ctrl + Z', desc: tc('shortcuts.undo') },
                  { key: 'Ctrl + Y', desc: tc('shortcuts.redo') },
                  { key: 'Ctrl + D', desc: tc('shortcuts.duplicate') },
                  { key: 'R', desc: tc('shortcuts.rotate') },
                  { key: 'Ctrl + C / X / V', desc: tc('shortcuts.clipboard') },
                  { key: tc('shortcuts.kShiftClick'), desc: tc('shortcuts.multiSelect') },
                  { key: tc('shortcuts.kLeftDrag'), desc: tc('shortcuts.marquee') },
                  { key: tc('shortcuts.kRightHand'), desc: tc('shortcuts.pan') },
                  { key: tc('shortcuts.kSpaceHold'), desc: tc('shortcuts.panShortcut') },
                  { key: '+ / -', desc: tc('shortcuts.zoom') },
                  { key: '0', desc: tc('shortcuts.resetView') },
                  { key: 'Esc', desc: tc('shortcuts.escape') },
                  { key: tc('shortcuts.kDoubleClick'), desc: tc('shortcuts.rename') },
                  ...(desktopMode ? [{ key: 'Ctrl + B', desc: tc('shortcuts.toolbox') }] : []),
                ].map((item, idx) => (
                  <div
                    key={idx}
                    className="p-2.5 bg-slate-50 rounded-xl border border-slate-200/80 flex items-center justify-between gap-2"
                  >
                    <span className="text-slate-600 font-medium">{item.desc}</span>
                    <kbd className="px-2 py-1 bg-white border border-slate-300 rounded-md font-mono text-[11px] font-bold text-slate-800 shadow-2xs whitespace-nowrap">
                      {item.key}
                    </kbd>
                  </div>
                ))}
              </div>

              <div className="p-3 bg-blue-50/70 rounded-2xl border border-blue-200 text-blue-900 leading-relaxed text-[11.5px]">
                💡 <strong>{tc('shortcuts.tipLabel')}</strong>{tc('shortcuts.tip')}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                onClick={() => setShowShortcutsModal(false)}
                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
              >
                {tc('shortcuts.ok')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* IC Datasheets & Pinout Viewer Modal */}
      {showDatasheetModal && (() => {
        // The sheets that match the search; the right pane shows the selected one, or the first match when the
        // selection is filtered out, or nothing when no sheet matches
        const datasheetList = DATASHEETS.map((d) => localizedDatasheet(d)).filter((ds) => datasheetMatches(ds, datasheetSearch));
        const activeDatasheet = datasheetList.find((ds) => ds.id === selectedDatasheetId) ?? datasheetList[0];
        return (
        <div
          data-datasheet-modal
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setShowDatasheetModal(false);
          }}
        >
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-5xl w-full h-[88vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-100 text-indigo-700 rounded-2xl shadow-xs">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-800 text-base flex items-center gap-2">
                    {tc('datasheet.title')}
                    <span className="px-2 py-0.5 bg-indigo-100 text-indigo-700 text-[10px] font-mono font-bold rounded-full">
                      DIP Pinout
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    {tc('datasheet.subtitle')}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowDatasheetModal(false)}
                title={tc('dialog.close')}
                aria-label={tc('dialog.close')}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Content: Left IC list, Right details */}
            <div className="flex-1 flex overflow-hidden">
              {/* Left IC Selector List */}
              <div className="w-72 sm:w-80 border-r border-slate-200 bg-slate-50 flex flex-col shrink-0">
                <div className="p-3 border-b border-slate-200">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      placeholder={tc('datasheet.search')}
                      value={datasheetSearch}
                      onChange={(e) => setDatasheetSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500 font-medium"
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto px-2 pb-2">
                  {datasheetList.length === 0 && (
                    <p data-datasheet-empty className="px-2 py-6 text-center text-xs text-slate-500">
                      {tc('datasheet.noMatch', { query: datasheetSearch.trim() })}
                    </p>
                  )}
                  {DATASHEET_GROUPS.map((group) => {
                    const inGroup = datasheetList.filter((ds) => datasheetGroup(ds) === group);
                    if (inGroup.length === 0) return null;
                    const groupTitle = datasheetGroupTitle(group);
                    return (
                      <div key={group} data-datasheet-group={group}>
                        <div className="sticky top-0 z-10 -mx-2 px-3 pt-2.5 pb-1.5 bg-slate-50/95 backdrop-blur-xs text-[10px] font-bold text-slate-500 uppercase tracking-wider flex items-center justify-between">
                          <span>{groupTitle}</span>
                          <span className="font-mono font-semibold">{inGroup.length}</span>
                        </div>
                        <div className="space-y-1">
                          {inGroup.map((ds) => {
                            const isSelected = ds.id === activeDatasheet?.id;
                            return (
                              <button
                                key={ds.id}
                                data-datasheet-item={ds.id}
                                onClick={() => setSelectedDatasheetId(ds.id)}
                                className={`w-full text-left p-2.5 rounded-xl transition-all cursor-pointer border ${
                                  isSelected
                                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                                    : 'bg-white text-slate-700 hover:bg-slate-100 border-slate-200/80'
                                }`}
                              >
                                <div className="flex items-center justify-between mb-1 gap-2">
                                  <span
                                    className={`font-mono font-extrabold text-xs px-2 py-0.5 rounded-md ${
                                      isSelected
                                        ? 'bg-indigo-700/60 text-white'
                                        : 'bg-slate-100 text-slate-800'
                                    }`}
                                  >
                                    {ds.code}
                                  </span>
                                  {ds.category !== groupTitle && (
                                    <span
                                      className={`text-[10px] font-semibold truncate ${
                                        isSelected ? 'text-indigo-200' : 'text-slate-400'
                                      }`}
                                    >
                                      {ds.category}
                                    </span>
                                  )}
                                </div>
                                <p
                                  className={`text-[11px] line-clamp-1 font-medium ${
                                    isSelected ? 'text-indigo-100' : 'text-slate-600'
                                  }`}
                                >
                                  {ds.name}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right IC Details View */}
              {(() => {
                const activeDS = activeDatasheet;
                if (!activeDS) {
                  return (
                    <div className="flex-1 flex items-center justify-center p-8 bg-white text-xs text-slate-400">
                      {tc('datasheet.noMatchPane')}
                    </div>
                  );
                }
                const halfCount = Math.ceil(activeDS.pins.length / 2);
                const leftPins = activeDS.pins.slice(0, halfCount);
                // Right pins: in physical DIP ICs, pin N is top-right, down to N/2+1 at bottom-right
                const rightPins = activeDS.pins.slice(halfCount).reverse();

                return (
                  <div className="flex-1 overflow-y-auto p-5 sm:p-7 space-y-6 bg-white">
                    {/* Top Header Card */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-2xl bg-slate-50 border border-slate-200/80">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <h2 className="text-xl font-extrabold text-slate-900 font-mono tracking-tight">
                            {activeDS.code}
                          </h2>
                          <span className="px-2.5 py-0.5 bg-indigo-100 text-indigo-700 font-bold text-xs rounded-full">
                            {activeDS.packageType}
                          </span>
                          <span className="px-2.5 py-0.5 bg-slate-200/80 text-slate-700 font-semibold text-xs rounded-full">
                            {activeDS.category}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 font-medium">{activeDS.name}</p>
                      </div>

                      {activeDS.simulatorCompType && (
                        <button
                          onClick={() => {
                            if (activeDS.simulatorCompType) {
                              handleAddComponent(activeDS.simulatorCompType, activeDS.simulatorSetup);
                              setShowDatasheetModal(false);
                            }
                          }}
                          className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-2 transition-colors shrink-0"
                        >
                          <Plus className="w-4 h-4" />
                          <span>{activeDS.simulatorNote ? tc('datasheet.addSimplified') : tc('datasheet.add')}</span>
                        </button>
                      )}
                    </div>

                    {activeDS.simulatorNote && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                        <strong>{tc('datasheet.differs')}</strong> {activeDS.simulatorNote}
                      </div>
                    )}

                    {/* Description */}
                    <div>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-1.5">
                        {tc('datasheet.overview')}
                      </h4>
                      <p className="text-xs text-slate-600 leading-relaxed bg-slate-50/50 p-3 rounded-xl border border-slate-100">
                        {activeDS.description}
                      </p>
                    </div>

                    {/* DIP Pinout Diagram */}
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-2">
                          <Cpu className="w-4 h-4 text-indigo-600" />
                          <span>{tc('datasheet.pinout')}</span>
                        </h4>
                        <div className="flex items-center gap-3 text-[10px] text-slate-500 font-medium">
                          <span className="flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" /> {tc('datasheet.legendIn')}
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" /> {tc('datasheet.legendOut')}
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-amber-500 inline-block" /> {tc('datasheet.legendCtrl')}
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" /> {tc('datasheet.legendPower')}
                          </span>
                          {activeDS.pins.some((p) => p.type === 'io') && (
                            <span className="flex items-center gap-1">
                              <span className="w-2.5 h-2.5 rounded-full bg-violet-500 inline-block" /> {tc('datasheet.legendIo')}
                            </span>
                          )}
                          {activeDS.pins.some((p) => p.type === 'nc') && (
                            <span className="flex items-center gap-1">
                              <span className="w-2.5 h-2.5 rounded-full bg-slate-300 inline-block" /> {tc('datasheet.legendNc')}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Realistic DIP Chip Package */}
                      <div className="p-4 bg-slate-900/5 rounded-2xl border border-slate-200/80 flex justify-center items-center overflow-x-auto">
                        <div className="flex items-stretch gap-1 sm:gap-2">
                          {/* Left Pin Rows */}
                          <div className="flex flex-col justify-around py-3 items-end">
                            {leftPins.map((p) => {
                              const badgeBg =
                                p.type === 'in'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                  : p.type === 'out'
                                  ? 'bg-blue-50 text-blue-700 border-blue-300'
                                  : p.type === 'ctrl'
                                  ? 'bg-amber-50 text-amber-700 border-amber-300'
                                  : p.type === 'io'
                                  ? 'bg-violet-50 text-violet-700 border-violet-300'
                                  : p.type === 'nc'
                                  ? 'bg-slate-50 text-slate-400 border-slate-300 border-dashed'
                                  : 'bg-red-50 text-red-700 border-red-300';
                              return (
                                <div key={p.pin} className="flex items-center gap-1.5 sm:gap-2 h-7" title={`Pin ${p.pin} (${p.label}): ${p.desc}`}>
                                  <span className="text-[10px] font-mono text-slate-400 w-4 text-right shrink-0">
                                    {p.pin}
                                  </span>
                                  <span
                                    className={`w-16 sm:w-[68px] shrink-0 py-0.5 rounded font-mono font-bold text-[10px] sm:text-[11px] border shadow-2xs truncate text-center ${badgeBg}`}
                                  >
                                    {p.label}
                                  </span>
                                  <div className="w-3.5 sm:w-4 h-1 bg-slate-400 rounded-sm shrink-0" />
                                </div>
                              );
                            })}
                          </div>

                          {/* IC Body */}
                          <div className="w-36 sm:w-44 bg-slate-900 rounded-xl border-2 border-slate-700 shadow-xl py-4 px-3 flex flex-col items-center justify-between relative text-center shrink-0">
                            {/* Top Notch Cutout */}
                            <div className="w-8 h-4 bg-slate-200 rounded-b-full border-b-2 border-slate-700 mb-2 -mt-4 shadow-inner" />

                            <div className="my-auto space-y-1">
                              <p className="font-mono font-extrabold text-slate-100 text-sm tracking-wider">
                                {activeDS.code}
                              </p>
                              <p className="text-[8px] font-mono text-slate-400 tracking-widest uppercase">
                                {activeDS.packageType}
                              </p>
                              <p className="text-[8px] font-mono text-indigo-400 tracking-wider">
                                LOGICDESIGN IC
                              </p>
                            </div>

                            {/* Pin 1 mark: the top-left corner, next to pin 1 */}
                            <div className="absolute top-2 left-2 w-2 h-2 rounded-full bg-slate-500" title={tc('datasheet.pin1Dot')} />
                          </div>

                          {/* Right Pin Rows */}
                          <div className="flex flex-col justify-around py-3 items-start">
                            {rightPins.map((p) => {
                              const badgeBg =
                                p.type === 'in'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                                  : p.type === 'out'
                                  ? 'bg-blue-50 text-blue-700 border-blue-300'
                                  : p.type === 'ctrl'
                                  ? 'bg-amber-50 text-amber-700 border-amber-300'
                                  : p.type === 'io'
                                  ? 'bg-violet-50 text-violet-700 border-violet-300'
                                  : p.type === 'nc'
                                  ? 'bg-slate-50 text-slate-400 border-slate-300 border-dashed'
                                  : 'bg-red-50 text-red-700 border-red-300';
                              return (
                                <div key={p.pin} className="flex items-center gap-1.5 sm:gap-2 h-7" title={`Pin ${p.pin} (${p.label}): ${p.desc}`}>
                                  <div className="w-3.5 sm:w-4 h-1 bg-slate-400 rounded-sm shrink-0" />
                                  <span
                                    className={`w-16 sm:w-[68px] shrink-0 py-0.5 rounded font-mono font-bold text-[10px] sm:text-[11px] border shadow-2xs truncate text-center ${badgeBg}`}
                                  >
                                    {p.label}
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-400 w-4 text-left shrink-0">
                                    {p.pin}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Pin Descriptions Table */}
                      <div className="mt-3 overflow-hidden border border-slate-200 rounded-2xl shadow-2xs">
                        <div className="px-4 py-2 bg-slate-100/70 border-b border-slate-200 text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center justify-between">
                          <span>{tc('datasheet.pinTable')}</span>
                          <span className="text-[10px] text-slate-400 font-normal">{tc('datasheet.pinCount', { pins: activeDS.pins.length })}</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 bg-white max-h-48 overflow-y-auto">
                          <div className="divide-y divide-slate-100">
                            {leftPins.map((p) => (
                              <div key={p.pin} className="px-3.5 py-1.5 flex items-center gap-2.5 text-xs hover:bg-slate-50/80 transition-colors">
                                <span className="w-5 text-right font-mono text-[11px] text-slate-400 font-bold">{p.pin}</span>
                                <span className="font-mono font-bold text-[11px] text-slate-800 w-14 shrink-0">{p.label}</span>
                                <span className="text-[11px] text-slate-600 truncate flex-1" title={p.desc}>{p.desc}</span>
                              </div>
                            ))}
                          </div>
                          <div className="divide-y divide-slate-100">
                            {rightPins.map((p) => (
                              <div key={p.pin} className="px-3.5 py-1.5 flex items-center gap-2.5 text-xs hover:bg-slate-50/80 transition-colors">
                                <span className="w-5 text-right font-mono text-[11px] text-slate-400 font-bold">{p.pin}</span>
                                <span className="font-mono font-bold text-[11px] text-slate-800 w-14 shrink-0">{p.label}</span>
                                <span className="text-[11px] text-slate-600 truncate flex-1" title={p.desc}>{p.desc}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Truth Table / Function Table */}
                    {activeDS.truthTableRows.length > 0 && (
                    <div>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2">
                        {tc('datasheet.truthTable')}
                      </h4>
                      <div className="overflow-x-auto border border-slate-200 rounded-2xl shadow-2xs">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-slate-100/80 text-slate-700 font-bold border-b border-slate-200">
                            <tr>
                              {activeDS.truthTableHeaders.map((head, i) => (
                                <th key={i} className="px-3.5 py-2 font-mono text-[11px]">
                                  {head}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                            {activeDS.truthTableRows.map((row, rIdx) => (
                              <tr key={rIdx} className={rIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/60'}>
                                {row.map((cell, cIdx) => (
                                  <td key={cIdx} className="px-3.5 py-2 text-slate-700 whitespace-nowrap">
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

                    {/* Key Features */}
                    {activeDS.features.length > 0 && (
                    <div>
                      <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2">
                        {tc('datasheet.features')}
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {activeDS.features.map((feat, idx) => (
                          <div
                            key={idx}
                            className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-start gap-2 text-xs text-slate-700"
                          >
                            <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{feat}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    )}

                    {/* Application Notes (a generated sheet: where it comes from) */}
                    {activeDS.applicationNotes && (
                      <div className="p-4 bg-indigo-50/70 border border-indigo-200/80 rounded-2xl text-xs text-indigo-900 leading-relaxed">
                        💡 <strong>{activeDS.generated ? tc('datasheet.basicSheet') : tc('datasheet.appNote')}</strong> {activeDS.applicationNotes}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-xs text-slate-500">
                {tc('datasheet.footerLead')}<strong>{DATASHEETS.length}</strong>{tc('datasheet.footerTail')}
              </span>
              <button
                onClick={() => setShowDatasheetModal(false)}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
              >
                {tc('dialog.close')}
              </button>
            </div>
          </div>
        </div>
        );
      })()}

      {/* Subcircuit / Custom IC Packaging Modal */}
      {icMenu && (() => {
        const def = peekSubcircuitDefinition(icMenu.defId);
        if (!def) return null;
        const dark = cadTheme === 'dark';
        const item = `w-full text-left px-3 py-1.5 text-xs cursor-pointer flex items-center gap-2 ${dark ? 'hover:bg-slate-700' : 'hover:bg-slate-100'}`;
        const cur = def.appearance?.style ?? 'chip';
        return (
          <div
            className="fixed inset-0 z-[70]"
            onMouseDown={() => setIcMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setIcMenu(null);
            }}
          >
            <div
              id="ic-context-menu"
              className={`absolute min-w-[13rem] py-1 rounded-xl border shadow-xl ${dark ? 'bg-slate-800 border-slate-700 text-slate-200' : 'bg-white border-slate-200 text-slate-800'}`}
              style={{ left: Math.min(icMenu.x, window.innerWidth - 230), top: Math.max(8, Math.min(icMenu.y, window.innerHeight - 440)) }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className={`px-3 py-1 text-[10px] font-bold uppercase tracking-wide ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{def.name}</div>
              <button
                className={item}
                onClick={() => {
                  setIcMenu(null);
                  setAppearanceEditDefId(def.id);
                }}
              >
                <Shapes className="w-3.5 h-3.5 text-blue-500" />
                {tc('icMenu.editLook')}
              </button>
              <div className={`my-1 border-t ${dark ? 'border-slate-700' : 'border-slate-200'}`} />
              <div className={`px-3 py-0.5 text-[10px] font-semibold ${dark ? 'text-slate-400' : 'text-slate-500'}`}>{tc('icMenu.look')}</div>
              {APPEARANCE_STYLE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  className={item}
                  title={o.title}
                  onClick={() => {
                    setIcMenu(null);
                    applySubcircuitAppearance(def.id, appearanceWithStyle(def, o.value));
                  }}
                >
                  <span className="w-3.5 text-center">{cur === o.value ? '●' : ''}</span>
                  {o.label}
                </button>
              ))}
              {(() => {
                const comp = components.find((c) => c.id === icMenu.compId);
                return comp && hasRoleEntries(comp) ? (
                  <>
                    <div className={`my-1 border-t ${dark ? 'border-slate-700' : 'border-slate-200'}`} />
                    <DebugRoleItems comp={comp} dark={dark} onSetRole={handleRv32iSetRole} onDone={() => setIcMenu(null)} />
                  </>
                ) : null;
              })()}
            </div>
          </div>
        );
      })()}

      {rv32iRoleMenu && components.some((c) => c.id === rv32iRoleMenu.compId) && (
        <DebugRoleMenu
          x={rv32iRoleMenu.x}
          y={rv32iRoleMenu.y}
          comp={components.find((c) => c.id === rv32iRoleMenu.compId)!}
          dark={cadTheme === 'dark'}
          onSetRole={handleRv32iSetRole}
          onClose={() => setRv32iRoleMenu(null)}
        />
      )}

      {appearanceEditDefId && peekSubcircuitDefinition(appearanceEditDefId) && (
        <AppearanceEditor
          key={appearanceEditDefId}
          def={peekSubcircuitDefinition(appearanceEditDefId)!}
          dark={cadTheme === 'dark'}
          onClose={() => setAppearanceEditDefId(null)}
          onSave={(app) => {
            const id = appearanceEditDefId;
            setAppearanceEditDefId(null);
            applySubcircuitAppearance(id, app);
            showToast(tc('icMenu.saved'));
          }}
        />
      )}

      {showSubcircuitModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-2xl w-full max-h-[88vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-blue-100 text-blue-700 rounded-2xl shadow-xs">
                  <Package className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-800 text-base flex items-center gap-2">
                    {tc('packager.title')}
                    <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-[10px] font-mono font-bold rounded-full">
                      {tc('packager.badge')}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    {tc('packager.subtitle')}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowSubcircuitModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
              {components.length === 0 ? (
                <div className="text-center py-12 px-4 space-y-3">
                  <div className="w-14 h-14 bg-slate-100 rounded-3xl flex items-center justify-center mx-auto text-slate-400">
                    <Package className="w-7 h-7" />
                  </div>
                  <h4 className="font-bold text-slate-700 text-sm">{tc('packager.emptyTitle')}</h4>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    {tc('packager.emptyBody')}
                  </p>
                </div>
              ) : (
                <>
                  {/* IC Configuration Fields */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        {tc('packager.name')}
                      </label>
                      <input
                        type="text"
                        value={subcircuitName}
                        onChange={(e) => setSubcircuitName(e.target.value.toUpperCase())}
                        placeholder={tc('packager.namePh')}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl font-mono font-bold text-xs text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1.5">
                        {tc('packager.desc')}
                      </label>
                      <input
                        type="text"
                        value={subcircuitDesc}
                        onChange={(e) => setSubcircuitDesc(e.target.value)}
                        placeholder={tc('packager.descPh')}
                        className="w-full px-3.5 py-2 bg-slate-50 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                      />
                    </div>
                  </div>

                  {/* Circuit Analysis Stats */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="p-3 bg-emerald-50/70 border border-emerald-200/80 rounded-2xl text-center">
                      <div className="text-emerald-700 text-lg font-mono font-extrabold">
                        {subcircuitAnalysis.inputs.length}
                      </div>
                      <div className="text-[10.5px] font-bold text-emerald-800">{tc('packager.inPorts')}</div>
                      <div className="text-[9px] text-emerald-600">{tc('packager.inKinds')}</div>
                    </div>
                    <div className="p-3 bg-blue-50/70 border border-blue-200/80 rounded-2xl text-center">
                      <div className="text-blue-700 text-lg font-mono font-extrabold">
                        {subcircuitAnalysis.outputs.length}
                      </div>
                      <div className="text-[10.5px] font-bold text-blue-800">{tc('packager.outPorts')}</div>
                      <div className="text-[9px] text-blue-600">{tc('packager.outKinds')}</div>
                    </div>
                    <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-2xl text-center">
                      <div className="text-indigo-700 text-lg font-mono font-extrabold">
                        {subcircuitAnalysis.internalCount}
                      </div>
                      <div className="text-[10.5px] font-bold text-indigo-800">{tc('packager.internal')}</div>
                      <div className="text-[9px] text-indigo-600">{tc('packager.internalHint')}</div>
                    </div>
                    <div className="p-3 bg-amber-50/70 border border-amber-200/80 rounded-2xl text-center">
                      <div className="text-amber-700 text-lg font-mono font-extrabold">
                        {subcircuitAnalysis.wireCount}
                      </div>
                      <div className="text-[10.5px] font-bold text-amber-800">{tc('packager.wires')}</div>
                      <div className="text-[9px] text-amber-600">{tc('packager.wiresHint')}</div>
                    </div>
                  </div>

                  {/* Live Chip Packaging Preview */}
                  <div>
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                      <Cpu className="w-4 h-4 text-blue-600" />
                      <span>{tc('packager.preview')}</span>
                    </h4>

                    <div className="p-6 bg-slate-900 rounded-2xl border border-slate-800 flex items-center justify-center min-h-[160px] shadow-inner">
                      <div className="flex items-center gap-3">
                        {/* Input Pins on the left */}
                        <div className="flex flex-col gap-2">
                          {subcircuitAnalysis.inputs.length === 0 ? (
                            <span className="text-[10px] text-slate-500 italic">{tc('packager.noInputs')}</span>
                          ) : (
                            subcircuitAnalysis.inputs.map((port) => (
                              <div key={port.id} className="flex items-center gap-1.5">
                                <span className="px-2 py-0.5 bg-emerald-950 text-emerald-400 border border-emerald-800 rounded text-[10px] font-mono font-bold">
                                  {port.name}
                                  {(port.width ?? 1) > 1 && <span className="text-emerald-200/80 font-semibold">[{port.width}]</span>}
                                </span>
                                <div className="w-4 h-0.5 bg-emerald-500" />
                              </div>
                            ))
                          )}
                        </div>

                        {/* Chip Box */}
                        <div className="w-44 py-5 px-4 bg-slate-800 border-2 border-indigo-500/70 rounded-xl text-center shadow-lg relative flex flex-col items-center">
                          <div className="w-6 h-2 bg-slate-900 rounded-b-full border border-slate-700 -mt-5 mb-2" />
                          <div className="font-mono font-black text-indigo-300 text-sm tracking-wider">
                            {subcircuitName.trim() || 'CUSTOM_IC'}
                          </div>
                          <div className="text-[9px] text-slate-400 font-mono mt-0.5">
                            {subcircuitAnalysis.inputs.length} IN / {subcircuitAnalysis.outputs.length} OUT
                          </div>
                          <div className="text-[8px] text-indigo-400 font-mono mt-2 uppercase tracking-widest border border-indigo-900/60 bg-indigo-950/50 px-2 py-0.5 rounded">
                            SUBCIRCUIT BLOCK
                          </div>
                        </div>

                        {/* Output Pins on the right */}
                        <div className="flex flex-col gap-2">
                          {subcircuitAnalysis.outputs.length === 0 ? (
                            <span className="text-[10px] text-slate-500 italic">{tc('packager.noOutputs')}</span>
                          ) : (
                            subcircuitAnalysis.outputs.map((port) => (
                              <div key={port.id} className="flex items-center gap-1.5">
                                <div className="w-4 h-0.5 bg-blue-500" />
                                <span className="px-2 py-0.5 bg-blue-950 text-blue-400 border border-blue-800 rounded text-[10px] font-mono font-bold">
                                  {port.name}
                                  {(port.width ?? 1) > 1 && <span className="text-blue-200/80 font-semibold">[{port.width}]</span>}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Save to Live Component Library Option */}
                  <div className="p-4 bg-gradient-to-r from-blue-50 to-indigo-50 rounded-2xl border border-blue-200 space-y-3">
                    <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div>
                        <h5 className="font-extrabold text-xs text-blue-900 flex items-center gap-1.5">
                          <Package className="w-4 h-4 text-blue-600" />
                          <span>{tc('packager.addLib')}</span>
                        </h5>
                        <p className="text-[11px] text-blue-700/80 mt-0.5">
                          {tc('packager.addLibBody')}
                        </p>
                      </div>
                      <button
                        onClick={handleSaveSubcircuitToLibrary}
                        className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-2 transition-colors shrink-0"
                      >
                        <Plus className="w-4 h-4" />
                        <span>{tc('packager.saveLib')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Export Options */}
                  <div className="p-4 bg-slate-50 rounded-2xl border border-slate-200/80 space-y-3">
                    <h5 className="font-bold text-xs text-slate-800">{tc('packager.export')}</h5>
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        onClick={handleExportSubcircuitJSON}
                        className="px-4 py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl shadow-xs cursor-pointer flex items-center gap-2 transition-colors"
                      >
                        <Download className="w-4 h-4" />
                        <span>{tc('packager.download')}</span>
                      </button>

                      <button
                        onClick={handleCopySubcircuitJSON}
                        className="px-4 py-2.5 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-300 shadow-2xs cursor-pointer flex items-center gap-2 transition-colors"
                      >
                        {subcircuitCopied ? (
                          <>
                            <Check className="w-4 h-4 text-emerald-600" />
                            <span className="text-emerald-700">{tc('packager.copied')}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4 text-slate-500" />
                            <span>{tc('packager.copy')}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-[11px] text-slate-500">
                {tc('packager.footer')}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowSubcircuitModal(false)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer transition-colors"
                >
                  {tc('dialog.close')}
                </button>
                {components.length > 0 && (
                  <button
                    onClick={handleSaveSubcircuitToLibrary}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs flex items-center gap-1.5"
                  >
                    <Package className="w-4 h-4" />
                    <span>{tc('packager.saveUse')}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* HDL Code Generator Modal (Verilog & VHDL) */}
      {showHdlModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-emerald-100 text-emerald-700 rounded-2xl shadow-xs">
                  <FileCode className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-800 text-base flex items-center gap-2">
                    {tc('hdlGen.title')}
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-mono font-bold rounded-full">
                      FPGA & ASIC Ready
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500">
                    {tc('hdlGen.subtitle')}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowHdlModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Language Switcher & Action Toolbar */}
            <div className="p-4 bg-slate-100/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-slate-200 text-xs shadow-2xs">
                <button
                  onClick={() => {
                    setHdlActiveTab('verilog');
                    setHdlLang('verilog');
                  }}
                  className={`px-3.5 py-1.5 rounded-lg font-mono font-bold transition-all cursor-pointer ${
                    hdlActiveTab === 'verilog'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  Verilog HDL (.v)
                </button>
                <button
                  onClick={() => {
                    setHdlActiveTab('vhdl');
                    setHdlLang('vhdl');
                  }}
                  className={`px-3.5 py-1.5 rounded-lg font-mono font-bold transition-all cursor-pointer ${
                    hdlActiveTab === 'vhdl'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  VHDL (.vhd)
                </button>
                <button
                  onClick={() => setHdlActiveTab('fpga')}
                  className={`px-3.5 py-1.5 rounded-lg font-mono font-bold transition-all cursor-pointer ${
                    hdlActiveTab === 'fpga'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  {tFpga('hdl.tab')}
                </button>
              </div>

              {hdlActiveTab === 'fpga' ? null : (
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleCopyHdlCode}
                    className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                  >
                    {hdlCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span className="text-emerald-700 font-bold">{tc('hdlGen.copied')}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-500" />
                        <span>{tc('hdlGen.copy')}</span>
                      </>
                    )}
                  </button>

                  <button
                    onClick={() => handleDownloadTestbench(hdlLang === 'verilog' ? 'verilog' : 'vhdl')}
                    className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                    title={tc('hdlGen.tbTip')}
                  >
                    <FlaskConical className="w-3.5 h-3.5 text-violet-500" />
                    <span>{tc('hdlGen.tbDownload')}</span>
                  </button>

                  <button
                    onClick={handleDownloadHdlFile}
                    className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{hdlLang === 'verilog' ? tc('hdlGen.downloadVerilog') : tc('hdlGen.downloadVhdl')}</span>
                  </button>
                </div>
              )}
            </div>

            {/* Code Display Area */}
            {hdlActiveTab === 'fpga' ? (
              <HdlFpgaTab
                circuitName={currentCircuitName}
                components={components}
                wires={wires}
                mapping={fpgaMappings[activeSheetId] ?? null}
                defaultClockHz={clockHz}
                onOpenMap={() => setShowFpgaDialog(true)}
                onGoToPart={goToFpgaPart}
                onDownload={downloadTextFile}
                onToast={showToast}
              />
            ) : (
              <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-slate-950">
                <pre className="font-mono text-xs text-emerald-300 leading-relaxed whitespace-pre selection:bg-emerald-700 selection:text-white">
                  <code>{shownHdlCode}</code>
                </pre>
              </div>
            )}

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-xs text-slate-500 font-medium">
                {hdlActiveTab === 'fpga'
                  ? tFpga('hdl.footer')
                  : tc('hdlGen.footer')}
              </span>
              <button
                onClick={() => setShowHdlModal(false)}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
              >
                {tc('dialog.close')}
              </button>
            </div>
          </div>
        </div>
      )}


      {/* Settings > Preferences…: drives the same theme, language, grid and palette state as the other controls */}
      {showPreferences && (
        <PreferencesDialog
          dark={cadTheme === 'dark'}
          onClose={() => setShowPreferences(false)}
          onThemeChange={(theme) => theme !== cadTheme && toggleCadTheme()}
          gridMode={gridMode}
          onGridModeChange={setGridMode}
          toolbox={!showLeftToolbox ? 'hidden' : toolboxCollapsed ? 'collapsed' : 'shown'}
          onToolboxChange={(mode) => {
            setShowLeftToolbox(mode !== 'hidden');
            if (mode !== 'hidden') setToolboxCollapsed(mode === 'collapsed');
          }}
        />
      )}

      {/* Media to memory: the loaded words are one undoable edit, like a hex editor save */}
      {showMediaConvert && (
        <MediaConvertDialog
          components={components}
          dark={cadTheme === 'dark'}
          onClose={() => setShowMediaConvert(false)}
          onLoad={(compId, pages) => {
            recordHistory();
            const sim = runSim(components.map((c) => (c.id === compId ? { ...c, state: { ...c.state, memPages: pages, loadedPages: undefined } } : c)), wires);
            setComponents(sim.components);
            setWires(sim.wires);
          }}
        />
      )}
      {showOwnIsa && (
        <OwnIsaDialog project={ownIsaProject} setProject={setOwnIsaProject} dark={cadTheme === 'dark'} onClose={() => setShowOwnIsa(false)} onLoad={handleLoadOwnIsa} />
      )}
      {showRv32iProgram && (
        <Rv32iProgramDialog program={rv32iProgram} setProgram={setRv32iProgram} circuitName={selectedPresetId ? currentCircuitName : null} dark={cadTheme === 'dark'} onClose={() => setShowRv32iProgram(false)} onLoadElf={handleLoadRv32iElf} timing={simSettings.timing} clockHz={clockHz} halt={rv32iHalt} onFastMode={() => {
          changeSimSettings({ timing: 'fast' });
          setClockHz(RV32I_FAST_CLOCK_HZ);
        }} />
      )}

      {showRv32iDebug && (
        <Rv32iDebuggerWindow
          components={components}
          running={isRunning}
          breakpoints={rv32iBreakpoints}
          hit={rv32iDebugHit}
          dark={cadTheme === 'dark'}
          onContinue={() => {
            setRv32iDebugHit(null);
            setIsRunning(true);
          }}
          onPause={() => setIsRunning(false)}
          onStep={handleRv32iStep}
          onReset={handleRv32iReset}
          onToggleBreakpoint={handleRv32iToggleBreakpoint}
          onClearBreakpoints={() => setRv32iBreakpoints(new Set())}
          onSetRole={handleRv32iSetRole}
          profiling={rv32iProfiling}
          onProfile={() => setShowRv32iProfile(true)}
          onClose={() => setShowRv32iDebug(false)}
        />
      )}

      {showRv32iProfile && (
        <TraceDialog
          session={rv32iProfiler.session}
          program={rv32iProfileProgram}
          name={tRv32iDebug('profile.name')}
          hz={clockHz}
          dark={cadTheme === 'dark'}
          halted={!!rv32iHalt}
          trapUnit={rv32iProfiler.trapUnit}
          onRestart={() => {
            handleRv32iReset();
            setIsRunning(true);
          }}
          onClose={() => setShowRv32iProfile(false)}
        />
      )}

      {showFpgaDialog && (
        <FpgaDialog
          circuitName={currentCircuitName}
          components={components}
          wires={wires}
          mapping={fpgaMappings[activeSheetId] ?? null}
          onMappingChange={(m) => setFpgaMappings((all) => ({ ...all, [activeSheetId]: m }))}
          onGoToPart={goToFpgaPart}
          onClose={() => setShowFpgaDialog(false)}
          defaultClockHz={clockHz}
          dark={cadTheme === 'dark'}
        />
      )}

      {/* Hex editor of a parametric RAM / ROM */}
      {memEditorCompId &&
        (() => {
          const target = components.find((c) => c.id === memEditorCompId);
          return target ? (
            <MemoryHexEditor
              key={target.id}
              comp={target}
              dark={cadTheme === 'dark'}
              onSave={handleSaveMemEditor}
              onClose={() => setMemEditorCompId(null)}
              onToast={showToast}
            />
          ) : null;
        })()}

      {/* A registry part's own window: it applies through its attribute row, so a save is one undoable edit */}
      {partDialogCompId &&
        (() => {
          const target = components.find((c) => c.id === partDialogCompId);
          const dialog = target ? getPart(target.type)?.dialog : undefined;
          const def = dialog ? getComponentAttributes(target!.type).find((d) => d.key === dialog.attribute) : undefined;
          if (!target || !dialog || !def) return null;
          const Dialog = dialog.component;
          return (
            <Dialog
              key={target.id}
              comp={target}
              dark={cadTheme === 'dark'}
              apply={(v) => applyAttrRef.current(def, v, [target.id])}
              notify={(text) => showToast(text)}
              close={() => setPartDialogCompId(null)}
            />
          );
        })()}

      {gatesRequest && (
        <GatesDialog request={gatesRequest} dark={cadTheme === 'dark'} onPlace={handlePlaceGates} onClose={() => setGatesRequest(null)} />
      )}

      {/* Automated Test Vector / Testbench Runner Modal */}
      {showTestbenchModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-violet-50 to-purple-50">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-violet-600 text-white rounded-2xl shadow-xs">
                  <FlaskConical className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base">
                    {tc('tbench.title')}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {tc('tbench.subtitle')}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowTestbenchModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700">
                  {tc('tbench.vector')}
                </label>
                <button
                  onClick={handleAutoGenerateTestbench}
                  className="px-3 py-1 bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  {tc('tbench.generate')}
                </button>
              </div>

              <textarea
                value={testbenchText}
                onChange={(e) => setTestbenchText(e.target.value)}
                placeholder={tc('tbench.placeholder')}
                wrap="off"
                spellCheck={false}
                className="w-full h-44 p-3.5 bg-slate-950 text-emerald-300 font-mono text-xs rounded-2xl border border-slate-800 focus:outline-none focus:ring-2 focus:ring-violet-500 shadow-inner whitespace-pre overflow-auto"
              />

              {/* Action Toolbar */}
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-slate-500">
                  {tc('tbench.note')}
                </span>
                <button
                  onClick={handleRunTestbench}
                  className="px-5 py-2 bg-violet-600 hover:bg-violet-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" />
                  <span>{tc('tbench.run')}</span>
                </button>
              </div>
              <div className="flex items-center justify-end gap-2">
                <span className="text-[11px] text-slate-500 mr-auto">{tc('tbench.hdlNote')}</span>
                <button
                  onClick={() => handleDownloadTestbench('verilog')}
                  className="whitespace-nowrap shrink-0 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>Verilog Testbench (.v)</span>
                </button>
                <button
                  onClick={() => handleDownloadTestbench('vhdl')}
                  className="whitespace-nowrap shrink-0 px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 rounded-xl border border-slate-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-2xs"
                >
                  <Download className="w-3.5 h-3.5 text-slate-500" />
                  <span>VHDL Testbench (.vhd)</span>
                </button>
              </div>

              {/* Problems that stopped the test */}
              {testbenchResult?.errors && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-xs text-rose-800 space-y-1">
                  <div className="font-bold">{tc('tbench.unreadable')}</div>
                  {testbenchResult.errors.map((e, i) => (
                    <div key={i} className="font-mono">{e}</div>
                  ))}
                </div>
              )}

              {/* Testbench Results Report */}
              {testbenchResult && !testbenchResult.errors && (
                <div className="space-y-3 pt-3 border-t border-slate-200">
                  <div className="grid grid-cols-4 gap-2.5">
                    <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl text-center">
                      <div className="text-lg font-mono font-black text-slate-800">
                        {testbenchResult.totalTests}
                      </div>
                      <div className="text-[10px] font-bold text-slate-500 uppercase">{tc('tbench.total')}</div>
                    </div>
                    <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-center">
                      <div className="text-lg font-mono font-black text-emerald-700">
                        {testbenchResult.passedTests}
                      </div>
                      <div className="text-[10px] font-bold text-emerald-700 uppercase">{tc('tbench.passed')}</div>
                    </div>
                    <div className="p-3 bg-rose-50 border border-rose-200 rounded-2xl text-center">
                      <div className="text-lg font-mono font-black text-rose-700">
                        {testbenchResult.failedTests}
                      </div>
                      <div className="text-[10px] font-bold text-rose-700 uppercase">{tc('tbench.failed')}</div>
                    </div>
                    <div className="p-3 bg-violet-50 border border-violet-200 rounded-2xl text-center">
                      <div className="text-lg font-mono font-black text-violet-700">
                        {tc('tbench.rate', { successRate: testbenchResult.successRate })}
                      </div>
                      <div className="text-[10px] font-bold text-violet-700 uppercase">
                        {testbenchResult.durationMs}ms
                      </div>
                    </div>
                  </div>

                  {/* Results Table */}
                  <div className="max-h-48 overflow-y-auto border border-slate-200 rounded-2xl">
                    <table className="w-full text-xs font-mono">
                      <thead className="bg-slate-100 border-b border-slate-200 text-slate-700 text-[10.5px]">
                        <tr>
                          <th className="p-2 text-center w-10">#</th>
                          {testbenchResult.rows.some((r) => r.set) && <th className="p-2 text-center w-14">set/seq</th>}
                          <th className="p-2 text-center">{tc('tbench.colInputs')}</th>
                          <th className="p-2 text-center">{tc('tbench.colExpected')}</th>
                          <th className="p-2 text-center">{tc('tbench.colActual')}</th>
                          <th className="p-2 text-center w-20">{tc('tbench.colResult')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {testbenchResult.rows.map((row) => (
                          <tr
                            key={row.index}
                            className={row.passed ? 'hover:bg-emerald-50/40' : 'bg-rose-50/40'}
                          >
                            <td className="p-1.5 text-center text-slate-400 text-[10px]" title={row.line ? tc('tbench.lineTip', { line: row.line }) : undefined}>{row.index}</td>
                            {testbenchResult.rows.some((r) => r.set) && (
                              <td className="p-1.5 text-center text-slate-400 text-[10px]">{row.set ? `${row.set}/${row.seq}` : '-'}</td>
                            )}
                            <td className="p-1.5 text-center text-slate-700">
                              {Object.entries(row.inputValues)
                                .map(([k, v]) => `${k}:${v}`)
                                .join(' ')}
                            </td>
                            <td className="p-1.5 text-center text-slate-600 font-bold">
                              {Object.values(row.expectedOutputs).join(' ')}
                            </td>
                            <td className="p-1.5 text-center font-bold text-slate-900">
                              {row.actualOutputs ? Object.values(row.actualOutputs).join(' ') : '-'}
                            </td>
                            <td className="p-1.5 text-center" title={row.mismatches?.join('\n') || undefined}>
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-bold font-mono ${
                                  row.passed
                                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                    : 'bg-rose-100 text-rose-800 border border-rose-300'
                                }`}
                              >
                                {row.passed ? tc('tbench.pass') : tc('tbench.fail')}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                onClick={() => setShowTestbenchModal(false)}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs"
              >
                {tc('dialog.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FSM State Machine Synthesizer Modal */}
      {showFsmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh] animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="p-5 border-b border-slate-200 flex items-center justify-between bg-gradient-to-r from-pink-50 to-rose-50">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-pink-600 text-white rounded-2xl shadow-xs">
                  <Workflow className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-slate-900 text-base">
                    {tc('fsm.title')}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {tc('fsm.subtitle')}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowFsmModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200 rounded-xl cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Content */}
            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              {/* Presets */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">{tc('fsm.presets')}</label>
                <div className="flex gap-2 flex-wrap">
                  {FSM_PRESETS.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setFsmSelectedPreset(p.id);
                        setFsmStates(p.states.map((st) => ({ ...st })));
                        setFsmTransitions(p.transitions.map((t) => ({ ...t })));
                        showToast(tc('fsm.presetLoaded', { name: p.name }));
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                        fsmSelectedPreset === p.id
                          ? 'bg-pink-600 text-white border-pink-700 shadow-xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border-slate-300'
                      }`}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              {fsmSelectedPreset !== 'custom' && (
                <p className="text-[11px] text-slate-500 -mt-2">
                  {FSM_PRESETS.find((p) => p.id === fsmSelectedPreset)?.description}
                </p>
              )}

              {/* States and Transitions Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* States Table */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-700">{tc('fsm.states')}</span>
                    <button
                      onClick={handleFsmAddState}
                      disabled={fsmStates.length >= 4}
                      className="px-2 py-0.5 rounded-lg text-[11px] font-bold border border-pink-300 text-pink-700 bg-pink-50 hover:bg-pink-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      title={fsmStates.length >= 4 ? tc('fsm.maxStates') : tc('fsm.addStateTip')}
                    >
                      {tc('fsm.addState')}
                    </button>
                  </div>
                  <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-inner max-h-48 overflow-y-auto">
                    <table className="w-full text-xs font-mono">
                      <thead className="bg-slate-100 text-slate-600 text-[10.5px]">
                        <tr>
                          <th className="p-2 text-left">{tc('fsm.colState')}</th>
                          <th className="p-2 text-center">{tc('fsm.colCode')}</th>
                          <th className="p-2" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {fsmStates.map((s) => (
                          <tr key={s.id} className="hover:bg-pink-50/30">
                            <td className="p-1.5">
                              <input
                                value={s.name}
                                onChange={(e) => handleFsmEditState(s.id, { name: e.target.value })}
                                className="w-full px-1.5 py-0.5 rounded border border-slate-200 font-bold text-slate-800 bg-white focus:outline-none focus:border-pink-400"
                              />
                            </td>
                            <td className="p-1.5 text-center">
                              <select
                                value={s.code}
                                onChange={(e) => handleFsmEditState(s.id, { code: e.target.value })}
                                className="px-1 py-0.5 bg-pink-100 text-pink-800 rounded font-black border border-pink-200 cursor-pointer"
                              >
                                {['00', '01', '10', '11']
                                  .filter((c) => c === s.code || !fsmStates.some((o) => o.code === c))
                                  .map((c) => (
                                    <option key={c} value={c}>
                                      {c}
                                    </option>
                                  ))}
                              </select>
                            </td>
                            <td className="p-1.5 text-center">
                              <button
                                onClick={() => handleFsmRemoveState(s.id)}
                                disabled={fsmStates.length <= 1}
                                className="p-0.5 text-slate-400 hover:text-rose-600 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                                title={tc('fsm.removeState')}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-[10.5px] text-slate-500 leading-snug">
                    {tc('fsm.resetNote', { name: fsmStates[0]?.name ?? '' })}
                  </p>
                </div>

                {/* Transitions Table: one row per state and input value */}
                <div className="space-y-1.5">
                  <span className="text-xs font-bold text-slate-700 block">
                    {tc('fsm.transitions')}
                  </span>
                  <div className="border border-slate-200 rounded-2xl overflow-hidden shadow-inner max-h-48 overflow-y-auto">
                    <table className="w-full text-xs font-mono">
                      <thead className="bg-slate-100 text-slate-600 text-[10.5px]">
                        <tr>
                          <th className="p-2 text-center">{tc('fsm.colCurrent')}</th>
                          <th className="p-2 text-center">X</th>
                          <th className="p-2 text-center">{tc('fsm.colNext')}</th>
                          <th className="p-2 text-center">Z</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {fsmStates.flatMap((s) =>
                          ([0, 1] as const).map((x) => {
                            const t = fsmTransitions.find((tr) => tr.fromStateId === s.id && tr.inputX === x);
                            const toId = t && fsmStates.some((o) => o.id === t.toStateId) ? t.toStateId : fsmStates[0].id;
                            return (
                              <tr key={`${s.id}_${x}`} className="hover:bg-pink-50/30">
                                <td className="p-1.5 text-center font-bold text-slate-700">{s.code}</td>
                                <td className="p-1.5 text-center text-pink-700 font-bold">{x}</td>
                                <td className="p-1.5 text-center">
                                  <select
                                    value={toId}
                                    onChange={(e) => handleFsmEditTransition(s.id, x, { toStateId: e.target.value })}
                                    className="px-1 py-0.5 rounded border border-slate-200 font-bold text-slate-800 bg-white cursor-pointer max-w-[7.5rem]"
                                  >
                                    {fsmStates.map((o) => (
                                      <option key={o.id} value={o.id}>
                                        {o.code} {o.name}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                                <td className="p-1.5 text-center">
                                  <button
                                    onClick={() => handleFsmEditTransition(s.id, x, { outputZ: t?.outputZ === 1 ? 0 : 1 })}
                                    className={`w-7 py-0.5 rounded font-bold border cursor-pointer ${
                                      t?.outputZ === 1
                                        ? 'bg-emerald-100 text-emerald-700 border-emerald-300'
                                        : 'bg-white text-slate-400 border-slate-200'
                                    }`}
                                    title={tc('fsm.toggleZ')}
                                  >
                                    {t?.outputZ === 1 ? 1 : 0}
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* FSM Synthesis Formula Preview Card */}
              <div className="p-4 bg-pink-50/70 border border-pink-200 rounded-2xl space-y-1.5">
                <span className="text-[10px] font-bold text-pink-800 uppercase tracking-wider block">
                  {tc('fsm.equations')}
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-xs">
                  <div className="p-2 bg-white rounded-xl border border-pink-200 text-slate-800">
                    <strong className="text-pink-700">D1 =</strong> {fsmEquations ? fsmEquations.d1 : '—'}
                  </div>
                  <div className="p-2 bg-white rounded-xl border border-pink-200 text-slate-800">
                    <strong className="text-pink-700">D0 =</strong> {fsmEquations ? fsmEquations.d0 : '—'}
                  </div>
                  <div className="p-2 bg-white rounded-xl border border-pink-200 text-slate-800">
                    <strong className="text-emerald-700">Z =</strong> {fsmEquations ? fsmEquations.z : '—'}
                  </div>
                </div>
                {fsmProblem && <p className="text-[11px] font-bold text-rose-600">⚠ {fsmProblem}</p>}
              </div>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-[11px] text-slate-500">
                {tc('fsm.footer')}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowFsmModal(false)}
                  className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-semibold text-xs rounded-xl cursor-pointer transition-colors"
                >
                  {tc('dialog.cancel')}
                </button>
                <button
                  onClick={handleSynthesizeFSM}
                  disabled={!!fsmProblem}
                  className="px-5 py-2 disabled:opacity-50 disabled:cursor-not-allowed bg-pink-600 hover:bg-pink-700 text-white font-bold text-xs rounded-xl cursor-pointer transition-colors shadow-2xs flex items-center gap-1.5"
                >
                  <Workflow className="w-3.5 h-3.5" />
                  <span>{tc('fsm.draw')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Spotlight Command Palette (Ctrl + K) */}
      {showCommandPalette && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-start justify-center pt-20 px-4 animate-in fade-in duration-150"
          onClick={() => setShowCommandPalette(false)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl border border-slate-200/90 w-full max-w-xl overflow-hidden animate-in zoom-in-95 duration-150 flex flex-col max-h-[75vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Search Input Bar */}
            <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-3 bg-slate-50/50">
              <Search className="w-5 h-5 text-blue-600 shrink-0" />
              <input
                autoFocus
                type="text"
                placeholder={tc('palette.searchPlaceholder')}
                value={paletteQuery}
                onChange={(e) => {
                  setPaletteQuery(e.target.value);
                  setPaletteIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setShowCommandPalette(false);
                  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    const n = filteredPaletteItems.length;
                    if (n > 0) {
                      const next = (paletteActiveIdx + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
                      setPaletteIndex(next);
                      document.getElementById(`palette-item-${next}`)?.scrollIntoView({ block: 'nearest' });
                    }
                  }
                  if (e.key === 'Enter') runPaletteItem(filteredPaletteItems[paletteActiveIdx]);
                }}
                className="w-full text-sm font-semibold text-slate-800 placeholder:text-slate-400 outline-none bg-transparent"
              />
              <button
                onClick={() => setShowCommandPalette(false)}
                className="p-1 hover:bg-slate-200/80 text-slate-400 hover:text-slate-600 rounded-lg text-xs"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Results List */}
            <div className="overflow-y-auto p-3 divide-y divide-slate-100 flex-1">
              {filteredPaletteItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400 font-medium">
                  {tc('palette.noMatch', { query: paletteQuery })}
                </div>
              ) : (
                filteredPaletteItems.map((item, idx) => (
                  <button
                    key={`${item.id}_${idx}`}
                    id={`palette-item-${idx}`}
                    data-palette-item={item.id}
                    onClick={() => runPaletteItem(item)}
                    onMouseEnter={() => setPaletteIndex(idx)}
                    className={`w-full px-3 py-2.5 ${idx === paletteActiveIdx ? 'bg-blue-50/70' : ''} hover:bg-blue-50/70 rounded-xl flex items-center justify-between text-left cursor-pointer transition-colors group`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-slate-100 text-slate-700 border border-slate-200 group-hover:bg-blue-600 group-hover:text-white group-hover:border-blue-600 transition-colors shrink-0">
                        {item.tag}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-800 group-hover:text-blue-900 truncate">
                          {item.title}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {item.description}
                        </div>
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-400 group-hover:text-blue-600 font-medium shrink-0 ml-2">
                      Enter ↵
                    </span>
                  </button>
                ))
              )}
            </div>

            {/* Footer Hints */}
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-400">
              <div className="flex items-center gap-2">
                <span>{tc('palette.navigate')} <kbd className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-600">↑ ↓</kbd>, <kbd className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-600">Enter</kbd> {tc('palette.toAdd')}</span>
              </div>
              <span>{tc('palette.close')} <kbd className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-600">Esc</kbd></span>
            </div>
          </div>
        </div>
      )}

      {/* Circuit Statistics & CMOS Transistor Analysis Modal */}
      {showStatsModal && statsReport && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div data-stats-modal className="bg-white rounded-3xl border border-slate-200 shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600 shadow-xs">
                  <BarChart3 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-800">
                    {tc('statsModal.title')}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {tc('statsModal.subtitle')}
                  </p>
                </div>
              </div>
              <button
                data-stats-close
                onClick={() => setShowStatsModal(false)}
                className="p-1.5 hover:bg-slate-200/80 text-slate-400 hover:text-slate-600 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {/* Summary Metric Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3.5 bg-indigo-50/70 border border-indigo-100 rounded-2xl text-center">
                  <div className="text-2xl font-mono font-black text-indigo-600">
                    {statsReport.totalCMOSTransistors}
                  </div>
                  <div className="text-[10px] font-bold text-indigo-500 uppercase tracking-wider mt-0.5">
                    {tc('statsModal.cardTransistors')}
                  </div>
                </div>

                <div className="p-3.5 bg-amber-50/70 border border-amber-100 rounded-2xl text-center">
                  <div className="text-2xl font-mono font-black text-amber-600">
                    {statsReport.criticalPathDepth}
                  </div>
                  <div className="text-[10px] font-bold text-amber-600 uppercase tracking-wider mt-0.5">
                    {tc('statsModal.cardCritical')}
                  </div>
                </div>

                <div className="p-3.5 bg-emerald-50/70 border border-emerald-100 rounded-2xl text-center">
                  <div className="text-2xl font-mono font-black text-emerald-600">
                    {statsReport.gateCount}
                  </div>
                  <div className="text-[10px] font-bold text-emerald-600 uppercase tracking-wider mt-0.5">
                    {tc('statsModal.cardGates')}
                  </div>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-2xl text-center">
                  <div className="text-2xl font-mono font-black text-slate-700">
                    {statsReport.totalWires}
                  </div>
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mt-0.5">
                    {tc('statsModal.cardNets')}
                  </div>
                </div>
              </div>

              {/* Sub-metrics Pills */}
              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                  <span className="text-slate-500">{tc('statsModal.ioLabel')}</span>
                  <span className="font-mono font-bold text-slate-800">
                    {tc('statsModal.ioValue', { inputCount: statsReport.inputCount, outputCount: statsReport.outputCount })}
                  </span>
                </div>
                <div className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                  <span className="text-slate-500">{tc('statsModal.combLabel')}</span>
                  <span className="font-mono font-bold text-slate-800">
                    {tc('statsModal.units', { units: statsReport.combinationalCount })}
                  </span>
                </div>
                <div className="px-3 py-2 bg-slate-50 rounded-xl border border-slate-100 flex items-center justify-between">
                  <span className="text-slate-500">{tc('statsModal.seqLabel')}</span>
                  <span className="font-mono font-bold text-slate-800">
                    {tc('statsModal.units', { units: statsReport.sequentialCount })}
                  </span>
                </div>
              </div>

              {/* Gate & Component Breakdown Table */}
              <div>
                <h4 className="text-xs font-bold text-slate-700 mb-2 flex items-center gap-2">
                  <span>{tc('statsModal.tableTitle')}</span>
                  <span className="text-[10px] font-normal text-slate-400">
                    {tc('statsModal.tableNote')}
                  </span>
                </h4>
                {statsReport.breakdown.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-2xl">
                    {tc('statsModal.empty')}
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-2xl overflow-hidden max-h-56 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] font-bold text-slate-500 border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="px-4 py-2">{tc('statsModal.colType')}</th>
                          <th className="px-3 py-2 text-center">{tc('statsModal.colCount')}</th>
                          <th className="px-3 py-2 text-right">{tc('statsModal.colUnit')}</th>
                          <th className="px-4 py-2 text-right">{tc('statsModal.colTotal')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono text-[11px]">
                        {statsReport.breakdown.map((row, idx) => (
                          <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                            <td className="px-4 py-2 font-medium text-slate-800">{row.gateType}</td>
                            <td className="px-3 py-2 text-center text-slate-600">{row.count}</td>
                            <td className="px-3 py-2 text-right text-slate-500">{row.transistorsPerUnit} T</td>
                            <td className="px-4 py-2 text-right font-bold text-indigo-600">{row.totalTransistors} T</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-slate-50 border-t border-slate-200 font-bold text-slate-700 text-xs">
                        <tr>
                          <td className="px-4 py-2.5">{tc('statsModal.grandTotal')}</td>
                          <td className="px-3 py-2.5 text-center font-mono">{statsReport.totalComponents}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-slate-400">-</td>
                          <td className="px-4 py-2.5 text-right font-mono text-indigo-700">{statsReport.totalCMOSTransistors} T</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
              <button
                onClick={handleCopyStatsReport}
                className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
              >
                <Copy className="w-3.5 h-3.5 text-slate-500" />
                <span>{tc('statsModal.copy')}</span>
              </button>

              <button
                onClick={() => setShowStatsModal(false)}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                {tc('dialog.close')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Desktop Extra Modals (K-Map, Number Converter, Presets, About) */}
      {/* File input for "Devre Aç / Yükle" (Ctrl+O): rendered in both layouts, the desktop one has no web toolbar */}
      <input ref={fileInputRef} type="file" accept=".json" onChange={handleImportJSON} className="hidden" />
      <input ref={imageFileInputRef} type="file" accept={IMAGE_FILE_ACCEPT} onChange={handleImageFileChosen} className="hidden" />
      {desktopMode && renderDesktopExtraModals()}

            {/* Secondary Confirmation Modal for Clear Canvas */}
      {showClearConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className={`w-full max-w-md rounded-3xl border p-6 shadow-2xl space-y-5 animate-in zoom-in-95 duration-150 ${
            cadTheme === 'dark' ? 'bg-slate-900 border-slate-700 text-white' : 'bg-white border-slate-200 text-slate-900'
          }`}>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold">{tc('clear.title')}</h3>
                <p className="text-xs text-slate-500 mt-0.5">{tc('clear.subtitle')}</p>
              </div>
            </div>

            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {tc('clear.body')}
            </p>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                onClick={() => setShowClearConfirmModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {tc('clear.cancel')}
              </button>
              <button
                onClick={() => {
                  setShowClearConfirmModal(false);
                  handleClearCanvas();
                }}
                className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-md transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tc('clear.confirm')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Serial terminal windows of UART / Terminal parts */}
      <TerminalWindows components={components} dark={cadTheme === 'dark'} clockHz={clockHz} />

      {/* Telnet terminal windows (Aşama 5c-2b) */}
      {terminalWins.map((w) => {
        const comp = components.find((c) => c.id === w.id && c.type === 'telnet');
        if (!comp) return null;
        return (
          <TelnetTerminalWindow
            key={w.id}
            comp={comp}
            x={w.x}
            y={w.y}
            dark={cadTheme === 'dark'}
            desktop={ldsNet !== null}
            status={netStatus[getIo5cConfig(comp).telnetPort]}
            lan={netLan}
            clearedAt={terminalClearedAt[w.id] ?? 0}
            onMove={(x, y) => setTerminalWins((prev) => prev.map((p) => (p.id === w.id ? { ...p, x, y } : p)))}
            onFocus={() => setTerminalWins((prev) => (prev[prev.length - 1]?.id === w.id ? prev : [...prev.filter((p) => p.id !== w.id), w]))}
            onClose={() => setTerminalWins((prev) => prev.filter((p) => p.id !== w.id))}
            onClear={() => setTerminalClearedAt((prev) => ({ ...prev, [w.id]: comp.state.telnetTxCount ?? 0 }))}
            onType={(bytes) => telnetReceivePort(getIo5cConfig(comp).telnetPort, bytes)}
            onSetLan={(on) => {
              ldsNet
                ?.setLan(on)
                .then(setNetLan)
                .catch(() => {});
            }}
          />
        );
      })}

      {/* Floating Action Toast Notification */}
      {toastMessage && (
        <div data-toast className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-900/95 text-white text-xs font-bold px-4 py-2.5 rounded-2xl shadow-2xl backdrop-blur-md border border-slate-700 flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2 duration-150">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
};

// Backward-compatible alias export
export const CircuitSimulator = LogicCircuitSimulator;
