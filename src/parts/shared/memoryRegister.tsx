// The register, counter and shift register (Logisim std/memory) as registry parts (Aşama 7e-8). They share the pins
// and their layout (src/parts/shared/memory.ts), the data width row, the trigger row, the Verilog / VHDL block, the
// painter frame and the circuit report entry; each part module (src/parts/<id>) gives only its id and its texts.
import i18n from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartId } from '../ids';
import { partNamespace, type HdlContext, type PartAttrEdit, type PartAttribute, type PartDefinition } from '../registry';
import { triggerRow } from './flipFlop';
import { isHdlSignalName, vPowerUpGuard } from './hdlText';
import {
  clockActs,
  configureMemPins,
  fitBits,
  getCounterMax,
  getMemConfig,
  getTrigger,
  memDefaults,
  memLayout,
  memPinKey,
  memPinKeys,
  memPinPoints,
  placeMemPins,
  SHIFT_REGISTER_MAX_LENGTH,
  type MemConfig,
} from './memory';
import { drawMemory } from './memoryDraw';
import { WIDTH_OPTIONS } from './widePin';

export type RegisterType = 'register' | 'counter' | 'shiftRegister';

const text = (id: string, key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(id as PartId)}:${key}`, params);

// ---- Simulation

const bitsBig = (b: SignalValue[]): number => b.reduce<number>((acc, v, i) => (v === 1 ? acc + 2 ** i : acc), 0);
const numBits = (n: number, w: number): SignalValue[] => {
  const m = 2 ** w;
  const v = ((n % m) + m) % m;
  return Array.from({ length: w }, (_, i) => (Math.floor(v / 2 ** i) % 2 === 1 ? 1 : 0));
};
const defined = (b: SignalValue[]): boolean => b.every((v) => v === 0 || v === 1);

/**
 * One evaluation of a register / counter / shift register: reads its inputs (bits LSB first, in memPinKeys order;
 * open bits x), updates its stored state and returns its outputs. Rules of Logisim 2.7.1 and evolution (std/memory):
 * - clear (reset 0) acts only at 1, at any time; enable / count / shift block only at 0
 * - register stores D as it is, x / E bits included (evolution; 2.7.1 skips an undefined D)
 * - counter (evolution's Counter.propagate): up/down pin (open = up), load before count (2.7.1 counts down on
 *   load + count); a D with any x / E bit reads as all ones, so loading it (also at the goal in load mode)
 *   stores the maximum; a value above the maximum is masked with it. Carry = value at the goal (max up, 0
 *   down). Only a pre-7a-3 project can hold an undefined value: counting from it gives E (evolution never
 *   gets there), the carry is E while it lasts
 * - shift register: stage values move as they are (x included); load needs 1, shift is on unless 0
 */
export function stepRegister(comp: CircuitComponentInstance, ins: SignalValue[][]): SignalValue[][] {
  const { width: w, length: len, parallel } = getMemConfig(comp);
  const trig = getTrigger(comp);
  const one = (i: number): SignalValue => ins[i]?.[0] ?? 'X';
  if (comp.type === 'register') {
    const acts = clockActs(comp, one(1), trig);
    let v = fitBits(comp.state.seqBits, w);
    if (one(2) === 1) v = fitBits(undefined, w);
    else if (acts && one(3) !== 0) v = fitBits(ins[0], w);
    comp.state.seqBits = v;
    return [v];
  }
  if (comp.type === 'counter') {
    const acts = clockActs(comp, one(1), trig);
    const max = getCounterMax(comp);
    const up = one(5) !== 0;
    const old = fitBits(comp.state.seqBits, w);
    let v = old;
    if (one(2) === 1) {
      comp.state.seqBits = fitBits(undefined, w);
      return [comp.state.seqBits, [0]];
    }
    const load = (): SignalValue[] => {
      const d = fitBits(ins[0], w);
      if (!defined(d)) return numBits(max, w);
      const n = bitsBig(d);
      return numBits(n > max ? (n & max) >>> 0 : n, w);
    };
    if (acts) {
      if (one(3) === 1) v = load();
      else if (!defined(old)) v = new Array<SignalValue>(w).fill('E');
      else if (one(4) !== 0) {
        const o = bitsBig(old);
        const step = (): SignalValue[] => numBits(up ? o + 1 : o - 1, w);
        if (o === (up ? max : 0)) {
          const goal = comp.state.counterGoal ?? 'wrap';
          v = goal === 'wrap' ? numBits(up ? 0 : max, w) : goal === 'stay' ? old : goal === 'load' ? load() : step();
        } else v = step();
      }
    }
    comp.state.seqBits = v;
    const carry: SignalValue = defined(v) ? (bitsBig(v) === (up ? max : 0) ? 1 : 0) : 'E';
    return [v, [carry]];
  }
  // shift register
  const acts = clockActs(comp, one(2), trig);
  let s = Array.from({ length: len }, (_, i) => fitBits(comp.state.shiftStages?.[i], w));
  if (one(3) === 1) s = s.map(() => fitBits(undefined, w));
  else if (acts) {
    if (parallel && one(4) === 1) s = s.map((_, i) => fitBits(ins[5 + i], w));
    else if (one(0) !== 0) s = [fitBits(ins[1], w), ...s.slice(0, len - 1)];
  }
  comp.state.shiftStages = s;
  return [s[len - 1], ...(parallel ? s : [])];
}

// ---- Settings: like Logisim the part keeps its location (register / counter: Q; shift register: the serial
// input); stage pins of a shorter shift register vanish and their wires stay as open ends

const snap10 = (v: number) => Math.round(v / 10) * 10;

function reconfigureMem(c: CircuitComponentInstance, patch: Partial<MemConfig>): PartAttrEdit {
  const key = c.type === 'shiftRegister' ? 'in' : 'q';
  const anchor = [...c.inputs, ...c.outputs].find((p) => memPinKey(c, p) === key);
  const next = configureMemPins(c, patch);
  const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
  const remap = new Map<string, string | null>();
  for (const p of [...c.inputs, ...c.outputs]) remap.set(`${snap10(p.x)},${snap10(p.y)}`, kept.has(p.id) ? p.id : null);
  return { comp: next, remap, keepPin: anchor?.id };
}

const stateEdit = (c: CircuitComponentInstance, patch: Partial<CircuitComponentInstance['state']>): PartAttrEdit => ({
  comp: { ...c, state: { ...c.state, ...patch } },
  stateOnly: true,
});

const memWidthRow: PartAttribute = {
  key: 'memWidth',
  kind: 'select',
  options: WIDTH_OPTIONS,
  get: (c) => getMemConfig(c).width,
  set: (c, v) => (getMemConfig(c).width === Number(v) ? null : reconfigureMem(c, { width: Number(v) })),
};

const counterMaxRow: PartAttribute = {
  key: 'counterMax',
  kind: 'hex',
  get: (c) => getCounterMax(c),
  set: (c, v) => {
    const n = Number(v) % 2 ** getMemConfig(c).width;
    return n === getCounterMax(c) ? null : stateEdit(c, { counterMax: n });
  },
};

type CounterGoal = 'wrap' | 'stay' | 'continue' | 'load';
const counterGoalRow: PartAttribute = {
  key: 'counterGoal',
  kind: 'select',
  options: (['wrap', 'stay', 'continue', 'load'] as const).map((value) => ({
    value,
    labelKey: `attributes.counterGoal.options.${value}`,
    titleKey: `attributes.counterGoal.options.${value}Title`,
  })),
  get: (c) => c.state.counterGoal ?? 'wrap',
  set: (c, v) => ((c.state.counterGoal ?? 'wrap') === v ? null : stateEdit(c, { counterGoal: v as CounterGoal })),
};

const shiftLengthRow: PartAttribute = {
  key: 'shiftLength',
  kind: 'select',
  options: Array.from({ length: SHIFT_REGISTER_MAX_LENGTH }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
  get: (c) => getMemConfig(c).length,
  set: (c, v) => (getMemConfig(c).length === Number(v) ? null : reconfigureMem(c, { length: Number(v) })),
};

const shiftParallelRow: PartAttribute = {
  key: 'shiftParallel',
  kind: 'buttons',
  options: [
    { value: 'on', labelKey: 'attributes.shiftParallel.options.on' },
    { value: 'off', labelKey: 'attributes.shiftParallel.options.off' },
  ],
  get: (c) => (getMemConfig(c).parallel ? 'on' : 'off'),
  set: (c, v) => ((getMemConfig(c).parallel ? 'on' : 'off') === v ? null : reconfigureMem(c, { parallel: v === 'on' })),
};

const ROWS: Record<RegisterType, PartAttribute[]> = {
  register: [memWidthRow, triggerRow],
  counter: [memWidthRow, counterMaxRow, counterGoalRow, triggerRow],
  shiftRegister: [memWidthRow, shiftLengthRow, shiftParallelRow, triggerRow],
};

// ---- Verilog / VHDL

/**
 * As the simulator: clear (0) acts at once while 1; the clock acts on its edge (falling: negedge) or, for a level
 * trigger, while high / low (a latch); enable / count / shift block only at 0, so open ones count as on; load needs 1.
 * Open data bits read 0 here (x in the simulator)
 */
function registerHdl(c: CircuitComponentInstance, ctx: HdlContext): void {
  const id = c.type;
  const v = ctx.lang === 'verilog';
  const { zero, one } = ctx;
  const { width: w, length: len, parallel } = getMemConfig(c);
  const keys = memPinKeys(id, len, parallel).inputs;
  const at = (k: string) => keys.indexOf(k);
  const trig = getTrigger(c);
  const level = trig === 'high' || trig === 'low';
  const reads: string[] = [];
  // 1-bit control: a constant, or a plain signal (edge lists and VHDL sensitivity lists need names)
  const ctl = (k: string, open: string): string => {
    const i = at(k);
    if (i < 0) return open;
    const e = ctx.input(i, false, open);
    if (e === one || e === zero) return e;
    const n = ctx.named(e, 1, k);
    reads.push(n);
    return n;
  };
  const data = (k: string): string => {
    const i = at(k);
    const pw = c.inputs[i]?.width ?? 1;
    const e = ctx.input(i);
    if (e === one || e === zero) return e;
    const n = ctx.named(e, pw, k);
    reads.push(n);
    return n;
  };
  const W = id === 'shiftRegister' ? w * len : w;
  const lit = (n: number, k: number) => ctx.concat(Array.from({ length: k }, (_, i) => ctx.bit(Math.floor(n / 2 ** i) % 2 === 1 ? one : zero)));
  const zeros = lit(0, W);
  // Conditions: 'true' / 'false' fold away
  const c1 = (x: string) => (x === one ? 'true' : x === zero ? 'false' : v ? x : `${x} = '1'`);
  // Enable-like pins: open ones are tied on above; a driven one acts at 1 (x / U never enable, as Verilog's if)
  const cnz = c1;
  const ind = (ls: string[]) => ls.map((l) => `  ${l}`);
  const ifs = (cond: string, then: string[], els: string[] = []): string[] => {
    if (cond === 'true') return then;
    if (cond === 'false') return els;
    // An else branch that is itself one if chain continues it (else if / elsif)
    const chained = els.length > 0 && els[0].startsWith('if ');
    if (v) {
      if (!els.length) return [`if (${cond}) begin`, ...ind(then), 'end'];
      return [`if (${cond}) begin`, ...ind(then), ...(chained ? [`end else ${els[0]}`, ...els.slice(1)] : ['end else begin', ...ind(els), 'end'])];
    }
    if (chained) return [`if ${cond} then`, ...ind(then), `els${els[0]}`, ...els.slice(1)];
    return [`if ${cond} then`, ...ind(then), ...(els.length ? ['else', ...ind(els)] : []), 'end if;'];
  };
  const r = ctx.reserve('q_reg', 'q_reg');
  const set = (rhs: string) => `${r} <= ${rhs};`;
  const clkOpen = !ctx.defined(at('clk'));
  const clk = clkOpen ? zero : ctl('clk', zero);
  const clr = ctl('clr', zero);
  const notes: string[] = [];

  // Next value when the clock acts (and the enable allows it)
  let act: string[] = [];
  const en = id === 'register' ? ctl('en', one) : one;
  if (id === 'register') {
    act = [set(data('d'))];
  } else if (id === 'counter') {
    // evolution's rules: load first, up unless U/D is 0; at the goal (max up, 0 down) wrap / stay / step on / load
    const max = getCounterMax(c);
    const mask = w >= 32 ? 0xffffffff : 2 ** w - 1;
    const MAX = lit(max, w);
    const ld = ctl('ld', zero);
    const ct = ctl('ct', one);
    const ud = ctl('ud', one);
    const goal = c.state.counterGoal ?? 'wrap';
    const needD = ld !== zero || goal === 'load';
    // An open (or width-mismatched) D reads x in the simulator, and a load of x stores the maximum
    const dOpen = needD && !ctx.defined(at('d'));
    if (dOpen) notes.push(text(id, 'hdl.counterOpenD'));
    const d = needD && !dOpen ? data('d') : zeros;
    const loadVal = (): string[] => {
      if (dOpen) return [set(MAX)];
      if (max === mask) return [set(d)];
      if (w === 1) return [set(zero)]; // max 0: every value above it masks to 0
      const gt = v ? `${d} > ${MAX}` : `unsigned(${d}) > unsigned'(${MAX})`;
      return ifs(gt, [set(v ? `${d} & ${MAX}` : `${d} and ${MAX}`)], [set(d)]);
    };
    const inc = w === 1 ? ctx.not(r) : v ? `${r} + 1'b1` : `std_logic_vector(unsigned(${r}) + 1)`;
    const dec = w === 1 ? ctx.not(r) : v ? `${r} - 1'b1` : `std_logic_vector(unsigned(${r}) - 1)`;
    const eq = (k: string) => (v ? `${r} == ${k}` : `${r} = ${k}`);
    const dir = (up: string[], down: string[]) => ifs(c1(ud), up, down);
    const atGoal = goal === 'wrap' ? dir([set(zeros)], [set(MAX)]) : goal === 'stay' ? [] : goal === 'load' ? loadVal() : dir([set(inc)], [set(dec)]);
    act = ifs(c1(ld), loadVal(), ifs(cnz(ct), dir(ifs(eq(MAX), atGoal, [set(inc)]), ifs(eq(zeros), atGoal, [set(dec)]))));
    // Carry: the value sits at the goal of the current direction; 0 while cleared
    const carry = ctx.output(1);
    if (carry) {
      const upC = v ? `(${r} == ${MAX})` : `${r} = ${MAX}`;
      const dnC = v ? `(${r} == ${zeros})` : `${r} = ${zeros}`;
      const sel = ud === one ? upC : ud === zero ? dnC : v ? `(${ud} ? ${upC} : ${dnC})` : `((${ud} = '1' and ${upC}) or (${ud} = '0' and ${dnC}))`;
      if (clr === one) ctx.assign(1, zero);
      else if (v) ctx.assign(1, clr === zero ? sel : `~${clr} & ${sel}`);
      else ctx.lines(`  ${carry} <= '1' when ${clr === zero ? sel : `${clr} = '0' and ${sel}`} else '0';`);
    }
  } else {
    // Shift register: stage i in bits i*w .. i*w+w-1, stage 0 takes the serial input, the last one is OUT
    const ld = parallel ? ctl('ld', zero) : zero;
    const sh = ctl('sh', one);
    const din = data('in');
    const lowStages = len === 1 ? '' : (len - 1) * w === 1 ? ctx.index(r, 0) : v ? `${r}[${(len - 1) * w - 1}:0]` : `${r}(${(len - 1) * w - 1} downto 0)`;
    const shifted = len === 1 ? din : v ? `{${lowStages}, ${din}}` : `${lowStages} & ${din}`;
    const shiftAct = ifs(cnz(sh), [set(shifted)]);
    if (ld !== zero) {
      const ds = Array.from({ length: len }, (_, i) => data(`d${i}`)).reverse();
      act = ifs(c1(ld), [set(len === 1 ? ds[0] : v ? `{${ds.join(', ')}}` : ds.join(' & '))], shiftAct);
    } else act = shiftAct;
  }

  // Stored value forced by a clear tied to 1: no storage at all
  const held = clr === one ? zeros : null;
  const state = held ?? r;
  if (held === null) {
    ctx.declareSignal(r, W, '0'.repeat(W));
    const acts = clkOpen ? 'false' : level ? c1(trig === 'high' ? clk : clk === one ? zero : clk === zero ? one : ctx.not(clk)) : null;
    const asyncs: [string, string][] = [];
    if (clr !== zero) asyncs.push([clr, zeros]);
    const actBody = ifs(cnz(en), act);
    if (acts === null && isHdlSignalName(clk)) {
      // Edge-triggered with asynchronous clear
      if (v) {
        const edges = [`${trig === 'falling' ? 'negedge' : 'posedge'} ${clk}`, ...asyncs.map(([s]) => `posedge ${s}`)];
        let chain = actBody;
        for (const [s, val] of [...asyncs].reverse()) chain = ifs(s, [set(val)], chain);
        ctx.lines(`  always @(${edges.join(' or ')}) begin`, ...ind(ind(vPowerUpGuard(edges.join(' or '), chain))), '  end');
      } else {
        const sens = [clk, ...asyncs.map(([s]) => s)].map((s) => s.replace(/\(.*$/, ''));
        const lines = [`  process (${[...new Set(sens)].join(', ')})`, '  begin'];
        const arms = asyncs.map(([s, val], i) => `    ${i ? 'elsif' : 'if'} ${s} = '1' then\n      ${set(val)}`);
        const edge = `${trig === 'falling' ? 'falling_edge' : 'rising_edge'}(${clk})`;
        lines.push(...arms.flatMap((a) => a.split('\n')), `    ${asyncs.length ? 'elsif' : 'if'} ${edge} then`, ...ind(ind(ind(actBody))), '    end if;', '  end process;');
        ctx.lines(...lines);
      }
    } else {
      // Level trigger (a latch), or a clock that never acts: only clear changes the value
      let chain = ifs(acts ?? 'false', actBody);
      for (const [s, val] of [...asyncs].reverse()) chain = ifs(c1(s), [set(val)], chain);
      const sens = [...new Set(reads.map((s) => s.replace(/[[(].*$/, '')))];
      if (chain.length === 0 || sens.length === 0) ctx.comment(text(id, clkOpen ? 'hdl.clockOpen' : 'hdl.neverChanges'));
      else if (v) ctx.lines('  always @(*) begin', ...ind(ind(chain)), '  end');
      else ctx.lines(`  process (${sens.join(', ')})`, '  begin', ...ind(ind(chain)), '  end process;');
    }
  }
  for (const n of notes) ctx.comment(n);

  // Outputs
  const stage = (i: number) => (W === 1 ? state : w === 1 ? ctx.index(state, i) : v ? `${state}[${i * w + w - 1}:${i * w}]` : `${state}(${i * w + w - 1} downto ${i * w})`);
  if (id === 'shiftRegister') {
    const sv = held !== null ? null : state;
    ctx.assign(0, sv === null ? lit(0, w) : stage(len - 1));
    if (parallel) for (let i = 0; i < len; i++) ctx.assign(1 + i, sv === null ? lit(0, w) : stage(i));
  } else ctx.assign(0, state);
}

// ---- The part

/** Report detail: width / stages and a level trigger (latches) change the count */
function groupDetail(c: CircuitComponentInstance): string {
  const id = c.type;
  const { width, length, parallel } = getMemConfig(c);
  const t = getTrigger(c);
  const parts = [text(id, 'analysis.bits', { n: width })];
  if (id === 'shiftRegister') parts.push(text(id, 'analysis.stages', { n: length }), text(id, parallel ? 'analysis.parallel' : 'analysis.serial'));
  if (t === 'high' || t === 'low') parts.push(text(id, 'analysis.latch'));
  else if (t === 'falling') parts.push(text(id, 'analysis.falling'));
  return parts.join(', ');
}

/** A register, counter or shift register: `id` is one of the three */
export function registerPartOf(id: PartId & RegisterType): PartDefinition {
  return {
    id,
    category: 'sequential',
    group: 'memory',
    ...memDefaults(id),
    create: (comp) => placeMemPins(configureMemPins(comp, {})),
    size: (comp) => {
      const l = memLayout(comp);
      return { width: l.width, height: l.height };
    },
    pinPoints: memPinPoints,
    attributes: ROWS[id],
    // Logisim-evolution Register / Counter DELAY 8, the shift register 4
    delay: () => (id === 'shiftRegister' ? 4 : 8),
    simulate: (comp, ctx) => {
      stepRegister(comp, comp.inputs.map((p, i) => ctx.readBits(i, p.width ?? 1))).forEach((bits, i) => ctx.setBitsOut(i, bits));
    },
    hdl: registerHdl,
    // Register / counter: Q; shift register: OUT (the first output)
    chrono: {
      rows: (c, name) => {
        const o = c.outputs[0];
        const w = o?.width ?? 1;
        const value = w > 1 ? (o?.bits ? [...o.bits] : Array<SignalValue>(w).fill('X')) : o?.value ?? 0;
        return [{ key: `${c.id}_q`, name: `${name} ${id === 'shiftRegister' ? 'OUT' : 'Q'}${w > 1 ? `[${w}]` : ''}`, kind: 'state', width: w, value }];
      },
    },
    analysis: {
      role: 'sequential',
      breaksPath: () => true,
      // Same scale (2:1 MUX 14; an edge-triggered master-slave D flip-flop 28, a transmission-gate D latch 14, as
      // the flip-flop parts count them). Register = D flip-flop + enable MUX per bit (latches when level-triggered);
      // counter = flip-flop + load MUX + up/down half adder + goal compare per bit + 20 control; shift register
      // stage = flip-flop + shift hold MUX, + load MUX when parallel
      transistors: (c) => {
        const { width: w, length: len, parallel } = getMemConfig(c);
        const t = getTrigger(c);
        const level = t === 'high' || t === 'low';
        if (c.type === 'register') return (level ? 28 : 42) * w;
        if (c.type === 'counter') return 82 * w + 20;
        return (parallel ? 56 : 42) * w * len;
      },
      groupName: (c) => `${c.type.toUpperCase()} (${groupDetail(c)})`,
    },
    test: { hasState: true },
    draw: (comp, ctx) => {
      const { width: w, length: len, parallel } = getMemConfig(comp);
      return drawMemory(comp, ctx, {
        layout: memLayout(comp),
        clockKeys: ['clk'],
        trigger: getTrigger(comp),
        decorate: ({ W, H, portLabel, textAt, hexOf }) => {
          if (id === 'shiftRegister') {
            const labels = [portLabel('sh', 'sh', true), portLabel('clr', '0', true), portLabel('ld', 'ld', true, 0, 6)];
            const st = comp.state.shiftStages;
            if (parallel && w <= 4) return { labels, inside: <g key="stages">{Array.from({ length: len }, (_, i) => textAt(20 + 10 * i, H / 2, hexOf(st?.[i], w), 7, `s${i}`))}</g> };
            return { labels, inside: <g key="dims">{textAt(W / 2 + 4, H / 2 - 5, 'Shift', 7, 'a')}{textAt(W / 2 + 4, H / 2 + 5, `${len}×${w}`, 7, 'b')}</g> };
          }
          const labels = [portLabel('d', 'D', false), portLabel('q', 'Q', false), portLabel('clr', '0', true)];
          // enable / count sit next to the clock mark: nudged up; up/down slides right of the load label
          if (id === 'register') labels.push(portLabel('en', 'en', true, 0, -2));
          else labels.push(portLabel('ld', 'ld', true), portLabel('ct', 'ct', true, 0, -2), portLabel('ud', 'ud', true, 0, 6), portLabel('carry', 'C', true));
          const s = hexOf(comp.state.seqBits, w);
          const inside =
            s.length <= 4 ? textAt(W / 2, H / 2, s, 8, 'v', true) : <g key="v">{textAt(W / 2, H / 2 - 5, s.slice(0, s.length - 4), 8, 'v1', true)}{textAt(W / 2, H / 2 + 5, s.slice(-4), 8, 'v2', true)}</g>;
          return { labels, inside };
        },
      });
    },
  };
}
