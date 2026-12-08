// Text (Logisim std/base Text): a text with no pins and no logic; its label is the text it shows. Aşama 5e part, moved
// into the registry in Aşama 7e-11a. Every edit keeps the text's anchor point where it is.
import { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type PartAttrEdit, type PartAttrOption, type PartAttribute } from '../registry';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  TEXT_DEFAULT_COLOR,
  TEXT_FONT_STYLES,
  configureText,
  decodeTextFont,
  getTextConfig,
  textFontString,
  textLayout,
  type TextFontStyle,
  type TextHAlign,
  type TextVAlign,
} from './model';
import { t } from './text';

registerNamespace(partNamespace(PART_ID), { en, tr });

/** Largest font size the size row takes */
export const TEXT_SIZE_MAX = 400;

const textEdit = (c: CircuitComponentInstance, next: CircuitComponentInstance): PartAttrEdit | null =>
  next.label === c.label && next.x === c.x && next.y === c.y && JSON.stringify(next.state) === JSON.stringify(c.state) ? null : { comp: next };
const textFontPatch = (c: CircuitComponentInstance, patch: Partial<ReturnType<typeof decodeTextFont>>) =>
  textEdit(c, configureText(c, { font: textFontString({ ...decodeTextFont(getTextConfig(c).font), ...patch }) }));

/** Java's logical fonts first (every Logisim has them), then common ones; a family from a file is kept and listed */
const TEXT_FAMILIES = ['SansSerif', 'Serif', 'Monospaced', 'Dialog', 'DialogInput', 'Arial', 'Times New Roman', 'Courier New', 'Verdana'];

const COLORS: [key: string, color: string][] = [
  ['black', TEXT_DEFAULT_COLOR],
  ['red', '#ff0000'],
  ['blue', '#0000ff'],
  ['green', '#008000'],
  ['grey', '#808080'],
  ['white', '#ffffff'],
];

/** Colour choices of the row; a colour from a .circ file is kept and listed */
const colorChoices = (list: PartAttrOption[], cur: string | undefined): PartAttrOption[] =>
  cur && !list.some((o) => o.value === cur) ? [...list, { value: cur, label: cur, swatch: cur }] : list;

const choices = (key: string, values: readonly string[]) => values.map((value) => ({ value, labelKey: `attributes.${key}.options.${value}` }));

/** CSS font list for Java's logical fonts; another family is tried first, then a sans-serif font */
const cssFamily = (family: string) =>
  ({ SansSerif: 'Arial, Helvetica, sans-serif', Serif: '"Times New Roman", Times, serif', Monospaced: '"Courier New", Courier, monospace', Dialog: 'Arial, Helvetica, sans-serif', DialogInput: '"Courier New", Courier, monospace' })[family] ??
  `"${family}", Arial, sans-serif`;

