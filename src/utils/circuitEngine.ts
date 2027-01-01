import type {
  ComponentType,
  ComponentMetadata,
  CircuitComponentInstance,
  CircuitWire,
  CircuitPin,
  CircuitPreset,
  TruthTableData,
  TruthTableEntry,
} from '../types/circuit';
import { MAX_BIT_WIDTH, resolveDrivers, summarizeBits, type SignalValue } from '../types/logic';
import { evaluateSubcircuitStateful, getSubcircuitDefinition, openSubcircuitTimed, peekSubcircuitDefinition, subcircuitInternalState, subcircuitIsPure, subcircuitPortWidth, subcircuitPureDeps } from './subcircuitManager';
import { subcircuitLayout, type SubcircuitLayout } from './subcircuitAppearance';
import { repairWires, setComponentBodySizeResolver } from './wiringEngine';
import { configureTtlPins, ttlChipOf, type InnerCircuit, type InnerPortReader, type SimContext } from '../parts';
import { pageWriteCount, releasePages, takePageWrite } from '../parts/shared/pages';
// (a cycle: the kernel builds on this module's topology; each side uses the other only when it runs)
import { KernelEngine, kernelSimulate } from '../kernel/engine';
import {
  allParts,
  setIcHost,
  configureDisplayPins,
  configureDipSwitchPins,
  configureIo5Pins,
  configureVideoPins,
  rtcWordsAt,
  type Io5Config,
  configureBfhPins,
  configureToneGeneratorPins,
  configureOscPins,
  isIoDisplay,
  type IoConfig,
  configureMemPins,
  configureRamPins,
  getCounterMax,
  getMemConfig,
  getTrigger,
  memLayout,
  configureArithPins,
  clampBitWidth,
  configureBitExtender,
  configureBitSelector,
  configurePlexer,
  configureSplitter,
  createPart,
  getPart,
  MEM_PAGE_SIZE,
  partCatalog,
  partNamesAll,
  partSize,
  syncPartsForRun,
  widePinWidth,
  withWidePinWidth,
  type RamConfig,
  type VideoConfig,
  type WidePinSide,
} from '../parts';
import { te } from './engineText';
import { FROM_DICT, localizeParts, presetText } from './presetText';
import { currentLanguage, type Language } from '../i18n';
import { rv32iTemplate } from '../presets/rv32i/template';
import { rv32iGame } from '../presets/rv32i/game';
import { rv32iSkeleton } from '../presets/rv32i/skeleton';
import { rv32iExpansionDemo } from '../presets/rv32i/expansionDemo';
import { rv32iUartConsole } from '../presets/rv32i/uartConsole';
import { rv32iVgaTextConsole } from '../presets/rv32i/vgaTextConsole';
import { rv32iTileSpriteConsole } from '../presets/rv32i/tileSpriteConsole';
import { rv32iAllChipsConsole } from '../presets/rv32i/allChipsConsole';
import { rv32iPrivTemplate } from '../presets/rv32i/privTemplate';
import { rv32iPrivUartConsole } from '../presets/rv32i/privUartConsole';
import { rv32iPrivUartRomConsole, rv32iRomTemplate } from '../presets/rv32i/romPortPresets';
import { PERIPH_IMAGES } from '../presets/rv32i/periphImages';
import { withProgramImage } from '../presets/rv32i/programImage';
import { rv32iBrick } from '../presets/rv32i/brick';
import { BRICK_IMAGES } from '../presets/rv32i/brickImages';
import { rv32iColorBlocks } from '../presets/rv32i/colorBlocks';
import { rv32iColorSnake } from '../presets/rv32i/colorSnake';
import { rv32iColorBricks } from '../presets/rv32i/colorBricks';
import { gateAluBench, gateLibraryCatalog, RV32I_GATE_GAME_PRESET_ID, RV32I_GATE_TEMPLATE_PRESET_ID, rv32iGateGamePreset, rv32iGateTemplate } from '../presets/rv32i/gateTemplate';
import { RV32I_GATE_GPU2D_PRESET_ID, rv32iGateGpu2dPreset } from '../presets/rv32i/gpu2dConsole';
import { RV32I_GATE_PRIV_PRESET_ID, RV32I_GATE_PRIV_UART_PRESET_ID, rv32iGatePrivTemplate, rv32iGatePrivUartConsole } from '../presets/rv32i/gatePrivTemplate';
import { RV32I_HDL_SAMPLE_PRESET_IDS, rv32iHdlSample } from '../presets/rv32i/hdlSamples';
import { COLOR_BLOCKS_PRESET_ID, COLOR_BRICKS_PRESET_ID, COLOR_SNAKE_PRESET_ID } from '../presets/rv32i/memoryMap';
import { COLOR_BLOCKS_IMAGE } from '../presets/rv32i/colorBlocksImage';
import { COLOR_SNAKE_IMAGE } from '../presets/rv32i/colorSnakeImage';
import { COLOR_BRICKS_IMAGE } from '../presets/rv32i/colorBricksImage';
import { BRICK_STEPS, brickPresetId } from '../presets/rv32i/brickMap';
import { lds16Preset } from '../ownIsa/sample/preset';
import { handCopies } from './handedCopies';
import { configureG3d } from '../parts/graphics3d/model';
import { g3dDemoProgram } from '../parts/graphics3d/demo';
import { vgaTestPatternPreset, vgaTextDemoPreset, vgaTextGatesPreset, vgaTimingGatesPreset } from '../presets/vga';
import { OS_MACHINE_GPIO_PRESET_ID, osMachineGpioPreset } from '../presets/osMachine/gpioDemo';
import { OS_MACHINE_DOOM_PRESET_ID, osMachineDoomPreset } from '../presets/osMachine/doom';
import { presetCategoryRank } from '../presets/categories';
import { frameLatchPreset } from '../presets/frameLatch';
import { terminalEchoPreset, terminalHelloPreset, uartGatesEchoPreset, uartGatesRxPreset, uartGatesTxPreset } from '../parts/terminal/demo';
import { configureTs } from '../parts/tileSprite/model';
import { tsDemoMemory, tsDemoProgram } from '../parts/tileSprite/demo';
import { tsRefPreset } from '../presets/tileSpriteRef/preset';
export {
  ALU_OP_BITS,
  ALU_OPS,
  ARITH_PINS,
  ARITH_TYPES,
  BIT_ADDER_MAX_INPUTS,
  arithGeometry,
  arithLayout,
  bitAdderOutBits,
  bitFinderOutBits,
  getArithConfig,
  getArithMode,
  shifterDistBits,
  type ArithConfig,
} from '../parts';
export {
  FLIP_FLOP_TYPES,
  LEVEL_TRIGGER_TYPES,
  SHIFT_REGISTER_MAX_LENGTH,
  STD_MEMORY_TYPES,
  flipFlopDataKeys,
  memGeometry,
  memPinKeys,
  memPinLabel,
  memPinWidth,
  type MemConfig,
  type TriggerMode,
} from '../parts';
export { getCounterMax, getMemConfig, getTrigger, memLayout };

// ---- RAM / ROM / dual-port RAM / random generator (Memory): settings, pins and layout in
// src/parts/shared/ram.ts (the RAM, ROM and dual-port RAM are registry parts, src/parts/<id>)
export {
  MEM_PAGE_SIZE,
  RAM_ADDR_MAX,
  RAM_ADDR_MIN,
  RAM_TYPES,
  defaultRamConfig,
  dualRamPinKeys,
  getRamConfig,
  memRead,
  memWrite,
  ramByteEnableCount,
  ramGeometry,
  ramPinKeys,
  ramPinLabel,
  ramPinWidth,
  type RamConfig,
} from '../parts';

// ---- LEDs: registry parts (src/parts/led, twoPinLed, rgbLed); their colour helpers serve the IC appearance shapes
// and the .circ files
export { TWO_PIN_LED_DEFAULTS, rgbLedBits, twoPinLedColor, twoPinLedState, type TwoPinLedState } from '../parts';

// ---- LED bar, dot matrix, hex digit, 7-segment display: registry parts (src/parts/<id>; settings, pins, layout and
// what they show in src/parts/shared/ioDisplay.ts). The DIP switch below shares their settings; the helpers serve
// the IC appearance shapes, the canvas and the .circ files.
export { IO_DISPLAY_TYPES, IO_MAX_SIZE, defaultIoConfig, getIoConfig, matrixDots, segmentsLit, type IoConfig, type IoDot } from '../parts';

// ---- Binary to BCD converter, BCD to 7-segment decoder, hex to 7-segment decoder: registry parts (src/parts/<id>);
// their settings and the hex segment table serve the .circ files
export { BFH_TYPES, BIN_TO_BCD_DEFAULT_BITS, BIN_TO_BCD_MAX_BITS, BIN_TO_BCD_MIN_BITS, HEX_7SEG_MAP, binToBcdBits, binToBcdDigits } from '../parts';

// ---- DIP switch, joystick, matrix keypad, port I/O, real-time clock: registry parts (src/parts/<id>). The
// I/O parts of Aşama 5a (joystick, matrixKeypad, portIo,
// realTimeClock = RealTimeClock) share their settings, pins and layout (src/parts/shared/io5.ts). The helpers serve
// the canvas, the IC appearance shapes and the .circ files.
export {
  JOYSTICK_RANGE,
  KEYPAD_CUSTOM_KEYS,
  KEYPAD_DEFAULT_CUSTOM,
  KEYPAD_LABELS_PMOD,
  KEYPAD_LABELS_RAW,
  PORT_IO_BUS,
  PORT_IO_MAX,
  defaultIo5Config,
  getIo5Config,
  io5Geometry,
  joystickValue,
  keypadColumns,
  keypadLabels,
  portIoPins,
  portPokeOf,
  portPokeState,
  setJoystick,
  setKeypadKey,
  toggleDipSwitch,
  togglePortPin,
  type Io5Config,
} from '../parts';


/**
 * New settings of an Aşama 5a part, pins placed (configureIo5Pins + updatePinPositions): the demo circuits, the
 * .circ importer and older files set up a part with it
 */
export function configureIo5(comp: CircuitComponentInstance, patch: Partial<Io5Config>): CircuitComponentInstance {
  return updatePinPositions(configureIo5Pins(comp, patch));
}

/** Real-time clock time source (wall clock, milliseconds since 1970); test rigs replace it */
let rtcClock: () => number = () => Date.now();
// One simulateCircuit run reads the clock once, so a clock that ticks mid-run cannot keep the circuit from settling
let rtcFrozen: number | null = null;
// The simulation tick registry parts see (SimContext.tick / run): one value for a whole simulateCircuit run, as the
// real-time clock above. The tick is the clocks' tick count (one for the whole simulation); the run is
// a number that is new for every top-level run (an IC's inner run keeps its caller's).
let tickFrozen: { tick: number; run: number } | null = null;
let runCounter = 0;
export function clockTickOf(components: CircuitComponentInstance[]): number {
  let tick = 0;
  for (const c of components) {
    const count = getPart(c.type)?.tick?.count;
    if (count) tick = Math.max(tick, count(c));
  }
  return tick;
}
/** The wall clock now (ms): one value for a whole simulateCircuit run, as the real-time clocks read it */
export const wallClockNow = (): number => rtcFrozen ?? rtcClock();
export function setRtcClock(fn?: () => number): void {
  rtcClock = fn ?? (() => Date.now());
}
/** The low 32 bits of the real-time clock's 64-bit value (epoch milliseconds / seconds) */
export function rtcValue(type: 'ms' | 's'): number {
  return rtcWords(type)[0];
}
/** The real-time clock's 64-bit value as [low 32 bits, high 32 bits] (the T[31:0] and T[63:32] outputs) */
export function rtcWords(type: 'ms' | 's'): [number, number] {
  return rtcWordsAt(rtcFrozen ?? rtcClock(), type);
}

// ---- Binary to BCD converter, BCD to 7-segment decoder: registry parts (src/parts/binToBcd, bcdToSevenSegment;
// settings, pins, layout and behaviour in src/parts/shared/bcd.ts)

/** New input width of a binary to BCD converter, its pins placed (the .circ importer); pins that still exist keep their ids (and wires) */
export function configureBfh(comp: CircuitComponentInstance, patch: { binBits?: number }): CircuitComponentInstance {
  return updatePinPositions(configureBfhPins(comp, patch));
}

// ---- Keyboard, text terminal, Telnet: registry parts (src/parts/keyboard, tty, telnet). The I/O
// parts of Aşama 5c (keyboard = Keyboard, tty = TTY, telnet = Telnet) share their settings, pins and layout
// (src/parts/shared/io5c.ts). The helpers serve the canvas (typing, the Telnet network and terminal window) and the
// .circ files.
export {
  KEYBOARD_BUFFER_MAX,
  KEYBOARD_DEFAULT_BUFFER,
  TELNET_BUFFER_MAX,
  TELNET_DEFAULT_BUFFER,
  TELNET_DEFAULT_PORT,
  TTY_COLS_MAX,
  TTY_DEFAULT_BG,
  TTY_DEFAULT_COLOR,
  TTY_DEFAULT_COLS,
  TTY_DEFAULT_ROWS,
  TTY_ROWS_MAX,
  getIo5cConfig,
  io5cGeometry,
  keyboardAccepts,
  keyboardKey,
  keyboardText,
  keyboardType,
  keyboardView,
  telnetOutgoing,
  telnetReceive,
  telnetSent,
  ttyScreen,
} from '../parts';

// ---- RGB Video: a registry part (src/parts/rgbVideo; settings, pins, layout, colours and image in its model.ts). Its
// settings serve the canvas, the .circ files and the demo circuit.
export {
  VIDEO_COLOR_MODELS,
  VIDEO_PAGE_SIZE,
  VIDEO_RESOLUTIONS,
  VIDEO_SCALE_MAX,
  VIDEO_SIZE_MAX,
  VIDEO_SIZE_MIN,
  getVideoConfig,
  videoCoordBits,
  videoGeometry,
  videoPixel,
  videoRgb,
  type VideoColorModel,
  type VideoConfig,
} from '../parts';

/** New RGB video settings, pins placed (configureVideoPins + updatePinPositions): the .circ importer and the demo */
export function configureVideo(comp: CircuitComponentInstance, patch: Partial<VideoConfig>): CircuitComponentInstance {
  return updatePinPositions(configureVideoPins(comp, patch));
}

// ---- Digital oscilloscope: a registry part (src/parts/digitalOscilloscope; settings, pins, layout and run state in
// its model.ts). Its settings serve the .circ files.
export {
  OSC_DEFAULT_COLOR,
  OSC_DEFAULT_INPUTS,
  OSC_DEFAULT_STATES,
  OSC_MAX_INPUTS,
  OSC_MAX_STATES,
  OSC_MIN_INPUTS,
  OSC_MIN_STATES,
  getOscConfig,
  type OscConfig,
  type OscFrontLines,
} from '../parts';

/**
 * New oscilloscope settings, its pins placed (the .circ importer): pins keep their ids by key, a diagram already drawn
 * is resized. The reference's location is the clock port: the box grows around it, so the clock (and every input)
 * stays put
 */
export function configureOsc(comp: CircuitComponentInstance, patch: { inputs?: number; states?: number; showClock?: boolean }): CircuitComponentInstance {
  const next = updatePinPositions(configureOscPins(comp, patch));
  const was = comp.inputs.find((p) => pinKey(comp, p) === 'clk');
  const now = next.inputs[0];
  if (!was || (was.x === now.x && was.y === now.y)) return next;
  return updatePinPositions({ ...next, x: next.x + was.x - now.x, y: next.y + was.y - now.y });
}

// Image and Text (Aşama 5e) live in src/parts/image and src/parts/textLabel; their helpers are exported here for the
// .circ importer / exporter, the canvas and the image tools
export {
  IMAGE_DEFAULT_SIZE,
  IMAGE_LICENSES,
  IMAGE_MAX_DIMENSION,
  IMAGE_SCALES,
  configureImage,
  formatImageBytes,
  getImageConfig,
  imageDataSize,
  imageDrawRect,
  imageNaturalSize,
  imageOptimizedSize,
  imageShownSize,
  imageWithSize,
  imageWithSource,
  whiteToTransparent,
  type ImageConfig,
  type ImageScale,
  TEXT_DEFAULT_COLOR,
  TEXT_DEFAULT_FONT,
  TEXT_DEFAULT_FONT_271,
  TEXT_FONT_STYLES,
  TEXT_HALIGNS,
  TEXT_PLACEHOLDER,
  TEXT_VALIGNS,
  configureText,
  decodeTextFont,
  getTextConfig,
  parseTextColor,
  textAnchor,
  textAt,
  textFontString,
  textLayout,
  textStandardString,
  type TextConfig,
  type TextFont,
  type TextFontStyle,
  type TextHAlign,
  type TextLayout,
  type TextVAlign,
} from '../parts';

/** Every part type: the parts of the component registry (src/parts) */
export const COMPONENT_CATALOG: Record<ComponentType, ComponentMetadata> = partCatalog();

let componentCounter = 1;

const COMPONENT_TYPE_ALIASES: Record<string, ComponentType> = {
  busSplitter: 'splitter4',
  constantHigh: 'vcc',
  constantLow: 'gnd',
  sevenSeg: 'sevenSegment',
};

export function createComponentInstance(
  rawType: ComponentType,
  x: number,
  y: number,
  customLabel?: string,
  customId?: string
): CircuitComponentInstance {
  const type: ComponentType = COMPONENT_CATALOG[rawType]
    ? rawType
    : COMPONENT_TYPE_ALIASES[rawType as string] || 'and';
  const meta = COMPONENT_CATALOG[type];
  const compId = customId || `comp_${type}_${Date.now()}_${componentCounter++}`;

  const inputs: CircuitPin[] = meta.inputs.map((pin) => ({
    id: `${compId}_${pin.id}`,
    name: pin.name,
    type: 'input',
    value: 0,
    ...(pin.width && pin.width > 1 ? { width: pin.width } : {}),
    x: x + pin.relX,
    y: y + pin.relY,
  }));

  const outputs: CircuitPin[] = meta.outputs.map((pin) => ({
    id: `${compId}_${pin.id}`,
    name: pin.name,
    type: 'output',
    // Q' starts at 1 like the flip-flop state (q = 0, qBar = 1); a 0 there rose to 1 on the first step and
    // clocked whatever it drives
    value: pin.id === 'outQBar' || pin.id === 'qn' ? 1 : 0,
    ...(pin.width && pin.width > 1 ? { width: pin.width } : {}),
    x: x + pin.relX,
    y: y + pin.relY,
  }));

  const inst: CircuitComponentInstance = {
    id: compId,
    type,
    label: customLabel || meta.name,
    x,
    y,
    inputs,
    outputs,
    state: {
      on: false,
      frequencyHz: 1,
      q: 0,
      qBar: 1,
      // No previous clock yet: the first evaluation never counts as an edge (signals
      // power up unknown), so a flip-flop clocked by a high signal does not toggle when the circuit starts
      lastClk: undefined,
    },
  };
  // Parts of the component registry (Aşama 6+) give a new part its unique ids
  return createPart(inst);
}

// Parts whose single pin can be wider than 1 bit; the pin's width is the part's width. Registry parts
// say so themselves (PartDefinition.widePin: switch, LED, constant, do-not-connect mark)
const widePinSide = (type: ComponentType): WidePinSide | undefined => getPart(type)?.widePin;

export function getBitWidth(comp: CircuitComponentInstance): number {
  const side = widePinSide(comp.type);
  return side ? widePinWidth(comp, side) : 1;
}

// Body size of a part: a pin wider than 1 bit is drawn with one 10px cell per bit, 8 bits a row
export function getComponentSize(comp: CircuitComponentInstance): { width: number; height: number } {
  // Every part sizes itself; an unknown type (not a part) gets a plain box
  const part = getPart(comp.type);
  return part ? partSize(part, comp) : { width: 60, height: 50 };
}

// Give a part with a wide pin (switch, LED, constant, ...) a new bit width: the pin gets the width (and moves with
// the body), the stored value keeps only the bits that still exist (a registry part's withWidth says how)
export function setBitWidth(comp: CircuitComponentInstance, width: number): CircuitComponentInstance {
  const w = clampBitWidth(width);
  const own = getPart(comp.type)?.withWidth;
  const next = own ? own(comp, w) : withWidePinWidth(comp, widePinSide(comp.type) ?? 'output', w, { inputValue: undefined });
  return updatePinPositions(next);
}

// ---- Simulation ticks (clocks and programmable generators: PartDefinition.tick) -------------------

/**
 * One tick for the ticked parts in `ids` (all of them when omitted). Clocks move to the same tick count, one past
 * the furthest of them, so a clock added later falls in step with the others (one tick count for the
 * whole simulation); parts that count their own ticks (programmable generators) take one tick each. Returns the
 * same array when there is no such part.
 */
export function tickClocks(components: CircuitComponentInstance[], ids?: Set<string>): CircuitComponentInstance[] {
  const tickOf = (c: CircuitComponentInstance) => (!ids || ids.has(c.id) ? getPart(c.type)?.tick : undefined);
  let tick = -1;
  let any = false;
  for (const c of components) {
    const tk = tickOf(c);
    if (!tk) continue;
    any = true;
    if (tk.count) tick = Math.max(tick, tk.count(c));
  }
  if (!any) return components;
  tick += 1;
  return components.map((c) => {
    const tk = tickOf(c);
    return tk ? tk.advance(c, tick) : c;
  });
}

// ---- Tone generator: a registry part (src/parts/toneGenerator; settings, pins, layout and sound in its model.ts). Its
// settings serve the .circ files.
export { TONE_GENERATOR_DEFAULT_VOL_WIDTH, getToneGeneratorConfig, type ToneGeneratorConfig } from '../parts';

/** New volume width (1-32) / duty cycle side of a tone generator, its pins placed (the .circ importer) */
export function configureToneGenerator(comp: CircuitComponentInstance, patch: { volWidth?: number; selectLoc?: 'bl' | 'tr' }): CircuitComponentInstance {
  return updatePinPositions(configureToneGeneratorPins(comp, patch));
}

// ---- Pin keys of the parametric parts ----------------------------------------------------------------

/** Key of a pin inside its part ('in3', 'sel', 'out', ...): the pin id without the part id prefix */
export const pinKey = (comp: CircuitComponentInstance, pin: CircuitPin): string =>
  pin.id.startsWith(`${comp.id}_`) ? pin.id.slice(comp.id.length + 1) : pin.id;

// ---- Parametric arithmetic (with Absolute, Min/Max, Square Root, Exponentiator) ------------------------------
// Every arithmetic part is a registry part (src/parts/<id>, settings, pins and layout in src/parts/shared/arith.ts);
// this stays for the demo circuits and the IC datasheets, which set a width on a new part.

/** New data width / bit adder input count, pins placed (configureArithPins + updatePinPositions) */
export function configureArith(comp: CircuitComponentInstance, patch: Parameters<typeof configureArithPins>[1]): CircuitComponentInstance {
  return updatePinPositions(configureArithPins(comp, patch));
}

// ---- Parametric memory: every flip-flop, register, counter and shift register is a registry
// part (src/parts/<id>; settings, pins and layout in src/parts/shared/memory.ts). This stays for the demo circuits and
// the .circ importer, which set a width on a new part.

/** New data width / shift register length / parallel setting, pins placed (configureMemPins + updatePinPositions) */
export function configureMem(comp: CircuitComponentInstance, patch: Parameters<typeof configureMemPins>[1]): CircuitComponentInstance {
  return updatePinPositions(configureMemPins(comp, patch));
}

// ---- RAM / ROM / dual-port RAM / random generator: registry parts (src/parts/<id>; settings,
// pins, layout and the RAM simulation in src/parts/shared/ram.ts). This stays for the demo circuits, the IC
// datasheets, the old-file converter and the .circ importer, which set up a new part.

/** New RAM / ROM / random generator settings, pins placed (configureRamPins + updatePinPositions) */
export function configureRam(comp: CircuitComponentInstance, patch: Partial<RamConfig>): CircuitComponentInstance {
  return updatePinPositions(configureRamPins(comp, patch));
}

/**
 * Unrotated (local frame) Y offset of input pin `idx` on a multi-input gate with `count` inputs.
 * Shared by updatePinPositions and the gate renderer so the drawn input leads match the pins.
 */
// ---- Parametric I/O parts: settings and what the displays show (Aşama 3g) -----------------------------

/**
 * New settings of a DIP switch / LED bar / dot matrix / hex digit / 7-segment display, pins placed; pins keep their
 * ids (and wires), widths follow the settings. A DIP switch keeps the positions of the switches that still exist.
 * All of them are registry parts (configureDipSwitchPins, configureDisplayPins); this stays for the demo circuits and
 * the .circ importer.
 */
export function configureIo(comp: CircuitComponentInstance, patch: Partial<IoConfig>): CircuitComponentInstance {
  return updatePinPositions(isIoDisplay(comp.type) ? configureDisplayPins(comp, patch) : configureDipSwitchPins(comp, patch));
}

// ---- TTL chips: settings (Aşama 4) -------------------------------------------------------------------------

// The settings and pins live with the TTL part (src/parts/ttl/model.ts); they serve the attribute panel and the .circ files
export { getTtlConfig, type TtlConfig } from '../parts';

/** New TTL settings, the pins placed: the VCC / GND pins come and go, every other pin keeps its id (and wires) */
export function configureTtl(comp: CircuitComponentInstance, patch: Parameters<typeof configureTtlPins>[1]): CircuitComponentInstance {
  return ttlChipOf(comp.type) ? updatePinPositions(configureTtlPins(comp, patch)) : comp;
}

/**
 * The drawn appearance of a subcircuit instance (classic / name on top / name strip / custom), or null for
 * our chip look (also when its definition is not known)
 */
export function subcircuitLayoutOf(comp: CircuitComponentInstance): SubcircuitLayout | null {
  if (comp.type !== 'subcircuit') return null;
  const def = peekSubcircuitDefinition(comp.state.subcircuitId);
  return def ? subcircuitLayout(def) : null;
}

// The custom IC part (src/parts/subcircuit) reaches the IC library through its host
setIcHost({
  definition: (id) => getSubcircuitDefinition(id),
  portWidth: (def, port) => subcircuitPortWidth(def, port),
  evaluate: (def, inputs, internal) => evaluateSubcircuitStateful(def, inputs, internal),
  openTimed: (def, inputs, internal) => openSubcircuitTimed(def, inputs, internal),
  internalState: (components, wires) => subcircuitInternalState(components, wires),
  isPure: (id) => {
    const def = peekSubcircuitDefinition(id);
    return !!def && subcircuitIsPure(def);
  },
  pureDeps: (id) => {
    const def = peekSubcircuitDefinition(id);
    return def && subcircuitPureDeps(def);
  },
  layout: (comp) => subcircuitLayoutOf(comp),
});

export function updatePinPositions(comp: CircuitComponentInstance): CircuitComponentInstance {
  const meta = COMPONENT_CATALOG[comp.type];
  const rot = comp.rotation || 0;
  const size = getComponentSize(comp);
  const cx = size.width / 2;
  const cy = size.height / 2;
  // A wide pin drawn one cell per bit (a registry part with widePinBody: switch, LED) stays on the middle of its side
  const sizedSide = getPart(comp.type)?.widePinBody ? widePinSide(comp.type) : undefined;
  const sizedPin = sizedSide && getBitWidth(comp) > 1
    ? { relX: sizedSide === 'input' ? 0 : size.width, relY: Math.round(size.height / 2 / 10) * 10 }
    : undefined;

  const rotatePoint = (relX: number, relY: number) => {
    if (rot === 0) return { x: Math.round(relX / 10) * 10, y: Math.round(relY / 10) * 10 };
    const rad = (rot * Math.PI) / 180;
    const cos = Math.round(Math.cos(rad));
    const sin = Math.round(Math.sin(rad));
    const dx = relX - cx;
    const dy = relY - cy;
    return {
      x: Math.round((cx + (dx * cos - dy * sin)) / 10) * 10,
      y: Math.round((cy + (dx * sin + dy * cos)) / 10) * 10,
    };
  };

  // Parts of the component registry whose pins depend on their attributes place them themselves
  const part = getPart(comp.type);
  const partPins = part?.pinPoints?.(comp);
  if (part && partPins) {
    // canonicalPinIds: pin ids follow the part's id (`<id>_<default pin id>`, `<id>_in<i>` past the defaults)
    const place = (pin: CircuitPin, at: { x: number; y: number } | undefined, key: string) => {
      const p = rotatePoint(at?.x ?? 0, at?.y ?? 0);
      return { ...pin, ...(part.canonicalPinIds ? { id: `${comp.id}_${key}` } : {}), x: comp.x + p.x, y: comp.y + p.y };
    };
    return {
      ...comp,
      inputs: comp.inputs.map((pin, i) => place(pin, partPins.inputs[i], part.inputs[i]?.id || `in${i}`)),
      outputs: comp.outputs.map((pin, i) => place(pin, partPins.outputs[i], part.outputs[i]?.id || (i === 0 ? 'out' : `out${i}`))),
    };
  }

  const newInputs = comp.inputs.map((pin, idx) => {
    const pinDef = meta.inputs[idx] || { relX: 0, relY: 0, id: `in${idx}` };
    const p = rotatePoint(sizedPin?.relX ?? pinDef.relX, sizedPin?.relY ?? pinDef.relY);
    const canonicalId = `${comp.id}_${pinDef.id || `in${idx}`}`;
    const pinId = pin.id.startsWith(`${comp.id}_`) ? pin.id : canonicalId;
    return { ...pin, id: pinId, x: comp.x + p.x, y: comp.y + p.y };
  });

  const newOutputs = comp.outputs.map((pin, idx) => {
    const defaultRelY = Math.round((meta.height / 2) / 10) * 10;
    const pinDef = meta.outputs[idx] || { relX: meta.width, relY: defaultRelY, id: idx === 0 ? 'out' : `out${idx}` };
    const rawRelY = pinDef.relY !== undefined ? pinDef.relY : defaultRelY;
    const p = rotatePoint(sizedPin?.relX ?? pinDef.relX, sizedPin?.relY ?? rawRelY);
    const pinSuffix = pinDef.id || (idx === 0 ? 'out' : `out${idx}`);
    const canonicalId = `${comp.id}_${pinSuffix}`;
    const pinId = pin.id.startsWith(`${comp.id}_`) ? pin.id : canonicalId;
    return { ...pin, id: pinId, x: comp.x + p.x, y: comp.y + p.y };
  });

  return {
    ...comp,
    inputs: newInputs,
    outputs: newOutputs,
  };
}

