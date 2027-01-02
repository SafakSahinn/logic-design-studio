import type {
  CircuitComponentInstance,
  CircuitWire,
  CustomSubcircuit,
  SubcircuitPortDefinition,
} from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { summarizeBits } from '../types/logic';
import { simulateCircuit } from './circuitEngine';
import { isPurePart, pureLoopIn, pureReach } from './topology';
import { createComponentInstance, updatePinPositions } from './componentModel';
import { getInternalWires, snapTo10 } from './wiringEngine';
import { getPart, type InnerCircuit, type InnerPortReader } from '../parts';
import { upgradeLegacySubcircuit } from './legacyMemory';
import { chipWidthOf } from '../parts/subcircuit/chip';
import { projectReplacer, projectReviver } from './projectCodec';
import { te } from './engineText';
import { builtinIcText, FROM_DICT, localizeParts } from './presetText';
import { currentLanguage, SUPPORTED_LANGUAGES, type Language } from '../i18n';

const SUBCIRCUITS_STORAGE_KEY = 'logicdesign_custom_subcircuits_v1';

// Global runtime registry for fast access during simulation
const runtimeSubcircuits = new Map<string, CustomSubcircuit>();
/** Counts every change to the registry: worked-out IC purity (subcircuitIsPure) stays valid while it stands */
let definitionsVersion = 0;
/**
 * Counts the library's edits (a definition registered, saved or deleted here, or the stored library written in
 * another window), not its reloads: an id a reload did not find is looked for again after one
 */
let libraryEdits = 0;
function putDefinition(id: string, def: CustomSubcircuit, reload = false): void {
  runtimeSubcircuits.set(id, def);
  definitionsVersion++;
  if (!reload) libraryEdits++;
}
/** Changes on every definition added, replaced or removed (the simulation worker posts the library again then) */
export const subcircuitDefinitionsVersion = (): number => definitionsVersion;
function dropDefinition(id: string): void {
  runtimeSubcircuits.delete(id);
  definitionsVersion++;
  libraryEdits++;
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === SUBCIRCUITS_STORAGE_KEY || e.key === null) libraryEdits++;
  });
}

/** Inner parts of the starter ICs as the code builds them (labels written FROM_DICT not filled in yet) */
const builtinParts = new Map<string, CircuitComponentInstance[]>();

/**
 * A starter IC with its name, description and inner labels in the current UI language (utils/presetLocales, 7f-2b);
 * the inner parts are made once per language
 */
function withBuiltinTexts(def: CustomSubcircuit): CustomSubcircuit {
  builtinParts.set(def.id, def.components);
  const parts = new Map<Language, CircuitComponentInstance[]>();
  const getter = (get: () => unknown): PropertyDescriptor => ({ get, enumerable: true, configurable: true });
  // redefining the keys keeps their place, so a saved copy has the same key order as before
  return Object.defineProperties(
    { ...def },
    {
      name: getter(() => builtinIcText(def.id).name),
      description: getter(() => builtinIcText(def.id).description),
      components: getter(() => {
        const language = currentLanguage();
        let localized = parts.get(language);
        if (!localized) {
          localized = localizeParts(def.components, builtinIcText(def.id, language));
          parts.set(language, localized);
        }
        return localized;
      }),
    }
  );
}

/**
 * A saved copy of a starter IC that nobody changed (the whole library is saved with the starter ICs in it, in the
 * language of that moment): it equals the starter IC in one of the languages
 */
function isUnchangedBuiltin(saved: CustomSubcircuit, def: CustomSubcircuit): boolean {
  const raw = builtinParts.get(def.id);
  if (!raw) return false;
  const json = JSON.stringify(saved, projectReplacer);
  return SUPPORTED_LANGUAGES.some((language) => {
    const text = builtinIcText(def.id, language);
    const copy = { ...def, name: text.name, description: text.description, components: localizeParts(raw, text) };
    return JSON.stringify(copy, projectReplacer) === json;
  });
}

