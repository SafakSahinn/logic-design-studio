// v2.0 step B check of the own-ISA assembler, the loader and the project model:
//   1. the LDS-16 sample assembly: symbols, sizes of the "li" variants, listing, and its run on the model,
//   2. directives and data widths on a word-addressed set, and the errors with their line and column,
//   3. byte-addressed RV32I through this assembler against the SoC assembler (same bytes),
//   4. loading into ROM / RAM parts by label: one unit per word, four bytes per 32-bit word, big-endian lanes, and
//      the load problems,
//   5. the project model: reading, writing, the reducer and the limits,
//   6. the own_isa_cpu preset, and the en / tr texts against the keys the sources use (run from the repo root),
//   7. the 6.x system instructions (eret, ei, di, trap, mfc, mtc) and named operand sets: encodings, operand forms,
//      errors, the round trip, and the timer interrupt sample run on the model.
import '../fast-diff/det';
import { createComponentInstance, configureRam } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import en from '../../src/ownIsa/locales/en.json';
import tr from '../../src/ownIsa/locales/tr.json';
import presetEn from '../../src/utils/presetLocales/en.json';
import presetTr from '../../src/utils/presetLocales/tr.json';
import { lds16SampleWords } from '../../src/ownIsa/sample/preset';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { assemble } from '../../src/soc/asm/assembler';
import { compileIsa, disassemble, isaAssembler, IsaFileError, rv32iModel, type IsaFile } from '../../src/isa';
import isaEn from '../../src/isa/locales/en.json';
import isaTr from '../../src/isa/locales/tr.json';
import { assembleOwn } from '../../src/ownIsa/asm';
import { buildOwnIsa, compileIsaText } from '../../src/ownIsa/build';
import { planOwnLoad, withOwnLoad } from '../../src/ownIsa/load';
import {
  OWN_ISA_LIMITS, ownIsaProblems, ownIsaReducer, parseOwnIsaProject, sampleOwnIsaProject, serializeOwnIsaProject,
} from '../../src/ownIsa/model';
import { Lds16Cpu } from '../../src/ownIsa/sample/cpu';
import { LDS16_ISA_TEXT, LDS16_TIMER_ASM_TEXT } from '../../src/ownIsa/sample/texts';
import { LDS16_MMIO } from '../../src/ownIsa/sample/memoryMap';

let failures = 0;
let checks = 0;
const check = (ok: boolean, what: string) => {
  checks++;
  if (!ok) {
    failures++;
    if (failures <= 30) console.log('  FAIL ' + what);
  }
};
const eq = (got: unknown, want: unknown, what: string) => check(JSON.stringify(got) === JSON.stringify(want), `${what}: ${JSON.stringify(got)} want ${JSON.stringify(want)}`);

const lds = (() => {
  const r = compileIsaText(LDS16_ISA_TEXT);
  if ('diagnostic' in r) throw new Error('LDS-16 ISA does not compile');
  return r.model;
})();

// ---------- 1. the sample program
{
  const p = { ...sampleOwnIsaProject(), source: 'asm' as const };
  const b = buildOwnIsa(p);
  check(b.ok, `sample asm builds: ${JSON.stringify(b.diagnostics)}`);
  const asm = b.asm!;
  eq(asm.symbols.get('message'), 0, 'message at DMEM 0');
  eq(asm.symbols.get('print'), 4, 'print after la (2 words) + li 0xff00 (2 words)');
  const cpu = new Lds16Cpu();
  for (const c of asm.chunks) (c.section === 'text' ? cpu.imem : cpu.dmem).set(c.units, c.address);
  while (!cpu.halted && cpu.steps < 10000) cpu.step();
  eq(String.fromCharCode(...cpu.tty), 'Hello from LDS-16!\n', 'sample TTY');
  eq(cpu.out, 15, 'sample OUT');
  const row = asm.listing.find((l) => l.source.includes('bz   r3, count'));
  eq(row?.disasm, `bz    r3, 0x${asm.symbols.get('count')!.toString(16).padStart(4, '0')}`, 'listing disassembly of bz');
  eq(asm.listing.find((l) => l.source.includes('jmp  print'))?.disasm, 'jmp   0x4', 'listing of jmp');
  eq(asm.listing.find((l) => l.source.includes('li   r2, TTY'))?.disasm, 'lui   r2, 0xff ; ori   r2, 0x0', 'listing of a two-word li');
}

