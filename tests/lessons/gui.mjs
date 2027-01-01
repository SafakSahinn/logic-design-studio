// Click check of the lesson series "What is a port?" (src/lessons/series/portLesson) in the production desktop build
// (needs `npm run build`), on a fresh profile of its own and its own debugging port, the way a student takes it:
// Help > Lessons… opens the list, Start opens lesson 1 on a sheet of its own with its OS machine. Per lesson: Tools >
// C / C++ program… opens the program window, the lesson's sample (port1..port6) goes in, its main.c is replaced by the
// lesson's reference solution (PORT_PROGRAMS, the same text tests/lessons/portLessons.ts passes headless), Compile;
// the OS machine's window (double-click on its body) loads the Program window's ELF and starts it; the lesson panel's
// Check marks the step passed, and the panel's "Next lesson" button opens the next one. Before that, in lesson 1: Check
// with nothing loaded and Check with the untouched starter both fail with a visible message, and a hint shows. In
// lesson 2, before anything is loaded there, Check must say that nothing is loaded (each lesson's machine has a
// component id of its own, port<n>_os: the OS machine's program and console are kept per id across sheets). After each compile the notice
// must not carry an RV32I template load error (a profile V program is for the OS machine). At the end the lesson list shows all six lessons as done. The page must log no exception. Light theme; screenshots go
// to OUT_DIR (default: %TEMP%/lds-lessons-gui).
//   node tests/lessons/gui.mjs [--port=9581]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7) ?? 9581);
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-lessons-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);
if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('no production build: run `npm run build` first');
  process.exit(2);
}
const req = createRequire(join(ROOT, 'package.json'));
const cc = req('./electron/rv32iCompiler.cjs');
if (!cc.findClang({ settings: process.env.LDS_CLANG ? { toolPaths: { clang: process.env.LDS_CLANG } } : {} })?.exe) {
  console.log('SKIP: no clang (set LDS_CLANG to clang.exe, or npm run bundle:llvm)');
  process.exit(0);
}

// the lessons' reference solutions and ids, from the series' own sources
const work = mkdtempSync(join(tmpdir(), 'lds-lessons-gui-'));
const { build } = await import('rolldown');
const bundle = async (src, name) => {
  await build({ input: join(ROOT, src), platform: 'node', output: { file: join(work, name), format: 'esm' }, logLevel: 'warn' });
  return import(pathToFileURL(join(work, name)).href);
};
const { PORT_PROGRAMS } = await bundle('src/lessons/series/portLesson/programs.ts', 'programs.mjs');
const LESSON_IDS = ['platform', 'draw', 'input', 'time', 'skeleton', 'profile'].map((id) => `portLesson.${id}`);
// lessons whose programs end by themselves (lesson 3's after a while with no Escape: "no quit key"); the games of
// lessons 5 and 6 run until Escape, pressed here on the machine window's display
const ENDS_ALONE = new Set([0, 1, 2, 3]);

