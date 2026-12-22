// Compact variants of the most used parts (small LED, push button, clock, probe, gates, 7-segment display): the base
// part's definition with another id, a smaller body, its own pin points and drawing. Every behaviour hook (kernel,
// simulate / drive, click, IC port, HDL, formula, chronogram, test, FPGA) is the base part's, so a variant behaves
// exactly as its base; only the geometry and the look differ.
//
// The variant's texts are the base part's (attribute labels, HDL notes) with its own "meta" (name, toolbox name,
// badge, description) on top. The base module must be imported before the variant's module registers it.
import i18n, { registerNamespace, SUPPORTED_LANGUAGES } from '../../i18n';
import type { PartId } from '../ids';
import { getPart, partNamespace, registerPart, type PartDefinition } from '../registry';

type Texts = { meta: Record<string, string> };

/** What a variant replaces of its base part: at least its id and drawing, usually its size and pins */
export type CompactOverrides = Partial<PartDefinition> & Pick<PartDefinition, 'id' | 'draw'>;

/** Registers the compact variant `over.id` of the registered part `baseId`, with its own name texts */
export function registerCompactVariant(baseId: PartId, over: CompactOverrides, own: { en: Texts; tr: Texts }): PartDefinition {
  const base = getPart(baseId);
  if (!base) throw new Error(`Compact variant "${over.id}": base part "${baseId}" is not registered yet`);
  const def: PartDefinition = { ...base, ...over, variantOf: baseId };
  const dict: Partial<Record<(typeof SUPPORTED_LANGUAGES)[number], Record<string, unknown>>> = {};
  for (const lng of SUPPORTED_LANGUAGES) {
    const baseTexts = (i18n.getResourceBundle(lng, partNamespace(baseId)) as Record<string, unknown> | undefined) ?? {};
    dict[lng] = { ...baseTexts, meta: own[lng].meta };
  }
  registerNamespace(partNamespace(over.id), dict);
  registerPart(def);
  return def;
}
