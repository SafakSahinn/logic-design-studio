// The compiled fast kernel (v2.0 A-1a): fast mode on typed arrays. It runs the circuit with the very rules of the
// engine's fast mode (circuitEngine.ts: createSliceEngine with timing 'fast', runEngine, createClockRunner) and gives
// the same parts, pins and wires, but keeps the values in bit planes (types.ts) and evaluates each part through the
// evaluator its module compiles (PartDefinition.kernel), with no copies of parts or state per evaluation.
//
// What it mirrors, wave by wave: the source parts drive, the dirty nets are resolved, the marked pure parts settle in
// level order (each output on its net at once, passes repeated while marks remain), then the marked parts that are not
// pure are evaluated together and their outputs reach the nets after all of them. A run ends on a wave that changes no
// output, pin or wire, or at its limit, the wires that changed in its last quarter marked as oscillating.
//
// The part, pin and wire objects are written only when they are read: the first resolution of a net in a full start
// (a net's objects may disagree with each other then, as the engine compares each one), and writeBack().
//
// Not hooked into the engine yet (A-1b): compile() answers undefined for a circuit it cannot run, and the diff
// harness (tests/kernel-diff) checks it against the engine.
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { getPart, type DriveContext, type PartDefinition } from '../parts';
import { clockTickOf, sameBits, tickClocks, topologyOf, wallClockNow, type CompiledNet } from '../utils/circuitEngine';
import { BIT_E, BIT_X, BIT_Z, widthMask, type KernelIo, type KernelPart, type KernelValues } from './types';

type C = CircuitComponentInstance;
type W = CircuitWire;

const codeOf = (s: SignalValue | undefined): number => (s === 0 ? 0 : s === 1 ? 1 : s === 'Z' ? BIT_Z : s === 'E' ? BIT_E : BIT_X);
const valueOf = (c: number): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');
/** The code of bit b of planes */
const bitCode = (d: number, v: number, z: number, e: number, b: number): number =>
  (d >>> b) & 1 ? (v >>> b) & 1 : (z >>> b) & 1 ? BIT_Z : (e >>> b) & 1 ? BIT_E : BIT_X;
/** summarizeBits on planes of width w */
const summaryCode = (d: number, v: number, z: number, e: number, w: number): number => {
  const m = widthMask(w);
  if (e & ~d & m) return BIT_E;
  if ((z & ~d & m) === m) return BIT_Z;
  if (~d & m) return BIT_X;
  return v & m ? 1 : 0;
};

/** What a run gives (as simulateCircuit) */
export interface KernelRunResult {
  components: C[];
  wires: W[];
  oscillating?: boolean;
  oscillatingWireIds?: string[];
  oscillatingCompIds?: string[];
}

/** One circuit compiled for the kernel, with its own copy of the parts and wires */
export class KernelEngine {
  readonly components: C[];
  readonly wires: W[];
  private readonly count: number;
  private readonly defs: (PartDefinition | undefined)[];
  private readonly nets: CompiledNet[];
  private readonly netWires: W[][];
  private readonly netReaders: CircuitPin[][];
  private readonly wireNet: Int32Array;
  private readonly threadMembers: [number, number][][];
  private readonly pureOrder: number[];
  private readonly pureLevel: number[];
  private readonly netOfPin: Map<string, number>;
  // Nets: planes, conflict, the objects agree with the planes, mask of the width
  private readonly nd: Int32Array;
  private readonly nv: Int32Array;
  private readonly nz: Int32Array;
  private readonly ne: Int32Array;
  private readonly nConf: Uint8Array;
  private readonly nSynced: Uint8Array;
  private readonly nMask: Int32Array;
  // Output slots: planes (a bit past the bits a pin has reads its value), value code, bit count, has bits, its pin,
  // its net, what the kernel set (1: value, 2: bits too), the pin's width
  private readonly sd: Int32Array;
  private readonly sv: Int32Array;
  private readonly sz: Int32Array;
  private readonly se: Int32Array;
  private readonly sVal: Uint8Array;
  private readonly sLen: Int32Array;
  private readonly sHasBits: Uint8Array;
  private readonly sSet: Uint8Array;
  private readonly sWidth: Int32Array;
  private readonly slotPin: CircuitPin[];
  private readonly slotNet: Int32Array;
  private readonly outBase: Int32Array;
  private readonly sources: number[];
  private readonly ios: KernelIo[];
  private kparts: (KernelPart | undefined)[];
  // Run state
  private evalNow: Uint8Array;
  private evalNext: Uint8Array;
  private readonly netDirty: Uint8Array;
  private dirtyNets: number[] = [];
  private readonly threadSeen: Uint8Array;
  private readonly netSeen: Uint8Array;
  private readonly threadCode: Uint8Array;
  private readonly threadConf: Uint8Array;
  private changed = false;
  private settledRun = false;
  private logging = false;
  private readonly netLogged: Uint8Array;
  private tick = 0;
  private now = 0;
  private readonly values: KernelValues;

