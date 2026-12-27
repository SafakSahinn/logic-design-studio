// The OS machine part's pins (v4 leftovers, track O; docs/design/os-machine.md §9): GPIO in (32 bits) and IRQ0..IRQ7
// go into the machine, GPIO out (32 bits) comes from its GPIO port. The machine runs on its own (runner.ts), so the
// two sides meet between its slices, on the page's thread:
//   - simulate() runs whenever the circuit is simulated (the part is volatile): it hands the levels the circuit
//     drives on GPIO in and IRQ0..7 to the machine (only when they changed; a machine asleep in WFI wakes), and drives
//     GPIO out from the port as the last slice left it: a pin whose output is off floats (Z).
//   - the machine asks the canvas to simulate again after a slice that changed the port's outputs (runtime.ts).
// A bit of GPIO in that is not 0 or 1 (open, floating, an error) does not drive its pin: the pin reads its pull-up.
// Fast mode runs the part on the compiled kernel (compileOsMachine: the same as simulate), so a circuit with it stays
// on the kernel, on the page and in the simulation worker. The worker has no machine: it drives GPIO out from the
// copy the page posts, and the page gives the machine the inputs each snapshot shows (pinLink.ts).
import type { CircuitComponentInstance, PinDefinition } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { readBit, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import type { SimContext } from '../registry';
import { BODY_HEIGHT, GPIO_IN_PIN, GPIO_IN_X, GPIO_OUT_X, IRQ_DX, IRQ_PIN0, IRQ_PINS, IRQ_X0 } from './model';
import { mirroredOut } from './pinLink';
import { peekMachine, type MachineRuntime } from './runtime';

const GPIO_BITS = 32;

/** The pins of a new part: GPIO in, IRQ0..IRQ7 (inputs, in that order), GPIO out */
export const OS_MACHINE_INPUTS: PinDefinition[] = [
  { id: 'gpioIn', name: 'GPIO in', type: 'input', relX: GPIO_IN_X, relY: BODY_HEIGHT, width: GPIO_BITS },
  ...Array.from({ length: IRQ_PINS }, (_, i): PinDefinition => ({ id: `irq${i}`, name: `IRQ${i}`, type: 'input', relX: IRQ_X0 + IRQ_DX * i, relY: BODY_HEIGHT })),
];
export const OS_MACHINE_OUTPUTS: PinDefinition[] = [{ id: 'gpioOut', name: 'GPIO out', type: 'output', relX: GPIO_OUT_X, relY: BODY_HEIGHT, width: GPIO_BITS }];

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

/**
 * GPIO out of part `id`: its machine's port (on the page), else what the page last posted for it (in the simulation
 * worker, pinLink.ts); undefined: nothing drives (no machine yet, a headless run)
 */
export function gpioOutOf(rt: MachineRuntime | undefined, id: string): { value: number; enable: number } | undefined {
  if (rt) return rt.machine.gpio?.outputs();
  const m = mirroredOut(id);
  return m && { value: m[0], enable: m[1] };
}

/** GPIO out's bits (LSB first): a pin whose output is off floats */
export function gpioOutBits(out: { value: number; enable: number } | undefined): SignalValue[] {
  const bits = new Array<SignalValue>(GPIO_BITS);
  for (let i = 0; i < GPIO_BITS; i++) bits[i] = out && (out.enable >>> i) & 1 ? (((out.value >>> i) & 1) as 0 | 1) : 'Z';
  return bits;
}

/** The levels on IRQ0..7 and GPIO in, as the simulation worker's snapshot shows the part's input pins (index.ts fromWorker) */
export function applyPinsShown(comp: CircuitComponentInstance): void {
  const rt = peekMachine(comp.id);
  if (!rt || comp.inputs.length <= GPIO_IN_PIN) return;
  const pinBits = (i: number, w: number): SignalValue[] => {
    const p = comp.inputs[i];
    return p?.bits && p.bits.length === w ? p.bits : w === 1 && p ? [p.value] : [];
  };
  let irq = 0;
  for (let i = 0; i < IRQ_PINS && IRQ_PIN0 + i < comp.inputs.length; i++) if (pinBits(IRQ_PIN0 + i, 1)[0] === 1) irq |= 1 << i;
  applyPins(rt, gpioInputs(pinBits(GPIO_IN_PIN, GPIO_BITS)), irq);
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

/** One evaluation (see the comment at the top) */
export function simulateOsMachine(comp: CircuitComponentInstance, ctx: SimContext): void {
  if (comp.outputs.length === 0 && comp.inputs.length === 0) return;
  // the machine is made by its window, its body (a built-in program) or a test, never by a simulation
  const rt = peekMachine(comp.id);
  if (rt && comp.inputs.length > GPIO_IN_PIN) {
    const gpio = gpioInputs(ctx.readBits(GPIO_IN_PIN, GPIO_BITS));
    let irq = 0;
    for (let i = 0; i < IRQ_PINS && IRQ_PIN0 + i < comp.inputs.length; i++) if (ctx.readBits(IRQ_PIN0 + i, 1)[0] === 1) irq |= 1 << i;
    applyPins(rt, gpio, irq);
  }
  if (comp.outputs.length > 0) ctx.setBitsOut(0, gpioOutBits(gpioOutOf(rt, comp.id)));
}

/**
 * The part on the compiled kernel (fast mode): simulateOsMachine on the kernel's planes. Every wave evaluates it (the
 * part is volatile). Undefined (the circuit on the engine) only for a pin read at a width its net does not have.
 */
export function compileOsMachine(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const id = comp.id;
  const hasGpioIn = comp.inputs.length > GPIO_IN_PIN;
  const gpioNet = hasGpioIn ? io.readAt(GPIO_IN_PIN, GPIO_BITS) : -1;
  if (gpioNet === undefined) return undefined;
  const irqNets: number[] = [];
  for (let i = 0; i < IRQ_PINS && IRQ_PIN0 + i < comp.inputs.length; i++) {
    const net = io.readAt(IRQ_PIN0 + i, 1);
    if (net === undefined) return undefined;
    irqNets.push(net);
  }
  const slot = comp.outputs.length > 0 ? io.outSlot[0] : -1;
  return {
    eval() {
      const rt = peekMachine(id);
      if (rt && hasGpioIn) {
        // a bit is driven where it is 0 or 1 (the d plane), as gpioInputs reads it
        const driven = gpioNet < 0 ? 0 : k.d[gpioNet];
        const value = gpioNet < 0 ? 0 : k.v[gpioNet] & driven;
        let irq = 0;
        for (let i = 0; i < irqNets.length; i++) if (readBit(k, irqNets[i]) === 1) irq |= 1 << i;
        applyPins(rt, { value: value >>> 0, driven: driven >>> 0 }, irq);
      }
      if (slot >= 0) {
        const out = gpioOutOf(rt, id);
        const enable = out ? out.enable | 0 : 0;
        k.out(slot, enable, (out ? out.value | 0 : 0) & enable, ~enable, 0);
      }
      return false;
    },
  };
}
