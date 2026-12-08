/**
 * Attribute table of each part type (Logisim's attribute panel). Each attribute knows how to read its value
 * from a part and how to give a part a new value; the attribute panel draws the rows and applies the
 * change to every selected part of the same type in one undo step.
 */
import type { CircuitComponentInstance, CircuitWire, ComponentType } from '../types/circuit';
import { MAX_BIT_WIDTH } from '../types/logic';
import {
  GATE_WIDTH_TYPES,
  configureImage,
  getImageConfig,
  configureText,
  decodeTextFont,
  getTextConfig,
  textFontString,
  TEXT_DEFAULT_COLOR,
  TEXT_FONT_STYLES,
  type TextFontStyle,
  type TextHAlign,
  type TextVAlign,
  imageDataSize,
  imageWithSize,
  imageWithSource,
  IMAGE_LICENSES,
  IMAGE_SCALES,
  type ImageConfig,
  type ImageScale,
  configureTtl,
  getTtlConfig,
  getGateWidth,
  setGateWidth,
  updatePinPositions,
} from './circuitEngine';
import { snapPt10 } from './wiringEngine';
import { ENG_PRESETS, formatEng, isTtlType, ttlRcOf, type EngUnit } from './ttlChips';
import { getPart, partText, partTextOptional, type PartAttribute, type PartId } from '../parts';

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
  switch (type) {
    case 'textLabel':
      // evolution's order (text, font, color, halign, valign); the font is split into family / style / size
      list.push(textTextAttr, textFamilyAttr, textStyleAttr, textSizeAttr, textColorAttr, textHAlignAttr, textVAlignAttr);
      break;
    case 'image':
      // evolution's order; the image has no label
      list.push(imageSrcAttr, imageWidthAttr, imageHeightAttr, imageScaleAttr, imageDataSizeAttr, imageLicenseAttr, imageAttributionAttr);
      break;
    default: {
      // Parts of the component registry (Aşama 6+); built-in parts never get here
      const part = getPart(type);
      if (part?.attributes) list.push(...part.attributes.map((a) => partAttrDef(part.id, a)));
    }
  }
  if (isTtlType(type)) list.push(ttlVccGndAttr, ttlInternalAttr);
  if (type === 'ttl74123') list.push(...MONO_RC_ATTRS);
  if (type !== 'textLabel' && type !== 'image') list.push(labelPosAttr);
  return list;
}

/** Colour choices of a row; a colour from a .circ file is kept and listed */
const colorChoices = (list: AttrOption[], cur: string | undefined): AttrOption[] =>
  cur && !list.some((o) => o.value === cur) ? [...list, { value: cur, label: cur, swatch: cur }] : list;

// ---- Image of Aşama 5e (evolution std/base Image): no pins, so every edit is state only; the frame grows from its
// top-left corner
const imageEdit = (c: CircuitComponentInstance, next: CircuitComponentInstance): AttrEdit | null => {
  const a = getImageConfig(c);
  const b = getImageConfig(next);
  return (Object.keys(a) as (keyof ImageConfig)[]).every((k) => a[k] === b[k]) ? null : { comp: next, stateOnly: true };
};

/** The picture: a data URL from the file chooser / clipboard, '' = none (evolution "Image") */
export const imageSrcAttr: AttrDef = {
  key: 'imageSrc',
  label: 'Resim',
  kind: 'image',
  title: 'Gösterilen resim: PNG, JPEG, GIF ya da BMP dosyası devrenin içine gömülür. Çerçeve elle boyutlandırılmadıysa resmin boyutunu alır (2048 pikselden büyük resim 2048\'e sığacak kadar küçültülerek)',
  get: (c) => getImageConfig(c).src,
  set: (c, v) => imageEdit(c, imageWithSource(c, String(v))),
};

/** Panel tools (evolution's menu items "Reset size", "Optimize", "Make white transparent"): JSON {src?, width?, height?}
 * applied in that order like evolution's mutation; not listed in the attribute table */
