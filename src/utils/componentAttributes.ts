/**
 * Attribute table of each part type (Logisim's attribute panel). Each attribute knows how to read its value
 * from a part and how to give a part a new value; the attribute panel draws the rows and applies the
 * change to every selected part of the same type in one undo step.
 */
import type { CircuitComponentInstance, CircuitWire, ComponentType } from '../types/circuit';
import { MAX_BIT_WIDTH } from '../types/logic';
import {
  GATE_WIDTH_TYPES,
  configureTtl,
  getTtlConfig,
  getGateWidth,
  setGateWidth,
  updatePinPositions,
} from './circuitEngine';
import { snapPt10 } from './wiringEngine';
import { ENG_PRESETS, formatEng, isTtlType, ttlRcOf, type EngUnit } from '../parts';
import { IMAGE_EDIT_ATTRIBUTE, IMAGE_SRC_ATTRIBUTE, getPart, partText, partTextOptional, type PartAttribute, type PartId } from '../parts';

export type AttrValue = string | number;

export interface AttrOption {
  value: AttrValue;
  label: string;
  title?: string;
  /** Colour swatch drawn instead of the label */
  swatch?: string;
}

export interface AttrContext {
  /** Global clock rate, shown on the clock's "general rate" choice */
  clockHz: number;
}

/**
 * Result of an edit. `remap` maps old pin grid points ("x,y") to the pin id the wires there should now
 * follow (null = the pin is gone, its wires stay as open ends). Without `remap` every pin keeps its id
 * and wires on it follow it to its new place.
 */
export interface AttrEdit {
  comp: CircuitComponentInstance;
  remap?: Map<string, string | null>;
  /** Only the part's state changed (no pin moved), so the wires stay as they are */
  stateOnly?: boolean;
}

export type AttrKind =
  | 'select' // drop-down list
  | 'buttons' // row of toggle buttons
  | 'hex' // hexadecimal text field
  | 'int' // decimal integer text field (32-bit signed)
  | 'eng' // resistance / capacitance text field with presets (evolution EngineeringAttribute), see AttrDef.unit
  | 'text' // free text field, see AttrDef.maxLength
  | 'multiline' // free text box, line breaks kept (Enter = new line, Ctrl+Enter / leaving the box = apply)
  | 'info' // read-only value (a number is shown as a bit width)
  | 'image' // picture chooser (data URL value)
  | 'flags' // row of on/off buttons; value = selected option values joined by ',', set takes '+v' / '-v'
  | 'editor'; // a registry part's own React editor, see AttrDef.editor

export interface AttrDef {
  key: string;
  label: string;
  kind: AttrKind;
  title?: string;
  options?: AttrOption[] | ((comp: CircuitComponentInstance, ctx: AttrContext) => AttrOption[]);
  get: (comp: CircuitComponentInstance) => AttrValue;
  /** New part for a value, or null when nothing changes. `wires` are canonical when `canonicalWires` is set */
  set?: (comp: CircuitComponentInstance, value: AttrValue, wires: CircuitWire[]) => AttrEdit | null;
  /** The edit needs canonical (repaired) wires, e.g. to find which input pins are wired */
  canonicalWires?: boolean;
  /** Only offered when exactly one part is selected */
  singleOnly?: boolean;
  /** Shown only for parts where this holds (e.g. settings of one rule set); every selected part must pass */
  visible?: (comp: CircuitComponentInstance) => boolean;
  /** 'eng' fields: the stored unit (kΩ / pF) */
  unit?: EngUnit;
  /** 'text' fields: the longest text */
  maxLength?: number;
  /** 'editor' rows: the registry part's editor component */
  editor?: PartAttribute['editor'];
  /** The label sits above the value, which takes the full width */
  stacked?: boolean;
}

/**
 * Attribute row of a component-registry part (src/parts) as a built-in row: the texts come from the part's
 * i18n keys in the current UI language, and an edit that changed the pins gets them placed again.
 */
