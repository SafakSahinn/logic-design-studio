// The compiled fast kernel (v2.0 A-1): fast mode on typed arrays. It runs the circuit with the very rules of the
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
// (a net's objects may disagree with each other then, as the engine compares each one), and writeBack(), which writes
// the outputs and nets that changed since it last ran. A run keeps no work per part or net that did not change: the
// marked parts wait in lists (the pure ones in a heap of their places in the level order), the dirty nets in a list,
// a wide net that no splitter joins is resolved on whole planes, and the nets a splitter joins on planes of their
// threads (a bit per thread, the runs of a net's bits on consecutive threads moved at once).
//
// The engine runs fast mode on it (simulateCircuit at the top level and createClockRunner, A-1b) when compile()
// takes the circuit, and on its own otherwise; the diff harness (tests/kernel-diff) checks it against the engine.
import type { CircuitComponentInstance, CircuitPin, CircuitWire } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { getPart, type DriveContext, type PartDefinition } from '../parts';
import { sameBits, wallClockNow } from '../utils/circuitEngine';
import { topologyOf, type CompiledNet } from '../utils/topology';
import {
  BIT_E,
  BIT_X,
  BIT_Z,
  FLAT_AND,
  FLAT_FF_D,
  FLAT_FF_JK,
  FLAT_FF_T,
  FLAT_FLIPFLOP,
  FLAT_GATE,
  FLAT_ODD,
  FLAT_ONE,
  FLAT_OR,
  FLAT_OUT_0Z,
  FLAT_OUT_Z1,
  FLAT_TRIG_FALLING,
  FLAT_TRIG_HIGH,
  FLAT_TRIG_LOW,
  FLAT_TRIG_RISING,
  widthMask,
  type KernelIo,
  type KernelPart,
  type KernelValues,
} from './types';
import { compileIc, IC_TYPE } from './ic';
import { DELAY_TYPE, flattenIcs, flatView, kernelFlattenIcs, shellOutputPin, type FlatCircuit } from './flatten';
import { handCopies } from '../utils/handedCopies';
import { bitSet, flipFlopBanks, kernelGateFast, kernelSlices, setPlace, type FlipFlopBanks } from './gateFast';
import { findSlices, type Slices } from './slices';
import { kernelIsland } from './island/flag';
import { buildIsland, samePlan, type IslandCensus } from './island/build';
import { Island, type IslandHost, type IslandStats } from './island/runtime';
import { islandC, type IslandWasmExports } from './island/c';
import { islandWasmBuilder, sourceKey } from './island/builder';

type C = CircuitComponentInstance;
type W = CircuitWire;

/** (kernelIsland) The islands' wasm modules by source key (the newest few), for a kernel that builds one again */
const islandModules = new Map<string, WebAssembly.Module>();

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

/** How a circuit is compiled: unit delay (an IC's inner circuit, as the engine settles it), and the ICs it sits in */
export interface KernelCompileOptions {
  /** Unit delay instead of fast mode: no part settles in level order, a part's outputs reach the nets in the next slice */
  unit?: boolean;
  /** The definitions of the ICs the circuit sits in (an IC that holds itself is not compiled) */
  stack?: readonly string[];
}

