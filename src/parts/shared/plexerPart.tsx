// The four parametric plexers as registry parts (Aşama 7e-6): MUX, DEMUX, decoder and priority encoder share their
// settings rows, pin layout and painter; each part module (src/parts/<id>) only adds its own texts.
import i18n, { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { BIT_E, readBit, readInput, widthMask, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import { bitsToNumber, numberToBits, type SignalValue } from '../../types/logic';
import type { PartId } from '../ids';
import { partNamespace, type DrawContext, type HdlContext, type PartAttrEdit, type PartAttribute, type PartAttrOption, type PartDefinition, type SimContext } from '../registry';
import en from './locales/plexer.en.json';
import tr from './locales/plexer.tr.json';
import { WIDTH_OPTIONS } from './widePin';
import {
  configurePlexer,
  getPlexerConfig,
  placePlexerPins,
  PLEXER_MAX_SELECT,
  plexerFloats,
  plexerLayout,
  plexerPinKey,
  plexerPinPoints,
  type PlexerConfig,
  type PlexerType,
} from './plexer';

/** Registers a plexer's texts: its own (meta, row texts it changes) on top of the texts all plexers share */
export function registerPlexerTexts(id: PartId, own: { en: Record<string, unknown>; tr: Record<string, unknown> }): void {
  registerNamespace(partNamespace(id), { en, tr });
  registerNamespace(partNamespace(id), own);
}

const text = (id: PartId, key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(id)}:${key}`, params);

// ---- Settings rows: the part grows around its anchor pin (MUX output, DEMUX data input, decoder select,
// priority encoder code output), which stays where it was

const ANCHOR: Record<PlexerType, string> = { multiplexer: 'out', demultiplexer: 'in', decoder: 'sel', priorityEncoder: 'out' };
const snap10 = (v: number) => Math.round(v / 10) * 10;

function reconfigure(c: CircuitComponentInstance, patch: Partial<PlexerConfig>, state?: Partial<CircuitComponentInstance['state']>): PartAttrEdit {
  const key = ANCHOR[c.type as PlexerType];
  const anchor = [...c.inputs, ...c.outputs].find((p) => plexerPinKey(c, p) === key);
  const next = configurePlexer(state ? { ...c, state: { ...c.state, ...state } } : c, patch);
  // Pins keep their ids; a pin that is gone (fewer inputs, enable off) is named null so its wires stay as
  // open ends, or are dropped where another pin now sits (they would short that pin to the old net)
  const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
  const remap = new Map<string, string | null>();
  for (const p of [...c.inputs, ...c.outputs]) remap.set(`${snap10(p.x)},${snap10(p.y)}`, kept.has(p.id) ? p.id : null);
  return { comp: next, remap, keepPin: anchor?.id };
}

const floatOptions: PartAttrOption[] = [
  { value: '0', label: '0', titleKey: 'attributes.float.zeroTitle' },
  { value: 'Z', labelKey: 'attributes.float.z', titleKey: 'attributes.float.zTitle' },
];

function plexerRows(id: PartId, type: PlexerType): PartAttribute[] {
  const select: PartAttribute = {
    key: 'plexSelect',
    kind: 'select',
    options: () =>
      Array.from({ length: PLEXER_MAX_SELECT }, (_, i) => ({
        value: i + 1,
        label: text(id, 'attributes.plexSelect.option', { bits: i + 1, n: 2 ** (i + 1) }),
      })),
    get: (c) => getPlexerConfig(c).select,
    set: (c, v) => (getPlexerConfig(c).select === Number(v) ? null : reconfigure(c, { select: Number(v) })),
  };
  const width: PartAttribute = {
    key: 'plexWidth',
    kind: 'select',
    options: WIDTH_OPTIONS,
    get: (c) => getPlexerConfig(c).width,
    set: (c, v) => (getPlexerConfig(c).width === Number(v) ? null : reconfigure(c, { width: Number(v) })),
  };
  const enable: PartAttribute = {
    key: 'plexEnable',
    kind: 'buttons',
    options: [
      { value: 'yes', labelKey: 'attributes.plexEnable.yes', titleKey: 'attributes.plexEnable.yesTitle' },
      { value: 'no', labelKey: 'attributes.plexEnable.no', titleKey: 'attributes.plexEnable.noTitle' },
    ],
    get: (c) => (getPlexerConfig(c).enable ? 'yes' : 'no'),
    set: (c, v) => ((getPlexerConfig(c).enable ? 'yes' : 'no') === v ? null : reconfigure(c, { enable: v === 'yes' })),
  };
  const disabled: PartAttribute = {
    key: 'plexDisabled',
    kind: 'buttons',
    options: floatOptions,
    get: (c) => c.state.plexDisabled ?? '0',
    set: (c, v) => ((c.state.plexDisabled ?? '0') === v ? null : { comp: { ...c, state: { ...c.state, plexDisabled: v as '0' | 'Z' } }, stateOnly: true }),
  };
  const tristate: PartAttribute = {
    key: 'plexTristate',
    kind: 'buttons',
    options: floatOptions,
    get: (c) => (c.state.plexTristate ? 'Z' : '0'),
    set: (c, v) => ((c.state.plexTristate ? 'Z' : '0') === v ? null : { comp: { ...c, state: { ...c.state, plexTristate: v === 'Z' } }, stateOnly: true }),
  };
  const selectLoc: PartAttribute = {
    key: 'selectLoc',
    kind: 'buttons',
    options: [
      { value: 'bl', labelKey: 'attributes.selectLoc.bl' },
      { value: 'tr', labelKey: 'attributes.selectLoc.tr' },
    ],
    get: (c) => c.state.selectLoc ?? 'bl',
    set: (c, v) => ((c.state.selectLoc ?? 'bl') === v ? null : reconfigure(c, {}, { selectLoc: v as 'bl' | 'tr' })),
  };
  if (type === 'multiplexer') return [select, width, enable, disabled, selectLoc];
  if (type === 'demultiplexer') return [select, width, enable, disabled, tristate, selectLoc];
  if (type === 'decoder') return [select, enable, disabled, tristate, selectLoc];
  return [select, disabled];
}

// ---- Simulation

/**
 * Multiplexer / Demultiplexer / Decoder: enable 0 gives the 'disabled' value (0 or
 * x) on every output, an E enable (when wired) E; otherwise a fully defined select picks the input (MUX) or the output
 * that gets the data / 1 (DEMUX / decoder; the others are 0, or x when three-state), a select with an E bit gives E and
 * any other undefined select x
 */
function simulateSelector(comp: CircuitComponentInstance, ctx: SimContext): void {
  const { select: s, width: w, enable } = getPlexerConfig(comp);
  const n = 1 << s;
  const isMux = comp.type === 'multiplexer';
  const selIdx = isMux ? n : comp.type === 'demultiplexer' ? 1 : 0;
  const enPin = enable ? comp.inputs[selIdx + 1] : undefined;
  const fill = (v: SignalValue): SignalValue[] => new Array<SignalValue>(w).fill(v);
  const en = enPin ? ctx.readBits(selIdx + 1, 1)[0] : 1;
  let blocked: SignalValue[] | null = null;
  if (en === 0) blocked = fill(comp.state.plexDisabled === 'Z' ? 'X' : 0);
  else if (en === 'E' && enPin && ctx.isConnected(enPin.id)) blocked = fill('E');
  const selBits = ctx.readBits(selIdx, s);
  const sel = bitsToNumber(selBits);
  const bad: SignalValue[] | null = blocked ?? (sel === undefined ? fill(selBits.includes('E') ? 'E' : 'X') : null);
  if (isMux) {
    ctx.setBitsOut(0, bad ?? ctx.readBits(sel!, w));
    return;
  }
  const others = bad ?? fill(comp.state.plexTristate ? 'X' : 0);
  const hit = bad ? -1 : sel!;
  const data: SignalValue[] = comp.type === 'decoder' ? [1] : ctx.readBits(0, w);
  for (let i = 0; i < n; i++) ctx.setBitsOut(i, i === hit ? data : others);
}

/**
 * Priority encoder: enabled unless EN_IN is 0; the highest input at 1 gives its number, GS 1 and EN_OUT 0; with
 * none the code is x (disabled: the 'disabled' value), GS 0 and EN_OUT = enabled
 */
function simulatePriority(comp: CircuitComponentInstance, ctx: SimContext): void {
  const { select: s } = getPlexerConfig(comp);
  const n = 1 << s;
  const enabled = ctx.readBits(n, 1)[0] !== 0;
  let hi = -1;
  if (enabled) {
    for (let i = n - 1; i >= 0; i--) {
      if (ctx.readBits(i, 1)[0] === 1) {
        hi = i;
        break;
      }
    }
  }
  const none: SignalValue = enabled ? 'X' : comp.state.plexDisabled === 'Z' ? 'X' : 0;
  ctx.setBitsOut(0, hi < 0 ? new Array<SignalValue>(s).fill(none) : numberToBits(hi, s));
  ctx.setOut(1, hi < 0 && enabled ? 1 : 0);
  ctx.setOut(2, hi < 0 ? 0 : 1);
}

// ---- On the compiled kernel (v2.0 A-1c): the same rules on bit planes

/**
 * simulateSelector on the kernel. An input reads as readBits reads it (a floating bit reads x); an x enable counts as
 * enabled, an E one blocks with E only when wired. A select bit read at a width its net does not have keeps the part
 * out of the kernel (as the engine reads the pin's summary value there)
 */
function compileSelector(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const { select: s, width: w, enable } = getPlexerConfig(comp);
  const n = 1 << s;
  const type = comp.type;
  const isMux = type === 'multiplexer';
  const selIdx = isMux ? n : type === 'demultiplexer' ? 1 : 0;
  const mask = widthMask(w);
  const selMask = widthMask(s);
  const selNet = io.readAt(selIdx, s);
  const enNet = enable ? io.readAt(selIdx + 1, 1) : -1;
  const enWired = enable && !!io.connected[selIdx + 1];
  if (selNet === undefined || enNet === undefined) return undefined;
  // MUX: the data inputs; DEMUX: the data input
  const dataNets: number[] = [];
  if (isMux) {
    for (let i = 0; i < n; i++) {
      const ni = io.readAt(i, w);
      if (ni === undefined) return undefined;
      dataNets.push(ni);
    }
  } else if (type === 'demultiplexer') {
    const ni = io.readAt(0, w);
    if (ni === undefined) return undefined;
    dataNets.push(ni);
  }
  const zDisabled = comp.state.plexDisabled === 'Z';
  const tristate = !!comp.state.plexTristate;
  const slots = io.outSlot;
  const buf = new Int32Array(3);
  // The value the outputs take when blocked or not selected: 0 (d set, v clear), x (nothing set), E (e set)
  const KIND_0 = 0;
  const KIND_X = 1;
  const KIND_E = 2;
  const fillOut = (slot: number, kind: number) => {
    if (kind === KIND_0) k.out(slot, mask, 0, 0, 0);
    else if (kind === KIND_E) k.out(slot, 0, 0, 0, mask);
    else k.out(slot, 0, 0, 0, 0);
  };
  // DEMUX / decoder: what the last evaluation drove (-1 before the first: every output is driven then). Nothing else
  // drives a part's outputs, and a restart compiles the part again
  let lastOthers = -1;
  let lastHit = -1;
  return {
    eval(): boolean {
      // Blocked by the enable, or a select that is not fully defined: every output takes one value
      let bad = -1;
      if (enable) {
        const en = readBit(k, enNet);
        if (en === 0) bad = zDisabled ? KIND_X : KIND_0;
        else if (en === BIT_E && enWired) bad = KIND_E;
      }
      let sel = 0;
      if (bad < 0) {
        readInput(k, selNet, selMask, buf);
        if (buf[0] !== selMask) bad = buf[2] !== 0 ? KIND_E : KIND_X;
        else sel = buf[1] >>> 0;
      }
      if (isMux) {
        if (bad >= 0) fillOut(slots[0], bad);
        else {
          readInput(k, dataNets[sel], mask, buf);
          k.out(slots[0], buf[0], buf[1], 0, buf[2]);
        }
        return false;
      }
      const others = bad >= 0 ? bad : tristate ? KIND_X : KIND_0;
      const hit = bad >= 0 ? -1 : sel;
      let dd = 1;
      let dv = 1;
      let de = 0;
      if (hit >= 0 && type === 'demultiplexer') {
        readInput(k, dataNets[0], mask, buf);
        dd = buf[0];
        dv = buf[1];
        de = buf[2];
      }
      if (others === lastOthers) {
        // The other outputs hold `others` from the last evaluation: only the one hit then and the one hit now change
        if (lastHit >= 0 && lastHit !== hit) fillOut(slots[lastHit], others);
        if (hit >= 0) k.out(slots[hit], dd, dv, 0, de);
      } else
        for (let i = 0; i < n; i++) {
          if (i === hit) k.out(slots[i], dd, dv, 0, de);
          else fillOut(slots[i], others);
        }
      lastOthers = others;
      lastHit = hit;
      return false;
    },
  };
}

/** simulatePriority on the kernel: the enable is off only at 0, an input counts only at 1 */
function compilePriority(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const { select: s } = getPlexerConfig(comp);
  const n = 1 << s;
  const inNets: number[] = [];
  for (let i = 0; i <= n; i++) {
    const ni = io.readAt(i, 1);
    if (ni === undefined) return undefined;
    inNets.push(ni);
  }
  const mask = widthMask(s);
  // With no input at 1: the code is x, or 0 while disabled with the 'disabled' value 0
  const zeroDisabled = comp.state.plexDisabled !== 'Z';
  const [codeSlot, eoSlot, gsSlot] = io.outSlot;
  return {
    eval(): boolean {
      const enabled = readBit(k, inNets[n]) !== 0;
      let hi = -1;
      if (enabled) {
        for (let i = n - 1; i >= 0; i--) {
          if (readBit(k, inNets[i]) === 1) {
            hi = i;
            break;
          }
        }
      }
      if (hi >= 0) k.out(codeSlot, mask, hi, 0, 0);
      else if (!enabled && zeroDisabled) k.out(codeSlot, mask, 0, 0, 0);
      else k.out(codeSlot, 0, 0, 0, 0);
      k.out(eoSlot, 1, hi < 0 && enabled ? 1 : 0, 0, 0);
      k.out(gsSlot, 1, hi < 0 ? 0 : 1, 0, 0);
      return false;
    },
  };
}

// ---- HDL

// Parenthesise anything that is not a plain identifier / literal / index (the HDL generator's wrap())
const wrap = (e: string) => (/^[A-Za-z0-9_'\\[\]().]+$/.test(e) && !/\s/.test(e) ? e : `(${e})`);
const vhdlIs = (x: string, level: '0' | '1') => (x === "'0'" ? (level === '0' ? 'true' : 'false') : x === "'1'" ? (level === '1' ? 'true' : 'false') : `${x} = '${level}'`);
const literal = (ctx: HdlContext, value: number, width: number) =>
  ctx.concat(numberToBits(value, width).map((b) => ctx.bit(b === 1 ? ctx.one : ctx.zero)));

/**
 * As in the simulator: enable 0 gives the disabled value (0, or Z for a floating one), otherwise the select picks the
 * input (MUX) / the output that gets the data or 1 (the others 0, or Z when three-state). An open enable counts as
 * enabled; an open select reads 0 here (x in the simulator)
 */
function selectorHdl(comp: CircuitComponentInstance, ctx: HdlContext): void {
  const { select: s, width: w, enable } = getPlexerConfig(comp);
  const n = 1 << s;
  const verilog = ctx.lang === 'verilog';
  const isMux = comp.type === 'multiplexer';
  const dw = comp.type === 'decoder' ? 1 : w;
  const selIdx = isMux ? n : comp.type === 'demultiplexer' ? 1 : 0;
  const zeroOf = (k: number) => literal(ctx, 0, k);
  const selExpr = ctx.input(selIdx);
  const sel = verilog ? selExpr : ctx.named(selExpr, s, 'sel');
  const en = enable ? ctx.input(selIdx + 1, true, ctx.one) : null;
  const dis = comp.state.plexDisabled === 'Z' ? ctx.highZ(dw) : zeroOf(dw);
  const selIs = (k: number) => (verilog ? (s === 1 ? (k ? wrap(sel) : `~${wrap(sel)}`) : `(${sel} == ${literal(ctx, k, s)})`) : `${sel} = ${literal(ctx, k, s)}`);
  // Verilog nested conditionals / VHDL when-else chain over the conditions, the last value as default
  const chain = (index: number, arms: Array<[string, string]>, last: string) => {
    if (verilog) ctx.assign(index, arms.reduceRight((acc, [cond, v]) => `${cond} ? ${wrap(v)} : ${wrap(acc)}`, last));
    else ctx.lines(`  ${ctx.output(index)} <= ${arms.map(([cond, v]) => `${v} when ${cond} else `).join('')}${last};`);
  };
  const enArm = (): Array<[string, string]> => (en === null ? [] : [[verilog ? `(${en} == 1'b0)` : vhdlIs(en, '0'), dis]]);
  if (isMux) {
    const arms: Array<[string, string]> = [...enArm()];
    for (let k = 0; k < n - 1; k++) arms.push([selIs(k), ctx.input(k)]);
    chain(0, arms, ctx.input(n - 1));
    return;
  }
  const data = comp.type === 'decoder' ? ctx.one : ctx.input(0);
  const others = comp.state.plexTristate ? ctx.highZ(dw) : zeroOf(dw);
  for (let k = 0; k < n; k++) {
    if (!ctx.output(k)) continue;
    chain(k, [...enArm(), [selIs(k), data]], others);
  }
}

/**
 * Enabled unless EN_IN is 0 (open = enabled); only inputs at 1 count, so open ones read 0. With no input at 1 the code
 * is x in the simulator, 0 here
 */
function priorityHdl(id: PartId, comp: CircuitComponentInstance, ctx: HdlContext): void {
  const { select: s } = getPlexerConfig(comp);
  const n = 1 << s;
  const verilog = ctx.lang === 'verilog';
  const ins = Array.from({ length: n }, (_, i) => ctx.input(i, true));
  const en = ctx.input(n, true, ctx.one);
  const lit = (k: number) => literal(ctx, k, s);
  const dis = comp.state.plexDisabled === 'Z' ? ctx.highZ(s) : lit(0);
  const any = ctx.or(ins);
  if (ctx.output(0)) {
    ctx.comment(text(id, 'hdl.noneCode'));
    if (verilog) {
      let e = lit(0);
      for (let k = 0; k < n; k++) e = `${wrap(ins[k])} ? ${lit(k)} : ${wrap(e)}`;
      ctx.assign(0, `(${en} == 1'b0) ? ${wrap(dis)} : ${wrap(e)}`);
    } else {
      const arms = [`${dis} when ${vhdlIs(en, '0')} else `];
      for (let k = n - 1; k >= 0; k--) arms.push(`${lit(k)} when ${vhdlIs(ins[k], '1')} else `);
      ctx.lines(`  ${ctx.output(0)} <= ${arms.join('')}${lit(0)};`);
    }
  }
  ctx.assign(1, ctx.and([en, ctx.not(any)])); // EN_OUT
  ctx.assign(2, ctx.and([en, any])); // GS
}

// ---- Boolean formulas

const term = (e: string) => (e.includes('+') || e.includes('⊕') ? `(${e})` : e);

/** Only 1-bit select and data reach here (wider pins hide the cone). Floating outputs have no formula */
function selectorExpr(comp: CircuitComponentInstance, pinIndex: number | undefined, inputs: string[], traced: (string | null)[]): string | null {
  const { enable } = getPlexerConfig(comp);
  const selIdx = comp.type === 'multiplexer' ? 2 : comp.type === 'demultiplexer' ? 1 : 0;
  if ((enable && comp.state.plexDisabled === 'Z') || (comp.type !== 'multiplexer' && comp.state.plexTristate)) return null;
  const sel = inputs[selIdx];
  const nsel = /^[A-Za-z0-9_]+$/.test(sel) ? `${sel}'` : `(${sel})'`;
  let core: string;
  if (comp.type === 'multiplexer') core = `(${nsel}·${term(inputs[0])} + ${term(sel)}·${term(inputs[1])})`;
  else {
    const lit = pinIndex === 1 ? term(sel) : nsel;
    core = comp.type === 'decoder' ? lit : `(${term(inputs[0])} · ${lit})`;
  }
  // An open enable counts as enabled, like the simulator
  const en = enable && traced[selIdx + 1] !== null ? inputs[selIdx + 1] : null;
  return en ? `(${term(en)} · ${core})` : core;
}

/** GS = some input is 1, EO = enabled and none is; the code output itself is x when no input is 1 */
function priorityExpr(comp: CircuitComponentInstance, pinIndex: number | undefined, inputs: string[], traced: (string | null)[]): string | null {
  const n = comp.inputs.length - 1;
  if (pinIndex === 0) return null;
  const any = `(${inputs.slice(0, n).join(' + ')})`;
  const en = traced[n] !== null ? inputs[n] : null;
  const enT = en && (en.includes('+') || en.includes('⊕')) ? `(${en})` : en;
  return pinIndex === 2 ? (en ? `(${enT} · ${any})` : any) : en ? `(${enT} · ${any}')` : `${any}'`;
}

// ---- Painter

/**
 * Plexer painters: a trapezoid narrowing towards the MUX output (towards the DEMUX / decoder input), the name
 * inside, a grey "0" next to pin 0 and a grey dot just inside the select pin; the priority encoder is a box
 */
function drawPlexer(comp: CircuitComponentInstance, ctx: DrawContext) {
  const { cadTheme, strokeColor, strokeWidth, fillColor, gateTextClass } = ctx;
  const l = plexerLayout(comp);
  const W = l.width;
  const H = l.height;
  const { select } = getPlexerConfig(comp);
  const grey = cadTheme === 'dark' ? '#94a3b8' : '#64748b';
  const pinOf = (key: string) => comp.inputs.concat(comp.outputs).find((p) => plexerPinKey(comp, p) === key);
  const lead = (key: string, x: number, y0: number, y1: number) => {
    const p = pinOf(key);
    if (!p) return null;
    return <line key={key} x1={x} y1={y0} x2={x} y2={y1} stroke={strokeColor} strokeWidth={(p.width ?? 1) > 1 ? 4 : 1.8} />;
  };
  if (comp.type === 'priorityEncoder') {
    const pe = l.pins;
    return (
      <g>
        <rect x={0} y={0} width={W} height={H} rx={2} fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} />
        <text x={W / 2} y={H / 2 + 3} textAnchor="middle" fontSize={9} fontWeight="bold" fontFamily="monospace" className={`${gateTextClass} select-none`}>
          Pri
        </text>
        <text x={3} y={pe.in0.y + 3} fontSize={6.5} fontFamily="monospace" fill={grey} className="select-none">0</text>
        <text x={pe.en.x} y={pe.en.y === 0 ? 9 : H - 3} textAnchor="middle" fontSize={6} fontFamily="monospace" fill={grey} className="select-none">EI</text>
        <text x={pe.eo.x} y={pe.eo.y === 0 ? 9 : H - 3} textAnchor="middle" fontSize={6} fontFamily="monospace" fill={grey} className="select-none">EO</text>
        <text x={W - 3} y={pe.gs.y + 2.5} textAnchor="end" fontSize={6} fontFamily="monospace" fill={grey} className="select-none">GS</text>
      </g>
    );
  }
  const sl = select === 1 ? 10 : 20;
  const isMux = comp.type === 'multiplexer';
  // y of the top / bottom edge at x (the slanted sides)
  const topY = (x: number) => (isMux ? (sl * x) / W : sl * (1 - x / W));
  const botY = (x: number) => H - topY(x);
  const points = isMux ? `0,0 ${W},${sl} ${W},${H - sl} 0,${H}` : `0,${sl} ${W},0 ${W},${H} 0,${H - sl}`;
  const atTop = l.pins.sel.y === 0;
  const edgeLead = (key: string) => {
    const at = l.pins[key];
    return at ? lead(key, at.x, atTop ? 0 : H, atTop ? topY(at.x) : botY(at.x)) : null;
  };
  const selAt = l.pins.sel;
  const dotY = atTop ? topY(selAt.x) + 4.5 : botY(selAt.x) - 4.5;
  const first = isMux ? l.pins.in0 : l.pins.out0;
  const name = isMux ? 'MUX' : comp.type === 'demultiplexer' ? 'DMX' : 'DEC';
  return (
    <g>
      <polygon points={points} fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} strokeLinejoin="round" />
      {edgeLead('sel')}
      {edgeLead('en')}
      <circle cx={selAt.x} cy={dotY} r={2.2} fill={grey} opacity={0.6} />
      <text x={isMux ? 3 : W - 3} y={first.y + 3} textAnchor={isMux ? 'start' : 'end'} fontSize={6.5} fontFamily="monospace" fill={grey} className="select-none">
        0
      </text>
      <text x={W / 2} y={H / 2 + 3} textAnchor="middle" fontSize={W < 50 ? 8 : 9} fontWeight="bold" fontFamily="monospace" className={`${gateTextClass} select-none`}>
        {name}
      </text>
    </g>
  );
}

