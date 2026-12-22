// The sample own-ISA processor (v2.0 step B): LDS-16, a single-cycle 16-bit CPU whose instruction set is NOT RISC-V
// (isa.json beside this file), built from LDS's standard parts in code. One instruction per clock cycle.
//
// Harvard, word-addressed (every address holds 16 bits):
//   IMEM  4K instruction words, read at PC[11:0]
//   DMEM  32K data words at 0x0000-0x7FFF, asynchronous read
//   MMIO  0xFF00 TTY (write a character)  0xFF01 OUT (4 hex digits, read back)  0xFF02 EXIT (write: halt)
//         0xFF03 the 8 switches (any address with bit 15 set is MMIO; bits 1:0 pick the register)
// Registers r0..r7 (r0 is always 0, JAL writes the return address to r6). HALT or a write to EXIT stops the clocked
// parts until RESET, which clears the PC, the registers, OUT, EXIT and the halt.
//
// Instruction formats (bits 15:12 are the opcode):
//   0 ALU   rd rs rt fn   fn: 0 add 1 sub 2 and 3 or 4 xor 5 slt 6 sltu (7 gives 0)
//   1 ADDI  rd rs imm6    2 LW rd, imm6(rs)    3 SW rt, imm6(rs) (rt in bits 11:9)
//   4 LDI   rd, simm8     5 LUI rd, imm8 (imm8 << 8)    6 ORI rd, imm8 (rd | imm8)
//   7 BZ    rs, off9      8 BNZ rs, off9 (rs in bits 11:9; the target is PC + off9)
//   9 JMP   addr12        10 JAL addr12 (r6 = PC + 1)    11 JR rs (bits 8:6)    15 HALT    12-14 do nothing
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { configureArith, configureIo, configureMem, configureRam } from '../../utils/circuitEngine';
import { MEM_PAGE_SIZE } from '../../parts/shared/ram';
import { Sheet, type Pin } from '../../presets/rv32i/sheet';
import { LDS16_DMEM_ADDR_BITS, LDS16_IMEM_ADDR_BITS, LDS16_LABELS } from './memoryMap';

export { LDS16_LABELS, LDS16_IMEM_ADDR_BITS, LDS16_DMEM_ADDR_BITS, LDS16_MMIO } from './memoryMap';

/** Memory pages of words from address 0 */
export function pagesOfWords(words: readonly number[]): Record<string, number[]> {
  const pages: Record<string, number[]> = {};
  words.forEach((w, i) => {
    if (!w) return;
    const page = String(Math.floor(i / MEM_PAGE_SIZE));
    pages[page] ??= new Array<number>(MEM_PAGE_SIZE).fill(0);
    pages[page][i % MEM_PAGE_SIZE] = w >>> 0;
  });
  return pages;
}

export interface Lds16Circuit {
  components: CircuitComponentInstance[];
  wires: CircuitWire[];
}

