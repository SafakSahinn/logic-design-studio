// "OS machine: LEDs, switches and a button" (track O): the OS machine (profile T, 1 MHz real-time timebase) wired to
// standard parts through its pins, running the sample "OS machine pins" (src/rv32iProgram/samples/osGpio.ts) as its
// built-in program, which starts by itself:
//   GPIO out 7:0    -> an 8-bit LED (a running light)
//   GPIO out 15:8   -> two hex digits (the button's presses, in BCD)
//   GPIO in 23:16   <- an 8-bit switch (the light's speed; each change is a GPIO interrupt)
//   IRQ0            <- a push button (an external interrupt, PLIC source 24)
// The other GPIO in bits are left open (the joining splitter's other ends float), so those pins read their pull-up.
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { configureIo } from '../../utils/componentModel';
import { configureSplitter } from '../../parts';
import { Sheet } from '../rv32i/sheet';
import { OS_GPIO_ELF } from './gpioDemoElf';

export const OS_MACHINE_GPIO_PRESET_ID = 'os_machine_gpio';

/** The machine's timebase: the sample paces its light by MTIME at 1 MHz */
export const OS_GPIO_TIMEBASE_HZ = 1_000_000;

export function osMachineGpioPreset(elf: string = OS_GPIO_ELF): { components: CircuitComponentInstance[]; wires: CircuitWire[] } {
  const sh = new Sheet('osg');
  // inputs: the switches on GPIO 23:16, the button on IRQ0
  const sw = sh.add('switch', { col: 0, id: 'sw', width: 8, state: { inputValue: 0 } });
  const btn = sh.add('pushbutton', { col: 0, id: 'btn' });
  // GPIO in: bits 15:0 (end 0) and 31:24 (end 2) open, 23:16 (end 1) from the switches
  const bitEnd = Array.from({ length: 32 }, (_, b) => (b < 16 ? 1 : b < 24 ? 2 : 3));
  const join = sh.add('splitter', { col: 1, id: 'in', rotation: 180, configure: (c) => configureSplitter(c, { incoming: 32, fanout: 3, bitEnd }) });
  sh.link([sw, 'out'], [join, 'out1']);
  const m = sh.add('osMachine', {
    col: 2,
    id: 'os',
    state: { part: { profile: 'T', romBytes: 64 * 1024, ramBytes: 64 * 1024, timebaseHz: OS_GPIO_TIMEBASE_HZ, mode: 'bare', bootargs: '', elf, elfName: 'os-gpio.elf', autorun: true } },
  });
  sh.link([join, 'in0'], [m, 'gpioIn']);
  sh.link([btn, 'out'], [m, 'irq0']);
  // GPIO out: 7:0 to the LED, 11:8 and 15:12 to the digits
  sh.col(3);
  const [leds, lo, hi] = sh.slice([m, 'gpioOut'], 32, [[0, 7], [8, 11], [12, 15]]);
  sh.col(4);
  const led = sh.add('led', { id: 'leds', width: 8 });
  sh.link(leds, [led, 'in']);
  const digitHi = sh.add('hexDigit', { id: 'hi', configure: (c) => configureIo(c, { dp: false }) });
  sh.link(hi, [digitHi, 'in']);
  const digitLo = sh.add('hexDigit', { id: 'lo', configure: (c) => configureIo(c, { dp: false }) });
  sh.link(lo, [digitLo, 'in']);
  sh.finish();
  return { components: sh.comps, wires: sh.wires };
}
