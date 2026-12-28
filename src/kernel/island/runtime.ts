// v5 compiled gate islands: the island at run time. One evaluation, as the kernel evaluates the island's lead with the
// parts that are not pure (the nets settled for this wave):
//   1. the input variables are loaded from the kernel's nets, the ones it reported changed (noteInput; nothing changed
//      and nothing to write: done);
//   2. the gates, in level order; then the flip-flops, all at once on what the gates left (as the kernel evaluates
//      flip-flops on settled nets), and the gates again, while a flip-flop changes (a clock made by the island itself);
//   3. each output slot whose bits changed is driven, as the members would drive it: the kernel resolves its net. A slot
//      that only views read waits for flush (the kernel flushes before it is read).
// The gates run in chunks (a run of CHUNK gates in level order, one generated function each): only a chunk a changed
// variable reads runs, and the variables it drives that changed mark the chunks that read them (all later ones).
// The flip-flops' state stays in the kernel's state words (engine fSt, types.ts FLAT_FLIPFLOP), so the parts' views,
// write-back and the kernel's own evaluation read it as they always do.
// The island is 2-state. An evaluation that finds x, z or e where a gate, a d or a clock reads it (or a flip-flop's state
// x) does nothing and sets undefinedInput: the kernel then runs the members as its own parts (4-state) until the
// inputs are defined again (inputsDefined), and starts the island afresh from there.
import { FLAT_AND, FLAT_ODD, FLAT_ONE, FLAT_OR, type IslandPlan } from './build';
import type { IslandWasmExports } from './c';

/** The kernel's side of an evaluation */
export interface IslandHost {
  nd: Int32Array;
  nv: Int32Array;
  /** The flat parts' state words and where each part's start (engine fSt, fStAt: read when an evaluation starts) */
  fSt: () => Int32Array;
  fStAt: Int32Array;
  /** Output slot j drives the defined bits d with levels v (engine drive) */
  drive: (j: number, d: number, v: number) => void;
}

/** The gates' code: chunk c evaluates gates c * CHUNK .. over the variables */
export interface IslandGates {
  chunk(c: number, b: Uint8Array): void;
}

export interface IslandStats {
  evals: number;
  skips: number;
  chunks: number;
  edgePasses: number;
  /** Evaluations that found an undefined input (the kernel suspended the island) */
  suspends: number;
  writes: number;
  /** Of the writes, the ones flush made (slots only views read) */
  flushWrites: number;
  loops: number;
  backend: string;
}

/** Gates a chunk */
export const CHUNK = 64;

/** The statement of gate i (JS; the C generator writes the same shapes) */
export function gateExpr(p: IslandPlan, i: number, eq: string): string {
  const t: string[] = [];
  for (let k = p.gInStart[i]; k < p.gInStart[i + 1]; k++) t.push(p.gNeg[k] ? `(b[${p.gIn[k]}]^1)` : `b[${p.gIn[k]}]`);
  const kind = p.gKind[i];
  let expr: string;
  if (t.length === 1 && kind !== FLAT_ONE) expr = t[0];
  else if (kind === FLAT_AND) expr = t.join('&');
  else if (kind === FLAT_OR) expr = t.join('|');
  else if (kind === FLAT_ODD) expr = t.join('^');
  else expr = `((${t.join('+')})${eq}1?1:0)`;
  return `b[${p.gBase + i}]=${p.gInv[i] ? `(${expr})^1` : expr};`;
}

/** The gates as JS functions, one a chunk */
export function jsGates(p: IslandPlan): IslandGates {
  const n = p.gOut.length;
  const fns: ((b: Uint8Array) => void)[] = [];
  for (let c = 0; c * CHUNK < n; c++) {
    const body: string[] = [];
    for (let i = c * CHUNK; i < Math.min(n, (c + 1) * CHUNK); i++) body.push(gateExpr(p, i, '==='));
    fns.push(new Function('b', body.join('\n')) as (b: Uint8Array) => void);
  }
  return {
    chunk(c, b) {
      fns[c](b);
    },
  };
}

/** Flip-flop passes in one evaluation before the island counts as oscillating (it stops and reports a loop) */
const MAX_PASSES = 64;