// ---------- 2. directives, sizes and errors (word-addressed)
{
  const src = [
    '        .equ K, 5',
    '        li r1, K',
    '        li r2, 300',
    '        li r3, far',
    '        .align 4',
    'four:   nop',
    '        .data',
    '        .org 0x10',
    'w:      .word 0x1234, -1',
    '        .long 0x12345678',
    '        .cell 7',
    '        .space 3, 9',
    's:      .asciz "ab"',
    'far = 0x4321',
  ].join('\n');
  const r = assembleOwn(src, lds, { textBase: 0, dataBase: 0 });
  check(r.ok, `directives assemble: ${JSON.stringify(r.diagnostics)}`);
  eq(r.symbols.get('four'), 8, '.align 4 after 1 + 2 + 2 words');
  eq(r.symbols.get('w'), 0x10, '.org in data');
  eq(r.symbols.get('s'), 0x10 + 2 + 2 + 1 + 3, 'string after .word x2, .long, .cell, .space 3');
  const data = r.chunks.filter((c) => c.section === 'data').flatMap((c) => c.units);
  eq(data, [0x1234, 0xffff, 0x5678, 0x1234, 7, 9, 9, 9, 97, 98, 0], 'data units (little-endian .long)');
  const text = r.chunks.filter((c) => c.section === 'text').flatMap((c) => c.units);
  eq(text.length, 9, 'text words');
  eq(text[0], 0x4205, 'ldi r1, 5');

  const errors: [string, string, number, number][] = [
    ['  frob r1', 'asm.error.unknownInstruction', 0, 2],
    ['  nop\n  addi r1, r1, 40', 'asm.range', 1, 15],
    ['  jmp nowhere', 'asm.error.unknownSymbol', 0, 6],
    ['x: nop\nx: nop', 'asm.error.duplicateLabel', 1, 0],
    ['  .byte 1', 'asm.dataWidth', 0, 2],
    ['  .cell 70000', 'asm.dataRange', 0, 8],
    ['  .frob', 'asm.unknownDirective', 0, 2],
    ['  add r1, r2', 'asm.operands', 0, 2],
    ['  bz r1, 600', 'asm.targetRange', 0, 9],
    ['  .org 4\n  nop\n  .org 4\n  nop', 'asm.overlap', 3, 0],
  ];
  for (const [s, key, line, col] of errors) {
    const e = assembleOwn(s, lds, { textBase: 0, dataBase: 0 });
    const d = e.diagnostics[0];
    check(!e.ok && !!d && d.key === key && d.line === line && d.col === col, `error ${key}: ${JSON.stringify(e.diagnostics[0])} want ${line}:${col}`);
  }
}

// ---------- 3. RV32I through this assembler and the SoC assembler
{
  const model = rv32iModel();
  const src = [
    'start: li a0, 5',
    '  li a1, 0x12345678',
    '  li a2, -2048',
    '  la t0, data',
    '  call sub',
    'loop: addi a0, a0, -1',
    '  bnez a0, loop',
    '  beq a1, a2, start',
    '  ebreak',
    'sub: slli t1, a0, 3',
    '  lw t2, 8(sp)',
    '  sw t2, -4(t0)',
    '  ret',
    'data: .word 0xdeadbeef, start',
    '  .half 0x1234',
    '  .byte 1, 2',
    '  .asciz "hi"',
  ].join('\n');
  const own = assembleOwn(src, model, { textBase: 0x100, dataBase: null });
  const soc = assemble(`  .org 0x100\n${src}`, isaAssembler(model));
  check(own.ok && soc.ok, `rv32i assembles: ${JSON.stringify(own.diagnostics)} ${JSON.stringify(soc.diagnostics)}`);
  const ownBytes = own.chunks.flatMap((c) => c.units);
  const socBytes = soc.image ? [...soc.image.chunks.flatMap((c) => [...c.data])] : [];
  eq(ownBytes.length, socBytes.length, 'rv32i byte count');
  check(ownBytes.every((b, i) => b === socBytes[i]), 'rv32i bytes identical to the SoC assembler');
}