  /** The circuit compiled for the kernel, or undefined when it has a part or a net the kernel does not run */
  static compile(components: C[], wires: W[]): KernelEngine | undefined {
    const topology = topologyOf(components, wires);
    if (topology.fastLoop) return undefined;
    const ids = new Set<string>();
    let pins = 0;
    for (const c of components) {
      const def = getPart(c.type);
      if (def && !supported(def)) return undefined;
      for (const p of [...c.inputs, ...c.outputs]) {
        ids.add(p.id);
        pins++;
      }
    }
    // A pin id given twice: the netlist keeps the last pin with it
    if (ids.size !== pins) return undefined;
    const engine = new KernelEngine(components, wires, topology);
    return engine.kparts.every((kp, ci) => kp || !engine.defs[ci]?.simulate) ? engine : undefined;
  }

  private constructor(components: C[], wires: W[], topology: ReturnType<typeof topologyOf>) {
    this.components = components.map((c) => ({ ...c, inputs: c.inputs.map((p) => ({ ...p })), outputs: c.outputs.map((p) => ({ ...p })), state: { ...c.state } }));
    this.wires = wires.map((w) => ({ ...w }));
    const comps = this.components;
    this.count = comps.length;
    this.defs = comps.map((c) => getPart(c.type));
    const pinAt: CircuitPin[] = [];
    this.slotPin = [];
    this.outBase = new Int32Array(this.count + 1);
    comps.forEach((c, i) => {
      c.inputs.forEach((p) => pinAt.push(p));
      c.outputs.forEach((p) => {
        pinAt.push(p);
        this.slotPin.push(p);
      });
      this.outBase[i + 1] = this.outBase[i] + c.outputs.length;
    });
    this.nets = topology.nets;
    this.netOfPin = topology.netOfPin;
    this.threadMembers = topology.threadMembers;
    this.pureOrder = topology.pureOrder;
    this.pureLevel = topology.pureLevel;
    this.netWires = this.nets.map((n) => n.wires.map((wi) => this.wires[wi]));
    this.netReaders = this.nets.map((n) => n.readers.map((k) => pinAt[k]));
    this.wireNet = new Int32Array(this.wires.length).fill(-1);
    this.nets.forEach((n, ni) => n.wires.forEach((wi) => (this.wireNet[wi] = ni)));
    const nn = this.nets.length;
    this.nd = new Int32Array(nn);
    this.nv = new Int32Array(nn);
    this.nz = new Int32Array(nn);
    this.ne = new Int32Array(nn);
    this.nConf = new Uint8Array(nn);
    this.nSynced = new Uint8Array(nn);
    this.nMask = Int32Array.from(this.nets, (n) => (n.width > 1 ? widthMask(n.width) : 1));
    this.netDirty = new Uint8Array(nn);
    this.netSeen = new Uint8Array(nn);
    this.netLogged = new Uint8Array(nn);
    const ns = this.slotPin.length;
    this.sd = new Int32Array(ns);
    this.sv = new Int32Array(ns);
    this.sz = new Int32Array(ns);
    this.se = new Int32Array(ns);
    this.sVal = new Uint8Array(ns);
    this.sLen = new Int32Array(ns);
    this.sHasBits = new Uint8Array(ns);
    this.sSet = new Uint8Array(ns);
    this.sWidth = Int32Array.from(this.slotPin, (p) => p.width ?? 1);
    this.slotNet = Int32Array.from(this.slotPin, (p) => this.netOfPin.get(p.id) ?? -1);
    const nt = this.threadMembers.length;
    this.threadSeen = new Uint8Array(nt);
    this.threadCode = new Uint8Array(nt);
    this.threadConf = new Uint8Array(nt);
    this.evalNow = new Uint8Array(this.count);
    this.evalNext = new Uint8Array(this.count);
    this.sources = [];
    this.defs.forEach((d, ci) => {
      if (d?.drive) this.sources.push(ci);
    });
    this.values = {
      d: this.nd,
      v: this.nv,
      z: this.nz,
      e: this.ne,
      out: (slot, d, v, z, e) => {
        if (this.sWidth[slot] === 1) this.setOne(slot, bitCode(d, v, z, e, 0));
        else this.setWide(slot, d, v, z, e, this.sWidth[slot]);
      },
    };
    this.ios = comps.map((c, ci) => ({
      inNet: c.inputs.map((p) => this.netOfPin.get(p.id) ?? -1),
      connected: c.inputs.map((p) => {
        const ni = this.netOfPin.get(p.id);
        return ni !== undefined && (this.nets[ni].wires.length > 0 || this.nets[ni].pinIds.length > 1);
      }),
      outSlot: c.outputs.map((_, i) => this.outBase[ci] + i),
      readAt: (i: number, w: number) => {
        const ni = this.netOfPin.get(c.inputs[i]?.id ?? '');
        if (ni === undefined) return -1;
        const nw = this.nets[ni].width;
        if (nw === 0 || nw === w) return ni;
        return w === 1 ? undefined : -1;
      },
    }));
    this.kparts = this.compileParts();
    this.load();
  }

