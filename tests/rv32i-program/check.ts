// The C / C++ program model of the RV32I template (src/rv32iProgram, v2.0 step C-3c-1):
//   1. file name rules, and that every name the model accepts is accepted by electron/rv32iCompiler.cjs
//   2. the reducer: add, rename, remove, edit, select, optimization, sync; refused actions return the same object
//   3. limits (files, bytes per file, bytes in all, no source) and the reading of saved programs
//   4. dictionaries: every problem code has an en and a tr message with the same placeholders
//   5. loading into the template (C-4b): ROM / RAM pages of a program image, its range checks, the template's
//      ROM / RAM found on a canvas and given the image, RESET putting it back
//      and how a program ended (C-4c), read from the template after a run on the canvas engine
//   7. the samples box (step D): the sample a program is as it comes, else none; and the editor's syntax highlighting
//      (src/rv32iProgram/highlight.ts): tokens per kind for C, C++ and assembly, states across lines, the tokens of
//      a line joining back to it, and the speed of a large file
//   6. with clang installed: the default main.c compiles without a diagnostic at every level, and runs to EXIT 0
//      from the ROM / RAM pages the load makes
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
import { findRv32iTemplate, rv32iImage, rv32iImageFromElf, rv32iMemSizesOf, withLoadedPagesRestored, withRv32iImage, type Rv32iMemoryImage } from '../../src/rv32iProgram/load';
import { rv32iRomTemplate } from '../../src/presets/rv32i/romPortPresets';
// a localStorage for the subcircuit library, and the engine before the template, which its preset list builds
// (as tests/rv32i/lockstep.ts)
import '../fast-diff/det';
import { createClockRunner, simulateCircuit } from '../../src/utils/circuitEngine';
import { registerSubcircuit } from '../../src/utils/subcircuitManager';
import { FAST_CLOCK_HZ, runsSlowly } from '../../src/rv32iProgram/speed';
import { haltMessage, rv32iHaltOf } from '../../src/rv32iProgram/halt';
import { rv32iTemplate } from '../../src/presets/rv32i/template';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import type { ProgramImage } from '../../src/soc/program';
import { RV32I_SAMPLES, loadedSample, programIsUserWork, sampleProgram } from '../../src/rv32iProgram/samples';
import { highlightSource, sourceLanguage, tokenizeLine, type SourceLanguage, type SourceToken, type TokenKind } from '../../src/rv32iProgram/highlight';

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
  ['g3d.h', 'name.reserved'],
  ['uart.h', 'name.reserved'],
  ['VGA_TEXT.H', 'name.reserved'],
  ['tilesprite.h', 'name.reserved'],
  ['gpu2d.h', 'name.reserved'],
  ['xform3d.h', 'name.reserved'],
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
{
  // the build target: absent means the default; set, cleared, refused when unknown
  const withTarget = reduce(p, { type: 'target', value: 't-freertos' });
  check('target', withTarget.target === 't-freertos' && withTarget.files === p.files && withTarget.optimization === p.optimization);
  check('target again: same object', reduce(withTarget, { type: 'target', value: 't-freertos' }) === withTarget);
  check('unknown target: refused', reduce(withTarget, { type: 'target', value: 'no-such-target' as never }) === withTarget);
  const cleared = reduce(withTarget, { type: 'target', value: undefined });
  check('target cleared: no field', !('target' in cleared) && reduce(p, { type: 'target', value: undefined }) === p);
}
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
{
  const t = serializeRv32iProgram({ ...defaultProgram(), target: 't' });
  const tBack = parseRv32iProgram(JSON.parse(JSON.stringify(t)));
  check('save and load: the target', t.target === 't' && tBack?.target === 't' && !('target' in serializeRv32iProgram(defaultProgram())), { t, tBack });
  check('load: an unknown target is dropped', parseRv32iProgram({ files: [{ name: 'a.c', text: '' }], target: 'x86' })?.target === undefined);
}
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

