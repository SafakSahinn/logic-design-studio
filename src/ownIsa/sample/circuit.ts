// The sample own-ISA processor (v2.0 step B): LDS-16, a single-cycle 16-bit CPU whose instruction set is NOT RISC-V
// (isa.json beside this file), built from LDS's standard parts in code. One instruction per clock cycle.
//
// Harvard, word-addressed (every address holds 16 bits):
//   IMEM  4K instruction words, read at PC[11:0]
//   DMEM  32K data words at 0x0000-0x7FFF, asynchronous read
//   MMIO  0xFF00 TTY (write a character)  0xFF01 OUT (4 hex digits, read back)  0xFF02 EXIT (write: halt)
//         0xFF03 the 8 switches  0xFF04 TIMER_PERIOD  0xFF05 TIMER_COUNT (read)  0xFF06 TIMER_CTRL  0xFF07 reads 0
//         (any address with bit 15 set is MMIO; bits 2:0 pick the register, so 0xFF08 is the TTY again)
// Registers r0..r7 (r0 is always 0, JAL writes the return address to r6). HALT or a write to EXIT stops the clocked
// parts until RESET, which clears the PC, the registers, OUT, EXIT, the halt, the machine registers and the timer.
//
// Interrupts and traps (6.x, docs/design/v6x-own-isa-os.md): machine registers EPC (return address), STATUS (bit 0
// IE interrupts enabled, bit 1 PIE: IE before the last interrupt or trap), CAUSE (1 timer, 2 trap, 3 illegal) and
// IVEC (the handler's address). A cycle that starts with IE = 1 and the timer's interrupt enabled and pending
// executes nothing ("executes" is 0: no register write, store or halt) and enters the handler instead: EPC = PC,
// PIE = IE, IE = 0, CAUSE = 1, PC = IVEC. The timer counts every running cycle; COUNT + 1 = PERIOD wraps it to 0 and
// sets pending, which stays until the handler writes 1 to TIMER_CTRL bit 1.
//
// Instruction formats (bits 15:12 are the opcode):
//   0 ALU   rd rs rt fn   fn: 0 add 1 sub 2 and 3 or 4 xor 5 slt 6 sltu (7 gives 0)
//   1 ADDI  rd rs imm6    2 LW rd, imm6(rs)    3 SW rt, imm6(rs) (rt in bits 11:9)
//   4 LDI   rd, simm8     5 LUI rd, imm8 (imm8 << 8)    6 ORI rd, imm8 (rd | imm8)
//   7 BZ    rs, off9      8 BNZ rs, off9 (rs in bits 11:9; the target is PC + off9)
//   9 JMP   addr12        10 JAL addr12 (r6 = PC + 1)    11 JR rs (bits 8:6)    15 HALT
//  12 SYS   fn: 0 eret (PC = EPC, IE = PIE)  1 ei  2 di  3 trap (EPC = PC + 1, CAUSE = 2, PC = IVEC)
//  13 MC    fn: 0 mfc rd, cN (rd = machine register N, N in bits 5:3)  1 mtc cN, rs (CAUSE is read only)
//           c0 EPC  c1 STATUS  c2 CAUSE  c3 IVEC  c4-c7 read 0
//  14, 12 fn 4-7, 13 fn 2-7: illegal. With IE = 1 the trap with CAUSE = 3 and EPC = PC, with IE = 0 a halt
import type { CircuitComponentInstance, CircuitWire } from '../../types/circuit';
import { configureArith, configureIo, configureMem, configureRam } from '../../utils/componentModel';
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
  // executes: running and no interrupt taken instead (its inputs are wired in the interrupt section below)
  const execGate = s.add('and', { label: 'executes', id: 'exec', state: { negated: [1] } });
  const exec: Pin = [execGate, 'out'];
  // an illegal instruction with IE = 0 halts (inputs wired below)
  const illegalHalt = s.add('and', { label: 'illegal halt', id: 'illegal_halt', state: { negated: [1] } });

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
  // mfc: opcode 13 fn 0 (inputs wired in the interrupt section)
  const mfcGate = s.add('and', { label: 'mfc', id: 'mfc' });
  const mfc: Pin = [mfcGate, 'out'];
  const regWrite = s.gate('or', [o[0], o[1], o[2], o[4], o[5], o[6], o[10], mfc], 1, [], 'writes rd');
  const wb0 = s.gate('or', [o[2], o[10]]);
  const wb1 = s.gate('or', [o[4], o[5], o[6], o[10]]);
  const jump = s.gate('or', [o[9], o[10]]);

  // ---- registers: r0 = 0, R1..R7
  s.col(5);
  const wAddr = s.mux(o[10], 1, [rd, s.constant(6, 3)], 3, 'write register');
  const bAddr = s.mux(o[0], 1, [rd, rt], 3, 'read B');
  const wsel = s.decoder(wAddr, 3, s.gate('and', [regWrite, exec]), 'write select');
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
  const [mmioReg, isMmio] = s.slice(aluY, 16, [[0, 2], [15, 15]], 'MMIO');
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
  s.link(s.gate('and', [o[3], notMmio, exec]), [dmem, 'we']);
  s.link(clk, [dmem, 'clk']);
  const sel = s.decoder(mmioReg, 3, s.gate('and', [o[3], isMmio, exec]), 'MMIO write');
  const out = reg(LDS16_LABELS.out, 'out', 16);
  const exit = reg(LDS16_LABELS.exit, 'exit', 16);
  for (const [r, en] of [[out, sel[1]], [exit, sel[2]]] as const) {
    s.link(portB, [r, 'd']);
    s.link(clk, [r, 'clk']);
    s.link(rst, [r, 'clr']);
    s.link(en, [r, 'en']);
  }
  const sw = s.add('switch', { label: 'SWITCHES', id: 'switches', width: 8 });
  // inputs 4 - 7 (the timer) are wired in the timer section
  const mmioRead = s.mux(mmioReg, 3, [s.constant(0, 16), [out, 'q'], [exit, 'q'], s.extend([sw, 'out'], 8, 16, 'zero')], 16, 'MMIO read');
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
  // the PC's d input comes after eret and the interrupt / trap entry (interrupt section)
  const next = s.mux(o[11], 1, [n2, portA], 16, 'jr');
  s.link(clk, [pc, 'clk']);
  s.link(rst, [pc, 'clr']);
  s.link(run, [pc, 'en']);

  // ---- halt: HALT or the EXIT write, while running
  s.col(0);
  s.link(s.constant(1, 1, '1'), [halted, 'd']);
  s.link(clk, [halted, 'clk']);
  s.link(rst, [halted, 'clr']);
  s.link(s.gate('and', [s.gate('or', [o[15], sel[2], [illegalHalt, 'out']]), exec]), [halted, 'en']);

  // ---- write back
  s.col(9);
  const wbSel = s.concat([[wb0, 1], [wb1, 1], [mfc, 1]], 'write back select');
  // input 4 (mfc) is wired in the interrupt section
  const wbMux = s.mux(wbSel, 3, [aluY, loadData, k, pc1], 16, 'write back');
  for (const p of wd) s.link(wbMux, p);

  const clocked = (r: CircuitComponentInstance, d: Pin, en: Pin) => {
    s.link(d, [r, 'd']);
    s.link(clk, [r, 'clk']);
    s.link(rst, [r, 'clr']);
    s.link(en, [r, 'en']);
  };

  // ---- the timer (MMIO 0xFF04 - 0xFF06): every register changes at the clock edge from the values before it
  // (columns 16 and up: the TTY in column 13 is wider than a column)
  s.col(16);
  const period = reg(LDS16_LABELS.timerPeriod, 'timer_period', 16);
  const count = reg(LDS16_LABELS.timerCount, 'timer_count', 16);
  const timerIe = reg(LDS16_LABELS.timerEnable, 'timer_ie', 1);
  const pending = reg(LDS16_LABELS.timerPending, 'timer_pending', 1);
  const periodQ: Pin = [period, 'q'];
  const count1 = add16([count, 'q'], s.constant(1, 16), 'COUNT + 1');
  const atPeriod = arith('comparator', { arithMode: 'unsigned' }, 'COUNT + 1 = PERIOD');
  s.link(count1, [atPeriod, 'a']);
  s.link(periodQ, [atPeriod, 'b']);
  const periodZero = arith('comparator', { arithMode: 'unsigned' }, 'PERIOD = 0');
  s.link(periodQ, [periodZero, 'a']);
  s.link(zero16, [periodZero, 'b']);
  const wrap = s.gate('and', [[atPeriod, 'eq'], [periodZero, 'eq']], 1, [1], 'wrap');
  const [ctrlIe, ctrlClear] = s.slice(portB, 16, [[0, 0], [1, 1]], 'CTRL bits');
  const clearPending = s.gate('and', [sel[6], ctrlClear], 1, [], 'clear pending');
  // PERIOD = the written value; COUNT = 0 on a PERIOD write, PERIOD = 0 or a wrap, else COUNT + 1
  clocked(period, portB, sel[4]);
  const restart = s.gate('or', [sel[4], [periodZero, 'eq'], wrap], 1, [], 'restart count');
  clocked(count, s.mux(restart, 1, [count1, zero16], 16, 'COUNT next'), run);
  // pending = 1 on a wrap, else 0 on a clear (a wrap wins); the interrupt enable = CTRL bit 0
  clocked(pending, wrap, s.gate('and', [run, s.gate('or', [wrap, clearPending])], 1, [], 'pending changes'));
  clocked(timerIe, ctrlIe, sel[6]);
  const ctrlRead = s.extend(s.concat([[[timerIe, 'q'], 1], [[pending, 'q'], 1]], 'CTRL'), 2, 16, 'zero');
  for (const [i, p] of [periodQ, [count, 'q'] as Pin, ctrlRead, zero16].entries()) s.link(p, [mmioRead[0], `in${i + 4}`]);

  // ---- interrupts and traps: decode of opcodes 12 - 14, the machine registers, the handler entry
  s.col(17);
  const f = s.decoder(fn, 3, undefined, 'fn');
  const eret = s.gate('and', [o[12], f[0]], 1, [], 'eret');
  const eiDi = s.gate('and', [o[12], s.gate('or', [f[0], f[1], f[2]])], 1, [], 'eret / ei / di');
  const trap = s.gate('and', [o[12], f[3]], 1, [], 'trap');
  s.link(o[13], [mfcGate, 'in0']);
  s.link(f[0], [mfcGate, 'in1']);
  const mtc = s.gate('and', [o[13], f[1]], 1, [], 'mtc');
  const illegal = s.gate(
    'or',
    [o[14], s.gate('and', [o[12], s.gate('or', [f[4], f[5], f[6], f[7]])]), s.gate('and', [o[13], s.gate('nor', [f[0], f[1]])])],
    1,
    [],
    'illegal',
  );
  s.col(18);
  const epc = reg(LDS16_LABELS.epc, 'epc', 16);
  const status = reg(LDS16_LABELS.status, 'status', 2);
  const cause = reg(LDS16_LABELS.cause, 'cause', 2);
  const ivec = reg(LDS16_LABELS.ivec, 'ivec', 16);
  const [ie, pie] = s.slice([status, 'q'], 2, [[0, 0], [1, 1]], 'IE, PIE');
  // take the timer interrupt: running, IE = 1, the timer's enable and pending; then nothing executes this cycle
  const take = s.gate('and', [run, ie, [timerIe, 'q'], [pending, 'q']], 1, [], 'take interrupt');
  s.link(run, [execGate, 'in0']);
  s.link(take, [execGate, 'in1']);
  s.link(illegal, [illegalHalt, 'in0']);
  s.link(ie, [illegalHalt, 'in1']);
  const trapX = s.gate('and', [trap, exec], 1, [], 'trap taken');
  const illegalTrap = s.gate('and', [illegal, ie, exec], 1, [], 'illegal trap');
  const enter = s.gate('or', [take, trapX, illegalTrap], 1, [], 'enter handler');
  const cw = s.decoder(rt, 3, s.gate('and', [mtc, exec]), 'mtc write');
  s.col(19);
  // EPC = PC (interrupt, illegal) or PC + 1 (trap) on entry, rs on mtc c0
  clocked(epc, s.mux(enter, 1, [portA, s.mux(trapX, 1, [pcQ, pc1], 16, 'EPC on entry')], 16, 'EPC next'), s.gate('or', [enter, cw[0]]));
  // STATUS: on entry PIE = IE, IE = 0; eret IE = PIE, ei IE = 1, di IE = 0 (PIE kept); mtc c1 rs[1:0]
  const ieSys = s.gate('or', [s.gate('and', [f[0], pie]), f[1]], 1, [], 'IE after eret / ei / di');
  const [rs2] = s.slice(portA, 16, [[0, 1]], 'rs[1:0]');
  const statusNext = s.mux(
    enter,
    1,
    [s.mux(o[13], 1, [s.concat([[ieSys, 1], [pie, 1]]), rs2], 2), s.concat([[s.constant(0, 1, '0'), 1], [ie, 1]], 'PIE = IE, IE = 0')],
    2,
    'STATUS next',
  );
  clocked(status, statusNext, s.gate('or', [enter, s.gate('and', [eiDi, exec]), cw[1]]));
  // CAUSE: 1 timer, 2 trap, 3 illegal; written on entry only
  clocked(cause, s.mux(take, 1, [s.mux(trap, 1, [s.constant(3, 2), s.constant(2, 2)], 2), s.constant(1, 2)], 2, 'CAUSE next'), enter);
  clocked(ivec, portA, cw[3]);
  s.col(20);
  const cregRead = s.mux(
    rt,
    3,
    [[epc, 'q'], s.extend([status, 'q'], 2, 16, 'zero'), s.extend([cause, 'q'], 2, 16, 'zero'), [ivec, 'q'], zero16, zero16, zero16, zero16],
    16,
    'mfc read',
  );
  s.link(cregRead, [wbMux[0], 'in4']);
  // next PC: eret EPC; interrupt / trap / illegal IVEC
  const afterEret = s.mux(eret, 1, [next, [epc, 'q']], 16, 'eret: EPC');
  s.link(s.mux(enter, 1, [afterEret, [ivec, 'q']], 16, 'next PC'), [pc, 'd']);

  return { components: s.comps, wires: s.wires };
}
