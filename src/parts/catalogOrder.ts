// Order of the part catalog (palette, search, every list built from COMPONENT_CATALOG), fixed as it was before Aşama 7e.
//
// Parts moving from the old code into src/parts keep their place here, so the catalog reads the same; a part
// not listed (a new one) comes after these, in registration order. Ids that are not registered are skipped.
export const CATALOG_ORDER: readonly string[] = [
  'switch', 'switchSmall', 'pushbutton', 'clock', 'vcc', 'gnd', 'constant', 'tunnel', 'pullResistor', 'transistor',
  'transmissionGate', 'passSwitch', 'twoWaySwitch', 'slider', 'programmableGenerator', 'twoPinLed', 'toneGenerator',
  'digitalOscilloscope', 'powerOnReset', 'doNotConnect', 'dipSwitch', 'joystick', 'matrixKeypad', 'portIo',
  'binToBcd', 'bcdToSevenSegment', 'rgbVideo', 'graphics3d',
  'vgaTiming', 'vgaMonitor', 'vgaText',
  'keyboard', 'tty', 'telnet', 'realTimeClock', 'asciiKeyboard', 'not',
  'buffer', 'and', 'or', 'nand', 'nor', 'xor', 'xnor', 'oddParity', 'evenParity', 'pla', 'plaRom', 'triState',
  'controlledInverter', 'led', 'probe', 'buzzer', 'hexDigit', 'ledBar', 'dotMatrix', 'rgbLed', 'textLabel', 'image',
  'sevenSegment', 'srLatch', 'halfAdder', 'fullAdder', 'halfSubtractor', 'fullSubtractor', 'bcdTo7Seg', 'splitter4',
  'splitter', 'bitExtender', 'bitSelector', 'multiplexer', 'demultiplexer', 'decoder', 'priorityEncoder', 'adder',
  'subtractor', 'multiplier', 'divider', 'negator', 'absolute', 'comparator', 'minMax', 'shifter', 'squareRoot',
  'exponentiator', 'bitAdder', 'bitFinder', 'alu', 'rangeCheck', 'flipFlopD', 'flipFlopT', 'flipFlopJK', 'flipFlopSR', 'register',
  'counter', 'ram', 'rom', 'dualRam', 'random', 'shiftRegister', 'subcircuit', 'ttl7400', 'ttl7402', 'ttl7404',
  'ttl7405', 'ttl7408', 'ttl7410', 'ttl7411', 'ttl7413', 'ttl7414', 'ttl7418', 'ttl7419', 'ttl7420', 'ttl7421',
  'ttl7424', 'ttl7427', 'ttl7430', 'ttl7432', 'ttl7434', 'ttl7436', 'ttl7438', 'ttl7442', 'ttl7443', 'ttl7444',
  'ttl7447', 'ttl7451', 'ttl7454', 'ttl7458', 'ttl7464', 'ttl7474', 'ttl7476', 'ttl7485', 'ttl7486', 'ttl7487',
  'ttl7493', 'ttl74107', 'ttl74123', 'ttl74125', 'ttl74132', 'ttl74138', 'ttl74139', 'ttl74148', 'ttl74151',
  'ttl74153', 'ttl74157', 'ttl74158', 'ttl74161', 'ttl74163', 'ttl74164', 'ttl74165', 'ttl74166', 'ttl74173',
  'ttl74175', 'ttl74181', 'ttl74182', 'ttl74190', 'ttl74192', 'ttl74193', 'ttl74194', 'ttl74240', 'ttl74241',
  'ttl74244', 'ttl74245', 'ttl74257', 'ttl74259', 'ttl74266', 'ttl74273', 'ttl74283', 'ttl74299', 'ttl74365',
  'ttl74374', 'ttl74377', 'ttl74381', 'ttl74390', 'ttl74393', 'ttl74541', 'ttl74594', 'ttl74595', 'ttl74640',
  'ttl74670', 'ttl74688', 'ttl744017', 'ttl744060', 'ttl744075', 'ttl744094', 'ttl747266', 'blifCircuit',
  'vhdlEntity', 'verilogEntity', 'tclGeneric', 'socBus', 'socMemory', 'rv32im', 'nios2', 'socPio', 'socJtagUart',
  'socVga', 'socDma', 'reptarLocalBus',
  // UART and Terminal (serial monitor)
  'uart',
  'terminal',
];
