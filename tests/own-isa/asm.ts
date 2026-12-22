// v2.0 step B check of the own-ISA assembler, the loader and the project model:
//   1. the LDS-16 sample assembly: symbols, sizes of the "li" variants, listing, and its run on the model,
//   2. directives and data widths on a word-addressed set, and the errors with their line and column,
//   3. byte-addressed RV32I through this assembler against the SoC assembler (same bytes),
//   4. loading into ROM / RAM parts by label: one unit per word, four bytes per 32-bit word, big-endian lanes, and
//      the load problems,
//   5. the project model: reading, writing, the reducer and the limits.
import '../fast-diff/det';
import { createComponentInstance, configureRam } from '../../src/utils/circuitEngine';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import { MEM_PAGE_SIZE } from '../../src/parts/shared/ram';
import { assemble } from '../../src/soc/asm/assembler';
import { compileIsa, isaAssembler, rv32iModel, type IsaFile } from '../../src/isa';
import { assembleOwn } from '../../src/ownIsa/asm';
import { buildOwnIsa, compileIsaText } from '../../src/ownIsa/build';
import { planOwnLoad, withOwnLoad } from '../../src/ownIsa/load';
import {
  OWN_ISA_LIMITS, ownIsaProblems, ownIsaReducer, parseOwnIsaProject, sampleOwnIsaProject, serializeOwnIsaProject,
} from '../../src/ownIsa/model';
import { Lds16Cpu } from '../../src/ownIsa/sample/cpu';
import { LDS16_ISA_TEXT } from '../../src/ownIsa/sample/texts';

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

console.log(`asm: ${checks} checks, ${failures ? `${failures} FAILURE(S)` : 'ok'}`);
process.exitCode = failures ? 1 : 0;
