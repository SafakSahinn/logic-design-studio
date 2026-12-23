// A part's own simulate on the compiled kernel (v2.0 A-1c-6): for a part whose simulate reads its inputs only through
// readBits and raw (1-bit pins) and writes only its outputs and its own state, so it needs no evaluator of its own.
// The tick, the time and the other parts come from the kernel (KernelIo), so a part reading them runs here too.
// Slower than a hand-written evaluator (it builds bit arrays), meant for parts that are rare in a circuit.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { BIT_E, BIT_X, BIT_Z, readBit, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import type { SimContext } from '../registry';
import { kernelBits, kernelOutBits } from './arithPart';

type Simulate = (comp: CircuitComponentInstance, ctx: SimContext) => void;

/** A 1-bit pin's value as the engine leaves it on its net (raw: a floating bit is Z, not x) */
export function rawBit(k: KernelValues, net: number): SignalValue {
  if (net < 0) return 'X';
  if (!(k.d[net] & 1) && k.z[net] & 1 && !(k.e[net] & 1)) return 'Z';
  const c = readBit(k, net);
  return c === BIT_X ? 'X' : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : c;
}

/** The engine's sameStateValue: the same value, or arrays of the same values (deep); other objects by identity */
export function sameStateValue(x: unknown, y: unknown): boolean {
  if (Object.is(x, y)) return true;
  if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
  for (let i = 0; i < x.length; i++) if (!sameStateValue(x[i], y[i])) return false;
  return true;
}

/** The engine's stateChanged on a state without memory pages (!sameState): a field differs, or the key counts do */
function stateDiffers(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  let n = 0;
  for (const key in a) {
    if (!sameStateValue(a[key], b[key])) return true;
    n++;
  }
  for (const _key in b) n--;
  return n !== 0;
}

/**
 * The evaluator that runs `simulate` on the kernel's nets. `stateful`: the part keeps state in comp.state (the kernel's
 * own copy of the part, written in place as simulate writes it); its evaluation reports a changed state as the engine
 * does. A 1-bit read of a wider net (the pin's summary) keeps the part on the engine.
 */
export function compileSimulate(simulate: Simulate, stateful = false) {
  return (comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined => {
    const ctx = kernelSimContext(comp, k, io);
    if (!ctx) return undefined;
    return {
      eval(): boolean {
        if (!stateful) {
          simulate(comp, ctx);
          return false;
        }
        const before = { ...comp.state };
        simulate(comp, ctx);
        return stateDiffers(before, comp.state);
      },
    };
  };
}

/**
 * The SimContext a part's simulate reads the kernel's nets through (as compileSimulate gives it), or undefined when a
 * 1-bit read meets a wider net (the part then stays on the engine)
 */
export function kernelSimContext(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): SimContext | undefined {
  const widths = comp.inputs.map((p) => p.width ?? 1);
  const nets: number[] = [];
  for (let i = 0; i < widths.length; i++) {
    const ni = io.readAt(i, widths[i]);
    if (ni === undefined) return undefined;
    nets.push(ni);
  }
  const buf = new Int32Array(3);
  const slots = io.outSlot;
  const pinIndex = new Map(comp.inputs.map((p, i) => [p.id, i]));
  const ctx: SimContext = {
    get raw() {
      return nets.map((ni, i) => (widths[i] === 1 ? rawBit(k, ni) : 'X'));
    },
    setOut: (idx, v) => {
      if (idx >= 0 && idx < slots.length) kernelOutBits(k, slots[idx], [v]);
    },
    setBitsOut: (idx, bits) => {
      if (idx >= 0 && idx < slots.length) kernelOutBits(k, slots[idx], bits);
    },
    isConnected: (pinId) => {
      const i = pinIndex.get(pinId);
      return i !== undefined && !!io.connected[i];
    },
    readBits: (i, w) => {
      if (i < 0 || i >= nets.length) return new Array<SignalValue>(w).fill('X');
      const ni = w === widths[i] ? nets[i] : io.readAt(i, w);
      return ni === undefined ? new Array<SignalValue>(w).fill('X') : kernelBits(k, ni, w, buf);
    },
    get tick() {
      return io.tick();
    },
    // (the kernel keeps no run number: no part on it reads one)
    run: 0,
    get now() {
      return io.now();
    },
    get components() {
      return io.parts();
    },
  };
  return ctx;
}
