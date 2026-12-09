// Texts of the TTL chips (Aşama 7f-1a): chip titles and descriptions, toolbox group titles, attribute rows, pin tooltips,
// analysis rows and HDL notes, in one shared namespace. Every chip part also gets its own namespace (meta, attributes)
// built from these dictionaries by chipTexts().
import i18n, { registerNamespace } from '../../i18n';
import type { TtlChip, TtlGroup } from './chips';
import type { TtlChipId } from './ids';
import en from './locales/en.json';
import tr from './locales/tr.json';

export const TTL_NAMESPACE = 'part.ttl';
registerNamespace(TTL_NAMESPACE, { en, tr });

type Dict = typeof en;

/** Text of the shared TTL namespace in the current UI language (with values filled in) */
export const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${TTL_NAMESPACE}:${key}`, params);

/** Short title of a chip in the current UI language, e.g. "Quad 2-input NAND gate" */
export const ttlTitle = (id: TtlChipId): string => t(`chip.${id}.title`);

/** Title of a toolbox group in the current UI language */
export const ttlGroupTitle = (group: TtlGroup): string => t(`group.${group}`);

/** Fills {{name}} placeholders in one pass (an inserted text is not read again) */
const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/{{(\w+)}}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));

/** Texts of a chip's own namespace in one language: its name, description, toolbox entry and attribute rows */
function chipTextsIn(chip: TtlChip, d: Dict): Record<string, unknown> {
  const { title, description } = d.chip[chip.id];
  const attributes: Record<string, unknown> = {
    ttlVccGnd: d.attributes.ttlVccGnd,
    ttlInternal: d.attributes.ttlInternal,
  };
  if (chip.expire) {
    // 74123: the external R / C rows of both halves
    for (const half of [1, 2]) {
      attributes[`ttlRext${half}`] = { label: `${half}Rext`, title: fill(d.attributes.ttlRext.title, { half }) };
      attributes[`ttlCext${half}`] = { label: `${half}Cext`, title: fill(d.attributes.ttlCext.title, { half }) };
    }
  }
  return {
    meta: {
      name: `${chip.id} ${title}`,
      description: fill(d.meta.description, { pins: chip.pins, vcc: chip.vcc, gnd: chip.gnd, description }),
      toolbox: title,
      badge: chip.id,
    },
    attributes,
  };
}

/** Texts of a chip's own namespace in every UI language */
export const chipTexts = (chip: TtlChip) => ({ en: chipTextsIn(chip, en), tr: chipTextsIn(chip, tr) });