// Starter built-in custom IC 1: 1-Bit Full Adder
function createDefaultFullAdder(): CustomSubcircuit {
  const swA = { ...createComponentInstance('switch', 40, 60, 'A'), id: 'fa_sw_a' };
  const swB = { ...createComponentInstance('switch', 40, 140, 'B'), id: 'fa_sw_b' };
  const swCin = { ...createComponentInstance('switch', 40, 220, 'Cin'), id: 'fa_sw_cin' };

  const xor1 = { ...createComponentInstance('xor', 180, 80, 'XOR 1'), id: 'fa_xor1' };
  const and1 = { ...createComponentInstance('and', 180, 180, 'AND 1'), id: 'fa_and1' };

  const xor2 = { ...createComponentInstance('xor', 320, 100, 'XOR 2'), id: 'fa_xor2' };
  const and2 = { ...createComponentInstance('and', 320, 200, 'AND 2'), id: 'fa_and2' };

  const or1 = { ...createComponentInstance('or', 440, 220, 'OR 1'), id: 'fa_or1' };

  const ledS = { ...createComponentInstance('led', 560, 100, FROM_DICT), id: 'fa_led_s' };
  const ledCout = { ...createComponentInstance('led', 560, 220, FROM_DICT), id: 'fa_led_cout' };

  const comps = [swA, swB, swCin, xor1, and1, xor2, and2, or1, ledS, ledCout].map(updatePinPositions);

  const wires: CircuitWire[] = [
    { id: 'w1', fromCompId: 'fa_sw_a', fromPinId: 'fa_sw_a_out', toCompId: 'fa_xor1', toPinId: 'fa_xor1_in0', value: 0 },
    { id: 'w2', fromCompId: 'fa_sw_b', fromPinId: 'fa_sw_b_out', toCompId: 'fa_xor1', toPinId: 'fa_xor1_in1', value: 0 },
    { id: 'w3', fromCompId: 'fa_sw_a', fromPinId: 'fa_sw_a_out', toCompId: 'fa_and1', toPinId: 'fa_and1_in0', value: 0 },
    { id: 'w4', fromCompId: 'fa_sw_b', fromPinId: 'fa_sw_b_out', toCompId: 'fa_and1', toPinId: 'fa_and1_in1', value: 0 },

    { id: 'w5', fromCompId: 'fa_xor1', fromPinId: 'fa_xor1_out', toCompId: 'fa_xor2', toPinId: 'fa_xor2_in0', value: 0 },
    { id: 'w6', fromCompId: 'fa_sw_cin', fromPinId: 'fa_sw_cin_out', toCompId: 'fa_xor2', toPinId: 'fa_xor2_in1', value: 0 },

    { id: 'w7', fromCompId: 'fa_xor1', fromPinId: 'fa_xor1_out', toCompId: 'fa_and2', toPinId: 'fa_and2_in0', value: 0 },
    { id: 'w8', fromCompId: 'fa_sw_cin', fromPinId: 'fa_sw_cin_out', toCompId: 'fa_and2', toPinId: 'fa_and2_in1', value: 0 },

    { id: 'w9', fromCompId: 'fa_xor2', fromPinId: 'fa_xor2_out', toCompId: 'fa_led_s', toPinId: 'fa_led_s_in', value: 0 },

    { id: 'w10', fromCompId: 'fa_and1', fromPinId: 'fa_and1_out', toCompId: 'fa_or1', toPinId: 'fa_or1_in0', value: 0 },
    { id: 'w11', fromCompId: 'fa_and2', fromPinId: 'fa_and2_out', toCompId: 'fa_or1', toPinId: 'fa_or1_in1', value: 0 },
    { id: 'w12', fromCompId: 'fa_or1', fromPinId: 'fa_or1_out', toCompId: 'fa_led_cout', toPinId: 'fa_led_cout_in', value: 0 },
  ];

  const ports: SubcircuitPortDefinition[] = [
    { id: 'p_in_a', name: 'A', type: 'input', targetCompId: 'fa_sw_a', targetPinId: 'fa_sw_a_out' },
    { id: 'p_in_b', name: 'B', type: 'input', targetCompId: 'fa_sw_b', targetPinId: 'fa_sw_b_out' },
    { id: 'p_in_cin', name: 'Cin', type: 'input', targetCompId: 'fa_sw_cin', targetPinId: 'fa_sw_cin_out' },
    { id: 'p_out_s', name: 'S', type: 'output', targetCompId: 'fa_led_s', targetPinId: 'fa_led_s_in' },
    { id: 'p_out_cout', name: 'Cout', type: 'output', targetCompId: 'fa_led_cout', targetPinId: 'fa_led_cout_in' },
  ];

  return withBuiltinTexts({
    id: 'sub_builtin_full_adder',
    name: FROM_DICT,
    chipCode: 'IC-FA01',
    description: FROM_DICT,
    category: 'custom',
    color: '#3b82f6',
    width: 130,
    height: 94,
    ports,
    components: comps,
    wires,
    createdAt: 1700000000000,
  });
}

// Starter built-in custom IC 2: 2:1 Multiplexer
function createDefaultMux2(): CustomSubcircuit {
  const swD0 = { ...createComponentInstance('switch', 40, 60, 'D0'), id: 'mux_sw_d0' };
  const swD1 = { ...createComponentInstance('switch', 40, 140, 'D1'), id: 'mux_sw_d1' };
  const swSel = { ...createComponentInstance('switch', 40, 220, 'S'), id: 'mux_sw_sel' };

  const notSel = { ...createComponentInstance('not', 180, 220, 'NOT S'), id: 'mux_not' };
  const and0 = { ...createComponentInstance('and', 280, 70, 'AND D0'), id: 'mux_and0' };
  const and1 = { ...createComponentInstance('and', 280, 170, 'AND D1'), id: 'mux_and1' };
  const orOut = { ...createComponentInstance('or', 420, 120, 'OR Y'), id: 'mux_or' };
  const ledY = { ...createComponentInstance('led', 540, 120, FROM_DICT), id: 'mux_led_y' };

  const comps = [swD0, swD1, swSel, notSel, and0, and1, orOut, ledY].map(updatePinPositions);

  const wires: CircuitWire[] = [
    { id: 'w1', fromCompId: 'mux_sw_sel', fromPinId: 'mux_sw_sel_out', toCompId: 'mux_not', toPinId: 'mux_not_in', value: 0 },
    { id: 'w2', fromCompId: 'mux_sw_d0', fromPinId: 'mux_sw_d0_out', toCompId: 'mux_and0', toPinId: 'mux_and0_in0', value: 0 },
    { id: 'w3', fromCompId: 'mux_not', fromPinId: 'mux_not_out', toCompId: 'mux_and0', toPinId: 'mux_and0_in1', value: 0 },
    { id: 'w4', fromCompId: 'mux_sw_d1', fromPinId: 'mux_sw_d1_out', toCompId: 'mux_and1', toPinId: 'mux_and1_in0', value: 0 },
    { id: 'w5', fromCompId: 'mux_sw_sel', fromPinId: 'mux_sw_sel_out', toCompId: 'mux_and1', toPinId: 'mux_and1_in1', value: 0 },
    { id: 'w6', fromCompId: 'mux_and0', fromPinId: 'mux_and0_out', toCompId: 'mux_or', toPinId: 'mux_or_in0', value: 0 },
    { id: 'w7', fromCompId: 'mux_and1', fromPinId: 'mux_and1_out', toCompId: 'mux_or', toPinId: 'mux_or_in1', value: 0 },
    { id: 'w8', fromCompId: 'mux_or', fromPinId: 'mux_or_out', toCompId: 'mux_led_y', toPinId: 'mux_led_y_in', value: 0 },
  ];

  const ports: SubcircuitPortDefinition[] = [
    { id: 'p_in_d0', name: 'D0', type: 'input', targetCompId: 'mux_sw_d0', targetPinId: 'mux_sw_d0_out' },
    { id: 'p_in_d1', name: 'D1', type: 'input', targetCompId: 'mux_sw_d1', targetPinId: 'mux_sw_d1_out' },
    { id: 'p_in_s', name: 'S', type: 'input', targetCompId: 'mux_sw_sel', targetPinId: 'mux_sw_sel_out' },
    { id: 'p_out_y', name: 'Y', type: 'output', targetCompId: 'mux_led_y', targetPinId: 'mux_led_y_in' },
  ];

  return withBuiltinTexts({
    id: 'sub_builtin_mux2',
    name: FROM_DICT,
    chipCode: 'IC-MUX01',
    description: FROM_DICT,
    category: 'custom',
    color: '#8b5cf6',
    width: 124,
    height: 94,
    ports,
    components: comps,
    wires,
    createdAt: 1700000001000,
  });
}