// Body sizes for the wire auto-router (same geometry updatePinPositions uses)
setComponentBodySizeResolver((comp) => (COMPONENT_CATALOG[comp.type] ? getComponentSize(comp) : null));

/**
 * Propagate logic values across wires and components
 */
// Bits an input pin reads (LSB first): undriven or open bits are x, the unknown value
const readBits = (pin: CircuitPin | undefined, w: number): SignalValue[] => {
  const raw = pin?.bits && pin.bits.length === w ? pin.bits : w === 1 && pin ? [pin.value] : new Array<SignalValue>(w).fill('X');
  return raw.map((b) => (b === 'Z' ? 'X' : b));
};


// Same bit arrays (both absent counts as same)
export const sameBits = (a: SignalValue[] | undefined, b: SignalValue[] | undefined): boolean => {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

// ---- Gate width ('Data Bits' of the gates) ---------------------------------------------------------------
// (the registry's logic gates, transistor, transmission gate, controlled buffer and inverter: src/parts/shared/
// singleGate.tsx, multiGate.tsx, transistor.ts, controlledBuffer.ts)
const TRANSISTOR_TYPES = new Set<string>(['transistor', 'transmissionGate']);
export const GATE_WIDTH_TYPES: ComponentType[] = ['not', 'buffer', 'and', 'or', 'nand', 'nor', 'xor', 'xnor', 'oddParity', 'evenParity', 'triState', 'controlledInverter', 'transistor', 'transmissionGate',
  // the compact gates (src/parts/gateSmall)
  'notSmall', 'andSmall', 'orSmall', 'nandSmall', 'norSmall', 'xorSmall', 'xnorSmall'];
// Controlled buffer / inverter, transistor, transmission gate: the data pin and the output take the width, the
// control pin (the gates) stays 1 bit
const isGateDataPin = (comp: CircuitComponentInstance, inputIdx: number) =>
  (comp.type !== 'triState' && comp.type !== 'controlledInverter' && !TRANSISTOR_TYPES.has(comp.type)) || inputIdx === 0;

export function getGateWidth(comp: CircuitComponentInstance): number {
  return comp.outputs[0]?.width ?? 1;
}

// New gate width: pins keep their place and id, only their width changes (values restart unknown)
export function setGateWidth(comp: CircuitComponentInstance, width: number): CircuitComponentInstance {
  const w = Math.max(1, Math.min(MAX_BIT_WIDTH, Math.round(width)));
  const pinW = (p: CircuitPin, value: SignalValue): CircuitPin => {
    const { bits: _bits, width: _width, ...rest } = p;
    return w > 1 ? { ...rest, width: w, value } : { ...rest, value };
  };
  return {
    ...comp,
    inputs: comp.inputs.map((p, i) => (isGateDataPin(comp, i) ? pinW(p, 0) : p)),
    outputs: comp.outputs.map((p) => pinW(p, 'X')),
  };
}

// ---- Event-driven settling (7g-1) -------------------------------------------------------------------------------
// Every part has unit delay. A run goes in time slices: the source parts drive their outputs, the nets whose drivers
// changed carry the new values to the pins on them, and the parts whose inputs (or own state) changed are evaluated;
// their outputs reach the nets together in the next slice. This gives the same slices as evaluating every part in
// every step: a part whose inputs and state stay as they were gives the same outputs again, so only the parts that
// can change are evaluated (a part marked volatile is evaluated in every slice). The netlist is built once per run.

/** One electrical net of the compiled netlist */
interface SimNet {
  /** Ids of the pins on the net */
  pinIds: string[];
  wires: CircuitWire[];
  /** Pins that take the net's value: inputs, and the pins of parts that read their net (a tunnel) */
  readers: CircuitPin[];
  /** Index of each reader's part in the run's parts */
  readerOwners: number[];
  /** Output pins that may drive the net (their part is not passive), with their part */
  drivers: CircuitPin[];
  driverOwners: CircuitComponentInstance[];
  /** Each driver's slot in the run's output list (timed mode keeps the value each output drives there) */
  driverSlots: number[];
  /** PartNet.released of each driver's part, if it has one */
  driverReleased: (((comp: CircuitComponentInstance) => boolean) | undefined)[];
  /** The pins on the net whose part pulls it or that pull it themselves, with their part's index */
  pulls: CircuitPin[];
  pullOwners: number[];
  /** Width from the pins on it; 0 = pins of different widths meet (the whole net reads x) */
  width: number;
  widthList?: number[];
  /** Resolved bit by bit: wider than 1 bit, or joined to other nets by a bit link (a splitter) */
  bitNet: boolean;
  /** Bit nets: the thread (a bit joined across bit links) of each bit */
  threads?: number[];
  /** The value and bits the net carries since it was last resolved */
  value?: SignalValue;
  bits?: SignalValue[];
}

// Same state, key by key (a part that replaces a field with an equal new object counts as changed)
// A state value counts as unchanged when it is the same value, or an array (nested arrays too) with the same items:
// parts such as the register (seqBits) and RAM / ROM (memOut) write fresh bit arrays on every evaluation; seen as a
// change, it would make a timed run evaluate the part again and again up to its limit
function sameStateValue(x: unknown, y: unknown): boolean {
  if (Object.is(x, y)) return true;
  if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (!sameStateValue(x[i], y[i])) return false;
  return true;
}

function sameState(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (a === b) return true;
  let n = 0;
  for (const k in a) {
    if (!sameStateValue(a[k], b[k])) return false;
    n++;
  }
  for (const _k in b) n--;
  return n === 0;
}

// A part's state changed in an evaluation: a field differs, or it wrote its memory pages (written in place, the pages
// dict may be the same object; every write counts as a change, as when each write made a new dict). `writes` is the
// page write count before the evaluation.
function stateChanged(before: Record<string, unknown>, state: Record<string, unknown>, writes: number): boolean {
  const wrote = pageWriteCount() !== writes && takePageWrite(state);
  return wrote || !sameState(before, state);
}

// Pull resistors only act on a net nothing drives to a defined value: one level pulls
// it there, differing pulls (or an X pull) make it E
const applyPulls = (v: SignalValue, pulls: Set<SignalValue>): SignalValue =>
  (v === 'Z' || v === 'X') && pulls.size > 0 ? (pulls.size === 1 ? pulls.values().next().value! : 'E') : v;
// Differing driven values (x/z don't count) short each other out
const isConflict = (vals: SignalValue[]): boolean => new Set(vals.filter((v) => v !== 'Z' && v !== 'X')).size > 1;

/**
 * The settling engine of one run: its own copy of the parts and wires, the netlist compiled from them, and what
 * changed since the last slice. slice() runs one time slice and says whether any output, pin or wire changed.
 */
interface SliceEngine {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  /**
   * One time slice; the wires whose value changed go into `changedWires` when it is given. Unit delay: says whether
   * anything changed. Timed: says whether the run still has work (events waiting, or parts to evaluate again).
   */
  slice(changedWires?: Set<CircuitWire>): boolean;
  /**
   * Ends the run: timed mode puts on each output pin the value its net carries, and stores the inner circuits of the
   * parts that have one (cutOff: the run hit its limit, an inner circuit still changing then is marked oscillating)
   */
  finish(cutOff?: boolean): void;
  /** Timed: the time of the last slice, in time units (with noise, a fraction of one is a step of the noise) */
  time(): number;
  /** Fast mode asked for on a circuit with a loop of pure parts: the engine runs in unit delay instead */
  fastFallback: boolean;
}

/** An engine as the timed run that holds it drives it: the phases of a slice, run on every engine of the run */
interface EngineNode extends SliceEngine {
  /** The engine and the engines of its inner circuits, outer before inner (the substates) */
  tree: EngineNode[];
  /** Starts a slice: nothing changed yet */
  begin(): void;
  /** Source parts drive, then the nets whose drivers changed are resolved */
  phaseIn(changedWires?: Set<CircuitWire>): void;
  /** The parts whose inputs or state changed are evaluated */
  phaseEval(): void;
  /** The slice changed something, or left nets to resolve */
  busy(): boolean;
  /** A wire changed while the run logged oscillations (here or deeper inside) */
  logged(): boolean;
  markLogged(): void;
  /** An input port of the inner circuit takes new bits through its part (comp index), reaching its net 1 unit later */
  drivePort(ci: number, bits: SignalValue[]): void;
  /** The bits an output port of the inner circuit reads from its pin's net */
  readPort(port: InnerPortReader): SignalValue[];
  /**
   * A top-level engine starts a new run on the parts and wires it holds, as a new engine made from them would (the
   * persistent clock runner, 7g-5e-2)
   */
  restart(): void;
  /**
   * Unit delay and fast mode (7g-5e-5): a top-level engine whose last run settled goes on from it, with only what
   * changed since dirty: the nets and part evaluations that run left pending, the parts given (their state or pins
   * were set from outside, e.g. a clock tick) and the parts that read the tick, run number, wall clock or other parts.
   * Every other part has the same inputs and state as when it was last evaluated, so the full start of restart()
   * would change nothing more. False when it cannot (timed, the last run did not settle or an IC oscillates inside, a
   * part read the other parts, which it may write): restart() then.
   */
  warmRestart(touched: Iterable<number>): boolean;
}

/** Timed runs: the one event queue every engine of a run (the circuit and its ICs, at any depth) shares */
interface TimedEvent {
  apply: (slot: number, value: SignalValue, bits: SignalValue[] | undefined) => void;
  slot: number;
  value: SignalValue;
  bits: SignalValue[] | undefined;
}
interface TimedQueue {
  now: number;
  /** Times with events, a min-heap; the events of one time wait in their bucket in the order they were made */
  heap: number[];
  buckets: Map<number, TimedEvent[]>;
  /** Some part changed its state: it is evaluated again in the next time */
  reevaluate: boolean;
  started: boolean;
  /**
   * Delay noise: with shift > 0 times count in 1/2^shift of a time unit, and one
   * output change in about 2^shift (counted down by noiseCount) reaches its net one such step late; 0 is off
   */
  shift: number;
  noiseCount: number;
  /** A whole number below 2^shift */
  noiseNext: () => number;
}
/**
 * A 32-bit pseudo-random stream (mulberry32), so a seed repeats a noisy run exactly; returns whole numbers below
 * 2^shift (shift 1..31)
 */
function noiseStream(seed: number): (shift: number) => number {
  let a = seed >>> 0;
  return (shift) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) >>> (32 - shift);
  };
}
/** Runs without a seed of their own go on along one stream (one random source per simulation) */
const sharedNoise = noiseStream(0x4c445331);
/** Noise above 2^16 counts as 2^16, so any delay scaled by it (multiplied, below 2^47) stays a safe whole number */
const MAX_NOISE_SHIFT = 16;
/** The noise setting n gives the smallest shift with 2^shift >= n */
function noiseShift(noise: unknown): number {
  if (typeof noise !== 'number' || !Number.isFinite(noise) || noise <= 1) return 0;
  let shift = 0;
  while (shift < MAX_NOISE_SHIFT && 2 ** shift < noise) shift++;
  return shift;
}
function newQueue(options?: SimulationOptions): TimedQueue {
  const shift = noiseShift(options?.noise);
  const seed = options?.noiseSeed;
  const stream = typeof seed === 'number' && Number.isFinite(seed) ? noiseStream(seed) : sharedNoise;
  return { now: 0, heap: [], buckets: new Map(), reevaluate: false, started: false, shift, noiseCount: 0, noiseNext: () => stream(shift) };
}
const pushTime = (heap: number[], t: number) => {
  let i = heap.push(t) - 1;
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (heap[up] <= t) break;
    heap[i] = heap[up];
    i = up;
  }
  heap[i] = t;
};
const popTime = (heap: number[]): number => {
  const top = heap[0];
  const last = heap.pop()!;
  if (heap.length > 0) {
    let i = 0;
    for (;;) {
      const l = 2 * i + 1;
      if (l >= heap.length) break;
      const c = l + 1 < heap.length && heap[l + 1] < heap[l] ? l + 1 : l;
      if (heap[c] >= last) break;
      heap[i] = heap[c];
      i = c;
    }
    heap[i] = last;
  }
  return top;
};
/** Timed runs: ICs nested deeper than this are not opened, and the run does not evaluate them */
const MAX_INNER_DEPTH = 32;

/** How a run moves signals through the parts */
export interface SimulationOptions {
  /**
   * 'unit' (default): every part takes one slice, and a run ends when a slice changes nothing.
   * 'timed': every part has its own delay; an output change becomes an event at now + delay, the events of one time
   * are applied together, and a run ends when no event is left (an event-driven propagator).
   * 'fast': a run goes in waves, the pure parts taking no time. A wave first settles the pure parts in level order
   * (each output reaching its net at once), so a clock through gates arrives with the clock itself (a clock tree
   * without skew); then the parts that are not pure and whose inputs (or state) changed are evaluated together on the
   * settled nets, and their outputs reach the nets after the wave. A run ends when a wave changes nothing. A synchronous circuit ends each tick where a unit delay run ends it, with its glitches skipped and a
   * gated or derived clock as if the gates took no time (unit delay gives each a step, which can let a flip-flop take
   * the data of the same edge); only circuits with races between a clock and data (a clock read as data) can differ.
   * A circuit with a loop of pure parts runs in unit delay instead, and the result says so (fastFallback); one unit
   * of a part wired into another unit of it (PartDefinition.pureDeps: a TTL gate chip) is no loop. An IC is pure when
   * its inner circuit is (subcircuitIsPure): it settles inside at once, so a clock through it arrives in time; its
   * outputs count as reading all its inputs (no pin groups yet), so a path through pure parts from an output back to
   * an input of the same IC is a loop. A part
   * not pure (a flip-flop, an IC with state or a loop inside) takes a wave: a clock through it arrives late.
   */
  timing?: 'unit' | 'timed' | 'fast';
  /**
   * Timed runs: "add noise to component delays" (the checkbox sets 32). With
   * a setting n above 1, about one output change in n (n rounded up to a power of 2) reaches its net 1/n of a time
   * unit late; an IC passing its outputs out is not delayed. Off (0) by default.
   */
  noise?: number;
  /** Timed runs with noise: a seed makes the run's noise repeatable; without one, runs go on along a shared stream */
  noiseSeed?: number;
  /**
   * Timed runs only (never called in unit delay): called after every time slice of the run's circuit, in order, with
   * the slice's time (as the result's `time`) and a snapshot of its parts as they stand then (a shallow copy, to read
   * only), every output pin carrying what it drives on its net at that time. The snapshot is built only when asked
   * for, of the parts `keep` accepts (all without it); the inner circuits of ICs are not part of it (they are stored
   * when the run ends).
   */
  onSlice?: (time: number, snapshot: (keep?: (comp: CircuitComponentInstance) => boolean) => CircuitComponentInstance[]) => void;
}

/** Time slices a timed run may take before it counts as oscillating (the default limit) */
export const TIMED_SIM_LIMIT = 1000;

/** A delay as a whole number of time units, at least 1; undefined when it is not a finite number */
function validDelay(d: unknown): number | undefined {
  return typeof d === 'number' && Number.isFinite(d) ? Math.max(1, Math.round(d)) : undefined;
}

// ---- The compiled netlist (step 7g-5a). Which pins form one net depends only on the circuit's topology: the
// parts' pins (ids, kinds, grid points, widths), the wires, the tunnels' names and the splitters' bit links. It is
// compiled once and kept while the topology stays the same, so a run (a clock tick) does not build it again; each
// run only binds the compiled nets to its own copy of the parts and wires. Pins are referred to by their index in
// the run's pin list: part by part, the inputs then the outputs.

/** One net of the compiled netlist, by index (SimNet as a run binds it) */
export interface CompiledNet {
  pinIds: string[];
  /** Index of each wire on the net */
  wires: number[];
  /** The reader pins and their parts */
  readers: number[];
  readerOwners: number[];
  /** The driver pins, their parts and their output slots */
  drivers: number[];
  driverOwners: number[];
  driverSlots: number[];
  /** The pins on the net whose part pulls it (PartNet.pull) or that pull it themselves (PartNet.pinPull) */
  pulls: number[];
  width: number;
  widthList?: number[];
  bitNet: boolean;
  threads?: number[];
}

/** What the netlist was compiled from: a run whose circuit gives the same, part by part and wire by wire, reuses it */
export interface TopologyKey {
  compIds: string[];
  types: string[];
  /** Per part: number of inputs, number of outputs */
  pinCounts: number[];
  /** Per pin: id, kind (input / output) */
  pinIds: string[];
  pinKinds: string[];
  /** Per pin: grid x, grid y, width (pin.width ?? 1) */
  pinGeo: number[];
  /** Tunnel names, in part order (parts with PartNet.joinKey) */
  joinKeys: string[];
  /** Splitter links, flattened, in part order (parts with PartNet.bitLinks); a part's count first */
  bitLinks: (string | number)[];
  /** Per wire, as the compiler reads it */
  wires: WireKey[];
  /** Per part: pure in fast mode (isPurePart), as levelPureParts read it */
  pure: boolean[];
  /**
   * Per pure part with pureOf (an IC), in part order: its pureDeps answer, which may change with its definition
   * (compared by identity: the IC library keeps one answer per definition while it holds)
   */
  deps: (number[][] | undefined)[];
}
interface WireKey {
  id: string;
  /** Grid points: start, end (both or neither), branch; NaN when absent */
  sx: number;
  sy: number;
  ex: number;
  ey: number;
  hasEnd: boolean;
  hasStart: boolean;
  bx: number;
  by: number;
  hasBranch: boolean;
  from: string | undefined;
  to: string | undefined;
}

export interface Topology {
  key: TopologyKey;
  nets: CompiledNet[];
  netOfPin: Map<string, number>;
  threadMembers: [number, number][][];
  /** The part of each pin, by pin index */
  pinComp: number[];
  /**
   * Fast mode: the part of each node (PureNode) in level order, each node after every node it reads, by part index;
   * a part with nodes on several levels comes once per node
   */
  pureOrder: number[];
  /**
   * Fast mode: the level of each part (its lowest node's; 0 = reads no pure part), -1 for a part that is not pure or
   * has a node out of the order
   */
  pureLevel: number[];
  /** Fast mode: the nodes, in part order */
  pureNodes: PureNode[];
  /** Fast mode: a node reads its own output, directly or through pure parts (a combinational loop) */
  fastLoop: boolean;
}

/** Fast mode: one node of the level order, a pure part's outputs with the inputs they depend on (PartDefinition.pureDeps) */
export interface PureNode {
  part: number;
  /** Input and output indices of the part */
  inputs: number[];
  outputs: number[];
  /** -1 when the node reads a loop or follows one */
  level: number;
}

/**
 * Level order of the pure parts and their loops. The nodes are the pure parts, or for a part with pureDeps each set
 * of its outputs that depend on the same inputs, with those inputs. Node A comes before node B when an output of A
 * drives a signal an input of B reads; the signals are the nets, and on a bit net its threads (so a splitter carries
 * a link bit by bit). Only pure parts pass a path on: a part that is not pure starts and ends paths. A net with
 * several drivers (a tri-state bus) links each of them to each reader. Nodes left out of the order read a loop or
 * follow one. A part with nodes on several levels is in the order once per node, so fast mode evaluates it again
 * when the inputs of a later node change (a unit of a TTL chip wired into another unit of the same chip).
 */
function levelPureParts(comps: CircuitComponentInstance[], nets: CompiledNet[], threadCount: number, pure: boolean[]): Pick<Topology, 'pureOrder' | 'pureLevel' | 'pureNodes' | 'fastLoop'> {
  const pureLevel = comps.map(() => -1);
  if (!pure.some(Boolean)) return { pureOrder: [], pureLevel, pureNodes: [], fastLoop: false };
  // The nodes, and the node of each output pin and the nodes of each input pin, by pin index (part by part, inputs
  // then outputs, as compileTopology numbers them)
  const nodes: PureNode[] = [];
  const pinNodes: number[][] = [];
  comps.forEach((c, ci) => {
    const ins: number[][] = c.inputs.map(() => []);
    const outs: number[][] = c.outputs.map(() => []);
    if (pure[ci]) {
      const all = c.inputs.map((_, i) => i);
      const deps = getPart(c.type)?.pureDeps?.(c);
      const byInputs = new Map<string, number>();
      c.outputs.forEach((_, o) => {
        const reads = deps ? [...new Set(deps[o] ?? all)].filter((i) => i >= 0 && i < c.inputs.length).sort((a, b) => a - b) : all;
        const key = reads.join(',');
        let n = byInputs.get(key);
        if (n === undefined) {
          n = nodes.push({ part: ci, inputs: reads, outputs: [], level: -1 }) - 1;
          byInputs.set(key, n);
          for (const i of reads) ins[i].push(n);
        }
        nodes[n].outputs.push(o);
        outs[o].push(n);
      });
      // A part without outputs is still one node (it is in the order)
      if (!c.outputs.length) {
        nodes.push({ part: ci, inputs: all, outputs: [], level: -1 });
        for (const i of all) ins[i].push(nodes.length - 1);
      }
    }
    pinNodes.push(...ins, ...outs);
  });
  // Driver and reader nodes of each signal: threads first, then one whole-net signal per net that is no bit net
  const unitDrivers: number[][] = Array.from({ length: threadCount + nets.length }, () => []);
  const unitReaders: number[][] = Array.from({ length: threadCount + nets.length }, () => []);
  nets.forEach((net, ni) => {
    const units = net.bitNet ? net.threads! : [threadCount + ni];
    for (const u of units) {
      for (const k of net.drivers) unitDrivers[u].push(...pinNodes[k]);
      for (const k of net.readers) unitReaders[u].push(...pinNodes[k]);
    }
  });
  const next: number[][] = nodes.map(() => []);
  const indegree = nodes.map(() => 0);
  const seen = new Set<number>();
  unitDrivers.forEach((drivers, u) => {
    for (const a of drivers) {
      for (const b of unitReaders[u]) {
        const edge = a * nodes.length + b;
        if (seen.has(edge)) continue;
        seen.add(edge);
        next[a].push(b);
        indegree[b]++;
      }
    }
  });
  // Kahn's order, level by level
  let level: number[] = [];
  nodes.forEach((_, n) => {
    if (indegree[n] === 0) level.push(n);
  });
  const pureOrder: number[] = [];
  let ordered = 0;
  for (let l = 0; level.length; l++) {
    const following: number[] = [];
    for (const a of level) {
      nodes[a].level = l;
      pureOrder.push(nodes[a].part);
      ordered++;
      for (const b of next[a]) if (--indegree[b] === 0) following.push(b);
    }
    level = following;
  }
  // A part's level: its lowest node's, when every node of it is in the order (-2 meanwhile: a node is not)
  for (const node of nodes) {
    const l = pureLevel[node.part];
    if (node.level < 0) pureLevel[node.part] = -2;
    else if (l !== -2) pureLevel[node.part] = l < 0 ? node.level : Math.min(l, node.level);
  }
  pureLevel.forEach((l, ci) => {
    if (l === -2) pureLevel[ci] = -1;
  });
  return { pureOrder, pureLevel, pureNodes: nodes, fastLoop: ordered !== nodes.length };
}

/** Test hook: the fast mode order of a circuit's pure parts, as its compiled netlist holds it */
export function fastOrderOf(comps: CircuitComponentInstance[], wires: CircuitWire[]): Pick<Topology, 'pureOrder' | 'pureLevel' | 'pureNodes' | 'fastLoop'> {
  const { pureOrder, pureLevel, pureNodes, fastLoop } = topologyOf(comps, wires);
  return { pureOrder, pureLevel, pureNodes, fastLoop };
}

const snap10 = (v: number) => Math.round(v / 10) * 10;

function wireKeyOf(w: CircuitWire): WireKey {
  return {
    id: w.id,
    hasStart: !!w.startPoint,
    sx: w.startPoint ? snap10(w.startPoint.x) : NaN,
    sy: w.startPoint ? snap10(w.startPoint.y) : NaN,
    hasEnd: !!w.endPoint,
    ex: w.endPoint ? snap10(w.endPoint.x) : NaN,
    ey: w.endPoint ? snap10(w.endPoint.y) : NaN,
    hasBranch: !!w.branchPoint,
    bx: w.branchPoint ? snap10(w.branchPoint.x) : NaN,
    by: w.branchPoint ? snap10(w.branchPoint.y) : NaN,
    from: w.fromPinId,
    to: w.toPinId,
  };
}

function sameWireKey(k: WireKey, w: CircuitWire): boolean {
  if (k.id !== w.id || k.from !== w.fromPinId || k.to !== w.toPinId) return false;
  if (k.hasStart !== !!w.startPoint || k.hasEnd !== !!w.endPoint || k.hasBranch !== !!w.branchPoint) return false;
  if (w.startPoint && (k.sx !== snap10(w.startPoint.x) || k.sy !== snap10(w.startPoint.y))) return false;
  if (w.endPoint && (k.ex !== snap10(w.endPoint.x) || k.ey !== snap10(w.endPoint.y))) return false;
  if (w.branchPoint && (k.bx !== snap10(w.branchPoint.x) || k.by !== snap10(w.branchPoint.y))) return false;
  return true;
}

/** Fast mode: the part is pure (PartDefinition.pureOf for this instance when the part has it, else pure) */
/**
 * The parts a change of the given source parts can reach: their outputs' nets, the parts reading those, their outputs'
 * nets in turn (through any part, with state or not). The ids of the sources are in it too. The canvas silences the
 * tone generators a fast clock reaches.
 */
export function partsReachedFrom(comps: CircuitComponentInstance[], wires: CircuitWire[], sources: Set<string>): Set<string> {
  const reached = new Set<string>();
  if (sources.size === 0) return reached;
  const { nets, threadMembers } = topologyOf(comps, wires);
  // The nets each part drives
  const drives: number[][] = comps.map(() => []);
  nets.forEach((net, ni) => {
    for (const ci of net.driverOwners) drives[ci].push(ni);
  });
  // A bit net reaches the nets its threads join (passive splitters drive no net)
  const netSeen = new Uint8Array(nets.length);
  const netsFrom = (start: number): number[] => {
    const out: number[] = [];
    const stack = [start];
    while (stack.length > 0) {
      const ni = stack.pop()!;
      if (netSeen[ni]) continue;
      netSeen[ni] = 1;
      out.push(ni);
      for (const t of nets[ni].threads ?? []) for (const [nj] of threadMembers[t]) if (!netSeen[nj]) stack.push(nj);
    }
    return out;
  };
  const seen = new Uint8Array(comps.length);
  const todo: number[] = [];
  comps.forEach((c, ci) => {
    if (sources.has(c.id)) {
      seen[ci] = 1;
      todo.push(ci);
    }
  });
  while (todo.length > 0) {
    const ci = todo.pop()!;
    reached.add(comps[ci].id);
    for (const start of drives[ci]) {
      for (const ni of netsFrom(start)) {
        for (const r of nets[ni].readerOwners) {
          if (seen[r]) continue;
          seen[r] = 1;
          todo.push(r);
        }
      }
    }
  }
  return reached;
}

export function isPurePart(c: CircuitComponentInstance): boolean {
  const part = getPart(c.type);
  if (!part) return false;
  return part.pureOf ? part.pureOf(c) : !!part.pure;
}

/**
 * Fast mode: the pure parts of the circuit form a loop. Compiled afresh, not through the cache: an IC's purity
 * (subcircuitIsPure) is worked out while the cache is searched.
 */
export function pureLoopIn(comps: CircuitComponentInstance[], wires: CircuitWire[]): boolean {
  return compileTopology(comps, wires).fastLoop;
}

/**
 * Fast mode, for an IC's pureDeps: per target pin (by id), the indices of the source pins whose signal reaches it
 * through wires and pure parts (a part with pureDeps passes an input on to the outputs that read it, another pure
 * part to all its outputs); a part that is not pure ends a path. Signals are those of levelPureParts: the nets, on a
 * bit net its threads. A pin the circuit does not have reaches every target and is reached by every source. Compiled
 * afresh, as pureLoopIn.
 */
export function pureReach(comps: CircuitComponentInstance[], wires: CircuitWire[], sources: string[], targets: string[]): number[][] {
  const t = compileTopology(comps, wires);
  const threadCount = t.threadMembers.length;
  const unitsOfNet = (ni: number) => (t.nets[ni].bitNet ? t.nets[ni].threads! : [threadCount + ni]);
  const netsOfUnit = (u: number) => (u >= threadCount ? [u - threadCount] : t.threadMembers[u].map(([ni]) => ni));
  const unitsOfPin = (id: string) => {
    const ni = t.netOfPin.get(id);
    return ni === undefined ? undefined : unitsOfNet(ni);
  };
  // First pin index of each part (inputs then outputs, as compileTopology numbers them)
  const base: number[] = [];
  let k = 0;
  for (const c of comps) {
    base.push(k);
    k += c.inputs.length + c.outputs.length;
  }
  // Per pure part: the outputs that read each input
  const readersOf = new Map<number, number[][]>();
  const outputsReading = (ci: number): number[][] => {
    let r = readersOf.get(ci);
    if (!r) {
      const c = comps[ci];
      const all = c.outputs.map((_, o) => o);
      const deps = getPart(c.type)?.pureDeps?.(c);
      // An output pureDeps leaves out reads every input
      r = c.inputs.map((_, i) => all.filter((o) => !deps?.[o] || deps[o].includes(i)));
      readersOf.set(ci, r);
    }
    return r;
  };
  const targetUnits = targets.map((id) => unitsOfPin(id));
  const reach: number[][] = targets.map(() => []);
  sources.forEach((id, s) => {
    const start = unitsOfPin(id);
    if (!start) {
      reach.forEach((r) => r.push(s));
      return;
    }
    const seen = new Set<number>(start);
    const queue = [...start];
    while (queue.length) {
      const u = queue.pop()!;
      for (const ni of netsOfUnit(u)) {
        for (const p of t.nets[ni].readers) {
          const ci = t.pinComp[p];
          const i = p - base[ci];
          if (!t.key.pure[ci] || i >= comps[ci].inputs.length) continue;
          for (const o of outputsReading(ci)[i]) {
            const ni2 = t.netOfPin.get(comps[ci].outputs[o].id);
            if (ni2 === undefined) continue;
            for (const u2 of unitsOfNet(ni2)) {
              if (seen.has(u2)) continue;
              seen.add(u2);
              queue.push(u2);
            }
          }
        }
      }
    }
    targetUnits.forEach((units, j) => {
      if (!units || units.some((u) => seen.has(u))) reach[j].push(s);
    });
  });
  return reach;
}