/** A pin as the engine leaves it: its value and bits */
export interface PinView {
  value: SignalValue;
  bits: SignalValue[] | undefined;
}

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
  private readonly pureOrder: number[];
  private readonly unit: boolean;
  private readonly stack: readonly string[];
  /** The parts that are not pure and are evaluated in every wave (PartDefinition.volatile: an IC, a part with an evaluator) */
  private readonly volatileParts: Int32Array;
  private readonly netOfPin: Map<string, number>;
  /** Per part, the nets of its pins (inputs, then outputs; -1: a pin on no net), flat from start indices */
  private readonly pinNetStart: Int32Array;
  private readonly pinNets: Int32Array;
  // Nets: planes, conflict, the objects agree with the planes, mask of the width, how the net is resolved (0: one
  // signal, 1: bit by bit on planes, its threads its own, 2: thread by thread, 3: width error)
  private readonly nd: Int32Array;
  private readonly nv: Int32Array;
  private readonly nz: Int32Array;
  private readonly ne: Int32Array;
  private readonly nConf: Uint8Array;
  private readonly nSynced: Uint8Array;
  private readonly nMask: Int32Array;
  private readonly nKind: Uint8Array;
  private readonly nHasWires: Uint8Array;
  private readonly nHasReaders: Uint8Array;
  // Per net: its driver slots, its reader parts, its threads (flat, from start indices)
  private readonly drvStart: Int32Array;
  private readonly drvSlot: Int32Array;
  private rdStart = new Int32Array(0);
  private rdPart = new Int32Array(0);
  /** Per net, its reader pins: their parts and their input indices (-1: an output pin), flat from start indices */
  private readonly rdAllStart: Int32Array;
  private readonly rdAllPart: Int32Array;
  private readonly rdAllInput: Int32Array;
  // A net that a splitter joins (kind 2) is resolved on planes of its threads: a bit per thread, the threads
  // numbered as the topology numbers them. Per such net: its runs of bits on consecutive threads (flat, 3 numbers a
  // run: its first bit, its length, its first thread), and the nets with drivers that share a thread with it
  private readonly segStart: Int32Array;
  private readonly segs: Int32Array;
  private readonly nbStart: Int32Array;
  private readonly nbList: Int32Array;
  // Per thread, the nets on it (flat, from start indices); in a resolution, the joined nets that are dirty
  private readonly thStart: Int32Array;
  private readonly thNet: Int32Array;
  private readonly joinedDirty: Int32Array;
  // The threads' resolved planes and conflict (kept from run to run), and in a resolution: what their drivers drive
  // (some 0, 1, e, x) and which threads are dirty
  private readonly td: Int32Array;
  private readonly tv: Int32Array;
  private readonly tz: Int32Array;
  private readonly te: Int32Array;
  private readonly tConf: Int32Array;
  private readonly t0: Int32Array;
  private readonly t1: Int32Array;
  private readonly tE: Int32Array;
  private readonly tX: Int32Array;
  private readonly tDirty: Int32Array;
  // In a resolution: the threads whose resolved planes or conflict changed, and the words that hold any of them
  private readonly tChg: Int32Array;
  private readonly chgWords: Int32Array;
  // Pulls (pull resistors, pins with a built-in pull): per net the level a bit nothing drives to a level reads (-1:
  // none, 0, 1, BIT_E for differing pulls or an unknown one), per thread the same on planes (pulled, its level 1, E)
  private readonly nPull: Int8Array;
  private readonly tpAny: Int32Array;
  private readonly tpV: Int32Array;
  private readonly tpE: Int32Array;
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
  // What changed since the objects were last written: slots and nets, as lists with a flag each
  private readonly sStale: Uint8Array;
  private readonly staleSlots: Int32Array;
  private staleSlotN = 0;
  private readonly nStale: Uint8Array;
  private readonly staleNets: Int32Array;
  private staleNetN = 0;
  // The planes the objects were last written with, per net and per slot (wOk / wsOk: 0 until written once after a
  // load): a stale net or slot whose planes came back to them is not written again (its objects hold them already)
  private readonly wd: Int32Array;
  private readonly wv: Int32Array;
  private readonly wz: Int32Array;
  private readonly we: Int32Array;
  private readonly wConf: Uint8Array;
  private readonly wOk: Uint8Array;
  private readonly wsd: Int32Array;
  private readonly wsv: Int32Array;
  private readonly wsz: Int32Array;
  private readonly wse: Int32Array;
  private readonly wsVal: Uint8Array;
  private readonly wsLen: Int32Array;
  private readonly wsSet: Uint8Array;
  private readonly wsOk: Uint8Array;
  private readonly sources: Int32Array;
  // A steady source (KernelHook steady) drives once after a full start or a change of it: it is steady, it drove
  private readonly steadySrc: Uint8Array;
  private readonly steadyDriven: Uint8Array;
  private readonly driveCtx: DriveContext[];
  /** The parts the ticks move (PartDefinition.tick) */
  private readonly tickParts: Int32Array;
  private readonly ios: KernelIo[];
  private kparts: (KernelPart | undefined)[];
  // The flat parts (KernelPart.flat): per part its op (0: none, it has an evaluator) and where its arguments and state
  // start in the shared arrays
  private readonly fOp: Uint8Array;
  private readonly fArgAt: Int32Array;
  private readonly fStAt: Int32Array;
  private fArgs = new Int32Array(0);
  private fSt = new Int32Array(0);
  // Marks: the parts to evaluate. A pure part waits in a heap of its places in the pure order (the current pass's, or
  // the next pass's when its place is already behind), a part that is not pure in a list
  private readonly marked: Uint8Array;
  /** Places of each pure part in the pure order (flat, ascending; none for a part that is not pure) */
  private readonly occStart: Int32Array;
  private readonly occPos: Int32Array;
  private heap: Int32Array;
  private heapN = 0;
  private nextHeap: Int32Array;
  private nextHeapN = 0;
  /**
   * kernelGateFast (gateFast.ts): the heaps as bit sets of places (heapN / nextHeapN still count them), and the
   * flip-flop banks
   */
  private readonly gateFast = kernelGateFast();
  private pend = new Int32Array(0);
  private pendNext = new Int32Array(0);
  private banks: FlipFlopBanks | undefined;
  /**
   * Per bank: every member was evaluated since the last full start (its state and outputs as its evaluation left
   * them, its last clock level the bank's), and that clock level
   */
  private bankClean = new Uint8Array(0);
  private bankClk = new Int32Array(0);
  /**
   * Per part: a 1-bit flat gate that alone drives a plain 1-bit net (1), or the one thread of a 1-bit net a splitter
   * joins (2, its thread in gateThread): settleSets puts its output on the net itself
   */
  private fastGate = new Uint8Array(0);
  private gateThread = new Int32Array(0);
  /**
   * Per fast gate, its shape for gateCode: 0 any, 1 AND / 2 OR of two or more inputs, 3 XOR of two, each input on a
   * net and none negated (the inversion and the output mode still apply)
   */
  private gateShape = new Uint8Array(0);
  /**
   * Per net: a net a splitter joins that no part evaluation reads (every reader pin a shell's, a splitter's or a part's
   * with no evaluator), whose assignment threadNow leaves to flushViewNets; the nets it left, as a list with a flag each
   */
  private viewOnly = new Uint8Array(0);
  private viewDeferred = new Uint8Array(0);
  private viewNets = new Int32Array(0);
  private viewNetN = 0;
  /**
   * (kernelIsland) Per net: a net a splitter joins that no input group of the island is (islandNetGroup -1) and whose
   * readers with an evaluator are all the island's members, so only views read it while the island runs; resolveNets
   * leaves its assignment to flushIsland then. The nets it left, as a list with a flag each
   */
  private islandView = new Uint8Array(0);
  private islandViewDeferred = new Uint8Array(0);
  private islandViewNets = new Int32Array(0);
  private islandViewN = 0;
  /**
   * (kernelSlices, slices.ts) Word slices: on once the kernel is compiled (compile); per part its slice's leader (-1:
   * none) and the slice it leads (-1: none); per group its last word (planes d, v) and the lanes of an internal output
   * not yet written (flushSlices); per slice, whether its words hold its gates' codes; the leader being evaluated or
   * written (its own members' marks are dropped)
   */
  private readonly slicesOn: boolean;
  private slicesReady = false;
  private slices: Slices | undefined;
  private sliceLead: Int32Array;
  private sliceOfLead: Int32Array;
  private sliceD = new Int32Array(0);
  private sliceV = new Int32Array(0);
  private sliceDirty = new Int32Array(0);
  private sliceGroupLead = new Int32Array(0);
  private sliceSynced = new Uint8Array(0);
  private sliceFlush = new Int32Array(0);
  private sliceFlushN = 0;
  private evalLead = -1;
  /**
   * (kernelIsland, island/) The compiled gate island: on once the kernel is compiled (compile); its members are marked
   * through its lead, a flip-flop evaluated with the parts that are not pure, whose evaluation is the island's
   */
  private readonly islandOn: boolean;
  private islandReady = false;
  private island: Island | undefined;
  private islandMember = new Uint8Array(0);
  private islandLead = -1;
  private islandWhy = '';
  private islandCensus: IslandCensus | undefined;
  private islandHost: IslandHost | undefined;
  /** (kernelIsland) Per net its island input group, or -1 (assign reports a change of an input to the active island) */
  private islandNetGroup: Int32Array | undefined;
  /**
   * The island runs its members; else it is suspended (an input it reads was undefined, island/runtime.ts) and the
   * members run as kernel parts on the reader lists without it (rdPlain) until a settled run finds the inputs defined
   */
  private islandActive = false;
  private rdPlain: [Int32Array<ArrayBuffer>, Int32Array<ArrayBuffer>] | undefined;
  private rdIsland: [Int32Array<ArrayBuffer>, Int32Array<ArrayBuffer>] | undefined;
  private settling = false;
  private curPos = -1;
  private np: Int32Array;
  private npN = 0;
  /** The list is in index order (it is sorted before the parts are evaluated) */
  private npSorted = true;
  private npRun: Int32Array;
  /** The parts that are not pure, in index order (a marked one is in the list) */
  private readonly nonPure: Int32Array;
  // Run state
  private readonly netDirty: Uint8Array;
  private readonly dirty: Int32Array;
  private dirtyN = 0;
  private readonly netSeen: Uint8Array;
  private readonly toAssign: Int32Array;
  private changed = false;
  private settledRun = false;
  private logging = false;
  private readonly netLogged: Uint8Array;
  /** Wires that carry an oscillation mark */
  private oscMarks: number;
  private tick = 0;
  private now = 0;
  // Parts that read the tick or the time (KernelIo.tick / now): every warm start evaluates them again
  private readonly runReaders: Uint8Array;
  private runReaderList: number[] = [];
  /** A part read the other parts (KernelIo.parts): no warm start for this kernel, as on the engine */
  private readsParts = false;
  private readonly values: KernelValues;

  /** The circuit compiled for the kernel, or undefined when it has a part or a net the kernel does not run */
  static compile(components: C[], wires: W[], options: KernelCompileOptions = {}): KernelEngine | undefined {
    // Flattened ICs (experiment, flatten.ts): fast mode at the top level, else (or when the flat circuit does not
    // compile, e.g. a loop of pure parts through an IC) as usual
    if (kernelFlattenIcs() && !options.unit && !options.stack?.length) {
      const flat = flattenIcs(components, wires);
      const engine = flat && KernelEngine.build(flat.components, flat.wires, options);
      if (engine) {
        engine.flat = flat;
        engine.icDirty = new Uint8Array(flat.icParent.length).fill(1);
        engine.slotOwner = new Int32Array(engine.slotPin.length);
        for (let ci = 0; ci < engine.count; ci++) engine.slotOwner.fill(ci, engine.outBase[ci], engine.outBase[ci + 1]);
        engine.stateOwners = Int32Array.from(engine.kparts.flatMap((kp, ci) => (kp?.writeState && flat.partOwner[ci] >= 0 ? [flat.partOwner[ci]] : [])));
        engine.readySlices();
        engine.readyIsland();
        return engine;
      }
    }
    const engine = KernelEngine.build(components, wires, options);
    engine?.readySlices();
    engine?.readyIsland();
    return engine;
  }

  /** (kernelIsland) The island, once the kernel is compiled; a full start follows (the members' marks go to its lead) */
  private readyIsland(): void {
    if (!this.islandOn) return;
    this.islandReady = true;
    this.listReaders();
    this.load();
  }

  /** (kernelIsland) The island of the flat parts as they stand (listReaders), or none */
  private buildIslandNow(): void {
    this.syncIsland();
    const was = this.island;
    this.island = undefined;
    this.islandNetGroup = undefined;
    this.islandLead = -1;
    this.islandMember = new Uint8Array(this.count);
    const found = buildIsland({
      count: this.count,
      fOp: this.fOp,
      fArgAt: this.fArgAt,
      fArgs: this.fArgs,
      slotNet: this.slotNet,
      sWidth: this.sWidth,
      netWidth: (ni) => this.nets[ni].width,
      nKind: this.nKind,
      drvStart: this.drvStart,
      drvSlot: this.drvSlot,
      segStart: this.segStart,
      segs: this.segs,
      threads: this.thStart.length - 1,
    });
    this.islandCensus = found.census;
    if ('why' in found) {
      this.islandWhy = found.why;
      return;
    }
    const lead = found.plan.lead;
    // (the lead is evaluated with the parts that are not pure)
    if (this.occStart[lead] !== this.occStart[lead + 1] || !this.kparts[lead]) {
      this.islandWhy = 'lead is pure';
      return;
    }
    this.islandWhy = '';
    // (the same island again, e.g. after a restart: it keeps its code, a full start follows; a net with no driver that
    // no splitter joins keeps its value)
    const same = was !== undefined && samePlan(was.plan, found.plan);
    this.island = same ? was : new Island(found.plan, (ni) => this.drvStart[ni] === this.drvStart[ni + 1] && this.nKind[ni] !== 2);
    this.island.restart();
    this.islandNetGroup = this.island.netGroups(this.nets.length);
    for (const ci of found.plan.members) this.islandMember[ci] = 1;
    this.islandLead = lead;
    this.island.setExternal(Uint8Array.from(found.plan.oSlot, (j) => (this.islandSlotExternal(j) ? 1 : 0)));
    if (!same) this.requestIslandWasm();
    this.islandHost = {
      nd: this.nd,
      nv: this.nv,
      fSt: () => this.fSt,
      fStAt: this.fStAt,
      drive: (j, d, v) => this.drive(j, d, v, 0, 0),
    };
  }

  /**
   * (kernelIsland) Something but the island evaluates the net of output slot j (or a net on its threads): a part with
   * an evaluator or a pure part that is no member. Else only views read it (an input port's net of a flat IC too: its
   * lag is taken after a flush, snapLag), and the island drives it when the kernel is read (flushIsland)
   */
  private islandSlotExternal(j: number): boolean {
    const ni = this.slotNet[j];
    if (ni < 0) return false;
    const nets = new Set<number>([ni]);
    if (this.nKind[ni] === 2)
      for (let q = this.segStart[ni]; q < this.segStart[ni + 1]; q += 3)
        for (let t = this.segs[q + 2]; t < this.segs[q + 2] + this.segs[q + 1]; t++) for (let k = this.thStart[t]; k < this.thStart[t + 1]; k++) nets.add(this.thNet[k]);
    for (const nj of nets) {
      for (let k = this.rdAllStart[nj]; k < this.rdAllStart[nj + 1]; k++) {
        const ci = this.rdAllPart[k];
        if (this.islandMember[ci]) continue;
        if (this.kparts[ci] || this.occStart[ci] !== this.occStart[ci + 1]) return true;
      }
    }
    return false;
  }

  /** (kernelIsland) The island's flip-flops' last clock levels into their state words, before they are read or moved */
  private syncIsland(): void {
    if (this.islandActive) this.island!.syncState(this.fSt, this.fStAt);
  }

  /** (kernelIsland) The island's output slots that only views read, driven and resolved before the kernel is read */
  private flushIsland(): void {
    if (!this.islandActive) return;
    if (this.island!.pending()) {
      this.island!.flush(this.islandHost!);
      this.resolveNets();
    }
    if (this.islandViewN > 0) this.flushIslandViews();
  }

  /**
   * (kernelIsland) islandView: the joined nets no input group of the island is and whose readers with an evaluator (a
   * quiet pin's part too) are all members; none while there is no island
   */
  private listIslandViews(): void {
    const nn = this.island !== undefined ? this.nets.length : 0;
    this.islandView = new Uint8Array(nn);
    this.islandViewDeferred = new Uint8Array(nn);
    this.islandViewNets = new Int32Array(nn);
    this.islandViewN = 0;
    for (let ni = 0; ni < nn; ni++) {
      // (a width error's value never changes: resolveNets could not count its change)
      if (this.nKind[ni] !== 2 || this.islandNetGroup![ni] >= 0 || this.nMask[ni] === 0) continue;
      let read = false;
      for (let k = this.rdAllStart[ni]; k < this.rdAllStart[ni + 1] && !read; k++) {
        const ci = this.rdAllPart[k];
        if (!this.islandMember[ci] && (this.kparts[ci] || this.occStart[ci] !== this.occStart[ci + 1])) read = true;
      }
      if (!read) this.islandView[ni] = 1;
    }
  }

  /**
   * (kernelIsland) The nets resolveNets left for later, each assigned once from its threads. Such a net marks only the
   * island's lead, whose evaluation loads no net but its input groups' (a spare evaluation does nothing), so assigning
   * it later gives the same values to every evaluation; resolveNets counted its change for the wave already
   */
  private flushIslandViews(): void {
    const n = this.islandViewN;
    this.islandViewN = 0;
    for (let i = 0; i < n; i++) {
      const nj = this.islandViewNets[i];
      this.islandViewDeferred[nj] = 0;
      let d = 0;
      let v = 0;
      let z = 0;
      let e = 0;
      let conf = 0;
      const sTo = this.segStart[nj + 1];
      for (let q = this.segStart[nj]; q < sTo; q += 3) {
        const b = this.segs[q];
        const len = this.segs[q + 1];
        const tt = this.segs[q + 2];
        d |= gather(this.td, len, tt) << b;
        v |= gather(this.tv, len, tt) << b;
        z |= gather(this.tz, len, tt) << b;
        e |= gather(this.te, len, tt) << b;
        conf |= gather(this.tConf, len, tt);
      }
      // (as assign, but its readers are not marked: they are the island's members, which read no such net)
      const m = this.nMask[nj];
      d &= m;
      v &= d;
      z &= m & ~d;
      e &= m & ~d & ~z;
      const c = conf !== 0 ? 1 : 0;
      const valueChanged = this.nd[nj] !== d || this.nv[nj] !== v || this.nz[nj] !== z || this.ne[nj] !== e;
      if (!valueChanged && this.nConf[nj] === c) continue;
      this.nd[nj] = d;
      this.nv[nj] = v;
      this.nz[nj] = z;
      this.ne[nj] = e;
      this.nConf[nj] = c;
      if (!this.nStale[nj]) {
        this.nStale[nj] = 1;
        this.staleNets[this.staleNetN++] = nj;
      }
      if (valueChanged && this.logging && this.nHasWires[nj]) this.netLogged[nj] = 1;
    }
  }

  /**
   * (kernelIsland) When the host builds wasm (builder.ts: the desktop's sim worker), the island's chunk loop as C is
   * built in the background and runs the chunks once it is ready, if the island is still this one; else it stays JS
   */
  private requestIslandWasm(): void {
    const builder = islandWasmBuilder();
    const island = this.island;
    if (!builder || !island) return;
    const { rStart, rChunk } = island.readers();
    const source = islandC(island.plan, rStart, rChunk);
    const key = sourceKey(source);
    const swapIn = (mod: WebAssembly.Module): void => {
      try {
        island.useWasm(new WebAssembly.Instance(mod).exports as unknown as IslandWasmExports);
      } catch (e) {
        console.warn('island wasm not used:', e);
      }
    };
    // (a kernel compiled again builds the same island: its module at once)
    const known = islandModules.get(key);
    if (known) {
      swapIn(known);
      return;
    }
    builder({ key, source }).then(
      (bytes) => {
        if (!bytes) return;
        let mod: WebAssembly.Module;
        try {
          mod = new WebAssembly.Module(bytes as Uint8Array<ArrayBuffer>);
        } catch (e) {
          console.warn('island wasm not used:', e);
          return;
        }
        islandModules.set(key, mod);
        if (islandModules.size > 4) islandModules.delete(islandModules.keys().next().value!);
        if (this.island === island) swapIn(mod);
      },
      () => undefined,
    );
  }

  /**
   * (kernelIsland) The island's evaluation found an undefined input: the members run as kernel parts from the next
   * wave, on the nets and state words the island left (its waiting outputs driven first)
   */
  private suspendIsland(): void {
    const island = this.island!;
    island.syncState(this.fSt, this.fStAt);
    island.flush(this.islandHost!);
    // (the members read their nets as kernel parts from now on)
    if (this.islandViewN > 0) this.flushIslandViews();
    this.islandActive = false;
    [this.rdStart, this.rdPart] = this.rdPlain!;
    for (const ci of island.plan.members) this.mark(ci);
  }

  /** (kernelIsland) After a settled run: a suspended island whose inputs are all defined runs again, afresh */
  private resumeIsland(): boolean {
    const island = this.island!;
    if (!island.inputsDefined(this.islandHost!)) return false;
    this.islandActive = true;
    [this.rdStart, this.rdPart] = this.rdIsland!;
    island.restart();
    this.mark(this.islandLead);
    return true;
  }

  /** (kernelIsland) The island's census and counters, or why there is none (tests, measurements) */
  islandInfo(): { why: string; census?: IslandCensus; stats?: IslandStats } {
    return { why: this.island ? '' : this.islandReady ? this.islandWhy : 'off', census: this.islandCensus, stats: this.island?.stats };
  }

  /** (kernelSlices) The slices, once the flat circuit is known (its input ports' nets are written early) */
  private readySlices(): void {
    if (!this.slicesOn) return;
    this.slicesReady = true;
    this.buildSlices();
  }

  /** The flat circuit this kernel runs (flatten.ts), whose view() is the app's circuit */
  private flat: FlatCircuit | undefined;
  /** A flat run's last wave: the input ports' nets are kept after the pure parts settle (snapLag) */
  private lastWave = false;
  private lagPlanes: Int32Array | undefined;
  /**
   * After a flat run that stopped at its limit, per input port net whose value changed after the pure parts settled in
   * the last wave, that value: the inner side shows it, as a nested IC's inner state holds its last evaluation's
   */
  private lag: Map<number, PinView> | undefined;
  /** A flat circuit's last view, until the kernel runs, ticks or starts again (view()) */
  private viewed: { components: C[]; wires: W[] } | undefined;
  /**
   * Per flattened IC (FlatCircuit.icParent), a part or wire in it was written since the last view (its view is built
   * again, an IC that stayed as it was keeps its last one); the inner parts' owners that write a state at every
   * write-back; per output slot, its part
   */
  private icDirty: Uint8Array | undefined;
  private stateOwners = new Int32Array(0);
  private slotOwner = new Int32Array(0);
  /** The last view showed a lag (the next one builds every IC again) */
  private viewLagged = false;

  /** IC `o` and the ICs around it changed (icDirty) */
  private dirtyIc(o: number): void {
    const dirty = this.icDirty!;
    const parent = this.flat!.icParent;
    while (o >= 0 && !dirty[o]) {
      dirty[o] = 1;
      o = parent[o];
    }
  }

  private static build(components: C[], wires: W[], options: KernelCompileOptions): KernelEngine | undefined {
    const topology = topologyOf(components, wires);
    if (topology.fastLoop && !options.unit) return undefined;
    const ids = new Set<string>();
    let pins = 0;
    for (const c of components) {
      const def = getPart(c.type);
      if (def && !supported(def, c.type)) return undefined;
      for (const p of c.inputs) {
        ids.add(p.id);
        pins++;
      }
      for (const p of c.outputs) {
        ids.add(p.id);
        pins++;
      }
    }
    // A pin id given twice: the netlist keeps the last pin with it
    if (ids.size !== pins) return undefined;
    const engine = new KernelEngine(components, wires, topology, options);
    return engine.kparts.every((kp, ci) => kp || !engine.defs[ci]?.simulate) ? engine : undefined;
  }

  private constructor(components: C[], wires: W[], topology: ReturnType<typeof topologyOf>, options: KernelCompileOptions) {
    this.unit = !!options.unit;
    this.stack = options.stack ?? [];
    this.components = components.map((c) => ({ ...c, inputs: c.inputs.map((p) => ({ ...p })), outputs: c.outputs.map((p) => ({ ...p })), state: { ...c.state } }));
    this.wires = wires.map((w) => ({ ...w }));
    this.oscMarks = this.wires.reduce((n, w) => (w.oscillating ? n + 1 : n), 0);
    const comps = this.components;
    const count = comps.length;
    this.count = count;
    this.defs = comps.map((c) => getPart(c.type));
    const pinAt: CircuitPin[] = [];
    this.slotPin = [];
    this.outBase = new Int32Array(count + 1);
    comps.forEach((c, i) => {
      c.inputs.forEach((p) => pinAt.push(p));
      c.outputs.forEach((p) => {
        pinAt.push(p);
        this.slotPin.push(p);
      });
      this.outBase[i + 1] = this.outBase[i] + c.outputs.length;
    });
    const nets = topology.nets;
    this.nets = nets;
    this.netOfPin = topology.netOfPin;
    // Unit delay: no part is settled in level order
    this.pureOrder = this.unit ? [] : topology.pureOrder;
    this.netWires = nets.map((n) => n.wires.map((wi) => this.wires[wi]));
    this.netReaders = nets.map((n) => n.readers.map((k) => pinAt[k]));
    this.wireNet = new Int32Array(this.wires.length).fill(-1);
    nets.forEach((n, ni) => n.wires.forEach((wi) => (this.wireNet[wi] = ni)));
    const nn = nets.length;
    this.nd = new Int32Array(nn);
    this.nv = new Int32Array(nn);
    this.nz = new Int32Array(nn);
    this.ne = new Int32Array(nn);
    this.nConf = new Uint8Array(nn);
    this.nSynced = new Uint8Array(nn);
    this.nMask = Int32Array.from(nets, (n) => (n.width > 1 ? widthMask(n.width) : 1));
    this.nHasWires = Uint8Array.from(nets, (n) => (n.wires.length > 0 ? 1 : 0));
    this.nHasReaders = Uint8Array.from(nets, (n) => (n.readers.length > 0 ? 1 : 0));
    this.netDirty = new Uint8Array(nn);
    this.dirty = new Int32Array(nn);
    this.netSeen = new Uint8Array(nn);
    this.netLogged = new Uint8Array(nn);
    this.toAssign = new Int32Array(nn);
    this.nStale = new Uint8Array(nn);
    this.staleNets = new Int32Array(nn);
    this.wd = new Int32Array(nn);
    this.wv = new Int32Array(nn);
    this.wz = new Int32Array(nn);
    this.we = new Int32Array(nn);
    this.wConf = new Uint8Array(nn);
    this.wOk = new Uint8Array(nn);
    const flat = (lists: readonly (readonly number[])[]): [Int32Array, Int32Array] => {
      const start = new Int32Array(lists.length + 1);
      lists.forEach((l, i) => (start[i + 1] = start[i] + l.length));
      const all = new Int32Array(start[lists.length]);
      lists.forEach((l, i) => all.set(l, start[i]));
      return [start, all];
    };
    [this.drvStart, this.drvSlot] = flat(nets.map((n) => n.driverSlots));
    [this.rdAllStart, this.rdAllPart] = flat(nets.map((n) => n.readerOwners));
    const inputAt: number[] = [];
    comps.forEach((c) => {
      c.inputs.forEach((_, i) => inputAt.push(i));
      c.outputs.forEach(() => inputAt.push(-1));
    });
    this.rdAllInput = Int32Array.from(nets.flatMap((n) => n.readers.map((k) => inputAt[k])));
    [this.pinNetStart, this.pinNets] = flat(comps.map((c) => [...c.inputs, ...c.outputs].map((p) => this.netOfPin.get(p.id) ?? -1)));
    const members = topology.threadMembers;
    // A wide net whose every thread is its own (no splitter joins it) is resolved on whole planes
    this.nKind = Uint8Array.from(nets, (n, ni) => {
      if (n.width === 0) return 3;
      if (!n.bitNet) return 0;
      const own = n.threads!.every((t) => members[t].length === 1 && members[t][0][0] === ni);
      return own ? 1 : 2;
    });
    const joined = (ni: number) => this.nKind[ni] === 2;
    [this.segStart, this.segs] = flat(
      nets.map((n, ni) => {
        const runs: number[] = [];
        if (!joined(ni)) return runs;
        const th = n.threads!;
        for (let b = 0; b < th.length; b++) {
          if (b > 0 && th[b] === th[b - 1] + 1) runs[runs.length - 2]++;
          else runs.push(b, 1, th[b]);
        }
        return runs;
      }),
    );
    [this.nbStart, this.nbList] = flat(
      nets.map((n, ni) => {
        if (!joined(ni)) return [];
        // (a net with no driver adds nothing to its threads: a splitter's side, the usual case)
        const seen = new Set<number>();
        for (const t of n.threads!) for (const [nj] of members[t]) if (nets[nj].driverSlots.length > 0) seen.add(nj);
        return [...seen];
      }),
    );
    [this.thStart, this.thNet] = flat(members.map((ms) => ms.map(([nj]) => nj)));
    this.joinedDirty = new Int32Array(nn);
    const words = ((members.length + 31) >> 5) + 1;
    this.td = new Int32Array(words);
    this.tv = new Int32Array(words);
    this.tz = new Int32Array(words);
    this.te = new Int32Array(words);
    this.tConf = new Int32Array(words);
    this.t0 = new Int32Array(words);
    this.t1 = new Int32Array(words);
    this.tE = new Int32Array(words);
    this.tX = new Int32Array(words);
    this.tDirty = new Int32Array(words);
    this.tChg = new Int32Array(words);
    this.chgWords = new Int32Array(words);
    // The pulls on each net, as the engine's netPulls gathers them (a set of levels: bit 0 for 0, 1 for 1, 2 for E)
    const pullSet = nets.map((n) => {
      let set = 0;
      for (const k of n.pulls) {
        const ci = topology.pinComp[k];
        const pn = this.defs[ci]?.net;
        const own = pn?.pull?.(comps[ci]);
        const pin = pn?.pinPull ? pn.pinPull(comps[ci], pinAt[k]) : undefined;
        for (const l of [own, pin]) if (l !== undefined && l !== null) set |= l === 0 ? 1 : l === 1 ? 2 : 4;
      }
      return set;
    });
    const pullCode = (set: number): number => (set === 0 ? -1 : set === 1 ? 0 : set === 2 ? 1 : BIT_E);
    this.nPull = Int8Array.from(pullSet, pullCode);
    this.tpAny = new Int32Array(words);
    this.tpV = new Int32Array(words);
    this.tpE = new Int32Array(words);
    members.forEach((mem, t) => {
      let set = 0;
      for (const [nj] of mem) set |= pullSet[nj];
      const c = pullCode(set);
      if (c < 0) return;
      this.tpAny[t >> 5] |= 1 << (t & 31);
      if (c === 1) this.tpV[t >> 5] |= 1 << (t & 31);
      if (c === BIT_E) this.tpE[t >> 5] |= 1 << (t & 31);
    });
    const ns = this.slotPin.length;
    this.sd = new Int32Array(ns);
    this.sv = new Int32Array(ns);
    this.sz = new Int32Array(ns);
    this.se = new Int32Array(ns);
    this.sVal = new Uint8Array(ns);
    this.sLen = new Int32Array(ns);
    this.sHasBits = new Uint8Array(ns);
    this.sSet = new Uint8Array(ns);
    this.sStale = new Uint8Array(ns);
    this.staleSlots = new Int32Array(ns);
    this.wsd = new Int32Array(ns);
    this.wsv = new Int32Array(ns);
    this.wsz = new Int32Array(ns);
    this.wse = new Int32Array(ns);
    this.wsVal = new Uint8Array(ns);
    this.wsLen = new Int32Array(ns);
    this.wsSet = new Uint8Array(ns);
    this.wsOk = new Uint8Array(ns);
    this.sWidth = Int32Array.from(this.slotPin, (p) => p.width ?? 1);
    this.slotNet = Int32Array.from(this.slotPin, (p) => this.netOfPin.get(p.id) ?? -1);
    const sources: number[] = [];
    const ticked: number[] = [];
    this.defs.forEach((d, ci) => {
      if (d?.drive) sources.push(ci);
      if (d?.tick) ticked.push(ci);
    });
    this.sources = Int32Array.from(sources);
    this.steadySrc = Uint8Array.from(this.defs, (d) => {
      const hook = d?.kernel;
      return hook && 'source' in hook && hook.steady ? 1 : 0;
    });
    this.steadyDriven = new Uint8Array(count);
    this.tickParts = Int32Array.from(ticked);
    this.driveCtx = [];
    for (const ci of sources) this.driveCtx[ci] = this.driveContext(ci);
    // Marks
    const occ: number[][] = comps.map(() => []);
    this.pureOrder.forEach((ci, p) => occ[ci].push(p));
    [this.occStart, this.occPos] = flat(occ);
    this.marked = new Uint8Array(count);
    this.heap = new Int32Array(this.pureOrder.length);
    this.nextHeap = new Int32Array(this.pureOrder.length);
    if (this.gateFast) {
      this.pend = bitSet(this.pureOrder.length);
      this.pendNext = bitSet(this.pureOrder.length);
    }
    this.volatileParts = Int32Array.from(
      comps.flatMap((_, ci) => (this.defs[ci]?.volatile && this.defs[ci]?.simulate && this.occStart[ci] === this.occStart[ci + 1] ? [ci] : [])),
    );
    this.np = new Int32Array(count);
    this.npRun = new Int32Array(count);
    this.nonPure = Int32Array.from(comps.flatMap((_, ci) => (this.occStart[ci] === this.occStart[ci + 1] ? [ci] : [])));
    this.values = {
      d: this.nd,
      v: this.nv,
      z: this.nz,
      e: this.ne,
      out: (slot, d, v, z, e) => this.drive(slot, d, v, z, e),
    };
    this.runReaders = new Uint8Array(count);
    const readsRun = (ci: number) => {
      if (this.runReaders[ci]) return;
      this.runReaders[ci] = 1;
      this.runReaderList.push(ci);
    };
    this.ios = comps.map((c, ci) => ({
      inNet: c.inputs.map((p) => this.netOfPin.get(p.id) ?? -1),
      connected: c.inputs.map((p) => {
        const ni = this.netOfPin.get(p.id);
        return ni !== undefined && (nets[ni].wires.length > 0 || nets[ni].pinIds.length > 1);
      }),
      outConnected: c.outputs.map((p) => {
        const ni = this.netOfPin.get(p.id);
        return ni !== undefined && (nets[ni].wires.length > 0 || nets[ni].pinIds.length > 1);
      }),
      outSlot: c.outputs.map((_, i) => this.outBase[ci] + i),
      readAt: (i: number, w: number) => {
        const ni = this.netOfPin.get(c.inputs[i]?.id ?? '');
        if (ni === undefined) return -1;
        const nw = nets[ni].width;
        if (nw === 0 || nw === w) return ni;
        return w === 1 ? undefined : -1;
      },
      tick: () => {
        readsRun(ci);
        return this.tick;
      },
      now: () => {
        readsRun(ci);
        return this.now;
      },
      parts: () => {
        this.readsParts = true;
        return this.components;
      },
    }));
    // (the island and the slices both take the flat gates: the island wins)
    this.islandOn = kernelIsland() && this.gateFast && !this.unit;
    this.slicesOn = kernelSlices() && !this.unit && !this.islandOn;
    this.sliceLead = new Int32Array(count).fill(-1);
    this.sliceOfLead = new Int32Array(count).fill(-1);
    this.fOp = new Uint8Array(count);
    this.fArgAt = new Int32Array(count);
    this.fStAt = new Int32Array(count);
    this.kparts = this.compileParts();
    this.flatten();
    this.listOscCandidates();
    this.listReaders();
    this.load();
  }

  /** The parts a change of each net marks: its readers but the pins their parts call quiet (KernelPart.quiet) */
  private listReaders(): void {
    // (kernelIsland) the nets left for later take their values on the lists they were left on
    if (this.islandViewN > 0) this.flushIslandViews();
    if (this.islandReady) this.buildIslandNow();
    // (kernelGateFast) a flip-flop in a bank is marked through its bank's leader, once per net
    const banks = this.gateFast ? this.listBanks() : undefined;
    if (this.gateFast) this.listFastGates();
    // (kernelIsland) a member is marked through the island's lead, once per net; the lists without that too (rdPlain)
    const lists = (island: boolean): [Int32Array<ArrayBuffer>, Int32Array<ArrayBuffer>] => {
      const start = new Int32Array(this.nets.length + 1);
      const parts: number[] = [];
      const seen = banks && new Int32Array(this.count).fill(-1);
      let leadSeen = -1;
      for (let ni = 0; ni < this.nets.length; ni++) {
        for (let k = this.rdAllStart[ni]; k < this.rdAllStart[ni + 1]; k++) {
          let ci = this.rdAllPart[k];
          // (a part that is not pure and has no evaluator is never marked: a flat IC's port shells, LEDs)
          if (!this.kparts[ci] && this.occStart[ci] === this.occStart[ci + 1]) continue;
          if (this.kparts[ci]?.quiet?.includes(this.rdAllInput[k])) continue;
          if (island && this.islandMember[ci]) {
            if (leadSeen === ni) continue;
            leadSeen = ni;
            parts.push(this.islandLead);
            continue;
          }
          if (banks) {
            ci = banks.leader[ci];
            if (seen![ci] === ni) continue;
            seen![ci] = ni;
          }
          parts.push(ci);
        }
        start[ni + 1] = parts.length;
      }
      return [start, Int32Array.from(parts)];
    };
    [this.rdStart, this.rdPart] = lists(this.island !== undefined);
    this.rdIsland = this.island !== undefined ? [this.rdStart, this.rdPart] : undefined;
    this.rdPlain = this.island !== undefined ? lists(false) : undefined;
    this.islandActive = this.island !== undefined;
    this.listIslandViews();
    if (this.gateFast) this.listViewNets();
    if (this.slicesReady) this.buildSlices();
  }

  /** (kernelSlices) Finds the slices (slices.ts) and starts them unwritten: their first evaluation writes every lane */
  private buildSlices(): void {
    const count = this.count;
    const slotPart = new Int32Array(this.slotPin.length);
    for (let ci = 0; ci < count; ci++) slotPart.fill(ci, this.outBase[ci], this.outBase[ci + 1]);
    const inNets = new Set(this.flat?.inNets ?? []);
    // (a joined net: the nets on its threads)
    const onThreads = (ni: number): number[] => {
      if (this.nKind[ni] !== 2) return [ni];
      const all = new Set<number>();
      for (let q = this.segStart[ni]; q < this.segStart[ni + 1]; q += 3) {
        for (let t = this.segs[q + 2]; t < this.segs[q + 2] + this.segs[q + 1]; t++) for (let k = this.thStart[t]; k < this.thStart[t + 1]; k++) all.add(this.thNet[k]);
      }
      return [...all];
    };
    const found = findSlices({
      count,
      id: (ci) => this.components[ci].id,
      fastGate: this.fastGate,
      args: this.fArgs,
      argAt: this.fArgAt,
      occStart: this.occStart,
      occPos: this.occPos,
      slotNet: this.slotNet,
      drivers: (ni) => {
        const ps: number[] = [];
        for (const nj of onThreads(ni)) for (let k = this.drvStart[nj]; k < this.drvStart[nj + 1]; k++) ps.push(slotPart[this.drvSlot[k]]);
        return ps;
      },
      readers: (ni) => {
        const ps: number[] = [];
        for (const nj of onThreads(ni)) for (let k = this.rdAllStart[nj]; k < this.rdAllStart[nj + 1]; k++) if (this.kparts[this.rdAllPart[k]] || this.occStart[this.rdAllPart[k] + 1] > this.occStart[this.rdAllPart[k]]) ps.push(this.rdAllPart[k]);
        return ps;
      },
      plain: (ni) => this.nKind[ni] === 0 && this.drvStart[ni + 1] - this.drvStart[ni] === 1 && this.nPull[ni] < 0 && !inNets.has(ni),
    });
    this.slices = found;
    this.sliceLead = found?.lead ?? new Int32Array(count).fill(-1);
    this.sliceOfLead = found?.sliceOf ?? new Int32Array(count).fill(-1);
    const ng = found ? found.gLanes.length : 0;
    this.sliceD = new Int32Array(ng);
    this.sliceV = new Int32Array(ng);
    this.sliceDirty = new Int32Array(ng);
    this.sliceFlush = new Int32Array(ng);
    this.sliceFlushN = 0;
    this.sliceGroupLead = new Int32Array(ng);
    if (found) for (let s = 0; s < found.count; s++) for (let q = found.sStart[s]; q < found.sStart[s + 1]; q++) this.sliceGroupLead[found.sGroups[q]] = found.sLeader[s];
    this.sliceSynced = new Uint8Array(found?.count ?? 0);
  }

  /**
   * (kernelGateFast) The flip-flop banks (gateFast.ts): edge-triggered flat flip-flops with 1-bit outputs, by trigger,
   * clock, clear, preset and enable nets. A net nothing drives (not joined by a splitter) keeps one value, its pull's
   * or Z: such nets count as one (each flip-flop's open preset is a net of its own)
   */
  private listBanks(): FlipFlopBanks {
    const g = this.fArgs;
    const key = (ni: number): string =>
      ni >= 0 && this.drvStart[ni] === this.drvStart[ni + 1] && this.nKind[ni] !== 2 ? `c${this.nKind[ni] === 3 ? 'w' : this.nPull[ni]}` : String(ni);
    this.banks = flipFlopBanks(this.count, (ci) => {
      if (this.fOp[ci] !== FLAT_FLIPFLOP || this.islandMember[ci]) return undefined;
      const a = this.fArgAt[ci];
      const trig = g[a + 1];
      if (trig !== FLAT_TRIG_RISING && trig !== FLAT_TRIG_FALLING) return undefined;
      for (const slot of [g[a + 8], g[a + 9]]) if (slot >= 0 && this.sWidth[slot] !== 1) return undefined;
      return `${trig},${key(g[a + 4])},${key(g[a + 5])},${key(g[a + 6])},${key(g[a + 7])}`;
    });
    const n = this.banks.start.length - 1;
    this.bankClean = new Uint8Array(n);
    this.bankClk = new Int32Array(n);
    return this.banks;
  }

  /**
   * (kernelGateFast) The 1-bit flat gates whose output slot is the only driver of a 1-bit net that no splitter joins and
   * nothing pulls: resolving that net gives the slot's code, so settleSets assigns it at once (gateNow). The same for a
   * 1-bit net a splitter joins when nothing else drives its thread (the other nets on it have no drivers) and nothing
   * pulls it: the thread takes the slot's code and the nets on it are assigned from their threads, as resolveNets does
   */
  private listFastGates(): void {
    const g = this.fArgs;
    this.fastGate = new Uint8Array(this.count);
    this.gateThread = new Int32Array(this.count);
    this.gateShape = new Uint8Array(this.count);
    for (let ci = 0; ci < this.count; ci++) {
      if (this.fOp[ci] !== FLAT_GATE) continue;
      const a = this.fArgAt[ci];
      const j = g[a + 4];
      if (g[a + 3] !== 1 || j < 0 || this.sWidth[j] !== 1) continue;
      const ni = this.slotNet[j];
      if (ni < 0 || this.drvStart[ni + 1] - this.drvStart[ni] !== 1 || this.drvSlot[this.drvStart[ni]] !== j) continue;
      const n = g[a + 5];
      let plain = n >= 2;
      for (let i = 0; i < n; i++) if (g[a + 6 + 2 * i] < 0 || g[a + 7 + 2 * i] !== 0) plain = false;
      if (plain) this.gateShape[ci] = g[a] === FLAT_AND ? 1 : g[a] === FLAT_OR ? 2 : g[a] === FLAT_ODD && n === 2 ? 3 : 0;
      if (this.nKind[ni] === 0) {
        if (this.nPull[ni] < 0) this.fastGate[ci] = 1;
        continue;
      }
      if (this.nKind[ni] !== 2 || this.nets[ni].width !== 1 || this.segStart[ni + 1] - this.segStart[ni] !== 3) continue;
      const t = this.segs[this.segStart[ni] + 2];
      if (this.tpAny[t >> 5] & (1 << (t & 31))) continue;
      // (nbList holds the driven nets that share a thread with it)
      let alone = true;
      for (let k = this.nbStart[ni]; k < this.nbStart[ni + 1]; k++) if (this.nbList[k] !== ni) alone = false;
      if (!alone) continue;
      this.fastGate[ci] = 2;
      this.gateThread[ci] = t;
    }
  }

  /**
   * (kernelGateFast) viewOnly: the nets a splitter joins that mark no part (rdPart, listReaders) and have no reader pin
   * on a part with an evaluator (such a pin may be quiet and still read the net)
   */
  private listViewNets(): void {
    const nn = this.nets.length;
    this.viewOnly = new Uint8Array(nn);
    this.viewDeferred = new Uint8Array(nn);
    this.viewNets = new Int32Array(nn);
    for (let ni = 0; ni < nn; ni++) {
      if (this.nKind[ni] !== 2 || this.rdStart[ni + 1] !== this.rdStart[ni]) continue;
      let read = false;
      for (let k = this.rdAllStart[ni]; k < this.rdAllStart[ni + 1] && !read; k++) if (this.kparts[this.rdAllPart[k]]) read = true;
      if (!read) this.viewOnly[ni] = 1;
    }
  }

  /**
   * (kernelGateFast) A thread a fast gate alone drives (listFastGates: 2) takes what its slot j drives (bit 0 of the
   * slot's planes, as resolveNets reads a driver on threads), and the nets on it are assigned from their threads
   */
  private threadNow(t: number, j: number): void {
    const w = t >> 5;
    const sh = t & 31;
    const keep = ~(1 << sh);
    const d = this.sd[j] & 1;
    const z = ~d & this.sz[j] & 1;
    this.td[w] = (this.td[w] & keep) | (d << sh);
    this.tv[w] = (this.tv[w] & keep) | ((d & this.sv[j]) << sh);
    this.tz[w] = (this.tz[w] & keep) | (z << sh);
    this.te[w] = (this.te[w] & keep) | ((~d & ~z & this.se[j] & 1) << sh);
    this.tConf[w] &= keep;
    // (a 1-bit net on the thread is the thread: its planes are the thread's bit, no conflict)
    const bd = d;
    const bv = d & this.sv[j];
    const be = ~d & ~z & this.se[j] & 1;
    const to = this.thStart[t + 1];
    for (let k = this.thStart[t]; k < to; k++) {
      const nj = this.thNet[k];
      if (this.nMask[nj] === 1) {
        this.assign(nj, bd, bv, z, be, 0);
        continue;
      }
      if (this.viewOnly[nj] && this.nSynced[nj]) {
        // (no part evaluation reads it: assigned once when the pure parts have settled, flushViewNets)
        if (!this.viewDeferred[nj]) {
          this.viewDeferred[nj] = 1;
          this.viewNets[this.viewNetN++] = nj;
        }
        continue;
      }
      this.assignThreads(nj);
    }
  }

  /** A net a splitter joins takes the planes of its threads */
  private assignThreads(nj: number): void {
    let d = 0;
    let v = 0;
    let z = 0;
    let e = 0;
    let conf = 0;
    const sTo = this.segStart[nj + 1];
    for (let q = this.segStart[nj]; q < sTo; q += 3) {
      const b = this.segs[q];
      const len = this.segs[q + 1];
      const tt = this.segs[q + 2];
      d |= gather(this.td, len, tt) << b;
      v |= gather(this.tv, len, tt) << b;
      z |= gather(this.tz, len, tt) << b;
      e |= gather(this.te, len, tt) << b;
      conf |= gather(this.tConf, len, tt);
    }
    this.assign(nj, d, v, z, e, conf !== 0 ? 1 : 0);
  }

  /**
   * (kernelGateFast) The nets threadNow left for later, each assigned once from its threads. Such a net marks no part
   * (viewOnly), so assigning it after the other parts of the settle gives the same marks, values and changes; only its
   * wires and pins are written later within the wave
   */
  private flushViewNets(): void {
    const n = this.viewNetN;
    if (n === 0) return;
    this.viewNetN = 0;
    for (let i = 0; i < n; i++) {
      const nj = this.viewNets[i];
      this.viewDeferred[nj] = 0;
      this.assignThreads(nj);
    }
  }

  /**
   * The parts that can say they oscillate: an IC (from its evaluator), or a part whose state holds the flag (nothing in
   * the kernel sets it on another part, so a run need not look at the rest)
   */
  private listOscCandidates(): void {
    const list: number[] = [];
    for (let ci = 0; ci < this.count; ci++) if (this.kparts[ci]?.oscillating || this.components[ci].state.oscillating) list.push(ci);
    this.oscCandidates = Int32Array.from(list);
  }
  private oscCandidates = new Int32Array(0);

  /** Each part's evaluator, from its pins and state as they stand */
  private compileParts(): (KernelPart | undefined)[] {
    return this.components.map((c, ci) => {
      // An IC keeps its inner circuit (nothing else changes an IC's state)
      if (c.type === IC_TYPE) return this.kparts?.[ci] ?? compileIc(this, ci, this.stack, (cs, ws, o) => KernelEngine.compile(cs, ws, o));
      if ((c.type as string) === DELAY_TYPE) return this.delayPart(ci);
      const hook = this.defs[ci]?.kernel;
      if (!hook || !('compile' in hook)) return undefined;
      return hook.compile(c, this.values, this.ios[ci]);
    });
  }

  /**
   * A flattened IC's output port behind a delay (flatten.ts): not pure, so evaluated with the other such parts, its
   * output takes the planes of its input's net as an IC's output port reads them (portPlanes) and reaches the net after
   * the wave, as the IC's evaluation gives it
   */
  private delayPart(ci: number): KernelPart {
    const pin = this.components[ci].inputs[0];
    const w = pin.width ?? 1;
    const src = this.netOfPin.get(pin.id) ?? -1;
    const planes = new Int32Array(4);
    return {
      eval: () => {
        if (src >= 0) this.portPlanes(src, w, planes);
        else planes.fill(0);
        this.setPlanesOut(ci, 0, planes[0], planes[1], planes[2], planes[3], w);
        return false;
      },
    };
  }

  /**
   * The flat parts' arguments and state into the shared arrays; each part's state view moves there (a state that
   * already sat in the old arrays is copied over)
   */
  private flatten(): void {
    let na = 0;
    let ns = 0;
    for (const kp of this.kparts) {
      if (!kp?.flat) continue;
      na += kp.flat.args.length;
      ns += kp.flat.state?.length ?? 0;
    }
    const args = new Int32Array(na);
    const st = new Int32Array(ns);
    na = 0;
    ns = 0;
    for (let ci = 0; ci < this.count; ci++) {
      const f = this.kparts[ci]?.flat;
      this.fOp[ci] = f ? f.op : 0;
      if (!f) continue;
      this.fArgAt[ci] = na;
      args.set(f.args, na);
      na += f.args.length;
      this.fStAt[ci] = ns;
      if (f.state) {
        const len = f.state.length;
        st.set(f.state, ns);
        f.state = st.subarray(ns, ns + len);
        ns += len;
      }
    }
    this.fArgs = args;
    this.fSt = st;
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
    this.sStale.fill(0);
    this.staleSlotN = 0;
    this.steadyDriven.fill(0);
    this.nStale.fill(0);
    this.staleNetN = 0;
    this.nSynced.fill(0);
    // (kernelIsland) every net is assigned afresh
    for (let i = 0; i < this.islandViewN; i++) this.islandViewDeferred[this.islandViewNets[i]] = 0;
    this.islandViewN = 0;
    this.wOk.fill(0);
    this.wsOk.fill(0);
    this.netDirty.fill(1);
    for (let ni = 0; ni < this.nets.length; ni++) this.dirty[ni] = ni;
    this.dirtyN = this.nets.length;
    this.marked.fill(0);
    this.heapN = 0;
    this.nextHeapN = 0;
    this.pend.fill(0);
    this.pendNext.fill(0);
    this.bankClean.fill(0);
    this.sliceSynced.fill(0);
    this.sliceDirty.fill(0);
    this.sliceFlushN = 0;
    this.npN = 0;
    this.npSorted = true;
    this.settling = false;
    this.syncIsland();
    this.island?.restart();
    for (let ci = 0; ci < this.count; ci++) this.mark(ci);
    this.changed = false;
    this.settledRun = false;
    this.icDirty?.fill(1);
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

  private staleSlot(j: number): void {
    if (!this.sStale[j]) {
      this.sStale[j] = 1;
      this.staleSlots[this.staleSlotN++] = j;
    }
  }

  private markNet(ni: number): void {
    if (ni >= 0 && !this.netDirty[ni]) {
      this.netDirty[ni] = 1;
      this.dirty[this.dirtyN++] = ni;
    }
  }

  // ---- Marks

  /**
   * A part to evaluate (the engine's mark). A pure part goes to its next place in the pure order: while the pure parts
   * settle, a place after the one being evaluated is taken in this pass, else the part waits for the next pass
   */
  private mark(ci: number): void {
    // (kernelIsland) a member is evaluated with the island, as its lead
    if (this.islandActive && this.islandMember[ci]) ci = this.islandLead;
    // (kernelSlices) a member of a slice is evaluated with it, at its leader's place
    if (this.slices !== undefined) {
      const lead = this.sliceLead[ci];
      if (lead >= 0) {
        if (lead === this.evalLead) return;
        ci = lead;
      }
    }
    if (this.marked[ci]) return;
    const from = this.occStart[ci];
    const to = this.occStart[ci + 1];
    if (from === to) {
      // Not pure: only a part with an evaluator does anything when evaluated
      if (!this.kparts[ci]) return;
      this.marked[ci] = 1;
      if (this.npN > 0 && this.np[this.npN - 1] > ci) this.npSorted = false;
      this.np[this.npN++] = ci;
      return;
    }
    this.marked[ci] = 1;
    if (this.gateFast) {
      // The same places, in bit sets (settlePure)
      if (this.settling) {
        for (let k = from; k < to; k++) {
          const p = this.occPos[k];
          if (p > this.curPos) {
            setPlace(this.pend, p);
            this.heapN++;
            return;
          }
        }
        setPlace(this.pendNext, this.occPos[from]);
        this.nextHeapN++;
        return;
      }
      setPlace(this.pend, this.occPos[from]);
      this.heapN++;
      return;
    }
    if (this.settling) {
      for (let k = from; k < to; k++) {
        const p = this.occPos[k];
        if (p > this.curPos) {
          this.heapN = heapPush(this.heap, this.heapN, p);
          return;
        }
      }
      this.nextHeapN = heapPush(this.nextHeap, this.nextHeapN, this.occPos[from]);
      return;
    }
    this.heapN = heapPush(this.heap, this.heapN, this.occPos[from]);
  }

  /** An output drives a value (KernelValues.out) */
  private drive(slot: number, d: number, v: number, z: number, e: number): void {
    if (this.sWidth[slot] === 1) this.setOne(slot, bitCode(d, v, z, e, 0));
    else this.setWide(slot, d, v, z, e, this.sWidth[slot]);
  }

  // ---- Flat parts (types.ts: FLAT_GATE, FLAT_FLIPFLOP)

  /** A flat part's evaluation; true when its state changed */
  private evalFlat(ci: number, op: number): boolean {
    if (ci === this.islandLead && this.islandActive) {
      const changed = this.island!.evaluate(this.islandHost!);
      if (this.island!.undefinedInput) this.suspendIsland();
      return changed;
    }
    if (op === FLAT_GATE) return this.evalGate(this.fArgAt[ci]);
    if (this.banks && this.banks.bankOf[ci] >= 0) return this.evalBank(this.banks.bankOf[ci]);
    return this.evalFlipFlop(this.fArgAt[ci], this.fStAt[ci]);
  }

  /**
   * (kernelGateFast) A flip-flop bank: each member as evalFlipFlop gives it. The shared clock, clear, preset and enable
   * are read once; a member that was evaluated before, is neither cleared nor preset and does not load (no edge, or
   * the enable 0) only takes the clock level, its outputs and state as they are (its evaluation would change nothing
   * else). The bank's evaluation reports a change when a member's state changed. A clean bank (bankClean) whose
   * members do not load passes over them at once: a change of the clock marks the bank, so each member's last clock
   * level is the bank's, and a member is evaluated only through its bank or with the clock level the bank last saw
   */
  private evalBank(b: number): boolean {
    const banks = this.banks!;
    const g = this.fArgs;
    const st = this.fSt;
    const sVal = this.sVal;
    const from = banks.start[b];
    const to = banks.start[b + 1];
    const a0 = this.fArgAt[banks.members[from]];
    const falling = g[a0 + 1] === FLAT_TRIG_FALLING;
    const clk = this.bitAt(g[a0 + 4]);
    const hold = this.bitAt(g[a0 + 5]) !== 1 && this.bitAt(g[a0 + 6]) !== 1;
    const off = this.bitAt(g[a0 + 7]) === 0;
    if (hold && this.bankClean[b]) {
      const last = this.bankClk[b];
      if (off || !(falling ? last === 1 && clk === 0 : last === 0 && clk === 1)) {
        for (let k = from; k < to; k++) st[this.fStAt[banks.members[k]] + 2] = clk;
        this.bankClk[b] = clk;
        return false;
      }
    }
    let changed = false;
    for (let k = from; k < to; k++) {
      const ci = banks.members[k];
      const a = this.fArgAt[ci];
      const s = this.fStAt[ci];
      if (hold && st[s + 3] === 1) {
        const last = st[s + 2];
        const prev = last === -1 ? clk : last;
        const acts = falling ? prev === 1 && clk === 0 : prev === 0 && clk === 1;
        if (!acts || off) {
          const q = st[s];
          const qs = g[a + 8];
          const qb = g[a + 9];
          if ((q === 0 || q === 1) && st[s + 1] === 1 - q && (qs < 0 || sVal[qs] === q) && (qb < 0 || sVal[qb] === 1 - q)) {
            st[s + 2] = clk;
            continue;
          }
        }
      }
      if (this.evalFlipFlop(a, s)) changed = true;
    }
    this.bankClean[b] = 1;
    this.bankClk[b] = clk;
    return changed;
  }

  /** Bit 0 of a net as a 1-bit part reads it (readBit) */
  private bitAt(ni: number): number {
    if (ni < 0) return BIT_X;
    if (this.nd[ni] & 1) return this.nv[ni] & 1;
    return this.ne[ni] & 1 ? BIT_E : BIT_X;
  }

  /** A gate (FLAT_GATE) with its arguments at a */
  private evalGate(a: number): boolean {
    const g = this.fArgs;
    const kind = g[a];
    const mask = g[a + 3];
    const n = g[a + 5];
    let d: number;
    let v: number;
    let e: number;
    if (n === 1 && kind !== FLAT_ONE) {
      const ni = g[a + 6];
      if (ni < 0) {
        d = 0;
        v = 0;
        e = 0;
      } else {
        d = this.nd[ni] & mask;
        v = this.nv[ni] & d;
        e = this.ne[ni] & mask & ~d;
      }
      if (g[a + 7]) {
        v = ~v & d;
        e = mask & ~d;
      }
    } else {
      // Per bit: some input 0 / 1, every input defined, every input 1 / 0, the parity, a second 1
      let any0 = 0;
      let any1 = 0;
      let allD = mask;
      let all1 = mask;
      let all0 = mask;
      let par = 0;
      let twice = 0;
      const to = a + 6 + 2 * n;
      for (let i = a + 6; i < to; i += 2) {
        const ni = g[i];
        let di = 0;
        let vi = 0;
        if (ni >= 0) {
          di = this.nd[ni] & mask;
          vi = this.nv[ni] & di;
        }
        if (g[i + 1]) vi = ~vi & di;
        const lo = di & ~vi;
        twice |= any1 & vi;
        any0 |= lo;
        any1 |= vi;
        allD &= di;
        all1 &= vi;
        all0 &= lo;
        par ^= vi;
      }
      if (kind === FLAT_AND) {
        d = any0 | all1;
        v = all1;
      } else if (kind === FLAT_OR) {
        d = any1 | all0;
        v = any1;
      } else {
        // Odd parity, or exactly one 1; either needs every bit defined
        d = allD;
        v = (kind === FLAT_ONE ? any1 & ~twice : par) & allD;
      }
      e = mask & ~d;
    }
    if (g[a + 1]) {
      v = ~v & d;
      e = mask & ~d;
    }
    // The output mode: 0Z floats the 1 bits, Z1 the 0 bits
    const mode = g[a + 2];
    const z = mode === FLAT_OUT_0Z ? d & v : mode === FLAT_OUT_Z1 ? d & ~v : 0;
    this.drive(g[a + 4], d & ~z, v & ~z, z, e);
    return false;
  }

  /**
   * (kernelGateFast) A fast gate (listFastGates) while the pure parts settle: evalGate's value as a code, set as setOne
   * sets it, and its net assigned as resolveNets would resolve it (one driver: its code, no conflict)
   */
  private gateNow(ci: number): void {
    const a = this.fArgAt[ci];
    const c = this.gateCode(a, this.gateShape[ci]);
    const j = this.fArgs[a + 4];
    if (this.sVal[j] === c) return;
    this.gateWrite(ci, j, c);
  }

  /** A fast gate's new code c on its slot j: the slot set as setOne sets it, its net (or thread) assigned */
  private gateWrite(ci: number, j: number, c: number): void {
    this.sVal[j] = c;
    this.sSet[j] |= 1;
    this.staleSlot(j);
    this.fillSlot(j, c, this.sHasBits[j] ? widthMask(this.sLen[j]) : 0);
    this.changed = true;
    if (this.fastGate[ci] === 2) this.threadNow(this.gateThread[ci], j);
    else this.assign(this.slotNet[j], c === 0 || c === 1 ? 1 : 0, c === 1 ? 1 : 0, c === BIT_Z ? 1 : 0, c === BIT_E ? 1 : 0, 0);
  }

  /** evalGate of a 1-bit gate (its mask 1) as the code it drives */
  private gateCode(a: number, shape: number): number {
    const g = this.fArgs;
    const kind = g[a];
    const n = g[a + 5];
    let d: number;
    let v: number;
    let e: number;
    if (shape !== 0) {
      // (gateShape) the same planes with only the terms the shape needs
      const nd = this.nd;
      const nv = this.nv;
      const to = a + 6 + 2 * n;
      if (shape === 1) {
        let any0 = 0;
        let all1 = 1;
        for (let i = a + 6; i < to; i += 2) {
          const di = nd[g[i]];
          const vi = nv[g[i]] & di;
          any0 |= di & ~vi;
          all1 &= vi;
        }
        d = (any0 | all1) & 1;
        v = all1 & 1;
      } else if (shape === 2) {
        let any1 = 0;
        let all0 = 1;
        for (let i = a + 6; i < to; i += 2) {
          const di = nd[g[i]];
          const vi = nv[g[i]] & di;
          any1 |= vi;
          all0 &= di & ~vi;
        }
        d = (any1 | all0) & 1;
        v = any1 & 1;
      } else {
        const x = g[a + 6];
        const y = g[a + 8];
        d = nd[x] & nd[y] & 1;
        v = (nv[x] ^ nv[y]) & d;
      }
      e = 1 & ~d;
    } else if (n === 1 && kind !== FLAT_ONE) {
      const ni = g[a + 6];
      if (ni < 0) {
        d = 0;
        v = 0;
        e = 0;
      } else {
        d = this.nd[ni] & 1;
        v = this.nv[ni] & d;
        e = this.ne[ni] & 1 & ~d;
      }
      if (g[a + 7]) {
        v = ~v & d;
        e = 1 & ~d;
      }
    } else {
      let any0 = 0;
      let any1 = 0;
      let allD = 1;
      let all1 = 1;
      let all0 = 1;
      let par = 0;
      let twice = 0;
      const to = a + 6 + 2 * n;
      for (let i = a + 6; i < to; i += 2) {
        const ni = g[i];
        let di = 0;
        let vi = 0;
        if (ni >= 0) {
          di = this.nd[ni] & 1;
          vi = this.nv[ni] & di;
        }
        if (g[i + 1]) vi = ~vi & di;
        const lo = di & ~vi;
        twice |= any1 & vi;
        any0 |= lo;
        any1 |= vi;
        allD &= di;
        all1 &= vi;
        all0 &= lo;
        par ^= vi;
      }
      if (kind === FLAT_AND) {
        d = any0 | all1;
        v = all1;
      } else if (kind === FLAT_OR) {
        d = any1 | all0;
        v = any1;
      } else {
        d = allD;
        v = (kind === FLAT_ONE ? any1 & ~twice : par) & allD;
      }
      e = 1 & ~d;
    }
    if (g[a + 1]) {
      v = ~v & d;
      e = 1 & ~d;
    }
    const mode = g[a + 2];
    if (mode === FLAT_OUT_0Z ? d & v : mode === FLAT_OUT_Z1 ? d & ~v & 1 : 0) return BIT_Z;
    return d & 1 ? v & 1 : e & 1 ? BIT_E : BIT_X;
  }

  /** A flip-flop (FLAT_FLIPFLOP) with its arguments at a and its state at s */
  private evalFlipFlop(a: number, s: number): boolean {
    const g = this.fArgs;
    const st = this.fSt;
    st[s + 3] = 1;
    const clk = this.bitAt(g[a + 4]);
    const last = st[s + 2];
    const prev = last === -1 ? clk : last;
    const trig = g[a + 1];
    const acts =
      trig === FLAT_TRIG_FALLING ? prev === 1 && clk === 0 : trig === FLAT_TRIG_HIGH ? clk === 1 : trig === FLAT_TRIG_LOW ? clk === 0 : prev === 0 && clk === 1;
    const q = st[s];
    let next = q === 1 ? 1 : 0;
    if (this.bitAt(g[a + 5]) === 1) next = 0;
    else if (this.bitAt(g[a + 6]) === 1) next = 1;
    else if (acts && this.bitAt(g[a + 7]) !== 0) {
      const type = g[a];
      const x = this.bitAt(g[a + 2]);
      const y = this.bitAt(g[a + 3]);
      let to = BIT_X;
      if (type === FLAT_FF_D) to = x;
      else if (type === FLAT_FF_T) to = x === 1 ? 1 - next : next;
      else if (x === 0 && y === 0) to = next;
      else if (x === 0 && y === 1) to = 0;
      else if (x === 1 && y === 0) to = 1;
      else if (x === 1 && y === 1 && type === FLAT_FF_JK) to = 1 - next;
      if (to === 0 || to === 1) next = to;
    }
    const nextBar = 1 - next;
    // (a new clock level alone is no change: evaluated again on the same inputs, the flip-flop keeps its outputs)
    const changed = q !== next || st[s + 1] !== nextBar;
    st[s + 2] = clk;
    st[s] = next;
    st[s + 1] = nextBar;
    if (g[a + 8] >= 0) this.drive(g[a + 8], 1, next, 0, 0);
    if (g[a + 9] >= 0) this.drive(g[a + 9], 1, nextBar, 0, 0);
    return changed;
  }

  /** setOut: a new value (its bits, if the pin has any, stay) */
  private setOne(j: number, code: number): void {
    if (this.sVal[j] === code) return;
    this.sVal[j] = code;
    this.sSet[j] |= 1;
    this.staleSlot(j);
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
    this.staleSlot(j);
    this.changed = true;
    this.markNet(this.slotNet[j]);
  }

  /** A source part's DriveContext (made once: the tick and the time are the current run's) */
  private driveContext(ci: number): DriveContext {
    const base = this.outBase[ci];
    const n = this.outBase[ci + 1] - base;
    const ctx: DriveContext = {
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
      tick: 0,
      now: 0,
    };
    Object.defineProperties(ctx, { tick: { get: () => this.tick }, now: { get: () => this.now } });
    return ctx;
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
    if (valueChanged && this.islandActive) {
      const g = this.islandNetGroup![ni];
      if (g >= 0) this.island!.noteInput(g);
    }
    if (!this.nStale[ni]) {
      this.nStale[ni] = 1;
      this.staleNets[this.staleNetN++] = ni;
    }
    if (this.nHasWires[ni]) {
      this.changed = true;
      if (valueChanged && this.logging) this.netLogged[ni] = 1;
    }
    if (valueChanged && this.nHasReaders[ni]) {
      this.changed = true;
      const to = this.rdStart[ni + 1];
      for (let k = this.rdStart[ni]; k < to; k++) this.mark(this.rdPart[k]);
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
    // (the objects hold these planes already)
    if (this.wOk[ni] && this.wd[ni] === d && this.wv[ni] === v && this.wz[ni] === z && this.we[ni] === e && this.wConf[ni] === this.nConf[ni]) return;
    this.wOk[ni] = 1;
    this.wd[ni] = d;
    this.wv[ni] = v;
    this.wz[ni] = z;
    this.we[ni] = e;
    this.wConf[ni] = this.nConf[ni];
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
    const readers = this.netReaders[ni];
    for (let k = 0; k < readers.length; k++) {
      const pin = readers[k];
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
        if (live) this.mark(net.readerOwners[k]);
      }
    }
    if (changed && live) this.changed = true;
    if (changed && this.icDirty) {
      const own = this.flat!;
      for (const wi of net.wires) this.dirtyIc(own.wireOwner[wi]);
      for (const ci of net.readerOwners) this.dirtyIc(own.partOwner[ci]);
    }
  }

  /** resolveDrivers and isConflict over codes: E when driven values differ, else the one, else x if any x, else Z */
  private resolveNets(): void {
    const n = this.dirtyN;
    if (n === 0) return;
    // (assigning a net marks no net: nothing joins the list while it is read)
    this.dirtyN = 0;
    let joinedN = 0;
    let driveN = 0;
    for (let i = 0; i < n; i++) {
      const ni = this.dirty[i];
      this.netDirty[ni] = 0;
      const kind = this.nKind[ni];
      if (kind === 0) {
        let seen = 0;
        const to = this.drvStart[ni + 1];
        for (let k = this.drvStart[ni]; k < to; k++) seen |= 1 << this.sVal[this.drvSlot[k]];
        const r = resolve(seen);
        let c = r & 7;
        // A pull holds a net nothing drives to a level (Z or x)
        if ((c === BIT_Z || c === BIT_X) && this.nPull[ni] >= 0) c = this.nPull[ni];
        this.assign(ni, c === 0 || c === 1 ? 1 : 0, c === 1 ? 1 : 0, c === BIT_Z ? 1 : 0, c === BIT_E ? 1 : 0, r >> 3);
      } else if (kind === 1) {
        // Every bit its own thread: all bits at once (a bit per plane)
        let a0 = 0;
        let a1 = 0;
        let aE = 0;
        let aX = 0;
        const to = this.drvStart[ni + 1];
        for (let k = this.drvStart[ni]; k < to; k++) {
          const j = this.drvSlot[k];
          const d = this.sd[j];
          const v = this.sv[j];
          const u = ~d & ~this.sz[j];
          a0 |= d & ~v;
          a1 |= d & v;
          aE |= u & this.se[j];
          aX |= u & ~this.se[j];
        }
        const conflict = (a0 & a1) | (a0 & aE) | (a1 & aE);
        const driven = a0 | a1 | aE;
        let d = (a0 | a1) & ~conflict;
        let v = a1 & ~conflict;
        let z = ~driven & ~aX;
        let e = aE | conflict;
        const pull = this.nPull[ni];
        if (pull >= 0) {
          // The bits nothing drives to a level (Z or x) read the pull
          const p = ~d & ~e;
          z &= ~p;
          if (pull === BIT_E) e |= p;
          else {
            d |= p;
            if (pull === 1) v |= p;
          }
        }
        this.assign(ni, d, v, z, e, conflict & this.nMask[ni] ? 1 : 0);
      } else if (kind === 3) {
        this.assign(ni, 0, 0, 0, 0, 0);
      } else {
        // Joined by a splitter: its threads are dirty, resolved after the rest from the drivers of the nets on them
        const to = this.segStart[ni + 1];
        for (let k = this.segStart[ni]; k < to; k += 3) scatter(this.tDirty, -1, this.segs[k], this.segs[k + 1], this.segs[k + 2]);
        this.joinedDirty[joinedN++] = ni;
        const nTo = this.nbStart[ni + 1];
        for (let k = this.nbStart[ni]; k < nTo; k++) {
          const nj = this.nbList[k];
          if (!this.netSeen[nj]) {
            this.netSeen[nj] = 1;
            this.toAssign[driveN++] = nj;
          }
        }
      }
    }
    if (joinedN === 0) return;
    // What the driven nets among those sharing a dirty thread drive, on their threads (every driver of a dirty thread
    // is on one of them)
    for (let i = 0; i < driveN; i++) {
      const ni = this.toAssign[i];
      this.netSeen[ni] = 0;
      let a0 = 0;
      let a1 = 0;
      let aE = 0;
      let aX = 0;
      const to = this.drvStart[ni + 1];
      for (let k = this.drvStart[ni]; k < to; k++) {
        const j = this.drvSlot[k];
        const d = this.sd[j];
        const v = this.sv[j];
        const u = ~d & ~this.sz[j];
        a0 |= d & ~v;
        a1 |= d & v;
        aE |= u & this.se[j];
        aX |= u & ~this.se[j];
      }
      const sTo = this.segStart[ni + 1];
      for (let k = this.segStart[ni]; k < sTo; k += 3) {
        const b = this.segs[k];
        const len = this.segs[k + 1];
        const t = this.segs[k + 2];
        scatter(this.t0, a0, b, len, t);
        scatter(this.t1, a1, b, len, t);
        scatter(this.tE, aE, b, len, t);
        scatter(this.tX, aX, b, len, t);
      }
    }
    // The dirty threads resolved (as on a net resolved on planes), noting the ones that changed
    let chgN = 0;
    for (let i = 0; i < joinedN; i++) {
      const ni = this.joinedDirty[i];
      const sTo = this.segStart[ni + 1];
      for (let k = this.segStart[ni]; k < sTo; k += 3) {
        const t = this.segs[k + 2];
        const last = (t + this.segs[k + 1] - 1) >> 5;
        for (let w = t >> 5; w <= last; w++) {
          const m = this.tDirty[w];
          if (m === 0) continue;
          this.tDirty[w] = 0;
          const a0 = this.t0[w];
          const a1 = this.t1[w];
          const aE = this.tE[w];
          const conflict = (a0 & a1) | (a0 & aE) | (a1 & aE);
          const driven = a0 | a1 | aE;
          let d = (a0 | a1) & ~conflict;
          let v = a1 & ~conflict;
          let z = ~driven & ~this.tX[w];
          let e = aE | conflict;
          const pa = this.tpAny[w];
          if (pa !== 0) {
            // The pulled threads nothing drives to a level (Z or x) read their pull
            const p = pa & ~d & ~e;
            const pe = p & this.tpE[w];
            z &= ~p;
            e |= pe;
            d |= p & ~pe;
            v |= p & this.tpV[w] & ~pe;
          }
          const od = this.td[w];
          const ov = this.tv[w];
          const oz = this.tz[w];
          const oe = this.te[w];
          const oc = this.tConf[w];
          const chg = ((od ^ d) | (ov ^ v) | (oz ^ z) | (oe ^ e) | (oc ^ conflict)) & m;
          if (chg !== 0) {
            this.td[w] = od ^ ((od ^ d) & m);
            this.tv[w] = ov ^ ((ov ^ v) & m);
            this.tz[w] = oz ^ ((oz ^ z) & m);
            this.te[w] = oe ^ ((oe ^ e) & m);
            this.tConf[w] = oc ^ ((oc ^ conflict) & m);
            if (this.tChg[w] === 0) this.chgWords[chgN++] = w;
            this.tChg[w] |= chg;
          }
        }
      }
    }
    // The scratch words cleared (the driven nets wrote only on their own threads)
    for (let i = 0; i < driveN; i++) {
      const ni = this.toAssign[i];
      const sTo = this.segStart[ni + 1];
      for (let k = this.segStart[ni]; k < sTo; k += 3) {
        const t = this.segs[k + 2];
        const last = (t + this.segs[k + 1] - 1) >> 5;
        for (let w = t >> 5; w <= last; w++) {
          this.t0[w] = 0;
          this.t1[w] = 0;
          this.tE[w] = 0;
          this.tX[w] = 0;
        }
      }
    }
    // The nets on a changed thread take their threads' values (one none of whose threads changed keeps the value it
    // was assigned from them), and a dirty net never assigned yet
    let assignN = 0;
    for (let i = 0; i < chgN; i++) {
      const w = this.chgWords[i];
      let bits = this.tChg[w];
      this.tChg[w] = 0;
      while (bits !== 0) {
        const low = bits & -bits;
        bits ^= low;
        const t = (w << 5) | (31 - Math.clz32(low));
        const mTo = this.thStart[t + 1];
        for (let k = this.thStart[t]; k < mTo; k++) {
          const nj = this.thNet[k];
          if (!this.netSeen[nj]) {
            this.netSeen[nj] = 1;
            this.toAssign[assignN++] = nj;
          }
        }
      }
    }
    for (let i = 0; i < joinedN; i++) {
      const ni = this.joinedDirty[i];
      if (!this.nSynced[ni] && !this.netSeen[ni]) {
        this.netSeen[ni] = 1;
        this.toAssign[assignN++] = ni;
      }
    }
    // (kernelIsland) while the island runs, a net only views read waits for flushIsland (one assigned once already: a
    // thread of it changed, so its value or conflict did, which counts as the wave's change when it has wires); not
    // while the wave logs changes (oscillation marks)
    const defer = this.islandActive && !this.logging;
    for (let i = 0; i < assignN; i++) {
      const ni = this.toAssign[i];
      this.netSeen[ni] = 0;
      if (defer && this.islandView[ni] && this.nSynced[ni]) {
        if (this.nHasWires[ni]) this.changed = true;
        if (!this.islandViewDeferred[ni]) {
          this.islandViewDeferred[ni] = 1;
          this.islandViewNets[this.islandViewN++] = ni;
        }
        continue;
      }
      let d = 0;
      let v = 0;
      let z = 0;
      let e = 0;
      let conf = 0;
      const sTo = this.segStart[ni + 1];
      for (let k = this.segStart[ni]; k < sTo; k += 3) {
        const b = this.segs[k];
        const len = this.segs[k + 1];
        const t = this.segs[k + 2];
        d |= gather(this.td, len, t) << b;
        v |= gather(this.tv, len, t) << b;
        z |= gather(this.tz, len, t) << b;
        e |= gather(this.te, len, t) << b;
        conf |= gather(this.tConf, len, t);
      }
      this.assign(ni, d, v, z, e, conf !== 0 ? 1 : 0);
    }
  }

  // ---- Waves (fast mode)

  /**
   * The marked pure parts in level order, each output on its net at once; passes repeat while marks remain, at most
   * one per place in the order (what is left waits for the next wave). A pure part's own mark from its evaluation is
   * dropped, as the engine clears it after the evaluation.
   */
  private settlePure(): void {
    const passes = this.pureOrder.length;
    this.settling = true;
    if (this.gateFast) {
      this.settleSets(passes);
      this.settling = false;
      return;
    }
    for (let pass = 0; pass < passes && this.heapN > 0; pass++) {
      this.curPos = -1;
      while (this.heapN > 0) {
        const p = this.heap[0];
        this.heapN = heapPop(this.heap, this.heapN);
        const ci = this.pureOrder[p];
        this.curPos = p;
        this.marked[ci] = 0;
        const op = this.fOp[ci];
        if (op !== 0) this.evalFlat(ci, op);
        else this.kparts[ci]?.eval?.();
        this.resolveNets();
      }
      const h = this.heap;
      this.heap = this.nextHeap;
      this.heapN = this.nextHeapN;
      this.nextHeap = h;
      this.nextHeapN = 0;
    }
    this.settling = false;
  }

  /** (kernelGateFast) settlePure on the bit sets: the lowest place first, as the heap gives them */
  private settleSets(passes: number): void {
    for (let pass = 0; pass < passes && this.heapN > 0; pass++) {
      this.curPos = -1;
      const set = this.pend;
      let w = 0;
      while (this.heapN > 0) {
        // (a part evaluated marks only places after its own: the words behind w stay empty)
        let x = set[w];
        while (x === 0) x = set[++w];
        const low = x & -x;
        set[w] = x ^ low;
        this.heapN--;
        const p = (w << 5) | (31 - Math.clz32(low));
        const ci = this.pureOrder[p];
        this.curPos = p;
        this.marked[ci] = 0;
        // (no net is dirty here: each evaluation's are resolved after it)
        if (this.slices !== undefined) {
          const lead = this.sliceLead[ci];
          if (lead >= 0) {
            // (a member is never marked but through its leader, which comes last in the order)
            if (lead === ci) this.evalSlice(this.sliceOfLead[ci]);
            else this.mark(lead);
            continue;
          }
        }
        if (this.fastGate[ci]) {
          this.gateNow(ci);
          continue;
        }
        const op = this.fOp[ci];
        if (op !== 0) this.evalFlat(ci, op);
        else this.kparts[ci]?.eval?.();
        this.resolveNets();
      }
      this.pend = this.pendNext;
      this.heapN = this.nextHeapN;
      this.pendNext = set;
      this.nextHeapN = 0;
    }
    if (this.sliceFlushN > 0) this.flushSlices();
    this.flushViewNets();
  }

  /**
   * (kernelSlices) Slice s evaluated (slices.ts): each group, in order, as a word of its lanes from its input words; the
   * lanes of an external output that changed written as their gates write them, those of an internal output noted for
   * flushSlices
   */
  private evalSlice(s: number): void {
    const S = this.slices!;
    const nd = this.nd;
    const nv = this.nv;
    const synced = this.sliceSynced[s];
    this.evalLead = S.sLeader[s];
    for (let q = S.sStart[s]; q < S.sStart[s + 1]; q++) {
      const g = S.sGroups[q];
      const lanes = S.gLanes[g];
      const m = widthMask(lanes);
      let any0 = 0;
      let any1 = 0;
      let allD = m;
      let all1 = m;
      let all0 = m;
      let par = 0;
      let twice = 0;
      for (let i = S.gInStart[g]; i < S.gInStart[g + 1]; i++) {
        const type = S.inType[i];
        const val = S.inVal[i];
        let d = 0;
        let v = 0;
        if (type === 0) {
          if (val >= 0) {
            const bd = nd[val] & 1;
            d = -bd & m;
            v = -(nv[val] & bd) & m;
          }
        } else if (type === 1) {
          d = this.sliceD[val];
          v = this.sliceV[val];
        } else {
          const ln = S.laneNets;
          for (let k = 0; k < lanes; k++) {
            const ni = ln[val + k];
            if (ni < 0) continue;
            const bd = nd[ni] & 1;
            d |= bd << k;
            v |= (nv[ni] & bd) << k;
          }
        }
        if (S.inNeg[i]) v = ~v & d;
        const lo = d & ~v;
        twice |= any1 & v;
        any0 |= lo;
        any1 |= v;
        allD &= d;
        all1 &= v;
        all0 &= lo;
        par ^= v;
      }
      const kind = S.gKind[g];
      let d: number;
      let v: number;
      if (kind === FLAT_AND) {
        d = any0 | all1;
        v = all1;
      } else if (kind === FLAT_OR) {
        d = any1 | all0;
        v = any1;
      } else {
        d = allD;
        v = (kind === FLAT_ONE ? any1 & ~twice : par) & allD;
      }
      if (S.gInv[g]) v = ~v & d;
      d &= m;
      v &= d;
      const chg = synced ? ((d ^ this.sliceD[g]) | (v ^ this.sliceV[g])) & m : m;
      this.sliceD[g] = d;
      this.sliceV[g] = v;
      if (chg === 0) continue;
      if (S.gExt[g]) this.writeLanes(g, chg);
      else {
        if (this.sliceDirty[g] === 0) this.sliceFlush[this.sliceFlushN++] = g;
        this.sliceDirty[g] |= chg;
      }
    }
    this.sliceSynced[s] = 1;
    this.evalLead = -1;
  }

  /** (kernelSlices) Group g's lanes in `lanes` written from its word as each gate would write its code */
  private writeLanes(g: number, lanes: number): void {
    const S = this.slices!;
    const at = S.gMemStart[g];
    const d = this.sliceD[g];
    const v = this.sliceV[g];
    while (lanes !== 0) {
      const low = lanes & -lanes;
      lanes ^= low;
      const k = 31 - Math.clz32(low);
      const ci = S.gMem[at + k];
      const c = (d >>> k) & 1 ? (v >>> k) & 1 : BIT_E;
      const j = this.fArgs[this.fArgAt[ci] + 4];
      if (this.sVal[j] !== c) this.gateWrite(ci, j, c);
    }
  }

  /**
   * (kernelSlices) The internal outputs' lanes the slices changed, written when the pure parts have settled: only their
   * slice's members read them, whose marks are dropped
   */
  private flushSlices(): void {
    const n = this.sliceFlushN;
    this.sliceFlushN = 0;
    for (let i = 0; i < n; i++) {
      const g = this.sliceFlush[i];
      const lanes = this.sliceDirty[g];
      this.sliceDirty[g] = 0;
      this.evalLead = this.sliceGroupLead[g];
      this.writeLanes(g, lanes);
    }
    this.evalLead = -1;
  }

  /** One wave; whether any output, pin or wire changed */
  private slice(): boolean {
    this.changed = false;
    const sources = this.sources;
    for (let k = 0; k < sources.length; k++) {
      const ci = sources[k];
      if (this.steadySrc[ci]) {
        if (this.steadyDriven[ci]) continue;
        this.steadyDriven[ci] = 1;
      }
      this.defs[ci]!.drive!(this.components[ci], this.driveCtx[ci]);
    }
    this.resolveNets();
    if (this.heapN > 0) this.settlePure();
    if (this.lastWave) this.snapLag();
    // The marked parts that are not pure, together in index order on the settled nets; a volatile part every wave
    const vol = this.volatileParts;
    for (let k = 0; k < vol.length; k++) this.mark(vol[k]);
    const n = this.npN;
    if (n > 0) {
      let run = this.npRun;
      if (!this.npSorted && n * 16 >= this.nonPure.length) {
        // Many marked: the marks in index order are cheaper to collect than to sort
        const all = this.nonPure;
        let m = 0;
        for (let k = 0; k < all.length; k++) {
          const ci = all[k];
          if (this.marked[ci]) run[m++] = ci;
        }
      } else {
        // The list itself is run, no copy (the parts evaluated mark into the other one)
        run = this.np;
        this.np = this.npRun;
        this.npRun = run;
        if (!this.npSorted) run.subarray(0, n).sort();
      }
      this.npN = 0;
      this.npSorted = true;
      for (let i = 0; i < n; i++) this.marked[run[i]] = 0;
      for (let i = 0; i < n; i++) {
        const ci = run[i];
        // A part whose evaluation changed its state is evaluated once more in the next wave
        const op = this.fOp[ci];
        if (op !== 0 ? this.evalFlat(ci, op) : this.kparts[ci]!.eval!()) this.mark(ci);
      }
    }
    // Unit delay: the outputs reach the nets in the next slice (resolved after the sources drive)
    if (!this.unit) this.resolveNets();
    return this.changed;
  }

  /** The shared tick count the clocks have reached (clockTickOf) */
  private clockTick(): number {
    let tick = 0;
    for (let k = 0; k < this.tickParts.length; k++) {
      const ci = this.tickParts[k];
      const count = this.defs[ci]!.tick!.count;
      if (count) tick = Math.max(tick, count(this.components[ci]));
    }
    return tick;
  }

  /**
   * One tick of the given parts (tickClocks on the engine's parts: the pins stay the ones the nets are bound to);
   * each part it changed goes into `touched`
   */
  tickOnce(ids: Set<string> | undefined, touched: Set<number>): { ticked: boolean; levelChanged: boolean } {
    this.viewed = undefined;
    const comps = this.components;
    let tick = -1;
    let any = false;
    for (let k = 0; k < this.tickParts.length; k++) {
      const ci = this.tickParts[k];
      if (ids && !ids.has(comps[ci].id)) continue;
      any = true;
      const count = this.defs[ci]!.tick!.count;
      if (count) tick = Math.max(tick, count(comps[ci]));
    }
    if (!any) return { ticked: false, levelChanged: false };
    tick += 1;
    let levelChanged = false;
    for (let k = 0; k < this.tickParts.length; k++) {
      const i = this.tickParts[k];
      const before = comps[i];
      if (ids && !ids.has(before.id)) continue;
      const after = this.defs[i]!.tick!.advance(before, tick);
      if (after === before) continue;
      touched.add(i);
      this.steadyDriven[i] = 0;
      if (after.state.on !== before.state.on) levelChanged = true;
      const { inputs, outputs } = before;
      Object.assign(before, after);
      if (after.inputs !== inputs) after.inputs.forEach((p, q) => Object.assign(inputs[q] ?? {}, p));
      if (after.outputs !== outputs) after.outputs.forEach((p, q) => Object.assign(outputs[q] ?? {}, p));
      before.inputs = inputs;
      before.outputs = outputs;
    }
    return { ticked: true, levelChanged };
  }

  /**
   * A run (runEngine): waves until one changes nothing, at most `limit`; the wires that changed in the last quarter
   * are oscillating. inPlace: the engine's wires take the marks and the parts, pins and wires are not written (they
   * may lag until writeBack, as the clock runner reads them only through hand()); else the objects are written and
   * marked wires are copied in the result.
   */
  run(limit: number, inPlace: boolean, frozen?: { tick: number; now: number }): KernelRunResult {
    // An IC's inner run keeps its caller's tick and time
    this.tick = frozen ? frozen.tick : this.clockTick();
    this.now = frozen ? frozen.now : wallClockNow();
    const logFrom = Math.floor((3 * limit) / 4);
    let osc: Set<string> | undefined;
    // An IC that keeps changing inside (its state's oscillating), in part order as first seen
    let oscComps: Set<string> | undefined;
    let settled = false;
    this.lag = undefined;
    this.viewed = undefined;
    for (let i = 0; i < limit; i++) {
      this.lastWave = !!this.flat && i === limit - 1 && this.flat.inNets.length > 0;
      this.logging = i >= logFrom;
      if (this.logging) this.netLogged.fill(0);
      if (!this.slice()) {
        settled = true;
        break;
      }
      if (this.logging) {
        osc ??= new Set<string>();
        for (let wi = 0; wi < this.wires.length; wi++) {
          const ni = this.wireNet[wi];
          if (ni >= 0 && this.netLogged[ni]) osc.add(this.wires[wi].id);
        }
        for (const ci of this.oscCandidates) if (this.oscillatingPart(ci)) (oscComps ??= new Set<string>()).add(this.components[ci].id);
      }
    }
    this.logging = false;
    // (the inner settle first: an output port it changes reaches the input ports of the ICs after it, which the nested
    // kernel's last evaluation of them did not see either)
    if (!settled && this.flat) this.settleInside();
    if (this.lastWave) {
      this.lastWave = false;
      if (!settled) this.noteLag();
    }
    this.settledRun = settled;
    // (a resumed island is marked: the run is not settled for a warm start)
    if (settled && this.island !== undefined && !this.islandActive && this.resumeIsland()) this.settledRun = false;
    if (settled) {
      osc = undefined;
      // Unit delay and fast mode: the circuit can settle while an IC keeps oscillating inside with steady outputs
      oscComps = undefined;
      for (const ci of this.oscCandidates) if (this.oscillatingPart(ci)) (oscComps ??= new Set<string>()).add(this.components[ci].id);
    }
    let wires = this.wires;
    if (inPlace || this.flat) {
      if (osc || this.oscMarks > 0) {
        let marks = 0;
        for (const w of wires) {
          if (osc?.has(w.id)) {
            w.oscillating = true;
            marks++;
          } else if (w.oscillating) delete w.oscillating;
        }
        this.oscMarks = marks;
      }
    } else {
      this.writeBack();
      if (osc || this.oscMarks > 0) {
        wires = wires.map((w) => {
          const o = !!osc?.has(w.id);
          if (!!w.oscillating === o) return w;
          const { oscillating: _old, ...rest } = w;
          return o ? { ...rest, oscillating: true } : rest;
        });
      }
    }
    let components = this.components;
    if (!inPlace && this.flat) ({ components, wires } = this.view());
    if (settled && !oscComps) return { components, wires };
    // A flat circuit: the app's own wires only (an inner wire's id is the flat one, no wire of the app's)
    let oscIds = osc ? [...osc] : [];
    if (osc && this.flat) {
      const top = this.flat.topWires;
      oscIds = [];
      this.wires.forEach((w, wi) => {
        if (top.has(wi) && osc.has(w.id)) oscIds.push(w.id);
      });
    }
    return { components, wires, oscillating: true, oscillatingWireIds: oscIds, oscillatingCompIds: oscComps ? [...oscComps] : [] };
  }

  /**
   * After a flat run stopped at its limit: the marked pure parts inside the ICs with state inside (FlatCircuit.settles)
   * settle, in the level order, as the nested kernel's last evaluation of such an IC settled its inner circuit (the
   * parts outside stay marked for the next run)
   */
  private settleInside(): void {
    const flat = this.flat!;
    if (!flat.settles.includes(1)) return;
    const order = this.pureOrder;
    for (let p = 0; p < order.length; p++) {
      const ci = order[p];
      const o = flat.partOwner[ci];
      if (!this.marked[ci] || o < 0 || !flat.settles[o]) continue;
      // (it stays marked, its place in the heap kept: the next run evaluates it again, to the same values)
      const op = this.fOp[ci];
      if (op !== 0) this.evalFlat(ci, op);
      else this.kparts[ci]?.eval?.();
      this.resolveNets();
    }
  }

  /** The input ports' nets as the pure parts left them in the last wave (lag) */
  private snapLag(): void {
    this.flushIsland();
    const nets = this.flat!.inNets;
    const p = (this.lagPlanes ??= new Int32Array(4 * nets.length));
    for (let k = 0; k < nets.length; k++) {
      const ni = nets[k];
      p[4 * k] = this.nd[ni];
      p[4 * k + 1] = this.nv[ni];
      p[4 * k + 2] = this.nz[ni];
      p[4 * k + 3] = this.ne[ni];
    }
  }

  private noteLag(): void {
    this.flushIsland();
    const nets = this.flat!.inNets;
    const p = this.lagPlanes!;
    for (let k = 0; k < nets.length; k++) {
      const ni = nets[k];
      const [d, v, z, e] = [p[4 * k], p[4 * k + 1], p[4 * k + 2], p[4 * k + 3]];
      if (d === this.nd[ni] && v === this.nv[ni] && z === this.nz[ni] && e === this.ne[ni]) continue;
      const w = this.nets[ni].width;
      if (w === 0) continue;
      const view: PinView =
        w === 1
          ? { value: valueOf(bitCode(d, v, z, e, 0)), bits: undefined }
          : { value: valueOf(summaryCode(d, v, z, e, w)), bits: Array.from({ length: w }, (_, b) => valueOf(bitCode(d, v, z, e, b))) };
      (this.lag ??= new Map()).set(ni, view);
    }
  }

  /**
   * What a pin or wire (by its flat id) on net ni shows after a run stopped at its limit: the lagging value when it is
   * on the inner side of an input port the net joins (FlatCircuit.inPrefixes), else none (it shows the net)
   */
  private lagOf(lag: Map<number, PinView>, ni: number | undefined, id: string): PinView | undefined {
    const l = ni === undefined ? undefined : lag.get(ni);
    return l && this.flat!.inPrefixes.get(ni!)?.some((p) => id.startsWith(p)) ? l : undefined;
  }

  /** The part's state says it oscillates (an IC's from its last evaluation) */
  private oscillatingPart(ci: number): boolean {
    const kp = this.kparts[ci];
    return kp?.oscillating ? kp.oscillating() : !!this.components[ci].state.oscillating;
  }

  /**
   * The parts and wires as the app sees them, written back: the kernel's own lists, or for a flat circuit the top
   * level built back from them (each IC with its pins and inner state), the same lists again until the kernel runs,
   * ticks or starts again, a part or wire whose content did not change the same object again (flatten.ts memo)
   */
  view(): { components: C[]; wires: W[] } {
    if (!this.flat) {
      this.writeBack();
      return { components: this.components, wires: this.wires };
    }
    if (this.viewed) return this.viewed;
    this.writeBack();
    const lag = this.lag;
    const dirty = this.icDirty!;
    for (const o of this.stateOwners) this.dirtyIc(o);
    if (lag || this.viewLagged) dirty.fill(1);
    this.viewLagged = !!lag;
    this.viewed = flatView(
      this.flat,
      this.components,
      this.wires,
      dirty,
      lag && {
        wire: (wi) => this.lagOf(lag, this.wireNet[wi], this.wires[wi].id),
        pin: (id) => this.lagOf(lag, this.netOfPin.get(id), id),
        port: (id, inner) => this.lagOf(lag, this.netOfPin.get(id), inner),
      },
    );
    dirty.fill(0);
    return this.viewed;
  }

  /** A full start from the objects as they stand (the engine's restart) */
  restart(): void {
    this.viewed = undefined;
    this.writeBack();
    this.kparts = this.compileParts();
    this.flatten();
    this.listOscCandidates();
    this.listReaders();
    this.load();
  }

  /** A part read the tick, the time or the other parts (KernelIo): its outputs may change with the same inputs */
  readsOutside(): boolean {
    return this.readsParts || this.runReaderList.length > 0;
  }

  /** The last run settled and no warm start followed it */
  settled(): boolean {
    return this.settledRun;
  }

  /** A warm start after a run that settled (the engine's warmRestart); false when it must start afresh */
  warmRestart(touched: Iterable<number>): boolean {
    if (!this.canWarm()) return false;
    for (const ci of touched) this.touch(ci);
    this.warmed();
    return true;
  }

  /** warmRestart with the first n parts of a list touched */
  warmRestartParts(parts: Int32Array, n: number): boolean {
    if (!this.canWarm()) return false;
    for (let i = 0; i < n; i++) this.touch(parts[i]);
    this.warmed();
    return true;
  }

  /** A warm start can follow (the last run settled), and does: the run is not settled any more */
  private canWarm(): boolean {
    if (!this.settledRun || this.readsParts) return false;
    // Nor while an IC oscillates inside (the engine's rule)
    for (const ci of this.oscCandidates) if (this.oscillatingPart(ci)) return false;
    this.settledRun = false;
    return true;
  }

  /** A part a warm start marks, with the nets of its pins */
  private touch(ci: number): void {
    if (ci < 0 || ci >= this.count) return;
    this.mark(ci);
    const to = this.pinNetStart[ci + 1];
    for (let k = this.pinNetStart[ci]; k < to; k++) this.markNet(this.pinNets[k]);
  }

  /** After the touched parts: the parts that read the tick or the time are marked too */
  private warmed(): void {
    for (const ci of this.runReaderList) this.mark(ci);
    this.changed = false;
  }

  /**
   * The values into the parts, pins and wires (the outputs and nets that changed since they were last written);
   * states: the parts' states too
   */
  writeBack(states = true): void {
    this.flushIsland();
    for (let i = 0; i < this.staleSlotN; i++) {
      const j = this.staleSlots[i];
      this.sStale[j] = 0;
      // (the pin holds these planes already)
      if (this.wsOk[j] && this.wsd[j] === this.sd[j] && this.wsv[j] === this.sv[j] && this.wsz[j] === this.sz[j] && this.wse[j] === this.se[j] && this.wsVal[j] === this.sVal[j] && this.wsLen[j] === this.sLen[j] && this.wsSet[j] === this.sSet[j]) continue;
      this.wsOk[j] = 1;
      this.wsd[j] = this.sd[j];
      this.wsv[j] = this.sv[j];
      this.wsz[j] = this.sz[j];
      this.wse[j] = this.se[j];
      this.wsVal[j] = this.sVal[j];
      this.wsLen[j] = this.sLen[j];
      this.wsSet[j] = this.sSet[j];
      const set = this.sSet[j];
      const p = this.slotPin[j];
      if (set & 2) {
        const bits: SignalValue[] = [];
        for (let b = 0; b < this.sLen[j]; b++) bits.push(valueOf(bitCode(this.sd[j], this.sv[j], this.sz[j], this.se[j], b)));
        p.bits = bits;
      }
      p.value = valueOf(this.sVal[j]);
      if (this.icDirty) this.dirtyIc(this.flat!.partOwner[this.slotOwner[j]]);
    }
    this.staleSlotN = 0;
    for (let i = 0; i < this.staleNetN; i++) {
      const ni = this.staleNets[i];
      this.nStale[ni] = 0;
      this.writeNet(ni, false);
    }
    this.staleNetN = 0;
    if (states) {
      this.syncIsland();
      // (the parts with a state to write, listed again after the parts are compiled anew)
      if (this.writersOf !== this.kparts) {
        this.writersOf = this.kparts;
        this.writers = Int32Array.from(this.kparts.flatMap((kp, ci) => (kp?.writeState ? [ci] : [])));
      }
      const ws = this.writers;
      for (let i = 0; i < ws.length; i++) this.kparts[ws[i]]!.writeState!(this.components[ws[i]].state);
    }
  }

  // ---- For an IC (ic.ts): the outer circuit's side and the inner circuit's

  private writers = new Int32Array(0);
  private writersOf: (KernelPart | undefined)[] | undefined;

  /** The tick and time of the current run */
  frozen(): { tick: number; now: number } {
    return { tick: this.tick, now: this.now };
  }

  /** An input pin (one that reads its net) as the engine leaves it after the net was last resolved */
  readerView(pin: CircuitPin): PinView {
    this.flushIsland();
    const ni = this.netOfPin.get(pin.id);
    if (ni === undefined) return { value: pin.value, bits: pin.bits };
    const w = this.nets[ni].width;
    if (w === 0) return { value: 'X', bits: (pin.width ?? 1) > 1 ? new Array<SignalValue>(pin.width!).fill('X') : undefined };
    const d = this.nd[ni];
    const v = this.nv[ni];
    const z = this.nz[ni];
    const e = this.ne[ni];
    if (w === 1) return { value: valueOf(bitCode(d, v, z, e, 0)), bits: undefined };
    const bits: SignalValue[] = [];
    for (let b = 0; b < w; b++) bits.push(valueOf(bitCode(d, v, z, e, b)));
    return { value: valueOf(summaryCode(d, v, z, e, w)), bits };
  }

  /**
   * The planes of the bits an IC's input port w wide takes (portInput of readerView) from net ni (-1: its pin is on no
   * net, or there is no pin) read by a pin pinWidth wide, when the net held planes src[at..at+3]; into into[0..3]
   */
  portInputPlanes(ni: number, pinWidth: number, w: number, src: Int32Array, at: number, into: Int32Array): void {
    let d = 0;
    let v = 0;
    let z = widthMask(w);
    let e = 0;
    const nw = ni < 0 ? -1 : this.nets[ni].width;
    if (nw === 0) {
      // A width error reads x (bits of x only when the pin is w wide)
      if (w === 1 || pinWidth === w) z = 0;
    } else if (nw === w) {
      d = src[at];
      v = src[at + 1];
      z = src[at + 2];
      e = src[at + 3];
    } else if (w === 1 && nw > 1) [d, v, z, e] = codePlanes(summaryCode(src[at], src[at + 1], src[at + 2], src[at + 3], nw));
    into[0] = d;
    into[1] = v;
    into[2] = z;
    into[3] = e;
  }

  /** Planes w wide as bits (one bit for w = 1) */
  bitsOfPlanes(d: number, v: number, z: number, e: number, w: number): SignalValue[] {
    const bits: SignalValue[] = [];
    for (let b = 0; b < w; b++) bits.push(valueOf(bitCode(d, v, z, e, b)));
    return bits;
  }

  /** Part ci is a steady source that drove since the last full start or change of it (it keeps its outputs) */
  droveSteady(ci: number): boolean {
    return this.steadySrc[ci] === 1 && this.steadyDriven[ci] === 1;
  }

  /** The net an input pin reads, or -1 when it is on none */
  readerNet(pin: CircuitPin): number {
    return this.netOfPin.get(pin.id) ?? -1;
  }

  /**
   * Net ni's planes (d, v, z, e: as assign leaves them, one bit pattern per value of the pins on it) into `into` from
   * `at`; whether they differ from what was there
   */
  copyNet(ni: number, into: Int32Array, at: number): boolean {
    this.flushIsland();
    const d = this.nd[ni];
    const v = this.nv[ni];
    const z = this.nz[ni];
    const e = this.ne[ni];
    if (into[at] === d && into[at + 1] === v && into[at + 2] === z && into[at + 3] === e) return false;
    into[at] = d;
    into[at + 1] = v;
    into[at + 2] = z;
    into[at + 3] = e;
    return true;
  }

  /**
   * Where an IC's output port reads pin `idx` of part ci (portPlanes): its net for an input pin or a pin that reads
   * its net (>= 0), else its output slot (-2 - slot); -1 for no pin or a pin on no net
   */
  portSource(ci: number, idx: number, input: boolean): number {
    const c = this.components[ci];
    const pin = input ? c.inputs[idx] : c.outputs[idx];
    if (!pin) return -1;
    this.readerPins ??= new Set(this.netReaders.flat());
    if (input || this.readerPins.has(pin)) return this.netOfPin.get(pin.id) ?? -1;
    return -2 - (this.outBase[ci] + idx);
  }

  /**
   * The bits an IC's output port reads from a pin (portSource, not -1: an input pin as it reads its net, an output pin
   * as outputPinView gives it), w wide, as planes into into[0..3]: the pin's value for one bit, its bits when they are
   * w, else x (portOutput)
   */
  portPlanes(src: number, w: number, into: Int32Array): void {
    into[0] = 0;
    into[1] = 0;
    into[2] = 0;
    into[3] = 0;
    if (src >= 0) {
      // (a delay part reads it within a wave: no net it reads waits, so only a net left for later is flushed)
      if (this.islandViewDeferred[src]) this.flushIsland();
      const nw = this.nets[src].width;
      // (a width error reads x)
      if (nw <= 0 || (w !== 1 && nw !== w)) return;
      if (w === 1 && nw > 1) codeInto(summaryCode(this.nd[src], this.nv[src], this.nz[src], this.ne[src], nw), into);
      else {
        into[0] = this.nd[src];
        into[1] = this.nv[src];
        into[2] = this.nz[src];
        into[3] = this.ne[src];
      }
      return;
    }
    const j = -2 - src;
    if (w === 1) codeInto(this.sVal[j], into);
    else if (this.sHasBits[j] && this.sLen[j] === w) {
      into[0] = this.sd[j];
      into[1] = this.sv[j];
      into[2] = this.sz[j];
      into[3] = this.se[j];
    }
  }

  /** Output `idx` of part ci takes w bits as planes (setBitsOut of their codes) */
  setPlanesOut(ci: number, idx: number, d: number, v: number, z: number, e: number, w: number): void {
    if (idx < 0 || idx >= this.outBase[ci + 1] - this.outBase[ci]) return;
    const j = this.outBase[ci] + idx;
    if (w === 1) this.setOne(j, bitCode(d, v, z, e, 0));
    else this.setWide(j, d, v, z, e, w);
  }

  /** Output `idx` of part ci as the engine leaves it: what it drives, or its net's value when it reads the net (a tunnel) */
  outputPinView(ci: number, idx: number): PinView {
    this.flushIsland();
    const pin = this.components[ci].outputs[idx];
    this.readerPins ??= new Set(this.netReaders.flat());
    return this.readerPins.has(pin) ? this.readerView(pin) : this.outputView(ci, idx);
  }
  private readerPins: Set<CircuitPin> | undefined;

  /** What output `idx` of part ci drives (its pin's value and bits) */
  private outputView(ci: number, idx: number): PinView {
    const j = this.outBase[ci] + idx;
    let bits: SignalValue[] | undefined;
    if (this.sHasBits[j]) {
      bits = [];
      for (let b = 0; b < this.sLen[j]; b++) bits.push(valueOf(bitCode(this.sd[j], this.sv[j], this.sz[j], this.se[j], b)));
    }
    return { value: valueOf(this.sVal[j]), bits };
  }

  /**
   * Output `idx` of part ci as an unsigned number when every bit under its width is 0 or 1, else null. It reads the
   * planes only (no write-back), so the debugger can read the PC after every run (v2.0 C-5)
   */
  outputWord(ci: number, idx: number): number | null {
    this.flushIsland();
    // A flattened IC's output: what the net of its pin on the shell holds
    const shellPin = this.flat ? shellOutputPin(this.flat, ci, idx) : undefined;
    if (shellPin) {
      const ni = this.netOfPin.get(shellPin.id);
      if (ni === undefined) return null;
      const m = this.nMask[ni];
      return (this.nd[ni] & m) === m ? (this.nv[ni] & m) >>> 0 : null;
    }
    if (ci < 0 || ci >= this.count || idx < 0 || idx >= this.outBase[ci + 1] - this.outBase[ci]) return null;
    const pin = this.components[ci].outputs[idx];
    this.readerPins ??= new Set(this.netReaders.flat());
    if (this.readerPins.has(pin)) {
      const ni = this.netOfPin.get(pin.id);
      if (ni === undefined) return null;
      const m = this.nMask[ni];
      return (this.nd[ni] & m) === m ? (this.nv[ni] & m) >>> 0 : null;
    }
    const j = this.outBase[ci] + idx;
    if (this.sWidth[j] <= 1) {
      const v = this.sVal[j];
      return v === 0 || v === 1 ? v : null;
    }
    const m = widthMask(this.sWidth[j]);
    return (this.sd[j] & m) === m ? (this.sv[j] & m) >>> 0 : null;
  }

  /** Output `idx` of part ci takes bits (setBitsOut) */
  setBitsOut(ci: number, idx: number, bits: SignalValue[]): void {
    if (idx < 0 || idx >= this.outBase[ci + 1] - this.outBase[ci]) return;
    this.driveCtx[ci] ??= this.driveContext(ci);
    this.driveCtx[ci].setBitsOut(idx, bits);
  }

  /** Part ci's state as its evaluator holds it, into its object (before something outside changes the object) */
  writePartState(ci: number): void {
    if (this.islandMember[ci]) this.syncIsland();
    this.kparts[ci]?.writeState?.(this.components[ci].state);
  }

  /**
   * Part ci is compiled again from its object (after something outside changed it): a source drives again in the next
   * wave; the flat parts move only when ci was or is one, the oscillation candidates change only by ci
   */
  recompilePart(ci: number): void {
    this.syncIsland();
    this.steadyDriven[ci] = 0;
    const hook = this.defs[ci]?.kernel;
    if (hook && 'compile' in hook) {
      const was = this.kparts[ci];
      this.kparts[ci] = hook.compile(this.components[ci], this.values, this.ios[ci]);
      this.writersOf = undefined;
      if (was?.flat || this.kparts[ci]?.flat) this.flatten();
      if (was?.quiet || this.kparts[ci]?.quiet || !was !== !this.kparts[ci] || (this.gateFast && (was?.flat || this.kparts[ci]?.flat))) this.listReaders();
    }
    const candidate = !!(this.kparts[ci]?.oscillating || this.components[ci].state.oscillating);
    if (candidate !== this.oscCandidates.includes(ci)) this.listOscCandidates();
  }

  /** Top-level part index by id (partIndex) */
  private topIndex: Map<string, number> | undefined;

  /** The index of the top-level part with this id; -1 when there is none (an IC's inner part in a flat circuit too) */
  partIndex(id: string): number {
    if (!this.topIndex) {
      this.topIndex = new Map();
      const owner = this.flat?.partOwner;
      for (let ci = 0; ci < this.count; ci++) if (!owner || owner[ci] < 0) this.topIndex.set(this.components[ci].id, ci);
    }
    return this.topIndex.get(id) ?? -1;
  }

  /** Part ci's state as it stands now (its evaluator's written into its object first): read it only */
  partState(ci: number): C['state'] {
    this.writePartState(ci);
    return this.components[ci].state;
  }

  /**
   * Part ci takes this state (a new object) from outside, as an input the user set while the clock runs: the part is
   * compiled again from it and touched, so the next run (a warm start, else a full one) goes on from it
   */
  setPartState(ci: number, state: C['state'], touched: Set<number>): void {
    this.viewed = undefined;
    this.components[ci].state = state;
    this.recompilePart(ci);
    touched.add(ci);
  }

  /** The kernel runs a flat circuit (flatten.ts): its own lists are not the app's (view()) */
  isFlat(): boolean {
    return !!this.flat;
  }

  /**
   * A new IC with state inside stays nested here until a run gave it an inner state (flatten.ts FlatCircuit.fresh): a
   * runner compiles the circuit again from what the run handed out, so that it flattens
   */
  compilesAgain(): boolean {
    return !!this.flat?.fresh;
  }

  /** A full start from the objects as they stand (they are written first; the parts keep their evaluators) */
  fullStart(): void {
    this.viewed = undefined;
    this.load();
  }
}