  /** Each part's evaluator, from its pins and state as they stand */
  private compileParts(): (KernelPart | undefined)[] {
    return this.components.map((c, ci) => {
      const hook = this.defs[ci]?.kernel;
      if (!hook || !('compile' in hook)) return undefined;
      return hook.compile(c, this.values, this.ios[ci]);
    });
  }

  /** A full start, as a new engine's: the outputs drive what their pins hold, every net dirty, every part to evaluate */
  private load(): void {
    for (let j = 0; j < this.slotPin.length; j++) {
      const p = this.slotPin[j];
      this.sVal[j] = codeOf(p.value);
      this.sSet[j] = 0;
      if (p.bits) {
        this.sHasBits[j] = 1;
        this.sLen[j] = p.bits.length;
        this.encodeBits(j, p.bits, this.sVal[j]);
      } else {
        this.sHasBits[j] = 0;
        this.sLen[j] = 1;
        this.fillSlot(j, this.sVal[j], 0);
      }
    }
    this.nSynced.fill(0);
    this.netDirty.fill(1);
    this.dirtyNets = this.nets.map((_, ni) => ni);
    this.evalNow.fill(1);
    this.evalNext.fill(0);
    this.changed = false;
    this.settledRun = false;
  }

  /** A slot's planes from a pin's bits; past them, the value */
  private encodeBits(j: number, bits: SignalValue[], val: number): void {
    let d = 0;
    let v = 0;
    let z = 0;
    let e = 0;
    for (let b = 0; b < 32; b++) {
      const c = b < bits.length ? codeOf(bits[b]) : val;
      const m = 1 << b;
      if (c === 0 || c === 1) {
        d |= m;
        if (c === 1) v |= m;
      } else if (c === BIT_Z) z |= m;
      else if (c === BIT_E) e |= m;
    }
    this.sd[j] = d;
    this.sv[j] = v;
    this.sz[j] = z;
    this.se[j] = e;
  }

  /** A slot's bits outside `keep` take one code */
  private fillSlot(j: number, c: number, keep: number): void {
    const hi = ~keep;
    this.sd[j] = (this.sd[j] & keep) | (c === 0 || c === 1 ? hi : 0);
    this.sv[j] = (this.sv[j] & keep) | (c === 1 ? hi : 0);
    this.sz[j] = (this.sz[j] & keep) | (c === BIT_Z ? hi : 0);
    this.se[j] = (this.se[j] & keep) | (c === BIT_E ? hi : 0);
  }

  private markNet(ni: number): void {
    if (ni >= 0 && !this.netDirty[ni]) {
      this.netDirty[ni] = 1;
      this.dirtyNets.push(ni);
    }
  }

  /** setOut: a new value (its bits, if the pin has any, stay) */
  private setOne(j: number, code: number): void {
    if (this.sVal[j] === code) return;
    this.sVal[j] = code;
    this.sSet[j] |= 1;
    // A bit past the pin's bits reads its value
    this.fillSlot(j, code, this.sHasBits[j] ? widthMask(this.sLen[j]) : 0);
    this.changed = true;
    this.markNet(this.slotNet[j]);
  }

