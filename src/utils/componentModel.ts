// A part on the canvas as the engine and the editor build it: the part catalogue, a new instance, its widths,
// settings and pin positions. The settings of most parts live in their own modules (src/parts); the helpers here
// place the pins after a change, for the canvas, the presets and the .circ importer.
import type { ComponentType, ComponentMetadata, CircuitComponentInstance, CircuitPin } from '../types/circuit';
import { MAX_BIT_WIDTH, type SignalValue } from '../types/logic';
import {
  evaluateSubcircuitStateful,
  getSubcircuitDefinition,
  openSubcircuitTimed,
  peekSubcircuitDefinition,
  subcircuitInternalState,
  subcircuitIsPure,
  subcircuitPortWidth,
  subcircuitPureDeps,
} from './subcircuitManager';
import { subcircuitLayout, type SubcircuitLayout } from './subcircuitAppearance';
import { setComponentBodySizeResolver } from './wiringEngine';
import { configureTtlPins, ttlChipOf } from '../parts';
// (a cycle: the kernel builds on this module's topology; each side uses the other only when it runs)
import {
  setIcHost,
  configureDisplayPins,
  configureDipSwitchPins,
  configureIo5Pins,
  configureVideoPins,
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
  createPart,
  getPart,
  partCatalog,
  partSize,
  widePinWidth,
  withWidePinWidth,
  type RamConfig,
  type VideoConfig,
  type WidePinSide,
} from '../parts';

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