// Starter built-in custom IC 3: SR Latch (NAND)
function createDefaultSRLatch(): CustomSubcircuit {
  const swS = { ...createComponentInstance('switch', 40, 60, "S'"), id: 'sr_sw_s', state: { on: true } };
  const swR = { ...createComponentInstance('switch', 40, 180, "R'"), id: 'sr_sw_r', state: { on: true } };

  const nand1 = { ...createComponentInstance('nand', 200, 70, 'NAND 1'), id: 'sr_nand1' };
  const nand2 = { ...createComponentInstance('nand', 200, 170, 'NAND 2'), id: 'sr_nand2' };

  const ledQ = { ...createComponentInstance('led', 360, 70, 'Q'), id: 'sr_led_q' };
  const ledQbar = { ...createComponentInstance('led', 360, 170, "Q'"), id: 'sr_led_qbar' };

  const comps = [swS, swR, nand1, nand2, ledQ, ledQbar].map(updatePinPositions);

  const wires: CircuitWire[] = [
    { id: 'w1', fromCompId: 'sr_sw_s', fromPinId: 'sr_sw_s_out', toCompId: 'sr_nand1', toPinId: 'sr_nand1_in0', value: 1 },
    { id: 'w2', fromCompId: 'sr_nand2', fromPinId: 'sr_nand2_out', toCompId: 'sr_nand1', toPinId: 'sr_nand1_in1', value: 0 },

    { id: 'w3', fromCompId: 'sr_nand1', fromPinId: 'sr_nand1_out', toCompId: 'sr_nand2', toPinId: 'sr_nand2_in0', value: 1 },
    { id: 'w4', fromCompId: 'sr_sw_r', fromPinId: 'sr_sw_r_out', toCompId: 'sr_nand2', toPinId: 'sr_nand2_in1', value: 1 },

    { id: 'w5', fromCompId: 'sr_nand1', fromPinId: 'sr_nand1_out', toCompId: 'sr_led_q', toPinId: 'sr_led_q_in', value: 1 },
    { id: 'w6', fromCompId: 'sr_nand2', fromPinId: 'sr_nand2_out', toCompId: 'sr_led_qbar', toPinId: 'sr_led_qbar_in', value: 0 },
  ];

  const ports: SubcircuitPortDefinition[] = [
    { id: 'p_in_s', name: "S'", type: 'input', targetCompId: 'sr_sw_s', targetPinId: 'sr_sw_s_out' },
    { id: 'p_in_r', name: "R'", type: 'input', targetCompId: 'sr_sw_r', targetPinId: 'sr_sw_r_out' },
    { id: 'p_out_q', name: 'Q', type: 'output', targetCompId: 'sr_led_q', targetPinId: 'sr_led_q_in' },
    { id: 'p_out_qb', name: "Q'", type: 'output', targetCompId: 'sr_led_qbar', targetPinId: 'sr_led_qbar_in' },
  ];

  return withBuiltinTexts({
    id: 'sub_builtin_sr_latch',
    name: FROM_DICT,
    chipCode: 'IC-SR01',
    description: FROM_DICT,
    category: 'custom',
    color: '#059669',
    width: 124,
    height: 94,
    ports,
    components: comps,
    wires,
    createdAt: 1700000002000,
  });
}

/**
 * Initialize subcircuit registry from built-ins and localStorage
 */
export function initSubcircuits(): CustomSubcircuit[] {
  const defaults = [createDefaultFullAdder(), createDefaultMux2(), createDefaultSRLatch()];
  defaults.forEach((def) => putDefinition(def.id, def, true));
  storedNotLoaded = [];

  try {
    // (none in the simulation worker: the page posts it the definitions it knows)
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(SUBCIRCUITS_STORAGE_KEY);
    if (raw) {
      const parsed: CustomSubcircuit[] = JSON.parse(raw, projectReviver);
      if (Array.isArray(parsed)) {
        parsed.forEach((item) => {
          // an unchanged saved starter IC gives way to the built-in one, which follows the UI language
          const builtin = defaults.find((def) => def.id === item?.id);
          if (builtin && isUnchangedBuiltin(item, builtin)) return;
          // an old-rule RAM / ROM inside is converted (saved so the next time the library is written)
          if (!item || !item.id) return;
          if (!Array.isArray(item.components)) {
            putDefinition(item.id, item, true);
            return;
          }
          try {
            putDefinition(item.id, upgradeLegacySubcircuit(item).def, true);
          } catch {
            // The converter is not set up yet (a lookup while the modules load): converted on the next lookup
            storedNotLoaded.push(item);
          }
        });
      }
    }
  } catch (e) {
    console.error('Failed to load subcircuits from localStorage', e);
  }

  return Array.from(runtimeSubcircuits.values());
}

/**
 * Get all available subcircuit definitions
 */
export function getAllSubcircuits(): CustomSubcircuit[] {
  if (runtimeSubcircuits.size === 0) {
    return initSubcircuits();
  }
  loadStoredLater();
  return Array.from(runtimeSubcircuits.values());
}

/**
 * Stored ICs a load could not convert yet: the first lookup can come while the modules are still being set up (a
 * preset built at load time sizes its chips), before the old-file converter is ready. They are converted and added on
 * the next lookup or write, so a write never drops them from the stored library; an id registered meanwhile keeps its
 * newer definition
 */
