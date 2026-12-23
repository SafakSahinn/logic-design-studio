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

/** The bits under a width of 1 to 32, as an int32 (31 bits: 0x7fffffff, 32 bits: -1), so `(x & m) === m` holds */
export const widthMask = (w: number): number => (w >= 32 ? -1 : ((1 << w) - 1) | 0);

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
  /**
   * The current run's clock tick and wall-clock time (as SimContext.tick / now). A part that reads them is evaluated
   * again on every warm start, as the engine does with a part that read them.
   */
  tick(): number;
  now(): number;
  /**
   * The kernel's parts (as SimContext.components: the very objects the evaluators hold, a part may write another's
   * state). A part that reads them gives up the kernel's warm starts, as on the engine.
   */
  parts(): readonly CircuitComponentInstance[];
}

/**
 * Op codes of the parts the kernel evaluates itself, from typed arrays in one loop (KernelPart.flat). Arguments, in
 * order (a net of -1: the pin is on no net and reads x; a slot of -1: no output):
 *
 * FLAT_GATE: kind (FLAT_AND, FLAT_OR, FLAT_ODD: odd parity, FLAT_ONE: exactly one 1), invert (1: the result is
 * inverted), output mode (FLAT_OUT_01, FLAT_OUT_0Z: a 1 floats, FLAT_OUT_Z1: a 0 floats), the mask of the gate's
 * width, its output slot, the input count n (one or more), then n pairs of an input's net and its negation (1: negated).
 * One input passes as it is (x stays x) unless something inverts it or FLAT_ONE reads it; two or more give per bit a
 * defined value or E. No state; the evaluation never reports a change.
 *
 * FLAT_FLIPFLOP: type (FLAT_FF_D, FLAT_FF_T, FLAT_FF_JK, FLAT_FF_SR), trigger (FLAT_TRIG_RISING, FLAT_TRIG_FALLING,
 * FLAT_TRIG_HIGH, FLAT_TRIG_LOW), then the nets of the data inputs a and b, the clock, clear, preset and enable, then
 * the slots of q and q'. State (4 words): q, q', the last clock level (bit codes; -1: none, -2: anything else) and 1
 * once evaluated. The evaluation reports a change when q or q' changed.
 */
export const FLAT_GATE = 1;
export const FLAT_FLIPFLOP = 2;
export const FLAT_AND = 0;
export const FLAT_OR = 1;
export const FLAT_ODD = 2;
export const FLAT_ONE = 3;
export const FLAT_OUT_01 = 0;
export const FLAT_OUT_0Z = 1;
export const FLAT_OUT_Z1 = 2;
export const FLAT_FF_D = 0;
export const FLAT_FF_T = 1;
export const FLAT_FF_JK = 2;
export const FLAT_FF_SR = 3;
export const FLAT_TRIG_RISING = 0;
export const FLAT_TRIG_FALLING = 1;
export const FLAT_TRIG_HIGH = 2;
export const FLAT_TRIG_LOW = 3;

/** A part the kernel evaluates itself (see FLAT_GATE) */
export interface KernelFlat {
  readonly op: number;
  readonly args: readonly number[];
  /**
   * The part's state words. The kernel moves them into its own memory and puts the view here, so the part's
   * writeState must read them from this field each time.
   */
  state?: Int32Array;
}

/** A part compiled for the kernel: an evaluator, or a flat part the kernel evaluates itself */
export interface KernelPart {
  /** Computes the outputs from the input nets (as simulate does); true when the part's state changed */
  eval?(): boolean;
  /** The part as an op on typed arrays; the kernel then never calls eval */
  flat?: KernelFlat;
  /** Writes the part's state into the state object of its copy, in the order simulate writes it */
  writeState?(state: Record<string, unknown>): void;
  /** The part oscillates (its state's oscillating, as its last evaluation left it): an IC whose inner run did not settle */
  oscillating?(): boolean;
  /**
   * Inputs whose change alone leaves the part as it is once it was evaluated (its evaluation would change no output and
   * no state, as an edge-triggered register's data): a change of only these does not mark it
   */
  quiet?: readonly number[];
  /**
   * A volatile part (PartDefinition.volatile) evaluated only when an input changes, not in every wave: its evaluation
   * with the inputs of the last one changes nothing (no output, no state) and returns false (an IC that is not pure only
   * for its steady sources, icSteady.ts)
   */
  inputDriven?: boolean;
}

/**
 * How a part runs in the kernel (PartDefinition.kernel). A source drives its outputs with its own drive() at the start
 * of every run; other parts compile to an evaluator. A part without the hook runs in the kernel only when it has no
 * simulate and no drive (a display, a probe, a tunnel, a splitter); any other part keeps the circuit on the engine.
 */
export type KernelHook =
  | {
      source: true;
      /**
       * drive() depends on the part's state and pins only, and nothing changes them while the kernel runs but the
       * kernel itself (a full start, an IC driving its inner port parts): the kernel drives the part once after each
       * full start or change instead of in every wave (driving the same value again changes nothing)
       */
      steady?: true;
    }
  | {
      /** The evaluator of one part, or undefined when this instance is not supported */
      compile(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined;
      /**
       * The part is a source as well (it has both drive and simulate): its drive() runs as a source's, its evaluator
       * when its inputs change; steady as a source's
       */
      source?: true;
      steady?: true;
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
