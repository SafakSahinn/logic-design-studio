/**
 * The example gallery's categories, in the order the gallery shows them: from single gates up to what runs on a
 * processor, the gate-level builds last. Both galleries (the desktop window and the web page's strip) use this list,
 * and the presets are listed in this order (utils/circuitEngine sorts them by it, keeping their own order within a
 * category).
 */
export const PRESET_CATEGORY_IDS = [
  'basic',
  'arithmetic',
  'sequential',
  'bus',
  'music_graphics',
  'serial',
  'processor',
  'games',
  'os_machine',
  'gate_level',
] as const;

export type PresetCategory = (typeof PRESET_CATEGORY_IDS)[number];

export interface PresetCategoryInfo {
  id: PresetCategory;
  /** Locale key of its name (canvasLocales) */
  labelKey: string;
  /** Toolbox icon of its filter button (components/icons/toolboxIcons) */
  icon: string;
  /** Classes of the category badge on a card */
  badge: string;
}

export const PRESET_CATEGORIES: readonly PresetCategoryInfo[] = [
  { id: 'basic', labelKey: 'gallery.catBasic', icon: 'gates', badge: 'bg-emerald-500/15 text-emerald-500' },
  { id: 'arithmetic', labelKey: 'gallery.catArithmetic', icon: 'arithmetic', badge: 'bg-blue-500/15 text-blue-500' },
  { id: 'sequential', labelKey: 'gallery.catSequential', icon: 'memory', badge: 'bg-purple-500/15 text-purple-500' },
  { id: 'bus', labelKey: 'gallery.catBus', icon: 'bus', badge: 'bg-indigo-500/15 text-indigo-500' },
  { id: 'music_graphics', labelKey: 'gallery.catMedia', icon: 'displays', badge: 'bg-pink-500/15 text-pink-500' },
  { id: 'serial', labelKey: 'gallery.catSerial', icon: 'terminal', badge: 'bg-cyan-500/15 text-cyan-500' },
  { id: 'processor', labelKey: 'gallery.catProcessor', icon: 'soc', badge: 'bg-orange-500/15 text-orange-500' },
  { id: 'games', labelKey: 'gallery.catGames', icon: 'games', badge: 'bg-amber-500/15 text-amber-500' },
  { id: 'os_machine', labelKey: 'gallery.catOsMachine', icon: 'osmachine', badge: 'bg-red-500/15 text-red-500' },
  { id: 'gate_level', labelKey: 'gallery.catGateLevel', icon: 'gatelevel', badge: 'bg-teal-500/15 text-teal-500' },
];

/** The category's entry; a preset without one is basic */
export function presetCategoryInfo(id: PresetCategory | undefined): PresetCategoryInfo {
  return PRESET_CATEGORIES.find((c) => c.id === (id ?? 'basic')) ?? PRESET_CATEGORIES[0];
}

/** The category's place in the gallery's order */
export function presetCategoryRank(id: PresetCategory | undefined): number {
  return PRESET_CATEGORY_IDS.indexOf(id ?? 'basic');
}