/** One code as planes of bit 0 into into[0..3] (zeros there) */
function codeInto(c: number, into: Int32Array): void {
  if (c === 0 || c === 1) {
    into[0] = 1;
    into[1] = c;
  } else if (c === BIT_Z) into[2] = 1;
  else if (c === BIT_E) into[3] = 1;
}

/** One code as planes of bit 0 [d, v, z, e] */
function codePlanes(c: number): [number, number, number, number] {
  return c === 0 ? [1, 0, 0, 0] : c === 1 ? [1, 1, 0, 0] : c === BIT_Z ? [0, 0, 1, 0] : c === BIT_E ? [0, 0, 0, 1] : [0, 0, 0, 0];
}

/** Bits b..b+len-1 of p onto threads t..t+len-1 of the thread planes w (OR) */
function scatter(w: Int32Array, p: number, b: number, len: number, t: number): void {
  const bits = (p >>> b) & widthMask(len);
  const at = t >> 5;
  const off = t & 31;
  w[at] |= bits << off;
  if (off + len > 32) w[at + 1] |= bits >>> (32 - off);
}

/** Threads t..t+len-1 of the thread planes w as bits 0..len-1 */
function gather(w: Int32Array, len: number, t: number): number {
  const at = t >> 5;
  const off = t & 31;
  let bits = w[at] >>> off;
  if (off + len > 32) bits |= w[at + 1] << (32 - off);
  return bits & widthMask(len);
}