let storedNotLoaded: CustomSubcircuit[] = [];
function loadStoredLater(beforeWrite = false): void {
  if (storedNotLoaded.length === 0) return;
  const items = storedNotLoaded;
  storedNotLoaded = [];
  for (const item of items) {
    if (runtimeSubcircuits.has(item.id)) continue;
    try {
      putDefinition(item.id, upgradeLegacySubcircuit(item).def, true);
    } catch (e) {
      // Still not ready: tried again on the next lookup. Before a write it is added as stored, so the write keeps it
      if (!beforeWrite) {
        storedNotLoaded.push(item);
        continue;
      }
      console.error('Failed to convert a stored subcircuit', e);
      putDefinition(item.id, item, true);
    }
  }
}
/** The registry, loaded: from storage when empty, with the stored ICs a first load could not convert */
function ensureLoaded(beforeWrite = false): void {
  if (runtimeSubcircuits.size === 0) initSubcircuits();
  else loadStoredLater(beforeWrite);
}

/** Ids a reload did not find, with libraryEdits then: not reloaded for again until the library is edited */
const missingAfterReload = new Map<string, number>();

/**
 * Lookup a subcircuit by its ID (an unknown id reloads the library once, not on every lookup: an instance of a
 * deleted IC asks in every slice, and a reload gives every definition a new object, worked out again for purity)
 */
export function getSubcircuitDefinition(id: string): CustomSubcircuit | undefined {
  loadStoredLater();
  if (!runtimeSubcircuits.has(id) && missingAfterReload.get(id) !== libraryEdits) {
    initSubcircuits();
    if (!runtimeSubcircuits.has(id)) missingAfterReload.set(id, libraryEdits);
  }
  return runtimeSubcircuits.get(id);
}

/**
 * Lookup without reloading storage for an unknown id (geometry asks on every pin update); the registry is
 * loaded once when empty
 */
export function peekSubcircuitDefinition(id: string | undefined): CustomSubcircuit | undefined {
  if (!id) return undefined;
  ensureLoaded();
  return runtimeSubcircuits.get(id);
}

/** Make a definition known for this run without saving it (the .circ importer, before the app keeps them) */
export function registerSubcircuit(subDef: CustomSubcircuit): void {
  ensureLoaded();
  putDefinition(subDef.id, subDef);
}

/**
 * The IC definitions a preset brings (CircuitPreset.subcircuits): the ones the library does not have yet are saved,
 * with their name and description in the current UI language when the dictionary has them (utils/presetLocales
 * builtinIcs). Returns how many were added. A preset IC that changed gets a new id, so an edited or older copy in
 * the library is never overwritten.
 */
export function installPresetSubcircuits(defs: readonly CustomSubcircuit[] | undefined): number {
  if (!defs?.length) return 0;
  // the library is read from storage once and written once: per IC (a lookup of an unknown id reloads it, a save
  // writes all of it) the gate-level presets' ~60 ICs took about 0.8 s to open (2026-12-25)
  ensureLoaded(true);
  let missing = defs.filter((def) => !runtimeSubcircuits.has(def.id));
  if (missing.length) {
    initSubcircuits(); // (another window may have saved some of them meanwhile)
    loadStoredLater(true);
    missing = missing.filter((def) => !runtimeSubcircuits.has(def.id));
  }
  for (const def of missing) {
    const text = builtinIcText(def.id);
    putDefinition(def.id, text ? { ...def, name: text.name, description: text.description } : def);
  }
  if (missing.length) persistLibrary();
  return missing.length;
}

/**
 * The ICs `circuits` use (nested ones too) that the library does not have, taken back from the presets that ship them
 * (the RV32I templates' unit ICs): a saved session or a file without its ICs, after the stored library was lost, runs
 * again instead of holding dead chips. Returns how many were added; an IC no preset ships stays missing.
 */
export function installMissingPresetSubcircuits(
  circuits: readonly (readonly CircuitComponentInstance[] | undefined)[],
  presets: readonly { subcircuits?: readonly CustomSubcircuit[] }[]
): number {
  ensureLoaded(true);
  let shipped: Map<string, CustomSubcircuit> | undefined;
  const found = new Map<string, CustomSubcircuit>();
  const seen = new Set<string>();
  const walk = (list: readonly CircuitComponentInstance[]) => {
    for (const c of list) {
      const id = c.type === 'subcircuit' ? (c.state.subcircuitId as string | undefined) : undefined;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      let def = runtimeSubcircuits.get(id);
      if (!def) {
        if (!shipped) {
          shipped = new Map();
          for (const p of presets) for (const d of p.subcircuits ?? []) if (!shipped.has(d.id)) shipped.set(d.id, d);
        }
        def = shipped.get(id);
        if (!def) continue;
        found.set(id, def);
      }
      if (Array.isArray(def.components)) walk(def.components);
    }
  };
  for (const list of circuits) if (list) walk(list);
  return found.size ? installPresetSubcircuits([...found.values()]) : 0;
}

/**
 * Save / persist a new or updated custom subcircuit
 */
export function saveCustomSubcircuit(subDef: CustomSubcircuit): void {
  ensureLoaded(true);
  putDefinition(subDef.id, subDef);
  persistLibrary();
}

/** Saves several definitions (new or replacing ones with their ids) and writes the library once */
export function saveCustomSubcircuits(defs: readonly CustomSubcircuit[]): void {
  if (!defs.length) return;
  ensureLoaded(true);
  for (const def of defs) putDefinition(def.id, def);
  persistLibrary();
}

/** Writes the whole library to storage */
function persistLibrary(): void {
  try {
    // Only persist non-builtins or custom-saved ones
    const all = Array.from(runtimeSubcircuits.values());
    if (typeof localStorage !== 'undefined') localStorage.setItem(SUBCIRCUITS_STORAGE_KEY, JSON.stringify(all, projectReplacer));
  } catch (e) {
    console.error('Failed to save subcircuits to localStorage', e);
  }
}

/**
 * Delete a custom subcircuit definition
 */
export function deleteCustomSubcircuit(id: string): void {
  ensureLoaded(true);
  dropDefinition(id);
  try {
    const all = Array.from(runtimeSubcircuits.values());
    if (typeof localStorage !== 'undefined') localStorage.setItem(SUBCIRCUITS_STORAGE_KEY, JSON.stringify(all, projectReplacer));
  } catch (e) {
    console.error('Failed to delete subcircuit from localStorage', e);
  }
}

