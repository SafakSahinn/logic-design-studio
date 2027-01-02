// The clock part's own rate row: the "Custom…" entry (texts in both languages, parsing, range), a typed rate kept
// in the part's state, listed and selected afterwards, a list rate and the global choice unchanged, and the small
// clock sharing the row. usage: npm run test:clock-custom-unit
import '../fast-diff/det';
import i18n from '../../src/i18n';
import { getComponentAttributes, resolveAttrOptions, type AttrDef } from '../../src/utils/componentAttributes';
import { createComponentInstance } from '../../src/utils/componentModel';
import type { CircuitComponentInstance } from '../../src/types/circuit';

let failures = 0;
let checks = 0;
const expect = (name: string, ok: boolean, got?: unknown) => {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}${got === undefined ? '' : `: ${JSON.stringify(got)}`}`);
  }
};
const ctx = { clockHz: 4 };
const rateRow = (type: 'clock' | 'clockSmall'): AttrDef => getComponentAttributes(type).find((d) => d.key === 'clockRateHz')!;

for (const type of ['clock', 'clockSmall'] as const) {
  await i18n.changeLanguage('en');
  let row = rateRow(type);
  const c0 = createComponentInstance(type, 0, 0, 'CLK', `${type}1`);
  expect(`${type}: has custom entry`, !!row.custom);
  const custom = row.custom!;
  expect(`${type}: en label`, custom.label === 'Custom…', custom.label);
  expect(`${type}: en range in title`, custom.title?.includes('0.1 Hz') === true && custom.title.includes('1 MHz'), custom.title);
  expect(`${type}: en invalid text`, custom.invalid?.startsWith('Not a rate from 0.1 Hz to 1 MHz') === true, custom.invalid);
  await i18n.changeLanguage('tr');
  const tr = rateRow(type).custom!;
  expect(`${type}: tr label`, tr.label === 'Özel…', tr.label);
  expect(`${type}: tr placeholder`, tr.placeholder === 'ör. 4,2 kHz', tr.placeholder);
  expect(`${type}: tr title`, tr.title?.startsWith('0.1 Hz ile 1 MHz arasında') === true, tr.title);
  await i18n.changeLanguage('en');
  row = rateRow(type);

  // Parsing: units, comma, range
  const reads: [string, number | null][] = [
    ['4.2 kHz', 4200],
    ['4,2k', 4200],
    ['1MHz', 1e6],
    ['750', 750],
    ['0.1 Hz', 0.1],
    ['5 MHz', null],
    // SI prefix case: M is mega, m is milli; k in either case; Hz in any case
    ['1M', 1e6],
    ['1 mhz', null],
    ['5 mHz', null],
    ['5m', null],
    ['500 mHz', 0.5],
    ['500m', 0.5],
    ['100 mHz', 0.1],
    ['2K', 2000],
    ['2 KHZ', 2000],
    ['0.5 MHZ', 5e5],
    ['3 hz', 3],
    ['1 Mm', null],
    ['0.05', null],
    ['12 parsecs', null],
    ['', null],
  ];
  for (const [text, hz] of reads) expect(`${type}: parse "${text}"`, custom.parse(text) === hz, custom.parse(text));
  expect(`${type}: format global`, custom.format('global') === '', custom.format('global'));
  expect(`${type}: format rate`, custom.format(4096) === '4.096 kHz', custom.format(4096));

  // Fresh part: follows the global rate, the list as before
  const values0 = resolveAttrOptions(row, c0, ctx).map((o) => o.value);
  expect(`${type}: default global`, row.get(c0) === 'global');
  expect(
    `${type}: list unchanged`,
    JSON.stringify(values0) === JSON.stringify(['global', 0.5, 1, 2, 4, 6, 8, 16, 32, 64, 256, 1000, 10000, 100000, 1000000]),
    values0,
  );

  // A typed rate: kept in the state, listed in order and selected
  const typed = row.set!(c0, custom.parse('4,2k')!, []);
  const c1 = typed!.comp as CircuitComponentInstance;
  expect(`${type}: typed stateOnly`, typed?.stateOnly === true);
  expect(`${type}: typed kept`, c1.state.clockRateHz === 4200 && row.get(c1) === 4200, c1.state.clockRateHz);
  const opts1 = resolveAttrOptions(row, c1, ctx);
  const at = opts1.findIndex((o) => o.value === 4200);
  expect(`${type}: typed listed in order`, at > 0 && opts1[at - 1].value === 1000 && opts1[at + 1].value === 10000 && opts1[at].label === '4.2 kHz', opts1.map((o) => o.label));
  expect(`${type}: same rate is no edit`, row.set!(c1, 4200, []) === null);
  // Saved and loaded: the state goes through JSON as it is
  const loaded = JSON.parse(JSON.stringify(c1)) as CircuitComponentInstance;
  expect(`${type}: survives save`, row.get(loaded) === 4200 && resolveAttrOptions(row, loaded, ctx).some((o) => o.value === 4200));
  // A list rate and the global choice as before
  const c2 = row.set!(c1, 1000, [])!.comp as CircuitComponentInstance;
  expect(`${type}: list rate`, c2.state.clockRateHz === 1000 && !resolveAttrOptions(row, c2, ctx).some((o) => o.value === 4200));
  const c3 = row.set!(c1, 'global', [])!.comp as CircuitComponentInstance;
  expect(`${type}: back to global`, c3.state.clockRateHz === undefined && row.get(c3) === 'global');
}

console.log(`${checks} checks`);
console.log(failures ? `${failures} failures` : 'OK');
process.exitCode = failures ? 1 : 0;