export const imageEditAttr: AttrDef = {
  key: 'imageEdit',
  label: 'Resim',
  kind: 'image',
  get: () => '',
  set: (c, v) => {
    let cmd: { src?: unknown; width?: unknown; height?: unknown };
    try {
      cmd = JSON.parse(String(v));
    } catch {
      return null;
    }
    let next = c;
    if (typeof cmd.src === 'string') next = imageWithSource(next, cmd.src);
    if (typeof cmd.width === 'number') next = imageWithSize(next, 'width', cmd.width);
    if (typeof cmd.height === 'number') next = imageWithSize(next, 'height', cmd.height);
    return imageEdit(c, next);
  },
};

const imageSizeAttr = (key: 'width' | 'height', label: string): AttrDef => ({
  key: key === 'width' ? 'imageWidth' : 'imageHeight',
  label,
  kind: 'int',
  title: `Çerçevenin ${key === 'width' ? 'genişliği' : 'yüksekliği'}; 0 ya da eksi değer resmin kendi boyutuna döndürür. Elle boyut verildikten sonra yeni resim çerçeveyi değiştirmez`,
  get: (c) => getImageConfig(c)[key],
  set: (c, v) => imageEdit(c, imageWithSize(c, key, Number(v))),
});
const imageWidthAttr = imageSizeAttr('width', 'Genişlik');
const imageHeightAttr = imageSizeAttr('height', 'Yükseklik');

const imageScaleAttr: AttrDef = {
  key: 'imageScale',
  label: 'Yerleşim',
  kind: 'select',
  title: 'Resmin çerçeveye nasıl yerleştiği: sığdır en-boy oranını korur ve ortalar, uzat çerçeveyi tam doldurur, kapla oranı koruyarak doldurur ve taşanı kırpar',
  options: [
    { value: 'fit', label: 'Sığdır' },
    { value: 'stretch', label: 'Uzat' },
    { value: 'cover', label: 'Kapla (kırp)' },
  ],
  get: (c) => getImageConfig(c).scale,
  set: (c, v) => imageEdit(c, configureImage(c, { scale: IMAGE_SCALES.includes(v as ImageScale) ? (v as ImageScale) : 'fit' })),
};

const imageDataSizeAttr: AttrDef = {
  key: 'imageDataSize',
  label: 'Veri boyutu',
  kind: 'info',
  title: 'Gömülü resmin devre dosyasında kapladığı yer (dosyaya yazılmaz)',
  get: (c) => imageDataSize(getImageConfig(c).src),
};

const IMAGE_LICENSE_LABELS: Record<string, string> = { Unspecified: 'Belirtilmemiş', Other: 'Diğer' };

const imageLicenseAttr: AttrDef = {
  key: 'imageLicense',
  label: 'Lisans',
  kind: 'select',
  title: 'Resmin lisansı; yalnız bilgi, devreyi etkilemez',
  options: IMAGE_LICENSES.map((l) => ({ value: l, label: IMAGE_LICENSE_LABELS[l] ?? l })),
  get: (c) => getImageConfig(c).license,
  set: (c, v) => imageEdit(c, configureImage(c, { license: IMAGE_LICENSES.includes(String(v)) ? String(v) : 'Unspecified' })),
};

const imageAttributionAttr: AttrDef = {
  key: 'imageAttribution',
  label: 'Atıf',
  kind: 'text',
  title: 'Resmin sahibi ya da kaynağı; yalnız bilgi',
  get: (c) => getImageConfig(c).attribution,
  set: (c, v) => imageEdit(c, configureImage(c, { attribution: String(v) })),
};

// ---- Text (Logisim Base "Text"): every edit keeps the text's anchor point where it is
const textEdit = (c: CircuitComponentInstance, next: CircuitComponentInstance): AttrEdit | null =>
  next.label === c.label && next.x === c.x && next.y === c.y && JSON.stringify(next.state) === JSON.stringify(c.state) ? null : { comp: next };
const textFontPatch = (c: CircuitComponentInstance, patch: Partial<ReturnType<typeof decodeTextFont>>) =>
  textEdit(c, configureText(c, { font: textFontString({ ...decodeTextFont(getTextConfig(c).font), ...patch }) }));

const textTextAttr: AttrDef = {
  key: 'textText',
  label: 'Metin',
  kind: 'multiline',
  title: 'Gösterilen yazı; birden çok satır olabilir',
  singleOnly: true,
  get: (c) => getTextConfig(c).text,
  set: (c, v) => textEdit(c, configureText(c, { text: String(v) })),
};