// ---------- 4. loading
const mem = (type: 'rom' | 'ram', label: string, addrWidth: number, dataWidth: number): CircuitComponentInstance =>
  configureRam(createComponentInstance(type, 0, 0, label, `${label}_${type}`), { addrWidth, dataWidth });
const word = (c: CircuitComponentInstance, i: number) => c.state.memPages?.[String(Math.floor(i / MEM_PAGE_SIZE))]?.[i % MEM_PAGE_SIZE] ?? 0;
{
  const p = sampleOwnIsaProject();
  const b = buildOwnIsa(p);
  const comps = [mem('rom', 'IMEM', 12, 16), mem('ram', 'DMEM', 15, 16), { ...createComponentInstance('pushbutton', 0, 0, 'RESET', 'rst') }];
  const plan = planOwnLoad(comps, p, b.asm!, lds);
  check(!('code' in plan), `sample plan: ${JSON.stringify(plan)}`);
  if (!('code' in plan)) {
    eq(plan.resetId, 'rst', 'reset button found');
    const loaded = withOwnLoad(comps, plan);
    const text = b.asm!.chunks.filter((c) => c.section === 'text');
    check(text.every((c) => c.units.every((u, k) => word(loaded[0], c.address + k) === u)), 'IMEM holds the code words');
    check(loaded[0].state.loadedPages === loaded[0].state.memPages, 'loadedPages kept for RESET');
    const data = b.asm!.chunks.filter((c) => c.section === 'data');
    check(data.every((c) => c.units.every((u, k) => word(loaded[1], c.address + k) === u)), 'DMEM holds the data words');
  }
  // the problems
  eq((planOwnLoad([comps[1]], p, b.asm!, lds) as { code: string }).code, 'noMemory', 'no IMEM');
  eq((planOwnLoad([comps[0], comps[0], comps[1]], p, b.asm!, lds) as { code: string }).code, 'manyMemories', 'two IMEMs');
  eq((planOwnLoad([mem('rom', 'IMEM', 12, 8), comps[1]], p, b.asm!, lds) as { code: string }).code, 'width', '8-bit IMEM for 16-bit units');
  eq((planOwnLoad([mem('rom', 'IMEM', 4, 16), comps[1]], p, b.asm!, lds) as { code: string }).code, 'outside', 'IMEM too small');
  const one = { ...p, dataLabel: 'IMEM', dataBase: 0 };
  const shared = buildOwnIsa(one);
  eq((planOwnLoad([mem('ram', 'IMEM', 12, 16)], one, shared.asm!, lds) as { code: string }).code, 'overlap', 'code and data at 0 in one memory');
  const after = buildOwnIsa({ ...one, dataBase: null });
  const ok = planOwnLoad([mem('ram', 'IMEM', 12, 16)], one, after.asm!, lds);
  check(!('code' in ok), `data after code in one memory: ${JSON.stringify(ok)}`);
}
{
  // byte units into 32-bit words (RV32I-like), little-endian
  const model = rv32iModel();
  const r = assembleOwn('  .text\n  nop\n  .data\n  .byte 1, 2, 3, 4, 5\n', model, { textBase: 0, dataBase: 0x1000_0000 });
  const comps = [mem('rom', 'IMEM', 10, 32), mem('ram', 'DMEM', 10, 32)];
  const plan = planOwnLoad(comps, { codeLabel: 'IMEM', dataLabel: 'DMEM', resetLabel: 'RESET' }, r, model);
  check(!('code' in plan), 'rv32i plan');
  if (!('code' in plan)) {
    const loaded = withOwnLoad(comps, plan);
    eq([word(loaded[0], 0), word(loaded[1], 0), word(loaded[1], 1)], [0x13, 0x04030201, 5], 'bytes packed into 32-bit words');
    eq(plan.resetId, null, 'no reset button');
  }
  // big-endian 8-bit set into 16-bit words: the first byte is the high one
  const be = compileIsa({
    name: 'BE8',
    wordBits: 8,
    endian: 'big',
    registers: { count: 4 },
    formats: { A: { layout: 'op:4 rd:2 rs:2' } },
    operands: { rd: 'reg', rs: 'reg' },
    instructions: [{ name: 'mv', format: 'A', fixed: { op: 1 }, syntax: 'rd, rs' }],
  } as IsaFile);
  const rb = assembleOwn('  mv r1, r2\n  mv r3, r0\n  mv r0, r1\n', be, { textBase: 0, dataBase: 0 });
  const comps2 = [mem('rom', 'IMEM', 4, 16), mem('ram', 'DMEM', 4, 16)];
  const plan2 = planOwnLoad(comps2, { codeLabel: 'IMEM', dataLabel: 'DMEM', resetLabel: 'RESET' }, rb, be);
  if (!('code' in plan2)) {
    const loaded = withOwnLoad(comps2, plan2);
    eq([word(loaded[0], 0), word(loaded[0], 1)], [0x161c, 0x1100], 'big-endian lanes');
  } else check(false, `big-endian plan: ${plan2.code}`);
}