function topologyKeyOf(comps: CircuitComponentInstance[], wires: CircuitWire[]): TopologyKey {
  const key: TopologyKey = { compIds: [], types: [], pinCounts: [], pinIds: [], pinKinds: [], pinGeo: [], joinKeys: [], bitLinks: [], wires: wires.map(wireKeyOf), pure: [], deps: [] };
  for (const c of comps) {
    const pure = isPurePart(c);
    key.pure.push(pure);
    if (pure && getPart(c.type)?.pureOf) key.deps.push(getPart(c.type)!.pureDeps?.(c));
    key.compIds.push(c.id);
    key.types.push(c.type);
    key.pinCounts.push(c.inputs.length, c.outputs.length);
    for (const p of c.inputs) {
      key.pinIds.push(p.id);
      key.pinKinds.push(p.type);
      key.pinGeo.push(snap10(p.x), snap10(p.y), p.width ?? 1);
    }
    for (const p of c.outputs) {
      key.pinIds.push(p.id);
      key.pinKinds.push(p.type);
      key.pinGeo.push(snap10(p.x), snap10(p.y), p.width ?? 1);
    }
    const net = getPart(c.type)?.net;
    if (net?.joinKey) key.joinKeys.push(net.joinKey(c));
    if (net?.bitLinks) {
      const links = net.bitLinks(c);
      key.bitLinks.push(links.length);
      for (const l of links) key.bitLinks.push(...l);
    }
  }
  return key;
}

/** The circuit has the topology the key was taken from */
function topologyMatches(key: TopologyKey, comps: CircuitComponentInstance[], wires: CircuitWire[]): boolean {
  if (key.compIds.length !== comps.length || key.wires.length !== wires.length) return false;
  let p = 0;
  let j = 0;
  let b = 0;
  let d = 0;
  const samePin = (pin: CircuitPin) => {
    const ok =
      key.pinIds[p] === pin.id &&
      key.pinKinds[p] === pin.type &&
      key.pinGeo[3 * p] === snap10(pin.x) &&
      key.pinGeo[3 * p + 1] === snap10(pin.y) &&
      key.pinGeo[3 * p + 2] === (pin.width ?? 1);
    p++;
    return ok;
  };
  for (let ci = 0; ci < comps.length; ci++) {
    const c = comps[ci];
    if (key.compIds[ci] !== c.id || key.types[ci] !== c.type) return false;
    const pure = isPurePart(c);
    if (key.pure[ci] !== pure) return false;
    if (pure && getPart(c.type)?.pureOf && key.deps[d++] !== getPart(c.type)!.pureDeps?.(c)) return false;
    if (key.pinCounts[2 * ci] !== c.inputs.length || key.pinCounts[2 * ci + 1] !== c.outputs.length) return false;
    for (const pin of c.inputs) if (!samePin(pin)) return false;
    for (const pin of c.outputs) if (!samePin(pin)) return false;
    const net = getPart(c.type)?.net;
    if (net?.joinKey && key.joinKeys[j++] !== net.joinKey(c)) return false;
    if (net?.bitLinks) {
      const links = net.bitLinks(c);
      if (key.bitLinks[b++] !== links.length) return false;
      for (const l of links) for (const v of l) if (key.bitLinks[b++] !== v) return false;
    }
  }
  for (let i = 0; i < wires.length; i++) if (!sameWireKey(key.wires[i], wires[i])) return false;
  return true;
}

/** Compiled netlists of the last circuits run (the canvas's circuit and the inner circuits of its ICs), newest last */
const topologyCache: Topology[] = [];
const TOPOLOGY_CACHE_SIZE = 64;

/** The compiled netlist of the circuit: from the cache when its topology was compiled before */
/** The compiled netlist of a circuit (cached; the compiled kernel builds on it too) */
export function topologyOf(comps: CircuitComponentInstance[], wires: CircuitWire[]): Topology {
  for (let i = topologyCache.length - 1; i >= 0; i--) {
    const t = topologyCache[i];
    if (!topologyMatches(t.key, comps, wires)) continue;
    if (i !== topologyCache.length - 1) {
      topologyCache.splice(i, 1);
      topologyCache.push(t);
    }
    return t;
  }
  const t = compileTopology(comps, wires);
  topologyCache.push(t);
  if (topologyCache.length > TOPOLOGY_CACHE_SIZE) topologyCache.shift();
  return t;
}

function compileTopology(comps: CircuitComponentInstance[], newWires: CircuitWire[]): Topology {
  // Pins by index (part by part, inputs then outputs), with their part and output slot
  const pinAt: CircuitPin[] = [];
  const pinComp: number[] = [];
  const pinSlot: number[] = [];
  let slot = 0;
  comps.forEach((c, ci) => {
    c.inputs.forEach((p) => {
      pinAt.push(p);
      pinComp.push(ci);
      pinSlot.push(-1);
    });
    c.outputs.forEach((p) => {
      pinAt.push(p);
      pinComp.push(ci);
      pinSlot.push(slot++);
    });
  });

  // Helper map to quickly lookup pins (a pin id given twice is the last pin with it)
  const pinMap = new Map<string, number>();
  pinAt.forEach((p, k) => pinMap.set(p.id, k));

  // ---- Compile the netlist: pins on the same 10px grid point, wires and same-named tunnels form one net
  const parent = new Map<string, string>();
  function findRoot(pinId: string): string {
    if (!parent.has(pinId)) parent.set(pinId, pinId);
    let curr = pinId;
    while (curr !== parent.get(curr)) {
      const p = parent.get(curr)!;
      parent.set(curr, parent.get(p)!);
      curr = p;
    }
    return curr;
  }
  function unionPins(a: string, b: string) {
    const rootA = findRoot(a);
    const rootB = findRoot(b);
    if (rootA !== rootB) {
      parent.set(rootA, rootB);
    }
  }

  // Connect pins to their 10px snapped grid locations (coordinate connectivity)
  pinMap.forEach((k, pinId) => {
    const pin = pinAt[k];
    unionPins(pinId, `loc_${snap10(pin.x)}_${snap10(pin.y)}`);
  });

  // Connect pins and grid locations via wires
  newWires.forEach((w) => {
    if (w.startPoint && w.endPoint) {
      unionPins(`loc_${snap10(w.startPoint.x)}_${snap10(w.startPoint.y)}`, `loc_${snap10(w.endPoint.x)}_${snap10(w.endPoint.y)}`);
    } else {
      if (w.fromPinId && w.toPinId) {
        unionPins(w.fromPinId, w.toPinId);
      }
      if (w.branchPoint && w.toPinId) {
        unionPins(`loc_${snap10(w.branchPoint.x)}_${snap10(w.branchPoint.y)}`, w.toPinId);
      }
    }
  });

  // Connect parts with the same join key (tunnels with the same name) wirelessly into one electrical net
  const tunnelsByLabel = new Map<string, string[]>();
  comps.forEach((t) => {
    const lbl = getPart(t.type)?.net?.joinKey?.(t);
    if (lbl === undefined) return;
    if (!tunnelsByLabel.has(lbl)) tunnelsByLabel.set(lbl, []);
    const pins = [...t.inputs, ...t.outputs];
    for (let i = 1; i < pins.length; i++) unionPins(pins[0].id, pins[i].id);
    if (pins[0]) tunnelsByLabel.get(lbl)!.push(pins[0].id);
  });
  tunnelsByLabel.forEach((pinIds) => {
    for (let i = 1; i < pinIds.length; i++) {
      if (pinIds[0] && pinIds[i]) unionPins(pinIds[0], pinIds[i]);
    }
  });

  // Group pins and wires by root net
  const netPins = new Map<string, string[]>();
  pinMap.forEach((_, pinId) => {
    const root = findRoot(pinId);
    if (!netPins.has(root)) netPins.set(root, []);
    netPins.get(root)!.push(pinId);
  });
  const netWires = new Map<string, number[]>();
  newWires.forEach((w, wi) => {
    const key = w.startPoint ? `loc_${snap10(w.startPoint.x)}_${snap10(w.startPoint.y)}` : w.fromPinId || w.id;
    const root = findRoot(key);
    if (!netWires.has(root)) netWires.set(root, []);
    netWires.get(root)!.push(wi);
    if (!netPins.has(root)) netPins.set(root, []);
  });

  // Bit links between nets, [netA, bitA, netB, bitB] (parts with PartNet.bitLinks, e.g. splitters,
  // unite the threads of their ends); nets on a link, and every net wider than 1, are resolved bit by bit
  const bitLinks: [string, number, string, number][] = [];
  comps.forEach((c) => {
    const links = getPart(c.type)?.net?.bitLinks?.(c);
    if (!links) return;
    for (const [pinA, bitA, pinB, bitB] of links) bitLinks.push([findRoot(pinA), bitA, findRoot(pinB), bitB]);
  });
  const linkedNets = new Set<string>();
  bitLinks.forEach(([a, , b]) => {
    linkedNets.add(a);
    linkedNets.add(b);
  });

  const nets: CompiledNet[] = [];
  const netOfRoot = new Map<string, number>();
  const netOfPin = new Map<string, number>();
  netPins.forEach((pinIds, root) => {
    // Width of the net from the pins on it (bundle widths); tunnels, probes and pull resistors
    // take the width of the net they sit on. 0 = pins of different widths meet ("Incompatible widths")
    const widths = new Set<number>();
    const net: CompiledNet = { pinIds, wires: netWires.get(root) || [], readers: [], readerOwners: [], drivers: [], driverOwners: [], driverSlots: [], pulls: [], width: 1, bitNet: false };
    pinIds.forEach((pinId) => {
      const k = pinMap.get(pinId)!;
      const pin = pinAt[k];
      const ci = pinComp[k];
      const owner = comps[ci];
      const ownerNet = getPart(owner.type)?.net;
      if (!ownerNet?.widthFollower) {
        const w = pin.width ?? 1;
        // A splitter end with no bits mapped to it carries nothing (a width-0 end)
        if (w > 0) widths.add(w);
      }
      if (pin.type === 'input' || !!ownerNet?.readsNet) {
        net.readers.push(k);
        net.readerOwners.push(ci);
      }
      // A passive part (a tunnel, a splitter) never drives; a released one (a tri-state buffer) is checked per slice
      if (pin.type === 'output' && !ownerNet?.passive) {
        net.drivers.push(k);
        net.driverOwners.push(ci);
        net.driverSlots.push(pinSlot[k]);
      }
      // The pulls on the net (pull resistors, pins with a built-in pull-up); a pin pull reads the owner's
      // first pin with the id
      if (ownerNet?.pull || ownerNet?.pinPull) net.pulls.push(k);
      netOfPin.set(pinId, nets.length);
    });
    if (widths.size > 1) {
      net.width = 0;
      net.widthList = [...widths].sort((a, b) => a - b);
    } else {
      net.width = widths.size === 1 ? [...widths][0] : 1;
    }
    net.bitNet = net.width > 1 || (net.width === 1 && linkedNets.has(root));
    netOfRoot.set(root, nets.length);
    nets.push(net);
  });

  // Threads: each bit of a bit net is its own net (a wire thread), joined across the bit links
  const bitParent = new Map<string, string>();
  const bitFind = (k: string): string => {
    let r = k;
    while (bitParent.has(r) && bitParent.get(r) !== r) r = bitParent.get(r)!;
    if (r !== k) bitParent.set(k, r);
    return r;
  };
  bitLinks.forEach(([a, ba, b, bb]) => {
    // Links into a net of the wrong width (or past its width) are dropped, as invalid bundles are skipped
    // (a pin outside the circuit has no net and no width: its link is kept, as an unknown width never compares)
    const wa = netOfRoot.has(a) ? nets[netOfRoot.get(a)!].width : undefined;
    const wb = netOfRoot.has(b) ? nets[netOfRoot.get(b)!].width : undefined;
    if ((wa !== undefined && wa <= ba) || (wb !== undefined && wb <= bb)) return;
    const ra = bitFind(`${a}#${ba}`);
    const rb = bitFind(`${b}#${bb}`);
    if (ra !== rb) bitParent.set(ra, rb);
  });
  /** Members of each thread: [net, bit] */
  const threadMembers: [number, number][][] = [];
  const threadOfKey = new Map<string, number>();
  netPins.forEach((_, root) => {
    const ni = netOfRoot.get(root)!;
    const net = nets[ni];
    if (!net.bitNet) return;
    net.threads = [];
    for (let b = 0; b < net.width; b++) {
      const key = bitFind(`${root}#${b}`);
      let t = threadOfKey.get(key);
      if (t === undefined) {
        t = threadMembers.length;
        threadOfKey.set(key, t);
        threadMembers.push([]);
      }
      threadMembers[t].push([ni, b]);
      net.threads.push(t);
    }
  });

  const key = topologyKeyOf(comps, newWires);
  return { key, nets, netOfPin, threadMembers, pinComp, ...levelPureParts(comps, nets, threadMembers.length, key.pure) };
}

/**
 * `nest`: the engine of an IC's inner circuit in a timed run, sharing the run's queue; portDrivers are the inner parts
 * that drive its input ports
 */
/** What an evaluation's context reads from its engine (createSliceEngine) */
interface RunView {
  readsRun: Uint8Array;
  tick(): { tick: number; run: number };
  readParts(): CircuitComponentInstance[];
  isConnected(pinId: string): boolean;
}

/**
 * The context of one part evaluation. What depends on more than the part's pins and state (the tick, run number, wall
 * clock, other parts) is read through getters, which mark the part for every warm start (warmRestart). A class, so
 * the getters sit on one prototype: getters on an object literal made per evaluation slow every evaluation down.
 */
class EvalContext implements SimContext {
  raw: SignalValue[];
  // Fields, not methods: parts take them out of the context (const { readBits } = ctx)
  readonly isConnected: (pinId: string) => boolean;
  readonly readBits: (index: number, width: number) => SignalValue[];
  readonly setOut: SimContext['setOut'];
  readonly setBitsOut: SimContext['setBitsOut'];
  private readonly ci: number;
  private readonly view: RunView;
  constructor(comp: CircuitComponentInstance, ci: number, setOut: SimContext['setOut'], setBitsOut: SimContext['setBitsOut'], view: RunView) {
    this.ci = ci;
    this.view = view;
    this.setOut = setOut;
    this.setBitsOut = setBitsOut;
    this.raw = comp.inputs.map((p) => p.value);
    this.isConnected = view.isConnected;
    this.readBits = (index, width) => readBits(comp.inputs[index], width);
  }
  get tick(): number {
    this.view.readsRun[this.ci] = 1;
    return this.view.tick().tick;
  }
  get run(): number {
    this.view.readsRun[this.ci] = 1;
    return this.view.tick().run;
  }
  get now(): number {
    this.view.readsRun[this.ci] = 1;
    return wallClockNow();
  }
  /** It may write the other parts' state too: no warm start for this engine */
  get components(): readonly CircuitComponentInstance[] {
    return this.view.readParts();
  }
}

function createSliceEngine(
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  timed = false,
  nest?: { queue: TimedQueue; depth: number; portDrivers: number[]; keys: Set<string> },
  options?: SimulationOptions,
): EngineNode {
  // The run's own copy: the caller's parts and wires are not changed (nor their memory pages: a top-level engine starts
  // a new owner, so its parts copy a page before they first write it)
  if (!nest) releasePages();
  const comps: CircuitComponentInstance[] = components.map((c) => ({
    ...c,
    inputs: c.inputs.map((p) => ({ ...p })),
    outputs: c.outputs.map((p) => ({ ...p })),
    state: { ...c.state },
  }));
  const newWires: CircuitWire[] = wires.map((w) => ({ ...w }));
  const count = comps.length;
  const parts = comps.map((c) => getPart(c.type));
  // Every output pin of the run has a slot: part i's outputs start at outBase[i]
  const outBase = new Int32Array(count + 1);
  for (let i = 0; i < count; i++) outBase[i + 1] = outBase[i] + comps[i].outputs.length;
  // The run's pins in the compiled netlist's order (part by part, inputs then outputs), and its output slots
  const pinAt: CircuitPin[] = [];
  const slotPins: CircuitPin[] = [];
  comps.forEach((c) => {
    c.inputs.forEach((p) => pinAt.push(p));
    c.outputs.forEach((p) => {
      pinAt.push(p);
      slotPins.push(p);
    });
  });

  // The compiled netlist, bound to the run's parts and wires (each run has its own nets: they hold its values)
  const topology = topologyOf(components, wires);
  const { netOfPin, threadMembers, pureOrder, pureLevel } = topology;
  // Fast mode (the top-level circuit only), or unit delay in its place when pure parts form a loop
  const fastWanted = !timed && !nest && options?.timing === 'fast';
  const fast = fastWanted && !topology.fastLoop;
  const nets: SimNet[] = topology.nets.map((n) => ({
    pinIds: n.pinIds,
    wires: n.wires.map((wi) => newWires[wi]),
    readers: n.readers.map((k) => pinAt[k]),
    readerOwners: n.readerOwners,
    drivers: n.drivers.map((k) => pinAt[k]),
    driverOwners: n.driverOwners.map((ci) => comps[ci]),
    driverSlots: n.driverSlots,
    driverReleased: n.driverOwners.map((ci) => parts[ci]?.net?.released),
    pulls: n.pulls.map((k) => pinAt[k]),
    pullOwners: n.pulls.map((k) => topology.pinComp[k]),
    width: n.width,
    widthList: n.widthList,
    bitNet: n.bitNet,
    threads: n.threads,
  }));
  const threadValue: SignalValue[] = new Array(threadMembers.length);
  const threadConflict: boolean[] = new Array(threadMembers.length);

  // Helper to determine if a pin is electrically connected to a wire or other pin
  const isPinConnected = (pinId: string): boolean => {
    const ni = netOfPin.get(pinId);
    if (ni === undefined) return false;
    const net = nets[ni];
    return net.wires.length > 0 || net.pinIds.length > 1;
  };

  // The pulls on a net (pull resistors, pins with a built-in pull-up)
  const netPulls = (net: SimNet, pulls: Set<SignalValue> = new Set()): Set<SignalValue> => {
    for (let i = 0; i < net.pulls.length; i++) {
      const ci = net.pullOwners[i];
      const owner = comps[ci];
      const partNet = parts[ci]?.net;
      const ownPull = partNet?.pull?.(owner);
      if (ownPull !== undefined && ownPull !== null) pulls.add(ownPull);
      // A pin of its own that pulls (a TTL pin with a built-in pull-up, the 7447's BI'/RBO')
      const pinPull = partNet?.pinPull;
      if (pinPull) {
        const id = net.pulls[i].id;
        const pin = [...owner.inputs, ...owner.outputs].find((q) => q.id === id);
        const level = pin && pinPull(owner, pin);
        if (level !== undefined) pulls.add(level);
      }
    }
    return pulls;
  };
  // The values a net's active drivers put on it (a released tri-state buffer does not drive)
  // Timed mode: the value and bits each output slot drives on its net now (the pin itself holds what its part last
  // computed, which reaches the net after the part's delay), and what was last scheduled for it
  const drivenVal: SignalValue[] = slotPins.map((p) => p.value);
  const drivenBits: (SignalValue[] | undefined)[] = slotPins.map((p) => p.bits);
  const driverValues = (net: SimNet, bit: number, into: SignalValue[]) => {
    for (let k = 0; k < net.drivers.length; k++) {
      if (net.driverReleased[k]?.(net.driverOwners[k])) continue;
      if (timed) {
        const j = net.driverSlots[k];
        into.push(bit < 0 ? drivenVal[j] : (drivenBits[j]?.[bit] ?? drivenVal[j]));
        continue;
      }
      const pin = net.drivers[k];
      into.push(bit < 0 ? pin.value : (pin.bits?.[bit] ?? pin.value));
    }
  };

  // ---- Timed mode: the event queue. An event puts a value (and bits) on an output slot at a time; the times wait in
  // a min-heap, the events of one time in their bucket in the order they were made (serial order)
  const q: TimedQueue = nest?.queue ?? newQueue(options);
  // Each output's delay, fixed for the run: the part's own (comp.state.delay), else its definition's, else 1 time
  // unit; below 1 counts as 1
  const slotDelay = new Int32Array(slotPins.length).fill(1);
  const setDelays = () => {
    if (!timed) return;
    for (let ci = 0; ci < count; ci++) {
      const comp = comps[ci];
      const own = validDelay(comp.state.delay);
      for (let idx = 0; idx < comp.outputs.length; idx++) {
        slotDelay[outBase[ci] + idx] = own ?? validDelay(parts[ci]?.delay?.(comp, idx)) ?? 1;
      }
    }
    // An IC's input port reaches the inner net 1 time unit after the outside one changed (the inner Pin's delay)
    for (const ci of nest?.portDrivers ?? []) {
      if (ci >= 0 && ci < count) slotDelay.fill(1, outBase[ci], outBase[ci + 1]);
    }
  };
  // The last value scheduled for each slot: a part that computes it again makes no new event. A slot's delay does
  // not change within a run, so its events arrive in the order they were made and this is what the slot will drive
  // once they have arrived (the event is made anyway, and it changes nothing when it arrives).
  // With noise a slot's delay varies by one step, so two of its events can arrive out of order: every change then
  // makes its event.
  // The output slots that drive a net (not a passive part's, which reads its net)
  const drivesNet = new Uint8Array(slotPins.length);
  if (timed && !nest && options?.onSlice) for (const net of nets) for (const j of net.driverSlots) drivesNet[j] = 1;
  const schedVal: SignalValue[] = [...drivenVal];
  const schedBits: (SignalValue[] | undefined)[] = [...drivenBits];
  const schedule = (ci: number, idx: number) => {
    const j = outBase[ci] + idx;
    const pin = slotPins[j];
    if (q.shift === 0 && schedVal[j] === pin.value && sameBits(schedBits[j], pin.bits)) return;
    schedVal[j] = pin.value;
    schedBits[j] = pin.bits;
    // A multiplication, not a shift: a large delay scaled by the noise would overflow 32-bit shift arithmetic
    let t = q.now + slotDelay[j] * (1 << q.shift);
    // an IC passing its outputs out gets no noise
    if (q.shift > 0 && !parts[ci]?.inner) {
      if (q.noiseCount > 0) q.noiseCount--;
      else {
        t++;
        q.noiseCount = q.noiseNext();
      }
    }
    let bucket = q.buckets.get(t);
    if (!bucket) {
      bucket = [];
      q.buckets.set(t, bucket);
      pushTime(q.heap, t);
    }
    bucket.push({ apply: applyEvent, slot: j, value: pin.value, bits: pin.bits });
  };

  // ---- Run state: what changed since the last slice
  // Nets whose drivers changed: they are resolved again in the next slice (all of them in the first), and their list
  const netDirty = new Uint8Array(nets.length);
  let dirtyNets: number[] = [];
  // Parts to evaluate in the coming slice: their inputs changed, or their last evaluation changed their state
  let evalNow = new Uint8Array(count);
  let evalNext = new Uint8Array(count);
  const volatile = parts.map((p) => !!p?.volatile && !!p.simulate);
  // Parts that read the tick, the run number, the wall clock or the other parts in an evaluation: a warm start
  // evaluates them again (kept for the engine's life)
  const readsRun = new Uint8Array(count);
  // A part read the other parts (and may have written their state): every start of this engine is a full one
  let readsParts = false;
  // What an evaluation's context reads besides the part's pins (EvalContext)
  const runView: RunView = {
    readsRun,
    tick: () => simTick,
    readParts: () => {
      readsParts = true;
      return comps;
    },
    isConnected: isPinConnected,
  };
  // The last run ended settled (finish without a cut-off): only then can the next one start warm
  let settledRun = false;
  // Parts whose state decides how their pins take part in the net (released, pulls): a state change dirties their nets
  const netStateful = parts.map((p) => !!(p?.net?.released || p?.net?.pull || p?.net?.pinPull));
  const driveParts: number[] = [];
  parts.forEach((p, i) => {
    if (p?.drive) driveParts.push(i);
  });
  const markPinNet = (pinId: string) => {
    const ni = netOfPin.get(pinId);
    if (ni !== undefined && !netDirty[ni]) {
      netDirty[ni] = 1;
      dirtyNets.push(ni);
    }
  };
  // Timed: a state change dirtied nets in the evaluation phase; they are resolved in the next slice
  let netsPending = false;
  const markPartNets = (comp: CircuitComponentInstance) => {
    comp.inputs.forEach((p) => markPinNet(p.id));
    comp.outputs.forEach((p) => markPinNet(p.id));
    netsPending = true;
  };

  let changed = false;
  // Output setters of a part (a source part's drive and every part's simulate follow the same rules). Unit delay: the
  // new value is on the net in the next slice. Timed: it is scheduled to reach the net after the part's delay.
  const outputSetters = (comp: CircuitComponentInstance, ci: number) => {
    const setOut = (idx: number, val: SignalValue) => {
      const out = comp.outputs[idx];
      if (out && out.value !== val) {
        out.value = val;
        if (timed) {
          schedule(ci, idx);
          return;
        }
        changed = true;
        markPinNet(out.id);
      }
    };
    // A multi-bit output takes its bits (a 1-bit one just its value)
    const setBitsOut = (idx: number, bits: SignalValue[]) => {
      const out = comp.outputs[idx];
      if (!out) return;
      if (bits.length === 1) {
        setOut(idx, bits[0]);
        return;
      }
      if (!sameBits(out.bits, bits)) {
        out.bits = bits;
        out.value = summarizeBits(bits);
        if (timed) {
          schedule(ci, idx);
          return;
        }
        changed = true;
        markPinNet(out.id);
      }
    };
    return { setOut, setBitsOut };
  };

  // Write a net's resolved value to its wires and to the pins reading it (inputs and passive tunnel pins); the parts
  // whose pins changed are evaluated in this slice
  const assignNet = (net: SimNet, value: SignalValue, bits: SignalValue[] | undefined, hasConflict: boolean, widthError: boolean, changedWires?: Set<CircuitWire>) => {
    net.value = value;
    net.bits = bits;
    net.wires.forEach((w) => {
      let valueChanged = false;
      if (w.hasConflict !== hasConflict) {
        w.hasConflict = hasConflict;
        changed = true;
      }
      if (w.value !== value) {
        w.value = value;
        changed = true;
        valueChanged = true;
      }
      if (!sameBits(w.bits, bits)) {
        w.bits = bits;
        w.width = bits ? bits.length : undefined;
        changed = true;
        valueChanged = true;
      }
      if (!!w.widthError !== widthError) {
        w.widthError = widthError || undefined;
        changed = true;
      }
      const widthList = widthError ? net.widthList : undefined;
      if (String(w.widthList ?? '') !== String(widthList ?? '')) {
        w.widthList = widthList;
        changed = true;
      }
      if (valueChanged && changedWires) changedWires.add(w);
    });
    net.readers.forEach((pin, k) => {
      let pinChanged = false;
      if (pin.value !== value) {
        pin.value = value;
        pinChanged = true;
      }
      // A wide pin on a net of the wrong width reads all bits x
      const pinBits = bits ?? (widthError && (pin.width ?? 1) > 1 ? new Array<SignalValue>(pin.width!).fill('X') : undefined);
      if (!sameBits(pin.bits, pinBits)) {
        pin.bits = pinBits;
        pinChanged = true;
      }
      if (pinChanged) {
        changed = true;
        evalNow[net.readerOwners[k]] = 1;
      }
    });
  };

  // Resolve the nets whose drivers changed (in any order: a net's value depends only on its drivers and pulls)
  const threadSeen = new Uint8Array(threadMembers.length);
  const netSeen = new Uint8Array(nets.length);
  const resolveNets = (changedWires?: Set<CircuitWire>) => {
    if (dirtyNets.length === 0) return;
    const list = dirtyNets;
    dirtyNets = [];
    const dirtyThreads: number[] = [];
    for (const ni of list) {
      netDirty[ni] = 0;
      const net = nets[ni];
      if (net.width === 0) {
        assignNet(net, 'X', undefined, false, true, changedWires);
        continue;
      }
      if (net.bitNet) {
        net.threads!.forEach((t) => {
          if (threadSeen[t]) return;
          threadSeen[t] = 1;
          dirtyThreads.push(t);
        });
        continue;
      }
      const driverVals: SignalValue[] = [];
      driverValues(net, -1, driverVals);
      // Value model: floating and unknown drivers don't count (x combined with 1 is 1),
      // an undriven net floats (Z) or stays unknown (X), and differing driven values short each other out (E)
      assignNet(net, applyPulls(resolveDrivers(driverVals), netPulls(net)), undefined, isConflict(driverVals), false, changedWires);
    }
    if (dirtyThreads.length === 0) return;
    // Multi-bit and linked nets: a thread's value comes from the drivers of every net it runs through
    const toAssign: number[] = [];
    dirtyThreads.forEach((t) => {
      threadSeen[t] = 0;
      const driverVals: SignalValue[] = [];
      const pulls = new Set<SignalValue>();
      threadMembers[t].forEach(([ni, b]) => {
        driverValues(nets[ni], b, driverVals);
        netPulls(nets[ni], pulls);
        if (!netSeen[ni]) {
          netSeen[ni] = 1;
          toAssign.push(ni);
        }
      });
      threadValue[t] = applyPulls(resolveDrivers(driverVals), pulls);
      threadConflict[t] = isConflict(driverVals);
    });
    toAssign.forEach((ni) => {
      netSeen[ni] = 0;
      const net = nets[ni];
      const bits: SignalValue[] = [];
      let conflict = false;
      net.threads!.forEach((t) => {
        bits.push(threadValue[t]);
        conflict = conflict || threadConflict[t];
      });
      if (net.width === 1) assignNet(net, bits[0], undefined, conflict, false, changedWires);
      else assignNet(net, summarizeBits(bits), bits, conflict, false, changedWires);
    });
  };

  // Timed mode: an event of this engine arrives; the net its slot drives is resolved again
  function applyEvent(slot: number, value: SignalValue, bits: SignalValue[] | undefined) {
    if (drivenVal[slot] === value && sameBits(drivenBits[slot], bits)) return;
    drivenVal[slot] = value;
    drivenBits[slot] = bits;
    changed = true;
    markPinNet(slotPins[slot].id);
  }

  // Timed mode: the inner circuits of the parts that have one (custom ICs), each run by its own engine on the shared
  // queue; the part passes its input bits in and the inner output nets out
  interface InnerRun {
    inner: InnerCircuit;
    engine: EngineNode;
    /** The input bits last passed in */
    lastIn: SignalValue[][];
  }
  const inners: (InnerRun | undefined)[] = new Array(count);
  // Parts whose inner circuit is one of the circuits they sit in (an IC that holds itself, which would open without
  // end), or that sit too deep: not evaluated in the run
  const innerBlocked = new Uint8Array(count);
  const depth = nest?.depth ?? 0;
  const keys = nest?.keys ?? new Set<string>();
  // Opened for every run (their engines share the run's queue)
  const openInners = () => {
    inners.fill(undefined);
    innerBlocked.fill(0);
    if (!timed) return;
    for (let ci = 0; ci < count; ci++) {
      const hook = parts[ci]?.inner;
      if (!hook) continue;
      const key = hook.key(comps[ci]);
      if (depth >= MAX_INNER_DEPTH || (key !== undefined && keys.has(key))) {
        innerBlocked[ci] = 1;
        continue;
      }
      const inner = hook.open(comps[ci]);
      if (!inner) continue;
      const innerKeys = key === undefined ? keys : new Set(keys).add(key);
      const engine = createSliceEngine(inner.components, inner.wires, true, { queue: q, depth: depth + 1, portDrivers: inner.inputs, keys: innerKeys });
      inners[ci] = { inner, engine, lastIn: inner.inputBits };
      // Set again when the run ends
      delete comps[ci].state.oscillating;
    }
  };

  // The tick of the current slice (a slice outside simulateCircuit, the manual single step, has the same run number
  // for every slice of one tick)
  let simTick = { tick: 0, run: 0 };
  let loggedChange = false;

  const begin = () => {
    changed = false;
    netsPending = false;
    const clockTick = tickFrozen ? 0 : clockTickOf(comps);
    simTick = tickFrozen ?? { tick: clockTick, run: -1 - clockTick };
  };

  const phaseIn = (changedWires?: Set<CircuitWire>) => {
    // Phase 1: source parts (switch, vcc, gnd, clock) drive their outputs, before the nets carry values
    for (const ci of driveParts) {
      const comp = comps[ci];
      const before = { ...comp.state };
      const writes = pageWriteCount();
      parts[ci]!.drive!(comp, { ...outputSetters(comp, ci), tick: simTick.tick, now: wallClockNow() });
      if (stateChanged(before, comp.state, writes)) {
        evalNow[ci] = 1;
        if (netStateful[ci]) markPartNets(comp);
      }
    }

    // Phase 2: the nets whose drivers changed carry their values to the pins on them (bus contention included)
    resolveNets(changedWires);
  };

  // Timed: a part with an inner circuit passes its changed input bits in and the inner output nets out, each after
  // 1 time unit (its own delay for the outputs, 1 unless set)
  const evaluateInner = (ci: number, run: InnerRun) => {
    const comp = comps[ci];
    const { setBitsOut } = outputSetters(comp, ci);
    run.inner.readInputs(comp).forEach((bits, k) => {
      if (sameBits(run.lastIn[k], bits)) return;
      run.lastIn[k] = bits;
      run.engine.drivePort(run.inner.inputs[k] ?? -1, bits);
    });
    run.inner.outputs.forEach((port, o) => setBitsOut(o, run.engine.readPort(port)));
  };

  const phaseEval = () => {
    // Phase 3: the parts whose inputs or state changed compute their outputs; they reach the nets in the next slice
    // (timed: after their delay)
    const evaluate = evalNow;
    evalNow = evalNext;
    evalNow.fill(0);
    evalNext = evaluate;
    for (let ci = 0; ci < count; ci++) {
      if ((!evaluate[ci] && !volatile[ci]) || innerBlocked[ci]) continue;
      const run = inners[ci];
      if (run) {
        evaluateInner(ci, run);
        continue;
      }
      evaluatePart(ci);
    }
  };

  // A part computes its outputs from its input pins
  const evaluatePart = (ci: number) => {
    const simulate = parts[ci]?.simulate;
    if (!simulate) return;
    const comp = comps[ci];
    const before = { ...comp.state };
    const writes = pageWriteCount();
    const { setOut, setBitsOut } = outputSetters(comp, ci);
    simulate(comp, new EvalContext(comp, ci, setOut, setBitsOut, runView));
    // A part whose evaluation changed its state may change again with the same inputs: evaluate it once more
    if (stateChanged(before, comp.state, writes)) {
      evalNow[ci] = 1;
      if (netStateful[ci]) markPartNets(comp);
      q.reevaluate = true;
    }
  };

  // Fast mode: the pure parts with changed inputs are evaluated in level order, each output reaching its net at once,
  // so every pure part reads its inputs settled (a part with nodes on several levels is evaluated at a later node
  // again only if an input changed since its last evaluation, which the nets mark). A part whose state decides its pins' part in a net (a pull, a
  // released buffer) resolves its input nets again too, which can change a net an earlier part reads (through a pull):
  // the order is passed again while a pure part is left marked, at most pureOrder.length times (a mark left after
  // that waits for the next wave).
  const settlePure = (changedWires?: Set<CircuitWire>) => {
    for (let pass = 0; pass < pureOrder.length; pass++) {
      for (const ci of pureOrder) {
        if (!evalNow[ci]) continue;
        evaluatePart(ci);
        // A pure part gives the same outputs and state again on the same inputs: no evaluation of it is left to do
        evalNow[ci] = 0;
        resolveNets(changedWires);
      }
      if (!pureOrder.some((ci) => evalNow[ci])) return;
    }
  };
  // Fast mode, after the nets took the wave's inputs. First the pure parts settle: what changed since the last wave
  // (the outputs it left, what the source parts drive now: a clock, through gates too) reaches every part before it
  // samples, as a clock tree without skew. Then the parts that are not pure and whose inputs or state changed are
  // evaluated together on the settled nets, and their outputs reach the nets after all of them, to settle in the next
  // wave.
  const phaseFast = (changedWires?: Set<CircuitWire>) => {
    settlePure(changedWires);
    const evaluate = evalNow;
    evalNow = evalNext;
    evalNow.fill(0);
    evalNext = evaluate;
    for (let ci = 0; ci < count; ci++) {
      if (pureLevel[ci] >= 0) {
        // (settled above: no pure part is left marked; a mark would wait for the next wave, not be lost)
        if (evaluate[ci]) evalNow[ci] = 1;
      } else if (evaluate[ci] || volatile[ci]) evaluatePart(ci);
    }
    resolveNets(changedWires);
  };

  // Timed: the inner part bound to an input port takes the port's bits (its icInput) and drives them now, so they
  // reach the inner net after the port's delay
  const drivePort = (ci: number, bits: SignalValue[]) => {
    const part = parts[ci];
    if (!part?.icInput) return;
    const comp = comps[ci];
    const before = { ...comp.state };
    const writes = pageWriteCount();
    // icInput writes the output pin as well; the drive below sets it again and schedules the change
    const pins = comp.outputs.map((p) => ({ value: p.value, bits: p.bits }));
    part.icInput(comp, bits);
    comp.outputs.forEach((p, i) => {
      p.value = pins[i].value;
      p.bits = pins[i].bits;
    });
    part.drive?.(comp, { ...outputSetters(comp, ci), tick: simTick.tick, now: wallClockNow() });
    if (stateChanged(before, comp.state, writes)) {
      evalNow[ci] = 1;
      if (netStateful[ci]) markPartNets(comp);
    }
  };

  // The bits an output port reads: a 1-bit port its pin's net value, a wide one its bits (an inner net without bits is
  // undriven, x like an undriven output pin), as evaluateSubcircuitStateful reads them
  const readPort = (port: InnerPortReader): SignalValue[] => {
    const comp = port.comp >= 0 ? comps[port.comp] : undefined;
    const pin = comp && (port.input ? comp.inputs[port.pin] : comp.outputs[port.pin]);
    const ni = pin ? netOfPin.get(pin.id) : undefined;
    const net = ni !== undefined ? nets[ni] : undefined;
    const value = net && net.value !== undefined ? net.value : pin?.value;
    const bits = net && net.value !== undefined ? net.bits : pin?.bits;
    if (port.width === 1) return [value ?? 0];
    return bits && bits.length === port.width ? [...bits] : new Array<SignalValue>(port.width).fill('X');
  };

  const innerLog = new Set<CircuitWire>();
  let tree: EngineNode[] = [];

  // Timed: the run's hook on its slices (the run's own circuit only, not the engines of its ICs)
  const onSlice = timed && !nest ? options?.onSlice : undefined;
  // The parts as they stand in the slice: an output that drives a net shows the value it drives now, not the one its
  // part computed last (that one is still on its way)
  const snapshot = (keep?: (comp: CircuitComponentInstance) => boolean): CircuitComponentInstance[] => {
    // The snapshot shares the run's memory pages: later writes in the run copy them again
    releasePages();
    const out: CircuitComponentInstance[] = [];
    comps.forEach((c, ci) => {
      if (keep && !keep(c)) return;
      out.push({
        ...c,
        inputs: c.inputs.map((p) => ({ ...p })),
        outputs: c.outputs.map((p, idx) => {
          const j = outBase[ci] + idx;
          return drivesNet[j] ? { ...p, value: drivenVal[j], bits: drivenBits[j] } : { ...p };
        }),
        state: { ...c.state },
      });
    });
    return out;
  };

  const slice = (changedWires?: Set<CircuitWire>): boolean => {
    if (fast) {
      begin();
      phaseIn(changedWires);
      phaseFast(changedWires);
      return changed;
    }
    for (const e of tree) e.begin();

    // Timed: move to the next time with work (the first slice is time 0, where every net and part starts dirty),
    // and apply its events
    if (timed) {
      if (q.started) {
        const next = q.heap.length > 0 ? q.heap[0] : Infinity;
        const again = q.now + (1 << q.shift);
        q.now = q.reevaluate && again < next ? again : next;
        if (q.now === Infinity) return false;
        if (q.now === next) popTime(q.heap);
      }
      q.started = true;
      q.reevaluate = false;
      const bucket = q.buckets.get(q.now);
      if (bucket) {
        q.buckets.delete(q.now);
        for (const ev of bucket) ev.apply(ev.slot, ev.value, ev.bits);
      }
    }

    // The inner circuits' wires do not count as the run's oscillating wires: a change marks their IC
    for (const e of tree) {
      if (e === node || !changedWires) e.phaseIn(e === node ? changedWires : undefined);
      else {
        innerLog.clear();
        e.phaseIn(innerLog);
        if (innerLog.size > 0) e.markLogged();
      }
    }
    for (const e of tree) e.phaseEval();
    if (!timed) return changed;
    if (onSlice) onSlice(q.now / (1 << q.shift), snapshot);
    // Timed: the run goes on while events wait; parts to evaluate again (a changed state) keep it going only while
    // something still changes (or nets wait to be resolved), as a unit-delay run ends on a slice that changes nothing
    return q.heap.length > 0 || (q.reevaluate && tree.some((e) => e.busy()));
  };

  // Timed: the run's events die with it, so a run cut off by its limit leaves each output pin with the value its net
  // actually carries (the next run evaluates every part again at time 0 and schedules what is still on its way)
  const finish = (cutOff = false) => {
    settledRun = !cutOff;
    if (!timed) return;
    // Only the outputs that drive a net: a passive part's output (a tunnel) reads its net instead
    for (const net of nets) {
      for (const j of net.driverSlots) {
        slotPins[j].value = drivenVal[j];
        slotPins[j].bits = drivenBits[j];
      }
    }
    inners.forEach((run, ci) => {
      if (!run) return;
      run.engine.finish(cutOff);
      parts[ci]!.inner!.close(comps[ci], { components: run.engine.components, wires: run.engine.wires }, cutOff && run.engine.logged());
    });
  };

  const node: EngineNode = {
    components: comps,
    wires: newWires,
    slice,
    finish,
    time: () => q.now / (1 << q.shift),
    fastFallback: fastWanted && topology.fastLoop,
    tree,
    begin,
    phaseIn,
    phaseEval,
    busy: () => changed || netsPending,
    logged: () => loggedChange || inners.some((run) => !!run && run.engine.logged()),
    markLogged: () => {
      loggedChange = true;
    },
    drivePort,
    readPort,
    restart: () => {
      // A new owner of the memory pages, as a new engine starts
      releasePages();
      Object.assign(q, newQueue(options));
      startRun();
    },
    warmRestart: (touched) => {
      // Not after a run cut off by its limit, nor while an IC oscillates inside: the run would go on from a wave that
      // had not settled (a full start resolves every net and evaluates every part afresh)
      if (timed || nest || readsParts || !settledRun || comps.some((c) => c.state.oscillating)) return false;
      settledRun = false;
      releasePages();
      Object.assign(q, newQueue(options));
      // Left pending by the last run: dirtyNets, netDirty and evalNow stay as they are
      for (const ci of touched) {
        if (ci < 0 || ci >= count) continue;
        evalNow[ci] = 1;
        markPartNets(comps[ci]);
      }
      for (let ci = 0; ci < count; ci++) if (readsRun[ci]) evalNow[ci] = 1;
      changed = false;
      netsPending = false;
      loggedChange = false;
      simTick = { tick: 0, run: 0 };
      return true;
    },
  };
  // The start of a run, as on a new engine: each output drives what its pin holds, the first slice resolves every net
  // and evaluates every part, and the inner circuits open again (their engines are new)
  function startRun() {
    setDelays();
    for (let j = 0; j < slotPins.length; j++) {
      drivenVal[j] = schedVal[j] = slotPins[j].value;
      drivenBits[j] = schedBits[j] = slotPins[j].bits;
    }
    netDirty.fill(1);
    dirtyNets = nets.map((_, ni) => ni);
    evalNow.fill(1);
    evalNext.fill(0);
    changed = false;
    netsPending = false;
    loggedChange = false;
    settledRun = false;
    simTick = { tick: 0, run: 0 };
    openInners();
    tree = [node];
    inners.forEach((run) => {
      if (run) tree.push(...run.engine.tree);
    });
    node.tree = tree;
  }
  startRun();
  return node;
}

