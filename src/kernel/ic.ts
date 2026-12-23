// A custom IC (the subcircuit part) in the compiled kernel (v2.0 A-1d). The engine evaluates an IC by settling its
// inner circuit in unit delay from a full start (evaluateSubcircuitStateful): the input ports driven with the outside
// bits, a run of at most its limit, the output ports read from their pins, the inner circuit where the run left it
// stored in the IC's state. A pure IC is evaluated when its inputs change, any other in every wave (volatile).
//
// The kernel does the same on a kernel of its own for the inner circuit (unit delay), kept from one evaluation to the
// next: its parts, pins and wires stay where the last evaluation left them, which is the stored inner state, so an
// evaluation drives the ports, starts it afresh and runs it. The inner state is written into the IC's state only when
// the state is read (writeState), as a copy, so a later evaluation does not change what was handed out.
//
// A-1d-2: a pure IC (no state, no loop inside: PartDefinition.pureOf) runs its inner circuit in fast mode, one pass
// of its level order instead of a slice per gate level: with no loop and no state, unit delay and fast mode settle to
// the same values. An IC with state is not run again while its input bits stay the same after a run that settled.
import type { CircuitComponentInstance, CircuitWire } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { getPart, type InnerPortReader } from '../parts';
import { getSubcircuitDefinition, isPortDriver, openSubcircuitTimed, redrivePortDriver, subcircuitPortWidth } from '../utils/subcircuitManager';
import type { KernelCompileOptions, KernelEngine, PinView } from './engine';
import type { KernelPart } from './types';
import { steadyPureIc } from './icSteady';

export const IC_TYPE = 'subcircuit';

// An IC's inner run starts warm when the last one settled (A-1d); off: afresh every evaluation, as the engine does
// (tests, measurements)
let icWarmStarts = true;
export function setIcWarmStarts(on: boolean): void {
  icWarmStarts = on;
}

// An IC whose input bits did not change since an inner run that settled is not run again (A-1d-2): the run would find
// nothing to do (the inner sources drive from their states, which only the ports change). Off: run every evaluation
let icSkipUnchanged = true;

// A pure IC's inner circuit runs in fast mode (A-1d-2): off: in unit delay, as the engine runs it
let icFastPure = true;
export function setIcFastPure(on: boolean): void {
  icFastPure = on;
}
export function setIcSkipUnchanged(on: boolean): void {
  icSkipUnchanged = on;
}

type C = CircuitComponentInstance;
type Compile = (components: C[], wires: CircuitWire[], options: KernelCompileOptions) => KernelEngine | undefined;

/** The bits an input port takes from a pin as the engine leaves it (inputBitsOf, then buildInnerRun's check) */
function portInput(view: PinView | undefined, w: number): SignalValue[] {
  if (view) {
    if (w === 1) return [view.value];
    if (view.bits && view.bits.length === w) return view.bits;
  }
  return new Array<SignalValue>(w).fill('Z');
}

/**
 * The evaluator of IC ci of `outer`, or undefined when the kernel cannot run it: its definition is not known, it sits
 * in itself (`stack`), or its inner circuit has a part the kernel does not run
 */
export function compileIc(outer: KernelEngine, ci: number, stack: readonly string[], compile: Compile): KernelPart | undefined {
  const comp = outer.components[ci];
  const id = comp.state.subcircuitId as string | undefined;
  if (!id || stack.includes(id)) return undefined;
  const def = getSubcircuitDefinition(id);
  if (!def) return undefined;
  const widths = def.ports.filter((p) => p.type === 'input').map((p) => subcircuitPortWidth(def, p));
  // The inner circuit as the next evaluation would build it (its ports are driven again then)
  const opened = openSubcircuitTimed(
    def,
    widths.map((w, i) => portInput(comp.inputs[i] && { value: comp.inputs[i].value, bits: comp.inputs[i].bits }, w)),
    comp.state.subcircuitInternal,
  );
  // A pure IC (no state, no loop inside) settles to the same values in fast mode, in one pass of its level order; so
  // does one that is not pure only for its steady sources (icSteady.ts)
  const steady = steadyPureIc(def);
  const pure = icFastPure && (!!getPart(IC_TYPE)?.pureOf?.(comp) || steady);
  const inner = compile(opened.components, opened.wires, { unit: !pure, stack: [...stack, id] });
  if (!inner) return undefined;
  return new IcPart(outer, ci, inner, opened.inputs, opened.outputs, widths, steady);
}