// ---- The part

/** Default pins of a plexer (1 select bit, priority encoder 3), facing east */
const DEFAULT_PINS: Record<PlexerType, Pick<PartDefinition, 'width' | 'height' | 'inputs' | 'outputs'>> = {
  multiplexer: {
    width: 60,
    height: 60,
    inputs: [
      { id: 'in0', name: '0', type: 'input', relX: 0, relY: 20 },
      { id: 'in1', name: '1', type: 'input', relX: 0, relY: 40 },
      { id: 'sel', name: 'S', type: 'input', relX: 30, relY: 60 },
    ],
    outputs: [{ id: 'out', name: 'Y', type: 'output', relX: 60, relY: 30 }],
  },
  demultiplexer: {
    width: 60,
    height: 60,
    inputs: [
      { id: 'in', name: 'D', type: 'input', relX: 0, relY: 30 },
      { id: 'sel', name: 'S', type: 'input', relX: 30, relY: 60 },
    ],
    outputs: [
      { id: 'out0', name: '0', type: 'output', relX: 60, relY: 20 },
      { id: 'out1', name: '1', type: 'output', relX: 60, relY: 40 },
    ],
  },
  decoder: {
    width: 40,
    height: 60,
    inputs: [
      { id: 'sel', name: 'S', type: 'input', relX: 20, relY: 60 },
      { id: 'en', name: 'EN', type: 'input', relX: 10, relY: 60 },
    ],
    outputs: [
      { id: 'out0', name: '0', type: 'output', relX: 40, relY: 20 },
      { id: 'out1', name: '1', type: 'output', relX: 40, relY: 40 },
    ],
  },
  priorityEncoder: {
    width: 60,
    height: 180,
    inputs: [{ id: 'in0', name: '0', type: 'input', relX: 0, relY: 20 }],
    outputs: [{ id: 'out', name: 'Y', type: 'output', relX: 60, relY: 90 }],
  },
};

