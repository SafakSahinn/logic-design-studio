// The OS machine's input pins (GPIO in, IRQ0..IRQ7) as the machine takes them (pins.ts, runtime.ts). Apart from
// pins.ts because runtime.ts needs it too (pins.ts imports runtime.ts): a machine made or built anew takes the levels
// the part already shows at once, on the page and during a simulation worker run, since nothing else hands them over
// until the circuit is simulated again (the page) or a snapshot changes the part's inputs (the worker).
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { GPIO_IN_PIN, IRQ_PIN0, IRQ_PINS } from './model';
import type { MachineRuntime } from './runtime';

export const GPIO_BITS = 32;

/** The circuit's levels on GPIO in as the port takes them: the levels, and which bits are driven (0 or 1) */
export function gpioInputs(bits: readonly SignalValue[]): { value: number; driven: number } {
  let value = 0;
  let driven = 0;
  for (let i = 0; i < GPIO_BITS; i++) {
    const b = bits[i];
    if (b === 0 || b === 1) {
      driven |= 1 << i;
      if (b === 1) value |= 1 << i;
    }
  }
  return { value: value >>> 0, driven: driven >>> 0 };
}

/** Hands the circuit's levels to the machine; a change wakes a machine asleep in WFI */
export function applyPins(rt: MachineRuntime, gpio: { value: number; driven: number }, irq: number): void {
  const key = `${gpio.value}:${gpio.driven}:${irq}`;
  if (key === rt.pinsIn) return;
  rt.pinsIn = key;
  rt.machine.setGpioInputs(gpio.value, gpio.driven);
  rt.machine.setIrqInputs(irq);
  rt.runner.wake();
}

/** The levels the part's input pins show (the last simulation's, or a worker snapshot's) handed to its machine */
export function applyPinsOf(rt: MachineRuntime, comp: CircuitComponentInstance): void {
  if (comp.inputs.length <= GPIO_IN_PIN) return;
  const pinBits = (i: number, w: number): SignalValue[] => {
    const p = comp.inputs[i];
    return p?.bits && p.bits.length === w ? p.bits : w === 1 && p ? [p.value] : [];
  };
  let irq = 0;
  for (let i = 0; i < IRQ_PINS && IRQ_PIN0 + i < comp.inputs.length; i++) if (pinBits(IRQ_PIN0 + i, 1)[0] === 1) irq |= 1 << i;
  applyPins(rt, gpioInputs(pinBits(GPIO_IN_PIN, GPIO_BITS)), irq);
}