  /** setBitsOut of `len` bits (more than one) */
  private setWide(j: number, d: number, v: number, z: number, e: number, len: number): void {
    const m = widthMask(len);
    d &= m;
    v &= d;
    z &= m & ~d;
    e &= m & ~d & ~z;
    if (this.sHasBits[j] && this.sLen[j] === len && ((this.sd[j] ^ d) & m) === 0 && ((this.sv[j] ^ v) & m) === 0 && ((this.sz[j] ^ z) & m) === 0 && ((this.se[j] ^ e) & m) === 0) return;
    const sum = summaryCode(d, v, z, e, len);
    // Past the bits: the value (pin.bits?.[bit] ?? pin.value)
    this.sd[j] = d;
    this.sv[j] = v;
    this.sz[j] = z;
    this.se[j] = e;
    this.fillSlot(j, sum, m);
    this.sLen[j] = len;
    this.sHasBits[j] = 1;
    this.sVal[j] = sum;
    this.sSet[j] = 3;
    this.changed = true;
    this.markNet(this.slotNet[j]);
  }

  /** A source part's DriveContext */
  private driveContext(ci: number): DriveContext {
    const base = this.outBase[ci];
    const n = this.outBase[ci + 1] - base;
    return {
      setOut: (idx, val) => {
        if (idx >= 0 && idx < n) this.setOne(base + idx, codeOf(val));
      },
      setBitsOut: (idx, bits) => {
        if (idx < 0 || idx >= n) return;
        if (bits.length === 1) {
          this.setOne(base + idx, codeOf(bits[0]));
          return;
        }
        let d = 0;
        let v = 0;
        let z = 0;
        let e = 0;
        for (let b = 0; b < bits.length && b < 32; b++) {
          const c = codeOf(bits[b]);
          if (c === 0 || c === 1) {
            d |= 1 << b;
            if (c === 1) v |= 1 << b;
          } else if (c === BIT_Z) z |= 1 << b;
          else if (c === BIT_E) e |= 1 << b;
        }
        this.setWide(base + idx, d, v, z, e, bits.length);
      },
      tick: this.tick,
      now: this.now,
    };
  }

  // ---- Nets

  /**
   * A net takes its value (planes masked to its width; a width error gives x): the pins on it and its wires change,
   * as assignNet. In a full start a net's objects are compared one by one the first time.
   */
  private assign(ni: number, d: number, v: number, z: number, e: number, conf: number): void {
    const m = this.nMask[ni];
    d &= m;
    v &= d;
    z &= m & ~d;
    e &= m & ~d & ~z;
    if (!this.nSynced[ni]) {
      this.nd[ni] = d;
      this.nv[ni] = v;
      this.nz[ni] = z;
      this.ne[ni] = e;
      this.nConf[ni] = conf;
      this.nSynced[ni] = 1;
      this.writeNet(ni, true);
      return;
    }
    const valueChanged = this.nd[ni] !== d || this.nv[ni] !== v || this.nz[ni] !== z || this.ne[ni] !== e;
    if (!valueChanged && this.nConf[ni] === conf) return;
    this.nd[ni] = d;
    this.nv[ni] = v;
    this.nz[ni] = z;
    this.ne[ni] = e;
    this.nConf[ni] = conf;
    if (this.netWires[ni].length > 0) {
      this.changed = true;
      if (valueChanged && this.logging) this.netLogged[ni] = 1;
    }
    if (valueChanged && this.netReaders[ni].length > 0) {
      this.changed = true;
      const owners = this.nets[ni].readerOwners;
      for (let k = 0; k < owners.length; k++) this.evalNow[owners[k]] = 1;
    }
  }

