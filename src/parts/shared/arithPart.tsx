// The parametric arithmetic parts as registry parts (Aşama 7e-7): they share the data width row, the pin layout, the
// painter's frame and the Verilog / VHDL function wrapper; each part module (src/parts/<id>) gives its model (outputs
// from its input bits), its HDL function body, its symbol and labels, its transistor estimate and its own texts.
import type React from 'react';
import i18n, { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import { readInput, widthMask, type KernelIo, type KernelPart, type KernelValues } from '../../kernel/types';
import type { PartId } from '../ids';
import { partNamespace, type DrawContext, type HdlContext, type HdlLang, type PartAttrEdit, type PartAttribute, type PartDefinition, type SimContext } from '../registry';
import {
  arithDefaults,
  arithInputKeys,
  arithLayout,
  arithPinKey,
  arithPinPoints,
  bitAdderOutBits,
  bitFinderOutBits,
  configureArithPins,
  getArithConfig,
  getArithMode,
  placeArithPins,
  type ArithConfig,
  type ArithType,
} from './arith';
import en from './locales/arith.en.json';
import tr from './locales/arith.tr.json';
import { WIDTH_OPTIONS } from './widePin';

/** Registers an arithmetic part's texts: its own (meta, row texts it changes) on top of the texts they all share */
export function registerArithTexts(id: PartId, own: { en: Record<string, unknown>; tr: Record<string, unknown> }): void {
  registerNamespace(partNamespace(id), { en, tr });
  registerNamespace(partNamespace(id), own);
}

const text = (id: PartId, key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(id)}:${key}`, params);

// ---- Settings: the part keeps its location, the main output; a bit adder with more inputs grows
// around it

const snap10 = (v: number) => Math.round(v / 10) * 10;

export function reconfigureArith(c: CircuitComponentInstance, patch: Partial<ArithConfig>): PartAttrEdit {
  const anchor = c.outputs.find((p) => arithPinKey(c, p) === 'out');
  const next = configureArithPins(c, patch);
  // Pins keep their ids (and wires); a removed bit adder input is named null so its wires stay as open ends
  const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
  const remap = new Map<string, string | null>();
  for (const p of [...c.inputs, ...c.outputs]) remap.set(`${snap10(p.x)},${snap10(p.y)}`, kept.has(p.id) ? p.id : null);
  return { comp: next, remap, keepPin: anchor?.id };
}

/** The data width row every arithmetic part has */
export const arithWidthRow: PartAttribute = {
  key: 'arithWidth',
  kind: 'select',
  options: WIDTH_OPTIONS,
  get: (c) => getArithConfig(c).width,
  set: (c, v) => (getArithConfig(c).width === Number(v) ? null : reconfigureArith(c, { width: Number(v) })),
};

/**
 * The operand mode row: signed or unsigned, the multiplier also signed x unsigned (A signed,
 * B unsigned)
 */
export function arithModeRow(signedUnsigned = false): PartAttribute {
  const opt = (value: string) => ({ value, labelKey: `attributes.arithMode.options.${value}`, titleKey: `attributes.arithMode.options.${value}Title` });
  return {
    key: 'arithMode',
    kind: 'buttons',
    options: [opt('signed'), ...(signedUnsigned ? [opt('signedUnsigned')] : []), opt('unsigned')],
    get: (c) => getArithMode(c),
    set: (c, v) =>
      getArithMode(c) === v ? null : { comp: { ...c, state: { ...c.state, arithMode: v as 'signed' | 'signedUnsigned' | 'unsigned' } }, stateOnly: true },
  };
}

// ---- Painter: a plain box, a symbol just left of the location (the main output) and small port
// labels just inside their pins. The body turns as a whole, so text and symbols
// are turned back around their own point and stay upright

/** What a part's decoration gets from the painter */
export interface ArithDrawKit {
  comp: CircuitComponentInstance;
  /** Body size */
  W: number;
  H: number;
  /** Symbol centre: 10px left of the location (x - 15 .. x - 5) */
  sx: number;
  sy: number;
  strokeColor: string;
  gateTextClass: string;
  /** A 2px stroke from (x1, y1) to (x2, y2) around the symbol centre */
  ln(x1: number, y1: number, x2: number, y2: number, key: string): React.ReactNode;
  /** Port label: just inside the pin's edge, grey when secondary; null for a missing pin */
  portLabel(key: string, text: string, secondary: boolean): React.ReactNode;
  /** The transform that keeps text drawn at (x, y) upright */
  upright(x: number, y: number): string | undefined;
}

export interface ArithDecoration {
  /** Drawn around the symbol centre (kept upright there), or as it is when `free` */
  symbol?: React.ReactNode;
  free?: boolean;
  labels?: React.ReactNode[];
}

/** Draws an arithmetic part: the frame and port labels shared by all of them, the part's own decoration */
export function drawArith(
  comp: CircuitComponentInstance,
  ctx: Pick<DrawContext, 'cadTheme' | 'strokeColor' | 'strokeWidth' | 'fillColor' | 'gateTextClass'>,
  decorate: (kit: ArithDrawKit) => ArithDecoration,
): React.ReactElement {
  const { cadTheme, strokeColor, strokeWidth, fillColor, gateTextClass } = ctx;
  const l = arithLayout(comp);
  const W = l.width;
  const H = l.height;
  const grey = cadTheme === 'dark' ? '#94a3b8' : '#64748b';
  const rot = (((comp.rotation ?? 0) % 360) + 360) % 360;
  const rad = (rot * Math.PI) / 180;
  const cos = Math.round(Math.cos(rad));
  const sin = Math.round(Math.sin(rad));
  const upright = (x: number, y: number) => (rot ? `rotate(${-rot}, ${x}, ${y})` : undefined);
  // body frame <-> on-screen frame (the body group turns by `rot` around its centre)
  const toScreen = (x: number, y: number) => ({ x: W / 2 + (x - W / 2) * cos - (y - H / 2) * sin, y: H / 2 + (x - W / 2) * sin + (y - H / 2) * cos });
  const toBody = (x: number, y: number) => ({ x: W / 2 + (x - W / 2) * cos + (y - H / 2) * sin, y: H / 2 - (x - W / 2) * sin + (y - H / 2) * cos });
  const has = (key: string) => [...comp.inputs, ...comp.outputs].some((p) => arithPinKey(comp, p) === key);
  const portLabel = (key: string, label: string, secondary: boolean) => {
    const at = l.pins[key];
    if (!at || !has(key)) return null;
    const inward = at.x <= 0 ? { x: 1, y: 0 } : at.x >= W ? { x: -1, y: 0 } : at.y <= 0 ? { x: 0, y: 1 } : { x: 0, y: -1 };
    const p = toScreen(at.x, at.y);
    const d = { x: inward.x * cos - inward.y * sin, y: inward.x * sin + inward.y * cos };
    // A top / bottom label turned onto a side would cross the box: it runs along that side instead
    const alongSide = inward.y !== 0 && d.x !== 0;
    const off = d.x !== 0 && !alongSide ? 6 : 7;
    const q = toBody(p.x + d.x * off, p.y + d.y * off);
    return (
      <text
        key={`lbl-${key}`}
        x={q.x}
        y={q.y}
        transform={alongSide ? `rotate(${-90 - rot}, ${q.x}, ${q.y})` : upright(q.x, q.y)}
        textAnchor={alongSide ? 'middle' : d.x > 0 ? 'start' : d.x < 0 ? 'end' : 'middle'}
        dominantBaseline="central"
        fontSize={7}
        fontFamily="monospace"
        fill={secondary ? grey : undefined}
        className={`${secondary ? '' : gateTextClass} select-none`}
      >
        {label}
      </text>
    );
  };
  const sx = l.anchor.x - 10;
  const sy = l.anchor.y;
  const ln = (x1: number, y1: number, x2: number, y2: number, k: string) => (
    <line key={k} x1={sx + x1} y1={sy + y1} x2={sx + x2} y2={sy + y2} stroke={strokeColor} strokeWidth={2} strokeLinecap="round" />
  );
  const { symbol = null, free = false, labels = [] } = decorate({ comp, W, H, sx, sy, strokeColor, gateTextClass, ln, portLabel, upright });
  return (
    <g>
      <rect x={0} y={0} width={W} height={H} fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} />
      {free ? symbol : symbol && <g transform={upright(sx, sy)}>{symbol}</g>}
      {labels}
    </g>
  );
}

// ---- HDL: one function per part computes all of its outputs packed LSB first (in pin order). The operands are read
// in the part's mode with plain unsigned arithmetic on sign- or zero-extended values, so Verilog and VHDL give the
// bits the model gives for defined inputs

/** A part's HDL function: input widths, packed output widths, and its Verilog / VHDL locals and body */
export interface ArithFunction {
  params: number[];
  outWidths: number[];
  /** Verilog: '$R = x;' assigns the function's result */
  vLocals: string[];
  vBody: string[];
  /** VHDL: 'return x;' */
  hLocals: string[];
  hBody: string[];
}

/** Helpers for writing a function body: zero / sign extension, VHDL unsigned vectors */
export function arithHdlTools(lang: HdlLang, w: number) {
  const v = lang === 'verilog';
  const zx = (p: string, pw: number, n: number) => (v ? (n === pw ? p : `{${n - pw}'b0, ${p}}`) : `resize(unsigned(${p}), ${n})`);
  const sx = (p: string, pw: number, n: number) => (v ? (n === pw ? p : `{{${n - pw}{${p}[${pw - 1}]}}, ${p}}`) : `unsigned(resize(signed(${p}), ${n}))`);
  return {
    zx,
    sx,
    ext: (signed: boolean, p: string, n: number) => (signed ? sx(p, w, n) : zx(p, w, n)),
    vec: (n: number) => `unsigned(${n - 1} downto 0)`,
  };
}

function functionLines(lang: HdlLang, f: string, m: ArithFunction): string[] {
  const R = m.outWidths.reduce((a, b) => a + b, 0);
  if (lang === 'verilog') {
    return [
      `  function [${R - 1}:0] ${f};`,
      ...m.params.map((pw, i) => `    input [${pw - 1}:0] p${i};`),
      ...m.vLocals.map((l) => `    ${l};`),
      '    begin',
      ...m.vBody.map((l) => `      ${l.replace('$R', f)}`),
      '    end',
      '  endfunction',
    ];
  }
  return [
    `  function ${f}(${m.params.map((pw, i) => `p${i} : std_logic_vector(${pw - 1} downto 0)`).join('; ')}) return std_logic_vector is`,
    ...m.hLocals.map((l) => `    variable ${l};`),
    '  begin',
    ...m.hBody.map((l) => `    ${l}`),
    `  end function ${f};`,
  ];
}

/** Context of a part's HDL function */
export interface ArithHdlInfo {
  comp: CircuitComponentInstance;
  lang: HdlLang;
  w: number;
  mode: ReturnType<typeof getArithMode>;
  /** The upper-half input is wired (divider, square root) */
  hasUpper: boolean;
}

/**
 * Data inputs read like any multi-bit reader (open bits 0, noted); an open carry / borrow in, the multiplier's carry
 * in and an open upper half count as 0 in the simulator too, so no note for them
 */
function arithHdl(comp: CircuitComponentInstance, ctx: HdlContext, model: (info: ArithHdlInfo) => ArithFunction, comment?: () => string): void {
  const lang = ctx.lang;
  const keys = arithInputKeys(comp.type, getArithConfig(comp).inputs);
  const upperIdx = keys.indexOf('upper');
  const hasUpper = upperIdx >= 0 && !ctx.floats(upperIdx);
  const m = model({ comp, lang, w: getArithConfig(comp).width, mode: getArithMode(comp), hasUpper });
  const fname = ctx.declare('f', 'f', (f) => functionLines(lang, f, m));
  const args = m.params.map((pw, i) => {
    const quiet = keys[i] === 'cin' || keys[i] === 'bin' || keys[i] === 'upper';
    const e = ctx.concat(ctx.inputBits(i, quiet));
    return lang === 'vhdl' && pw === 1 ? `(0 => ${e})` : e;
  });
  if (comment) ctx.comment(comment());
  const R = m.outWidths.reduce((a, b) => a + b, 0);
  const res = ctx.signal('res', R);
  const call = `${fname}(${args.join(', ')})`;
  ctx.assignTo(res, lang === 'vhdl' && R === 1 ? `${call}(0)` : call);
  let lo = 0;
  m.outWidths.forEach((ow, k) => {
    const hi = lo + ow - 1;
    ctx.assign(k, R === 1 ? res : ow === 1 ? ctx.index(res, lo) : lang === 'verilog' ? `${res}[${hi}:${lo}]` : `${res}(${hi} downto ${lo})`);
    lo += ow;
  });
}

// ---- The part

/** What an arithmetic part module gives the factory */
export interface ArithSpec {
  /** Outputs (bits LSB first, in pin order) from the input bits (open or undriven bits are x) */
  compute(comp: CircuitComponentInstance, ins: SignalValue[][]): SignalValue[][];
  /** Its HDL function */
  hdl(info: ArithHdlInfo): ArithFunction;
  /** A comment line written before the function call (already translated) */
  hdlComment?: () => string;
  /** Symbol and port labels on the body */
  decorate(kit: ArithDrawKit): ArithDecoration;
  /** Transistor estimate, on the scale of the fixed parts (full adder 28, full subtractor 32) */
  transistors(comp: CircuitComponentInstance): number;
  /** Rows after the data width row */
  rows?: PartAttribute[];
  /** Key of the report group text (default "analysis.group"; it gets type and width) */
  groupKey?(comp: CircuitComponentInstance): string;
  /** More values for the report group text */
  groupParams?(comp: CircuitComponentInstance): Record<string, unknown>;
  /**
   * A fast path on the compiled kernel: for the given input nets (read at their pins' widths) and output slots, a
   * function that computes the outputs and returns true, or returns false (the inputs it does not handle, as undefined
   * bits) so that compute runs instead
   */
  kernelFast?(comp: CircuitComponentInstance, k: KernelValues, nets: readonly number[], slots: readonly number[]): () => boolean;
}

function simulateArith(spec: ArithSpec) {
  return (comp: CircuitComponentInstance, ctx: SimContext) => {
    spec.compute(comp, comp.inputs.map((p, i) => ctx.readBits(i, p.width ?? 1))).forEach((bits, i) => ctx.setBitsOut(i, bits));
  };
}

// ---- On the compiled kernel (v2.0 A-1c): compute on bits read from the planes, or the part's fast path

/** The bits an input net holds as readBits reads them (LSB first; a floating bit reads x) */
export function kernelBits(k: KernelValues, net: number, w: number, buf: Int32Array): SignalValue[] {
  readInput(k, net, widthMask(w), buf);
  const bits = new Array<SignalValue>(w);
  for (let i = 0; i < w; i++) bits[i] = (buf[0] >>> i) & 1 ? (((buf[1] >>> i) & 1) as 0 | 1) : (buf[2] >>> i) & 1 ? 'E' : 'X';
  return bits;
}

/** Drives an output slot with bits as setBitsOut does (a 1-bit output takes bit 0) */
export function kernelOutBits(k: KernelValues, slot: number, bits: readonly SignalValue[]): void {
  let d = 0;
  let v = 0;
  let z = 0;
  let e = 0;
  for (let i = 0; i < bits.length && i < 32; i++) {
    const b = bits[i];
    if (b === 0) d |= 1 << i;
    else if (b === 1) {
      d |= 1 << i;
      v |= 1 << i;
    } else if (b === 'Z') z |= 1 << i;
    else if (b === 'E') e |= 1 << i;
  }
  k.out(slot, d, v, z, e);
}

/**
 * simulateArith on the kernel: each input read at its pin's width (a pin whose 1-bit read meets a wider net keeps the
 * part on the engine), the part's fast path first when it has one
 */
function compileArith(spec: ArithSpec) {
  return (comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined => {
    const widths = comp.inputs.map((p) => p.width ?? 1);
    const nets: number[] = [];
    for (let i = 0; i < widths.length; i++) {
      const ni = io.readAt(i, widths[i]);
      if (ni === undefined) return undefined;
      nets.push(ni);
    }
    const slots = io.outSlot;
    const buf = new Int32Array(3);
    const fast = spec.kernelFast?.(comp, k, nets, slots);
    return {
      eval(): boolean {
        if (fast && fast()) return false;
        const ins = nets.map((ni, i) => kernelBits(k, ni, widths[i], buf));
        spec.compute(comp, ins).forEach((bits, i) => {
          if (i < slots.length) kernelOutBits(k, slots[i], bits);
        });
        return false;
      },
    };
  };
}

/**
 * Output delay in the timed simulation, per data width w: w + 2 for the adder and the parts
 * built like it (absolute, negator, comparator, min / max, exponentiator; the ALU is
 * counted as an adder), w + 4 for the subtractor, w(w + 2) for the multiplier, divider and square root, 3w for the
 * shifter, the output width for the bit adder and the bit finder
 */
function arithDelay(comp: CircuitComponentInstance): number {
  const { width: w, inputs: n } = getArithConfig(comp);
  switch (comp.type) {
    case 'subtractor':
      return w + 4;
    case 'multiplier':
    case 'divider':
    case 'squareRoot':
      return w * (w + 2);
    case 'shifter':
      return 3 * w;
    case 'bitAdder':
      return bitAdderOutBits(w, n);
    case 'bitFinder':
      return bitFinderOutBits(w);
    default:
      return w + 2;
  }
}

/** An arithmetic part: `id` is one of the arithmetic types */
export function arithPart(id: PartId & ArithType, spec: ArithSpec): PartDefinition {
  return {
    id,
    category: 'arithmetic',
    group: 'arithmetic',
    ...arithDefaults(id),
    create: (comp) => placeArithPins(configureArithPins(comp, {})),
    size: (comp) => {
      const l = arithLayout(comp);
      return { width: l.width, height: l.height };
    },
    pinPoints: arithPinPoints,
    attributes: [arithWidthRow, ...(spec.rows ?? [])],
    pure: true,
    simulate: simulateArith(spec),
    kernel: { compile: compileArith(spec) },
    delay: arithDelay,
    hdl: (c, ctx) => arithHdl(c, ctx, spec.hdl, spec.hdlComment),
    analysis: {
      transistors: spec.transistors,
      groupName: (c) => text(id, spec.groupKey?.(c) ?? 'analysis.group', { type: id.toUpperCase(), width: getArithConfig(c).width, ...spec.groupParams?.(c) }),
    },
    draw: (comp, ctx) => drawArith(comp, ctx, spec.decorate),
  };
}