export function simulateCircuitStep(
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  options?: SimulationOptions
): {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  hasChanged: boolean;
  /** Fast mode on a circuit with a loop of pure parts: the step was a unit delay step */
  fastFallback?: boolean;
} {
  // One step is the first slice of a run (fast mode: its first wave): every net is resolved and every part evaluated
  const engine = createSliceEngine(components, wires, options?.timing === 'timed', undefined, options);
  const hasChanged = engine.slice();
  engine.finish();
  // The step's parts leave the engine: their memory pages are shared again
  releasePages();
  return { components: engine.components, wires: engine.wires, hasChanged, ...(engine.fastFallback ? { fastFallback: true } : {}) };
}

/**
 * Run simulation to convergence or up to maxIterations
 */
export function simulateCircuit(
  components: CircuitComponentInstance[],
  wires: CircuitWire[],
  maxIterations?: number,
  options?: SimulationOptions
): {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
  oscillating?: boolean;
  oscillatingWireIds?: string[];
  oscillatingCompIds?: string[];
  /** Timed runs: the time the run ended at (its last slice), in time units */
  time?: number;
  /** Fast mode on a circuit with a loop of pure parts: the run was a unit delay run */
  fastFallback?: boolean;
  /** Fast mode, no loop: the compiled kernel lacks a part of the circuit, so the run was on the engine */
  onEngine?: boolean;
} {
  const timed = options?.timing === 'timed';
  // Timed: a run may take the default limit of time slices.
  // Unit delay: each slice moves signals through one level of logic, and an acyclic path cannot be longer than
  // the number of parts, so that many slices always settle it. Only feedback that keeps
  // oscillating (e.g. NAND(clock, q) after a clock edge) runs into the limit. Fast mode takes the same limit in waves:
  // a wave after the first goes on only through a part that is not pure, which has a slice of its own in unit delay.
  if (maxIterations === undefined) maxIterations = runLimitOf(components, options);
  const limit = maxIterations;
  // Fast mode at the top level runs on the compiled kernel when it has every part of the circuit (v2.0 A-1)
  const onKernel = kernelRuns && options?.timing === 'fast' && rtcFrozen === null && tickFrozen === null;
  return frozenRun(components, () => {
    if (limit <= 0) return { components, wires };
    const kernel = onKernel ? kernelSimulate(components, wires, limit) : undefined;
    if (kernel) return kernel;
    return noteOnEngine(runEngine(createSliceEngine(components, wires, timed, undefined, options), limit, timed, false), onKernel);
  });
}

// The compiled kernel for fast mode (v2.0 A-1); off: fast mode always runs on the engine (tests, measurements)
let kernelRuns = true;
export function setKernelRuns(on: boolean): void {
  kernelRuns = on;
}

/** A fast run the kernel could have taken but the engine ran (not a loop: that is fastFallback) says so */
function noteOnEngine(result: RunResult, kernelTried: boolean): RunResult {
  return kernelTried && !result.fastFallback ? { ...result, onEngine: true } : result;
}

/** The slices a run may take (simulateCircuit's default) */
function runLimitOf(components: CircuitComponentInstance[], options?: SimulationOptions): number {
  return options?.timing === 'timed' ? TIMED_SIM_LIMIT : components.length + 10;
}

/** A top-level run: the real-time clocks, the tick and the run number hold still while it goes */
function frozenRun<T>(components: CircuitComponentInstance[], run: () => T): T {
  // Real-time clocks read one time for the whole run (an IC's inner run keeps its caller's)
  const ownsRtc = rtcFrozen === null;
  if (ownsRtc) rtcFrozen = rtcClock();
  const ownsTick = tickFrozen === null;
  if (ownsTick) tickFrozen = { tick: clockTickOf(components), run: ++runCounter };
  // Registry parts with shared run-time objects (SoC buses) follow the circuit once per top-level run
  if (ownsTick) syncPartsForRun(components);
  try {
    return run();
  } finally {
    if (ownsRtc) rtcFrozen = null;
    if (ownsTick) tickFrozen = null;
    // The run's parts leave the engine: their memory pages are shared again (undo history, the next run's input)
    releasePages();
  }
}

type RunResult = ReturnType<typeof simulateCircuit>;

/**
 * Runs an engine's slices to the end of the run (at most maxIterations) and marks what kept changing. inPlace: the
 * engine's own wires take the oscillation marks (a persistent engine goes on with them), else marked wires are copied
 */
function runEngine(engine: EngineNode, maxIterations: number, timed: boolean, inPlace: boolean): RunResult {
  let curComps = engine.components;
  let curWires = engine.wires;
  // What still changes in the last quarter of the slices is reported as oscillating
  const logFrom = Math.floor((3 * maxIterations) / 4);
  const oscWires = new Set<string>();
  const oscComps = new Set<string>();
  let settled = false;
  let time: number | undefined;
  let fastFallback = false;

  for (let i = 0; i < maxIterations; i++) {
    const logging = i >= logFrom;
    const changedWires = logging ? new Set<CircuitWire>() : undefined;
    if (!engine.slice(changedWires)) {
      settled = true;
      break;
    }
    if (changedWires) {
      // In wire order, slice by slice
      curWires.forEach((w) => {
        if (changedWires.has(w)) oscWires.add(w.id);
      });
      // A subcircuit that keeps changing inside is drawn with a frame
      curComps.forEach((c) => {
        if (c.state.oscillating) oscComps.add(c.id);
      });
    }
  }
  engine.finish(!settled);
  if (timed) time = engine.time();
  fastFallback = engine.fastFallback;
  // Timed: an IC whose inner circuit still changed in the last quarter of a run cut off by its limit
  if (timed && !settled) {
    curComps.forEach((c) => {
      if (c.state.oscillating) oscComps.add(c.id);
    });
  }

  if (settled) {
    // Unit delay: the outer circuit can settle while an IC keeps oscillating inside with steady outputs (timed: the
    // inner events share the run's queue, so the run goes on to its limit)
    oscWires.clear();
    oscComps.clear();
    curComps.forEach((c) => {
      if (c.state.oscillating) oscComps.add(c.id);
    });
  }
  // Mark the wires that kept changing for the canvas; clear the marks of an earlier oscillation
  if (inPlace) {
    for (const w of curWires) {
      if (oscWires.has(w.id)) w.oscillating = true;
      else if (w.oscillating) delete w.oscillating;
    }
  } else if (oscWires.size > 0 || curWires.some((w) => w.oscillating)) {
    curWires = curWires.map((w) => {
      const osc = oscWires.has(w.id);
      if (!!w.oscillating === osc) return w;
      const { oscillating: _old, ...rest } = w;
      return osc ? { ...rest, oscillating: true } : rest;
    });
  }
  const timing = { ...(time === undefined ? {} : { time }), ...(fastFallback ? { fastFallback } : {}) };
  if (settled && oscComps.size === 0) return { components: curComps, wires: curWires, ...timing };
  return {
    components: curComps,
    wires: curWires,
    oscillating: true,
    oscillatingWireIds: [...oscWires],
    oscillatingCompIds: [...oscComps],
    ...timing,
  };
}

/**
 * The canvas run loop's engine (7g-5e-2): one engine kept from tick to tick, so a tick does not copy every part, pin
 * and wire and bind the nets again. A run gives what simulateCircuit gives on the ticked list (the same frozen clocks,
 * memory page owner and limit): it starts warm from the last run when that settled (unit delay and fast mode,
 * 7g-5e-5: only what changed since is evaluated), else as a new engine's would (every net resolved, every part
 * evaluated).
 *
 * resume() goes on only from the very lists the runner last handed out, with the same options object; any other base
 * (an edit, an input click, other settings, a second call of a React updater on an older list) builds a new engine
 * from it. The runner's own parts and wires never leave it: hand() gives copies (the last hand-out's
 * copy again for a part or wire that did not change, handedCopies.ts).
 */
export interface ClockRunner {
  /** Go on from these lists (the ones the last hand() gave), else start afresh from them */
  resume(components: CircuitComponentInstance[], wires: CircuitWire[], options?: SimulationOptions): void;
  /**
   * One tick of the given clocks (tickClocks): ticked when one of them is in the circuit, levelChanged when a clock's
   * level changed (only then does a run follow)
   */
  tick(ids?: Set<string>): { ticked: boolean; levelChanged: boolean };
  /**
   * A run, as simulateCircuit on the ticked list; its components and wires are the runner's own (read them only). In
   * fast mode on the compiled kernel they are written when read
   */
  run(): RunResult;
  /** Copies of the runner's parts and wires, to show; a resume() on them goes on */
  hand(): { components: CircuitComponentInstance[]; wires: CircuitWire[] };
  /** Runs that started warm (tests) */
  warmStarts(): number;
  /**
   * Output `idx` of the part with this id, as the last run left it, as an unsigned number; null when a bit is not 0
   * or 1 or there is no such part. Cheap on the compiled kernel (no write-back): the debugger reads the PC after
   * every run (v2.0 C-5)
   */
  outputWord(compId: string, idx?: number): number | null;
  /**
   * Parts' states set from outside while the clock runs (inputs the user changed), on the compiled kernel only: per
   * part, the state keys it changes, each with the value it had where the change was made (`was`) and the one it takes
   * (`to`, undefined: the key goes). All or nothing: false (nothing set) when the runner is not on the kernel, a part is
   * not at its top level or a key no longer holds its `was` (the run changed it since); the caller then starts afresh
   * from its lists. A key marked `force` takes its value whatever the run made of it (an input sets it each time it acts).
   * A run should follow, so the rest of the circuit takes the new states
   */
  setStates(changes: StateChange[]): boolean;
}

/** A part's state keys set from outside (ClockRunner.setStates) */
export interface StateChange {
  id: string;
  keys: { key: string; was: unknown; to: unknown; force?: boolean }[];
  /**
   * When a key no longer holds its `was`: the change made again on the part's state as the run left it
   * (PartDefinition.rebaseInput), the keys to set; null (or no rebase) sets nothing
   */
  rebase?: (now: Record<string, unknown>) => Record<string, unknown> | null;
}

const isPlainValue = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !ArrayBuffer.isView(v) && Object.getPrototypeOf(v) === Object.prototype;

/** Equal content: ===, or arrays, typed arrays and plain objects item by item (values copied by postMessage compare equal) */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) || ArrayBuffer.isView(a)) {
    const x = a as ArrayLike<unknown>, y = b as ArrayLike<unknown>;
    if (Array.isArray(a) !== Array.isArray(b) || !(Array.isArray(b) || ArrayBuffer.isView(b)) || x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!sameValue(x[i], y[i])) return false;
    return true;
  }
  if (!isPlainValue(a) || !isPlainValue(b)) return false;
  const ka = Object.keys(a).filter((k) => a[k] !== undefined), kb = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!sameValue(a[k], b[k])) return false;
  return true;
}

// Warm starts of the clock runner (7g-5e-5); off: every run starts as a new engine's (tests, measurements)
let warmRuns = true;
export function setWarmRuns(on: boolean): void {
  warmRuns = on;
}

export function createClockRunner(): ClockRunner {
  let engine: EngineNode | null = null;
  // Fast mode on the compiled kernel (v2.0 A-1), when it has every part of the circuit; else the engine
  let kernel: KernelEngine | undefined;
  // Fast mode wanted the kernel: a run on the engine says so (onEngine)
  let kernelTried = false;
  let options: SimulationOptions | undefined;
  let limit = 0;
  // The parts ticks changed since the last run (by index): a warm start evaluates them and resolves their nets
  const touched = new Set<number>();
  let warm = 0;
  // The lists the last hand() gave, while the engine still holds what they hold
  let handed: { components: CircuitComponentInstance[]; wires: CircuitWire[]; options: SimulationOptions | undefined } | null = null;
  // The last hand-out (kept past a run or another base): its copies are handed again where nothing changed
  let last: { components: CircuitComponentInstance[]; wires: CircuitWire[] } | null = null;
  // The kernel ran with a new IC kept nested (KernelEngine.compilesAgain): the next resume compiles again
  let again = false;
  // The lists the kernel was compiled from, until its first run: its nets hold nothing before that (a flattened IC's
  // output reads null), so outputWord reads these, which hold the values the circuit settled to
  let unrun: CircuitComponentInstance[] | null = null;
  // Part index by id, for outputWord (rebuilt when the engine's list changes)
  let indexOf: { list: CircuitComponentInstance[]; at: Map<string, number> } | null = null;
  const current = (): EngineNode => {
    if (!engine) throw new Error('ClockRunner: resume() first');
    return engine;
  };
  return {
    resume(components, wires, opts) {
      if ((engine || kernel) && !again && handed && handed.components === components && handed.wires === wires && handed.options === opts) return;
      handed = null;
      again = false;
      options = opts;
      limit = runLimitOf(components, opts);
      touched.clear();
      kernelTried = kernelRuns && opts?.timing === 'fast';
      kernel = kernelTried ? KernelEngine.compile(components, wires) : undefined;
      unrun = kernel ? components : null;
      engine = kernel ? null : createSliceEngine(components, wires, opts?.timing === 'timed', undefined, opts);
    },
    tick(ids) {
      if (kernel) {
        const r = kernel.tickOnce(ids, touched);
        if (r.ticked) handed = null;
        return r;
      }
      const comps = current().components;
      const ticked = tickClocks(comps, ids);
      if (ticked === comps) return { ticked: false, levelChanged: false };
      handed = null;
      let levelChanged = false;
      for (let i = 0; i < comps.length; i++) {
        const before = comps[i], after = ticked[i];
        if (after === before) continue;
        touched.add(i);
        if (after.state.on !== before.state.on) levelChanged = true;
        // A tick changes the part's state; the engine's pins stay the ones its nets are bound to
        const { inputs, outputs } = before;
        Object.assign(before, after);
        if (after.inputs !== inputs) after.inputs.forEach((p, k) => Object.assign(inputs[k] ?? {}, p));
        if (after.outputs !== outputs) after.outputs.forEach((p, k) => Object.assign(outputs[k] ?? {}, p));
        before.inputs = inputs;
        before.outputs = outputs;
      }
      return { ticked: true, levelChanged };
    },
    run() {
      if (kernel) {
        const k = kernel;
        handed = null;
        if (limit <= 0) return { components: k.components, wires: k.wires };
        if (warmRuns && k.warmRestart(touched)) warm++;
        else k.restart();
        touched.clear();
        // The kernel writes its parts, pins and wires when they are read (here, or at hand()): the canvas loop reads
        // only the flags of a run
        const { components: _c, wires: _w, ...flags } = k.run(limit, true);
        unrun = null;
        if (k.compilesAgain()) again = true;
        return Object.defineProperties(flags, {
          components: { enumerable: true, get: () => k.view().components },
          wires: { enumerable: true, get: () => k.view().wires },
        }) as RunResult;
      }
      const e = current();
      handed = null;
      if (limit <= 0) return { components: e.components, wires: e.wires };
      return frozenRun(e.components, () => {
        // Warm: only what changed since the last run, which settled (unit delay and fast mode); else as a new engine
        if (warmRuns && e.warmRestart(touched)) warm++;
        else e.restart();
        touched.clear();
        return noteOnEngine(runEngine(e, limit, options?.timing === 'timed', true), kernelTried);
      });
    },
    hand() {
      const e = kernel ? kernel.view() : current();
      // The copies share the engine's memory pages: the next run starts a new page owner (restart), so the engine
      // copies a page again before it writes it. A part or wire that did not change is the last hand-out's copy again
      const { components, wires } = handCopies(e.components, e.wires, last);
      handed = { components, wires, options };
      last = { components, wires };
      return { components, wires };
    },
    warmStarts: () => warm,
    outputWord(compId, idx = 0) {
      const comps = unrun ?? (kernel ? kernel.components : engine?.components);
      if (!comps) return null;
      if (indexOf === null || indexOf.list !== comps) indexOf = { list: comps, at: new Map(comps.map((c, i) => [c.id, i])) };
      const ci = indexOf.at.get(compId);
      if (ci === undefined) return null;
      if (kernel && !unrun) return kernel.outputWord(ci, idx);
      return wordOf(comps[ci].outputs[idx]);
    },
    setStates(changes) {
      const k = kernel;
      if (!k) return false;
      const at: number[] = [];
      const keysOf: StateChange['keys'][] = [];
      for (const ch of changes) {
        const ci = k.partIndex(ch.id);
        if (ci < 0) return false;
        const now = k.partState(ci) as Record<string, unknown>;
        let keys = ch.keys;
        if (keys.some(({ key, was, force }) => !force && !sameValue(now[key], was))) {
          // The run changed a key since: the part makes the change again on what the kernel holds, else nothing is set
          const re = ch.rebase?.(now);
          if (!re) return false;
          keys = [...keys.filter((x) => x.force && !(x.key in re)), ...Object.entries(re).map(([key, to]) => ({ key, was: now[key], to }))];
        }
        keysOf.push(keys);
        at.push(ci);
      }
      changes.forEach((_ch, n) => {
        const state = { ...(k.components[at[n]].state as Record<string, unknown>) };
        for (const { key, to } of keysOf[n]) {
          if (to === undefined) delete state[key];
          else state[key] = to;
        }
        k.setPartState(at[n], state as CircuitComponentInstance['state'], touched);
      });
      if (changes.length) handed = null;
      return true;
    },
  };
}