class IcPart implements KernelPart {
  /** The IC's state as its evaluations leave it (subcircuitInternal written when read) */
  private readonly state: Record<string, unknown>;
  /** An evaluation since the inner state was last written */
  private stale = false;
  private osc: boolean;
  /** The inner run's limit (simulateCircuit's: its parts, the hidden port drivers among them, and 10) */
  private readonly limit: number;

  private readonly outer: KernelEngine;
  private readonly ci: number;
  private readonly inner: KernelEngine;
  /** Per input port, the inner part that drives it (-1: none) */
  private readonly drivers: number[];
  private readonly readers: InnerPortReader[];
  /** Per input port, its width */
  private readonly widths: number[];
  /** The inner parts the ports whose bits changed drive (the first ones, filled per evaluation) */
  private readonly portParts: Int32Array;
  /** The input bits of the last evaluation (codes, port after port), undefined before the first */
  private lastIn: string | undefined;
  /**
   * Per input port, the outer net its pin reads (-1: no pin, it reads Z); undefined until the first evaluation, null
   * when a pin is on no net (the bits are then compared as codes, lastIn)
   */
  private inNets: Int32Array | null | undefined;
  /** The planes of those nets at the last evaluation (4 words per port), valid once `hadIn` */
  private inPlanes: Int32Array;
  private hadIn = false;
  /** Per input port, its bits changed since the last evaluation (all of them before the first, or without inNets) */
  private inChanged: Uint8Array;
  /** An output port's planes (portPlanes) */
  private readonly outPlanes = new Int32Array(4);
  /** Per output port, where it reads its inner pin (portSource; -1: no pin, or a pin on no net) */
  private readonly sources: Int32Array;
  /** An input port's planes (portInputPlanes) */
  private readonly portIn = new Int32Array(4);
  /**
   * Per input port, a switch drives it whose output took the port's bits on planes in a warm run while its state still
   * holds the bits before (flushPorts writes them before the state is read or a full start drives from it)
   */
  private readonly pending: Uint8Array;
  private anyPending = false;

  /**
   * Not pure only for its steady sources (icSteady.ts): no state, no loop, nothing read from outside, so an evaluation
   * with the same input bits is always skipped below. It is evaluated only when an input changes, not in every wave
   */
  readonly inputDriven: boolean;

  constructor(outer: KernelEngine, ci: number, inner: KernelEngine, drivers: number[], readers: InnerPortReader[], widths: number[], inputDriven: boolean) {
    this.inputDriven = inputDriven;
    this.outer = outer;
    this.ci = ci;
    this.inner = inner;
    this.drivers = drivers;
    this.readers = readers;
    this.widths = widths;
    const comp = outer.components[ci];
    this.state = { ...comp.state };
    this.osc = !!comp.state.oscillating;
    this.limit = inner.components.length + 10;
    this.inPlanes = new Int32Array(4 * widths.length);
    this.inChanged = new Uint8Array(widths.length);
    this.pending = new Uint8Array(widths.length);
    this.portParts = new Int32Array(widths.length);
    this.sources = Int32Array.from(readers, (port) => (port.comp >= 0 ? inner.portSource(port.comp, port.pin, port.input) : -1));
  }