const attributes: PartAttribute[] = [
  {
    key: 'textText',
    kind: 'multiline',
    singleOnly: true,
    get: (c) => getTextConfig(c).text,
    set: (c, v) => textEdit(c, configureText(c, { text: String(v) })),
  },
  {
    key: 'textFamily',
    kind: 'select',
    options: (c) => {
      const cur = decodeTextFont(getTextConfig(c).font).family;
      return [...TEXT_FAMILIES, ...(TEXT_FAMILIES.includes(cur) ? [] : [cur])].map((f) => ({ value: f, label: f }));
    },
    get: (c) => decodeTextFont(getTextConfig(c).font).family,
    set: (c, v) => textFontPatch(c, { family: String(v) }),
  },
  {
    key: 'textStyle',
    kind: 'buttons',
    options: choices('textStyle', TEXT_FONT_STYLES),
    get: (c) => decodeTextFont(getTextConfig(c).font).style,
    set: (c, v) => (TEXT_FONT_STYLES.includes(v as TextFontStyle) ? textFontPatch(c, { style: v as TextFontStyle }) : null),
  },
  {
    key: 'textSize',
    kind: 'int',
    get: (c) => decodeTextFont(getTextConfig(c).font).size,
    set: (c, v) => textFontPatch(c, { size: Math.max(1, Math.min(TEXT_SIZE_MAX, Math.round(Number(v)) || 1)) }),
  },
  {
    key: 'textColor',
    kind: 'buttons',
    options: (c) =>
      colorChoices(
        COLORS.map(([key, color]) => ({ value: color, labelKey: `attributes.textColor.options.${key}`, swatch: color })),
        c.state.textColor,
      ),
    get: (c) => getTextConfig(c).color,
    set: (c, v) => textEdit(c, configureText(c, { color: String(v) })),
  },
  {
    key: 'textHAlign',
    kind: 'buttons',
    options: choices('textHAlign', ['left', 'center', 'right']),
    get: (c) => getTextConfig(c).halign,
    set: (c, v) => textEdit(c, configureText(c, { halign: v as TextHAlign })),
  },
  {
    key: 'textVAlign',
    kind: 'buttons',
    options: choices('textVAlign', ['top', 'center', 'base', 'bottom']),
    get: (c) => getTextConfig(c).valign,
    set: (c, v) => textEdit(c, configureText(c, { valign: v as TextVAlign })),
  },
];

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: 60,
  height: 30,
  inputs: [],
  outputs: [],
  // the label is the text itself (edited in the text row), drawn by the body
  noLabel: true,
  size: (comp) => {
    const l = textLayout(getTextConfig(comp));
    return { width: l.width, height: l.height };
  },
  // Logisim Text: plain text, no frame; each line placed in the box like evolution's GraphicsUtil.drawText (the box is
  // the estimated text block, the anchor is where halign / valign put it). Selection draws the box; an empty text
  // shows a grey placeholder so it can still be found
  draw(comp, { cadTheme, isSelected }) {
    const cfg = getTextConfig(comp);
    const l = textLayout(cfg);
    const { family, style, size } = l.font;
    // black text would vanish on the dark canvas: the default colour is drawn light there
    const fill = l.placeholder ? '#94a3b8' : cfg.color === TEXT_DEFAULT_COLOR && cadTheme === 'dark' ? '#e2e8f0' : cfg.color;
    const tx = cfg.halign === 'left' ? 4 : cfg.halign === 'right' ? l.width - 4 : l.width / 2;
    const lines = l.placeholder ? [t('body.placeholder')] : l.lines;
    return (
      <g>
        <title>{l.placeholder ? t('body.empty') : t('body.title', { family, style, size })}</title>
        <rect
          x={0}
          y={0}
          width={l.width}
          height={l.height}
          fill="transparent"
          stroke={isSelected ? '#2563eb' : l.placeholder ? '#cbd5e1' : 'none'}
          strokeWidth={isSelected ? 1.5 : 1}
          strokeDasharray={isSelected ? undefined : '4,3'}
        />
        <text
          x={tx}
          textAnchor={cfg.halign === 'left' ? 'start' : cfg.halign === 'right' ? 'end' : 'middle'}
          fill={fill}
          fontFamily={cssFamily(family)}
          fontSize={size}
          fontWeight={style === 'bold' || style === 'bolditalic' ? 'bold' : 'normal'}
          fontStyle={style === 'italic' || style === 'bolditalic' || l.placeholder ? 'italic' : 'normal'}
          className="select-none"
          style={{ whiteSpace: 'pre' }}
        >
          {lines.map((line, i) => (
            <tspan key={i} x={tx} y={4 + size * i + size * 0.8}>
              {line}
            </tspan>
          ))}
        </text>
        {isSelected && <circle cx={l.ax} cy={l.ay} r={2} fill="#2563eb" />}
      </g>
    );
  },
  // evolution's order (text, font, color, halign, valign); the font is split into family / style / size
  attributes,
  hdlIo: { role: 'passive' },
  analysis: { role: 'none', noDelay: true },
});
