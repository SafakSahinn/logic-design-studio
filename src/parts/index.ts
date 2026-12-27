// Entry point of the component registry: importing this module registers every part.
//
// Each part module registers itself (registerPart + registerNamespace) when it is imported, so a new part
// is added by one import line here. The app imports the registry from this file, never from
// ./registry directly, so the parts are always registered before the catalog is built.

import './blifCircuit';
import './vhdlEntity';
import './verilogEntity';
import './tclGeneric';
import './socBus';
import './socMemory';
import './rv32im';
import './nios2';
import './socPio';
import './socJtagUart';
import './socVga';
import './socDma';
import './reptarLocalBus';
// Aşama 0-5 parts moved into the registry (7e)
import './vcc';
import './gnd';
import './constant';
import './doNotConnect';
import './pullResistor';
import './tunnel';
import './powerOnReset';
import './clock';
import './clockSmall';
import './programmableGenerator';
import './switch';
import './switchSmall';
import './pushbutton';
import './pushbuttonSmall';
import './probe';
import './probeSmall';
import './slider';
import './passSwitch';
import './twoWaySwitch';
import './bitExtender';
import './transistor';
import './transmissionGate';
import './splitter4';
import './splitter';
import './triState';
import './controlledInverter';
import './not';
import './buffer';
import './and';
import './or';
import './nand';
import './nor';
import './xor';
import './xnor';
// Compact NOT / AND / OR / NAND / NOR / XOR / XNOR
import './gateSmall';
import './oddParity';
import './evenParity';
import './pla';
import './plaRom';
import './multiplexer';
import './demultiplexer';
import './decoder';
import './priorityEncoder';
import './bitSelector';
import './adder';
import './subtractor';
import './negator';
import './absolute';
import './multiplier';
import './divider';
import './comparator';
import './minMax';
import './squareRoot';
import './exponentiator';
import './shifter';
import './bitAdder';
import './bitFinder';
import './rangeCheck';
import './alu';
import './halfAdder';
import './fullAdder';
import './halfSubtractor';
import './fullSubtractor';
import './srLatch';
import './flipFlopD';
import './flipFlopT';
import './flipFlopJK';
import './flipFlopSR';
import './register';
import './counter';
import './shiftRegister';
import './ram';
import './rom';
import './dualRam';
import './random';
import './led';
import './ledSmall';
import './twoPinLed';
import './rgbLed';
import './sevenSegment';
import './sevenSegmentSmall';
import './hexDigit';
import './ledBar';
import './dotMatrix';
import './bcdTo7Seg';
import './binToBcd';
import './bcdToSevenSegment';
import './buzzer';
import './toneGenerator';
import './digitalOscilloscope';
import './dipSwitch';
import './joystick';
import './matrixKeypad';
import './portIo';
import './realTimeClock';
import './keyboard';
import './tty';
import './asciiKeyboard';
import './telnet';
import './rgbVideo';
import './graphics3d';
// VGA: timing generator, monitor, text controller
import './vgaTiming';
import './vgaMonitor';
import './vgaText';
import './tileSprite';
import './textLabel';
import './image';
import './subcircuit';
import './ttl';
// UART and Terminal (serial monitor)
import './uart';
import './terminal';
// The OS machine (v4 phase C): a free-running RV32IM computer with its own terminal
import './osMachine';