export class Island {
  readonly plan: IslandPlan;
  private gates: IslandGates;
  /**
   * The variables (0 / 1; the plan's xVar holds 2), and the gates' outputs as their last chunk run left them (in the
   * wasm module's memory once it runs the chunks, useWasm)
   */
  b: Uint8Array;
  private prev: Uint8Array;
  // The inputs by net: the nets (the first gLive may change), per net its variables, bits and sensitivity (flat from
  // gStart), the planes last loaded
  private readonly gNet: Int32Array;
  private readonly gLive: number;
  private readonly gStart: Int32Array;
  private readonly gVar: Int32Array;
  private readonly gBit: Int32Array;
  private readonly gSens: Uint8Array;
  /** Per input net, its bits that are sensitive */
  private readonly gSensMask: Int32Array;
  /** The last evaluation found an undefined input and did nothing (see the top of the file) */
  undefinedInput = false;
  private readonly gD: Int32Array;
  private readonly gV: Int32Array;
  /**
   * The input nets (groups) the kernel reported changed since the last evaluation (noteInput: a list with a flag each);
   * an evaluation that is not fresh loads only these
   */
  private readonly inChg: Int32Array;
  private readonly inOn: Uint8Array;
  private inN = 0;
  // Chunks: per variable the chunks that read it (flat from rStart; a gate's own chunk not), the dirty ones, the first
  private readonly chunks: number;
  private readonly rStart: Int32Array;
  private readonly rChunk: Int32Array;
  private dirty: Uint8Array;
  private firstDirty: number;
  /** (useWasm) The module that runs the chunks, and its list of the variables a run changed */
  private wasm: IslandWasmExports | undefined;
  private chg = new Int32Array(0);
  private readonly nx: Int32Array;
  /**
   * The clock, clear and preset variables that can change (steady inputs and xVar keep their values), their values at
   * the last flip-flop pass, per one the flip-flops it controls (flat from cStart), per flip-flop its clock's index in
   * ctl (-1: a clock that never changes); in a pass, the moved ones and whether each rose, the flip-flops to evaluate
   */
  private readonly ctl: Int32Array;
  private readonly ctlWas: Uint8Array;
  private readonly cStart: Int32Array;
  private readonly cFf: Int32Array;
  /**
   * Per control, its flip-flops (in cFf) as runs of neighbours with the same clock, clear, preset and enable (a
   * register's bits): a run none of whose flip-flops can act is passed over at once (flat from kRun; runAt the run's
   * start in cFf, one past the last run at its end)
   */
  private readonly kRun: Int32Array;
  private readonly runAt: Int32Array;
  /**
   * Per run its clear and preset variable (-1: still ones, each flip-flop its own) and whether a still clear or preset
   * of its flip-flops is 1 (set at a fresh evaluation); the variables that keep their values (steady inputs, xVar)
   */
  private readonly rClr: Int32Array;
  private readonly rPre: Int32Array;
  private readonly rHot: Uint8Array;
  private readonly still: Uint8Array;
  private readonly ffClkCtl: Int32Array;
  private readonly moved: Int32Array;
  private movedN = 0;
  private readonly rose: Uint8Array;
  private readonly ffList: Int32Array;
  private readonly ffSeen: Int32Array;
  private pass = 0;
  /**
   * Per output slot: something but the island evaluates what it drives (driven at once; else it waits for flush, as only
   * views read it), and the slots waiting (a list with a flag each)
   */
  private readonly external: Uint8Array;
  private readonly pend: Int32Array;
  private readonly pendOn: Uint8Array;
  private pendN = 0;
  /** Output slots to drive at the end of this evaluation (a list, and per slot the evaluation that listed it) */
  private readonly outList: Int32Array;
  private outN = 0;
  private readonly outSeen: Int32Array;
  /** Nothing driven yet (a full start): every input is loaded and every output slot driven at the next evaluation */
  private fresh = true;
  readonly stats: IslandStats = { evals: 0, skips: 0, chunks: 0, edgePasses: 0, suspends: 0, writes: 0, flushWrites: 0, loops: 0, backend: 'js' };