/** Deletes several custom subcircuit definitions, the library written once (a generation's left-over ICs) */
export function deleteCustomSubcircuits(ids: readonly string[]): void {
  if (!ids.length) return;
  ensureLoaded(true);
  for (const id of ids) dropDefinition(id);
  try {
    const all = Array.from(runtimeSubcircuits.values());
    if (typeof localStorage !== 'undefined') localStorage.setItem(SUBCIRCUITS_STORAGE_KEY, JSON.stringify(all, projectReplacer));
  } catch (e) {
    console.error('Failed to delete subcircuits from localStorage', e);
  }
}

// Ids carry a per-session counter next to the time: many instances are made in the same millisecond (a project
// load, a pasted block), and a random suffix there could repeat and merge two chips into one in the simulation
let subcircuitIdCounter = 1;

/**
 * Create a new CircuitComponentInstance of type 'subcircuit' on the canvas
 */
export function createSubcircuitInstance(
  subDef: CustomSubcircuit,
  x: number,
  y: number,
  customLabel?: string
): CircuitComponentInstance {
  const compId = `comp_sub_${Date.now()}_${subcircuitIdCounter++}`;

  const inPorts = subDef.ports.filter((p) => p.type === 'input');
  const outPorts = subDef.ports.filter((p) => p.type === 'output');

  // Same body width as updatePinPositions/the renderer use for the chip look (chipWidth, 120 unless set; subDef.width
  // is only a library hint); otherwise the outputs would sit off the chip until the next pin update
  const width = chipWidthOf(subDef);

  // Position inputs along the left edge strictly locked to 20px multiples (10px grid)
  const withWidth = <T extends object>(pin: T, port: SubcircuitPortDefinition): T => {
    const w = subcircuitPortWidth(subDef, port);
    return w > 1 ? { ...pin, width: w } : pin;
  };

  const inputs = inPorts.map((port, idx) => {
    const relY = 20 * (idx + 1);
    return withWidth(
      {
        id: `${compId}_${port.id}`,
        name: port.name,
        type: 'input' as const,
        value: 0 as SignalValue,
        x: x,
        y: y + relY,
      },
      port
    );
  });

  // Position outputs along the right edge strictly locked to 20px multiples (10px grid)
  const outputs = outPorts.map((port, idx) => {
    const relY = 20 * (idx + 1);
    return withWidth(
      {
        id: `${compId}_${port.id}`,
        name: port.name,
        type: 'output' as const,
        value: 0 as SignalValue,
        x: x + width,
        y: y + relY,
      },
      port
    );
  });

  const inst: CircuitComponentInstance = {
    id: compId,
    type: 'subcircuit',
    label: customLabel || subDef.name,
    x,
    y,
    inputs,
    outputs,
    state: {
      subcircuitId: subDef.id,
      subcircuitName: subDef.name,
      subcircuitCode: subDef.chipCode || 'IC-CUSTOM',
    },
  };
  // A drawn appearance (not the chip look) puts the pins where its ports are; geometry finds the definition
  // in the registry
  if (runtimeSubcircuits.get(subDef.id) !== subDef && !runtimeSubcircuits.has(subDef.id)) registerSubcircuit(subDef);
  return subDef.appearance && subDef.appearance.style !== 'chip' ? updatePinPositions(inst) : inst;
}

/**
 * Evaluate the internal logic of a custom subcircuit given current external input values
 */
export function evaluateSubcircuit(
  subDef: CustomSubcircuit,
  inputBits: SignalValue[][],
  previous?: { components: CircuitComponentInstance[]; wires: CircuitWire[] }
): SignalValue[][] {
  return evaluateSubcircuitStateful(subDef, inputBits, previous).outputs;
}

// Readers whose width follows their net; as a port their width is the net's
const followsNetWidth = (comp: CircuitComponentInstance) => !!getPart(comp.type)?.net?.widthFollower;

/** The inner pin a port stands for (an LED/probe/buzzer port is its input). */
function portPin(components: CircuitComponentInstance[], port: SubcircuitPortDefinition) {
  const comp = components.find((c) => c.id === port.targetCompId);
  if (!comp) return { comp: undefined, pin: undefined };
  const pin =
    port.type === 'output' && !!getPart(comp.type)?.icOutput
      ? comp.inputs[0]
      : [...comp.inputs, ...comp.outputs].find((p) => p.id === port.targetPinId);
  return { comp, pin };
}

/** Bit width of an IC port: stored when packaged, else the inner pin's own width (definitions made
 * before ports had a width). */
export function subcircuitPortWidth(subDef: CustomSubcircuit, port: SubcircuitPortDefinition): number {
  if (port.width) return port.width;
  return portPin(subDef.components, port).pin?.width ?? 1;
}

/** Ports with their widths filled in from the inner circuit, taking a port's width from its
 * Pin. A part whose width follows its net (probe, tunnel) gets the width of that net. 1 bit stays unset. */
export function withPortWidths(
  ports: SubcircuitPortDefinition[],
  components: CircuitComponentInstance[],
  wires: CircuitWire[]
): SubcircuitPortDefinition[] {
  let settled: CircuitComponentInstance[] | null = null;
  return ports.map((port) => {
    const { comp, pin } = portPin(components, port);
    let w = pin?.width ?? 1;
    if (comp && pin && !pin.width && followsNetWidth(comp)) {
      settled = settled ?? simulateCircuit(components, wires).components;
      const after = portPin(settled, port).pin;
      w = after?.bits?.length ?? 1;
    }
    const { width: _old, ...rest } = port;
    return w > 1 ? { ...rest, width: w } : rest;
  });
}

const PORT_DRIVER_PREFIX = '__port_driver_';

/**
 * The inner circuit of an IC set up for a run: its parts continue from the instance's previous internal state (when
 * it still matches the definition), each input port driven with its outside bits. `drivers` gives, for each input
 * port, the index of the inner part that drives it (-1 when the port has no part).
 */
