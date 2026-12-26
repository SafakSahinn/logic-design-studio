// Ids of the parts that live in the component registry (Aşama 6+).
//
// Adding a part: create src/parts/<id>/, add its id here and import it in src/parts/index.ts.
// The id becomes a member of PartId, the type of every part.
import type { TtlType } from './ttl/ids';

export const PART_IDS = ['blifCircuit', 'vhdlEntity', 'verilogEntity', 'tclGeneric', 'socBus', 'socMemory', 'rv32im', 'nios2', 'socPio', 'socJtagUart', 'socVga', 'socDma', 'reptarLocalBus', 'vcc', 'gnd', 'constant', 'doNotConnect', 'pullResistor', 'tunnel', 'powerOnReset', 'clock', 'programmableGenerator', 'switch', 'switchSmall', 'pushbutton', 'probe', 'slider', 'passSwitch', 'twoWaySwitch', 'bitExtender', 'transistor', 'transmissionGate', 'splitter4', 'splitter', 'triState', 'controlledInverter', 'not', 'buffer', 'and', 'or', 'nand', 'nor', 'xor', 'xnor', 'oddParity', 'evenParity', 'pla', 'plaRom', 'multiplexer', 'demultiplexer', 'decoder', 'priorityEncoder', 'bitSelector', 'adder', 'subtractor', 'negator', 'absolute', 'multiplier', 'divider', 'comparator', 'minMax', 'squareRoot', 'exponentiator', 'shifter', 'bitAdder', 'bitFinder', 'alu', 'rangeCheck', 'halfAdder', 'fullAdder', 'halfSubtractor', 'fullSubtractor', 'srLatch', 'flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR', 'register', 'counter', 'shiftRegister', 'ram', 'rom', 'dualRam', 'random', 'led', 'twoPinLed', 'rgbLed', 'sevenSegment', 'hexDigit', 'ledBar', 'dotMatrix', 'bcdTo7Seg', 'binToBcd', 'bcdToSevenSegment', 'buzzer', 'toneGenerator', 'digitalOscilloscope', 'dipSwitch', 'joystick', 'matrixKeypad', 'portIo', 'realTimeClock', 'keyboard', 'tty', 'asciiKeyboard', 'telnet', 'rgbVideo', 'graphics3d',
  // VGA: timing generator, monitor, text controller
  'vgaTiming', 'vgaMonitor', 'vgaText',
  'textLabel', 'image', 'subcircuit',
  // UART and Terminal (serial monitor)
  'uart',
  'terminal',
  // The OS machine (v4 phase C)
  'osMachine',
] as const;

// Compact variants of the most used parts (src/parts/shared/compactVariant.ts), each listed after its base part
export const COMPACT_PART_IDS = [
  'ledSmall',
  'pushbuttonSmall',
  'clockSmall',
  'probeSmall',
  'notSmall',
  'andSmall',
  'orSmall',
  'nandSmall',
  'norSmall',
  'xorSmall',
  'xnorSmall',
  'sevenSegmentSmall',
] as const;

// Display chips added after the fast-diff baseline (its random circuits leave them out, as the compact variants)
export const DISPLAY_CHIP_IDS = [
  'tileSprite',
] as const;

// The 85 TTL chips are registry parts too: one shared factory registers them (src/parts/ttl), their ids are generated
export type PartId = (typeof PART_IDS)[number] | (typeof COMPACT_PART_IDS)[number] | (typeof DISPLAY_CHIP_IDS)[number] | TtlType;