  /** steady(ni): net ni has no driver and no splitter joins it, so it keeps its value (loaded at a full start only) */
  constructor(plan: IslandPlan, steady: (ni: number) => boolean = () => false, gates: IslandGates = jsGates(plan)) {
    this.plan = plan;
    this.gates = gates;
    this.b = new Uint8Array(plan.vars);
    this.prev = new Uint8Array(plan.vars);
    this.b[plan.xVar] = 2;
    const byNet = new Map<number, number[]>();
    plan.inVar.forEach((x, i) => {
      const ni = plan.varNet[x];
      const list = byNet.get(ni);
      if (list) list.push(i);
      else byNet.set(ni, [i]);
    });
    // (the nets that change first)
    const groups = [...byNet].sort((x, y) => Number(steady(x[0])) - Number(steady(y[0])));
    this.gLive = groups.filter(([ni]) => !steady(ni)).length;
    this.gNet = Int32Array.from(groups, ([ni]) => ni);
    this.gStart = new Int32Array(groups.length + 1);
    const order: number[] = [];
    groups.forEach(([, list], k) => {
      order.push(...list);
      this.gStart[k + 1] = order.length;
    });
    this.gVar = Int32Array.from(order, (i) => plan.inVar[i]);
    this.gBit = Int32Array.from(order, (i) => plan.varBit[plan.inVar[i]]);
    this.gSens = Uint8Array.from(order, (i) => plan.inSensitive[i]);
    this.gSensMask = new Int32Array(groups.length);
    for (let k = 0; k < groups.length; k++) for (let q = this.gStart[k]; q < this.gStart[k + 1]; q++) if (this.gSens[q]) this.gSensMask[k] |= 1 << this.gBit[q];
    this.gD = new Int32Array(groups.length);
    this.gV = new Int32Array(groups.length);
    this.inChg = new Int32Array(groups.length);
    this.inOn = new Uint8Array(groups.length);
    // Readers by chunk
    const n = plan.gOut.length;
    this.chunks = Math.ceil(n / CHUNK);
    const readers: number[][] = Array.from({ length: plan.vars }, () => []);
    for (let i = 0; i < n; i++) {
      const c = (i / CHUNK) | 0;
      for (let k = plan.gInStart[i]; k < plan.gInStart[i + 1]; k++) {
        const x = plan.gIn[k];
        if (x >= plan.gBase && (((x - plan.gBase) / CHUNK) | 0) === c) continue;
        const list = readers[x];
        if (list[list.length - 1] !== c) list.push(c);
      }
    }
    this.rStart = new Int32Array(plan.vars + 1);
    for (let x = 0; x < plan.vars; x++) this.rStart[x + 1] = this.rStart[x] + readers[x].length;
    this.rChunk = Int32Array.from(readers.flat());
    this.dirty = new Uint8Array(this.chunks + 1);
    this.firstDirty = this.chunks;
    this.nx = new Int32Array(plan.ffCi.length);
    const still = new Uint8Array(plan.vars);
    still[plan.xVar] = 1;
    for (let k = this.gLive; k < groups.length; k++) for (let q = this.gStart[k]; q < this.gStart[k + 1]; q++) still[this.gVar[q]] = 1;
    const ctlOf = new Map<number, number[]>();
    plan.ffCi.forEach((_, i) => {
      for (const x of new Set([plan.ffClk[i], plan.ffClr[i], plan.ffPre[i]])) {
        if (still[x]) continue;
        const list = ctlOf.get(x);
        if (list) list.push(i);
        else ctlOf.set(x, [i]);
      }
    });
    this.ctl = Int32Array.from(ctlOf.keys());
    this.ctlWas = new Uint8Array(this.ctl.length).fill(255);
    this.cStart = new Int32Array(this.ctl.length + 1);
    const cFf: number[] = [];
    [...ctlOf.values()].forEach((list, k) => {
      cFf.push(...list);
      this.cStart[k + 1] = cFf.length;
    });
    this.cFf = Int32Array.from(cFf);
    const ctlIndex = new Map([...ctlOf.keys()].map((x, k) => [x, k]));
    this.ffClkCtl = Int32Array.from(plan.ffClk, (x) => ctlIndex.get(x) ?? -1);
    // Runs: a clear or preset that keeps its value (still: each flip-flop's own unconnected pin, say) is no part of the
    // run's key; whether one of the run's is 1 is found at each fresh evaluation (rHot), when the still ones load
    this.still = still;
    this.kRun = new Int32Array(this.ctl.length + 1);
    const runAt: number[] = [];
    const key = (x: number): number => (still[x] ? -1 : x);
    const sameControls = (i: number, j: number): boolean =>
      key(plan.ffClr[i]) === key(plan.ffClr[j]) && key(plan.ffPre[i]) === key(plan.ffPre[j]) && plan.ffEn[i] === plan.ffEn[j] && this.ffClkCtl[i] === this.ffClkCtl[j];
    for (let k = 0; k < this.ctl.length; k++) {
      for (let q = this.cStart[k]; q < this.cStart[k + 1]; q++) if (q === this.cStart[k] || !sameControls(this.cFf[q - 1], this.cFf[q])) runAt.push(q);
      this.kRun[k + 1] = runAt.length;
    }
    runAt.push(this.cFf.length);
    this.runAt = Int32Array.from(runAt);
    const runs = runAt.length - 1;
    this.rClr = Int32Array.from({ length: runs }, (_, r) => key(plan.ffClr[this.cFf[runAt[r]]]));
    this.rPre = Int32Array.from({ length: runs }, (_, r) => key(plan.ffPre[this.cFf[runAt[r]]]));
    this.rHot = new Uint8Array(runs);
    this.moved = new Int32Array(this.ctl.length);
    this.rose = new Uint8Array(this.ctl.length);
    this.ffList = new Int32Array(plan.ffCi.length);
    this.ffSeen = new Int32Array(plan.ffCi.length).fill(-1);
    this.external = new Uint8Array(plan.oSlot.length).fill(1);
    this.pend = new Int32Array(plan.oSlot.length);
    this.pendOn = new Uint8Array(plan.oSlot.length);
    this.outList = new Int32Array(plan.oSlot.length);
    this.outSeen = new Int32Array(plan.oSlot.length).fill(-1);
  }