  /** assignNet on the objects, from the net's planes; live: it counts as the engine's (changes, marks) */
  private writeNet(ni: number, live: boolean): void {
    const net = this.nets[ni];
    const widthError = net.width === 0;
    const d = this.nd[ni];
    const v = this.nv[ni];
    const z = this.nz[ni];
    const e = this.ne[ni];
    let value: SignalValue;
    let bits: SignalValue[] | undefined;
    if (widthError) value = 'X';
    else if (net.width === 1) value = valueOf(bitCode(d, v, z, e, 0));
    else {
      bits = [];
      for (let b = 0; b < net.width; b++) bits.push(valueOf(bitCode(d, v, z, e, b)));
      value = valueOf(summaryCode(d, v, z, e, net.width));
    }
    const hasConflict = this.nConf[ni] === 1;
    let changed = false;
    for (const w of this.netWires[ni]) {
      let valueChanged = false;
      if (w.hasConflict !== hasConflict) {
        w.hasConflict = hasConflict;
        changed = true;
      }
      if (w.value !== value) {
        w.value = value;
        changed = true;
        valueChanged = true;
      }
      if (!sameBits(w.bits, bits)) {
        w.bits = bits;
        w.width = bits ? bits.length : undefined;
        changed = true;
        valueChanged = true;
      }
      if (!!w.widthError !== widthError) {
        w.widthError = widthError || undefined;
        changed = true;
      }
      const widthList = widthError ? net.widthList : undefined;
      if (String(w.widthList ?? '') !== String(widthList ?? '')) {
        w.widthList = widthList;
        changed = true;
      }
      if (valueChanged && live && this.logging) this.netLogged[ni] = 1;
    }
    this.netReaders[ni].forEach((pin, k) => {
      let pinChanged = false;
      if (pin.value !== value) {
        pin.value = value;
        pinChanged = true;
      }
      const pinBits = bits ?? (widthError && (pin.width ?? 1) > 1 ? new Array<SignalValue>(pin.width!).fill('X') : undefined);
      if (!sameBits(pin.bits, pinBits)) {
        pin.bits = pinBits;
        pinChanged = true;
      }
      if (pinChanged) {
        changed = true;
        if (live) this.evalNow[net.readerOwners[k]] = 1;
      }
    });
    if (changed && live) this.changed = true;
  }

  /** resolveDrivers and isConflict over codes: E when driven values differ, else the one, else x if any x, else Z */
  private resolveNets(): void {
    if (this.dirtyNets.length === 0) return;
    const list = this.dirtyNets;
    this.dirtyNets = [];
    const dirtyThreads: number[] = [];
    for (const ni of list) {
      this.netDirty[ni] = 0;
      const net = this.nets[ni];
      if (net.width === 0) {
        this.assign(ni, 0, 0, 0, 0, 0);
        continue;
      }
      if (net.bitNet) {
        for (const t of net.threads!) {
          if (this.threadSeen[t]) continue;
          this.threadSeen[t] = 1;
          dirtyThreads.push(t);
        }
        continue;
      }
      let seen = 0;
      const slots = net.driverSlots;
      for (let k = 0; k < slots.length; k++) seen |= 1 << this.sVal[slots[k]];
      const [code, conf] = resolve(seen);
      const c = code;
      this.assign(ni, c === 0 || c === 1 ? 1 : 0, c === 1 ? 1 : 0, c === BIT_Z ? 1 : 0, c === BIT_E ? 1 : 0, conf);
    }
    if (dirtyThreads.length === 0) return;
    const toAssign: number[] = [];
    for (const t of dirtyThreads) {
      this.threadSeen[t] = 0;
      let seen = 0;
      for (const [ni, b] of this.threadMembers[t]) {
        const slots = this.nets[ni].driverSlots;
        for (let k = 0; k < slots.length; k++) {
          const j = slots[k];
          seen |= 1 << bitCode(this.sd[j], this.sv[j], this.sz[j], this.se[j], b);
        }
        if (!this.netSeen[ni]) {
          this.netSeen[ni] = 1;
          toAssign.push(ni);
        }
      }
      const [code, conf] = resolve(seen);
      this.threadCode[t] = code;
      this.threadConf[t] = conf;
    }
    for (const ni of toAssign) {
      this.netSeen[ni] = 0;
      const threads = this.nets[ni].threads!;
      let d = 0;
      let v = 0;
      let z = 0;
      let e = 0;
      let conf = 0;
      for (let b = 0; b < threads.length; b++) {
        const c = this.threadCode[threads[b]];
        conf |= this.threadConf[threads[b]];
        if (c === 0 || c === 1) {
          d |= 1 << b;
          if (c === 1) v |= 1 << b;
        } else if (c === BIT_Z) z |= 1 << b;
        else if (c === BIT_E) e |= 1 << b;
      }
      this.assign(ni, d, v, z, e, conf);
    }
  }