/** Codes seen (a bit per code) to the resolved code (low 3 bits) and the conflict flag (bit 3) */
function resolve(seen: number): number {
  const driven = seen & ((1 << 0) | (1 << 1) | (1 << BIT_E));
  if (driven === 0) return seen & (1 << BIT_X) ? BIT_X : BIT_Z;
  if ((driven & (driven - 1)) !== 0) return BIT_E | 8;
  return driven === 1 ? 0 : driven === 2 ? 1 : BIT_E;
}

/** A min-heap of places: push, giving the new size */
function heapPush(h: Int32Array, n: number, x: number): number {
  let i = n;
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (h[up] <= x) break;
    h[i] = h[up];
    i = up;
  }
  h[i] = x;
  return n + 1;
}

/** A min-heap of places: drop the least (h[0]), giving the new size */
function heapPop(h: Int32Array, n: number): number {
  const last = h[--n];
  let i = 0;
  for (;;) {
    let c = 2 * i + 1;
    if (c >= n) break;
    if (c + 1 < n && h[c + 1] < h[c]) c++;
    if (h[c] >= last) break;
    h[i] = h[c];
    i = c;
  }
  if (n > 0) h[i] = last;
  return n;
}

/** The part can run in the kernel (its own hook, or no evaluation of its own) */
function supported(def: PartDefinition, type: string): boolean {
  // (icInput only serves an IC's inner circuit in timed mode) An IC compiles its inner circuit (ic.ts)
  if (type === IC_TYPE) return true;
  if (def.inner || def.pureOf) return false;
  const hook = def.kernel;
  // A released driver (a floating tri-state buffer) drives Z on the kernel (the nets' pulls then hold it)
  if (def.net?.released && !(hook && 'compile' in hook)) return false;
  if (def.drive && !(hook && 'source' in hook)) return false;
  // (a volatile part with an evaluator is evaluated in every wave, as on the engine)
  if (def.simulate && !(hook && 'compile' in hook)) return false;
  return true;
}