  /** Per variable the chunks that read it (flat from rStart): the tables of the C chunk loop (c.ts islandC) */
  readers(): { rStart: Int32Array; rChunk: Int32Array } {
    return { rStart: this.rStart, rChunk: this.rChunk };
  }

  /**
   * The module built from islandC(plan, readers()) runs the chunks from the next evaluation: the variables, their copy
   * and the dirty chunks move into its memory (between evaluations)
   */
  useWasm(x: IslandWasmExports): void {
    const buf = x.memory.buffer;
    const b = new Uint8Array(buf, x.vars_ptr(), this.plan.vars);
    const prev = new Uint8Array(buf, x.prev_ptr(), this.plan.vars);
    const dirty = new Uint8Array(buf, x.dirty_ptr(), this.chunks + 1);
    b.set(this.b);
    prev.set(this.prev);
    dirty.set(this.dirty);
    this.b = b;
    this.prev = prev;
    this.dirty = dirty;
    this.chg = new Int32Array(buf, x.chg_ptr(), this.plan.vars);
    this.wasm = x;
    this.stats.backend = 'wasm';
  }

  /** Per output slot (plan oSlot order) whether a part outside the island evaluates its net (1: it is driven at once) */
  setExternal(external: Uint8Array): void {
    this.external.set(external);
  }

  /** Per net (of nets) its input group, or -1: the index noteInput takes */
  netGroups(nets: number): Int32Array {
    const g = new Int32Array(nets).fill(-1);
    for (let k = 0; k < this.gNet.length; k++) g[this.gNet[k]] = k;
    return g;
  }

  /** The kernel changed the value of input group g's net (the next evaluation loads it) */
  noteInput(g: number): void {
    // (a steady net loads at a fresh evaluation only)
    if (this.inOn[g] || g >= this.gLive) return;
    this.inOn[g] = 1;
    this.inChg[this.inN++] = g;
  }

  /** The reported input changes dropped (all are loaded at a fresh evaluation) */
  private clearInputs(): void {
    for (let i = 0; i < this.inN; i++) this.inOn[this.inChg[i]] = 0;
    this.inN = 0;
  }

  /** Output slots wait for flush */
  pending(): boolean {
    return this.pendN > 0;
  }

  /** The waiting output slots driven (the kernel resolves their nets after) */
  flush(h: IslandHost): void {
    const n = this.pendN;
    this.pendN = 0;
    for (let i = 0; i < n; i++) {
      const k = this.pend[i];
      this.pendOn[k] = 0;
      this.driveSlot(h, k);
    }
    this.stats.flushWrites += n;
  }

  /** A full start: the flip-flops' outputs come from their state words again and every output slot is driven */
  restart(): void {
    this.fresh = true;
    this.undefinedInput = false;
    this.clearInputs();
  }