/** The LDS-16 processor with `program` (instruction words from 0) in IMEM and `data` (words from 0) in DMEM */
export function lds16Circuit(program: readonly number[] = [], data: readonly number[] = []): Lds16Circuit {
  const s = new Sheet('o16');
  const arith = (type: 'adder' | 'subtractor' | 'comparator', state: Record<string, unknown> = {}, label = '') =>
    s.add(type, { label, configure: (c) => configureArith(c, { width: 16 }), state });
  const add16 = (a: Pin, b: Pin, label: string): Pin => {
    const p = arith('adder', {}, label);
    s.link(a, [p, 'a']);
    s.link(b, [p, 'b']);
    s.link(s.constant(0, 1, '0'), [p, 'cin']);
    return [p, 'out'];
  };
  const reg = (label: string, id: string, width: number) => s.add('register', { label, id, configure: (c) => configureMem(c, { width }) });

  // ---- clock, reset, halt
  s.col(0);
  const clk: Pin = [s.add('clock', { label: 'CLK', id: 'clk' }), 'out'];
  const rst: Pin = [s.add('pushbutton', { label: LDS16_LABELS.reset, id: 'reset' }), 'out'];
  const halted = reg(LDS16_LABELS.halted, 'halted', 1);
  const run = s.not([halted, 'q']);

  // ---- fetch
  s.col(1);
  const pc = reg(LDS16_LABELS.pc, 'pc', 16);
  const pcQ: Pin = [pc, 'q'];
  const [pcLow] = s.slice(pcQ, 16, [[0, LDS16_IMEM_ADDR_BITS - 1]], 'PC[11:0]');
  s.col(2);
  const imem = s.add('rom', {
    label: LDS16_LABELS.imem,
    id: 'imem',
    configure: (c) => configureRam(c, { addrWidth: LDS16_IMEM_ADDR_BITS, dataWidth: 16 }),
    state: { memPages: pagesOfWords(program) },
  });
  s.link(pcLow, [imem, 'a']);
  const instr: Pin = [imem, 'd'];

  // ---- decode
  s.col(3);
  const [fn, rt, rs, rd, op] = s.slice(instr, 16, [[0, 2], [3, 5], [6, 8], [9, 11], [12, 15]], 'fields');
  const [imm6] = s.slice(instr, 16, [[0, 5]], 'imm6');
  const [imm8] = s.slice(instr, 16, [[0, 7]], 'imm8');
  const [off9] = s.slice(instr, 16, [[0, 8]], 'off9');
  const [addr12] = s.slice(instr, 16, [[0, 11]], 'addr12');
  const [op2] = s.slice(instr, 16, [[12, 13]], 'op[1:0]');
  s.col(4);
  const o = s.decoder(op, 4, undefined, 'opcode');
  const regWrite = s.gate('or', [o[0], o[1], o[2], o[4], o[5], o[6], o[10]], 1, [], 'writes rd');
  const wb0 = s.gate('or', [o[2], o[10]]);
  const wb1 = s.gate('or', [o[4], o[5], o[6], o[10]]);
  const jump = s.gate('or', [o[9], o[10]]);

  // ---- registers: r0 = 0, R1..R7
  s.col(5);
  const wAddr = s.mux(o[10], 1, [rd, s.constant(6, 3)], 3, 'write register');
  const bAddr = s.mux(o[0], 1, [rd, rt], 3, 'read B');
  const wsel = s.decoder(wAddr, 3, s.gate('and', [regWrite, run]), 'write select');
  const q: Pin[] = [s.constant(0, 16, 'r0')];
  const wd: Pin[] = [];
  for (let i = 1; i < 8; i++) {
    s.col(6 + Math.floor((i - 1) / 4));
    const r = reg(LDS16_LABELS.regs[i - 1], `r${i}`, 16);
    wd.push([r, 'd']);
    s.link(clk, [r, 'clk']);
    s.link(rst, [r, 'clr']);
    s.link(wsel[i], [r, 'en']);
    q.push([r, 'q']);
  }
  s.col(8);
  const portA = s.mux(rs, 3, q, 16, 'read port A');
  const portB = s.mux(bAddr, 3, q, 16, 'read port B');

  // ---- execute
  s.col(9);
  const simm6 = s.extend(imm6, 6, 16, 'sign', 'imm6');
  const bOp = s.mux(o[0], 1, [simm6, portB], 16, 'ALU B');
  const aluFn = s.mux(o[0], 1, [s.constant(0, 3), fn], 3, 'ALU op');
  s.col(10);
  const addY = add16(portA, bOp, 'ADD');
  const sub = arith('subtractor', {}, 'SUB');
  s.link(portA, [sub, 'a']);
  s.link(bOp, [sub, 'b']);
  s.link(s.constant(0, 1, '0'), [sub, 'bin']);
  const slt = arith('comparator', { arithMode: 'signed' }, 'SLT');
  const sltu = arith('comparator', { arithMode: 'unsigned' }, 'SLTU');
  for (const c of [slt, sltu]) {
    s.link(portA, [c, 'a']);
    s.link(bOp, [c, 'b']);
  }
  s.col(11);
  const zero16 = s.constant(0, 16);
  const aluY = s.mux(
    aluFn,
    3,
    [
      addY,
      [sub, 'out'],
      s.gate('and', [portA, bOp], 16, [], 'AND'),
      s.gate('or', [portA, bOp], 16, [], 'OR'),
      s.gate('xor', [portA, bOp], 16, [], 'XOR'),
      s.extend([slt, 'lt'], 1, 16, 'zero'),
      s.extend([sltu, 'lt'], 1, 16, 'zero'),
      zero16,
    ],
    16,
    'ALU',
  );
  // LDI / LUI / ORI
  const ldi = s.extend(imm8, 8, 16, 'sign', 'LDI');
  const lui = s.concat([[s.constant(0, 8), 8], [imm8, 8]], 'LUI');
  const ori = s.gate('or', [portB, s.extend(imm8, 8, 16, 'zero')], 16, [], 'ORI');
  const k = s.mux(op2, 2, [ldi, lui, ori, undefined], 16, 'immediate result');

  // ---- memory and I/O
  s.col(12);
  const [ramAddr] = s.slice(aluY, 16, [[0, LDS16_DMEM_ADDR_BITS - 1]], 'RAM address');
  const [mmioReg, isMmio] = s.slice(aluY, 16, [[0, 1], [15, 15]], 'MMIO');
  const notMmio = s.not(isMmio);
  // loadedPages: RESET puts the initial data back, as after a load from the window
  const dataPages = data.length ? pagesOfWords(data) : null;
  const dmem = s.add('ram', {
    label: LDS16_LABELS.dmem,
    id: 'dmem',
    configure: (c) => configureRam(c, { addrWidth: LDS16_DMEM_ADDR_BITS, dataWidth: 16 }),
    state: { ramAsyncRead: true, ...(dataPages ? { memPages: dataPages, loadedPages: dataPages } : {}) },
  });
  s.link(ramAddr, [dmem, 'a']);
  s.link(portB, [dmem, 'din']);
  s.link(s.constant(1, 1, '1'), [dmem, 'oe']);
  s.link(s.gate('and', [o[3], notMmio, run]), [dmem, 'we']);
  s.link(clk, [dmem, 'clk']);
  const sel = s.decoder(mmioReg, 2, s.gate('and', [o[3], isMmio, run]), 'MMIO write');
  const out = reg(LDS16_LABELS.out, 'out', 16);
  const exit = reg(LDS16_LABELS.exit, 'exit', 16);
  for (const [r, en] of [[out, sel[1]], [exit, sel[2]]] as const) {
    s.link(portB, [r, 'd']);
    s.link(clk, [r, 'clk']);
    s.link(rst, [r, 'clr']);
    s.link(en, [r, 'en']);
  }
  const sw = s.add('switch', { label: 'SWITCHES', id: 'switches', width: 8 });
  const mmioRead = s.mux(mmioReg, 2, [s.constant(0, 16), [out, 'q'], [exit, 'q'], s.extend([sw, 'out'], 8, 16, 'zero')], 16, 'MMIO read');
  const loadData = s.mux(isMmio, 1, [[dmem, 'd'], mmioRead], 16, 'load data');
  s.col(13);
  const tty = s.add('tty', { label: LDS16_LABELS.tty, id: 'tty' });
  const [ch] = s.slice(portB, 16, [[0, 6]], 'char');
  s.link(ch, [tty, 'in']);
  s.link(clk, [tty, 'clk']);
  s.link(sel[0], [tty, 'we']);
  s.link(rst, [tty, 'clr']);
  const nibbles = s.slice([out, 'q'], 16, [[0, 3], [4, 7], [8, 11], [12, 15]], 'OUT digits');
  for (let i = 3; i >= 0; i--) {
    const d = s.add('hexDigit', { label: `OUT[${4 * i + 3}:${4 * i}]`, id: `hex${i}`, configure: (c) => configureIo(c, { dp: false }) });
    s.link(nibbles[i], [d, 'in']);
  }

  // ---- next PC
  s.col(2);
  const pc1 = add16(pcQ, s.constant(1, 16), 'PC + 1');
  const brTarget = add16(pcQ, s.extend(off9, 9, 16, 'sign'), 'PC + off9');
  const zeroCmp = arith('comparator', { arithMode: 'unsigned' }, 'B = 0');
  s.link(portB, [zeroCmp, 'a']);
  s.link(s.constant(0, 16), [zeroCmp, 'b']);
  const isZero: Pin = [zeroCmp, 'eq'];
  const taken = s.gate('or', [s.gate('and', [o[7], isZero]), s.gate('and', [o[8], s.not(isZero)])], 1, [], 'branch taken');
  const n1 = s.mux(taken, 1, [pc1, brTarget], 16);
  const n2 = s.mux(jump, 1, [n1, s.extend(addr12, 12, 16, 'zero')], 16);
  const next = s.mux(o[11], 1, [n2, portA], 16, 'next PC');
  s.link(next, [pc, 'd']);
  s.link(clk, [pc, 'clk']);
  s.link(rst, [pc, 'clr']);
  s.link(run, [pc, 'en']);

  // ---- halt: HALT or the EXIT write, while running
  s.col(0);
  s.link(s.constant(1, 1, '1'), [halted, 'd']);
  s.link(clk, [halted, 'clk']);
  s.link(rst, [halted, 'clr']);
  s.link(s.gate('and', [s.gate('or', [o[15], sel[2]]), run]), [halted, 'en']);

  // ---- write back
  s.col(9);
  const wbSel = s.concat([[wb0, 1], [wb1, 1]], 'write back select');
  const wb = s.mux(wbSel, 2, [aluY, loadData, k, pc1], 16, 'write back');
  for (const p of wd) s.link(wb, p);

  return { components: s.comps, wires: s.wires };
}
