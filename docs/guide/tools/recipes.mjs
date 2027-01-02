// The screenshots of the user guide: one recipe per picture. A recipe gets the page helpers of shots.mjs and leaves
// a file img/<lang>/<name>.png. Texts are found through the app's own locale strings (h.T), so the same recipe runs
// in both UI languages. The left component library is hidden (h.open) unless a picture is about it.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The parts at the right end of the LDS-16 circuit: the TTY, the OUT digits and the timer registers */
const LDS16_IO = '8 rows x 32|HEXOUT|DQ0enTIMER_';

const MENU_CLIP = { x: 0, y: 0, width: 620, height: 640 };

/** Sets a React-controlled input, textarea or select */
const setValue = (h, selector, value) =>
  h.ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return 'none';const proto=e.tagName==='SELECT'?HTMLSelectElement:e.tagName==='TEXTAREA'?HTMLTextAreaElement:HTMLInputElement;Object.getOwnPropertyDescriptor(proto.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));return 'ok'})()`);

/** Tools menu, then one of its items by data attribute */
async function toolsItem(h, attr) {
  await h.click(h.T('canvas', 'menu.tools'));
  await h.clickSel(`[${attr}]`);
}

/** Opens the C / C++ program window on a sample; compile = also compile and load it */
async function programSample(h, sample, compile) {
  await toolsItem(h, 'data-rv32i-program-open-menu');
  await setValue(h, '[data-rv32i-program="samples"]', sample);
  await h.sleep(500);
  await h.ev(`document.querySelector('[data-rv32i-program="sample-replace"]')?.click()`);
  await h.sleep(800);
  if (!compile) return;
  await h.clickSel('[data-rv32i-program="compile"]');
  for (let i = 0; i < 300; i++) {
    const t = await h.ev(`document.querySelector('[data-rv32i-program="notice"]')?.textContent||''`);
    if (/ELF/.test(t)) break;
    if (/error|hata/i.test(t)) throw new Error(`compile: ${t}`);
    await h.sleep(300);
  }
  await h.sleep(800);
}

/** Opens the own-processor window and loads one of its samples (asks first only when the texts were edited) */
async function ownIsaSample(h, id) {
  await toolsItem(h, 'data-own-isa-open-menu');
  await h.sleep(600);
  await setValue(h, '[data-own-isa="samples"]', id);
  await h.sleep(600);
  await h.ev(`document.querySelector('[data-own-isa="sample-replace"]')?.click()`);
  await h.sleep(600);
}

/** The ALU of a processor preset opened on its own sheet, the whole sheet in view */
// (appFrame: keep the view the app frames an opened IC sheet with, wires' lanes included, as on the gate-level sheets)
async function aluInside(h, id, name, appFrame = false) {
  await h.open(id, { fit: 0.95 });
  const ps = await h.parts();
  const alu = ps.filter((p) => /ALU/.test(p.text)).sort((a, b) => a.w * a.h - b.w * b.h).pop();
  if (!alu) throw new Error('no ALU part: ' + ps.map((p) => p.text).join(' / '));
  await h.mouse(alu.x, alu.y, { clickCount: 1 });
  await h.mouse(alu.x, alu.y, { clickCount: 2 });
  await h.sleep(1500);
  // the chip opens on a sheet of its own: switch to that tab when the view stayed on the main circuit (the sheet
  // tabs sit below the ribbon, whose tool row may wrap onto a second line)
  await h.ev(`(()=>{const b=[...document.querySelectorAll('button,div[role=tab],span')].filter(e=>e.offsetParent!==null&&/ALU/.test(e.textContent||'')&&e.getBoundingClientRect().y<175&&e.getBoundingClientRect().y>100).pop();b?.click();return !!b})()`);
  await h.sleep(1500);
  await h.key('Escape', 'Escape', 0, 27);
  if (!appFrame) {
    await h.clickTitle(h.T('canvas', 'controls.resetView'));
    await h.sleep(800);
    await h.fit(0.9);
  }
  await h.shot(name);
}

const part = async (h, re) => {
  const p = (await h.parts()).find((q) => re.test(q.text));
  if (!p) throw new Error(`no part ${re}`);
  return p;
};

/** A preset after `wait` ms, cut to the circuit (crop: false keeps the whole window) */
const preset = (name, id, wait = 1500, fill, { crop = true } = {}) => ({
  name,
  async run(h) {
    await h.open(id, fill ? { fit: fill } : {});
    await h.sleep(wait);
    await h.shot(name, crop ? await h.circuitClip() : undefined);
  },
});

/** A big circuit whole (the window) and a close-up of the canvas around the part matching `re` */
const bigCircuit = (name, id, re, fill = 0.3, wait = 1500) => ({
  name,
  async run(h) {
    await h.open(id, { fit: 0.95 });
    await h.sleep(wait);
    await h.shot(name);
    await h.fit(fill, 30, re);
    await h.shot(`${name}-detail`, await h.canvasClip());
  },
});

/** A dialog over a preset: the dialog alone (modal) or the whole window */
const dialog = (name, id, open, wait = 800, whole = false) => ({
  name,
  async run(h) {
    await h.open(id);
    await open(h);
    await h.sleep(wait);
    if (whole) await h.shot(name);
    else {
      try {
        await h.shotModal(name);
      } catch {
        await h.shot(name);
      }
    }
  },
});

// ---- lesson mode (chapter "Lessons") ----------------------------------------------------------------------------

const ROOT = new URL('../../..', import.meta.url);
const SAMPLE_LESSON = fileURLToPath(new URL('docs/lessons/majority.ldslesson', ROOT));
const LESSON_T0 = Date.UTC(2026, 11, 31, 8, 30, 0);

/** Help > Lessons… */
async function lessonList(h) {
  await h.menu('menu.help');
  await h.clickSel('[data-menu-lessons]');
  await h.sleep(600);
}

/**
 * The half adder lesson open at `step` on the half adder preset (an OR gate for the sum with `wrongSum`), the steps
 * in `passed` passed: the preset saved as a project, changed, and given back to the page as its autosave
 */
async function halfAdderLessonAt(h, step, passed, wrongSum = false) {
  await h.open('half_adder', { fit: false });
  await h.keepDownloads();
  await h.key('s', 'KeyS', 2, 83);
  await h.sleep(1000);
  const text = await h.ev(`window.__dl.length ? window.__dl[window.__dl.length - 1].text : ''`);
  if (!text) throw new Error('the project was not saved');
  const p = JSON.parse(text);
  const sheetId = p.activeSheetId;
  const sheet = p.sheets.find((x) => x.id === sheetId);
  sheet.name = h.T('gatesToCpu', 'halfAdder.title');
  if (wrongSum) for (const list of [p.components, sheet.components]) for (const c of list) if (c.id === 'gate_xor') Object.assign(c, { type: 'or', label: '' });
  p.lesson = { id: 'gatesToCpu.halfAdder', version: 1, step, sheetId };
  const steps = Object.fromEntries(passed.map((id, i) => [id, { passedAt: LESSON_T0 + i * 240000, hints: 0 }]));
  const progress = { v: 1, lessons: { 'gatesToCpu.halfAdder': { version: 1, status: 'started', steps, current: step, sheetId } } };
  await h.reload(`localStorage.setItem('logic_workspace_autosave', ${JSON.stringify(JSON.stringify(p))}); localStorage.setItem('lds.lessons.progress', ${JSON.stringify(JSON.stringify(progress))})`);
  await h.sleep(800);
}

/** The lesson panel's box (CSS pixels), with a margin to the left */
async function lessonPanelClip(h, height) {
  const r = await h.ev(`(()=>{const b=document.querySelector('[data-lesson-panel]').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
  return { x: Math.round(r.x - 8), y: Math.round(r.y), width: Math.round(r.w + 8), height: Math.round(height ?? r.h) };
}

/** Two students' progress files, written to the temp folder in the language of the picture */
function progressFixtures(h) {
  const dir = mkdtempSync(join(tmpdir(), 'lds-guide-progress-'));
  const title = (k) => h.T('gatesToCpu', `${k}.title`);
  const lesson = (k, ids, passed, hints = {}) => ({
    version: 1,
    status: passed >= ids.length ? 'done' : 'started',
    title: title(k),
    stepOrder: ids,
    steps: Object.fromEntries(ids.slice(0, Math.max(passed, 1)).map((id, i) => [id, { hints: hints[id] ?? 0, ...(i < passed ? { passedAt: LESSON_T0 + i * 300000 } : {}) }])),
  });
  const ha = ['inputs', 'outputs', 'sum', 'carry', 'verify', 'package'];
  const fa = ['firstHalf', 'secondHalf', 'carryOut', 'useHalfAdders', 'package'];
  const files = [
    { student: 'Ayşe Yılmaz', lessons: { 'gatesToCpu.halfAdder': lesson('halfAdder', ha, 6, { sum: 1 }), 'gatesToCpu.fullAdder': lesson('fullAdder', fa, 2, { carryOut: 2 }) } },
    { student: 'Mehmet Kaya', lessons: { 'gatesToCpu.halfAdder': lesson('halfAdder', ha, 3, { sum: 3 }) } },
  ];
  return files.map((f, i) => {
    const path = join(dir, `student${i + 1}.ldsprogress`);
    writeFileSync(path, JSON.stringify({ format: 'ldsprogress', v: 1, exportedAt: new Date(LESSON_T0).toISOString(), ...f }));
    return path;
  });
}

export const RECIPES = [
  {
    name: 'window-empty',
    async run(h) {
      await h.open(undefined, { toolbox: true });
      await h.shot('window-empty');
    },
  },
  {
    name: 'window-dark',
    theme: 'dark',
    async run(h) {
      await h.open('full_adder');
      await h.sleep(1000);
      await h.shot('window-dark');
    },
  },
  {
    name: 'toolbox',
    async run(h) {
      await h.open('half_adder', { toolbox: true, fit: 0.6 });
      await h.shot('toolbox', { x: 0, y: 0, width: 760, height: 900 });
    },
  },
  {
    name: 'menu-file',
    async run(h) {
      await h.open('half_adder', { fit: false });
      await h.click(h.T('canvas', 'menu.file'));
      await h.shot('menu-file', MENU_CLIP);
    },
  },
  {
    name: 'menu-simulation',
    async run(h) {
      await h.open('half_adder', { fit: false });
      await h.click(h.T('canvas', 'menu.simulation'));
      await h.shot('menu-simulation', { x: 0, y: 0, width: 620, height: 820 });
    },
  },
  {
    name: 'menu-tools',
    async run(h) {
      await h.open('half_adder', { fit: false });
      await h.click(h.T('canvas', 'menu.tools'));
      await h.shot('menu-tools', MENU_CLIP);
    },
  },
  preset('half-adder', 'half_adder'),
  {
    name: 'half-adder-on',
    async run(h) {
      await h.open('half_adder');
      const a = (await h.parts()).filter((p) => /OFF|ON/.test(p.text));
      for (const s of a) await h.mouse(s.x, s.y);
      await h.key('Escape', 'Escape', 0, 27);
      await h.sleep(1200);
      await h.shot('half-adder-on');
    },
  },
  {
    name: 'attributes',
    async run(h) {
      await h.open('half_adder');
      const x = await part(h, /^XOR/);
      await h.mouse(x.x, x.y);
      await h.sleep(800);
      await h.shot('attributes', { x: 600, y: 201, width: 840, height: 360 });
    },
  },
  {
    name: 'palette',
    async run(h) {
      await h.open('half_adder');
      await h.key('/', 'Slash', 0, 191);
      await h.sleep(500);
      await h.type('xor');
      await h.sleep(600);
      await h.shotModal('palette');
    },
  },
  preset('counter', 'counter_hex_demo', 3500),
  dialog('presets', 'half_adder', (h) => h.menu('menu.file', h.T('canvas', 'menu.presets').replace(/\.+$/, ''))),
  dialog('truth-table', 'full_adder', (h) => h.click(h.T('canvas', 'toolbar.truthTable'))),
  dialog('kmap', 'full_adder', (h) => toolsItem(h, 'data-kmap-open-menu')),
  dialog('synth', 'half_adder', (h) => h.click(h.T('canvas', 'toolbar.synth'))),
  dialog('scope', 'counter_hex_demo', (h) => h.click(h.T('canvas', 'toolbar.scope')), 6000, true),
  dialog('fsm', 'half_adder', (h) => h.click(h.T('canvas', 'toolbar.fsm'))),
  dialog('testbench', 'full_adder', (h) => h.click('Testbench')),
  dialog('stats', 'full_adder', (h) => h.click(h.T('canvas', 'toolbar.stats'))),
  dialog('base', 'half_adder', (h) => toolsItem(h, 'data-number-converter-open-menu')),
  dialog('datasheet', 'half_adder', (h) => h.click('Datasheets')),
  preset('bus', 'bus_split_join'),
  preset('ram', 'ram_memory_demo'),
  dialog('hex-editor', 'ram_memory_demo', (h) => h.click(h.T('canvas', 'toolbar.hex'))),
  dialog('packager', 'full_adder', (h) => h.click(h.T('canvas', 'toolbar.pack'))),
  dialog('hdl', 'full_adder', (h) => h.click('HDL & FPGA')),
  dialog('fpga', 'counter_hex_demo', (h) => toolsItem(h, 'data-fpga-open-menu'), 2500),
  { name: 'ic-inside', run: (h) => aluInside(h, 'rv32i_template', 'ic-inside') },
  // the gate-level preview (chapter 10a): the ALU of the gate-level template opened, and Snake on the gate console
  { name: 'gate-inside', run: (h) => aluInside(h, 'rv32i_gate_template', 'gate-inside', true) },
  {
    name: 'gate-game',
    async run(h) {
      await h.open('rv32i_gate_game', { fit: 0.95 });
      // the preset starts Snake on its own, in fast mode; at 1 MHz on the toolbar the gate-level core runs as fast as
      // it can and draws its first picture within a few seconds
      await setValue(h, '[data-toolbar-clock-more]', '1000000');
      // the whole window (the status bar notes the real clock rate), with the menu and the selection a right-drag of
      // the framing may leave closed; shot at the first picture: no one steers, so the snake soon hits a wall
      await h.key('Escape', 'Escape', 0, 27);
      await h.mouse(1000, 45); // an empty spot of the ribbon: closes the menu
      await h.waitColour('32 × 32', 60000);
      await h.sleep(1500);
      await h.shot('gate-game');
    },
  },
  {
    name: 'appearance',
    async run(h) {
      await h.open('rv32i_template', { fit: 0.95 });
      const ps = await h.parts();
      const alu = ps.filter((p) => /ALU/.test(p.text)).sort((a, b) => a.w * a.h - b.w * b.h).pop();
      await h.mouse(alu.x, alu.y);
      await h.mouse(alu.x, alu.y, { button: 'right' });
      await h.sleep(500);
      await h.click(h.T('canvas', 'icMenu.editLook').replace('…', ''));
      await h.sleep(1200);
      await h.shot('appearance');
    },
  },
  bigCircuit('rv32i', 'rv32i_template', 'RV-DEC', 0.55),
  bigCircuit('skeleton', 'rv32i_skeleton', '^RV-CPU', 0.4),
  dialog('program', 'rv32i_template', (h) => programSample(h, 'hello', false)),
  dialog('program-compiled', 'rv32i_template', (h) => programSample(h, 'hello', true)),
  {
    name: 'game',
    async run(h) {
      await h.open('rv32i_game');
      await programSample(h, 'snake', true);
      await h.ev(`document.querySelector('[data-rv32i-program="fast-switch"]')?.click()`);
      await h.sleep(400);
      await h.clickSel('[data-rv32i-program="close"]');
      // the game draws the walls in grey first, then the snake and the food in colour
      await h.waitColour('32 × 32');
      await h.sleep(4000);
      await h.shot('game');
      await h.fit(0.55, 30, '32 × 32');
      await h.waitColour('32 × 32');
      await h.shot('game-detail', await h.canvasClip());
    },
  },
  {
    name: 'debugger',
    async run(h) {
      await h.open('rv32i_template');
      await programSample(h, 'fibonacci', true);
      await h.clickSel('[data-rv32i-program="close"]');
      await toolsItem(h, 'data-rv32i-debug-open-menu');
      await h.sleep(800);
      await setValue(h, '[data-rv32i-debug="bp-text"]', 'main');
      await h.clickSel('[data-rv32i-debug="bp-add"]');
      await h.clickSel('[data-rv32i-debug="reset"]');
      await h.ev(`document.querySelector('[data-rv32i-debug="continue"]')?.click()`);
      await h.sleep(4000);
      for (let i = 0; i < 6; i++) {
        await h.ev(`document.querySelector('[data-rv32i-debug="step"]')?.click()`);
        await h.sleep(500);
      }
      await h.sleep(800);
      const r = await h.ev(`(()=>{const b=document.querySelector('[data-rv32i-debug="window"]').getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
      await h.shot('debugger', { x: Math.max(0, r.x - 12), y: Math.max(0, r.y - 12), width: Math.min(1440 - Math.max(0, r.x - 12), r.w + 24), height: Math.min(900 - Math.max(0, r.y - 12), r.h + 24) });
    },
  },
  {
    name: 'brick',
    async run(h) {
      await h.open('rv32i_brick_6', { fit: 0.95 });
      await h.sleep(3000);
      await h.shot('brick');
      await h.fit(0.6, 30, '^FIELD');
      await h.shot('brick-detail', await h.canvasClip());
    },
  },
  preset('vga', 'vga_text_demo', 5000),
  preset('tilesprite', 'tilesprite_seaside_demo', 4000),
  preset('graphics3d', 'graphics3d_shapes_demo', 4000),
  preset('uart', 'terminal_uart_hello', 5000),
  // chapter 12: the own-processor window on the preemptive kernel, the LDS-16 circuit, and the kernel running on it
  dialog('own-isa', 'own_isa_cpu', async (h) => {
    await ownIsaSample(h, 'preemptKernel');
    await h.clickSel('[data-own-isa="build"]');
  }, 2500),
  // (the parts off the screen are not drawn, so the close-up
  // picks parts in view: the TTY, the OUT digits and the timer registers at the right end)
  {
    name: 'lds16',
    async run(h) {
      await h.open('own_isa_cpu', { fit: 0.95 });
      await h.sleep(1500);
      await h.shot('lds16');
      await h.fit(0.75, 30, LDS16_IO);
      await h.shot('lds16-detail', await h.canvasClip());
    },
  },
  {
    name: 'lds16-kernel',
    async run(h) {
      await h.open('own_isa_cpu', { fit: 0.95 });
      await ownIsaSample(h, 'preemptKernel');
      await h.clickSel('[data-own-isa="load"]');
      await h.sleep(1500);
      await h.clickSel('[data-own-isa="close"]');
      await h.clickSel('[data-desktop-menu="sim"]');
      await h.clickSel('[data-sim-timing="fast"]');
      await h.key('Escape', 'Escape', 0, 27);
      await setValue(h, '[data-toolbar-clock-more]', '100000');
      await h.mouse(1000, 45); // an empty spot of the ribbon: closes a menu left open
      // OUT and the TTY, close; task C writes a line every three ticks, so after a few seconds the TTY has several
      await h.fit(0.75, 30, LDS16_IO);
      await h.sleep(9000);
      await h.shot('lds16-kernel', await h.canvasClip());
    },
  },
  // chapter 9: the Expand to gates window on the SERV sample's Verilog part (before generating: that needs Yosys)
  {
    name: 'hdl-gates',
    async run(h) {
      await h.open('rv32i_hdl_serv', { fit: 0.9 });
      await h.sleep(2000);
      const p = (await h.parts()).find((q) => /^lds_servclk/.test(q.text));
      if (!p) throw new Error('no SERV Verilog part');
      await h.mouse(p.x, p.y);
      await h.sleep(600);
      await h.click(h.T('verilog', 'gates.button'));
      await h.sleep(800);
      await h.shotModal('hdl-gates');
    },
  },
  dialog('media', 'half_adder', (h) => toolsItem(h, 'data-media-convert-open-menu')),
  // chapter "Settings": the Preferences window on its Top bar tools section (K-Map hidden by default)
  dialog('preferences', 'half_adder', async (h) => {
    await h.clickSel('[data-preferences-menu]');
    await h.click(h.T('prefs', 'menu.preferences'));
    await h.clickSel('[data-preferences-section="toolbar"]');
  }),
  // chapter "The OS machine": the Doom preset with the machine's window open and the game on the Display panel
  // (needs build/doom-dist from npm run bundle:doom; the window opens with the preset, else a double-click opens it)
  {
    name: 'os-machine-doom',
    async run(h) {
      await h.open('os_machine_doom', { fit: 0.5 });
      const W = '[data-os-machine-window]';
      for (let i = 0; i < 20 && !(await h.ev(`!!document.querySelector('${W}')`)); i++) await h.sleep(250);
      if (!(await h.ev(`!!document.querySelector('${W}')`))) {
        const r = await h.ev(`(()=>{const e=document.querySelector('[data-comp-id="doom_os"]');if(!e)return null;const b=e.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()`);
        if (!r) throw new Error('no Doom machine on the canvas');
        await h.mouse(r.x, r.y, { clickCount: 1 });
        await h.mouse(r.x, r.y, { clickCount: 2 });
        await h.sleep(800);
      }
      const DC = `document.querySelector('${W} [data-os-machine="display-canvas"]')`;
      if (!(await h.ev(`!!${DC}`))) await h.clickSel(`${W} [data-os-machine="display-toggle"]`);
      let n = 0;
      for (let t = 0; t < 120000 && n <= 60; t += 500) {
        n = Number(await h.ev(`${DC}?.dataset.presents ?? 0`));
        await h.sleep(500);
      }
      if (n <= 60) throw new Error(`Doom drew only ${n} frames`);
      // the window opens by the part, partly past the right edge: drag its title bar to the top left first
      const rect = `(()=>{const r=document.querySelector('${W}').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()`;
      const w0 = await h.ev(rect);
      const sx = w0.x + 12, sy = w0.y + 16, tx = 40 + 12, ty = 60 + 16;
      await h.ev(`(()=>{const e=document.querySelector('${W}');const o={bubbles:true,pointerId:1,isPrimary:true,button:0,buttons:1};const hd=document.elementFromPoint(${sx},${sy});hd.dispatchEvent(new PointerEvent('pointerdown',{...o,clientX:${sx},clientY:${sy}}));for(let i=1;i<=10;i++){const x=${sx}+(${tx}-${sx})*i/10,y=${sy}+(${ty}-${sy})*i/10;window.dispatchEvent(new PointerEvent('pointermove',{...o,clientX:x,clientY:y}));hd.dispatchEvent(new PointerEvent('pointermove',{...o,clientX:x,clientY:y}))}window.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0,clientX:${tx},clientY:${ty}}));hd.dispatchEvent(new PointerEvent('pointerup',{...o,buttons:0,clientX:${tx},clientY:${ty}}));return 1})()`);
      await h.sleep(500);
      await h.mouse(1430, 890);
      await h.sleep(300);
      const b = await h.ev(`(()=>{const e=document.querySelector('${W}');const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()`);
      const m = 10, x = Math.max(0, b.x - m), y = Math.max(0, b.y - m);
      await h.shot('os-machine-doom', { x, y, width: Math.min(1440 - x, b.w + 2 * m), height: Math.min(900 - y, b.h + 2 * m) });
    },
  },
  dialog('shortcuts', 'half_adder', (h) => h.click(h.T('canvas', 'controls.shortcuts'))),
  // chapter "Lessons": the lesson list, a failed check with its counterexample and hint, a passed step, the teacher
  // tools with an imported lesson, its panel with the book link, and a class's progress table
  { name: 'lesson-list', async run(h) { await h.open(); await lessonList(h); await h.shotModal('lesson-list'); } },
  {
    name: 'lesson-check',
    async run(h) {
      await halfAdderLessonAt(h, 'sum', ['inputs', 'outputs'], true);
      await h.fit(0.6);
      await h.clickSel('[data-lesson-check]');
      await h.sleep(1500);
      await h.clickSel('[data-lesson-hint]');
      await h.mouse(700, 220); // an empty spot of the canvas: no hover outline
      await h.sleep(600);
      await h.shot('lesson-check');
    },
  },
  {
    name: 'lesson-passed',
    async run(h) {
      await halfAdderLessonAt(h, 'verify', ['inputs', 'outputs', 'sum', 'carry']);
      await h.clickSel('[data-lesson-check]');
      await h.sleep(1500);
      await h.shot('lesson-passed', await lessonPanelClip(h));
    },
  },
  {
    name: 'lesson-teacher',
    async run(h) {
      await h.open();
      await lessonList(h);
      await h.clickSel('[data-lesson-teacher-toggle]');
      await h.setFiles('[data-lesson-import-file]', [SAMPLE_LESSON]);
      await h.ev(`(()=>{const e=document.querySelector('[data-lesson-list] .overflow-y-auto');e.scrollTop=e.scrollHeight;return 1})()`);
      await h.sleep(500);
      await h.shotModal('lesson-teacher');
    },
  },
  {
    name: 'lesson-imported',
    async run(h) {
      await h.open();
      await lessonList(h);
      await h.clickSel('[data-lesson-teacher-toggle]');
      await h.setFiles('[data-lesson-import-file]', [SAMPLE_LESSON]);
      await h.clickSel('[data-lesson-start="sample.majority"]');
      await h.sleep(1200);
      await h.shot('lesson-imported', await lessonPanelClip(h));
    },
  },
  {
    name: 'lesson-progress',
    async run(h) {
      await h.open();
      await lessonList(h);
      await h.clickSel('[data-lesson-teacher-toggle]');
      await h.setFiles('[data-lesson-progress-file]', progressFixtures(h));
      await h.shotModal('lesson-progress');
    },
  },
];
