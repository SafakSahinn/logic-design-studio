// The compiled fast kernel (v2.0 A-1): what a part gives the kernel and what it reads from it.
//
// The kernel runs a circuit in fast mode on typed arrays instead of part, pin and wire objects. A value of up to 32
// bits is kept as four bit planes of one 32-bit word each:
//   d  the bit is defined (0 or 1); its level is in v
//   v  the level of a defined bit
//   z  an undefined bit that floats (Z)
//   e  an undefined bit that is an error (E)
// An undefined bit that is neither z nor e is unknown (X). Only the bits under a value's width count.
import type { CircuitComponentInstance } from '../types/circuit';

/** Value codes of one bit, where a single bit is read (0, 1, X, Z, E) */
export const BIT_X = 2;
export const BIT_Z = 3;
export const BIT_E = 4;
export type BitCode = 0 | 1 | typeof BIT_X | typeof BIT_Z | typeof BIT_E;

/** The bits under a width of 1 to 32 */
export const widthMask = (w: number): number => (w >= 32 ? -1 : (1 << w) - 1);

/** The kernel's values: the nets' planes (what the pins on a net read) and the output setter */
export interface KernelValues {
  /** Per net */
  readonly d: Int32Array;
  readonly v: Int32Array;
  readonly z: Int32Array;
  readonly e: Int32Array;
  /**
   * An output drives a value (as SimContext.setOut / setBitsOut): bits under the output's width count. A 1-bit output
   * takes its bit 0.
   */
  out(slot: number, d: number, v: number, z: number, e: number): void;
}

/** Where a part's pins sit in the kernel */
export interface KernelIo {
  /** The net each input reads (-1: the pin is on no net) */
  readonly inNet: readonly number[];
  /** Each input is wired (its net has a wire or another pin: SimContext.isConnected) */
  readonly connected: readonly boolean[];
  /** The output slot of each output */
  readonly outSlot: readonly number[];
  /**
   * The net input i is read from at width w, as readBits reads its pin: the net when its width is w (or it has a width
   * error: all x), -1 when the widths differ (all x), undefined when a 1-bit read meets a wider net (the pin's summary
   * value, which the kernel does not read: the part is then not compiled)
   */
  readAt(i: number, w: number): number | undefined;
}

/** A part compiled for the kernel */
export interface KernelPart {
  /** Computes the outputs from the input nets (as simulate does); true when the part's state changed */
  eval(): boolean;
  /** Writes the part's state into the state object of its copy, in the order simulate writes it */
  writeState?(state: Record<string, unknown>): void;
  /** The part oscillates (its state's oscillating, as its last evaluation left it): an IC whose inner run did not settle */
  oscillating?(): boolean;
}

/**
 * How a part runs in the kernel (PartDefinition.kernel). A source drives its outputs with its own drive() at the start
 * of every run; other parts compile to an evaluator. A part without the hook runs in the kernel only when it has no
 * simulate and no drive (a display, a probe, a tunnel, a splitter); any other part keeps the circuit on the engine.
 */
export type KernelHook =
  | { source: true }
  | {
      /** The evaluator of one part, or undefined when this instance is not supported */
      compile(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined;
    };

/** An input as a gate reads it (readBits: a floating bit reads x): planes into the given array [d, v, e] */
export function readInput(k: KernelValues, net: number, mask: number, into: Int32Array): void {
  if (net < 0) {
    into[0] = 0;
    into[1] = 0;
    into[2] = 0;
    return;
  }
  const d = k.d[net] & mask;
  into[0] = d;
  into[1] = k.v[net] & d;
  into[2] = k.e[net] & mask & ~d;
}

/** Bit 0 of an input as a 1-bit part reads it (a floating bit reads x) */
export function readBit(k: KernelValues, net: number): BitCode {
  if (net < 0) return BIT_X;
  if (k.d[net] & 1) return (k.v[net] & 1) as 0 | 1;
  return k.e[net] & 1 ? BIT_E : BIT_X;
}