function partAttrDef(id: PartId, a: PartAttribute): AttrDef {
  const text = `attributes.${a.key}`;
  const options = a.options;
  return {
    key: a.key,
    label: partText(id, `${text}.label`),
    title: partTextOptional(id, `${text}.title`),
    kind: a.kind,
    options:
      options &&
      ((comp: CircuitComponentInstance, ctx: AttrContext) =>
        (typeof options === 'function' ? options(comp, ctx) : options).map((o) => ({
          value: o.value,
          label: o.labelKey ? partText(id, o.labelKey) : o.label ?? String(o.value),
          title: o.titleKey ? partText(id, o.titleKey) : o.title,
          swatch: o.swatch,
        }))),
    get: (comp) => a.get(comp),
    set: a.set
      ? (comp, value, wires) => {
          const edit = a.set!(comp, value, wires);
          if (!edit || edit.stateOnly) return edit;
          let placed = updatePinPositions(edit.comp);
          // The part moves so that keepPin stays where it was (Logisim keeps a part's location when it grows)
          const pinOf = (c: CircuitComponentInstance) => [...c.inputs, ...c.outputs].find((p) => p.id === edit.keepPin);
          const was = edit.keepPin ? pinOf(comp) : undefined;
          const now = edit.keepPin ? pinOf(placed) : undefined;
          if (was && now && (was.x !== now.x || was.y !== now.y)) placed = updatePinPositions({ ...placed, x: placed.x + was.x - now.x, y: placed.y + was.y - now.y });
          const { keepPin: _keep, ...rest } = edit;
          return { ...rest, comp: placed };
        }
      : undefined,
    canonicalWires: a.canonicalWires,
    singleOnly: a.singleOnly,
    visible: a.visible && ((comp) => a.visible!(comp)),
    maxLength: a.maxLength,
    editor: a.editor,
    stacked: a.stacked,
  };
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const numberOptions = (from: number, to: number): AttrOption[] => range(from, to).map((n) => ({ value: n, label: String(n) }));
const WIDTH_OPTIONS = numberOptions(1, MAX_BIT_WIDTH);

/** A state-only edit: the pins stay where they are */
const withState = (comp: CircuitComponentInstance, patch: Partial<CircuitComponentInstance['state']>): AttrEdit => ({
  comp: { ...comp, state: { ...comp.state, ...patch } },
  stateOnly: true,
});

// ---------------------------------------------------------------------------------------------------------
// Attribute tables
// ---------------------------------------------------------------------------------------------------------

const gateWidthAttr: AttrDef = {
  key: 'gateWidth',
  label: 'Bit genişliği',
  kind: 'select',
  title: 'Veri girişlerinin ve çıkışın bit sayısı (1-32); kapı her biti ayrı hesaplar',
  options: WIDTH_OPTIONS,
  get: (c) => getGateWidth(c),
  set: (c, v) => (getGateWidth(c) === Number(v) ? null : { comp: setGateWidth(c, Number(v)), stateOnly: true }),
};

const labelPosAttr: AttrDef = {
  key: 'labelPos',
  label: 'Etiket yeri',
  kind: 'buttons',
  options: [
    { value: 'top', label: 'Üst' },
    { value: 'bottom', label: 'Alt' },
    { value: 'center', label: 'Orta' },
    { value: 'hidden', label: 'Gizli' },
  ],
  get: (c) => c.state.labelPos || 'bottom',
  set: (c, v) =>
    (c.state.labelPos || 'bottom') === v ? null : withState(c, { labelPos: v as 'top' | 'bottom' | 'center' | 'hidden' }),
};

/** Attributes of a part type, in panel order (the label text itself is a field of the panel) */
export function getComponentAttributes(type: ComponentType): AttrDef[] {
  const list: AttrDef[] = [];
  if (GATE_WIDTH_TYPES.includes(type)) list.push(gateWidthAttr);
  // Parts of the component registry (Aşama 6+)
  const part = getPart(type);
  if (part?.attributes) list.push(...part.attributes.map((a) => partAttrDef(part.id, a)));
  // TTL chips not in the registry yet (the sequential ones until 7e-11c-2); a registered chip lists these rows itself
  if (isTtlType(type) && !part) list.push(ttlVccGndAttr, ttlInternalAttr);
  if (type === 'ttl74123') list.push(...MONO_RC_ATTRS);
  // a part without a label of its own (a text, an image) has no label position
  if (!part?.noLabel) list.push(labelPosAttr);
  return list;
}

/** The Image's picture row and its panel tools' edit (not listed in the rows): the canvas's file picker and image tools
 * apply them */
export const imageSrcAttr: AttrDef = partAttrDef('image', IMAGE_SRC_ATTRIBUTE);
export const imageEditAttr: AttrDef = partAttrDef('image', IMAGE_EDIT_ATTRIBUTE);

// ---- TTL chips (Logisim-evolution std/ttl, Aşama 4): VCC / GND pins come and go, the other pins keep their wires
const ttlVccGndAttr: AttrDef = {
  key: 'ttlVccGnd',
  label: 'VCC/GND bacakları',
  kind: 'buttons',
  title:
    'Açık: VCC ve GND bacakları bağlanması gereken pinler olur; GND = 0 ve VCC = 1 değilse bütün çıkışlar boşta kalır. Kapalı: çip her zaman beslenmiş sayılır',
  options: [
    { value: 'off', label: 'Kapalı' },
    { value: 'on', label: 'Açık' },
  ],
  get: (c) => (getTtlConfig(c).vccGnd ? 'on' : 'off'),
  set: (c, v) => {
    const vccGnd = v === 'on';
    if (getTtlConfig(c).vccGnd === vccGnd) return null;
    const next = configureTtl(c, { vccGnd });
    const kept = new Set([...next.inputs, ...next.outputs].map((p) => p.id));
    const remap = new Map<string, string | null>();
    for (const p of [...c.outputs, ...c.inputs]) {
      const sp = snapPt10(p);
      remap.set(`${sp.x},${sp.y}`, kept.has(p.id) ? p.id : null);
    }
    return { comp: next, remap };
  },
};

const ttlInternalAttr: AttrDef = {
  key: 'ttlInternal',
  label: 'İç yapı',
  kind: 'buttons',
  title: 'Gövdenin içinde bacak işlevlerini (1A, 1B, 1Y...) göster',
  options: [
    { value: 'off', label: 'Gizli' },
    { value: 'on', label: 'Göster' },
  ],
  get: (c) => (c.state.ttlInternal ? 'on' : 'off'),
  set: (c, v) => {
    const on = v === 'on';
    if (!!c.state.ttlInternal === on) return null;
    return withState(c, { ttlInternal: on || undefined });
  },
};

/** 74123 external R / C of each half (evolution 1Rext / 1Cext / 2Rext / 2Cext), stored in kΩ / pF */
const monoRcAttr = (half: 0 | 1, unit: EngUnit): AttrDef => {
  const res = unit === 'kohm';
  const key = res ? 'ttlRext' : 'ttlCext';
  return {
    key: `${key}${half + 1}`,
    label: `${half + 1}${res ? 'Rext' : 'Cext'}`,
    kind: 'eng',
    unit,
    title: res
      ? `${half + 1}. yarının dış direnci (2 kΩ - 1 MΩ). Sade sayı kΩ'dur; 47k, 1M, 470kΩ gibi birimli de yazılabilir (tam kΩ olmalı). Darbe tW = 0,45 · R · C`
      : `${half + 1}. yarının dış kondansatörü (10 nF - 1000 µF). Sade sayı pF'dir; 100n, 4.7u, 1000uF gibi birimli de yazılabilir. Darbe tW = 0,45 · R · C`,
    options: ENG_PRESETS(unit).map((v) => ({ value: v, label: formatEng(v, unit) })),
    get: (c) => ttlRcOf(c.state)[res ? 'rext' : 'cext'][half],
    set: (c, v) => {
      const pair = [...ttlRcOf(c.state)[res ? 'rext' : 'cext']] as [number, number];
      if (pair[half] === Number(v)) return null;
      pair[half] = Number(v);
      return withState(c, { [key]: pair });
    },
  };
};
const MONO_RC_ATTRS = [monoRcAttr(0, 'kohm'), monoRcAttr(0, 'pf'), monoRcAttr(1, 'kohm'), monoRcAttr(1, 'pf')];

/** Parse a decimal integer field (32-bit signed); undefined when it isn't one */
export function parseIntAttr(text: string): number | undefined {
  const t = text.trim();
  if (!/^-?\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= -(2 ** 31) && n < 2 ** 31 ? n : undefined;
}

export const resolveAttrOptions =(def: AttrDef, comp: CircuitComponentInstance, ctx: AttrContext): AttrOption[] =>
  typeof def.options === 'function' ? def.options(comp, ctx) : def.options ?? [];

/** Parse a hex text field; undefined when it isn't a hex number */
export function parseHexAttr(text: string): number | undefined {
  const t = text.trim().replace(/^0x/i, '');
  return /^[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : undefined;
}

/**
 * Apply one attribute value to several parts. Returns the edited parts (the others unchanged), one combined
 * pin remap and whether any pin moved (wires must follow), or null when no part changed.
 */
export function applyAttribute(
  def: AttrDef,
  value: AttrValue,
  comps: CircuitComponentInstance[],
  targetIds: string[],
  wires: CircuitWire[]
): { comps: CircuitComponentInstance[]; remap: Map<string, string | null>; rewire: boolean } | null {
  if (!def.set) return null;
  const ids = new Set(targetIds);
  const remap = new Map<string, string | null>();
  let changed = false;
  let rewire = false;
  const next = comps.map((c) => {
    if (!ids.has(c.id)) return c;
    const edit = def.set!(c, value, wires);
    if (!edit) return c;
    changed = true;
    if (edit.stateOnly) return edit.comp;
    rewire = true;
    if (edit.remap) {
      for (const [k, v] of edit.remap) remap.set(k, v);
    } else {
      for (const p of [...c.inputs, ...c.outputs]) {
        const sp = snapPt10(p);
        remap.set(`${sp.x},${sp.y}`, p.id);
      }
    }
    return edit.comp;
  });
  return changed ? { comps: next, remap, rewire } : null;
}
