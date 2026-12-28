// Click check of the RV32I debugger's Profile window in the production desktop build (needs `npm run build`), on a
// fresh profile of its own and its own debugging port. Opens the single-cycle RV32I template, runs it fast at 1 MHz
// until its demo ends (EXIT), then opens Tools > RV32I debugger… > Profile…: a recording started now counts nothing
// (the PC no longer moves), so the window must say the program has ended and offer "Reset and record". That button
// clears, starts the recording and presses RESET: the whole demo runs again and is counted (about 1 890
// instructions), the Profile tab lists it. Then the same without the button: start, close the window, the debugger's
// Reset, reopen: counted too. Then the stored IC library is removed and the saved session reloaded: the template's
// ICs must come back from the presets, the debugger find the PC, and Reset + Step go from 0 to 4.
// The plain template has no trap unit: the window says traps are not available instead of
// counting none. Then the privileged template (RV32I + CSR / Interrupts): "Reset and record" on its ended demo logs its
// 16 timer interrupts and the ECALL that ends it. The page must log no exception. Prints what it saw as JSON.
//   node tests/rv32i-debug/gui.mjs [--port=9541]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PORT = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7) ?? 9541);
process.env.CDP_PORT = String(PORT);
process.env.OUT_DIR ??= join(tmpdir(), 'lds-rv32i-debug-gui');
const { connect, sleep, waiter } = await import(new URL('../fpga-ui/cdp.mjs', import.meta.url).href);
const { rsp } = await import(new URL('../gdb/rspClient.mjs', import.meta.url).href);
if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('no production build: run `npm run build` first');
  process.exit(2);
}

const profile = mkdtempSync(join(tmpdir(), 'lds-rv32i-debug-gui-'));
const env = { ...process.env };
delete env.NODE_ENV;
delete env.ELECTRON_RUN_AS_NODE;
const app = spawn(createRequire(join(ROOT, 'package.json'))('electron'), [ROOT, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--mute-audio', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'], { cwd: ROOT, env, stdio: 'ignore' });