  /**
   * An input port takes its bits on planes (warm runs only): its part is a switch w wide that drives them as they are
   * and keeps them (a steady source that drove), and its pin's net is known
   */
  private onPlanes(d: number, w: number): boolean {
    const part = this.inner.components[d];
    if (part.type !== 'switch' || (part.outputs[0]?.width ?? 1) !== w || !this.inner.droveSteady(d)) return false;
    // (a 1-bit switch with bits of a wide port left in its state would drive them)
    return w > 1 || isPortDriver(part) || part.state.portBits === undefined;
  }

  /** The planes of the bits input port idx takes, from the planes of its net at the last evaluation, into portIn */
  private inputPlanes(comp: C, idx: number, w: number): Int32Array {
    this.outer.portInputPlanes(this.inNets![idx], comp.inputs[idx]?.width ?? 1, w, this.inPlanes, 4 * idx, this.portIn);
    return this.portIn;
  }

  /** The bits the ports took on planes into their switches' states (as icInput / redrivePortDriver would) */
  private flushPorts(): void {
    if (!this.anyPending) return;
    this.anyPending = false;
    const comp = this.outer.components[this.ci];
    this.widths.forEach((w, idx) => {
      if (!this.pending[idx]) return;
      this.pending[idx] = 0;
      const p = this.inputPlanes(comp, idx, w);
      const bits = this.outer.bitsOfPlanes(p[0], p[1], p[2], p[3], w);
      const d = this.drivers[idx];
      const part = this.inner.components[d];
      if (isPortDriver(part)) redrivePortDriver(part, bits);
      else {
        this.inner.writePartState(d);
        getPart(part.type)?.icInput?.(part, bits);
      }
    });
  }

  /** The outer nets the input ports read, or null when a pin is on none */
  private inputNets(comp: C): Int32Array | null {
    const nets = new Int32Array(this.widths.length);
    for (let idx = 0; idx < nets.length; idx++) {
      const pin = comp.inputs[idx];
      nets[idx] = pin ? this.outer.readerNet(pin) : -1;
      if (pin && nets[idx] < 0) return null;
    }
    return nets;
  }

  /**
   * Whether the input bits are the ones of the last evaluation (and notes them). The bits a port takes depend on its
   * net's planes only (readerView), so the planes are compared instead of the bits
   */
  private sameInput(comp: C): boolean {
    if (this.inNets === undefined) this.inNets = this.inputNets(comp);
    const nets = this.inNets;
    if (nets) {
      let same = this.hadIn;
      for (let idx = 0; idx < nets.length; idx++) {
        const changed = (nets[idx] >= 0 && this.outer.copyNet(nets[idx], this.inPlanes, 4 * idx)) || !this.hadIn;
        this.inChanged[idx] = changed ? 1 : 0;
        if (changed) same = false;
      }
      this.hadIn = true;
      return same;
    }
    this.inChanged.fill(1);
    const key = this.widths
      .map((w, idx) => this.inputBits(comp, idx, w))
      .map((b) => b.join(''))
      .join('|');
    const same = key === this.lastIn;
    this.lastIn = key;
    return same;
  }

  /** The bits input port idx (w wide) takes from the outside */
  private inputBits(comp: C, idx: number, w: number): SignalValue[] {
    const pin = comp.inputs[idx];
    return portInput(pin && this.outer.readerView(pin), w);
  }

