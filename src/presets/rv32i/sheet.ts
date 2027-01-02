// A small builder for circuits made in code (v2.0 step C-2): the RV32I template's unit ICs and its top level. Parts
// are placed column by column, wires join part pins by key, and the helpers cover what a datapath needs again and
// again: bit fields (a splitter per field set), joining fields into a bus, gates of any width and input count,
// multiplexers, decoders, extenders and constants. A sheet becomes an IC definition (input switches and output LEDs
// as ports) or the parts and wires of a preset.
//
// Layout: parts stack down their column by their real body size (no two overlap), and finish() spaces the columns by
// their widest part with a channel for the wires between them, so a column number says only the order.
import type { CircuitComponentInstance, CircuitPin, CircuitWire, ComponentType, CustomSubcircuit, SubcircuitPortDefinition } from '../../types/circuit';
import {
  createComponentInstance,
  getComponentSize,
  pinKey,
  setBitWidth,
  updatePinPositions,
} from '../../utils/componentModel';
import { configurePlexer, configureSplitter } from '../../parts';
import { configureBitExtender } from '../../parts/bitExtender/model';
import { changeGateInputCount } from '../../parts/shared/gateInputs';
import { planRoute } from './sheetRoute';
import { chipWidthFitting, chipWidthOf } from '../../parts/subcircuit/chip';

type C = CircuitComponentInstance;
/** A pin of a part on the sheet: the part and the pin's key ('out', 'in0', 'sel', ...) */
export type Pin = readonly [C, string];

export interface PartOptions {
  /** Column the part is placed in (default: the sheet's current column) */
  col?: number;
  label?: string;
  /** Bit width of a part with one wide pin (switch, LED, constant, gate, register via configure, ...) */
  width?: number;
  rotation?: C['rotation'];
  state?: Partial<C['state']>;
  configure?: (c: C) => C;
  /** Fixed id suffix (default: the part type and a counter); the debugger finds parts by label, not id */
  id?: string;
}

const COL_W = 200;
/** The wire channel between two columns */
const COL_GAP = 100;

/** Every pin of a gate / NOT the same width (setBitWidth widens only a gate's output) */
const allPinsWide = (c: C, w: number): C => {
  if (w <= 1) return c;
  const wide = (p: CircuitPin): CircuitPin => {
    const { bits: _bits, ...rest } = p;
    return { ...rest, width: w };
  };
  return { ...c, inputs: c.inputs.map(wide), outputs: c.outputs.map(wide) };
};
const ROW_GAP = 30;
/** A label character's width (px) at the canvas's 10 px semibold label font, a little over the real one */
const LABEL_CHAR_W = 6.5;
/** The body height of an IC instance with `rows` pins on its longer side (the chip look draws at least two rows) */
const icHeight = (rows: number) => 20 * (Math.max(rows, 2) + 1);

export class Sheet {
  readonly comps: C[] = [];
  readonly wires: CircuitWire[] = [];
  readonly ports: SubcircuitPortDefinition[] = [];
  private readonly prefix: string;
  private n = 0;
  private column = 0;
  private readonly colY: number[] = [];
  /** The space below a part before the next one in its column (rows()) */
  private rowGap = ROW_GAP;
  /** A wider wire channel left of a column than COL_GAP (px, by column), for finish() */
  private readonly gapOf = new Map<number, number>();
  /** The column of each part (by id), for finish() */
  private readonly colOf = new Map<string, number>();
  private finished = false;
  /** The body size of each IC instance (by id): asking the engine would load the IC library while presets are made */
  private readonly icSize = new Map<string, { width: number; height: number }>();

  /** Lay the wires out in finish() (sheetRoute.ts): tracks and lanes of their own per net, channels as wide as needed */
  private readonly route: boolean;
  /**
   * Count each part's label in its column's width in finish(): the label is drawn centred under the part and can be
   * wider than it (a splitter labelled with a net name), so the wires of the next channel keep clear of it. Off for
   * the hand-made presets, whose layout stays as it is.
   */
  private readonly labelRoom: boolean;
  /** Parts added with no label keep none (not the catalogue name): the gate-level sheets, whose parts are many */
  private readonly bareLabels: boolean;

  constructor(prefix: string, opts: { route?: boolean; labelRoom?: boolean; bareLabels?: boolean } = {}) {
    this.prefix = prefix;
    this.route = !!opts.route;
    this.labelRoom = !!opts.labelRoom;
    this.bareLabels = !!opts.bareLabels;
  }

  /** Parts added from now on go to column `col` */
  col(col: number): this {
    this.column = col;
    return this;
  }

  /**
   * Makes the wire channel left of column `col` `px` wide instead of COL_GAP: room for the router where many wires
   * run side by side between two columns (a column of bit splitters feeding a column of gates)
   */
  channel(col: number, px: number): this {
    this.gapOf.set(col, px);
    return this;
  }