function buildInnerRun(
  subDef: CustomSubcircuit,
  inputBits: SignalValue[][],
  previous?: { components: CircuitComponentInstance[]; wires: CircuitWire[] }
): { intComps: CircuitComponentInstance[]; intWires: CircuitWire[]; drivers: number[] } {
  const inPorts = subDef.ports.filter((p) => p.type === 'input');

  // Continue from the stored state if it was made from this definition, else start from the template
  const sameShape =
    !!previous &&
    previous.components.length === subDef.components.length &&
    previous.components.every((c, i) => c.id === subDef.components[i].id && c.type === subDef.components[i].type);
  const source = sameShape ? previous!.components : subDef.components;

  // Deep clone components and wires to avoid mutating the template / previous state
  const intComps: CircuitComponentInstance[] = source.map((c) => ({
    ...c,
    inputs: c.inputs.map((p) => ({ ...p })),
    outputs: c.outputs.map((p) => ({ ...p })),
    state: { ...c.state },
  }));
  const intWires: CircuitWire[] = (sameShape ? previous!.wires : subDef.wires).map((w) => ({ ...w }));

  // Drive inputs with the outside values as they are, so x and E reach the parts inside like in
  // (an open port floats inside too)
  const drivers = inPorts.map((port, idx) => {
    const w = subcircuitPortWidth(subDef, port);
    const given = inputBits[idx];
    const bits: SignalValue[] = given && given.length === w ? given : new Array<SignalValue>(w).fill('Z');
    const val = w === 1 ? bits[0] : summarizeBits(bits);
    const ci = intComps.findIndex((c) => c.id === port.targetCompId);
    if (ci < 0) return -1;
    const comp = intComps[ci];

    // An input part (switch, button, clock) drives the outside bits itself
    const ownInput = getPart(comp.type)?.icInput;
    if (ownInput) {
      ownInput(comp, bits);
      return ci;
    }
    // A bare pin as port: writing its value would be undone by net resolution (an undriven net floats),
    // so put a hidden driver on the pin's location for this evaluation
    const pin = [...comp.inputs, ...comp.outputs].find((p) => p.id === port.targetPinId);
    if (!pin) return -1;
    intComps.push({
      id: `${PORT_DRIVER_PREFIX}${idx}`,
      type: 'switch',
      label: '',
      x: pin.x,
      y: pin.y,
      inputs: [],
      outputs: [
        {
          id: `${PORT_DRIVER_PREFIX}${idx}_out`,
          name: 'Q',
          type: 'output',
          value: val,
          x: pin.x,
          y: pin.y,
          ...(w > 1 ? { width: w, bits: [...bits] } : {}),
        },
      ],
      state: w > 1 ? { portBits: [...bits] } : { on: val === 1, portValue: val },
    });
    return intComps.length - 1;
  });
  return { intComps, intWires, drivers };
}

/** A hidden driver buildInnerRun put on a bare pin that is an input port (not part of the inner state) */
export function isPortDriver(comp: CircuitComponentInstance): boolean {
  return comp.id.startsWith(PORT_DRIVER_PREFIX);
}

/**
 * A hidden port driver takes new outside bits (as wide as the port), as buildInnerRun makes it: the compiled kernel
 * keeps an IC's inner circuit from one evaluation to the next and drives its ports again
 */
export function redrivePortDriver(comp: CircuitComponentInstance, bits: SignalValue[]): void {
  const w = bits.length;
  const val = w === 1 ? bits[0] : summarizeBits(bits);
  comp.state = w > 1 ? { portBits: [...bits] } : { on: val === 1, portValue: val };
  const out = comp.outputs[0];
  if (!out) return;
  out.value = val;
  if (w > 1) out.bits = [...bits];
}

/** Input ports that may be these parts: their outside bits replace what the user set (a clock keeps ticking) */
const PURE_PORT_INPUTS = new Set(['switch', 'switchSmall', 'pushbutton', 'pushbuttonSmall']);

type NestedPurity = Map<string, { def: CustomSubcircuit | undefined; pure: boolean; deps: number[][] | undefined }>;
/**
 * Worked-out purity of a definition, with the nested definitions it read and their purity and pureDeps then; its
 * own pureDeps (subcircuitPureDeps) once asked for, valid while the entry is
 */
const purityCache = new WeakMap<CustomSubcircuit, { pure: boolean; nested: NestedPurity; version: number; deps?: number[][] }>();
/** The last pureDeps worked out for a definition: an equal answer worked out again is this array (the same identity) */
const lastDeps = new WeakMap<CustomSubcircuit, number[][]>();
/** Definitions being worked out: one reached again holds itself */
const purityOpen = new Set<CustomSubcircuit>();

/**
 * Fast simulation: an instance of the definition is a pure part (PartDefinition.pure): its outputs follow its inputs
 * alone and settle in one evaluation. Every inner part is pure (a nested IC too), or a switch / push button an input
 * port drives, or a part that only shows or joins (no outputs or passive, no drive, no simulate, no pull); and the
 * pure parts inside form no loop. An IC that holds itself (also through others) is not pure. A clock on an input
 * port counts as not pure. Kept per definition object while the nested definitions stay what they were (checked
 * again only after the registry changed). A nested IC whose definition is not loaded makes it not pure.
 */
export function subcircuitIsPure(def: CustomSubcircuit): boolean {
  if (purityOpen.has(def)) return false;
  purityOpen.add(def);
  try {
    const known = purityCache.get(def);
    if (known?.version === definitionsVersion) return known.pure;
    if (known && [...known.nested].every(([id, n]) => peekSubcircuitDefinition(id) === n.def && (!n.def || (subcircuitIsPure(n.def) === n.pure && subcircuitPureDeps(n.def) === n.deps)))) {
      known.version = definitionsVersion;
      return known.pure;
    }
    const nested: NestedPurity = new Map();
    const pure = workOutPurity(def, nested);
    purityCache.set(def, { pure, nested, version: definitionsVersion });
    return pure;
  } finally {
    purityOpen.delete(def);
  }
}