const seen = {};
const fails = [];
const expect = (name, ok, detail = '') => {
  seen[name] = ok ? true : detail || false;
  if (!ok) fails.push(`${name}${detail ? ': ' + detail : ''}`);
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
  const wait = (expr, ms) => waiter(c.ev)(expr, ms).then(() => true, () => false);
  const ready = `document.readyState==='complete' && !!document.querySelector('[data-toolbar-clock-more]')`;
  await waiter(c.ev)(ready, 60000);
  await c.ev(`(()=>{localStorage.setItem('lds.language','en'); localStorage.setItem('i18nextLng','en'); localStorage.removeItem('logic_workspace_autosave'); return 1})()`);
  const url = (await c.ev('location.href')).split('?')[0];
  await c.send('Page.navigate', { url: `${url}?preset=rv32i_template` });
  await sleep(1500);
  await waiter(c.ev)(ready, 60000);
  await waiter(c.ev)(`document.querySelectorAll('svg [data-comp-id]').length > 0`, 30000);
  await sleep(1000);

  // fast mode, the fastest toolbar rate: the demo ends at once
  await c.ev(`(()=>{document.querySelector('[data-desktop-menu="sim"]')?.click(); return 1})()`);
  await sleep(300);
  await c.ev(`(()=>{document.querySelector('[data-sim-timing="fast"]')?.click(); return 1})()`);
  await sleep(500);
  await c.ev(`(()=>{const s=document.querySelector('select[data-toolbar-clock-more]'); const v=[...s.options].map(o=>o.value).filter(v=>/^\\d/.test(v)).sort((a,b)=>b-a)[0];
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,v); s.dispatchEvent(new Event('change',{bubbles:true})); return v})()`);
  expect('programEnds', await wait(`!!document.querySelector('[data-status-rv32i-halt]')`, 20000));

  // Tools > RV32I debugger… > Profile…
  await c.ev(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Tools')?.click(); return 1})()`);
  await sleep(300);
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug-open-menu]')?.click(); return 1})()`);
  expect('debuggerOpens', await wait(`!!document.querySelector('[data-rv32i-debug="profile"]')`, 5000));
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug="profile"]').click(); return 1})()`);
  expect('profileOpens', await wait(`!!document.querySelector('[data-trace="state"]')`, 5000));
  expect('haltedNotice', await wait(`!!document.querySelector('[data-trace="halted"] [data-trace="restart"]')`, 3000));
  // the plain template cannot trap: said in the summary and on the Traps tab
  expect('noTrapUnitSummary', await wait(`/traps: not available on this CPU/.test(document.querySelector('[data-trace="summary"]')?.textContent ?? '')`, 3000), await c.ev(`document.querySelector('[data-trace="summary"]')?.textContent`));
  await c.ev(`(()=>{document.querySelector('[data-trace="tab-traps"]').click(); return 1})()`);
  expect('noTrapUnitTab', await wait(`!!document.querySelector('[data-trace="no-trap-unit"]')`, 3000));
  await c.ev(`(()=>{document.querySelector('[data-trace="tab-profile"]').click(); return 1})()`);
  const count = () => c.ev(`Number((document.querySelector('[data-trace="summary"]')?.textContent.match(/^[\\d,]+/)||['0'])[0].replace(/,/g,''))`);

  // a recording started on the ended program counts nothing
  await c.ev(`(()=>{document.querySelector('[data-trace="start"]').click(); return 1})()`);
  await sleep(1500);
  expect('endedCountsNothing', (await count()) === 0, String(await count()));

  // Reset and record: the demo runs again, every instruction counted
  await c.ev(`(()=>{document.querySelector('[data-trace="restart"]').click(); return 1})()`);
  expect('restartCounts', await wait(`Number((document.querySelector('[data-trace="summary"]')?.textContent.match(/^[\\d,]+/)||['0'])[0].replace(/,/g,'')) > 1000`, 10000), String(await count()));
  await wait(`!!document.querySelector('[data-status-rv32i-halt]')`, 10000);
  await sleep(800);
  const first = await count();
  // one instruction a cycle on the template: the count is the debugger's cycle readout (the CYCLES counter)
  const cycles = await c.ev(`Number((document.body.innerText.match(/Cycles\\s+(\\d+)/)||[])[1] ?? -1)`);
  expect('countIsCycles', first === cycles, `${first} vs ${cycles}`);
  expect('recording', (await c.ev(`document.querySelector('[data-trace="stop"]') !== null`)) === true);
  expect('profileRows', (await c.ev(`document.querySelector('[data-trace="state"]').closest('[role=dialog]').querySelectorAll('tr').length`)) > 1);

  // the same by hand: clear, start, close the window, the debugger's Reset, reopen
  await c.ev(`(()=>{document.querySelector('[data-trace="clear"]').click(); return 1})()`);
  await sleep(300);
  await c.ev(`(()=>{document.querySelector('[data-trace="state"]').closest('[role=dialog]').querySelector('button[aria-label]').click(); return 1})()`);
  await sleep(500);
  await c.ev(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Reset')?.click(); return 1})()`);
  await sleep(2000);
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug="profile"]').click(); return 1})()`);
  await wait(`!!document.querySelector('[data-trace="summary"]')`, 3000);
  const second = await count();
  expect('resetByHandCounts', second === first, `${second} vs ${first}`);
  // the debugger's GDB server row: listens at its port, answers the protocol, off again
  await c.ev(`(()=>{document.querySelector('[data-trace="state"]').closest('[role=dialog]').querySelector('button[aria-label]').click(); return 1})()`);
  await sleep(300);
  const GDB_PORT = 3392;
  await c.ev(`(()=>{const el=document.querySelector('[data-rv32i-debug="gdb-port"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'${GDB_PORT}'); el.dispatchEvent(new Event('input',{bubbles:true})); return 1})()`);
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug="gdb-toggle"]').click(); return 1})()`);
  expect('gdbListens', await wait(`/listening/i.test(document.querySelector('[data-rv32i-debug="gdb-status"]')?.textContent ?? '') && document.querySelector('[data-rv32i-debug="gdb-status"]').textContent.includes('${GDB_PORT}')`, 5000));
  try {
    const [stop, regs] = await rsp(GDB_PORT, ['?', 'g', 'D']);
    seen.gdbStop = stop;
    expect('gdbStopReply', /^[ST][0-9a-f]{2}/.test(stop), stop);
    expect('gdbRegisters', /^[0-9a-fx]+$/.test(regs) && regs.length === 33 * 8, `${regs.length} chars`);
  } catch (e) {
    expect('gdbStopReply', false, String(e));
  }
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug="gdb-toggle"]').click(); return 1})()`);
  expect('gdbOff', await wait(`!document.querySelector('[data-rv32i-debug="gdb-status"]')`, 3000));

  // the stored IC library lost (its key gone), the saved session reopened: the template's ICs come back from the
  // presets, the debugger finds the PC and steps
  const LIB = 'logicdesign_custom_subcircuits_v1';
  expect('sessionSaved', await wait(`!!localStorage.getItem('logic_workspace_autosave')`, 5000));
  await c.ev(`(()=>{localStorage.removeItem('${LIB}'); return 1})()`);
  await c.send('Page.reload', {});
  await sleep(1500);
  await waiter(c.ev)(ready, 60000);
  await waiter(c.ev)(`document.querySelectorAll('svg [data-comp-id]').length > 0`, 30000);
  await sleep(1000);
  expect('libraryBack', (await c.ev(`(()=>{try{return JSON.parse(localStorage.getItem('${LIB}')||'[]').length}catch{return -1}})()`)) > 3);
  await c.ev(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Tools')?.click(); return 1})()`);
  await sleep(300);
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug-open-menu]')?.click(); return 1})()`);
  expect('noLibraryDebuggerOpens', await wait(`!!document.querySelector('[data-rv32i-debug="window"]')`, 5000));
  const status = await c.ev(`document.querySelector('[data-rv32i-debug="status"]')?.textContent ?? ''`);
  expect('noLibraryTargetFound', !/No processor/.test(status), status);
  // paused first: the running clock would take a reset program to its end before the step
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug="pause"]')?.click(); return 1})()`);
  await sleep(500);
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug="reset"]').click(); return 1})()`);
  await sleep(1500);
  const pcText = () => c.ev(`document.querySelector('[data-rv32i-debug="pc"]')?.textContent ?? ''`);
  const pcReset = await pcText();
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug="step"]').click(); return 1})()`);
  await sleep(1500);
  const pcStep = await pcText();
  seen.noLibraryPc = `${pcReset} -> ${pcStep}`;
  expect('noLibraryStep', /^0+$/.test(pcReset) && /^0+4$/.test(pcStep), `${pcReset} -> ${pcStep}`);

  // the privileged template: its demo's traps are logged
  await c.ev(`(()=>{localStorage.removeItem('logic_workspace_autosave'); return 1})()`);
  await c.send('Page.navigate', { url: `${url}?preset=rv32i_priv` });
  await sleep(1500);
  await waiter(c.ev)(ready, 60000);
  await waiter(c.ev)(`document.querySelectorAll('svg [data-comp-id]').length > 0`, 30000);
  await sleep(1000);
  await c.ev(`(()=>{document.querySelector('[data-desktop-menu="sim"]')?.click(); return 1})()`);
  await sleep(300);
  await c.ev(`(()=>{document.querySelector('[data-sim-timing="fast"]')?.click(); return 1})()`);
  await sleep(500);
  await c.ev(`(()=>{const s=document.querySelector('select[data-toolbar-clock-more]'); const v=[...s.options].map(o=>o.value).filter(v=>/^\\d/.test(v)).sort((a,b)=>b-a)[0];
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,v); s.dispatchEvent(new Event('change',{bubbles:true})); return v})()`);
  expect('privEnds', await wait(`!!document.querySelector('[data-status-rv32i-halt]')`, 30000));
  await c.ev(`(()=>{[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Tools')?.click(); return 1})()`);
  await sleep(300);
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug-open-menu]')?.click(); return 1})()`);
  await wait(`!!document.querySelector('[data-rv32i-debug="profile"]')`, 5000);
  await c.ev(`(()=>{document.querySelector('[data-rv32i-debug="profile"]').click(); return 1})()`);
  expect('privProfileOpens', await wait(`!!document.querySelector('[data-trace="halted"] [data-trace="restart"]')`, 5000));
  const traps = () => c.ev(`Number(((document.querySelector('[data-trace="summary"]')?.textContent ?? '').match(/([\\d,]+) traps/)||[0,'-1'])[1].replace(/,/g,''))`);
  expect('privSummaryCountsTraps', (await traps()) === 0, await c.ev(`document.querySelector('[data-trace="summary"]')?.textContent`));
  await c.ev(`(()=>{document.querySelector('[data-trace="restart"]').click(); return 1})()`);
  await sleep(1000);
  await wait(`!!document.querySelector('[data-status-rv32i-halt]')`, 30000);
  await sleep(800);
  seen.privSummary = await c.ev(`document.querySelector('[data-trace="summary"]')?.textContent`);
  expect('privTraps', (await traps()) === 17, String(seen.privSummary));
  // the ECALL's cycle is a trap, not an instruction: instructions + 1 = the CYCLES counter (interrupts take no cycle)
  const privCycles = await c.ev(`Number((document.body.innerText.match(/Cycles\\s+(\\d+)/)||[])[1] ?? -1)`);
  expect('privCountIsCycles', (await count()) + 1 === privCycles, `${await count()} + 1 vs ${privCycles}`);
  await c.ev(`(()=>{document.querySelector('[data-trace="tab-traps"]').click(); return 1})()`);
  await wait(`!!document.querySelector('[data-trace="traps"]')`, 3000);
  const rows = await c.ev(`[...document.querySelectorAll('[data-trace="traps"] tbody tr')].map(r=>r.children[2].textContent)`);
  expect('privTrapRows', rows.length === 17 && rows.slice(0, 16).every((r) => r.startsWith('Machine timer interrupt')) && rows[16].startsWith('Environment call from M-mode'), JSON.stringify(rows));
  expect('noException', !c.logs.some((l) => l.startsWith('EXC')), c.logs.join(' / '));
  seen.instructions = first;
} catch (e) {
  fails.push(String(e?.stack ?? e));
} finally {
  app.kill();
  await sleep(500);
  spawnSync('taskkill', ['/F', '/T', '/PID', String(app.pid)]);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch {
    // still locked
  }
}
console.log(JSON.stringify(seen, null, 1));
if (fails.length) {
  console.log('FAIL\n  ' + fails.join('\n  '));
  process.exit(1);
}
console.log('rv32i-debug gui: all passed');
process.exit(0);