// ---------- 5. the project model
{
  const p = sampleOwnIsaProject();
  eq(parseOwnIsaProject(JSON.parse(JSON.stringify(serializeOwnIsaProject(p)))), p, 'round trip');
  eq(parseOwnIsaProject(null), null, 'nothing saved');
  const odd = parseOwnIsaProject({ isa: 5, asm: 'nop', source: 'x', tab: 'zz', codeBase: -1, dataBase: null, codeLabel: 'ROM' })!;
  eq([odd.isa, odd.asm, odd.source, odd.tab, odd.codeBase, odd.dataBase, odd.codeLabel, odd.dataLabel], ['', 'nop', 'c', 'c', 0, null, 'ROM', 'DMEM'], 'tolerant read');
  check(ownIsaReducer(p, { type: 'tab', tab: 'c' }) === p, 'same tab refused');
  eq(ownIsaReducer(p, { type: 'edit', tab: 'asm', text: 'nop' }).asm, 'nop', 'edit');
  check(ownIsaReducer(p, { type: 'edit', tab: 'asm', text: 'x'.repeat(OWN_ISA_LIMITS.textBytes + 1) }) === p, 'too large refused');
  check(ownIsaReducer(p, { type: 'targets', codeBase: -5 }) === p, 'bad base refused');
  eq(ownIsaReducer(p, { type: 'targets', dataLabel: 'RAM', dataBase: null }).dataLabel, 'RAM', 'targets');
  eq(ownIsaProblems(p), [], 'sample has no problems');
  eq(ownIsaProblems({ ...p, codeLabel: ' ', c: 'y'.repeat(OWN_ISA_LIMITS.textBytes + 1) }).map((q) => q.code), ['limit.textBytes', 'label.empty'], 'problems');
}