  /** One evaluation (see the top of the file); false: the island's own state words report no change to re-mark it */
  evaluate(h: IslandHost): boolean {
    const p = this.plan;
    const b = this.b;
    const nd = h.nd;
    const nv = h.nv;
    const fresh = this.fresh;
    let changed = fresh;
    // (fresh: every input net; else the ones the kernel reported changed. A net whose planes are the ones last loaded
    // holds the same bits)
    const n = fresh ? this.gNet.length : this.inN;
    const inChg = this.inChg;
    for (let i = 0; i < n; i++) {
      const k = fresh ? i : inChg[i];
      const ni = this.gNet[k];
      if (!fresh && nd[ni] === this.gD[k] && nv[ni] === this.gV[k]) continue;
      if (~nd[ni] & this.gSensMask[k]) return this.suspend();
    }
    if (fresh && !this.statesDefined(h.fSt(), h.fStAt)) return this.suspend();
    for (let i = 0; i < n; i++) {
      const k = fresh ? i : inChg[i];
      const ni = this.gNet[k];
      const d = nd[ni];
      const v = nv[ni];
      if (!fresh && d === this.gD[k] && v === this.gV[k]) continue;
      this.gD[k] = d;
      this.gV[k] = v;
      for (let q = this.gStart[k]; q < this.gStart[k + 1]; q++) {
        const bit = this.gBit[q];
        const c = (d >>> bit) & 1 ? (v >>> bit) & 1 : 2;
        const x = this.gVar[q];
        if (b[x] !== c) {
          b[x] = c;
          this.readersDirty(x);
          changed = true;
        }
      }
    }
    this.clearInputs();
    if (!changed) {
      this.stats.skips++;
      return false;
    }
    this.stats.evals++;
    this.outN = 0;
    const st = h.fSt();
    const at = h.fStAt;
    if (fresh) {
      // (every chunk runs; the outputs as the state words hold them, as the members' first evaluation would drive them)
      this.dirty.fill(1);
      this.firstDirty = 0;
      this.hotRuns();
      for (let i = 0; i < p.ffCi.length; i++) {
        const q = st[at[p.ffCi[i]]] === 1 ? 1 : 0;
        if (p.ffQ[i] >= 0) b[p.ffQ[i]] = q;
        if (p.ffQb[i] >= 0) b[p.ffQb[i]] = 1 - q;
      }
      for (let i = 0; i < this.pendN; i++) this.pendOn[this.pend[i]] = 0;
      this.pendN = 0;
    }
    this.runDirty();
    let pass = 0;
    // (a flip-flop acts only on a change of a clock, clear or preset: with none since its last pass it keeps its state)
    if (fresh) {
      // (every flip-flop once, on its own last clock level, as the members' first evaluation)
      this.stats.edgePasses++;
      this.controlsMoved();
      if (this.edgesAll(st, at)) this.runDirty();
    }
    for (; pass < MAX_PASSES && this.controlsMoved(); pass++) {
      this.stats.edgePasses++;
      if (!this.edges(st, at)) break;
      this.runDirty();
    }
    if (pass === MAX_PASSES) this.stats.loops++;
    if (fresh) {
      for (let k = 0; k < p.oSlot.length; k++) this.driveSlot(h, k);
      for (let i = 0; i < this.pendN; i++) this.pendOn[this.pend[i]] = 0;
      this.pendN = 0;
      this.fresh = false;
      return false;
    }
    for (let i = 0; i < this.outN; i++) this.driveSlot(h, this.outList[i]);
    return false;
  }

  /** An evaluation that found an undefined input: nothing done (the next one, after a restart, starts afresh) */
  private suspend(): boolean {
    this.undefinedInput = true;
    this.stats.suspends++;
    return false;
  }

  /** Every flip-flop's state is 0 or 1 */
  private statesDefined(st: Int32Array, at: Int32Array): boolean {
    for (const ci of this.plan.ffCi) if (st[at[ci]] !== 0 && st[at[ci]] !== 1) return false;
    return true;
  }

  /** Whether an evaluation now would find every input it is sensitive to and every flip-flop's state defined */
  inputsDefined(h: IslandHost): boolean {
    for (let k = 0; k < this.gNet.length; k++) if (~h.nd[this.gNet[k]] & this.gSensMask[k]) return false;
    return this.statesDefined(h.fSt(), h.fStAt);
  }