  eval(): boolean {
    const comp = this.outer.components[this.ci];
    const inner = this.inner;
    const same = this.sameInput(comp);
    // The same input bits after an inner run that settled: the run would change nothing (its outputs are set, its
    // inner state is the one written last), unless an inner part reads the tick, the time or the other parts. The engine
    // makes a new inner state each time: a changed state
    // (an input-driven IC: nothing changed, it need not be evaluated again)
    if (icSkipUnchanged && icWarmStarts && same && !this.osc && inner.settled() && !inner.readsOutside()) return !this.inputDriven;
    // Warm, after an inner run that settled (the engine's warm start: what is pending goes on, the parts of the ports
    // whose bits changed are marked: the others and their nets stay as the settled run left them); else afresh from the
    // inner objects as the last evaluation left them (the stored inner state). Then the ports take the outside bits
    // (their parts drive them in every slice). A port whose bits did not change is left: its part holds them already
    // (only icInput / redrivePortDriver change it, the same bits give the same part)
    const touched = this.portParts;
    let n = 0;
    for (let idx = 0; idx < this.drivers.length; idx++) if (this.drivers[idx] >= 0 && this.inChanged[idx]) touched[n++] = this.drivers[idx];
    const warm = icWarmStarts && inner.warmRestartParts(touched, n);
    if (!warm) {
      this.flushPorts();
      inner.writeBack(false);
    }
    this.widths.forEach((w, idx) => {
      const d = this.drivers[idx];
      if (d === undefined || d < 0 || !this.inChanged[idx]) return;
      // Warm: on planes straight into the switch's output (its state later, flushPorts)
      if (warm && this.inNets && this.onPlanes(d, w)) {
        const p = this.inputPlanes(comp, idx, w);
        inner.setPlanesOut(d, 0, p[0], p[1], p[2], p[3], w);
        this.pending[idx] = 1;
        this.anyPending = true;
        return;
      }
      const bits = this.inputBits(comp, idx, w);
      const part = inner.components[d];
      if (isPortDriver(part)) {
        redrivePortDriver(part, bits);
        // (its drive goes on from the new state: a steady source drives again)
        inner.recompilePart(d);
        return;
      }
      const icInput = getPart(part.type)?.icInput;
      if (!icInput) return;
      inner.writePartState(d);
      icInput(part, bits);
      inner.recompilePart(d);
    });
    if (!warm) inner.fullStart();
    this.osc = !!inner.run(this.limit, true, this.outer.frozen()).oscillating;
    // (state first, as simulate writes it: the inner state, then the oscillation mark)
    if (!('subcircuitInternal' in this.state)) this.state.subcircuitInternal = null;
    if (this.osc) this.state.oscillating = true;
    else if ('oscillating' in this.state) delete this.state.oscillating;
    this.stale = true;
    const out = this.outPlanes;
    this.readers.forEach((port, o) => {
      // On planes, as portOutput's bits would drive it; the bits themselves for a port with no pin or on no net
      const src = this.sources[o];
      if (src !== -1) {
        this.inner.portPlanes(src, port.width, out);
        this.outer.setPlanesOut(this.ci, o, out[0], out[1], out[2], out[3], port.width);
      } else this.outer.setBitsOut(this.ci, o, this.portOutput(port));
    });
    // A new inner state every evaluation: the engine sees a changed state
    return true;
  }

  /** The bits an output port reads from its inner pin (evaluateSubcircuitStateful) */
  private portOutput(port: InnerPortReader): SignalValue[] {
    const w = port.width;
    if (port.comp < 0) return w === 1 ? [0] : new Array<SignalValue>(w).fill('X');
    const part = this.inner.components[port.comp];
    const view = port.input ? this.inner.readerView(part.inputs[port.pin]) : this.inner.outputPinView(port.comp, port.pin);
    if (w === 1) return [view.value ?? 0];
    return view.bits && view.bits.length === w ? [...view.bits] : new Array<SignalValue>(w).fill('X');
  }

  writeState(state: Record<string, unknown>): void {
    if (this.stale) {
      this.stale = false;
      this.flushPorts();
      this.inner.writeBack();
      // A copy: the next evaluation goes on in the inner kernel's own objects (innerStateOf: no hidden port drivers)
      this.state.subcircuitInternal = {
        components: this.inner.components
          .filter((c) => !isPortDriver(c))
          .map((c) => ({ ...c, inputs: c.inputs.map((p) => ({ ...p })), outputs: c.outputs.map((p) => ({ ...p })), state: { ...c.state } })),
        wires: this.inner.wires.map((w) => ({ ...w })),
      };
    }
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, this.state);
  }

  oscillating(): boolean {
    return this.osc;
  }
}