/** A pin as an unsigned number; null while a bit is not 0 or 1 */
function wordOf(pin: CircuitPin | undefined): number | null {
  if (!pin) return null;
  const bits = pin.bits ?? [pin.value];
  let v = 0;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) v += 2 ** i;
    else if (bits[i] !== 0) return null;
  }
  return v;
}

/**
 * Preset builder: a part by type, position, label and id with its width / splitter / extender / selector /
 * parametric settings (multi-bit bus demos since Aşama 2l, every preset with a parametric part since 3h).
 */
type ExtenderPatch = Parameters<typeof configureBitExtender>[1];
/** A preset as the code builds it: its name, description and most labels come from presetLocales (presetText.ts) */
type RawPreset = Omit<CircuitPreset, 'name' | 'description' | 'wireCount'>;
type BusPartOptions = {
  width?: number;
  state?: Partial<CircuitComponentInstance['state']>;
  rotation?: CircuitComponentInstance['rotation'];
  splitter?: Parameters<typeof configureSplitter>[1];
  extender?: ExtenderPatch;
  selector?: Parameters<typeof configureBitSelector>[1];
  /** Parametric part settings (configureMem / configureRam / configurePlexer / ...) */
  configure?: (c: CircuitComponentInstance) => CircuitComponentInstance;
};

function busPart(
  type: ComponentType,
  x: number,
  y: number,
  label: string,
  id: string,
  opt: BusPartOptions = {}
): CircuitComponentInstance {
  let c = createComponentInstance(type, x, y, label, id);
  if (opt.rotation) c = { ...c, rotation: opt.rotation };
  if (opt.width && opt.width > 1) c = setBitWidth(c, opt.width);
  if (opt.splitter) c = configureSplitter(c, opt.splitter);
  if (opt.extender) c = configureBitExtender(c, opt.extender);
  if (opt.selector) c = configureBitSelector(c, opt.selector);
  if (opt.configure) c = opt.configure(c);
  if (opt.state) c = { ...c, state: { ...c.state, ...opt.state } };
  return updatePinPositions(c);
}

// Wire list builder: link(fromPart, fromPin, toPart, toPin) with pins as objects of the parts
function busWires() {
  const wires: CircuitWire[] = [];
  const link = (a: CircuitComponentInstance, ap: CircuitPin, b: CircuitComponentInstance, bp: CircuitPin) => {
    wires.push({ id: `w${wires.length + 1}`, fromCompId: a.id, fromPinId: ap.id, toCompId: b.id, toPinId: bp.id, value: 0 });
  };
  return { wires, link };
}

function busSplitJoinPreset(): RawPreset {
  const sw = busPart('switch', 40, 150, FROM_DICT, 'bsj_sw', { width: 8, state: { inputValue: 0xa5 } });
  const pIn = busPart('probe', 160, 60, FROM_DICT, 'bsj_pin', { state: { radix: '16' } });
  // 8 bits -> two 4-bit halves (end 1 = b3..b0, end 2 = b7..b4)
  const nib = busPart('splitter', 200, 150, FROM_DICT, 'bsj_nib', { splitter: { incoming: 8, fanout: 2 } });
  // each 4-bit half straight into its hex digit
  const hexHi = hexDigitPart(320, 30, FROM_DICT, 'bsj_hexhi');
  const hexLo = hexDigitPart(460, 30, FROM_DICT, 'bsj_hexlo');
  // the halves crossed over into a west-facing joining splitter: they swap places
  const join = busPart('splitter', 380, 250, FROM_DICT, 'bsj_join', { splitter: { incoming: 8, fanout: 2 }, rotation: 180 });
  const led = busPart('led', 450, 230, FROM_DICT, 'bsj_led', { width: 8 });
  const pOut = busPart('probe', 450, 300, FROM_DICT, 'bsj_pout', { state: { radix: '16' } });
  const { wires, link } = busWires();
  link(sw, sw.outputs[0], pIn, pIn.inputs[0]);
  link(sw, sw.outputs[0], nib, nib.inputs[0]);
  link(nib, nib.outputs[1], hexHi, pk(hexHi, 'in'));
  link(nib, nib.outputs[0], hexLo, pk(hexLo, 'in'));
  link(nib, nib.outputs[0], join, join.outputs[1]);
  link(nib, nib.outputs[1], join, join.outputs[0]);
  link(join, join.inputs[0], led, led.inputs[0]);
  link(join, join.inputs[0], pOut, pOut.inputs[0]);
  return {
    id: 'bus_split_join',
    category: 'bus',
    components: [sw, pIn, nib, hexHi, hexLo, join, led, pOut],
    wires,
  };
}

function busSignExtendPreset(): RawPreset {
  const x = busPart('switch', 40, 170, FROM_DICT, 'bse_x', { width: 4, state: { inputValue: 0xa } });
  const pu = busPart('probe', 40, 60, FROM_DICT, 'bse_pu', { state: { radix: '10u' } });
  const ps = busPart('probe', 40, 260, FROM_DICT, 'bse_ps', { state: { radix: '10s' } });
  const ez = busPart('bitExtender', 240, 90, FROM_DICT, 'bse_ez', { extender: { inWidth: 4, outWidth: 8, type: 'zero' } });
  const es = busPart('bitExtender', 240, 250, FROM_DICT, 'bse_es', { extender: { inWidth: 4, outWidth: 8, type: 'sign' } });
  const lz = busPart('led', 380, 80, FROM_DICT, 'bse_lz', { width: 8 });
  const pz = busPart('probe', 380, 150, FROM_DICT, 'bse_pz', { state: { radix: '10u' } });
  const ls = busPart('led', 380, 240, FROM_DICT, 'bse_ls', { width: 8 });
  const pss = busPart('probe', 380, 310, FROM_DICT, 'bse_pss', { state: { radix: '10s' } });
  const { wires, link } = busWires();
  link(x, x.outputs[0], pu, pu.inputs[0]);
  link(x, x.outputs[0], ps, ps.inputs[0]);
  link(x, x.outputs[0], ez, ez.inputs[0]);
  link(x, x.outputs[0], es, es.inputs[0]);
  link(ez, ez.outputs[0], lz, lz.inputs[0]);
  link(ez, ez.outputs[0], pz, pz.inputs[0]);
  link(es, es.outputs[0], ls, ls.inputs[0]);
  link(es, es.outputs[0], pss, pss.inputs[0]);
  return {
    id: 'bus_sign_extend',
    category: 'bus',
    components: [x, pu, ps, ez, es, lz, pz, ls, pss],
    wires,
  };
}

function busBitSelectorPreset(): RawPreset {
  const d = busPart('switch', 40, 180, FROM_DICT, 'bbs_d', { width: 8, state: { inputValue: 0x3c } });
  const pd = busPart('probe', 40, 90, FROM_DICT, 'bbs_pd', { state: { radix: '16' } });
  const half = busPart('switch', 60, 270, FROM_DICT, 'bbs_half');
  const selN = busPart('bitSelector', 220, 180, FROM_DICT, 'bbs_seln', { selector: { dataWidth: 8, groupWidth: 4 } });
  const hex = hexDigitPart(380, 170, FROM_DICT, 'bbs_hex');
  const pn = busPart('probe', 300, 100, FROM_DICT, 'bbs_pn');
  const idx = busPart('switch', 200, 460, FROM_DICT, 'bbs_idx', { width: 3, state: { inputValue: 2 } });
  const selB = busPart('bitSelector', 220, 380, FROM_DICT, 'bbs_selb', { selector: { dataWidth: 8, groupWidth: 1 } });
  const lb = busPart('led', 330, 370, FROM_DICT, 'bbs_lb');
  const { wires, link } = busWires();
  link(d, d.outputs[0], pd, pd.inputs[0]);
  link(d, d.outputs[0], selN, selN.inputs[0]);
  link(half, half.outputs[0], selN, selN.inputs[1]);
  link(selN, selN.outputs[0], hex, pk(hex, 'in'));
  link(selN, selN.outputs[0], pn, pn.inputs[0]);
  link(d, d.outputs[0], selB, selB.inputs[0]);
  link(idx, idx.outputs[0], selB, selB.inputs[1]);
  link(selB, selB.outputs[0], lb, lb.inputs[0]);
  return {
    id: 'bus_bit_selector',
    category: 'bus',
    components: [d, pd, half, selN, hex, pn, idx, selB, lb],
    wires,
  };
}

function busTriStatePreset(): RawPreset {
  const parts: CircuitComponentInstance[] = [];
  const { wires, link } = busWires();
  const side = (key: 'a' | 'b', y: number, value: number, enabled: boolean) => {
    const src = busPart('switch', 40, y + 30, FROM_DICT, `bts_${key}`, { width: 4, state: { inputValue: value } });
    const en = busPart('switch', 40, y + 130, FROM_DICT, `bts_en${key}`, { state: { on: enabled } });
    const sp = busPart('splitter', 160, y + 30, FROM_DICT, `bts_s${key}`, { splitter: { incoming: 4, fanout: 4 } });
    const bufs = [0, 1, 2, 3].map((i) => busPart('triState', 240, y + i * 70 - 20, FROM_DICT, `bts_t${key}${i}`));
    const jn = busPart('splitter', 400, y + 30, FROM_DICT, `bts_j${key}`, { splitter: { incoming: 4, fanout: 4 }, rotation: 180 });
    const tun = busPart('tunnel', 450, y + 20, FROM_DICT, `bts_tun${key}`);
    link(src, src.outputs[0], sp, sp.inputs[0]);
    bufs.forEach((t, i) => {
      link(sp, sp.outputs[i], t, t.inputs[0]);
      link(en, en.outputs[0], t, t.inputs[1]);
      link(t, t.outputs[0], jn, jn.outputs[i]);
    });
    link(jn, jn.inputs[0], tun, tun.inputs[0]);
    parts.push(src, en, sp, ...bufs, jn, tun);
  };
  side('a', 40, 0x3, true);
  side('b', 380, 0x5, false);
  const tunOut = busPart('tunnel', 600, 300, FROM_DICT, 'bts_tunout');
  const led = busPart('led', 720, 290, FROM_DICT, 'bts_led', { width: 4 });
  const probe = busPart('probe', 720, 360, FROM_DICT, 'bts_probe');
  link(tunOut, tunOut.outputs[0], led, led.inputs[0]);
  link(tunOut, tunOut.outputs[0], probe, probe.inputs[0]);
  parts.push(tunOut, led, probe);
  return {
    id: 'bus_tristate_shared',
    category: 'bus',
    components: parts,
    wires,
  };
}

// ---- Presets rebuilt with the parametric parts and multi-bit wires (Aşama 3h) --------------------------------

/** A part's pin by its key ('d', 'clk', 'out3', ...) */
function pk(c: CircuitComponentInstance, key: string): CircuitPin {
  const p = [...c.inputs, ...c.outputs].find((q) => pinKey(c, q) === key);
  if (!p) throw new Error(`preset pin ${c.id}.${key}`);
  return p;
}

type PresetLink = ReturnType<typeof busWires>['link'];

/** West-facing splitter that joins single lines (bit 0 first) into one bus; read the bus from inputs[0] */
function joinBits(
  link: PresetLink,
  id: string,
  label: string,
  x: number,
  y: number,
  sources: [CircuitComponentInstance, CircuitPin][]
): CircuitComponentInstance {
  const n = sources.length;
  const j = busPart('splitter', x, y, label, id, { splitter: { incoming: n, fanout: n }, rotation: 180 });
  sources.forEach(([c, p], i) => link(c, p, j, j.outputs[i]));
  return j;
}

/** Splitter that opens a bus into single lines (outputs[i] = bit i) */
function splitBits(
  link: PresetLink,
  id: string,
  label: string,
  x: number,
  y: number,
  n: number,
  source: [CircuitComponentInstance, CircuitPin]
): CircuitComponentInstance {
  const s = busPart('splitter', x, y, label, id, { splitter: { incoming: n, fanout: n, appear: 'right' } });
  link(source[0], source[1], s, s.inputs[0]);
  return s;
}

/** Contents for a RAM / ROM: the words from address 0 */
const memContents = (words: number[]): CircuitComponentInstance['state']['memPages'] => ({
  '0': Array.from({ length: MEM_PAGE_SIZE }, (_, i) => words[i] ?? 0),
});

/** Hex digit without the decimal point input */
const hexDigitPart = (x: number, y: number, label: string, id: string) =>
  busPart('hexDigit', x, y, label, id, { configure: (c) => configureIo(c, { dp: false }) });

function dFlipFlopPreset(): RawPreset {
  const d = busPart('switch', 60, 100, FROM_DICT, 'sw_d');
  const clk = busPart('clock', 60, 220, FROM_DICT, 'clk_1');
  const ff = busPart('flipFlopD', 280, 140, 'D Flip-Flop', 'dff_1');
  const q = busPart('led', 480, 100, FROM_DICT, 'led_q');
  const qn = busPart('led', 480, 220, FROM_DICT, 'led_q_bar');
  const { wires, link } = busWires();
  link(d, d.outputs[0], ff, pk(ff, 'd'));
  link(clk, clk.outputs[0], ff, pk(ff, 'clk'));
  link(ff, pk(ff, 'q'), q, q.inputs[0]);
  link(ff, pk(ff, 'qn'), qn, qn.inputs[0]);
  return {
    id: 'd_flip_flop_memory',
    category: 'sequential',
    components: [d, clk, ff, q, qn],
    wires,
  };
}

function tFlipFlopCounterPreset(): RawPreset {
  const vcc = busPart('vcc', 50, 70, '1 (High)', 'vcc_tff');
  const clk = busPart('clock', 50, 170, FROM_DICT, 'clk_tff');
  const t0 = busPart('flipFlopT', 190, 110, 'T-FF 0 (Bit 0)', 'tff_0');
  const t1 = busPart('flipFlopT', 370, 110, 'T-FF 1 (Bit 1)', 'tff_1');
  const l0 = busPart('led', 290, 260, FROM_DICT, 'led_tff_q0');
  const l1 = busPart('led', 470, 260, FROM_DICT, 'led_tff_q1');
  const { wires, link } = busWires();
  link(vcc, vcc.outputs[0], t0, pk(t0, 't'));
  link(clk, clk.outputs[0], t0, pk(t0, 'clk'));
  link(vcc, vcc.outputs[0], t1, pk(t1, 't'));
  // Rising-edge flip-flops: Q0' clocks bit 1 (Q0 there would make it count down 00, 11, 10, 01)
  link(t0, pk(t0, 'qn'), t1, pk(t1, 'clk'));
  link(t0, pk(t0, 'q'), l0, l0.inputs[0]);
  link(t1, pk(t1, 'q'), l1, l1.inputs[0]);
  return {
    id: 't_flip_flop_counter',
    category: 'sequential',
    components: [vcc, clk, t0, t1, l0, l1],
    wires,
  };
}

function decoder2to4Preset(): RawPreset {
  const en = busPart('vcc', 120, 300, FROM_DICT, 'vcc_dec');
  const a = busPart('switch', 50, 180, FROM_DICT, 'sw_dec_a', { width: 2 });
  const dec = busPart('decoder', 230, 110, FROM_DICT, 'dec_1', {
    configure: (c) => configurePlexer(c, { select: 2, enable: true }),
  });
  const leds = [0, 1, 2, 3].map((i) => busPart('led', 380, 40 + i * 90, FROM_DICT, `led_dec_${i}`));
  const { wires, link } = busWires();
  link(a, a.outputs[0], dec, pk(dec, 'sel'));
  link(en, en.outputs[0], dec, pk(dec, 'en'));
  leds.forEach((l, i) => link(dec, pk(dec, `out${i}`), l, l.inputs[0]));
  return {
    id: 'decoder_demo',
    category: 'basic',
    components: [en, a, dec, ...leds],
    wires,
  };
}

function hexDisplayPreset(): RawPreset {
  const v = busPart('switch', 60, 180, FROM_DICT, 'hex_sw', { width: 4 });
  const p = busPart('probe', 60, 70, FROM_DICT, 'hex_probe');
  const hex = hexDigitPart(300, 140, FROM_DICT, 'hex_disp');
  const { wires, link } = busWires();
  link(v, v.outputs[0], hex, pk(hex, 'in'));
  link(v, v.outputs[0], p, p.inputs[0]);
  return {
    id: 'hex_display_demo',
    category: 'basic',
    components: [v, p, hex],
    wires,
  };
}

function aluConstantsPreset(): RawPreset {
  const a = busPart('constant', 80, 100, 'A = 3', 'alu_const_a', { width: 4, state: { constValue: 3 } });
  const b = busPart('constant', 80, 160, 'B = 1', 'alu_const_b', { width: 4, state: { constValue: 1 } });
  const op = busPart('constant', 80, 220, FROM_DICT, 'alu_const_op', { width: 3, state: { constValue: 0 } });
  const cin = busPart('gnd', 80, 280, FROM_DICT, 'gnd_1');
  const alu = busPart('alu', 220, 120, '4-Bit ALU', 'alu_core', { configure: (c) => configureArith(c, { width: 4 }) });
  const hex = hexDigitPart(420, 100, FROM_DICT, 'alu_hex');
  const { wires, link } = busWires();
  link(a, a.outputs[0], alu, pk(alu, 'a'));
  link(b, b.outputs[0], alu, pk(alu, 'b'));
  link(op, op.outputs[0], alu, pk(alu, 'op'));
  link(cin, cin.outputs[0], alu, pk(alu, 'cin'));
  link(alu, pk(alu, 'out'), hex, pk(hex, 'in'));
  return {
    id: 'alu_bus_splitter',
    category: 'arithmetic',
    components: [a, b, op, cin, alu, hex],
    wires,
  };
}

function counterHexPreset(): RawPreset {
  const clk = busPart('clock', 60, 100, FROM_DICT, 'cnt_clk');
  const rst = busPart('pushbutton', 60, 180, FROM_DICT, 'cnt_rst');
  const cnt = busPart('counter', 200, 100, FROM_DICT, 'cnt_core', { configure: (c) => configureMem(c, { width: 4 }) });
  const hex = hexDigitPart(380, 80, FROM_DICT, 'cnt_hex');
  const led = busPart('led', 380, 230, FROM_DICT, 'cnt_led', { width: 4 });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], cnt, pk(cnt, 'clk'));
  link(rst, rst.outputs[0], cnt, pk(cnt, 'clr'));
  link(cnt, pk(cnt, 'q'), hex, pk(hex, 'in'));
  link(cnt, pk(cnt, 'q'), led, led.inputs[0]);
  return {
    id: 'counter_hex_demo',
    category: 'sequential',
    components: [clk, rst, cnt, hex, led],
    wires,
  };
}

function comparatorPreset(): RawPreset {
  // 7485 pins: A3 15, A2 13, A1 12, A0 10 / B3 1, B2 14, B1 11, B0 9 / I(A<B) 2, I(A=B) 3, I(A>B) 4 / A>B 5, A=B 6, A<B 7
  const a = busPart('switch', 40, 40, FROM_DICT, 'cmp_sw_a', { width: 4, state: { inputValue: 9 } });
  const b = busPart('switch', 40, 400, FROM_DICT, 'cmp_sw_b', { width: 4, state: { inputValue: 5 } });
  const sa = busPart('splitter', 160, 40, FROM_DICT, 'cmp_split_a', { splitter: { incoming: 4, fanout: 4 } });
  const sb = busPart('splitter', 160, 400, FROM_DICT, 'cmp_split_b', { splitter: { incoming: 4, fanout: 4 } });
  const pa = busPart('probe', 40, 140, 'A', 'cmp_probe_a', { state: { radix: '10u' } });
  const pb = busPart('probe', 40, 500, 'B', 'cmp_probe_b', { state: { radix: '10u' } });
  const cmp = busPart('ttl7485', 320, 230, '7485', 'cmp_core', { state: { ttlInternal: true } });
  const one = busPart('vcc', 200, 330, 'I(A=B)', 'cmp_vcc');
  const zero = busPart('gnd', 200, 160, 'I(A<B), I(A>B)', 'cmp_gnd');
  const gt = busPart('led', 620, 140, 'A > B', 'led_gt');
  const eq = busPart('led', 620, 250, 'A = B', 'led_eq');
  const lt = busPart('led', 620, 360, 'A < B', 'led_lt');
  const { wires, link } = busWires();
  link(a, a.outputs[0], sa, pk(sa, 'in0'));
  link(b, b.outputs[0], sb, pk(sb, 'in0'));
  link(a, a.outputs[0], pa, pa.inputs[0]);
  link(b, b.outputs[0], pb, pb.inputs[0]);
  [10, 12, 13, 15].forEach((pin, i) => link(sa, pk(sa, `out${i}`), cmp, pk(cmp, `p${pin}`)));
  [9, 11, 14, 1].forEach((pin, i) => link(sb, pk(sb, `out${i}`), cmp, pk(cmp, `p${pin}`)));
  link(one, one.outputs[0], cmp, pk(cmp, 'p3'));
  link(zero, zero.outputs[0], cmp, pk(cmp, 'p2'));
  link(zero, zero.outputs[0], cmp, pk(cmp, 'p4'));
  link(cmp, pk(cmp, 'p5'), gt, gt.inputs[0]);
  link(cmp, pk(cmp, 'p6'), eq, eq.inputs[0]);
  link(cmp, pk(cmp, 'p7'), lt, lt.inputs[0]);
  return {
    id: 'magnitude_comparator',
    category: 'arithmetic',
    components: [a, b, sa, sb, pa, pb, cmp, one, zero, gt, eq, lt],
    wires,
  };
}

function priorityEncoderPreset(): RawPreset {
  // 74148 pins: I0'..I3' 10-13, I4'..I7' 1-4, EI' 5 / A2' 6, A1' 7, A0' 9, GS' 14, EO' 15 (all active-low)
  const inPins = [10, 11, 12, 13, 1, 2, 3, 4];
  const sws = inPins.map((_, i) =>
    busPart('switch', 40, 20 + i * 90, `I${i}'`, `pri_sw${i}`, {
      state: { on: i !== 2 && i !== 5 },
    })
  );
  const en = busPart('gnd', 240, 480, "EI' = 0", 'pri_en');
  const enc = busPart('ttl74148', 320, 330, '74148', 'pri_core', { state: { ttlInternal: true } });
  const outs: [number, string, string][] = [
    [6, "A2'", 'pri_led_a2'],
    [7, "A1'", 'pri_led_a1'],
    [9, "A0'", 'pri_led_a0'],
    [14, "GS'", 'pri_led_gs'],
    [15, "EO'", 'pri_led_eo'],
  ];
  const leds = outs.map(([, label, id], i) => busPart('led', 640, 100 + i * 110, label, id));
  const { wires, link } = busWires();
  sws.forEach((s, i) => link(s, s.outputs[0], enc, pk(enc, `p${inPins[i]}`)));
  link(en, en.outputs[0], enc, pk(enc, 'p5'));
  outs.forEach(([pin], i) => link(enc, pk(enc, `p${pin}`), leds[i], leds[i].inputs[0]));
  return {
    id: 'priority_encoder_demo',
    category: 'basic',
    components: [...sws, en, enc, ...leds],
    wires,
  };
}

function universalShiftRegisterPreset(): RawPreset {
  // 74194 pins: MR' 1, DSR 2, D0..D3 3-6, DSL 7 / S0 9, S1 10, CLK 11 / Q3 12, Q2 13, Q1 14, Q0 15
  const clk = busPart('clock', 640, 20, FROM_DICT, 'sh_clk');
  const mode = busPart('switch', 640, 120, FROM_DICT, 'sh_mode', { width: 2, state: { inputValue: 1 } });
  const mr = busPart('switch', 200, 420, FROM_DICT, 'sh_clr', { state: { on: true } });
  const sr = busPart('switch', 200, 520, FROM_DICT, 'sh_sr', { state: { on: true } });
  const d = busPart('switch', 360, 520, FROM_DICT, 'sh_d', { width: 4, state: { inputValue: 0xa } });
  const sl = busPart('switch', 600, 420, FROM_DICT, 'sh_sl');
  const reg = busPart('ttl74194', 360, 240, '74194', 'sh_core', { state: { ttlInternal: true } });
  const led = busPart('led', 120, 100, 'Q (Q3..Q0)', 'sh_led', { width: 4 });
  const pq = busPart('probe', 120, 190, FROM_DICT, 'sh_probe');
  const { wires, link } = busWires();
  const m = splitBits(link, 'sh_modebits', 'S1 S0', 580, 160, 2, [mode, mode.outputs[0]]);
  const db = splitBits(link, 'sh_dbits', FROM_DICT, 400, 420, 4, [d, d.outputs[0]]);
  link(clk, clk.outputs[0], reg, pk(reg, 'p11'));
  link(m, m.outputs[0], reg, pk(reg, 'p9'));
  link(m, m.outputs[1], reg, pk(reg, 'p10'));
  link(mr, mr.outputs[0], reg, pk(reg, 'p1'));
  link(sr, sr.outputs[0], reg, pk(reg, 'p2'));
  [3, 4, 5, 6].forEach((pin, i) => link(db, db.outputs[i], reg, pk(reg, `p${pin}`)));
  link(sl, sl.outputs[0], reg, pk(reg, 'p7'));
  const q = busPart('splitter', 380, 110, FROM_DICT, 'sh_qbits', { splitter: { incoming: 4, fanout: 4 }, rotation: 90 });
  [15, 14, 13, 12].forEach((pin, i) => link(reg, pk(reg, `p${pin}`), q, q.outputs[i]));
  link(q, q.inputs[0], led, led.inputs[0]);
  link(q, q.inputs[0], pq, pq.inputs[0]);
  return {
    id: 'universal_shift_register_demo',
    category: 'sequential',
    components: [clk, mode, m, mr, sr, d, db, sl, reg, q, led, pq],
    wires,
  };
}

function ramMemoryPreset(): RawPreset {
  const a = busPart('switch', 60, 80, FROM_DICT, 'ram_sw_a', { width: 4 });
  const din = busPart('switch', 60, 180, FROM_DICT, 'ram_sw_d', { width: 4 });
  const clk = busPart('clock', 60, 280, FROM_DICT, 'ram_clk');
  const we = busPart('switch', 60, 360, FROM_DICT, 'ram_sw_we');
  const vcc = busPart('vcc', 140, 440, FROM_DICT, 'ram_vcc');
  const ram = busPart('ram', 240, 80, '16x4 RAM', 'ram_chip', {
    configure: (c) => configureRam(c, { addrWidth: 4, dataWidth: 4 }),
    state: { ramAsyncRead: true },
  });
  const hex = hexDigitPart(560, 100, FROM_DICT, 'ram_disp');
  const { wires, link } = busWires();
  link(a, a.outputs[0], ram, pk(ram, 'a'));
  link(din, din.outputs[0], ram, pk(ram, 'din'));
  link(clk, clk.outputs[0], ram, pk(ram, 'clk'));
  link(we, we.outputs[0], ram, pk(ram, 'we'));
  link(vcc, vcc.outputs[0], ram, pk(ram, 'oe'));
  link(ram, pk(ram, 'd'), hex, pk(hex, 'in'));
  return {
    id: 'ram_memory_demo',
    category: 'sequential',
    components: [a, din, clk, we, vcc, ram, hex],
    wires,
  };
}

function decoder3to8Preset(): RawPreset {
  // 74138 pins: A0 1, A1 2, A2 3, E1' 4, E2' 5, E3 6 / Y0'..Y6' 15-9, Y7' 7 (active-low outputs)
  const a = busPart('switch', 40, 330, FROM_DICT, 'dec_sw_a', { width: 3 });
  const split = busPart('splitter', 160, 330, FROM_DICT, 'dec_split', { splitter: { incoming: 3, fanout: 3 } });
  const en = busPart('switch', 40, 440, FROM_DICT, 'dec_sw_en', { state: { on: true } });
  const low = busPart('gnd', 200, 440, "E1' = E2' = 0", 'dec_gnd');
  const dec = busPart('ttl74138', 320, 220, '74138', 'dec_chip', { state: { ttlInternal: true } });
  const yPins = [15, 14, 13, 12, 11, 10, 9, 7];
  const leds = yPins.map((_, i) =>
    busPart('led', i < 4 ? 620 : 780, 30 + (i % 4) * 120, `Y${i}' (${i.toString(2).padStart(3, '0')})`, `dec_led_${i}`)
  );
  const { wires, link } = busWires();
  link(a, a.outputs[0], split, pk(split, 'in0'));
  [1, 2, 3].forEach((pin, i) => link(split, pk(split, `out${i}`), dec, pk(dec, `p${pin}`)));
  link(en, en.outputs[0], dec, pk(dec, 'p6'));
  link(low, low.outputs[0], dec, pk(dec, 'p4'));
  link(low, low.outputs[0], dec, pk(dec, 'p5'));
  yPins.forEach((pin, i) => link(dec, pk(dec, `p${pin}`), leds[i], leds[i].inputs[0]));
  return {
    id: 'decoder_3to8_minterm_demo',
    category: 'basic',
    components: [a, split, en, low, dec, ...leds],
    wires,
  };
}

