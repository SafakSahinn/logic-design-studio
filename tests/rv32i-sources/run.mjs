// The desktop app's "open in external editor" module (electron/rv32iSources.cjs, v2.0 step C-3c-4), in plain Node
// without Electron: names, open / write / scan in a temporary working folder with a real fs.watch, the page's own
// writes not coming back, skipped files reported once, stop, and the editor lookup.
// Exits with code 1 on any failure.
// usage: npm run test:rv32i-sources
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const require = createRequire(import.meta.url);
const { createRv32iSources, findEditor, isSourceName } = require('../../electron/rv32iSources.cjs');

let passed = 0;
let failed = 0;
function check(what, ok, detail) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`, detail === undefined ? '' : JSON.stringify(detail));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1. Names
for (const n of ['main.c', 'lib/sum.c', 'a/b/c.hpp', 'x.S', 'util.inc', 'v1.2+x.cpp'])
  check(`name ok: ${n}`, isSourceName(n) === true);
for (const n of ['../x.c', '/x.c', 'C:/x.c', 'a\\b.c', 'a b.c', 'x.txt', 'a//b.c', './x.c', '.hidden.c', '', 'lib/', 'x.c\0'])
  check(`name refused: ${JSON.stringify(n)}`, isSourceName(n) === false);

const base = mkdtempSync(join(tmpdir(), 'lds-rv32i-sources-'));
const dir = join(base, 'rv32i-src', 'program');
const events = [];
const src = createRv32iSources({ dir: () => dir, onChange: (c) => events.push(c), limits: { debounceMs: 60, fileBytes: 1000, totalBytes: 3000, files: 5 } });
/** Waits for the next change event (or none, after `ms`) */
async function next(ms = 2000) {
  const start = Date.now();
  const had = events.length;
  while (Date.now() - start < ms) {
    if (events.length > had) {
      await sleep(150); // let a burst settle into one event
      return events.splice(had);
    }
    await sleep(25);
  }
  return [];
}

try {
  // 2. Requests the module refuses
  check('write before open refused', src.write({ files: [] }).ok === false);
  for (const [what, files] of [
    ['unsafe name', [{ name: '../evil.c', text: '' }]],
    ['not a source', [{ name: 'notes.txt', text: '' }]],
    ['duplicate in another case', [{ name: 'a.c', text: '' }, { name: 'A.c', text: '' }]],
    ['too big', [{ name: 'big.c', text: 'x'.repeat(1001) }]],
    ['too many', Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.c`, text: '' }))],
    ['over the total', Array.from({ length: 4 }, (_, i) => ({ name: `t${i}.c`, text: 'y'.repeat(900) }))],
    ['not a list', 'main.c'],
    ['no text', [{ name: 'a.c' }]],
  ]) {
    const r = src.open({ files, active: null });
    check(`open refused: ${what}`, r.ok === false && typeof r.error === 'string', r);
  }
  check('nothing written outside', !existsSync(join(base, 'rv32i-src', 'evil.c')) && !existsSync(join(base, 'evil.c')));

  // 3. Open: an old file in the folder goes, the program's files are written
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'stale.c'), 'old');
  const opened = src.open({ files: [{ name: 'main.c', text: 'int main(void){return 0;}\n' }, { name: 'lib/util.h', text: '#pragma once\n' }], active: 'main.c' });
  check('open ok', opened.ok === true && resolve(opened.dir) === resolve(dir) && opened.file === resolve(dir, 'main.c'), opened);
  check('open: files written', readFileSync(join(dir, 'main.c'), 'utf8') === 'int main(void){return 0;}\n' && readFileSync(join(dir, 'lib', 'util.h'), 'utf8') === '#pragma once\n');
  check('open: old folder emptied', !existsSync(join(dir, 'stale.c')));
  check('open: no event for its own files', (await next(400)).length === 0);

  // 4. A save in the editor comes back, CRLF as LF
  writeFileSync(join(dir, 'main.c'), 'int main(void){\r\n  return 1;\r\n}\r\n');
  let ev = await next();
  check('save: one event', ev.length === 1, ev);
  check('save: the file, LF', ev[0]?.files?.length === 1 && ev[0].files[0].name === 'main.c' && ev[0].files[0].text === 'int main(void){\n  return 1;\n}\n', ev);

  // 5. New files, a folder, dot folders, bad names, a big file
  mkdirSync(join(dir, 'drivers'), { recursive: true });
  mkdirSync(join(dir, '.vscode'), { recursive: true });
  writeFileSync(join(dir, 'drivers', 'uart.c'), 'void uart(void){}\n');
  writeFileSync(join(dir, '.vscode', 'x.c'), 'hidden');
  writeFileSync(join(dir, 'readme.txt'), 'not a source');
  writeFileSync(join(dir, 'bad name.c'), 'x');
  writeFileSync(join(dir, 'huge.c'), 'z'.repeat(1500));
  ev = await next();
  const files = ev.flatMap((e) => e.files ?? []).map((f) => f.name).sort();
  const skipped = ev.flatMap((e) => e.skipped ?? []).map((s) => `${s.name}:${s.reason}`).sort();
  check('new: drivers/uart.c only', JSON.stringify(files) === JSON.stringify(['drivers/uart.c']), ev);
  check('new: bad name and big file skipped', JSON.stringify(skipped) === JSON.stringify(['bad name.c:name', 'huge.c:size']), ev);
  // Touching another file: the skipped ones are not named again
  writeFileSync(join(dir, 'drivers', 'uart.c'), 'void uart(void){ }\n');
  ev = await next();
  check('skips reported once', ev.flatMap((e) => e.skipped ?? []).length === 0 && ev.flatMap((e) => e.files ?? []).length === 1, ev);

  // 6. The page's writes: written, not reported back; removed names deleted; unknown or unsafe ones ignored
  writeFileSync(join(base, 'outside.c'), 'keep');
  const w = src.write({ files: [{ name: 'main.c', text: 'int main(void){return 2;}\n' }, { name: 'lib/new.c', text: 'int n;\n' }], removed: ['lib/util.h', '../outside.c', 'nope.c'] });
  check('write ok', w.ok === true && w.written === 2 && w.removed === 1, w);
  check('write: texts on disk', readFileSync(join(dir, 'main.c'), 'utf8') === 'int main(void){return 2;}\n' && readFileSync(join(dir, 'lib', 'new.c'), 'utf8') === 'int n;\n');
  check('write: removed file gone, outside kept', !existsSync(join(dir, 'lib', 'util.h')) && existsSync(join(base, 'outside.c')));
  check('write: no event back', (await next(500)).length === 0);
  check('write refused: unsafe name', src.write({ files: [{ name: '..' + sep + 'x.c', text: '' }] }).ok === false);
  check('write: same text writes nothing', src.write({ files: [{ name: 'main.c', text: 'int main(void){return 2;}\n' }] }).written === 0);

  // 7. Deleting in the folder is not reported (editors delete while saving)
  rmSync(join(dir, 'drivers', 'uart.c'));
  check('delete: no event', (await next(500)).length === 0);

  // 8. Stop: no more events, write refused
  src.stop();
  check('stopped', src.isOpen() === false && src.dir() === null);
  writeFileSync(join(dir, 'main.c'), 'after stop');
  check('stop: no event', (await next(500)).length === 0);
  check('stop: write refused', src.write({ files: [] }).ok === false);

  // 9. The editor lookup
  const has = (list) => (p) => list.includes(p);
  const fixed = process.platform === 'win32' ? 'C:\\Tools\\Ed\\ed.exe' : '/opt/ed/bin/ed';
  check('editor: the setting first', findEditor({ toolPaths: { editor: fixed } }, {}, has([fixed]))?.exe === fixed);
  check('editor: a relative setting is ignored', findEditor({ toolPaths: { editor: 'ed.exe' } }, {}, () => false) === null);
  check('editor: none found', findEditor({}, { PATH: '' }, () => false) === null);
  if (process.platform === 'win32') {
    const local = 'C:\\Users\\u\\AppData\\Local';
    const code = join(local, 'Programs', 'Microsoft VS Code', 'Code.exe');
    check('editor: VS Code per user', findEditor({}, { LOCALAPPDATA: local }, has([code]))?.exe === code);
    const viaPath = 'D:\\VSCode\\Code.exe';
    check('editor: VS Code from PATH bin', findEditor({}, { PATH: 'C:\\x;D:\\VSCode\\bin' }, has([viaPath]))?.exe === viaPath);
  } else {
    check('editor: code on PATH', findEditor({}, { PATH: '/usr/local/bin:/usr/bin' }, has(['/usr/bin/code']))?.exe === '/usr/bin/code');
  }
} finally {
  src.stop();
  rmSync(base, { recursive: true, force: true });
}

console.log(`rv32i-sources: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