  /** Leaves `px` free in the current column before the next part: room for the rows of pins entered from above */
  space(px: number): this {
    this.colY[this.column] = Math.ceil(((this.colY[this.column] ?? 40) + px) / 10) * 10;
    return this;
  }

  /** Leaves `px` below each part added from now on (default ROW_GAP): room for wires that run between parts */
  rows(px: number): this {
    this.rowGap = px;
    return this;
  }

  add(type: ComponentType, opt: PartOptions = {}): C {
    const col = opt.col ?? this.column;
    const y = this.colY[col] ?? 40;
    const id = `${this.prefix}_${opt.id ?? `${type}${++this.n}`}`;
    let c = createComponentInstance(type, 40 + col * COL_W, y, opt.label ?? '', id);
    // a part given no label gets the catalogue name in the language of the moment: on a generated sheet that is
    // thousands of "AND gate" captions, frozen in whatever language the sheet was made in, so it stays blank there
    if (this.bareLabels && !opt.label) c = { ...c, label: '' };
    if (opt.rotation) c = { ...c, rotation: opt.rotation };
    if (opt.width && opt.width > 1) c = setBitWidth(c, opt.width);
    if (opt.configure) c = opt.configure(c);
    if (opt.state) c = { ...c, state: { ...c.state, ...opt.state } };
    c = updatePinPositions(c);
    const ys = [...c.inputs, ...c.outputs].map((p) => p.y);
    const bottom = Math.max(y + 40, c.y + getComponentSize(c).height, ...ys);
    this.colY[col] = Math.ceil((bottom + this.rowGap) / 10) * 10;
    this.put(c, col);
    return c;
  }

  /** A pin object of a part (throws on an unknown key: a typo in a generator is a bug) */
  pin(c: C, key: string): CircuitPin {
    const p = [...c.inputs, ...c.outputs].find((q) => pinKey(c, q) === key);
    if (!p) throw new Error(`sheet ${this.prefix}: no pin ${key} on ${c.id} (${c.type})`);
    return p;
  }

  private put(c: C, col: number): void {
    if (this.finished) throw new Error(`sheet ${this.prefix}: a part added after finish()`);
    this.comps.push(c);
    this.colOf.set(c.id, col);
  }

  /**
   * Places the columns: each starts COL_GAP right of the widest part (pins included) of the column before it. Parts
   * keep their order and ids; only x moves. Called once the sheet is complete (toSubcircuit calls it).
   */
  finish(): this {
    if (this.finished) return this;
    this.finished = true;
    const right = new Map<number, number>();
    const left = new Map<number, number>();
    for (const c of this.comps) {
      const col = this.colOf.get(c.id) ?? 0;
      const w = (this.icSize.get(c.id) ?? getComponentSize(c)).width;
      // the label's half width beyond the part's middle (CircuitSimulator draws it 10 px, centred on the body)
      const half = this.labelRoom && c.label && c.state.labelPos !== 'hidden' ? (c.label.length * LABEL_CHAR_W) / 2 : 0;
      const xs = [c.x + w, c.x + w / 2 + half, ...[...c.inputs, ...c.outputs].map((p) => p.x)];
      right.set(col, Math.max(right.get(col) ?? -Infinity, ...xs));
      left.set(col, Math.min(left.get(col) ?? Infinity, c.x, c.x + w / 2 - half, ...[...c.inputs, ...c.outputs].map((p) => p.x)));
    }
    const cols = [...right.keys()].sort((a, b) => a - b);
    const sizeOf = (c: C) => this.icSize.get(c.id) ?? getComponentSize(c);
    const plan = this.route ? planRoute({ comps: this.comps, wires: this.wires, colOf: this.colOf, size: sizeOf }) : null;
    const GRID = 10;
    const dx = new Map<number, number>();
    let edge = -Infinity;
    cols.forEach((col, i) => {
      const base = 40 + col * COL_W;
      const gap = plan ? Math.max(COL_GAP, GRID * (plan.tracks[i - 1] + 1)) : (this.gapOf.get(col) ?? COL_GAP);
      const start = edge === -Infinity ? base : Math.ceil((edge + gap - (left.get(col)! - base)) / 10) * 10;
      dx.set(col, start - base);
      edge = right.get(col)! + (start - base);
    });
    const wires = plan?.wires(
      (k) => right.get(cols[k])! + dx.get(cols[k])!,
      (k) => (k + 1 < cols.length ? left.get(cols[k + 1])! + dx.get(cols[k + 1])! - (right.get(cols[k])! + dx.get(cols[k])!) : GRID * (plan.tracks[k] + 1)),
      (col) => dx.get(col) ?? 0,
    );
    this.comps.forEach((c, i) => {
      const d = dx.get(this.colOf.get(c.id) ?? 0) ?? 0;
      if (d) this.comps[i] = { ...c, x: c.x + d, inputs: c.inputs.map((p) => ({ ...p, x: p.x + d })), outputs: c.outputs.map((p) => ({ ...p, x: p.x + d })) };
    });
    if (wires) this.wires.splice(0, this.wires.length, ...wires);
    return this;
  }