function sap1Preset(): RawPreset {
  const clk = busPart('clock', 60, 60, FROM_DICT, 'cpu_clk');
  const rst = busPart('switch', 60, 140, FROM_DICT, 'cpu_rst');
  const pc = busPart('counter', 180, 60, FROM_DICT, 'cpu_pc', { configure: (c) => configureMem(c, { width: 4 }) });
  const ram = busPart('ram', 340, 60, FROM_DICT, 'cpu_ram', {
    configure: (c) => configureRam(c, { addrWidth: 4, dataWidth: 4 }),
    state: { ramAsyncRead: true, memPages: memContents([3, 7, 2, 9, 12, 5, 1, 14, 0, 4, 8, 11, 15, 6, 10, 13]) },
  });
  const we = busPart('switch', 200, 260, FROM_DICT, 'cpu_we');
  const vcc = busPart('vcc', 260, 360, FROM_DICT, 'cpu_vcc');
  const regA = busPart('register', 620, 60, FROM_DICT, 'cpu_reg_a', { configure: (c) => configureMem(c, { width: 4 }) });
  const regEn = busPart('switch', 500, 170, FROM_DICT, 'cpu_reg_we', { state: { on: true } });
  const disp = hexDigitPart(780, 60, FROM_DICT, 'cpu_disp');
  const alu = busPart('alu', 680, 260, '4-Bit ALU', 'cpu_alu', { configure: (c) => configureArith(c, { width: 4 }) });
  const zero = busPart('constant', 480, 300, 'B = 0', 'cpu_alu_b', { width: 4, state: { constValue: 0 } });
  const op = busPart('constant', 480, 360, FROM_DICT, 'cpu_alu_op', { width: 3, state: { constValue: 0 } });
  const gnd = busPart('gnd', 480, 420, FROM_DICT, 'cpu_alu_gnd');
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], pc, pk(pc, 'clk'));
  link(rst, rst.outputs[0], pc, pk(pc, 'clr'));
  link(pc, pk(pc, 'q'), ram, pk(ram, 'a'));
  link(clk, clk.outputs[0], ram, pk(ram, 'clk'));
  link(we, we.outputs[0], ram, pk(ram, 'we'));
  link(vcc, vcc.outputs[0], ram, pk(ram, 'oe'));
  link(ram, pk(ram, 'd'), regA, pk(regA, 'd'));
  link(clk, clk.outputs[0], regA, pk(regA, 'clk'));
  link(regEn, regEn.outputs[0], regA, pk(regA, 'en'));
  link(regA, pk(regA, 'q'), disp, pk(disp, 'in'));
  link(regA, pk(regA, 'q'), alu, pk(alu, 'a'));
  link(zero, zero.outputs[0], alu, pk(alu, 'b'));
  link(op, op.outputs[0], alu, pk(alu, 'op'));
  link(gnd, gnd.outputs[0], alu, pk(alu, 'cin'));
  return {
    id: 'sap1_micro_cpu_demo',
    category: 'processor',
    components: [clk, rst, pc, ram, we, vcc, regA, regEn, disp, alu, zero, op, gnd],
    wires,
  };
}

/** Clock -> 4-bit counter -> 16x4 ROM; returns the parts and the ROM, the wires so far and the link */
function melodyCore(prefix: string, notes: number[]) {
  const vcc = busPart('vcc', 50, 40, FROM_DICT, `vcc_${prefix}`);
  const clk = busPart('clock', 50, 110, FROM_DICT, `clk_${prefix}`, {
    state: { frequencyHz: 4 },
  });
  const rst = busPart('pushbutton', 50, 180, FROM_DICT, `rst_${prefix}`);
  const cnt = busPart('counter', 180, 100, FROM_DICT, `cnt_${prefix}`, { configure: (c) => configureMem(c, { width: 4 }) });
  const rom = busPart('rom', 340, 100, FROM_DICT, `rom_${prefix}`, {
    configure: (c) => configureRam(c, { addrWidth: 4, dataWidth: 4 }),
    state: { memPages: memContents(notes) },
  });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], cnt, pk(cnt, 'clk'));
  link(rst, rst.outputs[0], cnt, pk(cnt, 'clr'));
  link(cnt, pk(cnt, 'q'), rom, pk(rom, 'a'));
  return { vcc, clk, rst, cnt, rom, wires, link };
}

function chiptuneMusicBoxPreset(): RawPreset {
  const m = melodyCore('mario', [9, 9, 15, 9, 15, 7, 9, 15, 11, 15, 15, 15, 4, 15, 15, 15]);
  const s = splitBits(m.link, 'split_mario', FROM_DICT, 520, 110, 4, [m.rom, pk(m.rom, 'd')]);
  const buzz = busPart('buzzer', 600, 100, 'Chiptune Piezo Buzzer', 'buzz_mario');
  for (let i = 0; i < 4; i++) m.link(s, s.outputs[i], buzz, pk(buzz, `pitch${i}`));
  m.link(m.vcc, m.vcc.outputs[0], buzz, pk(buzz, 'in'));
  return {
    id: 'chiptune_music_box',
    category: 'music_graphics',
    components: [m.vcc, m.clk, m.rst, m.cnt, m.rom, s, buzz],
    wires: m.wires,
  };
}

function chiptuneSynthPreset(): RawPreset {
  const m = melodyCore('ps', [4, 4, 4, 7, 7, 11, 11, 10, 9, 8, 14, 14, 11, 11, 15, 15]);
  const hex = hexDigitPart(540, 220, FROM_DICT, 'hex_note');
  const s = splitBits(m.link, 'split_ps', FROM_DICT, 540, 90, 4, [m.rom, pk(m.rom, 'd')]);
  const buzz = busPart('buzzer', 640, 80, 'Chiptune Synthesizer', 'buzz_ps');
  const led = busPart('led', 680, 220, FROM_DICT, 'led_ps');
  m.link(m.rom, pk(m.rom, 'd'), hex, pk(hex, 'in'));
  for (let i = 0; i < 4; i++) m.link(s, s.outputs[i], buzz, pk(buzz, `pitch${i}`));
  m.link(m.vcc, m.vcc.outputs[0], buzz, pk(buzz, 'in'));
  m.link(m.vcc, m.vcc.outputs[0], led, led.inputs[0]);
  return {
    id: 'chiptune_synth_station',
    category: 'music_graphics',
    components: [m.vcc, m.clk, m.rst, m.cnt, m.rom, hex, s, buzz, led],
    wires: m.wires,
  };
}

function dotMatrixPreset(): RawPreset {
  const vcc = busPart('vcc', 50, 40, 'VCC (1)', 'vcc_mat');
  const gnd = busPart('gnd', 50, 330, 'GND (0)', 'gnd_mat');
  const colSw = busPart('switch', 50, 120, FROM_DICT, 'sw_eye', { state: { on: true } });
  const rowSw = busPart('switch', 50, 220, FROM_DICT, 'sw_smile', { state: { on: true } });
  const mat = busPart('dotMatrix', 360, 60, FROM_DICT, 'disp_mat', {
    configure: (c) => configureIo(c, { cols: 8, rows: 8, matrixInput: 'select' }),
  });
  const { wires, link } = busWires();
  const V: [CircuitComponentInstance, CircuitPin] = [vcc, vcc.outputs[0]];
  const G: [CircuitComponentInstance, CircuitPin] = [gnd, gnd.outputs[0]];
  const C: [CircuitComponentInstance, CircuitPin] = [colSw, colSw.outputs[0]];
  const R: [CircuitComponentInstance, CircuitPin] = [rowSw, rowSw.outputs[0]];
  const cols = joinBits(link, 'mat_cols', FROM_DICT, 220, 80, [G, G, C, V, V, C, G, G]);
  const rows = joinBits(link, 'mat_rows', FROM_DICT, 220, 240, [G, V, V, G, G, R, R, G]);
  link(cols, cols.inputs[0], mat, pk(mat, 'col'));
  link(rows, rows.inputs[0], mat, pk(mat, 'row'));
  return {
    id: 'dot_matrix_demo',
    category: 'music_graphics',
    components: [vcc, gnd, colSw, rowSw, cols, rows, mat],
    wires,
  };
}

function asciiKeyboardPreset(): RawPreset {
  // Keyboard -> TTY: on each clock edge with a character waiting (AV = 1) the keyboard gives up its
  // first character (RE) and the terminal writes the one on OUT (WE); the button clears both
  // the starting text in the buffer comes from presetLocales (keyboard), in the language the preset is loaded in
  const kbd = busPart('keyboard', 60, 60, FROM_DICT, 'kbd_unit', { state: { kbdBuf: FROM_DICT, kbdCursor: 0 } });
  const clk = busPart('clock', 60, 180, FROM_DICT, 'kbd_clk');
  const clr = busPart('pushbutton', 60, 270, FROM_DICT, 'kbd_clr');
  const av = busPart('led', 200, 180, FROM_DICT, 'kbd_av');
  const tty = busPart('tty', 440, 40, FROM_DICT, 'kbd_tty');
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], kbd, pk(kbd, 'clk'));
  link(clk, clk.outputs[0], tty, pk(tty, 'clk'));
  link(kbd, pk(kbd, 'avl'), kbd, pk(kbd, 'en'));
  link(kbd, pk(kbd, 'avl'), tty, pk(tty, 'we'));
  link(kbd, pk(kbd, 'avl'), av, av.inputs[0]);
  link(kbd, pk(kbd, 'out'), tty, pk(tty, 'in'));
  link(clr, clr.outputs[0], kbd, pk(kbd, 'clr'));
  link(clr, clr.outputs[0], tty, pk(tty, 'clr'));
  return {
    id: 'ascii_keyboard_terminal',
    category: 'serial',
    components: [kbd, clk, clr, av, tty],
    wires,
  };
}

function rgbMatrixPreset(): RawPreset {
  // RGB Video, 16 x 16 pixels at scale 8 in the 8-colour model (DATA bit 2 = R, 1 = G, 0 = B):
  // the X / Y counters drive the 4-bit X / Y inputs directly and every clock edge paints (X, Y) in the switch colour
  const clk = busPart('clock', 40, 60, FROM_DICT, 'clk_gpu', { state: { frequencyHz: 8 } });
  const cx = busPart('counter', 180, 60, FROM_DICT, 'cnt_x', { configure: (c) => configureMem(c, { width: 4 }) });
  const cy = busPart('counter', 180, 240, FROM_DICT, 'cnt_y', { configure: (c) => configureMem(c, { width: 4 }) });
  const we = busPart('vcc', 40, 320, FROM_DICT, 'vcc_we');
  const rst = busPart('pushbutton', 40, 720, FROM_DICT, 'btn_rst');
  const r = busPart('switch', 40, 400, FROM_DICT, 'sw_r', { state: { on: true } });
  const g = busPart('switch', 40, 500, FROM_DICT, 'sw_g');
  const b = busPart('switch', 40, 600, FROM_DICT, 'sw_b', { state: { on: true } });
  const scr = busPart('rgbVideo', 500, 40, FROM_DICT, 'gpu_screen', {
    configure: (c) => configureVideo(c, { width: 16, height: 16, scale: 8, color: 'rgb111' }),
    // the pins and their wires leave along the bottom edge
    state: { labelPos: 'top' },
  });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], cx, pk(cx, 'clk'));
  link(clk, clk.outputs[0], cy, pk(cy, 'clk'));
  link(clk, clk.outputs[0], scr, pk(scr, 'clk'));
  // Y counts once per line: only on the clock edge where X wraps from 15 to 0 (X's carry = 1 at 15)
  link(cx, pk(cx, 'carry'), cy, pk(cy, 'ct'));
  link(cx, pk(cx, 'q'), scr, pk(scr, 'x'));
  link(cy, pk(cy, 'q'), scr, pk(scr, 'y'));
  const rgb = joinBits(link, 'join_rgb', FROM_DICT, 300, 500, [
    [b, b.outputs[0]],
    [g, g.outputs[0]],
    [r, r.outputs[0]],
  ]);
  link(rgb, rgb.inputs[0], scr, pk(scr, 'data'));
  link(we, we.outputs[0], scr, pk(scr, 'we'));
  link(rst, rst.outputs[0], scr, pk(scr, 'rst'));
  return {
    id: 'rgb_matrix_gpu_painter',
    category: 'music_graphics',
    components: [clk, cx, cy, we, rst, r, g, b, rgb, scr],
    wires,
  };
}

function graphics3dPreset(): RawPreset {
  // 3D graphics chip: an 11-bit counter steps a 2048 x 20 ROM holding 64 frames of 32 commands (graphics3d/demo.ts);
  // a splitter gives the chip DATA (bits 15:0) and CMD (bits 19:16), and every rising clock edge runs one command.
  // Each frame clears the screen, draws the triangle, square, pyramid and cube turned a little further and shows the
  // finished frame with PRESENT; the button starts over from a black screen
  const clk = busPart('clock', 40, 60, FROM_DICT, 'g3d_clk', { state: { frequencyHz: 1000 } });
  const rst = busPart('pushbutton', 40, 180, FROM_DICT, 'g3d_rst');
  const we = busPart('vcc', 40, 300, FROM_DICT, 'g3d_we');
  const cnt = busPart('counter', 160, 60, FROM_DICT, 'g3d_cnt', { configure: (c) => configureMem(c, { width: 11 }) });
  const program = g3dDemoProgram();
  const pages: Record<string, number[]> = {};
  for (let i = 0; i < program.length; i += MEM_PAGE_SIZE) pages[String(i / MEM_PAGE_SIZE)] = program.slice(i, i + MEM_PAGE_SIZE);
  const rom = busPart('rom', 340, 60, FROM_DICT, 'g3d_rom', {
    configure: (c) => configureRam(c, { addrWidth: 11, dataWidth: 20 }),
    state: { memPages: pages },
  });
  const split = busPart('splitter', 560, 80, FROM_DICT, 'g3d_split', {
    splitter: { incoming: 20, fanout: 2, appear: 'right', bitEnd: [...Array<number>(16).fill(1), ...Array<number>(4).fill(2)] },
  });
  const cmd = hexDigitPart(560, 180, FROM_DICT, 'g3d_cmd');
  const chip = busPart('graphics3d', 700, 40, FROM_DICT, 'g3d_chip', {
    configure: (c) => configureG3d(c, { width: 128, height: 128, scale: 1 }),
    state: { labelPos: 'top' },
  });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], cnt, pk(cnt, 'clk'));
  link(rst, rst.outputs[0], cnt, pk(cnt, 'clr'));
  link(cnt, pk(cnt, 'q'), rom, pk(rom, 'a'));
  link(rom, pk(rom, 'd'), split, split.inputs[0]);
  link(split, split.outputs[0], chip, pk(chip, 'data'));
  link(split, split.outputs[1], chip, pk(chip, 'cmd'));
  link(split, split.outputs[1], cmd, pk(cmd, 'in'));
  link(clk, clk.outputs[0], chip, pk(chip, 'clk'));
  link(we, we.outputs[0], chip, pk(chip, 'we'));
  link(rst, rst.outputs[0], chip, pk(chip, 'rst'));
  return {
    id: 'graphics3d_shapes_demo',
    category: 'music_graphics',
    components: [clk, rst, we, cnt, rom, split, cmd, chip],
    wires,
  };
}

function tileSpritePreset(): RawPreset {
  // Tile and sprite graphics processor: its video memory comes loaded with the seaside scene (tileSprite/demo.ts); a
  // ROM sequencer moves it. A 4-bit step counter on the clock and an 8-bit frame counter on the chip's VBLANK output
  // join into the 12-bit address of a 4096 x 29 ROM: frame f's 16 bus writes (ADDR in bits 28:16, DATA in bits
  // 15:0), repeated until the next vertical blank moves on to frame f + 1. The beam runs 8 lines a clock (33 clocks a
  // frame), so at 1000 Hz the scene moves about 30 frames a second; the button resets the chip and both counters
  const clk = busPart('clock', 40, 60, FROM_DICT, 'ts_clk', { state: { frequencyHz: 1000 } });
  const rst = busPart('pushbutton', 40, 200, FROM_DICT, 'ts_rst');
  const we = busPart('vcc', 40, 340, FROM_DICT, 'ts_we');
  const step = busPart('counter', 180, 40, FROM_DICT, 'ts_step', { configure: (c) => configureMem(c, { width: 4 }) });
  const frame = busPart('counter', 180, 260, FROM_DICT, 'ts_frame', { configure: (c) => configureMem(c, { width: 8 }) });
  const join = busPart('splitter', 360, 140, FROM_DICT, 'ts_join', {
    splitter: { incoming: 12, fanout: 2, bitEnd: [...Array<number>(4).fill(1), ...Array<number>(8).fill(2)] },
    rotation: 180,
  });
  const program = tsDemoProgram();
  const pages: Record<string, number[]> = {};
  for (let i = 0; i < program.length; i += MEM_PAGE_SIZE) pages[String(i / MEM_PAGE_SIZE)] = program.slice(i, i + MEM_PAGE_SIZE);
  const rom = busPart('rom', 480, 60, FROM_DICT, 'ts_rom', {
    configure: (c) => configureRam(c, { addrWidth: 12, dataWidth: 29 }),
    state: { memPages: pages },
  });
  const split = busPart('splitter', 700, 80, FROM_DICT, 'ts_split', {
    splitter: { incoming: 29, fanout: 2, appear: 'right', bitEnd: [...Array<number>(16).fill(1), ...Array<number>(13).fill(2)] },
  });
  const chip = busPart('tileSprite', 820, 40, FROM_DICT, 'ts_chip', {
    configure: (c) => {
      const cfg = configureTs(c, { height: 240, scale: 2, limit: 8, timing: -3 });
      const part = cfg.state.part as { run?: unknown };
      return { ...cfg, state: { ...cfg.state, part: { ...part, run: { ctrl: 7, sx: 0, sy: 0, vaddr: 0, line: 0, phase: 0, frame: 0, flags: 0, mem: tsDemoMemory() } } } };
    },
    state: { labelPos: 'top' },
  });
  const { wires, link } = busWires();
  link(clk, clk.outputs[0], step, pk(step, 'clk'));
  link(rst, rst.outputs[0], step, pk(step, 'clr'));
  link(chip, pk(chip, 'vbl'), frame, pk(frame, 'clk'));
  link(rst, rst.outputs[0], frame, pk(frame, 'clr'));
  link(step, pk(step, 'q'), join, join.outputs[0]);
  link(frame, pk(frame, 'q'), join, join.outputs[1]);
  link(join, join.inputs[0], rom, pk(rom, 'a'));
  link(rom, pk(rom, 'd'), split, split.inputs[0]);
  link(split, split.outputs[0], chip, pk(chip, 'din'));
  link(split, split.outputs[1], chip, pk(chip, 'addr'));
  link(clk, clk.outputs[0], chip, pk(chip, 'clk'));
  link(we, we.outputs[0], chip, pk(chip, 'we'));
  link(rst, rst.outputs[0], chip, pk(chip, 'rst'));
  return {
    id: 'tilesprite_seaside_demo',
    category: 'music_graphics',
    components: [clk, rst, we, step, frame, join, rom, split, chip],
    wires,
  };
}

function busAluPreset(): RawPreset {
  const a = busPart('switch', 60, 120, FROM_DICT, 'bal_a', { width: 4, state: { inputValue: 7 } });
  const b = busPart('switch', 60, 220, FROM_DICT, 'bal_b', { width: 4, state: { inputValue: 5 } });
  const op = busPart('switch', 200, 40, FROM_DICT, 'bal_op', { width: 3, state: { inputValue: 0 } });
  const cin = busPart('switch', 60, 320, FROM_DICT, 'bal_cin');
  const alu = busPart('alu', 240, 140, '4-Bit ALU', 'bal_alu', { configure: (c) => configureArith(c, { width: 4 }) });
  const ledF = busPart('led', 460, 120, FROM_DICT, 'bal_ledf', { width: 4 });
  const pF = busPart('probe', 460, 40, FROM_DICT, 'bal_pf', { state: { radix: '10u' } });
  const ledZ = busPart('led', 300, 300, FROM_DICT, 'bal_ledz');
  const ledN = busPart('led', 400, 300, FROM_DICT, 'bal_ledn');
  const ledC = busPart('led', 500, 300, FROM_DICT, 'bal_ledc');
  const ledV = busPart('led', 600, 300, FROM_DICT, 'bal_ledv');
  const { wires, link } = busWires();
  link(a, a.outputs[0], alu, pk(alu, 'a'));
  link(b, b.outputs[0], alu, pk(alu, 'b'));
  link(op, op.outputs[0], alu, pk(alu, 'op'));
  link(cin, cin.outputs[0], alu, pk(alu, 'cin'));
  link(alu, pk(alu, 'out'), ledF, ledF.inputs[0]);
  link(alu, pk(alu, 'out'), pF, pF.inputs[0]);
  link(alu, pk(alu, 'z'), ledZ, ledZ.inputs[0]);
  link(alu, pk(alu, 'n'), ledN, ledN.inputs[0]);
  link(alu, pk(alu, 'c'), ledC, ledC.inputs[0]);
  link(alu, pk(alu, 'v'), ledV, ledV.inputs[0]);
  return {
    id: 'bus_alu4',
    category: 'bus',
    components: [a, b, op, cin, alu, ledF, pF, ledZ, ledN, ledC, ledV],
    wires,
  };
}

/**
 * Standard Circuit Presets from "Sıfırdan İşlemciye" (exported for the router benchmark, tests/router-bench, which
 * routes the presets' wires as written)
 */
