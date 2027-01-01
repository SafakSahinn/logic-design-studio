// IC datasheets of the datasheet window. This table holds only the data of the hand-written sheets (code, package, pin
// labels and kinds, the part placed on the canvas); every text (name, category, description, pin descriptions, truth
// table, features, notes) lives in datasheetLocales/{tr,en}.json (Aşama 7f-1b) and is read in the current UI language
// by localizedDatasheet(). Every TTL chip of the library without a hand-written sheet gets a basic one made from the
// part itself (icDatasheetsGenerated.ts), so DATASHEETS covers the whole TTL_CHIP_IDS list.
import { currentLanguage, type Language } from '../i18n';
import type { CircuitComponentInstance, ComponentType } from '../types/circuit';
import { TTL_CHIPS, TTL_GROUPS, type TtlGroup } from '../parts/ttl/chips';
import { TTL_CHIP_IDS, type TtlChipId } from '../parts/ttl/ids';
import ttlEn from '../parts/ttl/locales/en.json';
import ttlTr from '../parts/ttl/locales/tr.json';
import { configureRam } from './circuitEngine';
import en from './datasheetLocales/en.json';
import tr from './datasheetLocales/tr.json';
import genEn from './datasheetLocales/generated/en.json';
import genTr from './datasheetLocales/generated/tr.json';
import { generatedSheet, generatedText } from './icDatasheetsGenerated';

export interface ICPinData {
  pin: number;
  label: string;
  /** in / out / control input / power; io = bidirectional, nc = not connected (or a non-logic timing pin) */
  type: 'in' | 'out' | 'pwr' | 'ctrl' | 'io' | 'nc';
}

export interface ICDatasheetData {
  id: string;
  code: string;
  packageType: string;
  pinCount: number;
  simulatorCompType?: ComponentType;
  /** Settings of the parametric part placed on the canvas (width, select bits, ...) */
  simulatorSetup?: (c: CircuitComponentInstance) => CircuitComponentInstance;
  /** The TTL chip of the library the sheet describes (generated sheets; a hand-written one is found by its part) */
  ttlId?: TtlChipId;
  /** A basic sheet made from the part (icDatasheetsGenerated.ts) */
  generated?: boolean;
  pins: ICPinData[];
}

/** Texts of one datasheet in one language, as datasheetLocales/<language>.json holds them */
export interface ICDatasheetText {
  name: string;
  category: string;
  description: string;
  /** How the part placed on the canvas differs from the real chip */
  simulatorNote?: string;
  /** Pin description by pin number */
  pins: Record<string, string>;
  truthTableHeaders: string[];
  truthTableRows: string[][];
  features: string[];
  applicationNotes: string;
}

export interface ICPin extends ICPinData {
  desc: string;
}

/** A datasheet with its texts in one language */
export interface ICDatasheet extends ICDatasheetData, Omit<ICDatasheetText, 'pins'> {
  pins: ICPin[];
}

const TEXTS: Record<Language, Record<string, ICDatasheetText>> = { en, tr };

/** Texts of a datasheet in the given language (the current UI language by default) */
export function datasheetText(id: string, language: Language = currentLanguage()): ICDatasheetText {
  const sheet = DATASHEET_BY_ID.get(id);
  if (sheet?.generated && sheet.ttlId) return generatedText(sheet.ttlId, language);
  const text = TEXTS[language][id];
  if (!text) throw new Error(`No ${language} texts for datasheet ${id}`);
  return text;
}

/** A datasheet merged with its texts in the given language (the current UI language by default) */
export function localizedDatasheet(data: ICDatasheetData, language: Language = currentLanguage()): ICDatasheet {
  const { pins, ...text } = datasheetText(data.id, language);
  return { ...data, ...text, pins: data.pins.map((p) => ({ ...p, desc: pins[String(p.pin)] ?? '' })) };
}

/** The chip number without the family letters: "74HC181" -> "74181", "74LS08" -> "7408" */
export const chipNumber = (code: string): string => code.replace(/^(\d+)[A-Za-z]+(?=\d)/, '$1');

/**
 * Whether a datasheet matches a search: its code, its chip number (with or without the 74, so "74181", "181" and
 * "74ls181" all find the 74HC181), name, category, description, pin labels and pin descriptions. Both sides are
 * lower-cased by the rules of the UI language (Turkish I / ı).
 */
