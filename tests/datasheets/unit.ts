// The IC datasheets (src/utils/icDatasheets.ts): every TTL chip of the library has exactly one sheet, whose pinout
// (pin order, VCC / GND, NC pins, labels, directions) matches the part's TTL_CHIPS entry, whose "Add" places that
// part, and whose texts exist in both languages with the same shape; the search finds chips by number.
import { TTL_CHIPS, ttlPorts } from '../../src/parts/ttl/chips';
import { TTL_CHIP_IDS } from '../../src/parts/ttl/ids';
import en from '../../src/utils/datasheetLocales/en.json';
import tr from '../../src/utils/datasheetLocales/tr.json';
import genEn from '../../src/utils/datasheetLocales/generated/en.json';
import genTr from '../../src/utils/datasheetLocales/generated/tr.json';
import {
  DATASHEETS,
  IC_DATASHEETS,
  datasheetGroup,
  datasheetGroupTitle,
  datasheetMatches,
  datasheetTtlId,
  localizedDatasheet,
  DATASHEET_GROUPS,
} from '../../src/utils/icDatasheets';

let failed = 0;
const fail = (what: string) => {
  failed++;
  console.log('FAIL ' + what);
};
const norm = (s: string) => s.replace(/\s+/g, '').toUpperCase();
const LANGS = ['en', 'tr'] as const;

// ---- Coverage: one sheet per TTL chip, unique ids ---------------------------------------------------------------
const ids = new Set<string>();
for (const d of DATASHEETS) {
  if (ids.has(d.id)) fail(`duplicate sheet id ${d.id}`);
  ids.add(d.id);
}
for (const chipId of TTL_CHIP_IDS) {
  const sheets = DATASHEETS.filter((d) => datasheetTtlId(d) === chipId);
  if (sheets.length !== 1) fail(`TTL chip ${chipId}: ${sheets.length} sheets, expected 1`);
}
for (const d of IC_DATASHEETS) if (!DATASHEETS.includes(d)) fail(`hand-written sheet ${d.id} missing from DATASHEETS`);
if (DATASHEETS.length !== TTL_CHIP_IDS.length + IC_DATASHEETS.filter((d) => !datasheetTtlId(d)).length)
  fail(`DATASHEETS has ${DATASHEETS.length} sheets`);

// ---- Pinout and part of every TTL sheet vs TTL_CHIPS ---------------------------------------------------------
for (const d of DATASHEETS) {
  if (!d.simulatorCompType) fail(`${d.id}: no part to add`);
  if (!DATASHEET_GROUPS.includes(datasheetGroup(d))) fail(`${d.id}: no list group`);
  if (d.pins.some((p, i) => p.pin !== i + 1)) fail(`${d.id}: pins not numbered 1..n in order`);
  if (d.pins.length % 2 !== 0) fail(`${d.id}: odd pin count ${d.pins.length}`);
  const chipId = datasheetTtlId(d);
  if (!chipId) continue;
  const chip = TTL_CHIPS[chipId];
  if (d.simulatorCompType !== `ttl${chipId}`) fail(`${d.id}: adds ${d.simulatorCompType}, expected ttl${chipId}`);
  if (d.pins.length !== chip.pins) fail(`${d.id}: ${d.pins.length} pins, chip has ${chip.pins}`);
  const ports = new Map(ttlPorts(chip, false).map((p) => [p.pin, p]));
  for (const p of d.pins) {
    const where = `${d.id} pin ${p.pin} (${p.label})`;
    if (p.pin === chip.vcc || p.pin === chip.gnd) {
      const want = p.pin === chip.vcc ? 'VCC' : 'GND';
      if (p.label !== want || p.type !== 'pwr') fail(`${where}: expected ${want} power pin`);
      continue;
    }
    if (p.type === 'pwr') fail(`${where}: power pin, chip has VCC ${chip.vcc} / GND ${chip.gnd}`);
    const port = ports.get(p.pin);
    if (!port) {
      if (p.type !== 'nc') fail(`${where}: not connected on the chip, sheet type ${p.type}`);
      continue;
    }
    // a hand-written label may add an alias: "E' (G')" for E'
    if (!norm(p.label).startsWith(norm(port.name))) fail(`${where}: chip names it ${port.name}`);
    const ok =
      port.dir === 'output' ? p.type === 'out' : port.dir === 'inout' ? p.type === 'io' || p.type === 'ctrl' : p.type === 'in' || p.type === 'ctrl';
    if (!ok) fail(`${where}: type ${p.type} for a chip ${port.dir}`);
  }
}