  // ---- Waves (fast mode)

  private evaluate(ci: number): void {
    const kp = this.kparts[ci];
    // A part whose evaluation changed its state is evaluated once more in the next wave
    if (kp && kp.eval()) this.evalNow[ci] = 1;
  }

  private settlePure(): void {
    const order = this.pureOrder;
    for (let pass = 0; pass < order.length; pass++) {
      for (const ci of order) {
        if (!this.evalNow[ci]) continue;
        this.evaluate(ci);
        this.evalNow[ci] = 0;
        this.resolveNets();
      }
      if (!order.some((ci) => this.evalNow[ci])) return;
    }
  }

  /** One wave; whether any output, pin or wire changed */
  private slice(): boolean {
    this.changed = false;
    for (const ci of this.sources) this.defs[ci]!.drive!(this.components[ci], this.driveContext(ci));
    this.resolveNets();
    this.settlePure();
    const marked = this.evalNow;
    this.evalNow = this.evalNext;
    this.evalNow.fill(0);
    this.evalNext = marked;
    for (let ci = 0; ci < this.count; ci++) {
      if (this.pureLevel[ci] >= 0) {
        if (marked[ci]) this.evalNow[ci] = 1;
      } else if (marked[ci]) this.evaluate(ci);
    }
    this.resolveNets();
    return this.changed;
  }

  /**
   * A run (runEngine): waves until one changes nothing, at most `limit`; the wires that changed in the last quarter
   * are oscillating. inPlace: the engine's wires take the marks, else marked wires are copied in the result.
   */
  run(limit: number, inPlace: boolean): KernelRunResult {
    this.tick = clockTickOf(this.components);
    this.now = wallClockNow();
    const logFrom = Math.floor((3 * limit) / 4);
    const osc = new Set<string>();
    let settled = false;
    for (let i = 0; i < limit; i++) {
      this.logging = i >= logFrom;
      if (this.logging) this.netLogged.fill(0);
      if (!this.slice()) {
        settled = true;
        break;
      }
      if (this.logging) {
        for (let wi = 0; wi < this.wires.length; wi++) {
          const ni = this.wireNet[wi];
          if (ni >= 0 && this.netLogged[ni]) osc.add(this.wires[wi].id);
        }
      }
    }
    this.logging = false;
    this.settledRun = settled;
    if (settled) osc.clear();
    this.writeBack();
    let wires = this.wires;
    if (inPlace) {
      for (const w of wires) {
        if (osc.has(w.id)) w.oscillating = true;
        else if (w.oscillating) delete w.oscillating;
      }
    } else if (osc.size > 0 || wires.some((w) => w.oscillating)) {
      wires = wires.map((w) => {
        const o = osc.has(w.id);
        if (!!w.oscillating === o) return w;
        const { oscillating: _old, ...rest } = w;
        return o ? { ...rest, oscillating: true } : rest;
      });
    }
    if (settled) return { components: this.components, wires };
    return { components: this.components, wires, oscillating: true, oscillatingWireIds: [...osc], oscillatingCompIds: [] };
  }

  /** A full start from the objects as they stand (the engine's restart) */
  restart(): void {
    this.writeBack();
    this.kparts = this.compileParts();
    this.load();
  }

  /** A warm start after a run that settled (the engine's warmRestart); false when it must start afresh */
  warmRestart(touched: Iterable<number>): boolean {
    if (!this.settledRun) return false;
    this.settledRun = false;
    for (const ci of touched) {
      if (ci < 0 || ci >= this.count) continue;
      this.evalNow[ci] = 1;
      const c = this.components[ci];
      for (const p of c.inputs) this.markNet(this.netOfPin.get(p.id) ?? -1);
      for (const p of c.outputs) this.markNet(this.netOfPin.get(p.id) ?? -1);
    }
    this.changed = false;
    return true;
  }

  /** The values into the parts, pins and wires */
  writeBack(): void {
    for (let j = 0; j < this.slotPin.length; j++) {
      const set = this.sSet[j];
      if (!set) continue;
      const p = this.slotPin[j];
      if (set & 2) {
        const bits: SignalValue[] = [];
        for (let b = 0; b < this.sLen[j]; b++) bits.push(valueOf(bitCode(this.sd[j], this.sv[j], this.sz[j], this.se[j], b)));
        p.bits = bits;
      }
      p.value = valueOf(this.sVal[j]);
    }
    for (let ni = 0; ni < this.nets.length; ni++) if (this.nSynced[ni]) this.writeNet(ni, false);
    this.kparts.forEach((kp, ci) => kp?.writeState?.(this.components[ci].state));
  }
}