for (const k of ['outside', 'entry', 'empty', 'noTemplate', 'manyTemplates']) {
  const e = lookup(en, `load.error.${k}`);
  const t = lookup(tr, `load.error.${k}`);
  check(`message load.error.${k} in en and tr, same placeholders`, typeof e === 'string' && typeof t === 'string' && holes(e) === holes(t), { e, t });
}
for (const k of ['load.run', 'load.file', 'load.afterCompile', 'load.done', 'load.doneFile', 'load.readError', 'fast.text', 'fast.switch', 'fast.keep', 'fast.never', 'fast.switched', 'fast.timing.unit', 'fast.timing.timed', 'fast.timing.fast', 'halt.exit', 'halt.ecall', 'halt.ebreak', 'halt.tip']) {
  const e = lookup(en, k);
  const t = lookup(tr, k);
  check(`message ${k} in en and tr, same placeholders`, typeof e === 'string' && typeof t === 'string' && holes(e) === holes(t), { e, t });
}

// ---- 5. loading into the template
/** The bytes of pages, as a memory of `bytes` */
function bytesOf(pages: Record<string, number[]>, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes);
  for (const [k, page] of Object.entries(pages))
    page.forEach((w, i) => {
      const at = 4 * (Number(k) * MEM_PAGE_SIZE + i);
      for (let b = 0; b < 4; b++) out[at + b] = (w >>> (8 * b)) & 0xff;
    });
  return out;
}
const chunk = (address: number, data: number[], zeroFill = 0) => ({ address, data: Uint8Array.from(data), zeroFill });
const image = (chunks: ReturnType<typeof chunk>[], entry = 0): ProgramImage => ({ entry, chunks, sections: [], symbols: [] });
{
  const r = rv32iImage(image([chunk(0, [0x13, 0, 0, 0, 0x73, 0, 0x10, 0]), chunk(RV32I_RAM_BASE + 2, [0xaa, 0xbb, 0xcc], 8), chunk(RV32I_RAM_BASE + 0x2000, [1])]));
  check('image: words little-endian, unaligned bytes, a page per 4 KB of words', r.ok && r.image.rom['0'][0] === 0x13 && r.image.rom['0'][1] === 0x00100073 && r.image.ram['0'][0] === 0xbbaa0000 && r.image.ram['0'][1] === 0xcc && r.image.ram[String(Math.floor(0x800 / MEM_PAGE_SIZE))]?.[0x800 % MEM_PAGE_SIZE] === 1, r);
  check('image: byte counts include the zero fill', r.ok && r.image.romBytes === 8 && r.image.ramBytes === 3 + 8 + 1, r.ok && [r.image.romBytes, r.image.ramBytes]);
  const at = (c: ReturnType<typeof chunk>[], entry = 0) => {
    const x = rv32iImage(image(c, entry));
    return x.ok ? 'ok' : x.problem.code;
  };
  check('image: the last ROM byte fits', at([chunk(0xfffc, [1, 2, 3, 4])]) === 'ok');
  check('image: past the ROM is outside', at([chunk(0xfffc, [1, 2, 3, 4, 5])]) === 'outside');
  check('image: past the RAM (zero fill) is outside', at([chunk(0, [1]), chunk(RV32I_RAM_BASE + 0xfff0, [1], 16)]) === 'outside');
  check('image: between ROM and RAM is outside', at([chunk(0, [1]), chunk(0x0001_0000, [1])]) === 'outside');
  check('image: MMIO is outside', at([chunk(0, [1]), chunk(0xf000_0000, [1])]) === 'outside');
  check('image: no ROM code is empty', at([chunk(RV32I_RAM_BASE, [1])]) === 'empty');
  check('image: an entry other than 0 is refused', at([chunk(0, [1])], 4) === 'entry');
  // the template's 128 KB ROM option (romKb): the ROM data port presets have it, the loader takes it from IMEM
  const sizes = rv32iMemSizesOf(rv32iRomTemplate().components);
  const big = rv32iImage(image([chunk(0x1fffc, [1, 2, 3, 4])]), sizes);
  check('image: a 128 KB ROM (the ROM data port preset) takes code up to 0x1FFFF, not past it; the RAM stays 64 KB', sizes.rom === 128 << 10 && sizes.ram === 64 << 10 && rv32iMemSizesOf(rv32iTemplate().components).rom === 64 << 10 && big.ok && !rv32iImage(image([chunk(0x1fffc, [1, 2, 3, 4, 5])]), sizes).ok && at([chunk(0x1fffc, [1, 2, 3, 4])]) === 'outside', sizes);
  check('elf: not an ELF', (() => {
    const x = rv32iImageFromElf(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52]));
    return !x.ok && x.problem.code === 'elf' && x.problem.elf.code === 'notElf';
  })());

  const t = rv32iTemplate();
  const found = findRv32iTemplate(t.components);
  check('template: ROM, RAM and RESET found', !('code' in found) && found.rom.id === 'rv_imem' && found.ram.id === 'rv_dmem' && found.reset?.id === 'rv_reset', 'code' in found ? found : [found.rom.id, found.ram.id, found.reset?.id]);
  const noCode = (x: unknown) => (x && typeof x === 'object' && 'code' in x ? (x as { code: string }).code : null);
  check('template: none on the canvas', noCode(findRv32iTemplate(t.components.filter((c) => c.id !== 'rv_dmem'))) === 'noTemplate');
  check('template: two on the canvas', noCode(findRv32iTemplate([...t.components, ...t.components.map((c) => ({ ...c, id: c.id + '2' }))])) === 'manyTemplates');
  if (r.ok) {
    const img: Rv32iMemoryImage = r.image;
    const loaded = withRv32iImage(t.components, img);
    const ok = Array.isArray(loaded);
    const byId = (cs: typeof t.components, id: string) => cs.find((c) => c.id === id)!;
    check('load: ROM and RAM hold the image, live and kept', ok && byId(loaded, 'rv_imem').state.memPages === img.rom && byId(loaded, 'rv_imem').state.loadedPages === img.rom && byId(loaded, 'rv_dmem').state.memPages === img.ram && byId(loaded, 'rv_dmem').state.loadedPages === img.ram);
    check('load: other parts untouched', ok && loaded.every((c, i) => c === t.components[i] || c.id === 'rv_imem' || c.id === 'rv_dmem'));
    if (ok) {
      check('reset: nothing to do while the contents are the loaded ones', withLoadedPagesRestored(loaded) === loaded);
      const ran = loaded.map((c) => (c.id === 'rv_dmem' ? { ...c, state: { ...c.state, memPages: { '0': new Array<number>(MEM_PAGE_SIZE).fill(7) } } } : c));
      const back = withLoadedPagesRestored(ran);
      check('reset: a written RAM gets the loaded contents back', byId([...back], 'rv_dmem').state.memPages === img.ram && byId([...back], 'rv_imem') === byId(ran, 'rv_imem'));
    }
  }
}