export function datasheetMatches(ds: ICDatasheet, query: string, language: Language = currentLanguage()): boolean {
  const lower = (s: string) => s.toLocaleLowerCase(language);
  const q = lower(query.trim());
  if (!q) return true;
  const number = chipNumber(ds.code);
  const fields = [ds.code, number, ds.name, ds.category, ds.description, ...ds.pins.flatMap((p) => [p.label, p.desc])];
  if (fields.some((f) => lower(f).includes(q))) return true;
  // a code typed with another family ("74ls08") still finds the chip by its number
  const typedNumber = chipNumber(q.replace(/\s+/g, ''));
  return typedNumber !== q && /^\d+$/.test(typedNumber) && lower(number).includes(typedNumber);
}

/** The list groups of the datasheet window: the TTL toolbox groups, then memory (74HC189) */
export type DatasheetGroup = TtlGroup | 'memory';
export const DATASHEET_GROUPS: DatasheetGroup[] = [...TTL_GROUPS, 'memory'];

/** Title of a list group in one language ("Gates", "Decoders / Multiplexers", ...) */
export function datasheetGroupTitle(group: DatasheetGroup, language: Language = currentLanguage()): string {
  if (group === 'memory') return (language === 'tr' ? genTr : genEn).group.memory;
  return (language === 'tr' ? ttlTr : ttlEn).group[group].replace(/^TTL:\s*/, '');
}

/** The TTL chip a sheet describes: its own ttlId, or the TTL part a hand-written sheet places */
export function datasheetTtlId(data: ICDatasheetData): TtlChipId | undefined {
  if (data.ttlId) return data.ttlId;
  const t = data.simulatorCompType ?? '';
  const id = t.startsWith('ttl') ? t.slice(3) : '';
  return (TTL_CHIP_IDS as readonly string[]).includes(id) ? (id as TtlChipId) : undefined;
}

/** The list group of a sheet */
export function datasheetGroup(data: ICDatasheetData): DatasheetGroup {
  const ttlId = datasheetTtlId(data);
  return ttlId ? TTL_CHIPS[ttlId].group : 'memory';
}