export const rawCircuitPresets = (): RawPreset[] => [
  {
    id: 'half_adder',
    category: 'arithmetic',
    components: [
      {
        ...createComponentInstance('switch', 60, 100, FROM_DICT),
        id: 'sw_A',
      },
      {
        ...createComponentInstance('switch', 60, 220, FROM_DICT),
        id: 'sw_B',
      },
      {
        ...createComponentInstance('xor', 260, 90, FROM_DICT),
        id: 'gate_xor',
      },
      {
        ...createComponentInstance('and', 260, 210, FROM_DICT),
        id: 'gate_and',
      },
      {
        ...createComponentInstance('led', 460, 90, FROM_DICT),
        id: 'led_S',
      },
      {
        ...createComponentInstance('led', 460, 210, FROM_DICT),
        id: 'led_C',
      },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'sw_A', fromPinId: 'sw_A_out', toCompId: 'gate_xor', toPinId: 'gate_xor_in0', value: 0 },
      { id: 'w2', fromCompId: 'sw_B', fromPinId: 'sw_B_out', toCompId: 'gate_xor', toPinId: 'gate_xor_in1', value: 0 },
      { id: 'w3', fromCompId: 'sw_A', fromPinId: 'sw_A_out', toCompId: 'gate_and', toPinId: 'gate_and_in0', value: 0 },
      { id: 'w4', fromCompId: 'sw_B', fromPinId: 'sw_B_out', toCompId: 'gate_and', toPinId: 'gate_and_in1', value: 0 },
      { id: 'w5', fromCompId: 'gate_xor', fromPinId: 'gate_xor_out', toCompId: 'led_S', toPinId: 'led_S_in', value: 0 },
      { id: 'w6', fromCompId: 'gate_and', fromPinId: 'gate_and_out', toCompId: 'led_C', toPinId: 'led_C_in', value: 0 },
    ],
  },
  {
    id: 'full_adder',
    category: 'arithmetic',
    components: [
      { ...createComponentInstance('switch', 50, 80, FROM_DICT), id: 'sw_fa_a', state: { on: true } },
      { ...createComponentInstance('switch', 50, 180, FROM_DICT), id: 'sw_fa_b', state: { on: true } },
      { ...createComponentInstance('switch', 50, 280, FROM_DICT), id: 'sw_fa_cin', state: { on: false } },
      { ...createComponentInstance('fullAdder', 260, 150, FROM_DICT), id: 'fa_1' },
      { ...createComponentInstance('led', 480, 110, FROM_DICT), id: 'led_fa_s' },
      { ...createComponentInstance('led', 480, 230, FROM_DICT), id: 'led_fa_cout' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'sw_fa_a', fromPinId: 'sw_fa_a_out', toCompId: 'fa_1', toPinId: 'fa_1_inA', value: 1 },
      { id: 'w2', fromCompId: 'sw_fa_b', fromPinId: 'sw_fa_b_out', toCompId: 'fa_1', toPinId: 'fa_1_inB', value: 1 },
      { id: 'w3', fromCompId: 'sw_fa_cin', fromPinId: 'sw_fa_cin_out', toCompId: 'fa_1', toPinId: 'fa_1_inCin', value: 0 },
      { id: 'w4', fromCompId: 'fa_1', fromPinId: 'fa_1_outS', toCompId: 'led_fa_s', toPinId: 'led_fa_s_in', value: 0 },
      { id: 'w5', fromCompId: 'fa_1', fromPinId: 'fa_1_outCout', toCompId: 'led_fa_cout', toPinId: 'led_fa_cout_in', value: 1 },
    ],
  },
  {
    id: 'xor_gate_internal',
    category: 'basic',
    components: [
      { ...createComponentInstance('switch', 50, 100, FROM_DICT), id: 'in_a' },
      { ...createComponentInstance('switch', 50, 260, FROM_DICT), id: 'in_b' },
      { ...createComponentInstance('not', 200, 70, "NOT A (A')"), id: 'not_a' },
      { ...createComponentInstance('not', 200, 290, "NOT B (B')"), id: 'not_b' },
      { ...createComponentInstance('and', 340, 100, "AND (A'B)"), id: 'and_1' },
      { ...createComponentInstance('and', 340, 250, "AND (AB')"), id: 'and_2' },
      { ...createComponentInstance('or', 490, 180, FROM_DICT), id: 'or_1' },
      { ...createComponentInstance('led', 630, 180, 'XOR LED'), id: 'led_out' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'in_a', fromPinId: 'in_a_out', toCompId: 'not_a', toPinId: 'not_a_in', value: 0 },
      { id: 'w2', fromCompId: 'in_a', fromPinId: 'in_a_out', toCompId: 'and_2', toPinId: 'and_2_in0', value: 0 },
      { id: 'w3', fromCompId: 'in_b', fromPinId: 'in_b_out', toCompId: 'not_b', toPinId: 'not_b_in', value: 0 },
      { id: 'w4', fromCompId: 'in_b', fromPinId: 'in_b_out', toCompId: 'and_1', toPinId: 'and_1_in1', value: 0 },
      { id: 'w5', fromCompId: 'not_a', fromPinId: 'not_a_out', toCompId: 'and_1', toPinId: 'and_1_in0', value: 0 },
      { id: 'w6', fromCompId: 'not_b', fromPinId: 'not_b_out', toCompId: 'and_2', toPinId: 'and_2_in1', value: 0 },
      { id: 'w7', fromCompId: 'and_1', fromPinId: 'and_1_out', toCompId: 'or_1', toPinId: 'or_1_in0', value: 0 },
      { id: 'w8', fromCompId: 'and_2', fromPinId: 'and_2_out', toCompId: 'or_1', toPinId: 'or_1_in1', value: 0 },
      { id: 'w9', fromCompId: 'or_1', fromPinId: 'or_1_out', toCompId: 'led_out', toPinId: 'led_out_in', value: 0 },
    ],
  },
  {
    id: 'mux_2to1',
    category: 'basic',
    components: [
      { ...createComponentInstance('switch', 50, 80, FROM_DICT), id: 'in_d0' },
      { ...createComponentInstance('switch', 50, 220, FROM_DICT), id: 'in_d1' },
      { ...createComponentInstance('switch', 50, 340, FROM_DICT), id: 'in_s' },
      { ...createComponentInstance('not', 200, 340, "NOT S (S')"), id: 'not_s' },
      { ...createComponentInstance('and', 340, 100, "AND (D0·S')"), id: 'and_0' },
      { ...createComponentInstance('and', 340, 240, 'AND (D1·S)'), id: 'and_1' },
      { ...createComponentInstance('or', 480, 170, FROM_DICT), id: 'or_out' },
      { ...createComponentInstance('led', 620, 170, FROM_DICT), id: 'led_y' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'in_d0', fromPinId: 'in_d0_out', toCompId: 'and_0', toPinId: 'and_0_in0', value: 0 },
      { id: 'w2', fromCompId: 'in_d1', fromPinId: 'in_d1_out', toCompId: 'and_1', toPinId: 'and_1_in0', value: 0 },
      { id: 'w3', fromCompId: 'in_s', fromPinId: 'in_s_out', toCompId: 'not_s', toPinId: 'not_s_in', value: 0 },
      { id: 'w4', fromCompId: 'in_s', fromPinId: 'in_s_out', toCompId: 'and_1', toPinId: 'and_1_in1', value: 0 },
      { id: 'w5', fromCompId: 'not_s', fromPinId: 'not_s_out', toCompId: 'and_0', toPinId: 'and_0_in1', value: 0 },
      { id: 'w6', fromCompId: 'and_0', fromPinId: 'and_0_out', toCompId: 'or_out', toPinId: 'or_out_in0', value: 0 },
      { id: 'w7', fromCompId: 'and_1', fromPinId: 'and_1_out', toCompId: 'or_out', toPinId: 'or_out_in1', value: 0 },
      { id: 'w8', fromCompId: 'or_out', fromPinId: 'or_out_out', toCompId: 'led_y', toPinId: 'led_y_in', value: 0 },
    ],
  },
  dFlipFlopPreset(),
  tFlipFlopCounterPreset(),
  {
    id: 'sr_latch_memory',
    category: 'sequential',
    components: [
      { ...createComponentInstance('pushbutton', 50, 80, FROM_DICT), id: 'btn_s' },
      { ...createComponentInstance('pushbutton', 50, 220, FROM_DICT), id: 'btn_r' },
      { ...createComponentInstance('srLatch', 220, 130, FROM_DICT), id: 'sr_latch_1' },
      { ...createComponentInstance('led', 430, 90, FROM_DICT), id: 'led_sr_q' },
      { ...createComponentInstance('led', 430, 210, FROM_DICT), id: 'led_sr_qbar' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'btn_s', fromPinId: 'btn_s_out', toCompId: 'sr_latch_1', toPinId: 'sr_latch_1_inS', value: 0 },
      { id: 'w2', fromCompId: 'btn_r', fromPinId: 'btn_r_out', toCompId: 'sr_latch_1', toPinId: 'sr_latch_1_inR', value: 0 },
      { id: 'w3', fromCompId: 'sr_latch_1', fromPinId: 'sr_latch_1_outQ', toCompId: 'led_sr_q', toPinId: 'led_sr_q_in', value: 0 },
      { id: 'w4', fromCompId: 'sr_latch_1', fromPinId: 'sr_latch_1_outQBar', toCompId: 'led_sr_qbar', toPinId: 'led_sr_qbar_in', value: 1 },
    ],
  },
  decoder2to4Preset(),
  hexDisplayPreset(),
  {
    id: 'tristate_bus',
    category: 'bus',
    components: [
      { ...createComponentInstance('switch', 50, 70, FROM_DICT), id: 'sw_data_a', state: { on: true } },
      { ...createComponentInstance('switch', 50, 190, FROM_DICT), id: 'sw_sel', state: { on: false } },
      { ...createComponentInstance('not', 190, 130, 'NOT SEL'), id: 'not_sel' },
      { ...createComponentInstance('switch', 50, 310, FROM_DICT), id: 'sw_data_b', state: { on: false } },
      { ...createComponentInstance('triState', 310, 70, FROM_DICT), id: 'buf_a' },
      { ...createComponentInstance('triState', 310, 250, FROM_DICT), id: 'buf_b' },
      { ...createComponentInstance('led', 530, 160, FROM_DICT), id: 'bus_led' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'sw_data_a', fromPinId: 'sw_data_a_out', toCompId: 'buf_a', toPinId: 'buf_a_inA', value: 1 },
      { id: 'w2', fromCompId: 'sw_sel', fromPinId: 'sw_sel_out', toCompId: 'not_sel', toPinId: 'not_sel_in', value: 0 },
      { id: 'w3', fromCompId: 'not_sel', fromPinId: 'not_sel_out', toCompId: 'buf_a', toPinId: 'buf_a_inEN', value: 1 },
      { id: 'w4', fromCompId: 'sw_sel', fromPinId: 'sw_sel_out', toCompId: 'buf_b', toPinId: 'buf_b_inEN', value: 0 },
      { id: 'w5', fromCompId: 'sw_data_b', fromPinId: 'sw_data_b_out', toCompId: 'buf_b', toPinId: 'buf_b_inA', value: 0 },
      { id: 'w6', fromCompId: 'buf_a', fromPinId: 'buf_a_outY', toCompId: 'bus_led', toPinId: 'bus_led_in', value: 1 },
      { id: 'w7', fromCompId: 'buf_b', fromPinId: 'buf_b_outY', toCompId: 'bus_led', toPinId: 'bus_led_in', value: 1 },
    ],
  },
  aluConstantsPreset(),
  counterHexPreset(),
  comparatorPreset(),
  priorityEncoderPreset(),
  universalShiftRegisterPreset(),
  ramMemoryPreset(),
  {
    id: 'full_subtractor_demo',
    category: 'arithmetic',
    components: [
      { ...createComponentInstance('switch', 80, 40, FROM_DICT), id: 'fs_sw_a' },
      { ...createComponentInstance('switch', 80, 140, FROM_DICT), id: 'fs_sw_b' },
      { ...createComponentInstance('switch', 80, 240, FROM_DICT), id: 'fs_sw_bin' },
      { ...createComponentInstance('fullSubtractor', 230, 140, FROM_DICT), id: 'fs_core' },
      { ...createComponentInstance('led', 450, 110, FROM_DICT), id: 'fs_led_diff' },
      { ...createComponentInstance('led', 450, 210, FROM_DICT), id: 'fs_led_bout' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'fs_sw_a', fromPinId: 'fs_sw_a_out', toCompId: 'fs_core', toPinId: 'fs_core_inA', value: 0 },
      { id: 'w2', fromCompId: 'fs_sw_b', fromPinId: 'fs_sw_b_out', toCompId: 'fs_core', toPinId: 'fs_core_inB', value: 0 },
      { id: 'w3', fromCompId: 'fs_sw_bin', fromPinId: 'fs_sw_bin_out', toCompId: 'fs_core', toPinId: 'fs_core_inBin', value: 0 },
      { id: 'w4', fromCompId: 'fs_core', fromPinId: 'fs_core_outD', toCompId: 'fs_led_diff', toPinId: 'fs_led_diff_in', value: 0 },
      { id: 'w5', fromCompId: 'fs_core', fromPinId: 'fs_core_outBout', toCompId: 'fs_led_bout', toPinId: 'fs_led_bout_in', value: 0 },
    ],
  },
  {
    id: 'bcd_to_7seg_display_demo',
    category: 'basic',
    components: [
      { ...createComponentInstance('switch', 60, 30, 'A (Bit 0 LSB)'), id: 'bcd_sw_a' },
      { ...createComponentInstance('switch', 60, 130, 'B (Bit 1)'), id: 'bcd_sw_b' },
      { ...createComponentInstance('switch', 60, 230, 'C (Bit 2)'), id: 'bcd_sw_c' },
      { ...createComponentInstance('switch', 60, 330, 'D (Bit 3 MSB)'), id: 'bcd_sw_d' },
      { ...createComponentInstance('bcdTo7Seg', 210, 160, 'BCD/Hex → 7-Seg'), id: 'bcd_chip' },
      { ...createComponentInstance('sevenSegment', 380, 170, FROM_DICT), id: 'bcd_disp' },
    ].map(updatePinPositions),
    wires: [
      { id: 'w1', fromCompId: 'bcd_sw_a', fromPinId: 'bcd_sw_a_out', toCompId: 'bcd_chip', toPinId: 'bcd_chip_inA', value: 0 },
      { id: 'w2', fromCompId: 'bcd_sw_b', fromPinId: 'bcd_sw_b_out', toCompId: 'bcd_chip', toPinId: 'bcd_chip_inB', value: 0 },
      { id: 'w3', fromCompId: 'bcd_sw_c', fromPinId: 'bcd_sw_c_out', toCompId: 'bcd_chip', toPinId: 'bcd_chip_inC', value: 0 },
      { id: 'w4', fromCompId: 'bcd_sw_d', fromPinId: 'bcd_sw_d_out', toCompId: 'bcd_chip', toPinId: 'bcd_chip_inD', value: 0 },
      { id: 'w5', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outA', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inA', value: 0 },
      { id: 'w6', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outB', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inB', value: 0 },
      { id: 'w7', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outC', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inC', value: 0 },
      { id: 'w8', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outD', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inD', value: 0 },
      { id: 'w9', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outE', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inE', value: 0 },
      { id: 'w10', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outF', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inF', value: 0 },
      { id: 'w11', fromCompId: 'bcd_chip', fromPinId: 'bcd_chip_outG', toCompId: 'bcd_disp', toPinId: 'bcd_disp_inG', value: 0 },
    ],
  },
  decoder3to8Preset(),
  sap1Preset(),
  // The RV32I processor template (v2.0 C-2): eight unit ICs, ROM, RAM, MMIO, running the demo program
  { id: 'rv32i_template', category: 'processor', ...rv32iTemplate() },
  // Its game variant (v2.0 D: screen, joystick, buttons, buzzer) and the "build it yourself" circuit (C-6)
  { id: 'rv32i_game', category: 'games', ...rv32iGame() },
  { id: 'rv32i_skeleton', category: 'processor', ...rv32iSkeleton() },
  // The expansion bus with an example peripheral of the user's kind (an IC of standard parts) on slot 0
  { id: 'rv32i_expansion', category: 'processor', ...rv32iExpansionDemo() },
  // The built-in chips attached through the expansion bus with tunnels and glue logic, each running its C sample
  { id: 'rv32i_uart', category: 'processor', timing: 'fast', ...withProgramImage(rv32iUartConsole(), PERIPH_IMAGES.serial) },
  { id: 'rv32i_vga_text', category: 'processor', timing: 'fast', ...withProgramImage(rv32iVgaTextConsole(), PERIPH_IMAGES.vgaText) },
  { id: 'rv32i_tilesprite', category: 'processor', timing: 'fast', ...withProgramImage(rv32iTileSpriteConsole(), PERIPH_IMAGES.tileSprite) },
  // All three on the game console at once (their slots are apart)
  { id: 'rv32i_all_chips', category: 'processor', timing: 'fast', ...withProgramImage(rv32iAllChipsConsole(), PERIPH_IMAGES.allChips) },
  // v4: the template's privileged variant (LDS-M profile, layer T-circuit): CSRs, traps, interrupts, the machine timer
  // and an IRQ input; alone with its demo, and with the UART Terminal running the serial sample
  { id: 'rv32i_priv', category: 'processor', ...rv32iPrivTemplate() },
  { id: 'rv32i_priv_uart', category: 'processor', timing: 'fast', ...withProgramImage(rv32iPrivUartConsole(), PERIPH_IMAGES.serial) },
  // the ROM data port option (loads read the ROM too): the plain template with it, and the privileged one with the
  // UART Terminal (Zephyr's lds_t board)
  { id: 'rv32i_rom', category: 'processor', ...rv32iRomTemplate() },
  { id: 'rv32i_priv_uart_rom', category: 'processor', timing: 'fast', ...withProgramImage(rv32iPrivUartRomConsole(), PERIPH_IMAGES.serial) },
  // v4 track O: the OS machine wired to LEDs, switches, a button and two hex digits through its pins, running its
  // built-in sample (it runs on its own; the circuit has no clock)
  { id: OS_MACHINE_GPIO_PRESET_ID, category: 'os_machine', ...osMachineGpioPreset() },
  // Doom step 2: Doom on the OS machine (profile V), its ELF and WAD fetched from the desktop app when the machine is made
  { id: OS_MACHINE_DOOM_PRESET_ID, category: 'os_machine', ...osMachineDoomPreset() },
  // The Brick Game device, built in six steps (a classic monochrome handheld: 10 x 20 dot field, digits, buttons)
  ...Array.from({ length: BRICK_STEPS }, (_, i) => ({ id: brickPresetId(i + 1), category: 'games' as const, timing: 'fast' as const, ...rv32iBrick(i + 1, undefined, undefined, BRICK_IMAGES[i]) })),
  // A colour falling-blocks game on the tile and sprite chip of the game console, at its own 5 kHz clock
  { id: COLOR_BLOCKS_PRESET_ID, category: 'games', timing: 'fast', ...rv32iColorBlocks(COLOR_BLOCKS_IMAGE) },
  // A snake game in colour on the same console: the head and the tail are sprites that glide from cell to cell
  { id: COLOR_SNAKE_PRESET_ID, category: 'games', timing: 'fast', ...rv32iColorSnake(COLOR_SNAKE_IMAGE) },
  // A brick-breaking game in colour on the same console: the ball and the paddle are sprites
  { id: COLOR_BRICKS_PRESET_ID, category: 'games', timing: 'fast', ...rv32iColorBricks(COLOR_BRICKS_IMAGE) },
  // v3 preview: the template and the game console with every unit IC at gate level, the gate-level ALU alone, the gate
  // library
  { id: RV32I_GATE_TEMPLATE_PRESET_ID, category: 'gate_level', timing: 'fast', ...rv32iGateTemplate() },
  { id: RV32I_GATE_GAME_PRESET_ID, category: 'gate_level', timing: 'fast', ...rv32iGateGamePreset() },
  // v5 GPU stage 1: the gate-level game console with the gate-level 2D GPU on its expansion bus, running its sample
  { id: RV32I_GATE_GPU2D_PRESET_ID, category: 'gate_level', timing: 'fast', ...rv32iGateGpu2dPreset() },
  // v4 preview: the privileged variant (CSRs, traps, interrupts, the timer) with every unit IC at gate level, alone with
  // its demo and with the UART Terminal running the serial sample
  { id: RV32I_GATE_PRIV_PRESET_ID, category: 'gate_level', timing: 'fast', ...rv32iGatePrivTemplate() },
  { id: RV32I_GATE_PRIV_UART_PRESET_ID, category: 'gate_level', timing: 'fast', ...withProgramImage(rv32iGatePrivUartConsole(), PERIPH_IMAGES.serial) },
  // v6: a CPU written in Verilog turned into gate-library ICs (SERV, PicoRV32) in the RV32I console, its Verilog beside
  // it; the ICs load when the preset opens
  { id: RV32I_HDL_SAMPLE_PRESET_IDS.serv, category: 'gate_level', timing: 'fast', ...rv32iHdlSample('serv') },
  { id: RV32I_HDL_SAMPLE_PRESET_IDS.pico, category: 'gate_level', timing: 'fast', ...rv32iHdlSample('pico') },
  { id: 'gate_alu_bench', category: 'gate_level', timing: 'fast', ...gateAluBench() },
  { id: 'gate_library', category: 'gate_level', ...gateLibraryCatalog() },
  // The own-ISA sample processor (v2.0 step B): LDS-16, a 16-bit CPU that is not RISC-V
  { id: 'own_isa_cpu', category: 'processor', ...lds16Preset() },
  chiptuneMusicBoxPreset(),
  chiptuneSynthPreset(),
  dotMatrixPreset(),
  asciiKeyboardPreset(),
  rgbMatrixPreset(),
  graphics3dPreset(),
  // VGA: generator + frame buffer + monitor, the text controller, and both built from standard parts (presets/vga)
  { id: 'vga_test_pattern', category: 'music_graphics', timing: 'fast', ...vgaTestPatternPreset() },
  { id: 'vga_text_demo', category: 'music_graphics', timing: 'fast', ...vgaTextDemoPreset() },
  { id: 'vga_timing_gates', category: 'music_graphics', timing: 'fast', ...vgaTimingGatesPreset() },
  { id: 'vga_text_gates', category: 'music_graphics', timing: 'fast', ...vgaTextGatesPreset() },
  // Tearing on the RGB Video and its fix with the frame latch (FR from an end-of-frame signal), presets/frameLatch
  { id: 'frame_latch_tearing', category: 'music_graphics', timing: 'fast', ...frameLatchPreset(false) },
  { id: 'frame_latch_vsync', category: 'music_graphics', timing: 'fast', ...frameLatchPreset(true) },
  // UART and Terminal (serial monitor), and a UART built from standard parts in three steps
  { id: 'terminal_uart_hello', category: 'serial', ...terminalHelloPreset() },
  { id: 'terminal_uart_echo', category: 'serial', ...terminalEchoPreset() },
  { id: 'uart_gates_tx', category: 'serial', ...uartGatesTxPreset() },
  { id: 'uart_gates_rx', category: 'serial', ...uartGatesRxPreset() },
  { id: 'uart_gates_echo', category: 'serial', ...uartGatesEchoPreset() },
  tileSpritePreset(),
  { id: 'tilesprite_ref_step1', category: 'music_graphics', timing: 'fast', ...tsRefPreset(1) },
  { id: 'tilesprite_ref_step2', category: 'music_graphics', timing: 'fast', ...tsRefPreset(2) },
  busSplitJoinPreset(),
  busAluPreset(),
  busSignExtendPreset(),
  busBitSelectorPreset(),
  busTriStatePreset(),
];

/**
 * The presets with their name, description and part labels in the current UI language (utils/presetLocales). The
 * parts are made once per language; a preset already on the canvas keeps the language it was loaded in.
 */
// In the gallery's category order (sort keeps the list's own order within a category)
const buildCircuitPresets = (): CircuitPreset[] => rawCircuitPresets()
  .sort((a, b) => presetCategoryRank(a.category) - presetCategoryRank(b.category))
  .map((raw) => {
  const parts = new Map<Language, CircuitComponentInstance[]>();
  // routed when first read: all presets' routing took about 3 s of every start (2026-12-25), and a preset that opens
  // is routed again with its parts snapped anyway
  let routed: CircuitWire[] | undefined;
  return {
    id: raw.id,
    get name() {
      return presetText(raw.id).name;
    },
    category: raw.category,
    get description() {
      return presetText(raw.id).description;
    },
    get components() {
      const language = currentLanguage();
      let localized = parts.get(language);
      if (!localized) {
        localized = localizeParts(raw.components, presetText(raw.id, language));
        parts.set(language, localized);
      }
      return localized;
    },
    get wires() {
      return (routed ??= repairWires(raw.wires, raw.components));
    },
    wireCount: raw.wires.length,
    ...(raw.subcircuits ? { subcircuits: raw.subcircuits } : {}),
    ...(raw.loadSubcircuits ? { loadSubcircuits: raw.loadSubcircuits } : {}),
    ...(raw.timing ? { timing: raw.timing } : {}),
    ...(raw.openDialog ? { openDialog: raw.openDialog } : {}),
  };
});

// Building the presets takes seconds (the RV32I ones assemble programs and images). The page builds them as the module
// loads; the simulation worker (simWorker/worker.ts), which never shows one, builds them only if something reads the
// list, so its start does not wait for them
const presetList: CircuitPreset[] = [];
let presetsBuilt = false;
const ensurePresets = (): void => {
  if (presetsBuilt) return;
  presetsBuilt = true;
  presetList.push(...buildCircuitPresets());
};
if (typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope === 'undefined') ensurePresets();
export const CIRCUIT_PRESETS: CircuitPreset[] = new Proxy(presetList, {
  get: (t, k, r) => (ensurePresets(), Reflect.get(t, k, r)),
  has: (t, k) => (ensurePresets(), Reflect.has(t, k)),
  ownKeys: (t) => (ensurePresets(), Reflect.ownKeys(t)),
  getOwnPropertyDescriptor: (t, k) => (ensurePresets(), Reflect.getOwnPropertyDescriptor(t, k)),
});

/**
 * Recursively trace boolean algebraic expressions backwards from an output pin to input switches
 */
/**
 * Names of the input variables (switches, buttons: PartBoolean.variable) as they appear in formulas and truth
 * tables. A part keeps its own label when that label is unique and not a default one (an input part's name in any
 * UI language); the others become A, B, C ... (otherwise every fresh switch is called "Input Switch" and formulas
 * read "Input Switch · Input Switch").
 */
export function getInputSignalNames(components: CircuitComponentInstance[]): Map<string, string> {
  const inputs = components.filter(isInputVariable);
  const defaults = new Set(['', ...allParts().filter((d) => d.boolean?.variable).flatMap((d) => partNamesAll(d.id))]);
  const count = new Map<string, number>();
  for (const c of inputs) {
    const l = (c.label || '').trim();
    count.set(l, (count.get(l) || 0) + 1);
  }
  const keepsLabel = (c: CircuitComponentInstance) => {
    const l = (c.label || '').trim();
    return !defaults.has(l) && count.get(l) === 1;
  };
  const used = new Set(inputs.filter(keepsLabel).map((c) => (c.label || '').trim()));
  let letter = 0;
  const names = new Map<string, string>();
  for (const c of inputs) {
    if (keepsLabel(c)) {
      names.set(c.id, (c.label || '').trim());
      continue;
    }
    let name = '';
    do {
      name = letter < 26 ? String.fromCharCode(65 + letter) : `X${letter - 25}`;
      letter++;
    } while (used.has(name));
    used.add(name);
    names.set(c.id, name);
  }
  return names;
}

// Longest expression kept inline; deeper cones (e.g. a ripple carry built from gates, whose text doubles
// per stage) fall back to the driving part's name instead of growing without bound
const MAX_EXPR_LENGTH = 240;

// A cone that reaches a wide (multi-bit) signal has no single-bit formula: such an output gets no
// expression (the truth table still gives every bit its minimal SOP). Not '?', which the tri-state
// formula uses as its condition operator.
const OPAQUE_EXPR = '\u0000';
// A gate none of whose inputs has a driver has no formula at all (the expression is left
// its output out); a gate reading it skips that input like an open one
const NO_EXPR = '\u0001';
const isWidePin = (p: CircuitPin | undefined) => (p?.width ?? 1) > 1;
interface BooleanExprContext {
  driverOf: (pinId: string) => { comp: CircuitComponentInstance; outIdx: number } | null;
  byId: Map<string, CircuitComponentInstance>;
  inputNames: Map<string, string>;
  memo: Map<string, string>;
}