export {
  allParts,
  copyParts,
  createPart,
  getPart,
  hdlTypeName,
  isClockPart,
  partCatalog,
  onSimulationRequest,
  partFixedLabel,
  partName,
  partNamesAll,
  partNamespace,
  partSize,
  partText,
  partTextOptional,
  partToolboxName,
  partsInGroup,
  registerPart,
  requestSimulation,
  syncPartsForRun,
  partsFromWorker,
  toolboxGroupTitle,
  variantsAfterBase,
  PART_TOOLBOX_GROUPS,
} from './registry';
export type {
  CanvasActions,
  DrawContext,
  HdlBit,
  HdlContext,
  HdlLang,
  AnalysisContext,
  DriveContext,
  PartBoolean,
  PartChrono,
  PartChronoRow,
  PartNet,
  HdlPortContext,
  HdlPortSource,
  InnerCircuit,
  InnerPortReader,
  PartHdl,
  PartHdlRole,
  PartAnalysis,
  PartAnalysisRole,
  PartAttrContext,
  PartAttrEdit,
  PartFpga,
  PartInner,
  PartTest,
  PartTestBit,
  PartTick,
  PartVariable,
  PartAttribute,
  PartAttrKind,
  PartAttrOption,
  PartAttrValue,
  PartDefinition,
  PartDialogProps,
  PartEditorProps,
  SimContext,
  ToolboxGroup,
} from './registry';
export { COMPACT_PART_IDS, PART_IDS, type PartId } from './ids';
export { icHost, setIcHost, type IcHost, type IcLayout } from './subcircuit/host';
// Behaviour the app shares with the parts (engine, canvas, .circ import / export)
export { clampBitWidth, maskToWidth, widePinBodySize, widePinWidth, withWidePinWidth, type WidePinSide } from './shared/widePin';
export { drawWidePin } from './shared/widePinDraw';
export { getPorConfig, porSizeOf } from './powerOnReset/model';
export { getClockConfig, resetClockState } from './clock/model';
export { SLIDER_MAX_BITS, configureSlider, getSliderConfig, setSliderPosition, sliderPosition, sliderPositionAt, sliderValue } from './slider/model';
export { configureBitExtender, type ExtendType } from './bitExtender/model';
export { bitSelectorSelectWidth, configureBitSelector } from './bitSelector/model';
export { configureSplitter, getSplitterConfig, splitterDistribution, splitterThreads, type SplitterAppear } from './splitter/model';
export { configureExtraSwitch, getExtraSwitchConfig, twoWayPairSwapped, type ExtraSwitchConfig, type TwoWayMode } from './shared/extraSwitch';
export { floatingSwitchState, nextSwitchBit, switchBits, switchStateFor } from './switch/model';
export { configurePla, getPlaConfig, parsePlaTable, plaTableText, type PlaConfig } from './pla/model';
export { PLA_ROM_MAX, configurePlaRom, getPlaRomConfig, parsePlaRomContents, plaRomContents, type PlaRomConfig } from './plaRom/model';
export {
  ALU_OP_BITS,
  ALU_OPS,
  ARITH_PINS,
  ARITH_TYPES,
  BIT_ADDER_MAX_INPUTS,
  arithGeometry,
  arithLayout,
  arithPinWidth,
  bigToBits,
  bitAdderOutBits,
  bitFinderOutBits,
  bitsToBig,
  bitsToSignedBig,
  configureArithPins,
  getArithConfig,
  getArithMode,
  bitDiff,
  bitSum,
  shifterDistBits,
  type ArithConfig,
  type ArithType,
} from './shared/arith';
export { drawArith } from './shared/arithPart';
export {
  FLIP_FLOP_TYPES,
  LEVEL_TRIGGER_TYPES,
  SHIFT_REGISTER_MAX_LENGTH,
  STD_MEMORY_TYPES,
  clockActs,
  configureMemPins,
  fitBits,
  flipFlopDataKeys,
  getCounterMax,
  getMemConfig,
  getTrigger,
  memDefaults,
  memGeometry,
  memLayout,
  memPinKeys,
  memPinLabel,
  memPinWidth,
  type MemConfig,
  type TriggerMode,
} from './shared/memory';
export { isHdlSignalName, vPowerUpGuard } from './shared/hdlText';
export {
  MEM_PAGE_SIZE,
  RAM_ADDR_MAX,
  RAM_ADDR_MIN,
  RAM_TYPES,
  configureRamPins,
  defaultRamConfig,
  dualRamPinKeys,
  getRamConfig,
  memRead,
  memWrite,
  numBits,
  ramByteEnableCount,
  ramDefaults,
  ramGeometry,
  ramPinKeys,
  ramPinLabel,
  ramPinWidth,
  type RamConfig,
} from './shared/ram';
export { TWO_PIN_LED_DEFAULTS, twoPinLedColor, twoPinLedState, type TwoPinLedState } from './twoPinLed/model';
export { rgbLedBits } from './rgbLed/model';
export {
  IO_DISPLAY_TYPES,
  IO_MAX_SIZE,
  clampIo,
  configureDisplayPins,
  isSevenSegment,
  defaultIoConfig,
  getIoConfig,
  isIoDisplay,
  matrixDots,
  segmentsLit,
  type IoConfig,
  type IoDot,
} from './shared/ioDisplay';
export {
  BFH_TYPES,
  BIN_TO_BCD_DEFAULT_BITS,
  BIN_TO_BCD_MAX_BITS,
  BIN_TO_BCD_MIN_BITS,
  binToBcdBits,
  binToBcdDigits,
  configureBfhPins,
} from './shared/bcd';
export { HEX_7SEG_MAP } from './bcdTo7Seg/model';
export { CHIPTUNE_NOTE_FREQS, CHIPTUNE_NOTE_NAMES } from './buzzer/model';
export {
  TONE_GENERATOR_DEFAULT_VOL_WIDTH,
  TONE_GENERATOR_FREQ_BITS,
  TONE_GENERATOR_PW_BITS,
  configureToneGeneratorPins,
  toneGeneratorSamples,
  toneGeneratorSounding,
  getToneGeneratorConfig,
  type ToneGeneratorChannel,
  type ToneGeneratorConfig,
  type ToneGeneratorWave,
} from './toneGenerator/model';
export {
  OSC_DEFAULT_COLOR,
  OSC_DEFAULT_INPUTS,
  OSC_DEFAULT_STATES,
  OSC_MAX_INPUTS,
  OSC_MAX_STATES,
  OSC_MIN_INPUTS,
  OSC_MIN_STATES,
  configureOscPins,
  getOscConfig,
  oscCycleNumber,
  oscGeometry,
  type OscConfig,
  type OscFrontLines,
} from './digitalOscilloscope/model';
export { configureDipSwitchPins, toggleDipSwitch } from './dipSwitch/model';
export {
  JOYSTICK_RANGE,
  KEYPAD_CUSTOM_KEYS,
  KEYPAD_DEFAULT_CUSTOM,
  KEYPAD_LABELS_PMOD,
  KEYPAD_LABELS_RAW,
  PORT_IO_BUS,
  PORT_IO_MAX,
  configureIo5Pins,
  defaultIo5Config,
  defaultIo5Pins,
  getIo5Config,
  io5Geometry,
  type Io5Config,
} from './shared/io5';
export { joystickValue, setJoystick } from './joystick/model';
export { keypadColumns, keypadLabels, setKeypadKey } from './matrixKeypad/model';
export { portIoPins, portPokeOf, portPokeState, togglePortPin } from './portIo/model';
export { rtcWordsAt } from './realTimeClock/model';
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
  configureIo5cPins,
  defaultIo5c,
  getIo5cConfig,
  io5cGeometry,
  type Io5cConfig,
} from './shared/io5c';
export { keyboardAccepts, keyboardKey, keyboardText, keyboardType, keyboardView } from './keyboard/model';
export { ttyScreen } from './tty/model';
export { TELNET_TX_KEEP, telnetOutgoing, telnetReceive, telnetSent } from './telnet/model';
export {
  VIDEO_COLOR_MODELS,
  VIDEO_PAGE_SIZE,
  VIDEO_RESOLUTIONS,
  VIDEO_SCALE_MAX,
  VIDEO_SIZE_MAX,
  VIDEO_SIZE_MIN,
  configureVideoPins,
  getVideoConfig,
  videoCoordBits,
  videoGeometry,
  videoPixel,
  videoRgb,
  type VideoColorModel,
  type VideoConfig,
} from './rgbVideo/model';
export { PLEXER_MAX_SELECT, PLEXER_TYPES, configurePlexer, getPlexerConfig, plexerLayout, type PlexerConfig, type PlexerType } from './shared/plexer';
export { PG_DEFAULT_STATES, PG_MAX_STATES, PG_MIN_STATES, configurePg, pgStateCount } from './programmableGenerator/model';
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
} from './image/model';
export { IMAGE_EDIT_ATTRIBUTE, IMAGE_SRC_ATTRIBUTE } from './image';
export {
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
} from './textLabel/model';
// The TTL chips' table (the .circ files, the toolbox groups, the 74123 pulse clock), HDL models and settings
export * from './ttl/chips';
export { hasTtlHdl } from './ttl/hdl';
export { ttlGroupTitle, ttlTitle } from './ttl/text';
export { configureTtlPins, getTtlConfig, type TtlConfig } from './ttl/model';