/**
 * Fast simulation, for a pure definition (subcircuitIsPure): per output port, the input ports (by index among the
 * input ports) whose inner pin reaches the output port's inner pin through wires and pure parts (pureReach), so an
 * IC output wired back into an input it does not read is no loop. Undefined for a definition that is not pure. Kept
 * with its purity; an answer equal to the last one is that same array.
 */
export function subcircuitPureDeps(def: CustomSubcircuit): number[][] | undefined {
  if (!subcircuitIsPure(def)) return undefined;
  const known = purityCache.get(def);
  if (!known) return undefined;
  if (!known.deps) {
    const inPorts = def.ports.filter((p) => p.type === 'input');
    const outPorts = def.ports.filter((p) => p.type === 'output');
    const deps = pureReach(def.components, def.wires, inPorts.map((p) => p.targetPinId), outPorts.map((p) => p.targetPinId));
    const last = lastDeps.get(def);
    known.deps = last && last.length === deps.length && last.every((d, i) => d.join() === deps[i].join()) ? last : deps;
    lastDeps.set(def, known.deps);
  }
  return known.deps;
}

function workOutPurity(def: CustomSubcircuit, nested: NestedPurity): boolean {
  const inputTargets = new Set(def.ports.filter((p) => p.type === 'input').map((p) => p.targetCompId));
  let pure = true;
  for (const c of def.components) {
    const part = getPart(c.type);
    const ok =
      !!part &&
      (isPurePart(c) ||
        (inputTargets.has(c.id) && PURE_PORT_INPUTS.has(c.type)) ||
        (!part.drive && !part.simulate && !part.volatile && !part.inner && !part.net?.pull && !part.net?.pinPull && (c.outputs.length === 0 || !!part.net?.passive)));
    // Every nested IC is read (its purity is part of this one's), also after a part that is not pure
    if (c.type === 'subcircuit' && c.state.subcircuitId) {
      const inner = peekSubcircuitDefinition(c.state.subcircuitId);
      nested.set(c.state.subcircuitId, { def: inner, pure: !!inner && subcircuitIsPure(inner), deps: inner && subcircuitPureDeps(inner) });
    }
    if (!ok) pure = false;
  }
  return pure && !pureLoopIn(def.components, def.wires);
}

/** The inner state an instance keeps: the hidden port drivers are rebuilt every evaluation, only the IC's own parts */
function innerStateOf(components: CircuitComponentInstance[], wires: CircuitWire[]) {
  return { components: components.filter((c) => !c.id.startsWith(PORT_DRIVER_PREFIX)), wires };
}

/**
 * Same as evaluateSubcircuit, but continues from the instance's previous internal state (when it
 * still matches the definition) and returns the new internal state alongside the outputs.
 */
export function evaluateSubcircuitStateful(
  subDef: CustomSubcircuit,
  inputBits: SignalValue[][],
  previous?: { components: CircuitComponentInstance[]; wires: CircuitWire[] }
): {
  /** Bits of each output port, LSB first (one entry for a 1-bit port) */
  outputs: SignalValue[][];
  internal: { components: CircuitComponentInstance[]; wires: CircuitWire[] };
  oscillating: boolean;
} {
  const outPorts = subDef.ports.filter((p) => p.type === 'output');
  const { intComps, intWires } = buildInnerRun(subDef, inputBits, previous);

  // Settle the internal circuit; the whole hierarchy propagates at once, so an oscillation
  // inside is the outer circuit's oscillation too
  const settled = simulateCircuit(intComps, intWires);
  const curComps = settled.components;
  const curWires = settled.wires;

  // Read outputs: a 1-bit port its pin's value, a wide one its bits (an inner net without bits is
  // undriven, x like an undriven output pin)
  const outputs = outPorts.map((port): SignalValue[] => {
    const w = subcircuitPortWidth(subDef, port);
    const { pin } = portPin(curComps, port);
    if (w === 1) return [(pin?.value ?? 0) as SignalValue];
    return pin?.bits && pin.bits.length === w ? [...pin.bits] : new Array<SignalValue>(w).fill('X');
  });
  return {
    outputs,
    internal: innerStateOf(curComps, curWires),
    oscillating: !!settled.oscillating,
  };
}

/**
 * Timed simulation: the inner circuit of an IC instance for one run whose parts join the run's event queue. The
 * input ports are driven as evaluateSubcircuitStateful drives them; each output port is located at its inner pin
 * (portPin), read by the run from the pin's net.
 */
export function openSubcircuitTimed(
  subDef: CustomSubcircuit,
  inputBits: SignalValue[][],
  previous?: { components: CircuitComponentInstance[]; wires: CircuitWire[] }
): Omit<InnerCircuit, 'inputBits' | 'readInputs'> {
  const { intComps, intWires, drivers } = buildInnerRun(subDef, inputBits, previous);
  const outputs = subDef.ports
    .filter((p) => p.type === 'output')
    .map((port): InnerPortReader => {
      const width = subcircuitPortWidth(subDef, port);
      const { comp, pin } = portPin(intComps, port);
      if (!comp || !pin) return { comp: -1, pin: 0, input: true, width };
      const input = comp.inputs.indexOf(pin);
      return input >= 0
        ? { comp: intComps.indexOf(comp), pin: input, input: true, width }
        : { comp: intComps.indexOf(comp), pin: comp.outputs.indexOf(pin), input: false, width };
    });
  return { components: intComps, wires: intWires, inputs: drivers, outputs };
}

/** The inner state an IC instance keeps from where a timed run left its inner circuit */
export function subcircuitInternalState(components: CircuitComponentInstance[], wires: CircuitWire[]) {
  return innerStateOf(components, wires);
}

/**
 * Package a selected group of components & wires into a new CustomSubcircuit and save it to the library
 */
export function packageSelectionIntoSubcircuit(
  name: string,
  chipCode: string,
  description: string,
  selectedComponents: CircuitComponentInstance[],
  allWires: CircuitWire[],
  allComponents: CircuitComponentInstance[] = selectedComponents
): CustomSubcircuit {
  const subDef = buildSubcircuitFromSelection(name, chipCode, description, selectedComponents, allWires, allComponents);
  saveCustomSubcircuit(subDef);
  return subDef;
}