/** Java's logical fonts first (every Logisim has them), then common ones; a family from a file is kept and listed */
const TEXT_FAMILIES = ['SansSerif', 'Serif', 'Monospaced', 'Dialog', 'DialogInput', 'Arial', 'Times New Roman', 'Courier New', 'Verdana'];

const textFamilyAttr: AttrDef = {
  key: 'textFamily',
  label: 'Yazı tipi',
  kind: 'select',
  title:
    'Yazı tipi ailesi. SansSerif, Serif, Monospaced, Dialog ve DialogInput genel ailelerdir, her bilgisayarda karşılığı bulunur; başka bir aile o bilgisayarda yüklü değilse yerine genel bir yazı tipi çizilir',
  options: (c) => {
    const cur = decodeTextFont(getTextConfig(c).font).family;
    return [...TEXT_FAMILIES, ...(TEXT_FAMILIES.includes(cur) ? [] : [cur])].map((f) => ({ value: f, label: f }));
  },
  get: (c) => decodeTextFont(getTextConfig(c).font).family,
  set: (c, v) => textFontPatch(c, { family: String(v) }),
};

const textStyleAttr: AttrDef = {
  key: 'textStyle',
  label: 'Stil',
  kind: 'buttons',
  title: 'Düz, kalın, eğik ya da kalın eğik',
  options: [
    { value: 'plain', label: 'Düz' },
    { value: 'bold', label: 'Kalın' },
    { value: 'italic', label: 'Eğik' },
    { value: 'bolditalic', label: 'K+E' },
  ],
  get: (c) => decodeTextFont(getTextConfig(c).font).style,
  set: (c, v) => (TEXT_FONT_STYLES.includes(v as TextFontStyle) ? textFontPatch(c, { style: v as TextFontStyle }) : null),
};

export const TEXT_SIZE_MAX = 400;
const textSizeAttr: AttrDef = {
  key: 'textSize',
  label: 'Boyut',
  kind: 'int',
  title: `Yazı boyutu, punto (1-${TEXT_SIZE_MAX})`,
  get: (c) => decodeTextFont(getTextConfig(c).font).size,
  set: (c, v) => textFontPatch(c, { size: Math.max(1, Math.min(TEXT_SIZE_MAX, Math.round(Number(v)) || 1)) }),
};

const textColorAttr: AttrDef = {
  key: 'textColor',
  label: 'Renk',
  kind: 'buttons',
  title: 'Yazının rengi',
  options: (c) =>
    colorChoices(
      [
        { value: TEXT_DEFAULT_COLOR, label: 'Siyah', swatch: TEXT_DEFAULT_COLOR },
        { value: '#ff0000', label: 'Kırmızı', swatch: '#ff0000' },
        { value: '#0000ff', label: 'Mavi', swatch: '#0000ff' },
        { value: '#008000', label: 'Yeşil', swatch: '#008000' },
        { value: '#808080', label: 'Gri', swatch: '#808080' },
        { value: '#ffffff', label: 'Beyaz', swatch: '#ffffff' },
      ],
      c.state.textColor
    ),
  get: (c) => getTextConfig(c).color,
  set: (c, v) => textEdit(c, configureText(c, { color: String(v) })),
};

const textHAlignAttr: AttrDef = {
  key: 'textHAlign',
  label: 'Yatay hizalama',
  kind: 'buttons',
  title: 'Yazının yerinde duran noktası: sol kenarı, ortası ya da sağ kenarı',
  options: [
    { value: 'left', label: 'Sol' },
    { value: 'center', label: 'Orta' },
    { value: 'right', label: 'Sağ' },
  ],
  get: (c) => getTextConfig(c).halign,
  set: (c, v) => textEdit(c, configureText(c, { halign: v as TextHAlign })),
};

const textVAlignAttr: AttrDef = {
  key: 'textVAlign',
  label: 'Dikey hizalama',
  kind: 'buttons',
  title: 'Yazının yerinde duran noktası: üstü, ortası, taban çizgisi ya da altı',
  options: [
    { value: 'top', label: 'Üst' },
    { value: 'center', label: 'Orta' },
    { value: 'base', label: 'Taban' },
    { value: 'bottom', label: 'Alt' },
  ],
  get: (c) => getTextConfig(c).valign,
  set: (c, v) => textEdit(c, configureText(c, { valign: v as TextVAlign })),
};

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