  /** Per run whether a still clear or preset of its flip-flops is 1 (the still variables as a fresh evaluation loaded them) */
  private hotRuns(): void {
    const p = this.plan;
    const b = this.b;
    const still = this.still;
    for (let r = 0; r < this.rHot.length; r++) {
      let hot = 0;
      for (let q = this.runAt[r]; q < this.runAt[r + 1]; q++) {
        const i = this.cFf[q];
        if ((still[p.ffClr[i]] && b[p.ffClr[i]] === 1) || (still[p.ffPre[i]] && b[p.ffPre[i]] === 1)) hot = 1;
      }
      this.rHot[r] = hot;
    }
  }

  /** The chunks that read variable x are dirty */
  private readersDirty(x: number): void {
    const to = this.rStart[x + 1];
    for (let k = this.rStart[x]; k < to; k++) {
      const c = this.rChunk[k];
      this.dirty[c] = 1;
      if (c < this.firstDirty) this.firstDirty = c;
    }
  }

  /** Output variable x changed: its slot is driven at the end of the evaluation, or waits for flush */
  private outChanged(x: number): void {
    const k = this.plan.varOut[x];
    if (k < 0) return;
    if (this.external[k]) {
      if (this.outSeen[k] === this.stats.evals) return;
      this.outSeen[k] = this.stats.evals;
      this.outList[this.outN++] = k;
    } else if (!this.pendOn[k]) {
      this.pendOn[k] = 1;
      this.pend[this.pendN++] = k;
    }
  }

  /** The dirty chunks in order; what changed marks the chunks after */
  private runDirty(): void {
    if (this.wasm !== undefined) {
      const n = this.wasm.run(this.firstDirty);
      this.firstDirty = this.chunks;
      const chg = this.chg;
      for (let i = 0; i < n; i++) this.outChanged(chg[i]);
      return;
    }
    const p = this.plan;
    const b = this.b;
    const prev = this.prev;
    const n = p.gOut.length;
    const dirty = this.dirty;
    for (let c = this.firstDirty; c < this.chunks; c++) {
      if (!dirty[c]) continue;
      dirty[c] = 0;
      this.stats.chunks++;
      this.gates.chunk(c, b);
      const from = p.gBase + c * CHUNK;
      const to = p.gBase + Math.min(n, (c + 1) * CHUNK);
      for (let x = from; x < to; x++) {
        if (b[x] === prev[x]) continue;
        prev[x] = b[x];
        this.readersDirty(x);
        this.outChanged(x);
      }
    }
    this.firstDirty = this.chunks;
  }

  /**
   * Some clock, clear or preset variable differs from the last flip-flop pass (which takes them now): the moved ones
   * listed, a clock that went from 0 to 1 noted as risen
   */
  private controlsMoved(): boolean {
    const b = this.b;
    const ctl = this.ctl;
    const was = this.ctlWas;
    let n = 0;
    for (let i = 0; i < ctl.length; i++) {
      const c = b[ctl[i]];
      if (c === was[i]) {
        this.rose[i] = 0;
        continue;
      }
      this.rose[i] = was[i] === 0 && c === 1 ? 1 : 0;
      was[i] = c;
      this.moved[n++] = i;
    }
    this.movedN = n;
    return n > 0;
  }