/**
 * The CustomSubcircuit a selection would package into, without saving it (the packaging dialog previews
 * exactly these ports)
 */
export function buildSubcircuitFromSelection(
  name: string,
  chipCode: string,
  description: string,
  selectedComponents: CircuitComponentInstance[],
  allWires: CircuitWire[],
  allComponents: CircuitComponentInstance[] = selectedComponents
): CustomSubcircuit {
  // Internal wiring: every wire cluster that only touches pins of the selection, however many segments it
  // has (canvas wires are straight segments whose ends are mostly corners, not pins). The other parts must
  // be known too, or a wire to an unselected part would look internal and its pins never become ports.
  const internalWires = getInternalWires(
    allWires,
    allComponents,
    selectedComponents.map((c) => c.id)
  );
  const internalWireEnds = new Set<string>();
  for (const w of internalWires) {
    if (w.startPoint) internalWireEnds.add(`${snapTo10(w.startPoint.x)},${snapTo10(w.startPoint.y)}`);
    if (w.endPoint) internalWireEnds.add(`${snapTo10(w.endPoint.x)},${snapTo10(w.endPoint.y)}`);
  }

  // Detect input ports: switches, clocks, buttons, or un-driven component inputs
  const inPorts: SubcircuitPortDefinition[] = [];
  let inPortCount = 0;

  selectedComponents.forEach((c) => {
    if (getPart(c.type)?.icInput) {
      inPorts.push({
        id: `port_in_${inPortCount++}`,
        name: c.label || `IN${inPortCount}`,
        type: 'input',
        targetCompId: c.id,
        targetPinId: c.outputs[0]?.id || `${c.id}_out`,
      });
    }
  });

  // Detect output ports: leds, probes, buzzers, or displays
  const outPorts: SubcircuitPortDefinition[] = [];
  let outPortCount = 0;

  selectedComponents.forEach((c) => {
    if (getPart(c.type)?.icOutput) {
      outPorts.push({
        id: `port_out_${outPortCount++}`,
        name: c.label || `OUT${outPortCount}`,
        type: 'output',
        targetCompId: c.id,
        targetPinId: c.inputs[0]?.id || `${c.id}_in`,
      });
    }
  });

  // Fallbacks if no switches/leds were selected (e.g. user selected bare gates)
  if (inPorts.length === 0) {
    selectedComponents.forEach((c) => {
      c.inputs.forEach((p) => {
        // If no internal wire reaches this input, it is an external port
        const isDrivenInternally = internalWireEnds.has(`${snapTo10(p.x)},${snapTo10(p.y)}`);
        if (!isDrivenInternally) {
          inPorts.push({
            id: `port_in_${inPortCount++}`,
            name: p.name || `IN${inPortCount}`,
            type: 'input',
            targetCompId: c.id,
            targetPinId: p.id,
          });
        }
      });
    });
  }

  if (outPorts.length === 0) {
    // Outputs that feed nothing inside the selection; if every output is used internally, offer them all
    const unused = selectedComponents.flatMap((c) =>
      c.outputs.filter((p) => !internalWireEnds.has(`${snapTo10(p.x)},${snapTo10(p.y)}`)).map((p) => ({ c, p }))
    );
    const candidates = unused.length > 0 ? unused : selectedComponents.flatMap((c) => c.outputs.map((p) => ({ c, p })));
    candidates.forEach(({ c, p }) => {
      outPorts.push({
        id: `port_out_${outPortCount++}`,
        name: p.name || `OUT${outPortCount}`,
        type: 'output',
        targetCompId: c.id,
        targetPinId: p.id,
      });
    });
  }

  // IC pins follow the layout on the canvas (top to bottom, then left to right)
  const pinPos = (port: SubcircuitPortDefinition) => {
    const comp = selectedComponents.find((c) => c.id === port.targetCompId);
    const pin = comp && [...comp.inputs, ...comp.outputs].find((q) => q.id === port.targetPinId);
    return pin || comp || { x: 0, y: 0 };
  };
  const byPosition = (a: SubcircuitPortDefinition, b: SubcircuitPortDefinition) =>
    pinPos(a).y - pinPos(b).y || pinPos(a).x - pinPos(b).x;
  inPorts.sort(byPosition);
  outPorts.sort(byPosition);
  const width = 130;
  const height = Math.max(76, (Math.max(inPorts.length, outPorts.length) + 1) * 22);

  // Shift coordinates relative to minimum bounding box
  const minX = Math.min(...selectedComponents.map((c) => c.x));
  const minY = Math.min(...selectedComponents.map((c) => c.y));

  const dx = 40 - minX;
  const dy = 40 - minY;
  const normalizedComps = selectedComponents.map((c) =>
    updatePinPositions({
      ...c,
      x: c.x + dx,
      y: c.y + dy,
    })
  );
  // Wires move with their parts (connectivity is positional)
  const shift = (p: { x: number; y: number }) => ({ x: p.x + dx, y: p.y + dy });
  const normalizedWires = internalWires.map((w) => ({
    ...w,
    startPoint: w.startPoint ? shift(w.startPoint) : undefined,
    endPoint: w.endPoint ? shift(w.endPoint) : undefined,
    waypoints: w.waypoints?.map(shift),
    branchPoint: w.branchPoint ? shift(w.branchPoint) : undefined,
    elbowX: w.elbowX !== undefined ? w.elbowX + dx : undefined,
  }));

  const ports = withPortWidths([...inPorts, ...outPorts], normalizedComps, normalizedWires);

  const subDef: CustomSubcircuit = {
    id: `sub_${Date.now()}_${subcircuitIdCounter++}`,
    name: name.trim() || te('subcircuit.defaultName'),
    chipCode: chipCode.trim() || `IC-${Math.floor(Math.random() * 900 + 100)}`,
    description: description.trim() || te('subcircuit.defaultDescription'),
    category: 'custom',
    color: '#0284c7',
    width,
    height,
    ports,
    components: normalizedComps,
    wires: normalizedWires,
    createdAt: Date.now(),
  };

  return subDef;
}
