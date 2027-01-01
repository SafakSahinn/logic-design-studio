// The preferences store without a window: the defaults, parsing of stored values (old, unknown and broken ones give
// the default, nothing migrates), the ribbonHidden list (unknown ids dropped, the ribbon's order kept), showing and
// hiding one tool, and the ribbon registry's texts in both languages. usage: npm run test:preferences-unit
import i18n from '../../src/i18n';
import { tc } from '../../src/components/canvasText';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RIBBON_TOOLS, RIBBON_TOOL_GROUPS } from '../../src/components/ribbonTools';
import {
  DEFAULT_PREFERENCES,
  DEFAULT_RIBBON_HIDDEN,
  RIBBON_TOOL_IDS,
  getPreferences,
  parsePreferences,
  parseRibbonHidden,
  setPreference,
  setRibbonToolShown,
  shownRibbonTools,
} from '../../src/preferences/store';

let failures = 0;
let checks = 0;
const expect = (name: string, ok: boolean, got?: unknown) => {
  checks++;
  if (!ok) {
    failures++;
    console.log(`FAIL ${name}${got === undefined ? '' : `: ${JSON.stringify(got)}`}`);
  }
};
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const hidden = () => getPreferences().ribbonHidden;

// Defaults: only the K-Map solver hidden, so every other tool (and any tool added later) shows
const allButKmap = RIBBON_TOOL_IDS.filter((id) => id !== 'kmap');
expect('default hidden: kmap only', same(DEFAULT_RIBBON_HIDDEN, ['kmap']), DEFAULT_RIBBON_HIDDEN);
expect('default shown: all but kmap', same(shownRibbonTools(DEFAULT_RIBBON_HIDDEN), allButKmap));
expect('default preferences carry it', DEFAULT_PREFERENCES.ribbonHidden === DEFAULT_RIBBON_HIDDEN);
expect('store starts on the default (no localStorage in Node)', hidden() === DEFAULT_RIBBON_HIDDEN);

// parseRibbonHidden
expect('not a list: default', parseRibbonHidden(undefined) === DEFAULT_RIBBON_HIDDEN && parseRibbonHidden('kmap') === DEFAULT_RIBBON_HIDDEN && parseRibbonHidden({ kmap: true }) === DEFAULT_RIBBON_HIDDEN);
expect('empty list kept (every button shown)', parseRibbonHidden([]).length === 0 && same(shownRibbonTools([]), RIBBON_TOOL_IDS));
expect('unknown ids and non-strings dropped', same(parseRibbonHidden(['kmap', 'doom', 42, null, 'synth']), ['synth', 'kmap']), parseRibbonHidden(['kmap', 'doom', 42, null, 'synth']));
expect('duplicates once, ribbon order', same(parseRibbonHidden(['stats', 'truthTable', 'stats', 'kmap', 'truthTable']), ['truthTable', 'stats', 'kmap']));
expect('full list: nothing shown', shownRibbonTools(parseRibbonHidden([...RIBBON_TOOL_IDS])).length === 0);

// parsePreferences
const fromNothing = parsePreferences(null);
expect('null: all defaults', JSON.stringify(fromNothing) === JSON.stringify(DEFAULT_PREFERENCES), fromNothing);
const old = parsePreferences({ toolboxIconStyle: 'line', simWorker: false, ribbonTools: ['kmap'] });
expect('save without ribbonHidden (the never-shipped ribbonTools ignored): default, other values kept', old.ribbonHidden === DEFAULT_RIBBON_HIDDEN && old.toolboxIconStyle === 'line' && old.simWorker === false && !('ribbonTools' in old), old);
const broken = parsePreferences({ toolboxIconStyle: 'neon', simWorker: 'yes', kernelIsland: 1, ribbonHidden: 'kmap', somethingNew: true });
expect('broken values: defaults', JSON.stringify(broken) === JSON.stringify(DEFAULT_PREFERENCES), broken);
expect('stored ribbonHidden read', same(parsePreferences({ ribbonHidden: ['kmap', 'pack'] }).ribbonHidden, ['pack', 'kmap']));
expect('not an object: defaults', JSON.stringify(parsePreferences('x')) === JSON.stringify(DEFAULT_PREFERENCES));

// setRibbonToolShown: one tool on or off, the order kept, no change when already so
setRibbonToolShown('kmap', true);
expect('kmap shown: nothing hidden', hidden().length === 0, hidden());
setRibbonToolShown('stats', false);
setRibbonToolShown('truthTable', false);
expect('hidden list in ribbon order', same(hidden(), ['truthTable', 'stats']), hidden());
setRibbonToolShown('truthTable', true);
expect('shown again', same(hidden(), ['stats']), hidden());
const before = getPreferences();
setRibbonToolShown('synth', true);
expect('already shown: no new value', getPreferences() === before);
setRibbonToolShown('stats', false);
expect('already hidden: no new value', getPreferences() === before);
setPreference('ribbonHidden', DEFAULT_RIBBON_HIDDEN);
expect('restore default', hidden() === DEFAULT_RIBBON_HIDDEN);

// The registry: one entry per id, in the same order, a group each, texts in both languages
expect('registry order = id order', same(RIBBON_TOOLS.map((t) => t.id), RIBBON_TOOL_IDS));
const groupRuns = RIBBON_TOOLS.map((t) => t.group).filter((g, i, all) => i === 0 || all[i - 1] !== g);
expect('groups: one run each, in RIBBON_TOOL_GROUPS order', same(groupRuns, RIBBON_TOOL_GROUPS), groupRuns);
expect('one action per tool', new Set(RIBBON_TOOLS.map((t) => t.action)).size === RIBBON_TOOLS.length);

// The Tools menu and the ribbon share their handlers: every menu item calls a ribbon action, and every menu item
// has a ribbon tool (and every ribbon tool a menu item), so any tool of the menu can be put on the ribbon
const simulator = readFileSync(join(process.cwd(), 'src/components/CircuitSimulator.tsx'), 'utf8');
const menuStart = simulator.indexOf("{activeDesktopMenu === 'tools' && (");
const menuEnd = simulator.indexOf("activeDesktopMenu === 'view'", menuStart);
expect('Tools menu found', menuStart > 0 && menuEnd > menuStart, { menuStart, menuEnd });
const menu = simulator.slice(menuStart, menuEnd);
const menuButtons = menu.split('setActiveDesktopMenu(null)').length - 1; // each item closes the menu
const menuActions = [...menu.matchAll(/ribbonActions\.current\.(\w+)\(\)/g)].map((m) => m[1]);
expect('every Tools menu item calls one ribbon action', menuButtons > 0 && menuActions.length === menuButtons, { menuButtons, menuActions });
const ribbonActions = RIBBON_TOOLS.map((t) => t.action as string);
expect('every Tools menu item has a ribbon tool', menuActions.every((a) => ribbonActions.includes(a)), menuActions.filter((a) => !ribbonActions.includes(a)));
expect('every ribbon tool is in the Tools menu', ribbonActions.every((a) => menuActions.includes(a)), ribbonActions.filter((a) => !menuActions.includes(a)));
for (const lang of ['en', 'tr']) {
  await i18n.changeLanguage(lang);
  for (const tool of RIBBON_TOOLS) {
    for (const key of [tool.labelKey, tool.tipKey]) {
      const text = tc(key);
      expect(`${lang} ${tool.id} ${key}`, !!text && text !== key && !text.includes('canvas:'), text);
    }
  }
}

console.log(`${checks - failures}/${checks} checks passed`);
process.exitCode = failures ? 1 : 0;