const profile = mkdtempSync(join(tmpdir(), 'lds-lessons-gui-profile-'));
const env = { ...process.env };
delete env.NODE_ENV;
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(req('electron'), [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling',
  // (the OS machine's display draws on requestAnimationFrame, which stops while other windows cover the app's)
  '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], { cwd: ROOT, env, stdio: 'ignore' });

const fails = [];
const expect = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? `: ${detail}` : ''}`);
  if (!ok) fails.push(name);
  return !!ok;
};
let c;
try {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).some((t) => t.type === 'page')) break;
    } catch {
      // not up yet
    }
    await sleep(500);
  }
  c = await connect('');
  const { ev, send, shot } = c;
  const wait = waiter(ev);
  const ready = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`;
  await wait(ready, 60000);
  await ev(`(()=>{localStorage.setItem('lds.language','en'); localStorage.setItem('i18nextLng','en'); localStorage.setItem('logic_cad_theme','light'); localStorage.removeItem('logic_workspace_autosave'); return 1})()`);
  await send('Page.reload', { ignoreCache: true });
  await sleep(1500);
  await wait(ready, 60000);
  await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(800);

  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const text = (sel) => ev(`${q(sel)}?.textContent ?? ''`);
  const clickAt = async (x, y, clickCount = 1) => {
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount });
  };
  /** A real mouse click in the middle of the element (false when there is none) */
  const click = async (sel) => {
    const r = JSON.parse((await ev(`(()=>{const e=${q(sel)}; if(!e) return 'null'; e.scrollIntoView({block:'nearest'}); const b=e.getBoundingClientRect(); return JSON.stringify([b.x+b.width/2,b.y+b.height/2])})()`)) ?? 'null');
    if (!r) return false;
    await clickAt(r[0], r[1]);
    return true;
  };
  /** Opens a menu of the desktop menu bar by its label, then clicks the entry */
  const menu = async (label, entry) => {
    const at = await ev(`(()=>{const m=[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(label)} && e.getBoundingClientRect().y<60); if(!m) return null; const r=m.getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2]})()`);
    if (!at) throw new Error(`no ${label} menu`);
    await clickAt(at[0], at[1]);
    if (!(await wait(`!!${q(entry)}`, 3000))) throw new Error(`no ${entry} in the ${label} menu`);
    await click(entry);
  };
  const panel = '[data-lesson-panel="open"]';
  /** The lesson panel's result after Check: passed, or the first failure's text */
  const check = async () => {
    await wait(`!${q('[data-lesson-check]')}?.disabled`, 5000);
    await click('[data-lesson-check]');
    await sleep(300);
    await wait(`!${q('[data-lesson-check]')}?.disabled`, 60000);
    return ev(`(()=>{const p=document.querySelector('[data-lesson-passed]'); if(p) return 'passed: '+p.textContent; const f=document.querySelector('[data-lesson-result][data-status="fail"]'); return f ? 'fail: '+f.textContent : 'none: '+(document.querySelector('${panel}')?.textContent ?? '').slice(-300)})()`);
  };
  const program = (h) => `[data-rv32i-program="${h}"]`;
  /** Tools > C / C++ program…, the lesson's sample, main.c as given (the starter when null), Compile */
  const compile = async (n, source) => {
    await menu('Tools', '[data-rv32i-program-open-menu]');
    if (!(await wait(`!!${q(program('samples'))}`, 10000))) throw new Error('the program window did not open');
    await ev(`(()=>{const s=${q(program('samples'))}; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'port${n}'); s.dispatchEvent(new Event('change',{bubbles:true})); return 1})()`);
    await sleep(300);
    if (await ev(`!!${q(program('sample-replace'))}`)) await click(program('sample-replace'));
    await wait(`(${q(program('source'))}?.value ?? '').includes('What is a port? ${n}:')`, 5000);
    if (source !== null) {
      await ev(`(()=>{const a=${q(program('source'))}; a.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(a, ${JSON.stringify(source)}); a.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
      await sleep(200);
    }
    await click(program('compile'));
    const notice = await wait(`(()=>{const t=${q(program('notice'))}?.textContent||''; return /^Compiled|error|fail/i.test(t) && !/running|linking/i.test(t) ? t : ''})()`, 90000);
    return String(notice);
  };
  const closeProgram = () => click(program('close'));
  let W = '';
  /** Double-click the lesson sheet's OS machine: its window */
  const openMachine = async () => {
    const r = JSON.parse((await ev(`JSON.stringify(${q('[data-os-machine-body="status"]')}?.getBoundingClientRect() ?? null)`)) ?? 'null');
    if (!r) return false;
    await clickAt(r.x + r.width / 2, r.y + r.height / 2 + 40, 1);
    await clickAt(r.x + r.width / 2, r.y + r.height / 2 + 40, 2);
    return !!(await wait(`!!${q(W)}`, 5000));
  };
  const status = () => text(`${W} [data-os-machine="status"]`);

  // Help > Lessons…: the series in the list
  await menu('Help', '[data-menu-lessons]');
  expect('lessonListOpens', await wait(`!!${q('[data-lesson-list]')}`, 5000));
  expect('seriesListed', await ev(`${JSON.stringify(LESSON_IDS)}.every(id=>!!document.querySelector('[data-lesson-entry="'+id+'"]'))`) === true);
  await shot('port-lesson-list.png');
  await click(`[data-lesson-start="${LESSON_IDS[0]}"]`);
  expect('lesson1Opens', await wait(`!!${q(panel)} && !${q('[data-lesson-list]')} && !!${q('[data-os-machine-body="status"]')}`, 10000));

  for (let i = 0; i < 6; i++) {
    const n = i + 1;
    const id = LESSON_IDS[i];
    W = `[data-os-machine-window="port${n}_os"]`;
    const title = await ev(`${q(panel)}?.textContent.slice(0, 80)`);
    expect(`${id}: panel shows the lesson`, await wait(`!!${q('[data-lesson-step="run"]')} && !${q('[data-lesson-passed]')}`, 5000), String(title));

    if (i === 0) {
      // the wrong answers: nothing loaded, then the starter as it comes (plat_putc does nothing)
      const none = await check();
      expect(`${id}: Check with no program fails with a message`, /^fail: .*(load|Load)/.test(none), none.slice(0, 160));
      const starter = await compile(n, null);
      expect(`${id}: the starter compiles`, starter.startsWith('Compiled'), starter.slice(0, 160));
      await closeProgram();
      expect(`${id}: machine window opens`, await openMachine());
      await click(`${W} [data-os-machine="compiled"]`);
      await wait(`/loaded/.test(${q(`${W} [data-os-machine="notice"]`)}?.textContent ?? '')`, 5000);
      await click(`${W} [data-os-machine="close"]`);
      const wrong = await check();
      expect(`${id}: the starter is rejected with a visible failure`, /^fail: /.test(wrong) && (await ev(`!!${q('[data-lesson-result][data-status="fail"]')}?.offsetParent`)) === true, wrong.slice(0, 200));
      await click('[data-lesson-hint]');
      const hint = await wait(`${q('[data-lesson-hint-text]')}?.textContent`, 3000);
      expect(`${id}: a hint shows`, typeof hint === 'string' && hint.length > 20, String(hint).slice(0, 120));
      await shot('port-lesson-1-wrong.png');
    }
    if (i === 1) {
      // a new lesson's machine starts empty: lesson 1's program, loaded into lesson 1's machine, does not count here
      const before = await check();
      expect(`${id}: Check before loading says nothing is loaded`, /^fail: .*no program loaded/.test(before), before.slice(0, 200));
    }

    // the reference solution, compiled in the program window
    const compiled = await compile(n, PORT_PROGRAMS[i].solution);
    expect(`${id}: the solution compiles`, compiled.startsWith('Compiled'), compiled.slice(0, 200));
    // (a profile V program is not loaded into an RV32I template after the compile: no ROM / RAM error in the notice)
    expect(`${id}: no template load error after the compile`, !/outside the ROM|RV32I template/.test(compiled), compiled.slice(0, 200));
    await closeProgram();
    // into the machine and run
    expect(`${id}: machine window opens`, await openMachine());
    await click(`${W} [data-os-machine="compiled"]`);
    const loaded = await wait(`(()=>{const t=${q(`${W} [data-os-machine="notice"]`)}?.textContent ?? ''; return /loaded/.test(t) ? t : ''})()`, 5000);
    expect(`${id}: the program window's ELF loads`, !!loaded, String(loaded));
    await click(`${W} [data-os-machine="toggle"]`);
    if (ENDS_ALONE.has(i)) {
      const end = await wait(`(()=>{const s=${q(`${W} [data-os-machine="status"]`)}?.textContent ?? ''; return s.startsWith('The program ended') ? s : ''})()`, 15000);
      expect(`${id}: runs to exit code 0 in the window`, end === 'The program ended with exit code 0', String(end || (await status())));
      if (i === 0) expect(`${id}: the console shows the game's greeting`, /hello from the game\s*score 42/.test(await text(`${W} [data-os-machine="screen"]`)));
      if (i === 1) await shot('port-lesson-2-display.png');
      if (i === 2) expect(`${id}: no keys pressed: the game says so`, /no quit key/.test(await text(`${W} [data-os-machine="screen"]`)));
    } else {
      // the game draws: the display comes on; Escape on the focused display ends it
      const canvas = `${W} [data-os-machine="display-canvas"]`;
      expect(`${id}: the display shows the game`, !!(await wait(`!!${q(canvas)}`, 5000)));
      expect(`${id}: runs in the window`, /^Running/.test(await status()), await status());
      await click(canvas);
      await wait(`document.activeElement === ${q(canvas)}`, 2000);
      if (i === 4) await shot('port-lesson-5-game.png');
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Escape', key: 'Escape', windowsVirtualKeyCode: 27 });
      const end = await wait(`(()=>{const s=${q(`${W} [data-os-machine="status"]`)}?.textContent ?? ''; return s.startsWith('The program ended') ? s : ''})()`, 5000);
      expect(`${id}: Escape ends the game with exit code 0`, end === 'The program ended with exit code 0', String(end || (await status())));
    }
    await click(`${W} [data-os-machine="close"]`);
    await wait(`!${q(W)}`, 3000);

    const r = await check();
    const last = i === 5;
    expect(`${id}: Check passes`, r.startsWith(last ? 'passed: Lesson complete.' : 'passed: '), r.slice(0, 200));
    if (i === 0) await shot('port-lesson-1-passed.png');
    if (!last) {
      const next = await ev(`(()=>{const b=[...document.querySelectorAll('[data-lesson-passed] button')].find(b=>b.textContent.startsWith('Next lesson')); return b ? b.textContent : ''})()`);
      expect(`${id}: offers the next lesson`, !!next, next);
      await ev(`[...document.querySelectorAll('[data-lesson-passed] button')].find(b=>b.textContent.startsWith('Next lesson'))?.click()`);
      await wait(`!${q('[data-lesson-passed]')}`, 5000);
      await sleep(500);
    } else await shot('port-lesson-6-done.png');
  }

  // the list: all six done
  await menu('Help', '[data-menu-lessons]');
  await wait(`!!${q('[data-lesson-list]')}`, 5000);
  const states = await ev(`JSON.stringify(${JSON.stringify(LESSON_IDS)}.map(id=>{const e=document.querySelector('[data-lesson-entry="'+id+'"]'); return [...(e?.querySelectorAll('span') ?? [])].some(s=>s.textContent.trim()==='Done')}))`);
  expect('series complete: every lesson Done in the list', JSON.parse(states).every(Boolean), states);
  await ev(`${q(`[data-lesson-entry="${LESSON_IDS[0]}"]`)}?.scrollIntoView()`);
  await shot('port-lesson-list-done.png');
  expect('noException', !c.logs.some((l) => l.startsWith('EXC')), c.logs.filter((l) => l.startsWith('EXC')).join(' / ').slice(0, 600));
} catch (e) {
  expect('no error', false, String(e?.stack ?? e));
  try {
    await c?.shot('port-lesson-error.png');
  } catch {
    // no page
  }
} finally {
  c?.close();
  app.kill();
  await sleep(500);
  spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
  for (const d of [profile, work]) {
    try {
      rmSync(d, { recursive: true, force: true });
    } catch {
      // still locked
    }
  }
}
console.log(`screenshots: ${process.env.OUT_DIR}`);
if (fails.length) {
  console.log(`FAIL ${fails.length}: ${fails.join(', ')}`);
  process.exit(1);
}
console.log('lessons gui: all passed');
process.exit(0);