/** The hand-written sheets (richer than the generated ones: truth tables, features, application notes) */
export const IC_DATASHEETS: ICDatasheetData[] = [
  {
    id: '74hc283',
    code: '74HC283',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl74283',
    pins: [
      { pin: 1, label: 'Σ1', type: 'out' },
      { pin: 2, label: 'B1', type: 'in' },
      { pin: 3, label: 'A1', type: 'in' },
      { pin: 4, label: 'Σ0', type: 'out' },
      { pin: 5, label: 'A0', type: 'in' },
      { pin: 6, label: 'B0', type: 'in' },
      { pin: 7, label: 'C0', type: 'in' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'C4', type: 'out' },
      { pin: 10, label: 'Σ3', type: 'out' },
      { pin: 11, label: 'B3', type: 'in' },
      { pin: 12, label: 'A3', type: 'in' },
      { pin: 13, label: 'Σ2', type: 'out' },
      { pin: 14, label: 'A2', type: 'in' },
      { pin: 15, label: 'B2', type: 'in' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc181',
    code: '74HC181',
    packageType: '24-Pin DIP',
    pinCount: 24,
    simulatorCompType: 'ttl74181',
    pins: [
      { pin: 1, label: 'B0', type: 'in' },
      { pin: 2, label: 'A0', type: 'in' },
      { pin: 3, label: 'S3', type: 'ctrl' },
      { pin: 4, label: 'S2', type: 'ctrl' },
      { pin: 5, label: 'S1', type: 'ctrl' },
      { pin: 6, label: 'S0', type: 'ctrl' },
      { pin: 7, label: 'Cn', type: 'in' },
      { pin: 8, label: 'M', type: 'ctrl' },
      { pin: 9, label: 'F0', type: 'out' },
      { pin: 10, label: 'F1', type: 'out' },
      { pin: 11, label: 'F2', type: 'out' },
      { pin: 12, label: 'GND', type: 'pwr' },
      { pin: 13, label: 'F3', type: 'out' },
      { pin: 14, label: 'A=B', type: 'out' },
      { pin: 15, label: 'P\'', type: 'out' },
      { pin: 16, label: 'Cn+4', type: 'out' },
      { pin: 17, label: 'G\'', type: 'out' },
      { pin: 18, label: 'B3', type: 'in' },
      { pin: 19, label: 'A3', type: 'in' },
      { pin: 20, label: 'B2', type: 'in' },
      { pin: 21, label: 'A2', type: 'in' },
      { pin: 22, label: 'B1', type: 'in' },
      { pin: 23, label: 'A1', type: 'in' },
      { pin: 24, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc85',
    code: '74HC85',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl7485',
    pins: [
      { pin: 1, label: 'B3', type: 'in' },
      { pin: 2, label: 'I(A<B)', type: 'in' },
      { pin: 3, label: 'I(A=B)', type: 'in' },
      { pin: 4, label: 'I(A>B)', type: 'in' },
      { pin: 5, label: 'A>B', type: 'out' },
      { pin: 6, label: 'A=B', type: 'out' },
      { pin: 7, label: 'A<B', type: 'out' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'B0', type: 'in' },
      { pin: 10, label: 'A0', type: 'in' },
      { pin: 11, label: 'B1', type: 'in' },
      { pin: 12, label: 'A1', type: 'in' },
      { pin: 13, label: 'A2', type: 'in' },
      { pin: 14, label: 'B2', type: 'in' },
      { pin: 15, label: 'A3', type: 'in' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc151',
    code: '74HC151',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl74151',
    pins: [
      { pin: 1, label: 'D3', type: 'in' },
      { pin: 2, label: 'D2', type: 'in' },
      { pin: 3, label: 'D1', type: 'in' },
      { pin: 4, label: 'D0', type: 'in' },
      { pin: 5, label: 'Y', type: 'out' },
      { pin: 6, label: 'W', type: 'out' },
      { pin: 7, label: 'E\' (G\')', type: 'ctrl' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'S2', type: 'ctrl' },
      { pin: 10, label: 'S1', type: 'ctrl' },
      { pin: 11, label: 'S0', type: 'ctrl' },
      { pin: 12, label: 'D7', type: 'in' },
      { pin: 13, label: 'D6', type: 'in' },
      { pin: 14, label: 'D5', type: 'in' },
      { pin: 15, label: 'D4', type: 'in' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc139',
    code: '74HC139',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl74139',
    pins: [
      { pin: 1, label: '1E\'', type: 'ctrl' },
      { pin: 2, label: '1A0', type: 'in' },
      { pin: 3, label: '1A1', type: 'in' },
      { pin: 4, label: '1Y0\'', type: 'out' },
      { pin: 5, label: '1Y1\'', type: 'out' },
      { pin: 6, label: '1Y2\'', type: 'out' },
      { pin: 7, label: '1Y3\'', type: 'out' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: '2Y3\'', type: 'out' },
      { pin: 10, label: '2Y2\'', type: 'out' },
      { pin: 11, label: '2Y1\'', type: 'out' },
      { pin: 12, label: '2Y0\'', type: 'out' },
      { pin: 13, label: '2A1', type: 'in' },
      { pin: 14, label: '2A0', type: 'in' },
      { pin: 15, label: '2E\'', type: 'ctrl' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc148',
    code: '74HC148',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl74148',
    pins: [
      { pin: 1, label: 'I4\'', type: 'in' },
      { pin: 2, label: 'I5\'', type: 'in' },
      { pin: 3, label: 'I6\'', type: 'in' },
      { pin: 4, label: 'I7\'', type: 'in' },
      { pin: 5, label: 'EI\'', type: 'ctrl' },
      { pin: 6, label: 'A2\'', type: 'out' },
      { pin: 7, label: 'A1\'', type: 'out' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'A0\'', type: 'out' },
      { pin: 10, label: 'I0\'', type: 'in' },
      { pin: 11, label: 'I1\'', type: 'in' },
      { pin: 12, label: 'I2\'', type: 'in' },
      { pin: 13, label: 'I3\'', type: 'in' },
      { pin: 14, label: 'GS\'', type: 'out' },
      { pin: 15, label: 'EO\'', type: 'out' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc161',
    code: '74HC161',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl74161',
    pins: [
      { pin: 1, label: 'MR\'', type: 'ctrl' },
      { pin: 2, label: 'CLK', type: 'ctrl' },
      { pin: 3, label: 'D0', type: 'in' },
      { pin: 4, label: 'D1', type: 'in' },
      { pin: 5, label: 'D2', type: 'in' },
      { pin: 6, label: 'D3', type: 'in' },
      { pin: 7, label: 'CEP', type: 'ctrl' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'SPE\'', type: 'ctrl' },
      { pin: 10, label: 'CET', type: 'ctrl' },
      { pin: 11, label: 'Q3', type: 'out' },
      { pin: 12, label: 'Q2', type: 'out' },
      { pin: 13, label: 'Q1', type: 'out' },
      { pin: 14, label: 'Q0', type: 'out' },
      { pin: 15, label: 'TC', type: 'out' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc194',
    code: '74HC194',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl74194',
    pins: [
      { pin: 1, label: 'MR\'', type: 'ctrl' },
      { pin: 2, label: 'DSR', type: 'in' },
      { pin: 3, label: 'D0', type: 'in' },
      { pin: 4, label: 'D1', type: 'in' },
      { pin: 5, label: 'D2', type: 'in' },
      { pin: 6, label: 'D3', type: 'in' },
      { pin: 7, label: 'DSL', type: 'in' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'S0', type: 'ctrl' },
      { pin: 10, label: 'S1', type: 'ctrl' },
      { pin: 11, label: 'CLK', type: 'ctrl' },
      { pin: 12, label: 'Q3', type: 'out' },
      { pin: 13, label: 'Q2', type: 'out' },
      { pin: 14, label: 'Q1', type: 'out' },
      { pin: 15, label: 'Q0', type: 'out' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc189',
    code: '74HC189',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ram',
    simulatorSetup: (c) => {
      const r = configureRam(c, { addrWidth: 4, dataWidth: 4, dataBus: 'controlled' });
      return { ...r, state: { ...r.state, ramAsyncRead: true } };
    },
    pins: [
      { pin: 1, label: 'A0', type: 'in' },
      { pin: 2, label: 'CS\'', type: 'ctrl' },
      { pin: 3, label: 'WE\'', type: 'ctrl' },
      { pin: 4, label: 'D0', type: 'in' },
      { pin: 5, label: 'Q0\'', type: 'out' },
      { pin: 6, label: 'D1', type: 'in' },
      { pin: 7, label: 'Q1\'', type: 'out' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'Q2\'', type: 'out' },
      { pin: 10, label: 'D2', type: 'in' },
      { pin: 11, label: 'Q3\'', type: 'out' },
      { pin: 12, label: 'D3', type: 'in' },
      { pin: 13, label: 'A3', type: 'in' },
      { pin: 14, label: 'A2', type: 'in' },
      { pin: 15, label: 'A1', type: 'in' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc74',
    code: '74HC74',
    packageType: '14-Pin DIP',
    pinCount: 14,
    simulatorCompType: 'ttl7474',
    pins: [
      { pin: 1, label: '1CLR\'', type: 'ctrl' },
      { pin: 2, label: '1D', type: 'in' },
      { pin: 3, label: '1CLK', type: 'ctrl' },
      { pin: 4, label: '1PRE\'', type: 'ctrl' },
      { pin: 5, label: '1Q', type: 'out' },
      { pin: 6, label: '1Q\'', type: 'out' },
      { pin: 7, label: 'GND', type: 'pwr' },
      { pin: 8, label: '2Q\'', type: 'out' },
      { pin: 9, label: '2Q', type: 'out' },
      { pin: 10, label: '2PRE\'', type: 'ctrl' },
      { pin: 11, label: '2CLK', type: 'ctrl' },
      { pin: 12, label: '2D', type: 'in' },
      { pin: 13, label: '2CLR\'', type: 'ctrl' },
      { pin: 14, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc76',
    code: '74HC76',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl7476',
    pins: [
      { pin: 1, label: '1CLK', type: 'ctrl' },
      { pin: 2, label: '1PRE\'', type: 'ctrl' },
      { pin: 3, label: '1CLR\'', type: 'ctrl' },
      { pin: 4, label: '1J', type: 'in' },
      { pin: 5, label: 'VCC', type: 'pwr' },
      { pin: 6, label: '2CLK', type: 'ctrl' },
      { pin: 7, label: '2PRE\'', type: 'ctrl' },
      { pin: 8, label: '2CLR\'', type: 'ctrl' },
      { pin: 9, label: '2J', type: 'in' },
      { pin: 10, label: '2Q\'', type: 'out' },
      { pin: 11, label: '2Q', type: 'out' },
      { pin: 12, label: '2K', type: 'in' },
      { pin: 13, label: 'GND', type: 'pwr' },
      { pin: 14, label: '1Q\'', type: 'out' },
      { pin: 15, label: '1Q', type: 'out' },
      { pin: 16, label: '1K', type: 'in' },
    ],
  },
  {
    id: '74hc08',
    code: '74HC08',
    packageType: '14-Pin DIP',
    pinCount: 14,
    simulatorCompType: 'ttl7408',
    pins: [
      { pin: 1, label: '1A', type: 'in' },
      { pin: 2, label: '1B', type: 'in' },
      { pin: 3, label: '1Y', type: 'out' },
      { pin: 4, label: '2A', type: 'in' },
      { pin: 5, label: '2B', type: 'in' },
      { pin: 6, label: '2Y', type: 'out' },
      { pin: 7, label: 'GND', type: 'pwr' },
      { pin: 8, label: '3Y', type: 'out' },
      { pin: 9, label: '3A', type: 'in' },
      { pin: 10, label: '3B', type: 'in' },
      { pin: 11, label: '4Y', type: 'out' },
      { pin: 12, label: '4A', type: 'in' },
      { pin: 13, label: '4B', type: 'in' },
      { pin: 14, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc86',
    code: '74HC86',
    packageType: '14-Pin DIP',
    pinCount: 14,
    simulatorCompType: 'ttl7486',
    pins: [
      { pin: 1, label: '1A', type: 'in' },
      { pin: 2, label: '1B', type: 'in' },
      { pin: 3, label: '1Y', type: 'out' },
      { pin: 4, label: '2A', type: 'in' },
      { pin: 5, label: '2B', type: 'in' },
      { pin: 6, label: '2Y', type: 'out' },
      { pin: 7, label: 'GND', type: 'pwr' },
      { pin: 8, label: '3Y', type: 'out' },
      { pin: 9, label: '3A', type: 'in' },
      { pin: 10, label: '3B', type: 'in' },
      { pin: 11, label: '4Y', type: 'out' },
      { pin: 12, label: '4A', type: 'in' },
      { pin: 13, label: '4B', type: 'in' },
      { pin: 14, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74hc138',
    code: '74HC138',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl74138',
    pins: [
      { pin: 1, label: 'A0', type: 'in' },
      { pin: 2, label: 'A1', type: 'in' },
      { pin: 3, label: 'A2', type: 'in' },
      { pin: 4, label: 'E1\'', type: 'ctrl' },
      { pin: 5, label: 'E2\'', type: 'ctrl' },
      { pin: 6, label: 'E3', type: 'ctrl' },
      { pin: 7, label: 'Y7\'', type: 'out' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'Y6\'', type: 'out' },
      { pin: 10, label: 'Y5\'', type: 'out' },
      { pin: 11, label: 'Y4\'', type: 'out' },
      { pin: 12, label: 'Y3\'', type: 'out' },
      { pin: 13, label: 'Y2\'', type: 'out' },
      { pin: 14, label: 'Y1\'', type: 'out' },
      { pin: 15, label: 'Y0\'', type: 'out' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
  {
    id: '74ls47',
    code: '74LS47',
    packageType: '16-Pin DIP',
    pinCount: 16,
    simulatorCompType: 'ttl7447',
    pins: [
      { pin: 1, label: 'B', type: 'in' },
      { pin: 2, label: 'C', type: 'in' },
      { pin: 3, label: 'LT\'', type: 'ctrl' },
      { pin: 4, label: 'BI\'/RBO\'', type: 'ctrl' },
      { pin: 5, label: 'RBI\'', type: 'ctrl' },
      { pin: 6, label: 'D', type: 'in' },
      { pin: 7, label: 'A', type: 'in' },
      { pin: 8, label: 'GND', type: 'pwr' },
      { pin: 9, label: 'e', type: 'out' },
      { pin: 10, label: 'd', type: 'out' },
      { pin: 11, label: 'c', type: 'out' },
      { pin: 12, label: 'b', type: 'out' },
      { pin: 13, label: 'a', type: 'out' },
      { pin: 14, label: 'g', type: 'out' },
      { pin: 15, label: 'f', type: 'out' },
      { pin: 16, label: 'VCC', type: 'pwr' },
    ],
  },
];

/**
 * Every datasheet of the window: the hand-written sheets and a generated one for each other TTL chip, by list group
 * and then by chip number (7400, 7402, ..., 74181, 744017)
 */
export const DATASHEETS: ICDatasheetData[] = (() => {
  const covered = new Set(IC_DATASHEETS.map(datasheetTtlId).filter((id) => id));
  const all = [...IC_DATASHEETS, ...TTL_CHIP_IDS.filter((id) => !covered.has(id)).map(generatedSheet)];
  const order = (d: ICDatasheetData) => DATASHEET_GROUPS.indexOf(datasheetGroup(d));
  const num = (d: ICDatasheetData) => parseInt(chipNumber(d.code).replace(/^74/, ''), 10);
  return all.sort((a, b) => order(a) - order(b) || num(a) - num(b));
})();

const DATASHEET_BY_ID = new Map(DATASHEETS.map((d) => [d.id, d]));