// How a program ended: the template run in fast mode until it halts
{
  const fast = { timing: 'fast' } as const;
  const t = rv32iTemplate();
  t.subcircuits.forEach(registerSubcircuit);
  const endOf = (words: number[], ticks = 24) => {
    const loaded = withRv32iImage(t.components, { rom: { '0': [...words, ...new Array<number>(MEM_PAGE_SIZE - words.length).fill(0)] }, ram: {}, romBytes: 4 * words.length, ramBytes: 0, entry: 0 });
    if (!Array.isArray(loaded)) throw new Error('no template');
    const first = simulateCircuit(loaded, t.wires, undefined, fast);
    const runner = createClockRunner();
    runner.resume(first.components, first.wires, fast);
    let comps = first.components;
    for (let i = 0; i < ticks; i++) if (runner.tick().levelChanged) comps = runner.run().components;
    return { halt: rv32iHaltOf(comps), comps };
  };
  // lui t0, 0xf0000; addi a0, zero, code; sw a0, 16(t0); j .
  const exitWith = (code: number) => [0xf00002b7, (((code & 0xfff) << 20) | 0x513) >>> 0, 0x00a2a823, 0x0000006f];
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const e0 = endOf(exitWith(0));
  check('halt: EXIT 0', same(e0.halt, { cause: 'exit', code: 0 }), e0.halt);
  const e3 = endOf(exitWith(-3)).halt;
  check('halt: a negative exit code is signed', same(e3, { cause: 'exit', code: -3 }), e3);
  const ec = endOf([0x00000013, 0x00000073]).halt;
  check('halt: ECALL', same(ec, { cause: 'ecall' }), ec);
  const eb = endOf([0x00100073]).halt;
  check('halt: EBREAK', same(eb, { cause: 'ebreak' }), eb);
  const loop = endOf([0x0000006f]).halt;
  check('halt: null while the program runs', loop === null, loop);
  check('halt: null without a template', rv32iHaltOf([]) === null && rv32iHaltOf(e0.comps.filter((c) => c.id !== 'rv_dmem')) === null);
  check('speed: slow outside fast mode or with a low clock', runsSlowly('timed', 1e6) && runsSlowly('fast', 1) && !runsSlowly('fast', FAST_CLOCK_HZ));
  check('halt: the messages carry the code', same(haltMessage({ cause: 'exit', code: 7 }), { key: 'halt.exit', params: { code: 7 } }) && haltMessage({ cause: 'ebreak' }).key === 'halt.ebreak');
  check(
    'halt: the privileged variant names the instruction or the interrupt',
    same(haltMessage({ cause: 'illegal', pc: 0x14, word: 0xffffffff }), { key: 'halt.illegal', params: { pc: '0x00000014', word: '0xffffffff' } }) &&
      same(haltMessage({ cause: 'interrupt', pc: 0x20, mcause: 0x80000007 }), { key: 'halt.interrupt', params: { pc: '0x00000020', mcause: '0x80000007', code: 7 } }),
  );
}

