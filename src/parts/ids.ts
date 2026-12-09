// Ids of the parts that live in the component registry (Aşama 6+).
//
// Adding a part: create src/parts/<id>/, add its id here and import it in src/parts/index.ts.
// The id becomes a member of ComponentType, so it must not clash with a built-in part type
// (mergePartCatalog() checks this at start-up).
import type { TtlType } from './ttl/ids';

export const PART_IDS = ['blifCircuit', 'vhdlEntity', 'verilogEntity', 'tclGeneric', 'socBus', 'socMemory', 'rv32im', 'nios2', 'socPio', 'socJtagUart', 'socVga', 'socDma', 'reptarLocalBus', 'vcc', 'gnd', 'constant', 'doNotConnect', 'pullResistor', 'tunnel', 'powerOnReset', 'clock', 'programmableGenerator', 'switch', 'pushbutton', 'probe', 'slider', 'passSwitch', 'twoWaySwitch', 'bitExtender', 'transistor', 'transmissionGate', 'splitter4', 'splitter', 'triState', 'controlledInverter', 'not', 'buffer', 'and', 'or', 'nand', 'nor', 'xor', 'xnor', 'oddParity', 'evenParity', 'pla', 'plaRom', 'multiplexer', 'demultiplexer', 'decoder', 'priorityEncoder', 'bitSelector', 'adder', 'subtractor', 'negator', 'absolute', 'multiplier', 'divider', 'comparator', 'minMax', 'squareRoot', 'exponentiator', 'shifter', 'bitAdder', 'bitFinder', 'alu', 'halfAdder', 'fullAdder', 'halfSubtractor', 'fullSubtractor', 'srLatch', 'flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR', 'register', 'counter', 'shiftRegister', 'ram', 'rom', 'dualRam', 'random', 'led', 'twoPinLed', 'rgbLed', 'sevenSegment', 'hexDigit', 'ledBar', 'dotMatrix', 'bcdTo7Seg', 'binToBcd', 'bcdToSevenSegment', 'buzzer', 'evoBuzzer', 'digitalOscilloscope', 'dipSwitch', 'joystick', 'matrixKeypad', 'portIo', 'realTimeClock', 'keyboard', 'tty', 'asciiKeyboard', 'telnet', 'rgbVideo', 'textLabel', 'image', 'subcircuit'] as const;

// The 85 TTL chips are registry parts too: one shared factory registers them (src/parts/ttl), their ids are generated
export type PartId = (typeof PART_IDS)[number] | TtlType;