// ---------- 6. the preset and the texts
{
  const preset = CIRCUIT_PRESETS.find((p) => p.id === 'own_isa_cpu');
  check(!!preset && preset.category === 'processor', 'own_isa_cpu preset registered');
  const imem = preset?.components.find((c) => c.label === 'IMEM');
  const [text] = lds16SampleWords();
  check(text.length > 10 && imem?.state.memPages?.['0']?.[0] === text[0] && imem.state.memPages['0'][text.length - 1] === text[text.length - 1], 'preset IMEM holds the sample');
  for (const [name, loc] of [['en', presetEn], ['tr', presetTr]] as const) {
    const e = (loc as { presets?: Record<string, { name?: string }> }).presets?.own_isa_cpu ?? (loc as Record<string, { name?: string }>).own_isa_cpu;
    check(!!e?.name, `preset text ${name}`);
  }
  const keys = (o: unknown, pre = ''): string[] =>
    o && typeof o === 'object' ? Object.entries(o).flatMap(([k, v]) => keys(v, pre ? `${pre}.${k}` : k)) : [pre];
  const ke = keys(en).sort();
  const kt = keys(tr).sort();
  eq(ke.filter((k) => !kt.includes(k)), [], 'keys missing in tr');
  eq(kt.filter((k) => !ke.includes(k)), [], 'keys missing in en');
  // every key the sources use is in the texts
  const fs = await import('node:fs');
  const read = (f: string) => fs.readFileSync(`src/ownIsa/${f}`, 'utf8');
  const used = new Set<string>();
  for (const f of ['c/lexer.ts', 'c/parser.ts', 'c/codegen.ts', 'c/compile.ts']) for (const m of read(f).matchAll(/CError\('([a-zA-Z]+)'/g)) used.add(`c.error.${m[1]}`);
  for (const m of read('c/mapping.ts').matchAll(/bad\('([a-zA-Z]+)'/g)) used.add(`mapping.error.${m[1]}`);
  for (const m of read('asm.ts').matchAll(/'(asm\.[a-zA-Z]+)'/g)) used.add(m[1]);
  for (const m of read('load.ts').matchAll(/code: '([a-zA-Z]+)'/g)) used.add(`load.error.${m[1]}`);
  used.add('mapping.error.json');
  eq([...used].filter((k) => !ke.includes(k)), [], 'keys used but not in the texts');
  check(used.size > 80, `keys found in the sources: ${used.size}`);
}

// ---------- 7. system instructions, named operand sets, the timer sample
{
  const words = (src: string) => {
    const r = assembleOwn(src, lds, { textBase: 0, dataBase: 0 });
    check(r.ok, `assembles "${src}": ${JSON.stringify(r.diagnostics)}`);
    return r.chunks.filter((c) => c.section === 'text').flatMap((c) => c.units);
  };
  // R layout op:4 rd:3 rs:3 rt:3 fn:3, worked out by hand
  const cases: [string, number, string][] = [
    ['eret', 0xc000, 'eret'],
    ['ei', 0xc001, 'ei'],
    ['di', 0xc002, 'di'],
    ['trap', 0xc003, 'trap'],
    ['mfc r1, c2', 0xd210, 'mfc   r1, cause'],
    ['mfc r1, cause', 0xd210, 'mfc   r1, cause'],
    ['MFC R1, CAUSE', 0xd210, 'mfc   r1, cause'],
    ['mfc r7, ivec', 0xde18, 'mfc   r7, ivec'],
    ['mfc r2, c7', 0xd438, 'mfc   r2, c7'],
    ['mfc r3, c0', 0xd600, 'mfc   r3, epc'],
    ['mfc r1, 3', 0xd218, 'mfc   r1, ivec'],
    ['mtc c3, r1', 0xd059, 'mtc   ivec, r1'],
    ['mtc epc, r5', 0xd141, 'mtc   epc, r5'],
    ['mtc status, r2', 0xd089, 'mtc   status, r2'],
    ['mtc c6, r7', 0xd1f1, 'mtc   c6, r7'],
  ];
  for (const [src, word, text] of cases) {
    eq(words(`  ${src}`), [word], `encoding of ${src}`);
    eq(disassemble(lds, word, 0), text, `disassembly of 0x${word.toString(16)}`);
  }
  // the C mapping's form "mfc {d}, c{imm}" and a symbol of a number where a machine register goes
  eq(words('  .equ N, 1\n  mfc r4, c1\n  mfc r4, N\n  mtc N, r4\n  mtc c1, r4'), [0xd808, 0xd808, 0xd109, 0xd109], 'c1 and a .equ symbol of 1');
  // labels named like machine registers stay usable elsewhere; in the operand the name wins
  eq(words('epc: nop\n  jmp epc\n  mfc r1, epc'), [0x0000, 0x9000, 0xd200], 'label "epc" beside the name');
  // ignored fields: any value decodes as the instruction (the hardware ignores them), the assembler writes 0
  eq(disassemble(lds, 0xc000 | (5 << 9) | (3 << 6) | (7 << 3), 0), 'eret', 'eret with junk in rd, rs, rt');
  eq(disassemble(lds, 0xd210 | (6 << 6), 0), 'mfc   r1, cause', 'mfc with junk in rs');
  eq(disassemble(lds, 0xd059 | (2 << 9), 0), 'mtc   ivec, r1', 'mtc with junk in rd');
  // illegal words do not disassemble
  for (const w of [0xc004, 0xc007, 0xd002, 0xd007, 0xe000, 0xefff]) eq(disassemble(lds, w, 0), null, `illegal 0x${w.toString(16)}`);
  // round trip over every legal op 12 / op 13 word: disassemble, assemble, the word with ignored fields cleared
  {
    let n = 0;
    let bad = 0;
    for (let w = 0xc000; w < 0xe000; w++) {
      const op = w >>> 12;
      const fn = w & 7;
      if ((op === 12 && fn > 3) || (op === 13 && fn > 1)) continue;
      const clear = op === 12 ? 0xf007 : fn === 0 ? 0xfe3f : 0xf1ff;
      const text = disassemble(lds, w, 0);
      const r = text === null ? null : assembleOwn(`  ${text}`, lds, { textBase: 0, dataBase: 0 });
      n++;
      if (!r?.ok || r.chunks[0]?.units[0] !== (w & clear)) bad++;
    }
    eq([n, bad], [4 * 512 + 2 * 512, 0], 'round trip of op 12 / 13 words');
  }
  // errors: line, column, key and namespace
  const errors: [string, string, string, number][] = [
    ['  mfc r1, c8', 'asm.name', 'isa', 10],
    ['  mfc r1, foo', 'asm.name', 'isa', 10],
    ['  mtc c10, r1', 'asm.name', 'isa', 6],
    ['  mfc r1, 8', 'asm.range', 'isa', 10],
    ['  mfc r1, -1', 'asm.range', 'isa', 10],
    ['  mtc r1, r2', 'asm.operands', 'isa', 2],
    ['  eret r1', 'asm.operands', 'isa', 2],
    // a name means something only where its set goes; elsewhere it is a symbol like any other
    ['  mfc c1, r2', 'asm.error.unknownSymbol', 'soc', 6],
    ['  add r1, epc, r2', 'asm.error.unknownSymbol', 'soc', 10],
    ['  jmp c8', 'asm.error.unknownSymbol', 'soc', 6],
  ];
  for (const [src, key, ns, col] of errors) {
    const d = assembleOwn(src, lds, { textBase: 0, dataBase: 0 }).diagnostics[0];
    check(!!d && d.key === key && d.ns === ns && d.line === 0 && d.col === col, `error "${src}": ${JSON.stringify(d)} want ${ns}:${key} at ${col}`);
  }
  eq(assembleOwn('  mfc r1, c8', lds, { textBase: 0, dataBase: 0 }).diagnostics[0]?.args, { name: 'c8', names: 'c0 - c7, epc, status, cause, ivec' }, 'asm.name lists the names');
  // the SoC assembler takes the same path
  {
    const r = assemble('  mfc r1, cause\n  mfc r2, bogus', isaAssembler(lds));
    const d = r.diagnostics[0];
    check(!r.ok && r.diagnostics.length === 1 && d.key === 'asm.name' && d.ns === 'isa' && d.args?.name === 'bogus', `SoC assembler: ${JSON.stringify(r.diagnostics)}`);
  }
  for (const [n, loc] of [['en', isaEn], ['tr', isaTr]] as const) check(typeof (loc as { asm: Record<string, string> }).asm.name === 'string', `isa text asm.name (${n})`);
  // ISA file errors of named sets
  const file = JSON.parse(LDS16_ISA_TEXT) as IsaFile;
  const fileError = (change: (f: IsaFile) => void, what: string) => {
    const f = JSON.parse(JSON.stringify(file)) as IsaFile;
    change(f);
    try {
      compileIsa(f);
      check(false, `${what}: compiles`);
    } catch (e) {
      check(e instanceof IsaFileError, `${what}: ${String(e)}`);
    }
  };
  fileError((f) => (f.names!.creg.aliases = { sp: 1 }), 'a name that is a register');
  fileError((f) => (f.names!.creg.count = 9), 'more names than the 3-bit field holds');
  fileError((f) => (f.names!.creg.aliases = { x: 8 }), 'alias outside the set');
  fileError((f) => (f.names!.creg.aliases = { ivec: 1 }), 'one name for two numbers');
  fileError((f) => (f.instructions.find((i) => i.name === 'mfc')!.operands = { rt: 'name:nope' }), 'unknown set');
  fileError((f) => (f.names = { creg: { count: 0 } }), 'empty set');
  // RV32I keeps its register names and has no sets
  eq(rv32iModel().nameSets.size, 0, 'RV32I has no named sets');
  eq(lds.nameSets.get('creg')?.display, ['epc', 'status', 'cause', 'ivec', 'c4', 'c5', 'c6', 'c7'], 'creg display names');

  // the timer sample on the model
  const b = buildOwnIsa({ ...sampleOwnIsaProject(), asm: LDS16_TIMER_ASM_TEXT, source: 'asm' });
  check(b.ok, `timer sample builds: ${JSON.stringify(b.diagnostics)}`);
  if (b.ok && b.asm) {
    const asm = b.asm;
    eq([asm.symbols.get('save_r1'), asm.symbols.get('save_r2'), asm.symbols.get('seconds')], [0, 1, 2], 'save area and seconds in DMEM 0..2');
    eq(asm.listing.find((l) => l.source.includes('mtc  ivec, r1'))?.disasm, 'mtc   ivec, r1', 'listing of mtc');
    eq(asm.listing.find((l) => l.source.includes('mfc  r1, cause'))?.disasm, 'mfc   r1, cause', 'listing of mfc');
    eq(asm.listing.find((l) => /^\s+eret/.test(l.source))?.disasm, 'eret', 'listing of eret');
    const cpu = new Lds16Cpu();
    for (const c of asm.chunks) (c.section === 'text' ? cpu.imem : cpu.dmem).set(c.units, c.address);
    const handler = asm.symbols.get('handler')!;
    const spin = asm.symbols.get('spin')!;
    eq(cpu.ivec, 0, 'IVEC 0 after reset');
    while (cpu.timerPeriod === 0 && cpu.steps < 100) cpu.step();
    const t0 = cpu.steps;
    eq([cpu.timerPeriod, cpu.timerCount], [500, 0], 'PERIOD written, the count restarted');
    eq(cpu.ivec, handler, 'IVEC = handler');
    let entries = 0;
    let pairs = 0;
    let broken = 0;
    const seen: number[] = [];
    for (let k = 1; k <= 24; k++) {
      const until = t0 + 500 * k + 250;
      while (cpu.steps < until && !cpu.halted) {
        const irq = cpu.irq;
        cpu.step();
        if (irq) {
          entries++;
          if (cpu.pc !== handler || cpu.cause !== 1 || cpu.status !== 2) broken++;
        }
        if (cpu.pc === spin && cpu.regs[1] !== 0) {
          pairs++;
          if (cpu.regs[2] !== ((2 * cpu.regs[1]) & 0xffff) || (cpu.status & 1) !== 1) broken++;
        }
      }
      seen.push(cpu.out);
    }
    check(!cpu.halted, 'the timer sample keeps running');
    eq(seen, Array.from({ length: 24 }, (_, i) => i + 1), 'OUT counts one per PERIOD cycles');
    eq(entries, 24, 'one interrupt per PERIOD');
    eq(cpu.dmem[2], 24, 'seconds in DMEM 2');
    eq(broken, 0, 'interrupt entry state and the main program\'s r2 = 2 * r1');
    check(pairs > 1000, `main program ran between the interrupts: ${pairs} rounds`);
    eq(cpu.timerPending, 0, 'pending cleared by the handler');
    eq(String.fromCharCode(...cpu.tty), 'Counting seconds on OUT\n', 'timer sample TTY');
    eq(LDS16_MMIO.TIMER_CTRL - LDS16_MMIO.TIMER_PERIOD, 2, 'TIMER_CTRL = TIMER_PERIOD + 2 as the sample assumes');
    eq([0xffe1 & 0x8007, 0xffe6 & 0x8007], [LDS16_MMIO.OUT & 0x8007, LDS16_MMIO.TIMER_CTRL & 0x8007], 'the r0-relative aliases of OUT and TIMER_CTRL');
  }
}

console.log(`asm: ${checks} checks, ${failures ? `${failures} FAILURE(S)` : 'ok'}`);
process.exitCode = failures ? 1 : 0;
