// The register, counter and shift register on the compiled kernel (v2.0 A-1c-3): stepRegister's rules
// (memoryRegister.tsx) on bit planes. A stored value is kept as the planes d / v / z / e of one word (types.ts), a shift
// register's stages as one such word each, the last clock level as a value code; writeState puts them back as the
// SignalValue arrays and codes stepRegister writes, in its order (lastClk, then seqBits / shiftStages).
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { BIT_E, BIT_X, BIT_Z, readBit, readInput, widthMask, type BitCode, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { getCounterMax, getMemConfig, getTrigger } from './memory';

// On by default (kernel-diff 0 differ; +6-10% on the RV32I games): an edge-triggered register returns no state change when only its clock level changed.
// Its evaluation in the next wave (with the same clock level) would act on no edge and change nothing, and a change of
// its clock or clear marks it anyway; its data and enable are quiet inputs. Saves that second evaluation per edge
let registerEdgeOnce = true;
export function setRegisterEdgeOnce(on: boolean): void {
  registerEdgeOnce = on;
}

/** A stored value as bit planes (only the bits under the width count) */
interface Planes {
  d: number;
  v: number;
  z: number;
  e: number;
}

const zeros = (mask: number): Planes => ({ d: mask, v: 0, z: 0, e: 0 });
const samePlanes = (a: Planes, b: Planes): boolean => a.d === b.d && a.v === b.v && a.z === b.z && a.e === b.e;

/** A stored SignalValue array (fitBits: a missing bit is 0) as planes */
function toPlanes(bits: readonly SignalValue[] | undefined, w: number): Planes {
  const p = { d: 0, v: 0, z: 0, e: 0 };
  for (let i = 0; i < w; i++) {
    const b = bits?.[i] ?? 0;
    if (b === 0) p.d |= 1 << i;
    else if (b === 1) {
      p.d |= 1 << i;
      p.v |= 1 << i;
    } else if (b === 'Z') p.z |= 1 << i;
    else if (b === 'E') p.e |= 1 << i;
  }
  return p;
}

/** Planes as the SignalValue array stepRegister stores */
function toBits(p: Planes, w: number): SignalValue[] {
  const bits = new Array<SignalValue>(w);
  for (let i = 0; i < w; i++) bits[i] = (p.d >>> i) & 1 ? (((p.v >>> i) & 1) as 0 | 1) : (p.z >>> i) & 1 ? 'Z' : (p.e >>> i) & 1 ? 'E' : 'X';
  return bits;
}

/** A state field as a value code (types.ts), -1 for none */
const stateCode = (x: unknown): number => (x === undefined ? -1 : x === 0 ? 0 : x === 1 ? 1 : x === 'Z' ? BIT_Z : x === 'E' ? BIT_E : BIT_X);
const codeValue = (c: number): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');

/**
 * stepRegister on the kernel. Each input is read at its pin's width as readBits reads it; a 1-bit read that meets a
 * wider net keeps the part on the engine. As stepRegister: a missing pin's control bit reads x, its data reads 0.
 */
export function compileRegister(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const { width: w, length: len, parallel } = getMemConfig(comp);
  const mask = widthMask(w);
  const mode = getTrigger(comp);
  const type = comp.type;
  const nIn = comp.inputs.length;
  const pinW: number[] = [];
  const nets: number[] = [];
  for (let i = 0; i < nIn; i++) {
    pinW.push(comp.inputs[i].width ?? 1);
    const ni = io.readAt(i, pinW[i]);
    if (ni === undefined) return undefined;
    nets.push(ni);
  }
  const slots = io.outSlot;
  const buf = new Int32Array(3);

  /** Control input i's bit 0 (a missing pin reads x) */
  const one = (i: number): BitCode => (i < nIn ? readBit(k, nets[i]) : BIT_X);
  /** Data input i, fitted to the width as fitBits does: bits past the pin (or a missing pin) are 0 */
  const data = (i: number): Planes => {
    if (i >= nIn) return zeros(mask);
    const pm = widthMask(Math.min(pinW[i], 32));
    readInput(k, nets[i], pm & mask, buf);
    const pad = mask & ~pm;
    return { d: buf[0] | pad, v: buf[1], z: 0, e: buf[2] };
  };
  const out = (o: number, p: Planes) => {
    if (o < slots.length) k.out(slots[o], p.d, p.v, p.z, p.e);
  };

  let last = stateCode(comp.state.lastClk);
  let evaluated = false;
  /** clockActs: the clock at input i acts, the level kept for the next edge; whether the level changed */
  let clkChanged = false;
  const acts = (i: number): boolean => {
    const clk = one(i);
    const prev = last === -1 ? clk : last;
    clkChanged = last !== clk;
    last = clk;
    if (mode === 'falling') return prev === 1 && clk === 0;
    if (mode === 'high') return clk === 1;
    if (mode === 'low') return clk === 0;
    return prev === 0 && clk === 1;
  };

  // (setRegisterEdgeOnce) an edge-triggered register whose clock level alone changed is not evaluated again
  const edgeOnce = registerEdgeOnce && mode !== 'high' && mode !== 'low';
  if (type === 'register') {
    // The register runs on every clock edge: its evaluation keeps the stored planes in numbers and reads its pins
    // directly, allocating nothing (as acts, one and data above)
    const s0 = toPlanes(comp.state.seqBits, w);
    let sd = s0.d;
    let sv = s0.v;
    let sz = s0.z;
    let se = s0.e;
    const clkNet = nIn > 1 ? nets[1] : -2;
    const clrNet = nIn > 2 ? nets[2] : -2;
    const enNet = nIn > 3 ? nets[3] : -2;
    const dataNet = nIn > 0 ? nets[0] : -2;
    const dataMask = nIn > 0 ? widthMask(Math.min(pinW[0], 32)) & mask : 0;
    const pad = mask & ~dataMask;
    const outSlot = slots.length > 0 ? slots[0] : -1;
    const bit = (net: number): BitCode => (net === -2 ? BIT_X : readBit(k, net));
    const rising = mode !== 'falling' && mode !== 'high' && mode !== 'low';
    let driven = false;
    return {
      // On an edge the data and the enable are read only when the clock changes
      quiet: mode === 'high' || mode === 'low' ? undefined : [0, 3],
      eval(): boolean {
        evaluated = true;
        const clk = bit(clkNet);
        const prev = last === -1 ? clk : last;
        const clkNew = last !== clk;
        last = clk;
        const a = rising ? prev === 0 && clk === 1 : mode === 'falling' ? prev === 1 && clk === 0 : mode === 'high' ? clk === 1 : clk === 0;
        let nd = sd;
        let nv = sv;
        let nz = sz;
        let ne = se;
        if (bit(clrNet) === 1) {
          nd = mask;
          nv = 0;
          nz = 0;
          ne = 0;
        } else if (a && bit(enNet) !== 0) {
          // data(0): bits past the pin (or a missing pin) are 0
          nz = 0;
          if (dataNet === -2) {
            nd = mask;
            nv = 0;
            ne = 0;
          } else if (dataNet < 0) {
            nd = pad;
            nv = 0;
            ne = 0;
          } else {
            const d = k.d[dataNet] & dataMask;
            nd = d | pad;
            nv = k.v[dataNet] & d;
            ne = k.e[dataNet] & dataMask & ~d;
          }
        }
        const stored = nd !== sd || nv !== sv || nz !== sz || ne !== se;
        sd = nd;
        sv = nv;
        sz = nz;
        se = ne;
        // (the output holds the stored value once driven: nothing else drives it, a restart compiles the part again)
        if (outSlot >= 0 && (stored || !driven)) {
          k.out(outSlot, sd, sv, sz, se);
          driven = true;
        }
        return stored || (clkNew && !edgeOnce);
      },
      writeState(state) {
        if (!evaluated) return;
        state.lastClk = codeValue(last);
        state.seqBits = toBits({ d: sd, v: sv, z: sz, e: se }, w);
      },
    };
  }

  if (type === 'counter') {
    let s = toPlanes(comp.state.seqBits, w);
    const max = getCounterMax(comp);
    const goal = comp.state.counterGoal ?? 'wrap';
    const num = (n: number): Planes => ({ d: mask, v: n & mask, z: 0, e: 0 });
    const load = (): Planes => {
      const p = data(0);
      if ((p.d & mask) !== mask) return num(max);
      const n = (p.v & mask) >>> 0;
      return num(n > max ? (n & max) >>> 0 : n);
    };
    const carryE: Planes = { d: 0, v: 0, z: 0, e: 1 };
    return {
      eval(): boolean {
        evaluated = true;
        const a = acts(1);
        const up = one(5) !== 0;
        let next = s;
        let cleared = false;
        if (one(2) === 1) {
          next = zeros(mask);
          cleared = true;
        } else if (a) {
          if (one(3) === 1) next = load();
          else if ((s.d & mask) !== mask) next = { d: 0, v: 0, z: 0, e: mask };
          else if (one(4) !== 0) {
            const o = (s.v & mask) >>> 0;
            const step = (): Planes => num(up ? o + 1 : o - 1);
            if (o === (up ? max : 0)) next = goal === 'wrap' ? num(up ? 0 : max) : goal === 'stay' ? s : goal === 'load' ? load() : step();
            else next = step();
          }
        }
        const changed = clkChanged || !samePlanes(s, next);
        s = next;
        out(0, s);
        if (cleared) out(1, zeros(1));
        else if ((s.d & mask) !== mask) out(1, carryE);
        else out(1, num(((s.v & mask) >>> 0) === (up ? max : 0) ? 1 : 0));
        return changed;
      },
      writeState(state) {
        if (!evaluated) return;
        state.lastClk = codeValue(last);
        state.seqBits = toBits(s, w);
      },
    };
  }

  // shift register
  let st: Planes[] = Array.from({ length: len }, (_, i) => toPlanes(comp.state.shiftStages?.[i], w));
  return {
    eval(): boolean {
      evaluated = true;
      const a = acts(2);
      let next = st;
      if (one(3) === 1) next = st.map(() => zeros(mask));
      else if (a) {
        if (parallel && one(4) === 1) next = st.map((_, i) => data(5 + i));
        else if (one(0) !== 0) next = [data(1), ...st.slice(0, len - 1)];
      }
      let changed = clkChanged;
      if (!changed) for (let i = 0; i < len; i++) if (!samePlanes(st[i], next[i])) changed = true;
      st = next;
      out(0, st[len - 1]);
      if (parallel) for (let i = 0; i < len; i++) out(1 + i, st[i]);
      return changed;
    },
    writeState(state) {
      if (!evaluated) return;
      state.lastClk = codeValue(last);
      state.shiftStages = st.map((p) => toBits(p, w));
    },
  };
}