// Net map built once per circuit: every pin's driving output (tunnels excluded, like the old per-call search)
function createBooleanExprContext(components: CircuitComponentInstance[], wires: CircuitWire[]): BooleanExprContext {
  const parent = new Map<string, string>();
  const findR = (k: string): string => {
    if (!parent.has(k)) parent.set(k, k);
    let c = k;
    while (c !== parent.get(c)) {
      const p = parent.get(c)!;
      parent.set(c, parent.get(p)!);
      c = p;
    }
    return c;
  };
  const unite = (a: string, b: string) => {
    const ra = findR(a);
    const rb = findR(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  components.forEach((c) => {
    [...c.inputs, ...c.outputs].forEach((p) => {
      unite(p.id, `loc_${Math.round(p.x / 10) * 10}_${Math.round(p.y / 10) * 10}`);
    });
  });
  wires.forEach((w) => {
    if (w.fromPinId && w.toPinId) unite(w.fromPinId, w.toPinId);
    if (w.startPoint && w.endPoint) {
      const ks = `loc_${Math.round(w.startPoint.x / 10) * 10}_${Math.round(w.startPoint.y / 10) * 10}`;
      const ke = `loc_${Math.round(w.endPoint.x / 10) * 10}_${Math.round(w.endPoint.y / 10) * 10}`;
      unite(ks, ke);
      if (w.fromPinId) unite(w.fromPinId, ks);
      if (w.toPinId) unite(w.toPinId, ke);
    }
  });
  const driverByRoot = new Map<string, { comp: CircuitComponentInstance; outIdx: number }>();
  for (const c of components) {
    if (getPart(c.type)?.net?.joinKey) continue;
    c.outputs.forEach((o, idx) => {
      const r = findR(o.id);
      if (!driverByRoot.has(r)) driverByRoot.set(r, { comp: c, outIdx: idx });
    });
  }
  return {
    driverOf: (pinId) => driverByRoot.get(findR(pinId)) || null,
    byId: new Map(components.map((c) => [c.id, c])),
    inputNames: getInputSignalNames(components),
    memo: new Map(),
  };
}

function booleanExprOf(
  compId: string,
  pinIndex: number | undefined,
  ctx: BooleanExprContext,
  visited: Set<string>
): string {
  const comp = ctx.byId.get(compId);
  if (!comp) return '?';

  // Parts of the component registry say what kind of formula they have
  const own = getPart(comp.type)?.boolean;
  if (own?.kind === 'source') return own.source?.(comp, ctx.inputNames.get(comp.id)) ?? OPAQUE_EXPR;

  if (own?.kind === 'sink') {
    const inPin = comp.inputs[0];
    if (!inPin) return '?';
    if (isWidePin(inPin)) return OPAQUE_EXPR;
    const driver = ctx.driverOf(inPin.id);
    if (!driver) return '0';
    if (visited.has(comp.id)) return '...';
    const nextVisited = new Set(visited);
    nextVisited.add(comp.id);
    return booleanExprOf(driver.comp.id, driver.outIdx, ctx, nextVisited);
  }

  if (visited.has(comp.id)) return '...';
  if (
    own?.kind === 'bus' ||
    (pinIndex !== undefined && isWidePin(comp.outputs[pinIndex])) ||
    comp.inputs.some(isWidePin)
  ) {
    return OPAQUE_EXPR;
  }
  // A cone without feedback has the same text whichever path reached it, so it is computed once
  const memoKey = `${comp.id}#${pinIndex ?? ''}`;
  const cached = ctx.memo.get(memoKey);
  if (cached !== undefined) return cached;
  const newVisited = new Set(visited);
  newVisited.add(comp.id);

  let hitLoop = false;
  // Formula of an input; null when nothing drives it (or its driver has no formula)
  const traceInput = (inputPinId: string): string | null => {
    const driver = ctx.driverOf(inputPinId);
    if (!driver) return null;
    const e = booleanExprOf(driver.comp.id, driver.outIdx, ctx, newVisited);
    if (e.includes('...')) hitLoop = true;
    return e === NO_EXPR ? null : e;
  };

  const negated = comp.state.negated ?? [];
  const traced = comp.inputs.map((p, i) => {
    const e = traceInput(p.id);
    return e !== null && negated.includes(i) ? (/^[A-Za-z0-9_]+$/.test(e) ? `${e}'` : `(${e})'`) : e;
  });
  let inputExprs: string[];
  if (own?.openInputs === 'skip') {
    // Like the simulator, a gate leaves inputs without a driver out
    inputExprs = traced.filter((e): e is string => e !== null);
    if (inputExprs.length === 0) return NO_EXPR;
  } else if (own?.openInputs === 'single' && traced[0] === null) {
    return NO_EXPR;
  } else {
    // Other parts read a fixed level (or x) on an open input; a driver without a formula hides the cone
    if (traced.some((e, i) => e === null && ctx.driverOf(comp.inputs[i].id))) return OPAQUE_EXPR;
    inputExprs = traced.map((e) => e ?? '0');
  }
  if (inputExprs.some((e) => e.includes(OPAQUE_EXPR))) return OPAQUE_EXPR;

  // A registry logic part writes its own formula (null = none); other parts are named
  if (!own?.expr) return `${comp.label || comp.type}`;
  const e = own.expr(comp, pinIndex, inputExprs, traced);
  if (e === null) return OPAQUE_EXPR;
  let result = e;
  if (result.length > MAX_EXPR_LENGTH) result = `${comp.label || comp.type}`;
  // Text that cut a feedback loop depends on where the loop was entered, so it is not reused
  if (!hitLoop) ctx.memo.set(memoKey, result);
  return result;
}

export function generateBooleanExpression(
  compId: string,
  pinIndex: number | undefined,
  components: CircuitComponentInstance[],
  wires: CircuitWire[]
): string {
  const expr = booleanExprOf(compId, pinIndex, createBooleanExprContext(components, wires), new Set());
  return expr.includes(OPAQUE_EXPR) || expr === NO_EXPR ? '?' : expr;
}

// Observable outputs of a circuit: LEDs, probes, buzzers (registry sinks) and every output pin of the logic parts
// (splitter ends and tunnels excluded: they only re-route bits that are already shown elsewhere)
function getObservableOutputs(components: CircuitComponentInstance[]) {
  const outputList: { id: string; name: string; compId: string; pinIndex?: number; width: number }[] = [];
  components.forEach((c) => {
    // A registry part: a sink (an LED, a probe, a buzzer) shows what drives its input, a source has no output to show
    const own = getPart(c.type)?.boolean;
    if (own?.kind === 'source') return;
    if (own?.kind === 'sink') {
      outputList.push({
        id: c.id,
        name: c.label || (own.sinkName ?? 'Prob'),
        compId: c.id,
        width: c.inputs[0]?.width ?? 1,
      });
    } else if (
      !own?.hidden &&
      c.outputs.length > 0 &&
      !getPart(c.type)?.net?.passive &&
      !getPart(c.type)?.net?.joinKey
    ) {
      c.outputs.forEach((pin, pIdx) => {
        outputList.push({
          id: pin.id,
          name: `${c.label || c.type}.${pin.name}`,
          compId: c.id,
          pinIndex: pIdx,
          width: pin.width ?? 1,
        });
      });
    }
  });
  // An LED or probe is what the user chose to watch, and it repeats the output of the part that drives it
  // (a full adder chip's .S next to the S LED), so a circuit that has any sink lists only its sinks
  const sinks = outputList.filter((o) => o.pinIndex === undefined);
  if (sinks.length > 0) outputList.splice(0, outputList.length, ...sinks);
  // Names key the expression maps and label the table columns, so two LEDs both called "LED" get "LED (2)"
  const seen = new Map<string, number>();
  outputList.forEach((o) => {
    const k = (seen.get(o.name) || 0) + 1;
    seen.set(o.name, k);
    if (k > 1) o.name = `${o.name} (${k})`;
  });
  return outputList;
}

/**
 * Boolean expression of every observable output, keyed by output name. Needs no simulation, so the
 * canvas formula HUD can use it without building the whole truth table. Outputs wider than 1 bit, and
 * single bits whose cone reaches a bus, have no single formula and are left out.
 */
export function generateBooleanExpressions(
  components: CircuitComponentInstance[],
  wires: CircuitWire[]
): { [outputName: string]: string } {
  const ctx = createBooleanExprContext(components, wires);
  const booleanExpressions: { [outputName: string]: string } = {};
  getObservableOutputs(components).forEach((out) => {
    if (out.width > 1) return;
    const expr = booleanExprOf(out.compId, out.pinIndex, ctx, new Set());
    if (expr && expr !== '?' && expr !== '0' && expr !== NO_EXPR && !expr.includes(OPAQUE_EXPR)) {
      booleanExpressions[out.name] = expr;
    }
  });
  return booleanExpressions;
}

// Input bits a truth table sweeps (2^8 = 256 rows) and the most it minimises
export const MAX_TRUTH_TABLE_INPUT_BITS = 8;
export const MAX_MINIMIZE_INPUT_BITS = 6;

// An input variable of the formulas and the truth table (a switch, a push button)
export const isInputVariable = (c: CircuitComponentInstance): boolean => !!getPart(c.type)?.boolean?.variable;

// Bit width of an input source as the truth table drives it (a push button is always 1 bit)
const truthInputWidth = (c: CircuitComponentInstance) => getPart(c.type)?.boolean?.variable?.width?.(c) ?? 1;

// Bit `bit` of an input source's current value
const truthInputBit = (c: CircuitComponentInstance, bit: number): 0 | 1 =>
  (Math.floor((getPart(c.type)?.boolean?.variable?.value(c) ?? 0) / 2 ** bit) % 2) as 0 | 1;

/**
 * Sets input sources to the bits of one truth-table row. `values` follows `columns` (one entry per bit,
 * MSB first within a part); parts not in `columns` are left as they are.
 */
export function applyTruthTableInputs(
  components: CircuitComponentInstance[],
  columns: TruthTableData['inputs'],
  values: (SignalValue | number)[]
): CircuitComponentInstance[] {
  const byComp = new Map<string, { bit: number; v: 0 | 1 }[]>();
  columns.forEach((col, k) => {
    if (!col.compId || k >= values.length) return;
    const list = byComp.get(col.compId) || [];
    list.push({ bit: col.bit ?? 0, v: values[k] === 1 ? 1 : 0 });
    byComp.set(col.compId, list);
  });
  return components.map((c) => {
    const bits = byComp.get(c.id);
    const variable = getPart(c.type)?.boolean?.variable;
    if (!bits || !variable) return c;
    let n = variable.value(c);
    for (const { bit, v } of bits) n += (v - (Math.floor(n / 2 ** bit) % 2)) * 2 ** bit;
    return variable.set(c, n);
  });
}

/**
 * Automatically compute Truth Table (2^N combinations) for canvas circuit. Like a circuit analyzer's
 * Analyze.computeTable, a wide input or output is one column per bit, MSB first.
 */
export function generateTruthTable(
  components: CircuitComponentInstance[],
  wires: CircuitWire[]
): TruthTableData | null {
  // 1. Identify input switches & buttons
  const switchComps = components.filter(isInputVariable);
  if (switchComps.length === 0) return null;

  // 2. Identify observable outputs (LEDs, Probes, Buzzer, or output pins of gates/blocks)
  const outputList = getObservableOutputs(components);

  if (outputList.length === 0) return null;

  const inputNames = getInputSignalNames(components);
  const nameOf = (s: CircuitComponentInstance) => inputNames.get(s.id) || te('truthTable.inputFallback');

  // Whole parts, in canvas order, while their bits fit; a part that does not fit and every part after
  // it keep their current value
  const activeSwitches: CircuitComponentInstance[] = [];
  let inputBits = 0;
  for (const s of switchComps) {
    const w = truthInputWidth(s);
    if (inputBits + w > MAX_TRUTH_TABLE_INPUT_BITS) break;
    activeSwitches.push(s);
    inputBits += w;
  }

  const inputColumns: TruthTableData['inputs'] = [];
  activeSwitches.forEach((s) => {
    const w = truthInputWidth(s);
    const name = nameOf(s);
    for (let b = w - 1; b >= 0; b--) {
      inputColumns.push(
        w > 1
          ? { id: `${s.id}#${b}`, name: `${name}[${b}]`, compId: s.id, bit: b, group: name, width: w }
          : { id: s.id, name, compId: s.id, bit: 0 }
      );
    }
  });
  const outputColumns: TruthTableData['outputs'] = [];
  outputList.forEach((o) => {
    for (let b = o.width - 1; b >= 0; b--) {
      outputColumns.push(
        o.width > 1
          ? { id: `${o.id}#${b}`, name: `${o.name}[${b}]`, compId: o.compId, bit: b, group: o.name, width: o.width }
          : { id: o.id, name: o.name, compId: o.compId, bit: 0 }
      );
    }
  });

  const notes: string[] = [];
  const restSwitches = switchComps.slice(activeSwitches.length);
  if (restSwitches.length > 0) {
    notes.push(
      te('truthTable.capped', {
        max: MAX_TRUTH_TABLE_INPUT_BITS,
        rest: restSwitches
          .map((s) => (truthInputWidth(s) > 1 ? `${nameOf(s)} (${truthInputWidth(s)} bit)` : nameOf(s)))
          .join(', '),
      })
    );
  }
  if (inputColumns.length === 0) {
    return { inputs: [], outputs: outputColumns, rows: [], notes };
  }

  const numCombinations = Math.pow(2, inputColumns.length);
  const rows: TruthTableData['rows'] = [];

  // Determine current live inputs
  const switchById = new Map(activeSwitches.map((s) => [s.id, s]));
  const currentInputs = inputColumns.map((col) => truthInputBit(switchById.get(col.compId!)!, col.bit ?? 0));

  for (let i = 0; i < numCombinations; i++) {
    // Generate binary representation
    const inputVals: SignalValue[] = [];
    for (let bit = inputColumns.length - 1; bit >= 0; bit--) {
      inputVals.push(((i >> bit) & 1) as SignalValue);
    }

    // Clone components with new input switch states
    const testComps = applyTruthTableInputs(components, inputColumns, inputVals);

    const sim = simulateCircuit(testComps, wires);
    const simById = new Map(sim.components.map((c) => [c.id, c]));

    // Read outputs: an oscillating row is '@' in
    // every column, E is a conflict, X / Z are don't cares
    const outputVals: TruthTableEntry[] = [];
    outputList.forEach((out) => {
      const found = simById.get(out.compId);
      let pin: CircuitPin | undefined;
      if (found && getPart(found.type)?.boolean?.kind === 'sink') {
        pin = found.inputs[0];
      } else if (found && out.pinIndex !== undefined) {
        pin = found.outputs[out.pinIndex];
      }
      for (let b = out.width - 1; b >= 0; b--) {
        if (sim.oscillating) {
          outputVals.push('@');
          continue;
        }
        const v = out.width > 1 ? pin?.bits?.[b] : pin?.value;
        outputVals.push(v === 1 ? 1 : v === 0 ? 0 : v === 'E' ? 'E' : '-');
      }
    });

    const isCurrent = inputVals.every((v, idx) => v === currentInputs[idx]);

    rows.push({
      inputValues: inputVals,
      outputValues: outputVals,
      isCurrentState: isCurrent,
    });
  }

  // Extract Boolean algebraic expression for each output
  const booleanExpressions = generateBooleanExpressions(components, wires);

  // Extract minimal SOP expressions via Quine-McCluskey
  const minimalExpressions: {
    [outputName: string]: {
      expression: string;
      primeImplicants: string[];
      essentialImplicants: string[];
    };
  } = {};

  if (inputColumns.length <= MAX_MINIMIZE_INPUT_BITS) {
    const varNames = inputColumns.map((c) => c.name);
    outputColumns.forEach((out, outIdx) => {
      const { minterms, dontCares } = truthTableColumnTerms(rows, outIdx);
      minimalExpressions[out.name] = minimizeBooleanExpression(varNames, minterms, dontCares);
    });
  } else {
    notes.push(
      te('truthTable.noMinimize', { bits: inputColumns.length, max: MAX_MINIMIZE_INPUT_BITS })
    );
  }

  const stateful = components.filter(
    (c) => COMPONENT_CATALOG[c.type]?.category === 'sequential'
  );
  if (stateful.length > 0) {
    notes.push(
      te('truthTable.stateful', {
        parts: `${stateful.map((c) => c.label || c.type).slice(0, 3).join(', ')}${stateful.length > 3 ? '…' : ''}`,
      })
    );
  }

  return {
    inputs: inputColumns,
    outputs: outputColumns,
    booleanExpressions,
    minimalExpressions,
    rows,
    notes,
  };
}

/**
 * Minterms and don't cares of one truth-table output column. Like a circuit analyzer's
 * Implicant.computeMinimal, every cell that is not 0 or 1 ('-', 'E', '@') is a don't care.
 */
export function truthTableColumnTerms(
  rows: TruthTableData['rows'],
  outIdx: number
): { minterms: number[]; dontCares: number[] } {
  const minterms: number[] = [];
  const dontCares: number[] = [];
  rows.forEach((r, rIdx) => {
    const v = r.outputValues[outIdx];
    if (v === 1) minterms.push(rIdx);
    else if (v !== 0) dontCares.push(rIdx);
  });
  return { minterms, dontCares };
}

/**
 * Quine-McCluskey algorithmic minimization for up to 6 variables
 * Computes Prime Implicants, Essential Prime Implicants, and minimal Sum of Products (SOP).
 */
export function minimizeBooleanExpression(
  varNames: string[],
  minterms: number[],
  dontCares: number[] = []
): {
  expression: string;
  primeImplicants: string[];
  essentialImplicants: string[];
} {
  const n = varNames.length;
  if (n === 0) return { expression: '0', primeImplicants: [], essentialImplicants: [] };
  if (minterms.length === 0) return { expression: '0', primeImplicants: [], essentialImplicants: [] };
  const allTerms = Array.from(new Set([...minterms, ...dontCares]));
  if (allTerms.length === Math.pow(2, n)) {
    return { expression: '1', primeImplicants: ['1'], essentialImplicants: ['1'] };
  }

  let terms = allTerms.map((m) => ({
    mask: m.toString(2).padStart(n, '0'),
    minterms: [m],
    combined: false,
  }));

  const primeImplicants: { mask: string; minterms: number[] }[] = [];

  while (terms.length > 0) {
    const groups: { [weight: number]: typeof terms } = {};
    for (let i = 0; i <= n; i++) groups[i] = [];
    for (const t of terms) {
      const ones = (t.mask.match(/1/g) || []).length;
      groups[ones].push(t);
    }

    const nextTermsMap = new Map<string, { mask: string; minterms: number[]; combined: boolean }>();
    let anyCombined = false;

    for (let w = 0; w < n; w++) {
      const grp1 = groups[w] || [];
      const grp2 = groups[w + 1] || [];

      for (const t1 of grp1) {
        for (const t2 of grp2) {
          let diffCount = 0;
          let diffIdx = -1;
          for (let k = 0; k < n; k++) {
            if (t1.mask[k] !== t2.mask[k]) {
              if (t1.mask[k] === '-' || t2.mask[k] === '-') {
                diffCount = 999;
                break;
              }
              diffCount++;
              diffIdx = k;
            }
          }

          if (diffCount === 1) {
            t1.combined = true;
            t2.combined = true;
            anyCombined = true;
            const newMask = t1.mask.substring(0, diffIdx) + '-' + t1.mask.substring(diffIdx + 1);
            if (!nextTermsMap.has(newMask)) {
              const combinedMinterms = Array.from(new Set([...t1.minterms, ...t2.minterms])).sort(
                (a, b) => a - b
              );
              nextTermsMap.set(newMask, {
                mask: newMask,
                minterms: combinedMinterms,
                combined: false,
              });
            }
          }
        }
      }
    }

    for (const t of terms) {
      if (!t.combined) {
        if (!primeImplicants.some((pi) => pi.mask === t.mask)) {
          primeImplicants.push({ mask: t.mask, minterms: t.minterms });
        }
      }
    }

    if (!anyCombined) break;
    terms = Array.from(nextTermsMap.values());
  }

  const targetMinterms = minterms.slice().sort((a, b) => a - b);

  function covers(mask: string, minterm: number) {
    const bin = minterm.toString(2).padStart(n, '0');
    for (let i = 0; i < n; i++) {
      if (mask[i] !== '-' && mask[i] !== bin[i]) return false;
    }
    return true;
  }

  const essentialPIs: typeof primeImplicants = [];
  const coveredMinterms = new Set<number>();

  for (const m of targetMinterms) {
    const covering = primeImplicants.filter((pi) => covers(pi.mask, m));
    if (covering.length === 1) {
      const epi = covering[0];
      if (!essentialPIs.some((e) => e.mask === epi.mask)) {
        essentialPIs.push(epi);
        for (const cm of targetMinterms) {
          if (covers(epi.mask, cm)) coveredMinterms.add(cm);
        }
      }
    }
  }

  const remainingMinterms = targetMinterms.filter((m) => !coveredMinterms.has(m));
  const chosenPIs = [...essentialPIs];

  // Exact cover of what the essentials leave: branch on the uncovered minterm with the fewest candidate PIs,
  // prune by the best term count so far (ties: fewer literals). A greedy "covers most" pick is not minimal
  // (about 2% of random 4-variable functions got an extra term or literals).
  if (remainingMinterms.length > 0) {
    const nonEssentialPIs = primeImplicants.filter(
      (pi) => !essentialPIs.some((e) => e.mask === pi.mask) && remainingMinterms.some((m) => covers(pi.mask, m))
    );
    const literals = (pi: { mask: string }) => pi.mask.split('').filter((ch) => ch !== '-').length;
    const coverOf = new Map(nonEssentialPIs.map((pi) => [pi, new Set(remainingMinterms.filter((m) => covers(pi.mask, m)))]));
    const pisOf = new Map(remainingMinterms.map((m) => [m, nonEssentialPIs.filter((pi) => coverOf.get(pi)!.has(m))]));
    // Start from the greedy cover, so the search only has to beat it
    let best: typeof primeImplicants = [];
    {
      let left = [...remainingMinterms];
      while (left.length > 0) {
        let top = nonEssentialPIs[0];
        let topN = -1;
        for (const pi of nonEssentialPIs) {
          const k = left.filter((m) => coverOf.get(pi)!.has(m)).length;
          if (k > topN || (k === topN && literals(pi) < literals(top))) {
            top = pi;
            topN = k;
          }
        }
        best.push(top);
        left = left.filter((m) => !coverOf.get(top)!.has(m));
      }
    }
    let bestLits = best.reduce((sum, pi) => sum + literals(pi), 0);
    // Lower bound: minterms no single PI covers two of, each needs its own term
    const lowerBound = (uncovered: number[]) => {
      const chosen: number[] = [];
      for (const m of uncovered) {
        if (chosen.every((c) => !pisOf.get(m)!.some((pi) => coverOf.get(pi)!.has(c)))) chosen.push(m);
      }
      return chosen.length;
    };
    const pick: typeof primeImplicants = [];
    const search = (uncovered: number[], lits: number) => {
      if (uncovered.length === 0) {
        if (pick.length < best.length || (pick.length === best.length && lits < bestLits)) {
          best = [...pick];
          bestLits = lits;
        }
        return;
      }
      if (pick.length + lowerBound(uncovered) > best.length) return;
      let options = pisOf.get(uncovered[0])!;
      for (const m of uncovered) {
        const o = pisOf.get(m)!;
        if (o.length < options.length) options = o;
      }
      options = [...options].sort((x, y) => {
        const cx = uncovered.filter((m) => coverOf.get(x)!.has(m)).length;
        const cy = uncovered.filter((m) => coverOf.get(y)!.has(m)).length;
        return cy - cx || literals(x) - literals(y);
      });
      for (const pi of options) {
        pick.push(pi);
        search(
          uncovered.filter((m) => !coverOf.get(pi)!.has(m)),
          lits + literals(pi)
        );
        pick.pop();
      }
    };
    search(remainingMinterms, 0);
    chosenPIs.push(...best);
  }

  // Single letters are written side by side (AB'C); with longer input names ("Cin", "A0 (LSB)") that would be
  // unreadable, so the literals are joined with a dot
  const joiner = varNames.some((v) => v.length > 1) ? '·' : '';
  function maskToExpression(mask: string) {
    const lits: string[] = [];
    for (let i = 0; i < n; i++) {
      const bit = mask[i];
      const v = varNames[i] || `X${i}`;
      if (bit === '1') {
        lits.push(v);
      } else if (bit === '0') {
        lits.push(`${v}'`);
      }
    }
    return lits.length === 0 ? '1' : lits.join(joiner);
  }

  const termsExpr = chosenPIs.map((pi) => maskToExpression(pi.mask));
  const finalExpr = termsExpr.length > 0 ? termsExpr.join(' + ') : '0';

  return {
    expression: finalExpr,
    // A prime made only of don't cares covers no required 1, so it is not listed
    primeImplicants: primeImplicants
      .filter((pi) => targetMinterms.some((m) => covers(pi.mask, m)))
      .map((pi) => maskToExpression(pi.mask)),
    essentialImplicants: essentialPIs.map((pi) => maskToExpression(pi.mask)),
  };
}

export interface ASTNode {
  type: 'var' | 'not' | 'and' | 'or' | 'xor';
  name?: string;
  children?: ASTNode[];
  child?: ASTNode;
}

/**
 * Tokenize and parse a boolean algebraic expression into an AST
 * Supports:
 * - Literals / Variables: A, B, C, X1, etc.
 * - Infix OR: +, |
 * - Infix XOR: ^, ⊕
 * - Infix AND: *, ·, &, or adjacent terms (e.g. AB)
 * - Infix / Postfix NOT: A' or !A, ~A
 * - Parentheses: ( ... )
 */
export function parseBooleanExpression(rawExpr: string): ASTNode {
  let expr = rawExpr.trim();
  const eqIdx = expr.indexOf('=');
  if (eqIdx !== -1) {
    expr = expr.substring(eqIdx + 1).trim();
  }

  expr = expr
    .replace(/·/g, '*')
    .replace(/⊕/g, '^')
    .replace(/¬/g, '!')
    .replace(/\s+/g, ' ')
    .trim();

  type Token = { type: 'var' | 'op' | 'lparen' | 'rparen' | 'postnot'; value: string };
  const tokens: Token[] = [];
  let i = 0;

  while (i < expr.length) {
    const ch = expr[i];
    if (ch === ' ') {
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(' });
      i++;
    } else if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')' });
      i++;
    } else if (ch === "'") {
      tokens.push({ type: 'postnot', value: "'" });
      i++;
    } else if (ch === '+' || ch === '^' || ch === '*' || ch === '&' || ch === '|' || ch === '!' || ch === '~') {
      tokens.push({ type: 'op', value: ch === '&' ? '*' : ch === '|' ? '+' : ch === '~' ? '!' : ch });
      i++;
    } else if (ch === '⊙') {
      tokens.push({ type: 'op', value: 'xnor' });
      i++;
    } else if (/[A-Za-z0-9_]/.test(ch)) {
      let word = '';
      while (i < expr.length && /[A-Za-z0-9_]/.test(expr[i])) {
        word += expr[i];
        i++;
      }
      const kw = word.toUpperCase();
      if (kw === 'AND') tokens.push({ type: 'op', value: '*' });
      else if (kw === 'OR') tokens.push({ type: 'op', value: '+' });
      else if (kw === 'XOR') tokens.push({ type: 'op', value: '^' });
      else if (kw === 'XNOR') tokens.push({ type: 'op', value: 'xnor' });
      else if (kw === 'NOT') tokens.push({ type: 'op', value: '!' });
      else if (/^[A-Za-z]+$/.test(word)) {
        // Textbook notation: "AB'C" is A·B'·C (the K-map and truth table write their results this way);
        // names with digits/underscores (X1, IN_A) stay single variables
        for (const letter of word) tokens.push({ type: 'var', value: letter });
      } else if (/^[01]+$/.test(word)) {
        for (const digit of word) tokens.push({ type: 'var', value: digit });
      } else {
        tokens.push({ type: 'var', value: word });
      }
    } else {
      i++;
    }
  }

  const expandedTokens: Token[] = [];
  for (let j = 0; j < tokens.length; j++) {
    const cur = tokens[j];
    expandedTokens.push(cur);

    if (j < tokens.length - 1) {
      const next = tokens[j + 1];
      const curCanEnd = cur.type === 'var' || cur.type === 'rparen' || cur.type === 'postnot';
      const nextCanStart = next.type === 'var' || next.type === 'lparen' || (next.type === 'op' && next.value === '!');
      if (curCanEnd && nextCanStart) {
        expandedTokens.push({ type: 'op', value: '*' });
      }
    }
  }

  let pos = 0;

  function peek(): Token | undefined {
    return expandedTokens[pos];
  }

  function consume(expected?: string): Token {
    const t = expandedTokens[pos++];
    if (!t) throw new Error(te('expression.unexpectedEnd'));
    if (expected && t.value !== expected) {
      throw new Error(te('expression.expectedFound', { expected, found: t.value }));
    }
    return t;
  }

  function parseOr(): ASTNode {
    let node = parseXor();
    while (peek() && peek()!.type === 'op' && peek()!.value === '+') {
      consume('+');
      const right = parseXor();
      if (node.type === 'or' && node.children) {
        node.children.push(right);
      } else {
        node = { type: 'or', children: [node, right] };
      }
    }
    return node;
  }

  function parseXor(): ASTNode {
    let node = parseAnd();
    while (peek() && peek()!.type === 'op' && (peek()!.value === '^' || peek()!.value === 'xnor')) {
      const isXnor = consume().value === 'xnor';
      const right = parseAnd();
      if (isXnor) {
        node = { type: 'not', child: { type: 'xor', children: [node, right] } };
      } else if (node.type === 'xor' && node.children) {
        node.children.push(right);
      } else {
        node = { type: 'xor', children: [node, right] };
      }
    }
    return node;
  }

  function parseAnd(): ASTNode {
    let node = parseUnary();
    while (peek() && peek()!.type === 'op' && peek()!.value === '*') {
      consume('*');
      const right = parseUnary();
      if (node.type === 'and' && node.children) {
        node.children.push(right);
      } else {
        node = { type: 'and', children: [node, right] };
      }
    }
    return node;
  }

  function parseUnary(): ASTNode {
    if (peek() && peek()!.type === 'op' && peek()!.value === '!') {
      consume('!');
      const child = parseUnary();
      return { type: 'not', child };
    }
    return parsePostfix();
  }

  function parsePostfix(): ASTNode {
    let node = parsePrimary();
    while (peek() && peek()!.type === 'postnot') {
      consume("'");
      node = { type: 'not', child: node };
    }
    return node;
  }

  function parsePrimary(): ASTNode {
    const t = peek();
    if (!t) throw new Error(te('expression.expected'));

    if (t.type === 'var') {
      consume();
      return { type: 'var', name: t.value.toUpperCase() };
    }
    if (t.type === 'lparen') {
      consume('(');
      const inner = parseOr();
      consume(')');
      return inner;
    }
    throw new Error(te('expression.badTerm', { term: t.value }));
  }

  return parseOr();
}

export interface SynthesisOptions {
  gateType?: 'standard' | 'nand' | 'nor';
  offsetX?: number;
  offsetY?: number;
  outputLabel?: string;
}

/**
 * Automatically layout and wire a digital circuit from a parsed Boolean AST.
 *
 * - standard: AND / OR / XOR / NOT gates (more than 5 operands are split over several gates)
 * - nand / nor: a real NAND-only / NOR-only network (NOT = NAND(a,a), OR = NAND(a',b'), XOR from 4 NANDs ...),
 *   not just the same gates renamed, which would change the function
 * The network is built first, then every gate is placed in the column of its logic level (inputs left,
 * output right) and stacked inside that column, so no two parts ever share a pin location.
 */
export function synthesizeCircuitFromBooleanExpression(
  rawExpr: string,
  options?: SynthesisOptions
): { components: CircuitComponentInstance[]; wires: CircuitWire[] } {
  const ast = parseBooleanExpression(rawExpr);
  const startX = options?.offsetX ?? 60;
  const startY = options?.offsetY ?? 60;
  const gateMode = options?.gateType ?? 'standard';
  const outLabel = options?.outputLabel ?? te('expression.output');

  // 1. Collect all unique variable names (0 / 1 are constants)
  const varSet = new Set<string>();
  let usesConst = false;
  function collectVars(node: ASTNode) {
    if (node.type === 'var' && node.name) {
      if (node.name === '0' || node.name === '1') usesConst = true;
      else varSet.add(node.name);
    }
    if (node.child) collectVars(node.child);
    if (node.children) node.children.forEach(collectVars);
  }
  collectVars(ast);
  const vars = Array.from(varSet).sort();
  if (vars.length === 0 && !usesConst) {
    throw new Error(te('expression.noVariable'));
  }

  // 2. Build the gate network (positions come later)
  const uid = `syn_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e4)}`;
  type Sig = { compId: string; pinId: string; level: number; key: string };
  interface GateSpec {
    id: string;
    type: ComponentType;
    inputs: Sig[];
    level: number;
  }
  const gates: GateSpec[] = [];
  const sources = new Map<string, { id: string; type: ComponentType; label: string }>();
  const sourceSig = (name: string): Sig => {
    if (!sources.has(name)) {
      const type: ComponentType = name === '0' ? 'gnd' : name === '1' ? 'vcc' : 'switch';
      const id = `${uid}_src_${sources.size}`;
      sources.set(name, { id, type, label: type === 'switch' ? te('expression.input', { name }) : name === '1' ? te('expression.const1') : te('expression.const0') });
    }
    const s = sources.get(name)!;
    return { compId: s.id, pinId: `${s.id}_out`, level: 0, key: `src:${name}` };
  };
  // Identical gates on identical inputs are shared (e.g. one inverter per signal)
  const gateCache = new Map<string, Sig>();
  const gate = (type: ComponentType, inputs: Sig[]): Sig => {
    const cacheKey = `${type}(${inputs.map((i) => i.key).join(',')})`;
    const cached = gateCache.get(cacheKey);
    if (cached) return cached;
    const id = `${uid}_g${gates.length}`;
    const level = Math.max(...inputs.map((i) => i.level)) + 1;
    gates.push({ id, type, inputs, level });
    const sig = { compId: id, pinId: `${id}_out`, level, key: cacheKey };
    gateCache.set(cacheKey, sig);
    return sig;
  };
  // n-ary gate limited to 5 inputs: wider ones are split, keeping the function
  const wide = (type: 'and' | 'or' | 'xor', xs: Sig[]): Sig => {
    if (xs.length === 1) return xs[0];
    if (xs.length <= 5) return gate(type, xs);
    const chunks: Sig[] = [];
    for (let k = 0; k < xs.length; k += 5) chunks.push(wide(type, xs.slice(k, k + 5)));
    return wide(type, chunks);
  };

  const notOf = (a: Sig): Sig => {
    if (gateMode === 'nand') return gate('nand', [a, a]);
    if (gateMode === 'nor') return gate('nor', [a, a]);
    return gate('not', [a]);
  };
  const andOf = (xs: Sig[]): Sig => {
    if (xs.length === 1) return xs[0];
    if (gateMode === 'standard') return wide('and', xs);
    if (gateMode === 'nand') {
      if (xs.length > 5) return andOf([andOf(xs.slice(0, 5)), andOf(xs.slice(5))]);
      return notOf(gate('nand', xs));
    }
    // NOR-only: a·b = (a' + b')'
    if (xs.length > 5) return andOf([andOf(xs.slice(0, 5)), andOf(xs.slice(5))]);
    return gate('nor', xs.map(notOf));
  };
  const orOf = (xs: Sig[]): Sig => {
    if (xs.length === 1) return xs[0];
    if (gateMode === 'standard') return wide('or', xs);
    if (gateMode === 'nor') {
      if (xs.length > 5) return orOf([orOf(xs.slice(0, 5)), orOf(xs.slice(5))]);
      return notOf(gate('nor', xs));
    }
    // NAND-only: a + b = (a'·b')'
    if (xs.length > 5) return orOf([orOf(xs.slice(0, 5)), orOf(xs.slice(5))]);
    return gate('nand', xs.map(notOf));
  };
  const xor2 = (a: Sig, b: Sig): Sig => {
    if (gateMode === 'nand') {
      const t = gate('nand', [a, b]);
      return gate('nand', [gate('nand', [a, t]), gate('nand', [b, t])]);
    }
    if (gateMode === 'nor') {
      // 4 NORs give XNOR; one more inverts it
      const t = gate('nor', [a, b]);
      return notOf(gate('nor', [gate('nor', [a, t]), gate('nor', [b, t])]));
    }
    return gate('xor', [a, b]);
  };
  const xorOf = (xs: Sig[]): Sig => {
    if (xs.length === 1) return xs[0];
    if (gateMode === 'standard') return wide('xor', xs);
    return xs.slice(1).reduce((acc, x) => xor2(acc, x), xs[0]);
  };

  const build = (node: ASTNode): Sig => {
    if (node.type === 'var') return sourceSig(node.name!);
    if (node.type === 'not') {
      // Double negation needs no gates
      if (node.child!.type === 'not') return build(node.child!.child!);
      return notOf(build(node.child!));
    }
    const xs = (node.children || []).map(build);
    if (node.type === 'and') return andOf(xs);
    if (node.type === 'or') return orOf(xs);
    return xorOf(xs);
  };
  const root = build(ast);

  // 3. Layout: inputs in column 0, each gate in the column of its level, LED after the last level
  const COL_W = 160;
  const components: CircuitComponentInstance[] = [];
  const wires: CircuitWire[] = [];
  let srcRow = 0;
  for (const name of [...vars, ...(usesConst ? ['0', '1'] : [])]) {
    const s = sources.get(name);
    if (!s) continue;
    components.push(updatePinPositions(createComponentInstance(s.type, startX, startY + srcRow * 80, s.label, s.id)));
    srcRow++;
  }
  const colY = new Map<number, number>();
  let gateNo = 1;
  const placed = new Map<string, CircuitComponentInstance>();
  for (const g of gates) {
    const x = startX + g.level * COL_W;
    const y = colY.get(g.level) ?? startY;
    let comp = createComponentInstance(g.type, x, y, `${g.type.toUpperCase()}_${gateNo++}`, g.id);
    if (g.type !== 'not' && g.inputs.length !== comp.inputs.length) {
      comp.inputs = g.inputs.map((_, k) => ({
        id: `${g.id}_in${k}`,
        name: String.fromCharCode(65 + k),
        type: 'input' as const,
        value: 0 as SignalValue,
        x,
        y,
      }));
      comp.state = { ...comp.state, gateInputsCount: g.inputs.length };
    }
    comp = updatePinPositions(comp);
    colY.set(g.level, y + (COMPONENT_CATALOG[g.type]?.height || 60) + 40);
    placed.set(g.id, comp);
    components.push(comp);
  }
  let wireNo = 0;
  const wireTo = (from: Sig, toComp: CircuitComponentInstance, pinIdx: number) => {
    wires.push({
      id: `${uid}_w${wireNo++}`,
      fromCompId: from.compId,
      fromPinId: from.pinId,
      toCompId: toComp.id,
      toPinId: toComp.inputs[pinIdx].id,
      value: 0,
    });
  };
  for (const g of gates) {
    const comp = placed.get(g.id)!;
    g.inputs.forEach((sig, k) => wireTo(sig, comp, k));
  }

  const rootComp = placed.get(root.compId);
  const ledY = rootComp ? rootComp.y : startY;
  const led = updatePinPositions(createComponentInstance('led', startX + (root.level + 1) * COL_W, ledY, outLabel, `${uid}_out`));
  components.push(led);
  wireTo(root, led, 0);

  const normalizedWires = repairWires(wires, components);
  const sim = simulateCircuit(components, normalizedWires);
  return { components: sim.components, wires: sim.wires };
}
