// Click check of Settings > Preferences… in the production desktop build (needs `npm run build`), on a fresh profile
// of its own and its own debugging port: opens the menu and the window in light / English, switches the toolbox icon
// style both ways (the toolbox follows at once), the top bar's tools (K-Map off by default, in the Tools menu with every
// other ribbon tool, back on the ribbon when ticked in the window, Restore default), the canvas pattern, then theme and language from the window itself,
// closes it with Esc, reopens it in dark / Turkish, hides, collapses and shows the palette, folds and unfolds it with
// Ctrl+B, the strip's arrow and a strip icon, checks the toolbar has no language switch, and reloads to see the icon
// style and the folded library kept. Prints what it saw as JSON; screenshots go to OUT_DIR (default: %TEMP%/lds-preferences-gui).
//   node tests/preferences/gui.mjs [--port=9417]
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const portArg = process.argv.find((a) => a.startsWith('--port='));
const PORT = portArg ? Number(portArg.slice(7)) : 9417;
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-preferences-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);

const profile = mkdtempSync(join(tmpdir(), 'lds-preferences-profile-'));
const env = { ...process.env };
delete env.NODE_ENV; // the production build in dist/
delete env.ELECTRON_RUN_AS_NODE;
const electronExe = createRequire(import.meta.url)('electron');
// (a window covered by another, or minimized, keeps its timers and animation frames: the clicks wait for renders)
const app = spawn(
  electronExe,
  [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
    '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'],
  { cwd: ROOT, env, stdio: 'ignore' },
);
const out = {};
/** A toolbox icon in the left palette (the window's previews carry the same attribute) */
const TOOLBOX_ICON = `'[data-toolbox-icon]:not([data-preferences="dialog"] *)'`;
let failed = false;
const expect = (name, ok) => {
  out[`ok_${name}`] = ok;
  if (!ok) {
    failed = true;
    console.error(`FAIL ${name}`);
  }
};
try {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      if (list.some((t) => t.type === 'page')) break;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  let c = await connect('');
  await waiter(c.ev)(`document.readyState==='complete' && !!document.querySelector('[data-preferences-menu]')`, 30000);
  const { ev, shot, send } = c;
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 860, deviceScaleFactor: 1, mobile: false });
  await sleep(800);
  const click = (sel) => ev(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); e?.click(); return !!e})()`);
  /** The set the toolbox draws: the line icons carry a stroke on the <svg> */
  const toolboxStyle = () => ev(`(()=>{const s=document.querySelector(${TOOLBOX_ICON}); return s ? (s.getAttribute('stroke') ? 'line' : 'glossy') : null})()`);
  const state = async () =>
    JSON.parse(
      await ev(
        `JSON.stringify({lang: document.documentElement.lang, prefs: localStorage.getItem('lds.preferences'), theme: localStorage.getItem('logic_cad_theme'), checked: [...document.querySelectorAll('[data-preferences-option][aria-checked=true]')].map(e=>e.dataset.preferencesOption), focus: document.activeElement?.dataset?.preferences ?? document.activeElement?.tagName})`,
      ),
    );
  const openDialog = async (name) => {
    await click('[data-preferences-menu]');
    await sleep(300);
    out[`menu_${name}`] = await ev(`document.querySelector('[data-preferences-menu]').textContent + ' / ' + document.querySelector('[data-preferences-open-menu]')?.textContent`);
    await shot(`menu-${name}.png`);
    await click('[data-preferences-open-menu]');
    await waiter(ev)(`!!document.querySelector('[data-preferences="dialog"]')`, 5000);
    await sleep(300);
  };

  /** A screenshot of one part of the page: the box of the first element the selector finds */
  const clipShot = async (name, sel) => {
    const box = JSON.parse(await ev(`(()=>{const r=document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return JSON.stringify({x:r.x,y:r.y,width:r.width,height:r.height})})()`));
    const r = await send('Page.captureScreenshot', { format: 'png', clip: { ...box, scale: 1 } });
    mkdirSync(process.env.OUT_DIR, { recursive: true });
    writeFileSync(join(process.env.OUT_DIR, name), Buffer.from(r.result.data, 'base64'));
  };
  const ribbonTools = () => ev(`[...document.querySelectorAll('[data-ribbon-tool]')].map(b=>b.dataset.ribbonTool).join(',')`);
  const toolsMenu = `[...document.querySelectorAll('button')].find(e=>/^(Araçlar|Tools)$/.test(e.textContent.trim()))`;

  // The top bar's tools: every one but K-Map on the ribbon by default, all of them in the Tools menu
  out.ribbonDefault = await ribbonTools();
  expect('ribbonDefaultNoKmap', out.ribbonDefault === 'truthTable,synth,scope,fsm,testbench,hex,hdl,stats,rv32iProgram,ownIsa,rv32iDebug,terminal,mediaConvert,fpga,presets,pack,datasheets,numberConverter');
  // The row wraps instead of cutting buttons off: every button inside the row, none clipped
  out.ribbonClipped = await ev(`(()=>{const row=document.querySelector('[data-ribbon-tools]').getBoundingClientRect(); return [...document.querySelectorAll('[data-ribbon-tool]')].filter((b)=>{const r=b.getBoundingClientRect(); return r.width===0||r.right>row.right+1||r.left<row.left-1||r.bottom>row.bottom+1||b.scrollWidth>b.clientWidth+1}).map((b)=>b.dataset.ribbonTool).join(',')})()`);
  expect('ribbonNothingClipped', out.ribbonClipped === '');
  await clipShot('ribbon-default.png', '[data-ribbon-tools]');
  await ev(`${toolsMenu}?.click()`);
  await sleep(200);
  const menuHooks = ['kmap', 'fsm', 'testbench', 'hex-editor', 'datasheets', 'number-converter', 'rv32i-program', 'own-isa', 'media-convert', 'terminal', 'rv32i-debug', 'fpga'];
  out.toolsMenuMissing = await ev(`${JSON.stringify(menuHooks)}.filter(h=>!document.querySelector('[data-'+h+'-open-menu]')).join(',')`);
  expect('toolsMenuHasRibbonTools', out.toolsMenuMissing === '');
  await click('[data-kmap-open-menu]');
  await sleep(300);
  expect('kmapOpensFromMenu', await ev(`!!document.querySelector('[data-kmap]')`));
  await click('[data-kmap-close]');
  await sleep(200);
  expect('kmapClosed', await ev(`!document.querySelector('[data-kmap]')`));
  await ev(`${toolsMenu}?.click()`);
  await sleep(200);
  await click('[data-stats-open-menu]');
  await sleep(300);
  // The menu's Statistics entry takes the ribbon button's path: the report is built, so the window opens
  expect('statsOpensFromMenu', await ev(`!!document.querySelector('[data-stats-modal]')`));
  await click('[data-stats-close]');
  await sleep(200);
  expect('statsClosed', await ev(`!document.querySelector('[data-stats-modal]')`));

  // light / English
  await openDialog('en-light');
  const first = await state();
  out.open_en = first;
  expect('defaultGlossy', (await toolboxStyle()) === 'glossy' && first.checked.includes('iconStyle:glossy'));
  expect('focusInDialog', first.focus === 'dialog');
  await shot('dialog-en-light.png');
  // Top bar tools: K-Map off, ticked back on (the ribbon follows at once), Hex hidden, Restore default
  await click('[data-preferences-section="toolbar"]');
  await sleep(200);
  out.ribbonToolsSection = await ev(`document.querySelector('[data-preferences="ribbonTools"]')?.textContent ?? null`);
  expect('ribbonSectionUnchecked', await ev(`document.querySelector('[data-preferences-ribbon-tool="kmap"] input')?.checked === false && document.querySelector('[data-preferences-ribbon-tool="synth"] input')?.checked === true`));
  expect('restoreDisabledOnDefault', await ev(`document.querySelector('[data-preferences="ribbonToolsRestore"]').disabled`));
  await click('[data-preferences-ribbon-tool="kmap"] input');
  await sleep(200);
  out.ribbonWithKmap = await ribbonTools();
  expect('kmapBackOnRibbon', out.ribbonWithKmap.endsWith('datasheets,numberConverter,kmap') && JSON.parse((await state()).prefs ?? '{}').ribbonHidden?.length === 0);
  await clipShot('settings-ribbon-tools.png', '[data-preferences="dialog"]');
  await click('[data-preferences-ribbon-tool="hex"] input');
  await sleep(200);
  expect('hexHidden', !(await ribbonTools()).includes('hex') && JSON.parse((await state()).prefs ?? '{}').ribbonHidden?.join() === 'hex');
  await click('[data-preferences="ribbonToolsRestore"]');
  await sleep(200);
  expect('restoreDefault', (await ribbonTools()) === out.ribbonDefault && JSON.parse((await state()).prefs ?? '{}').ribbonHidden?.join() === 'kmap');
  await click('[data-preferences-section="display"]');
  await sleep(200);
  await click('[data-preferences-option="iconStyle:line"]');
  await sleep(300);
  expect('toolboxLine', (await toolboxStyle()) === 'line');
  await shot('dialog-en-light-line.png');
  await click('[data-preferences-option="iconStyle:glossy"]');
  await sleep(200);
  expect('toolboxGlossy', (await toolboxStyle()) === 'glossy');
  await click('[data-preferences-option="grid:dots"]');
  await click('[data-preferences-option="theme:dark"]');
  await click('[data-preferences-option="language:tr"]');
  await sleep(400);
  const switched = await state();
  out.afterSwitch = switched;
  expect('switched', switched.lang === 'tr' && switched.theme === 'dark' && switched.checked.includes('grid:dots'));
  await shot('dialog-switched-tr-dark.png');
  // Performance: the simulation worker, on by default, off and on again (kept in lds.preferences)
  await click('[data-preferences-section="performance"]');
  await sleep(200);
  const perf = await state();
  expect('simWorkerOnByDefault', perf.checked.includes('simWorker:true'));
  await click('[data-preferences-option="simWorker:false"]');
  await sleep(200);
  const perfOff = await state();
  expect('simWorkerOff', perfOff.checked.includes('simWorker:false') && JSON.parse(perfOff.prefs ?? '{}').simWorker === false);
  out.simWorkerText = await ev(`document.querySelector('[data-preferences="simWorker"]')?.textContent ?? null`);
  await shot('dialog-performance-tr-dark.png');
  await click('[data-preferences-option="simWorker:true"]');
  await sleep(200);
  expect('simWorkerOnAgain', JSON.parse((await state()).prefs ?? '{}').simWorker === true);
  await click('[data-preferences-section="display"]');
  await sleep(200);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(300);
  expect('closedByEsc', await ev(`!document.querySelector('[data-preferences="dialog"]')`));
  const viewMenu = `[...document.querySelectorAll('button')].find(e=>/^(Görünüm|View)$/.test(e.textContent.trim()))`;
  await ev(`${viewMenu}?.click()`);
  await sleep(200);
  out.viewMenuGrid = await ev(`[...document.querySelectorAll('span')].find(s=>/^(dots|lines|clean)$/.test(s.textContent.trim()))?.textContent ?? null`);
  await ev(`${viewMenu}?.click()`);
  await sleep(200);
  expect('sameGridState', out.viewMenuGrid === 'dots');
  await shot('after-esc-tr-dark-dots.png');

  // dark / Turkish
  await openDialog('tr-dark');
  await shot('dialog-tr-dark.png');
  await click('[data-preferences-option="iconStyle:line"]');
  await sleep(300);
  expect('toolboxLineDark', (await toolboxStyle()) === 'line');
  await shot('dialog-tr-dark-line.png');
  await click('[data-preferences-option="toolbox:hidden"]');
  await sleep(300);
  expect('paletteHidden', await ev(`!document.querySelector(${TOOLBOX_ICON})`));
  await click('[data-preferences-option="toolbox:collapsed"]');
  await sleep(300);
  expect('paletteCollapsed', await ev(`!!document.querySelector('[data-toolbox-strip] [data-toolbox-icon]') && !document.querySelector('[data-toolbox-collapse]')`));
  await click('[data-preferences-option="toolbox:shown"]');
  await sleep(300);
  expect('paletteShown', await ev(`!document.querySelector('[data-toolbox-strip]') && !!document.querySelector('[data-toolbox-collapse]')`));
  await click('[data-preferences-option="theme:light"]');
  await sleep(300);
  await shot('dialog-tr-light-line.png');
  await click('[data-preferences="close"]');
  await sleep(300);
  await shot('closed-tr-light-line.png');
  // The toolbar has no language switch any more: the language is in the Preferences window only
  expect('noToolbarLanguageSwitch', await ev(`![...document.querySelectorAll('button')].some(b=>/^(EN|TR)$/.test(b.textContent.trim()))`));
  // Fold / unfold: the header arrow, Ctrl+B both ways, a strip icon opens its group, the strip's arrow
  const folded = () => ev(`!!document.querySelector('[data-toolbox-strip]')`);
  const ctrlB = async () => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'b', code: 'KeyB', windowsVirtualKeyCode: 66, modifiers: 2 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'b', code: 'KeyB', windowsVirtualKeyCode: 66, modifiers: 2 });
    await sleep(250);
  };
  await click('[data-toolbox-collapse]');
  await sleep(250);
  expect('foldByArrow', await folded());
  await ctrlB();
  expect('unfoldByCtrlB', !(await folded()));
  await ctrlB();
  expect('foldByCtrlB', await folded());
  out.stripTitles = await ev(`[...document.querySelectorAll('[data-toolbox-strip-group]')].map(b=>b.title).join(' | ')`);
  await click('[data-toolbox-strip-group="memory"]');
  await sleep(300);
  expect('stripOpensGroup', !(await folded()) && (await ev(`document.querySelector('[data-toolbox-group="memory"]')?.querySelectorAll('[draggable]').length ?? 0`)) > 0);
  await click('[data-toolbox-collapse]');
  await sleep(250);
  await click('[data-toolbox-expand]');
  await sleep(250);
  expect('unfoldByArrow', !(await folded()));
  await ctrlB();
  await ev(`(()=>{setTimeout(()=>location.reload(), 50); return 1})()`);
  c.close();
  await sleep(3000);
  c = await connect('');
  await waiter(c.ev)(`document.readyState==='complete' && !!document.querySelector(${TOOLBOX_ICON})`, 30000);
  await sleep(500);
  out.afterReload = await c.ev(`localStorage.getItem('lds.preferences')`);
  expect('keptCollapsed', await c.ev(`!!document.querySelector('[data-toolbox-strip]')`));
  expect('keptAfterReload', (await c.ev(`document.querySelector(${TOOLBOX_ICON}).getAttribute('stroke')`)) === 'currentColor');
  out.logs = c.logs;
  c.close();
} catch (e) {
  out.error = String(e?.stack ?? e);
  failed = true;
} finally {
  app.kill();
  await sleep(500);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // Electron may still hold a file for a moment
  }
  console.log(JSON.stringify(out, null, 1));
  console.log(failed ? 'preferences gui: FAILED' : 'preferences gui: all checks passed');
  process.exitCode = failed ? 1 : 0;
}