/**
 * simulateCircuit in fast mode on the kernel (limit: its slices, by default the engine's); undefined when the kernel
 * cannot run the circuit
 */
export function kernelSimulate(components: C[], wires: W[], limit = components.length + 10): KernelRunResult | undefined {
  const engine = KernelEngine.compile(components, wires);
  if (!engine) return undefined;
  if (limit <= 0) return { components, wires };
  return engine.run(limit, false);
}

/** createClockRunner on the kernel (resume, tick, run, hand) */
export interface KernelRunner {
  /** As the engine's runner (its options are fast mode's); false when the kernel cannot run the circuit */
  resume(components: C[], wires: W[], options?: unknown): boolean;
  tick(ids?: Set<string>): { ticked: boolean; levelChanged: boolean };
  /** A run; its parts, pins and wires may lag behind it (the oscillation marks aside) until hand() */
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
  let last: { components: C[]; wires: W[] } | null = null;
  // The kernel ran with a new IC kept nested (KernelEngine.compilesAgain): the next resume compiles again
  let again = false;
  const current = (): KernelEngine => {
    if (!engine) throw new Error('KernelRunner: resume() first');
    return engine;
  };
  return {
    resume(components, wires) {
      if (engine && !again && handed && handed.components === components && handed.wires === wires) return true;
      handed = null;
      again = false;
      limit = components.length + 10;
      touched.clear();
      engine = KernelEngine.compile(components, wires);
      return !!engine;
    },
    tick(ids) {
      const r = current().tickOnce(ids, touched);
      if (r.ticked) handed = null;
      return r;
    },
    run() {
      const e = current();
      handed = null;
      if (limit <= 0) return { components: e.components, wires: e.wires };
      if (e.warmRestart(touched)) warm++;
      else e.restart();
      touched.clear();
      const r = e.run(limit, true);
      if (e.compilesAgain()) again = true;
      // (a flat circuit: the app's lists, built when read)
      if (!e.isFlat()) return r;
      const { components: _c, wires: _w, ...flags } = r;
      return Object.defineProperties(flags, {
        components: { enumerable: true, get: () => e.view().components },
        wires: { enumerable: true, get: () => e.view().wires },
      }) as KernelRunResult;
    },
    hand() {
      const e = current();
      const v = e.view();
      // A part or wire that did not change is the last hand-out's copy again
      const { components, wires } = handCopies(v.components, v.wires, last);
      handed = { components, wires };
      last = handed;
      return { components, wires };
    },
    warmStarts: () => warm,
  };
}
