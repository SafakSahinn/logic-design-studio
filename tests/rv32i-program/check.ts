// The C / C++ program model of the RV32I template (src/rv32iProgram, v2.0 step C-3c-1):
//   1. file name rules, and that every name the model accepts is accepted by electron/rv32iCompiler.cjs
//   2. the reducer: add, rename, remove, edit, select, optimization, sync; refused actions return the same object
//   3. limits (files, bytes per file, bytes in all, no source) and the reading of saved programs
//   4. dictionaries: every problem code has an en and a tr message with the same placeholders
//   5. with clang installed: the default main.c compiles without a diagnostic at every level and runs to EXIT 0
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import {
  checkFileName,
  compileFiles,
  defaultProgram,
  elfFileName,
  parseRv32iProgram,
  programProblems,
  RV32I_PROGRAM_LIMITS,
  rv32iProgramReducer as reduce,
  serializeRv32iProgram,
  type Rv32iProgram,
  type Rv32iProgramProblemCode,
} from '../../src/rv32iProgram/model';
import en from '../../src/rv32iProgram/locales/en.json';
import tr from '../../src/rv32iProgram/locales/tr.json';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf } from '../../src/soc/program';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { RefBus, RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';

const root = resolve(process.argv[2] ?? '.');
const load = createRequire(join(root, 'package.json'));

interface CompileResult {
  ok: boolean;
  elf?: Uint8Array;
  log: string;
  diagnostics: unknown[];
  error?: { kind: string; message: string };
}
interface Compiler {
  probe(): Promise<{ available: boolean; reason?: string; clang?: string; version?: string }>;
  compile(req: { runId: string; files: Record<string, string>; optimization?: string }): Promise<CompileResult>;
}
const { createRv32iCompiler } = load('./electron/rv32iCompiler.cjs') as { createRv32iCompiler(): Compiler };

let failed = 0;
let passed = 0;
function check(what: string, ok: boolean, detail?: unknown) {
  if (ok) passed++;
  else {
    failed++;
    console.log(`  FAIL ${what}` + (detail === undefined ? '' : `: ${JSON.stringify(detail)}`));
  }
}

const empty: Rv32iProgram = { files: [], active: null, optimization: '-O2' };
const code = (p: Rv32iProgram, name: string, except?: string) => checkFileName(p, name, except)?.code ?? null;

// ---- 1. names
const good = ['main.c', 'a.cpp', 'b.cc', 'c.cxx', 'start.S', 'x.s', 'util.h', 'u.hpp', 'u.hh', 'u.hxx', 't.inc', 'lib/sum.c', 'lib/deep/x_y-z+1.h', 'MAIN.C', 'lib\\win.c'];
const bad: [string, Rv32iProgramProblemCode][] = [
  ['', 'name.empty'],
  ['   ', 'name.empty'],
  ['/abs.c', 'name.unsafe'],
  ['C:/x.c', 'name.unsafe'],
  ['../up.c', 'name.unsafe'],
  ['a//b.c', 'name.unsafe'],
  ['./a.c', 'name.unsafe'],
  ['a' + 'b'.repeat(260) + '.c', 'name.unsafe'],
  ['my file.c', 'name.chars'],
  ['.hidden.c', 'name.chars'],
  ['ç.c', 'name.chars'],
  ['a.txt', 'name.extension'],
  ['makefile', 'name.extension'],
  ['lib/', 'name.unsafe'],
  ['lds.h', 'name.reserved'],
  ['String.H', 'name.reserved'],
];
for (const n of good) check(`accepts ${JSON.stringify(n)}`, code(empty, n) === null, code(empty, n));
for (const [n, want] of bad) check(`refuses ${JSON.stringify(n)} as ${want}`, code(empty, n) === want, code(empty, n));
const one = defaultProgram();
check('duplicate, case ignored', code(one, 'Main.c') === 'name.duplicate');
check('rename to itself in another case is allowed', code(one, 'Main.c', 'main.c') === null);

// A name the model accepts is never a bad request for the compiler. A trailing bad file "zz.txt" is refused for its
// own name, which proves the names before it passed (the check runs before clang is looked for).
const cc = createRv32iCompiler();
for (const n of good) {
  const r = await cc.compile({ runId: 'names', files: { [n.replace(/\\/g, '/')]: '', 'zz.txt': '' } });
  check(`compiler accepts ${JSON.stringify(n)}`, r.error?.kind === 'bad-request' && r.error.message.includes('zz.txt'), r.error);
}

// ---- 2. reducer
let p = defaultProgram();
check('default: main.c open, -O2', p.files.length === 1 && p.active === 'main.c' && p.optimization === '-O2' && programProblems(p).length === 0);
p = reduce(p, { type: 'add', name: 'lib\\sum.c' });
check('add normalizes and opens the file', p.files[1]?.name === 'lib/sum.c' && p.active === 'lib/sum.c' && p.files[1].text.includes('lds.h'));
p = reduce(p, { type: 'add', name: 'sum.h' });
check('a new header gets an include guard', p.files[2]?.text.startsWith('#ifndef SUM_H\n#define SUM_H'));
let q = reduce(p, { type: 'add', name: 'SUM.h' });
check('add a taken name: refused, same object', q === p);
q = reduce(p, { type: 'add', name: 'x.txt' });
check('add a bad name: refused', q === p);
p = reduce(p, { type: 'rename', from: 'sum.h', to: 'inc/sum.hpp' });
check('rename keeps text and the open tab', p.files[2]?.name === 'inc/sum.hpp' && p.active === 'inc/sum.hpp' && p.files[2].text.includes('SUM_H'));
check('rename to a taken name: refused', reduce(p, { type: 'rename', from: 'inc/sum.hpp', to: 'MAIN.c' }) === p);
check('rename an unknown file: refused', reduce(p, { type: 'rename', from: 'nope.c', to: 'y.c' }) === p);
p = reduce(p, { type: 'select', name: 'lib/sum.c' });
check('select', p.active === 'lib/sum.c');
check('select an unknown file: refused', reduce(p, { type: 'select', name: 'nope.c' }) === p);
p = reduce(p, { type: 'remove', name: 'lib/sum.c' });
check('remove the open tab opens the next one', p.files.length === 2 && p.active === 'inc/sum.hpp');
p = reduce(p, { type: 'edit', name: 'main.c', text: 'int main(void) { return 0; }\n' });
check('edit', p.files[0].text.startsWith('int main') && p.active === 'inc/sum.hpp');
check('edit with the same text: same object', reduce(p, { type: 'edit', name: 'main.c', text: p.files[0].text }) === p);
p = reduce(p, { type: 'optimization', value: '-Os' });
check('optimization', p.optimization === '-Os');
check('unknown optimization: refused', reduce(p, { type: 'optimization', value: '-O3' as never }) === p);
q = reduce(p, { type: 'sync', files: [{ name: 'MAIN.C', text: 'int main(void) { return 1; }\n' }, { name: 'new.c', text: '' }, { name: 'bad name.c', text: '' }], removed: ['inc/sum.hpp'] });
check(
  'sync: text by name (case ignored), new valid files added, bad ones skipped, removed files go, tab moves',
  q.files.map((f) => f.name).join() === 'main.c,new.c' && q.files[0].text.includes('return 1') && q.active === 'main.c',
  q,
);
check('sync with nothing new: same object', reduce(q, { type: 'sync', files: [{ name: 'new.c', text: '' }] }) === q);
p = reduce(p, { type: 'remove', name: 'main.c' });
p = reduce(p, { type: 'remove', name: 'inc/sum.hpp' });
check('remove the last file: no tab', p.files.length === 0 && p.active === null);
check('an empty program has no source', programProblems(p).some((x) => x.code === 'noSource'));

// ---- 3. limits and loading
let many = { ...empty };
for (let i = 0; i < RV32I_PROGRAM_LIMITS.files + 3; i++) many = reduce(many, { type: 'add', name: `f${i}.c`, text: '' });
check('add stops at the file limit', many.files.length === RV32I_PROGRAM_LIMITS.files);
const big = 'x'.repeat(RV32I_PROGRAM_LIMITS.fileBytes);
const sizes = (files: Record<string, string>) => programProblems({ ...empty, files: Object.entries(files).map(([name, text]) => ({ name, text })) }).map((x) => x.code);
check('a file at the byte limit is fine', sizes({ 'a.c': big }).length === 0);
check('one byte over (UTF-8 counted)', sizes({ 'a.c': big.slice(1) + 'ç' }).includes('limit.fileBytes'));
check('total limit', sizes({ 'a.c': big, 'b.c': big, 'c.c': big, 'd.c': big, 'e.c': 'x' }).join() === 'limit.totalBytes');
check('headers only: no source', sizes({ 'a.h': '' }).join() === 'noSource');
check('a duplicate is reported once', programProblems({ ...empty, files: [{ name: 'a.c', text: '' }, { name: 'A.c', text: '' }] }).filter((x) => x.code === 'name.duplicate').length === 1);

const saved = JSON.parse(JSON.stringify({ rv32iProgram: serializeRv32iProgram(reduce(defaultProgram(), { type: 'add', name: 'util.h' })) }));
const back = parseRv32iProgram(saved.rv32iProgram);
check('save and load round trip', JSON.stringify(back) === JSON.stringify(serializeRv32iProgram(reduce(defaultProgram(), { type: 'add', name: 'util.h' }))), back);
check('load nothing', parseRv32iProgram(undefined) === null && parseRv32iProgram({}) === null && parseRv32iProgram({ files: 'x' }) === null);
const messy = parseRv32iProgram({
  files: [{ name: 'a.c', text: '1' }, { name: 'A.C', text: '2' }, { name: '../x.c', text: '' }, { name: 'b.c' }, 7, null, { name: 'lib\\c.h', text: '' }],
  active: 'gone.c',
  optimization: '-O9',
});
check('load drops bad entries, keeps the first of a name, fixes tab and level', messy !== null && messy.files.map((f) => f.name + '=' + f.text).join() === 'a.c=1,lib/c.h=' && messy.active === 'a.c' && messy.optimization === '-O2', messy);
check('compileFiles', JSON.stringify(compileFiles(defaultProgram())) === JSON.stringify({ 'main.c': defaultProgram().files[0].text }));

// ---- 4. dictionaries
const codes: Rv32iProgramProblemCode[] = ['name.empty', 'name.unsafe', 'name.chars', 'name.extension', 'name.reserved', 'name.duplicate', 'limit.files', 'limit.fileBytes', 'limit.totalBytes', 'noSource'];
const lookup = (d: unknown, key: string) => key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), d);
const holes = (s: unknown) => (typeof s === 'string' ? [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join() : null);
for (const c of codes) {
  const e = lookup(en, `problem.${c}`);
  const t = lookup(tr, `problem.${c}`);
  check(`message ${c} in en and tr, same placeholders`, typeof e === 'string' && typeof t === 'string' && holes(e) === holes(t), { e, t });
}

// ---- 5. the default program, compiled
function run(elf: Uint8Array) {
  const prog = programFromElf(readElf(elf, { machine: EM_RISCV, littleEndian: true }));
  const rom = new Uint8Array(RV32I_ROM_BYTES);
  const ram = new Uint8Array(RV32I_RAM_BYTES);
  for (const ch of prog.chunks) {
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ram.set(ch.data, ch.address - RV32I_RAM_BASE);
    else rom.set(ch.data, ch.address);
  }
  const bus = new RefBus(rom, ram);
  const core = new Rv32imCore(bus);
  bus.fetchPc = () => core.pc;
  core.reset(prog.entry);
  core.toggleRun();
  while (!bus.exited && core.runState === 'running' && core.csr.instret < 5_000_000) core.tick();
  return { exited: bus.exited, exit: bus.exit | 0, out: bus.out >>> 0, tty: String.fromCharCode(...bus.tty) };
}
// The saved ELF's name
check('elfFileName: a preset name', elfFileName('RV32I Template') === 'rv32i_template.elf', elfFileName('RV32I Template'));
check('elfFileName: Turkish letters kept, odd signs folded', elfFileName(' Sayaç / Örnek: 2 ') === 'sayaç_örnek_2.elf', elfFileName(' Sayaç / Örnek: 2 '));
check('elfFileName: no name', elfFileName(null) === 'program.elf' && elfFileName('') === 'program.elf' && elfFileName(' ?? ') === 'program.elf');

const probe = await cc.probe();
if (!probe.available) console.log(`SKIP compiling: ${probe.reason}`);
else {
  for (const optimization of ['-O0', '-O1', '-O2', '-Os']) {
    const r = await cc.compile({ runId: `default${optimization}`, files: compileFiles(defaultProgram()), optimization });
    check(`default main.c ${optimization}: compiles with no diagnostic`, r.ok && r.diagnostics.length === 0, { error: r.error, log: r.log });
    if (r.ok && r.elf) {
      const o = run(r.elf);
      check(`default main.c ${optimization}: runs`, o.exited && o.exit === 0 && o.out === 55 && o.tty === 'Hello from RV32I!\n0 1 1 2 3 5 8 13 21 34 \n', o);
    }
  }
}

console.log(`rv32i-program: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