// ---- Texts: both languages, same shape ---------------------------------------------------------------------
const texts = { en: en as Record<string, unknown>, tr: tr as Record<string, unknown> };
const handIds = IC_DATASHEETS.map((d) => d.id);
for (const L of LANGS) {
  for (const k of Object.keys(texts[L])) if (!handIds.includes(k)) fail(`${L}.json: text for unknown sheet ${k}`);
  for (const k of handIds) if (!(k in texts[L])) fail(`${L}.json: no text for sheet ${k}`);
}
const shape = (a: unknown, b: unknown, path: string) => {
  if (typeof a === 'string') {
    if (typeof b !== 'string') fail(`${path}: not a string in tr`);
    else if (!a.trim() || !b.trim()) fail(`${path}: empty text`);
    return;
  }
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return fail(`${path}: ${a.length} items in en, ${Array.isArray(b) ? b.length : '-'} in tr`);
    return a.forEach((x, i) => shape(x, b[i], `${path}[${i}]`));
  }
  const ao = a as Record<string, unknown>, bo = (b ?? {}) as Record<string, unknown>;
  for (const k of new Set([...Object.keys(ao), ...Object.keys(bo)])) {
    if (!(k in ao) || !(k in bo)) fail(`${path}.${k}: only in one language`);
    else shape(ao[k], bo[k], `${path}.${k}`);
  }
};
shape(en, tr, 'datasheetLocales');
shape(genEn, genTr, 'datasheetLocales/generated');
for (const d of DATASHEETS)
  for (const L of LANGS) {
    const s = localizedDatasheet(d, L);
    const where = `${d.id} (${L})`;
    if (!s.name.trim() || !s.category.trim() || !s.description.trim()) fail(`${where}: no name / category / description`);
    for (const p of s.pins) if (!p.desc.trim()) fail(`${where}: pin ${p.pin} has no description`);
    if (!d.generated) {
      const pinKeys = Object.keys((texts[L][d.id] as { pins: object }).pins).map(Number).sort((a, b) => a - b);
      if (pinKeys.join() !== d.pins.map((p) => p.pin).join()) fail(`${where}: pin descriptions ${pinKeys.join()}`);
    }
    s.truthTableRows.forEach((r, i) => r.length !== s.truthTableHeaders.length && fail(`${where}: truth table row ${i} width`));
  }
for (const g of DATASHEET_GROUPS) for (const L of LANGS) if (!datasheetGroupTitle(g, L).trim()) fail(`group ${g} (${L}): no title`);

// ---- Search --------------------------------------------------------------------------------------------------
const found = (q: string, L: (typeof LANGS)[number]) => DATASHEETS.map((d) => localizedDatasheet(d, L)).filter((s) => datasheetMatches(s, q, L)).map((s) => s.id);
const expect = (q: string, L: (typeof LANGS)[number], id: string) => {
  if (!found(q, L).includes(id)) fail(`search "${q}" (${L}) does not find ${id}`);
};
for (const L of LANGS) {
  expect('7408', L, '74hc08');
  expect('74181', L, '74hc181');
  expect('181', L, '74hc181');
  expect('74ls08', L, '74hc08');
  expect('74HC283', L, '74hc283');
  expect('74hc244', L, 'ttl74244');
  expect('74LS00', L, 'ttl7400');
  if (found('', L).length !== DATASHEETS.length) fail(`empty search (${L}) does not list every sheet`);
  if (found('  ', L).length !== DATASHEETS.length) fail(`blank search (${L}) does not list every sheet`);
  if (found('zzqx', L).length !== 0) fail(`search "zzqx" (${L}) finds sheets`);
}
// Turkish case rules on both sides: "SAYAÇ" and "sayaç" find the same sheets, "DIR" lower-cases to "dır"
if (found('SAYAÇ', 'tr').join() !== found('sayaç', 'tr').join() || !found('SAYAÇ', 'tr').includes('74hc161')) fail('search "SAYAÇ" (tr)');
if (found('İKİLİ', 'tr').join() !== found('ikili', 'tr').join()) fail('search "İKİLİ" (tr)');

if (failed) {
  console.log(`datasheets: ${failed} failed`);
  process.exit(1);
}
console.log(`datasheets: ok (${DATASHEETS.length} sheets, ${IC_DATASHEETS.length} hand-written)`);