/** Codes seen (a bit per code) to the resolved code and the conflict flag */
function resolve(seen: number): [number, number] {
  const driven = seen & ((1 << 0) | (1 << 1) | (1 << BIT_E));
  if (driven === 0) return [seen & (1 << BIT_X) ? BIT_X : BIT_Z, 0];
  if ((driven & (driven - 1)) !== 0) return [BIT_E, 1];
  return [driven === 1 ? 0 : driven === 2 ? 1 : BIT_E, 0];
}

/** The part can run in the kernel (its own hook, or no evaluation of its own) */
function supported(def: PartDefinition): boolean {
  // (icInput only serves an IC's inner circuit in timed mode)
  if (def.inner || def.pureOf) return false;
  if (def.net?.pull || def.net?.pinPull || def.net?.released) return false;
  const hook = def.kernel;
  if (def.drive && !(hook && 'source' in hook)) return false;
  if (def.simulate && !(hook && 'compile' in hook)) return false;
  if (def.volatile && def.simulate) return false;
  return true;
}

/** simulateCircuit in fast mode on the kernel; undefined when the kernel cannot run the circuit */
export function kernelSimulate(components: C[], wires: W[]): KernelRunResult | undefined {
  const engine = KernelEngine.compile(components, wires);
  if (!engine) return undefined;
  const limit = components.length + 10;
  return engine.run(limit, false);
}

/** createClockRunner on the kernel (resume, tick, run, hand) */
export interface KernelRunner {
  /** As the engine's runner (its options are fast mode's); false when the kernel cannot run the circuit */
  resume(components: C[], wires: W[], options?: unknown): boolean;
  tick(ids?: Set<string>): { ticked: boolean; levelChanged: boolean };
  run(): KernelRunResult;
  hand(): { components: C[]; wires: W[] };
  warmStarts(): number;
}

export function createKernelRunner(): KernelRunner {
  let engine: KernelEngine | undefined;
  let limit = 0;
  const touched = new Set<number>();
  let warm = 0;
  let handed: { components: C[]; wires: W[] } | null = null;
  const current = (): KernelEngine => {
    if (!engine) throw new Error('KernelRunner: resume() first');
    return engine;
  };
  return {
    resume(components, wires) {
      if (engine && handed && handed.components === components && handed.wires === wires) return true;
      handed = null;
      limit = components.length + 10;
      touched.clear();
      engine = KernelEngine.compile(components, wires);
      return !!engine;
    },
    tick(ids) {
      const comps = current().components;
      const ticked = tickClocks(comps, ids);
      if (ticked === comps) return { ticked: false, levelChanged: false };
      handed = null;
      let levelChanged = false;
      for (let i = 0; i < comps.length; i++) {
        const before = comps[i];
        const after = ticked[i];
        if (after === before) continue;
        touched.add(i);
        if (after.state.on !== before.state.on) levelChanged = true;
        const { inputs, outputs } = before;
        Object.assign(before, after);
        if (after.inputs !== inputs) after.inputs.forEach((p, k) => Object.assign(inputs[k] ?? {}, p));
        if (after.outputs !== outputs) after.outputs.forEach((p, k) => Object.assign(outputs[k] ?? {}, p));
        before.inputs = inputs;
        before.outputs = outputs;
      }
      return { ticked: true, levelChanged };
    },
    run() {
      const e = current();
      handed = null;
      if (limit <= 0) return { components: e.components, wires: e.wires };
      if (e.warmRestart(touched)) warm++;
      else e.restart();
      touched.clear();
      return e.run(limit, true);
    },
    hand() {
      const e = current();
      e.writeBack();
      const components = e.components.map((c) => ({ ...c, inputs: c.inputs.map((p) => ({ ...p })), outputs: c.outputs.map((p) => ({ ...p })), state: { ...c.state } }));
      const wires = e.wires.map((w) => ({ ...w }));
      handed = { components, wires };
      return { components, wires };
    },
    warmStarts: () => warm,
  };
}