  link(from: Pin, to: Pin): void {
    const a = this.pin(from[0], from[1]);
    const b = this.pin(to[0], to[1]);
    this.wires.push({ id: `${this.prefix}_w${this.wires.length + 1}`, fromCompId: from[0].id, fromPinId: a.id, toCompId: to[0].id, toPinId: b.id, value: 0 });
  }

  // ---- ports ----

  /** An input port: a switch inside the IC */
  input(name: string, width = 1): Pin {
    const sw = this.add('switch', { col: 0, label: name, width, id: `in_${name}` });
    this.ports.push({ id: `p_in_${name}`, name, type: 'input', targetCompId: sw.id, targetPinId: this.pin(sw, 'out').id, ...(width > 1 ? { width } : {}) });
    return [sw, 'out'];
  }

  /** An output port: an LED inside the IC, driven by `src`, in column `col` (default 9) */
  output(name: string, src: Pin, width = 1, col = 9): void {
    const led = this.add('led', { col, label: name, width, id: `out_${name}` });
    this.link(src, [led, 'in']);
    this.ports.push({ id: `p_out_${name}`, name, type: 'output', targetCompId: led.id, targetPinId: this.pin(led, 'in').id, ...(width > 1 ? { width } : {}) });
  }

  // ---- building blocks ----

  constant(value: number, width = 1, label?: string): Pin {
    const c = this.add('constant', { width, label: label ?? `0x${(value >>> 0).toString(16)}`, state: { constValue: value >>> 0 } });
    return [c, 'out'];
  }

  /**
   * Bit fields of a bus: one splitter whose ends are the fields [lo, hi] (inclusive, LSB first); a bus bit can be in
   * one field only (use another slice for overlapping fields)
   */
  slice(src: Pin, width: number, fields: readonly (readonly [number, number])[], label = ''): Pin[] {
    const bitEnd = new Array<number>(width).fill(0);
    fields.forEach(([lo, hi], i) => {
      for (let b = lo; b <= hi; b++) {
        if (bitEnd[b]) throw new Error(`sheet ${this.prefix}: bit ${b} in two fields`);
        bitEnd[b] = i + 1;
      }
    });
    const s = this.add('splitter', { label, configure: (c) => configureSplitter(c, { incoming: width, fanout: fields.length, bitEnd, appear: 'right' }) });
    this.link(src, [s, 'in0']);
    return fields.map((_, i) => [s, `out${i}`] as const);
  }

  /** One bit of a bus */
  bit(src: Pin, width: number, b: number): Pin {
    return this.slice(src, width, [[b, b]], `[${b}]`)[0];
  }

  /** A bus joined from parts, LSB first: each part a pin with its width */
  concat(parts: readonly (readonly [Pin, number])[], label = ''): Pin {
    const width = parts.reduce((s, [, w]) => s + w, 0);
    const bitEnd: number[] = [];
    parts.forEach(([, w], i) => {
      for (let k = 0; k < w; k++) bitEnd.push(i + 1);
    });
    const s = this.add('splitter', { label, rotation: 180, configure: (c) => configureSplitter(c, { incoming: width, fanout: parts.length, bitEnd }) });
    parts.forEach(([p], i) => this.link(p, [s, `out${i}`]));
    return [s, 'in0'];
  }

  /** A gate of `width` bits over the inputs; `negated` lists inverted input slots */
  gate(type: 'and' | 'or' | 'xor' | 'nand' | 'nor', ins: readonly Pin[], width = 1, negated: number[] = [], label = ''): Pin {
    const g = this.add(type, {
      label,
      width,
      configure: (c) => {
        const more = allPinsWide(ins.length > 2 ? changeGateInputCount(c, [], ins.length)?.comp ?? c : c, width);
        return negated.length ? { ...more, state: { ...more.state, negated } } : more;
      },
    });
    ins.forEach((p, i) => this.link(p, [g, `in${i}`]));
    return [g, 'out'];
  }

  not(src: Pin, width = 1): Pin {
    const g = this.add('not', { width, configure: (c) => allPinsWide(c, width) });
    this.link(src, [g, 'in']);
    return [g, 'out'];
  }

