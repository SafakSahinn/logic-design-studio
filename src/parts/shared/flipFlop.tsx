// The four flip-flops (Memory: D, T, J-K, S-R) as registry parts (Aşama 7e-8). They share the pins and
// their layout, the trigger row, the simulation rules, the Verilog / VHDL block, the painter and the circuit report
// entry; each part module (src/parts/<id>) gives only its id and its texts.
import i18n, { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartId } from '../ids';
import { partNamespace, type HdlContext, type PartAttribute, type PartDefinition } from '../registry';
import { BIT_E, BIT_X, BIT_Z, readBit, type BitCode, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { isHdlSignalName, vPowerUpGuard } from './hdlText';
import en from './locales/memory.en.json';
import tr from './locales/memory.tr.json';
import {
  clockActs,
  configureMemPins,
  flipFlopDataKeys,
  getTrigger,
  LEVEL_TRIGGER_TYPES,
  memDefaults,
  memLayout,
  memPinKey,
  memPinKeys,
  memPinPoints,
  placeMemPins,
  type TriggerMode,
} from './memory';
import { drawMemory } from './memoryDraw';

export type FlipFlopType = 'flipFlopD' | 'flipFlopT' | 'flipFlopJK' | 'flipFlopSR';

/** Registers a memory part's texts: its own (meta) on top of the texts the memory parts share */
export function registerMemoryTexts(id: PartId, own: { en: Record<string, unknown>; tr: Record<string, unknown> }): void {
  registerNamespace(partNamespace(id), { en, tr });
  registerNamespace(partNamespace(id), own);
}

const text = (id: string, key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(id as PartId)}:${key}`, params);

const TRIGGERS: TriggerMode[] = ['rising', 'falling', 'high', 'low'];

/** The trigger row: level triggers only where the part supports them */
export const triggerRow: PartAttribute = {
  key: 'trigger',
  kind: 'select',
  options: (c) =>
    (LEVEL_TRIGGER_TYPES.has(c.type) ? TRIGGERS : TRIGGERS.slice(0, 2)).map((value) => ({
      value,
      labelKey: `attributes.trigger.options.${value}`,
      titleKey: `attributes.trigger.options.${value}Title`,
    })),
  get: (c) => getTrigger(c),
  set: (c, v) => (getTrigger(c) === v ? null : { comp: { ...c, state: { ...c.state, trigger: v as TriggerMode } }, stateOnly: true }),
};

/**
 * One evaluation: clear (reset 0) and preset (1) act only at 1, at any time,
 * clear first; the enable (kept for older files) blocks only at 0. Only a 0/1 next value is stored (J-K or
 * S-R inputs that are not 0/1, S = R = 1: no change). Inputs are in memPinKeys order (open bits x).
 */
function stepFlipFlop(comp: CircuitComponentInstance, ins: SignalValue[][]): SignalValue[][] {
  const one = (i: number): SignalValue => ins[i]?.[0] ?? 'X';
  const n = flipFlopDataKeys(comp.type).length;
  const acts = clockActs(comp, one(n), getTrigger(comp));
  let q: SignalValue = comp.state.q === 1 ? 1 : 0;
  if (one(n + 1) === 1) q = 0;
  else if (one(n + 2) === 1) q = 1;
  else if (acts && one(n + 3) !== 0) {
    const a = one(0);
    const b = one(1);
    let next: SignalValue = 'X';
    if (comp.type === 'flipFlopD') next = a;
    else if (comp.type === 'flipFlopT') next = a === 1 ? (q === 1 ? 0 : 1) : q;
    else if (a === 0 && b === 0) next = q;
    else if (a === 0 && b === 1) next = 0;
    else if (a === 1 && b === 0) next = 1;
    else if (a === 1 && b === 1 && comp.type === 'flipFlopJK') next = q === 1 ? 0 : 1;
    if (next === 0 || next === 1) q = next;
  }
  comp.state.q = q;
  comp.state.qBar = q === 1 ? 0 : 1;
  return [[q], [q === 1 ? 0 : 1]];
}

/** A state field as the kernel keeps it: a value's code (types.ts), -1 for none, -2 for anything else */
const stateCode = (x: unknown): number => (x === undefined ? -1 : x === 0 ? 0 : x === 1 ? 1 : x === 'X' ? BIT_X : x === 'Z' ? BIT_Z : x === 'E' ? BIT_E : -2);
const codeValue = (c: number): SignalValue => (c === 0 ? 0 : c === 1 ? 1 : c === BIT_Z ? 'Z' : c === BIT_E ? 'E' : 'X');

/**
 * stepFlipFlop on the compiled kernel: the same rules with the state (q, q', the last clock level) kept as codes;
 * writeState puts it back in the order stepFlipFlop writes it
 */
function compileFlipFlop(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const n = flipFlopDataKeys(comp.type).length;
  // (an input past the pins reads x; each pin is read at its own width, a flip-flop's are 1 bit)
  const net = (i: number) => (i < comp.inputs.length ? io.readAt(i, comp.inputs[i].width ?? 1) : -1);
  const read = (ni: number): BitCode => readBit(k, ni);
  for (let i = 0; i < comp.inputs.length; i++) if (net(i) === undefined) return undefined;
  const nA = net(0) ?? -1;
  const nB = net(1) ?? -1;
  const nClk = net(n) ?? -1;
  const nClr = net(n + 1) ?? -1;
  const nPre = net(n + 2) ?? -1;
  const nEn = net(n + 3) ?? -1;
  const mode = getTrigger(comp);
  const type = comp.type;
  const slotQ = io.outSlot.length > 0 ? io.outSlot[0] : -1;
  const slotQn = io.outSlot.length > 1 ? io.outSlot[1] : -1;
  let q = stateCode(comp.state.q);
  let qBar = stateCode(comp.state.qBar);
  let last = stateCode(comp.state.lastClk);
  let evaluated = false;
  return {
    eval(): boolean {
      evaluated = true;
      const clk = read(nClk);
      const prev = last === -1 ? clk : last;
      const acts = mode === 'falling' ? prev === 1 && clk === 0 : mode === 'high' ? clk === 1 : mode === 'low' ? clk === 0 : prev === 0 && clk === 1;
      let next: 0 | 1 = q === 1 ? 1 : 0;
      if (read(nClr) === 1) next = 0;
      else if (read(nPre) === 1) next = 1;
      else if (acts && read(nEn) !== 0) {
        const a = read(nA);
        const b = read(nB);
        let to: BitCode = BIT_X;
        if (type === 'flipFlopD') to = a;
        else if (type === 'flipFlopT') to = a === 1 ? (next === 1 ? 0 : 1) : next;
        else if (a === 0 && b === 0) to = next;
        else if (a === 0 && b === 1) to = 0;
        else if (a === 1 && b === 0) to = 1;
        else if (a === 1 && b === 1 && type === 'flipFlopJK') to = next === 1 ? 0 : 1;
        if (to === 0 || to === 1) next = to;
      }
      const nextBar = next === 1 ? 0 : 1;
      // (a new clock level alone is no change: evaluated again on the same inputs, the flip-flop keeps its outputs)
      const changed = q !== next || qBar !== nextBar;
      last = clk;
      q = next;
      qBar = nextBar;
      if (slotQ >= 0) k.out(slotQ, 1, next, 0, 0);
      if (slotQn >= 0) k.out(slotQn, 1, nextBar, 0, 0);
      return changed;
    },
    writeState(state) {
      if (!evaluated) return;
      state.lastClk = codeValue(last);
      state.q = codeValue(q);
      state.qBar = codeValue(qBar);
    },
  };
}

/**
 * Verilog / VHDL, as the simulator: clear (0) / preset (1) act at once while 1, clear first; the clock acts on its edge
 * (falling: negedge) or, for a level trigger, while high / low (a latch); the enable blocks only at 0, so an open one
 * counts as on. An open D / J / K / S / R is x in the simulator, which is never stored: such a flip-flop never loads.
 */
function flipFlopHdl(c: CircuitComponentInstance, ctx: HdlContext): void {
  const id = c.type;
  const v = ctx.lang === 'verilog';
  const { zero, one } = ctx;
  const keys = memPinKeys(id, 1, true).inputs;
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
    const e = ctx.input(at(k));
    if (e === one || e === zero) return e;
    const n = ctx.named(e, 1, k);
    reads.push(n);
    return n;
  };
  // Conditions: 'true' / 'false' fold away
  const c1 = (x: string) => (x === one ? 'true' : x === zero ? 'false' : v ? x : `${x} = '1'`);
  const cAnd = (a: string, b: string) => (a === 'false' || b === 'false' ? 'false' : a === 'true' ? b : b === 'true' ? a : v ? `(${a}) && (${b})` : `(${a}) and (${b})`);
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
  const pre = ctl('pre', zero);
  const notes: string[] = [];

  // Next value when the clock acts (and the enable allows it)
  let act: string[] = [];
  let en = ctl('en', one);
  const dataKeys = flipFlopDataKeys(id);
  const openData = dataKeys.filter((k) => id !== 'flipFlopT' && !ctx.defined(at(k)));
  if (openData.length) {
    // An undefined next value is never stored
    notes.push(text(id, 'hdl.openData', { pins: openData.map((k) => k.toUpperCase()).join(', ') }));
    en = zero;
  } else if (id === 'flipFlopD') act = [set(data('d'))];
  else if (id === 'flipFlopT') act = ifs(c1(ctl('t', zero)), [set(ctx.not(r))]);
  else {
    const [a, b] = dataKeys.map((k) => ctl(k, zero));
    const na = c1(a) === 'true' ? 'false' : c1(a) === 'false' ? 'true' : v ? `!${a}` : `${a} = '0'`;
    const nb = c1(b) === 'true' ? 'false' : c1(b) === 'false' ? 'true' : v ? `!${b}` : `${b} = '0'`;
    act = ifs(cAnd(c1(a), nb), [set(one)], ifs(cAnd(na, c1(b)), [set(zero)], id === 'flipFlopJK' ? ifs(cAnd(c1(a), c1(b)), [set(ctx.not(r))]) : []));
  }

  // Stored value forced by a clear / preset tied to 1: no storage at all
  const held = clr === one ? zero : pre === one ? (clr === zero ? one : ctx.not(clr)) : null;
  const state = held ?? r;
  if (held === null) {
    ctx.declareSignal(r, 1, '0');
    const acts = clkOpen ? 'false' : level ? c1(trig === 'high' ? clk : clk === one ? zero : clk === zero ? one : ctx.not(clk)) : null;
    const asyncs: [string, string][] = [];
    if (clr !== zero) asyncs.push([clr, zero]);
    if (pre !== zero) asyncs.push([pre, one]);
    const actBody = ifs(c1(en), act);
    if (acts === null && isHdlSignalName(clk)) {
      // Edge-triggered with asynchronous clear / preset
      if (v) {
        const edges = [`${trig === 'falling' ? 'negedge' : 'posedge'} ${clk}`, ...asyncs.map(([s]) => `posedge ${s}`)];
        let chain = actBody;
        for (const [s, val] of [...asyncs].reverse()) chain = ifs(s, [set(val)], chain);
        ctx.lines(`  always @(${edges.join(' or ')}) begin`, ...ind(ind(vPowerUpGuard(edges.join(' or '), chain))), '  end');
        if (asyncs.length === 2) notes.push(text(id, 'hdl.clearAndPreset'));
      } else {
        const sens = [clk, ...asyncs.map(([s]) => s)].map((s) => s.replace(/\(.*$/, ''));
        const lines = [`  process (${[...new Set(sens)].join(', ')})`, '  begin'];
        const arms = asyncs.map(([s, val], i) => `    ${i ? 'elsif' : 'if'} ${s} = '1' then\n      ${set(val)}`);
        const edge = `${trig === 'falling' ? 'falling_edge' : 'rising_edge'}(${clk})`;
        lines.push(...arms.flatMap((a) => a.split('\n')), `    ${asyncs.length ? 'elsif' : 'if'} ${edge} then`, ...ind(ind(ind(actBody))), '    end if;', '  end process;');
        ctx.lines(...lines);
      }
    } else {
      // Level trigger (a latch), or a clock that never acts: only clear / preset change the value
      let chain = ifs(acts ?? 'false', actBody);
      for (const [s, val] of [...asyncs].reverse()) chain = ifs(c1(s), [set(val)], chain);
      const sens = [...new Set(reads.map((s) => s.replace(/[[(].*$/, '')))];
      if (chain.length === 0 || sens.length === 0) ctx.comment(text(id, clkOpen ? 'hdl.clockOpen' : 'hdl.neverChanges'));
      else if (v) ctx.lines('  always @(*) begin', ...ind(ind(chain)), '  end');
      else ctx.lines(`  process (${sens.join(', ')})`, '  begin', ...ind(ind(chain)), '  end process;');
    }
  }
  for (const n of notes) ctx.comment(n);
  ctx.assign(0, state);
  ctx.assign(1, ctx.not(state));
}

/** A flip-flop: `id` is one of the four flip-flop types */
export function flipFlopPart(id: PartId & FlipFlopType): PartDefinition {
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
    attributes: [triggerRow],
    // memory delay
    delay: () => 5,
    kernel: { compile: compileFlipFlop },
    simulate: (comp, ctx) => {
      stepFlipFlop(comp, comp.inputs.map((p, i) => ctx.readBits(i, p.width ?? 1))).forEach((bits, i) => ctx.setBitsOut(i, bits));
    },
    hdl: flipFlopHdl,
    chrono: { rows: (c, name) => [{ key: `${c.id}_q`, name: `${name} Q`, kind: 'state', width: 1, value: c.outputs[0]?.value ?? 0 }] },
    analysis: {
      role: 'sequential',
      breaksPath: () => true,
      // Same scale (2:1 MUX 14): a transmission-gate D latch is 14, an edge-triggered master-slave D flip-flop 28
      // (asynchronous clear / preset included); T = D + XOR feedback + clock gating 40, J-K = D + J·Q' + K'·Q 42,
      // S-R edge = D + next-state logic 40, gated S-R latch (4 NAND) 16; a wired enable adds a hold MUX 14
      transistors: (c, { wired }) => {
        const t = getTrigger(c);
        const level = t === 'high' || t === 'low';
        const en = c.inputs.find((p) => memPinKey(c, p) === 'en');
        const enCost = en && wired.has(en.id) ? 14 : 0;
        if (c.type === 'flipFlopD') return (level ? 14 : 28) + enCost;
        if (c.type === 'flipFlopSR') return (level ? 16 : 40) + enCost;
        return (c.type === 'flipFlopT' ? 40 : 42) + enCost;
      },
      // Breakdown row: a level trigger (latch), a falling edge and a wired enable change the count
      groupName: (c, { wired }) => {
        const t = getTrigger(c);
        const en = c.inputs.find((p) => memPinKey(c, p) === 'en');
        const parts: string[] = [];
        if (t === 'high' || t === 'low') parts.push(text(id, 'analysis.latch'));
        else if (t === 'falling') parts.push(text(id, 'analysis.falling'));
        if (en && wired.has(en.id)) parts.push(text(id, 'analysis.enable'));
        const name = c.type.toUpperCase();
        return parts.length ? `${name} (${parts.join(', ')})` : name;
      },
    },
    test: { hasState: true },
    resetState: (comp) => {
      comp.state.q = 0;
      comp.state.qBar = 1;
    },
    draw: (comp, ctx) =>
      drawMemory(comp, ctx, {
        layout: memLayout(comp),
        clockKeys: ['clk'],
        trigger: getTrigger(comp),
        decorate: ({ W, H, portLabel, textAt }) => {
          const [a, b] = flipFlopDataKeys(comp.type);
          const labels = [portLabel(a, a.toUpperCase(), false)];
          if (b) labels.push(portLabel(b, b.toUpperCase(), false));
          labels.push(portLabel('q', 'Q', false), portLabel('clr', '0', true), portLabel('pre', '1', true), portLabel('en', 'en', true));
          const q = comp.state.q === 1 ? 1 : 0;
          return {
            labels,
            inside: (
              <g key="state">
                <circle cx={W / 2} cy={H / 2} r={6.5} fill={q ? '#16a34a' : ctx.cadTheme === 'dark' ? '#334155' : '#1e3a5f'} />
                {textAt(W / 2, H / 2, String(q), 8, 'sv', true)}
              </g>
            ),
          };
        },
      }),
  };
}