/** A plexer part: `id` is one of the four plexer types */
export function plexerPart(id: PartId & PlexerType): PartDefinition {
  const isPriority = id === 'priorityEncoder';
  // Transistor count on the same scale as the fixed parts of the report (2:1 MUX 14, 4:1 34, 1:4 DEMUX 28, 3:8
  // decoder 52, 4:2 priority encoder 48), per data bit for MUX / DEMUX
  const transistors = (c: CircuitComponentInstance) => {
    const { select, width } = getPlexerConfig(c);
    const k = 1 << select;
    if (id === 'multiplexer') return width * (10 * k - 6);
    if (id === 'demultiplexer') return width * (8 * k - 4);
    if (id === 'decoder') return 7 * k - 4;
    return 12 * k;
  };
  return {
    id,
    category: 'combinational',
    group: 'plexers',
    ...DEFAULT_PINS[id],
    // A new plexer takes the defaults: 1 select bit (priority encoder 3), MUX / DEMUX without enable
    create: (comp) => placePlexerPins(configurePlexer(comp, { select: isPriority ? 3 : 1, width: 1, enable: id === 'decoder' })),
    size: (comp) => {
      const l = plexerLayout(comp);
      return { width: l.width, height: l.height };
    },
    pinPoints: plexerPinPoints,
    attributes: plexerRows(id, id),
    pure: true,
    simulate: isPriority ? simulatePriority : simulateSelector,
    kernel: { compile: isPriority ? compilePriority : compileSelector },
    // plexer delay
    delay: () => 3,
    hdl: isPriority ? (c, ctx) => priorityHdl(id, c, ctx) : selectorHdl,
    hdlIo: { canFloat: plexerFloats },
    boolean: { expr: isPriority ? priorityExpr : selectorExpr },
    analysis: {
      transistors,
      groupName: (c) => {
        const { select, width } = getPlexerConfig(c);
        return text(id, 'analysis.group', { type: id.toUpperCase(), select, width });
      },
    },
    draw: drawPlexer,
  };
}