  /** A multiplexer of 2^selBits inputs of `width` bits; an undefined input stays open */
  mux(sel: Pin, selBits: number, ins: readonly (Pin | undefined)[], width: number, label = ''): Pin {
    const m = this.add('multiplexer', { label, configure: (c) => configurePlexer(c, { select: selBits, width, enable: false }) });
    this.link(sel, [m, 'sel']);
    ins.forEach((p, i) => {
      if (p) this.link(p, [m, `in${i}`]);
    });
    return [m, 'out'];
  }

  /** A decoder of `selBits`: its 2^selBits one-hot outputs; `en` gates them when given */
  decoder(sel: Pin, selBits: number, en?: Pin, label = ''): Pin[] {
    const d = this.add('decoder', { label, configure: (c) => configurePlexer(c, { select: selBits, enable: !!en }) });
    this.link(sel, [d, 'sel']);
    if (en) this.link(en, [d, 'en']);
    return Array.from({ length: 2 ** selBits }, (_, i) => [d, `out${i}`] as const);
  }

  /** Sign or zero extension from `inW` to `outW` bits */
  extend(src: Pin, inW: number, outW: number, type: 'sign' | 'zero', label = ''): Pin {
    const e = this.add('bitExtender', { label, configure: (c) => configureBitExtender(c, { inWidth: inW, outWidth: outW, type }) });
    this.link(src, [e, 'in0']);
    return [e, 'out0'];
  }

  /**
   * An instance of an IC definition, made as createSubcircuitInstance makes one (our chip look: inputs on the left,
   * outputs on the right, 20 px apart, the definition's chip width) but with a fixed id; its pins by port name
   */
  ic(def: CustomSubcircuit, label: string, idSuffix: string) {
    const col = this.column;
    const width = chipWidthOf(def);
    const x = 40 + col * COL_W;
    const y = this.colY[col] ?? 40;
    const id = `${this.prefix}_${idSuffix}`;
    const side = (type: 'input' | 'output') =>
      def.ports
        .filter((p) => p.type === type)
        .map(
          (port, i): CircuitPin => ({
            id: `${id}_${port.id}`,
            name: port.name,
            type,
            value: 0,
            x: type === 'input' ? x : x + width,
            y: y + 20 * (i + 1),
            ...((port.width ?? 1) > 1 ? { width: port.width } : {}),
          })
        );
    const c: C = {
      id,
      type: 'subcircuit',
      label,
      x,
      y,
      inputs: side('input'),
      outputs: side('output'),
      state: { subcircuitId: def.id, subcircuitName: def.name, subcircuitCode: def.chipCode ?? 'IC-CUSTOM' },
    };
    this.put(c, col);
    const height = icHeight(Math.max(c.inputs.length, c.outputs.length));
    this.icSize.set(id, { width, height });
    this.colY[col] = Math.ceil((y + height + this.rowGap) / 10) * 10;
    return {
      comp: c,
      in: (name: string): Pin => [c, `p_in_${name}`],
      out: (name: string): Pin => [c, `p_out_${name}`],
    };
  }

  /**
   * An IC instance made elsewhere (by the app's own createSubcircuitInstance, as a user places a packaged IC) at the
   * next free spot of the current column, with the chip look's size; `pin` finds its pins by port name
   */
  placeIc(make: (x: number, y: number) => C) {
    const col = this.column;
    const y = this.colY[col] ?? 40;
    const c = make(40 + col * COL_W, y);
    const height = icHeight(Math.max(c.inputs.length, c.outputs.length));
    this.put(c, col);
    this.icSize.set(c.id, { width: 120, height });
    this.colY[col] = Math.ceil((y + height + this.rowGap) / 10) * 10;
    const pin = (name: string): Pin => {
      const p = [...c.inputs, ...c.outputs].find((q) => q.name === name);
      if (!p) throw new Error(`sheet ${this.prefix}: no port ${name} on ${c.id}`);
      return [c, pinKey(c, p)];
    };
    return { comp: c, pin };
  }

  /**
   * The sheet as an IC definition. fitChip: a chip look wide enough for the pin labels (chipWidthFitting, v6's
   * generated ICs); else the plain 120 px
   */
  toSubcircuit(id: string, name: string, chipCode: string, description: string, color: string, opts: { fitChip?: boolean } = {}): CustomSubcircuit {
    this.finish();
    const ins = this.ports.filter((p) => p.type === 'input').length;
    const outs = this.ports.length - ins;
    const chip = opts.fitChip ? chipWidthFitting(this.ports) : 120;
    return {
      id,
      name,
      chipCode,
      description,
      category: 'custom',
      color,
      width: chip,
      ...(chip !== 120 ? { chipWidth: chip } : {}),
      height: 20 * (Math.max(ins, outs) + 1),
      ports: this.ports,
      components: this.comps,
      wires: this.wires,
      createdAt: 1766188800000,
    };
  }
}
