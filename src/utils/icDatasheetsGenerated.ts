// Basic datasheets of the TTL chips that have no hand-written sheet (Datasheets stage 4). Everything comes from the chip
// part itself, the single source of truth: the pinout, pin names and directions, VCC / GND and NC pins from TTL_CHIPS,
// the title and description from the part's own texts (src/parts/ttl/locales), so a chip added to the library gets a
// sheet without a new entry here. The few words of the generated sheets live in datasheetLocales/generated/*.json.
import type { Language } from '../i18n';
import type { ComponentType } from '../types/circuit';
import type { SignalValue } from '../types/logic';
import { TTL_CHIPS, ttlPorts, ttlSeqInit, type TtlChip, type TtlPort } from '../parts/ttl/chips';
import type { TtlChipId } from '../parts/ttl/ids';
import ttlEn from '../parts/ttl/locales/en.json';
import ttlTr from '../parts/ttl/locales/tr.json';
import genEn from './datasheetLocales/generated/en.json';
import genTr from './datasheetLocales/generated/tr.json';
import type { ICDatasheetData, ICDatasheetText, ICPinData } from './icDatasheets';

type GenDict = typeof genEn;
const GEN: Record<Language, GenDict> = { en: genEn, tr: genTr };
const TTL_TEXTS: Record<Language, typeof ttlEn> = { en: ttlEn, tr: ttlTr };

/** Fills {{name}} placeholders */
const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/{{(\w+)}}/g, (whole, name: string) => (name in values ? String(values[name]) : whole));

/** Control inputs (clock, clear, enable, select, load...), named as on the chips; the section digit is ignored */
const CONTROL = /^(CLK|CK[AB]|CP\d?|CP\d'|CLR'?|PRE'|MR'?|RD'|R0\(\d\)|RS|OE\d?'?|E'|EI'|G\d'|[MN]'|LE'|STR|S\d?|SH\/LD'|INH|LOAD'|DIR|PL'|CE'|U'\/D|UP|DOWN|RCLK|SRCLK|SRCLR'|RCLR'|WE'|SPE'|CE[PT])$/;
const isControl = (name: string) => CONTROL.test(name.replace(/^\d(?=[A-Z])/, ''));

/** The id of the generated sheet of a chip */
export const generatedSheetId = (chipId: TtlChipId) => `ttl${chipId}`;

/** Pin data of a chip: every physical pin, with VCC, GND and the not connected pins */
function chipPins(chip: TtlChip): ICPinData[] {
  const ports = new Map<number, TtlPort>(ttlPorts(chip, false).map((p) => [p.pin, p]));
  const pins: ICPinData[] = [];
  for (let pin = 1; pin <= chip.pins; pin++) {
    if (pin === chip.vcc) pins.push({ pin, label: 'VCC', type: 'pwr' });
    else if (pin === chip.gnd) pins.push({ pin, label: 'GND', type: 'pwr' });
    else {
      const port = ports.get(pin);
      if (!port) pins.push({ pin, label: chip.ncLabels?.[pin] ?? 'NC', type: 'nc' });
      else if (port.dir === 'output') pins.push({ pin, label: port.name, type: 'out' });
      else if (port.dir === 'inout') pins.push({ pin, label: port.name, type: 'io' });
      else pins.push({ pin, label: port.name, type: isControl(port.name) ? 'ctrl' : 'in' });
    }
  }
  return pins;
}

/** The basic sheet of a TTL chip (its texts: generatedText) */
export function generatedSheet(chipId: TtlChipId): ICDatasheetData {
  const chip = TTL_CHIPS[chipId];
  return {
    id: generatedSheetId(chipId),
    code: chipId,
    packageType: `${chip.pins}-Pin DIP`,
    pinCount: chip.pins,
    simulatorCompType: `ttl${chipId}` as ComponentType,
    ttlId: chipId,
    generated: true,
    pins: chipPins(chip),
  };
}

/**
 * Truth table of one gate of a gate chip, when it is cheap to read off the part: the inputs and outputs of section 1
 * (names 1A, 1B, 1Y...), or of the whole chip when its names carry no section, with at most 4 inputs. Other chips
 * get none.
 */
function gateTable(chip: TtlChip): { headers: string[]; rows: string[][] } | null {
  if (chip.group !== 'gates' || chip.seq) return null;
  const ports = ttlPorts(chip, false);
  const sectioned = ports.some((p) => /^1[A-Z]/.test(p.name));
  const mine = ports.filter((p) => !sectioned || /^1[A-Z]/.test(p.name));
  const ins = mine.filter((p) => p.dir === 'input').sort((a, b) => a.name.localeCompare(b.name));
  const outs = mine.filter((p) => p.dir === 'output');
  if (ins.length === 0 || ins.length > 4 || outs.length === 0) return null;
  const rows: string[][] = [];
  for (let v = 0; v < 1 << ins.length; v++) {
    const values: SignalValue[] = ports.map(() => 0);
    // the first input is the most significant column
    ins.forEach((p, i) => (values[ports.indexOf(p)] = ((v >> (ins.length - 1 - i)) & 1) as 0 | 1));
    const out = chip.eval(values, ttlSeqInit(chip), { rext: [10, 10], cext: [1, 1], now: 0 });
    rows.push([...ins.map((p) => String(values[ports.indexOf(p)])), ...outs.map((p) => String(out[ports.indexOf(p)] ?? '-'))]);
  }
  return { headers: [...ins, ...outs].map((p) => p.name), rows };
}

/** Texts of the basic sheet of a TTL chip in one language */
export function generatedText(chipId: TtlChipId, language: Language): ICDatasheetText {
  const chip = TTL_CHIPS[chipId];
  const g = GEN[language];
  const ttl = TTL_TEXTS[language];
  const { title, description } = ttl.chip[chipId];
  const lowActive = (name: string) => (name.includes("'") ? g.pin.activeLow : '');
  const pins: Record<string, string> = {};
  for (const p of chipPins(chip)) {
    const n = p.label;
    pins[String(p.pin)] =
      p.label === 'VCC' && p.pin === chip.vcc ? g.pin.vcc
      : p.label === 'GND' && p.pin === chip.gnd ? g.pin.gnd
      : p.type === 'nc' ? (chip.ncLabels?.[p.pin] ? fill(g.pin.timing, { name: n }) : g.pin.nc)
      : p.type === 'out' ? fill(chip.openCollector ? g.pin.outOc : g.pin.out, { name: n }) + lowActive(n)
      : p.type === 'io' ? fill(g.pin.io, { name: n }) + lowActive(n)
      : fill(p.type === 'ctrl' ? g.pin.ctrl : g.pin.in, { name: n }) + lowActive(n);
  }
  const features = [fill(g.feature.package, { pins: chip.pins, vcc: chip.vcc, gnd: chip.gnd })];
  if (chip.openCollector) features.push(g.feature.openCollector);
  if (chip.triState) features.push(g.feature.triState);
  if (chip.inout?.length) features.push(fill(g.feature.inout, { pins: chip.inout.length }));
  if (chip.seq) features.push(g.feature.sequential);
  const nc = chip.unused?.filter((pin) => !chip.ncLabels?.[pin]) ?? [];
  if (nc.length) features.push(fill(g.feature.unused, { pins: nc.join(', ') }));
  if (chip.ncLabels) features.push(g.feature.timing);
  const table = gateTable(chip);
  return {
    name: title,
    category: ttl.group[chip.group].replace(/^TTL:\s*/, ''),
    description,
    pins,
    truthTableHeaders: table?.headers ?? [],
    truthTableRows: table?.rows ?? [],
    features,
    applicationNotes: g.note,
  };
}