  /**
   * The flip-flops a moved clock, clear or preset controls, all at once on the variables (a flip-flop loads on its
   * clock's rise; a clock's fall, or a clear or preset going back to 0, changes nothing): whether any q or q' changed
   */
  private edges(st: Int32Array, at: Int32Array): boolean {
    const p = this.plan;
    const b = this.b;
    const nx = this.nx;
    const list = this.ffList;
    const seen = this.ffSeen;
    const ffClr = p.ffClr;
    const ffPre = p.ffPre;
    const ffEn = p.ffEn;
    const ffD = p.ffD;
    const ffCi = p.ffCi;
    const clkCtl = this.ffClkCtl;
    const rose = this.rose;
    const kRun = this.kRun;
    const runAt = this.runAt;
    const rClr = this.rClr;
    const rPre = this.rPre;
    const rHot = this.rHot;
    const cFf = this.cFf;
    const stamp = ++this.pass;
    let n = 0;
    for (let m = 0; m < this.movedN; m++) {
      const k = this.moved[m];
      for (let r = kRun[k]; r < kRun[k + 1]; r++) {
        const q0 = runAt[r];
        // (the run's flip-flops share their controls: none cleared or preset, and no rise or not enabled, all keep)
        const clr = rClr[r];
        const pre = rPre[r];
        if (rHot[r] === 0 && (clr < 0 || b[clr] !== 1) && (pre < 0 || b[pre] !== 1)) {
          const i0 = cFf[q0];
          const ck = clkCtl[i0];
          if (ck < 0 || rose[ck] !== 1 || b[ffEn[i0]] === 0) continue;
        }
        for (let q = q0; q < runAt[r + 1]; q++) {
          const i = cFf[q];
          if (seen[i] === stamp) continue;
          seen[i] = stamp;
          let next: number;
          if (b[ffClr[i]] === 1) next = 0;
          else if (b[ffPre[i]] === 1) next = 1;
          else {
            const ck = clkCtl[i];
            // (no rise, or not enabled: it keeps its state)
            if (ck < 0 || rose[ck] !== 1 || b[ffEn[i]] === 0) continue;
            const d = b[ffD[i]];
            if (d !== 0 && d !== 1) continue;
            next = d;
          }
          const s = at[ffCi[i]];
          if (st[s] === next && st[s + 1] === 1 - next) continue;
          nx[i] = next;
          list[n++] = i;
        }
      }
    }
    for (let j = 0; j < n; j++) this.commit(st, at, list[j], nx[list[j]]);
    return n > 0;
  }

  /** Flip-flop i takes `next`; whether q or q' changed (the readers of what changed are dirty) */
  private commit(st: Int32Array, at: Int32Array, i: number, next: number): boolean {
    const p = this.plan;
    const b = this.b;
    const s = at[p.ffCi[i]];
    const changed = st[s] !== next || st[s + 1] !== 1 - next;
    st[s] = next;
    st[s + 1] = 1 - next;
    st[s + 3] = 1;
    const q = p.ffQ[i];
    if (q >= 0 && b[q] !== next) {
      b[q] = next;
      this.readersDirty(q);
      this.outChanged(q);
    }
    const qb = p.ffQb[i];
    if (qb >= 0 && b[qb] !== 1 - next) {
      b[qb] = 1 - next;
      this.readersDirty(qb);
      this.outChanged(qb);
    }
    return changed;
  }

  /**
   * The flip-flops' last clock levels into their state words (the island keeps them in ctlWas between passes), before
   * the kernel reads or moves the state words
   */
  syncState(st: Int32Array, at: Int32Array): void {
    // (none since a start: the state words hold them as the kernel left them)
    if (this.fresh) return;
    const p = this.plan;
    for (let i = 0; i < p.ffCi.length; i++) st[at[p.ffCi[i]] + 2] = this.b[p.ffClk[i]];
  }

  /** Every flip-flop on its last clock level in its state word, all at once; whether any q or q' changed */
  private edgesAll(st: Int32Array, at: Int32Array): boolean {
    const p = this.plan;
    const b = this.b;
    const n = p.ffCi.length;
    const nx = this.nx;
    for (let i = 0; i < n; i++) {
      const s = at[p.ffCi[i]];
      const clk = b[p.ffClk[i]];
      const last = st[s + 2];
      const prev = last === -1 ? clk : last;
      let next = st[s] === 1 ? 1 : 0;
      if (b[p.ffClr[i]] === 1) next = 0;
      else if (b[p.ffPre[i]] === 1) next = 1;
      else if (prev === 0 && clk === 1 && b[p.ffEn[i]] !== 0) {
        const d = b[p.ffD[i]];
        if (d === 0 || d === 1) next = d;
      }
      st[s + 2] = clk;
      nx[i] = next;
    }
    let any = false;
    for (let i = 0; i < n; i++) if (this.commit(st, at, i, nx[i])) any = true;
    return any;
  }

  /** Output slot k driven with its variables */
  private driveSlot(h: IslandHost, k: number): void {
    const p = this.plan;
    const b = this.b;
    const from = p.oStart[k];
    const len = p.oStart[k + 1] - from;
    let w = 0;
    for (let q = 0; q < len; q++) w |= b[p.oVar[from + q]] << q;
    this.stats.writes++;
    h.drive(p.oSlot[k], len >= 32 ? -1 : (1 << len) - 1, w);
  }
}