// ---- 7. the samples box and the editor's highlighting
{
  const def = defaultProgram();
  for (const s of RV32I_SAMPLES) {
    const p = sampleProgram(s);
    check(`samples box: ${s.id} shows its name`, loadedSample(p)?.id === s.id && loadedSample({ ...p, optimization: '-O0', active: null })?.id === s.id);
    const edited = { ...p, files: [{ ...p.files[0], text: p.files[0].text + '\n' }] };
    check(`samples box: ${s.id} edited shows the placeholder`, loadedSample(edited) === undefined && programIsUserWork(edited, def));
    check(`samples box: ${s.id} with a file more shows the placeholder`, loadedSample({ ...p, files: [...p.files, { name: 'x.c', text: '' }] }) === undefined);
  }
  check(
    'samples: the profile-T samples bring their target, the others none',
    sampleProgram(RV32I_SAMPLES.find((s) => s.id === 'preemptiveRtos')!).target === 't' &&
      sampleProgram(RV32I_SAMPLES.find((s) => s.id === 'freertos')!).target === 't-freertos' &&
      RV32I_SAMPLES.filter((s) => s.preset === 'rv32i_priv').every((s) => sampleProgram(s).target === 't') &&
      RV32I_SAMPLES.filter((s) => s.preset === 'rv32i_rom').every((s) => sampleProgram(s).target === 't-rom') &&
      sampleProgram(RV32I_SAMPLES.find((s) => s.id === 'osGpio')!).target === 't-m' &&
      RV32I_SAMPLES.filter((s) => s.preset === 'os_machine_port').length === 6 &&
      RV32I_SAMPLES.filter((s) => s.preset === 'os_machine_port').every((s) => sampleProgram(s).target === 'v') &&
      RV32I_SAMPLES.filter((s) => s.preset !== 'rv32i_priv_uart' && s.preset !== 'rv32i_priv' && s.preset !== 'rv32i_rom' && s.preset !== 'os_machine_gpio' && s.preset !== 'os_machine_port').every((s) => !('target' in sampleProgram(s))),
  );
  check('samples box: the default program and no files show the placeholder', loadedSample(def) === undefined && loadedSample(empty) === undefined);
  check('samples box: every sample has a name in both dictionaries', RV32I_SAMPLES.every((s) => {
    const [, id, key] = s.nameKey.split('.');
    const pick = (d: unknown) => (d as { samples?: Record<string, Record<string, string>> }).samples?.[id]?.[key];
    return typeof pick(en) === 'string' && typeof pick(tr) === 'string';
  }));

  check('highlight: languages by extension', ['main.c', 'u.h', 't.inc'].every((n) => sourceLanguage(n) === 'c') && ['a.cpp', 'b.CC', 'c.cxx', 'u.hpp', 'u.hh', 'u.hxx'].every((n) => sourceLanguage(n) === 'cpp') && ['start.S', 'x.s', 'lib/y.S'].every((n) => sourceLanguage(n) === 'asm'));
  const kinds = (lang: SourceLanguage, line: string, state: 0 | 1 | 2 = 0) => tokenizeLine(lang, line, state).tokens.filter((t) => t.kind).map((t) => `${t.kind}:${t.text}`);
  const has = (what: string, lang: SourceLanguage, line: string, want: string[]) => {
    const got = kinds(lang, line);
    check(`highlight: ${what}`, want.every((w) => got.includes(w)), got);
  };
  has('C keywords, types, numbers', 'c', 'static unsigned int x = 0x1F + 10u + 1.5e-3f; return x;', ['keyword:static', 'type:unsigned', 'type:int', 'number:0x1F', 'number:10u', 'number:1.5e-3f', 'keyword:return']);
  has('C types ending in _t', 'c', 'uint32_t a; my_thing_t b;', ['type:uint32_t', 'type:my_thing_t']);
  has('C strings and characters with escapes', 'c', `puts("a \\"b\\" // no"); char c = '\\'';`, ['string:"a \\"b\\" // no"', "string:'\\''"]);
  has('C line comment', 'c', 'x++; // the end "x"', ['comment:// the end "x"']);
  has('C preprocessor line', 'c', '  #include <stdint.h> // types', ['preproc:#include', 'string:<stdint.h>', 'comment:// types']);
  has('C # define', 'c', '# define N 16', ['preproc:# define', 'number:16']);
  check('highlight: C++ keywords only in C++', kinds('cpp', 'class A : public B {};').includes('keyword:class') && !kinds('c', 'class A;').includes('keyword:class'));
  has('a hex float exponent, a hex number with e', 'c', 'x = 0x1p-3 + 0x1e+2;', ['number:0x1p-3', 'number:0x1e']);
  // states across lines
  const a = tokenizeLine('c', 'int a; /* open', 0);
  const b = tokenizeLine('c', 'still comment', a.end);
  const z = tokenizeLine('c', 'done */ int b;', b.end);
  check('highlight: a block comment over lines', a.end === 1 && b.end === 1 && b.tokens.length === 1 && b.tokens[0].kind === 'comment' && z.end === 0 && kinds('c', 'done */ int b;', 1).join() === 'comment:done */,type:int', [a.end, b.end, z.end]);
  const m1 = tokenizeLine('c', '#define TWICE(x) \\', 0);
  const m2 = tokenizeLine('c', '  ((x) * 2)', m1.end);
  check('highlight: a preprocessor line continued', m1.end === 2 && m2.end === 0 && kinds('c', '  ((x) * 2)', 2).includes('number:2'), [m1.end, m2.end]);
  // assembly
  has('asm label, mnemonic, registers, number', 'asm', 'loop:  addi a0, a0, -1   # count down', ['label:loop:', 'mnemonic:addi', 'register:a0', 'number:-1', 'comment:# count down']);
  has('asm directives', 'asm', '    .section .text.start, "ax"', ['directive:.section', 'string:"ax"']);
  has('asm local labels and references', 'asm', '1:  bnez t0, 1b', ['label:1:', 'mnemonic:bnez', 'register:t0', 'number:1b']);
  has('asm relocations and offsets', 'asm', '    lw ra, %lo(sym)(sp)', ['mnemonic:lw', 'register:ra', 'keyword:%lo', 'register:sp']);
  has('asm dotted mnemonics, .L labels', 'asm', '.L2: fence.i', ['label:.L2:', 'mnemonic:fence.i']);
  has('asm preprocessor in .S', 'asm', '#include "regs.h"', ['preproc:#include', 'string:"regs.h"']);
  has('asm // comment', 'asm', '  ret // back', ['mnemonic:ret', 'comment:// back']);
  check('highlight: asm a minus between operands is no sign', !kinds('asm', '  li a0, N-1').includes('number:-1') && kinds('asm', '  li a0, N-1').includes('number:1'));
  check('highlight: asm block comment over lines', tokenizeLine('asm', '/* a', 0).end === 1 && kinds('asm', 'b */ nop', 1).join() === 'comment:b */,mnemonic:nop');
  // every line of every sample, and of odd lines, joins back to itself
  const join = (ts: SourceToken[]) => ts.map((t) => t.text).join('');
  const odd = ['', '\t\tx', '"open string', "'", '/*', '*/', '#', '0x', '.', 'a:b:c', '%', '-', '\\', '1:', '  # ', 'é ü ş // ğ', '1e+', '0x1p+'];
  let joins = true;
  for (const lang of ['c', 'cpp', 'asm'] as const) {
    for (const s of RV32I_SAMPLES) {
      const lines = s.files[0].text.split('\n');
      highlightSource(lang, s.files[0].text).forEach((ts, i) => (joins &&= join(ts) === lines[i]));
    }
    for (const line of odd) for (const st of [0, 1, 2] as const) joins &&= join(tokenizeLine(lang, line, st).tokens) === line;
  }
  check('highlight: the tokens of a line join back to it', joins);
  // memoized lines give what a fresh tokenizing gives, and a large file stays fast (real time: det.ts fixes performance.now)
  const now = () => Number(process.hrtime.bigint()) / 1e6;
  // (the samples repeated, cut to a fixed size: a new sample does not make the file larger)
  const BIG_LINES = 40000;
  const one = RV32I_SAMPLES.map((s) => s.files[0].text).join('\n');
  const big = Array.from({ length: Math.ceil(BIG_LINES / one.split('\n').length) }, () => one).join('\n').split('\n').slice(0, BIG_LINES).join('\n');
  const lineCount = big.split('\n').length;
  let t0 = now();
  const h1 = highlightSource('c', big);
  const cold = now() - t0;
  const edited = big.replace('int', 'int /* x');
  t0 = now();
  const h2 = highlightSource('c', edited);
  const warm = now() - t0;
  let fresh = true;
  let state: 0 | 1 | 2 = 0;
  edited.split('\n').forEach((line, i) => {
    const r = tokenizeLine('c', line, state);
    state = r.end;
    fresh &&= JSON.stringify(r.tokens) === JSON.stringify(h2[i]);
  });
  check('highlight: memoized lines equal fresh ones (after an edit that opens a comment)', fresh && h1.length === lineCount);
  const kindsSeen = new Set<TokenKind | null>(h1.flat().map((t) => t.kind));
  check('highlight: the samples have every C kind', ['comment', 'string', 'number', 'keyword', 'type', 'preproc'].every((k) => kindsSeen.has(k as TokenKind)), [...kindsSeen]);
  t0 = now();
  highlightSource('c', big.replace('int', 'long'));
  const edit = now() - t0;
  console.log(`  highlight: ${lineCount} lines, cold ${cold.toFixed(1)} ms, edit opening a comment ${warm.toFixed(1)} ms, one-line edit ${edit.toFixed(1)} ms`);
  check('highlight: a one-line edit of a large file under 25 ms', edit < 25, edit);
}

// ---- 6. the default program, compiled
function run(elf: Uint8Array) {
  const prog = programFromElf(readElf(elf, { machine: EM_RISCV, littleEndian: true }));
  // the ROM and RAM as the load fills them, checked against the ELF's chunks
  const loaded = rv32iImageFromElf(elf);
  if (!loaded.ok) throw new Error(`load: ${loaded.problem.code}`);
  const rom = bytesOf(loaded.image.rom, RV32I_ROM_BYTES);
  const ram = bytesOf(loaded.image.ram, RV32I_RAM_BYTES);
  const romRef = new Uint8Array(RV32I_ROM_BYTES);
  const ramRef = new Uint8Array(RV32I_RAM_BYTES);
  for (const ch of prog.chunks) {
    if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ramRef.set(ch.data, ch.address - RV32I_RAM_BASE);
    else romRef.set(ch.data, ch.address);
  }
  check('load of a compiled ELF: the same bytes as its chunks', rom.every((b, i) => b === romRef[i]) && ram.every((b, i) => b === ramRef[i]));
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
