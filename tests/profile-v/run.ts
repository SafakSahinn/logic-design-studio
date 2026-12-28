// Profile V devices (src/soc/profileV, src/soc/uart16550, the PLIC of src/soc/rv32im/plic.ts): the PLIC's
// priorities, threshold, claim / complete and context routing (and its pre-phase-D behaviour), the 16550's
// registers, FIFO, interrupts and terminal session, the test finisher, the goldfish RTC, the device set, the DTS text and a DTB
// round trip, and a C program built for profile V (toolchain/rv32i's lds-v.ld and crt0-v.S, uart.c) on Rv32imCore over the device set:
// it prints through the 16550, takes UART RX interrupts through the PLIC and exits through the finisher.
// argv[2]: the repository root. Exits with code 1 on any failure; the C part prints SKIP when no clang is found.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BYTE_ACCESS, HALF_WORD_ACCESS, READ_TRANSACTION, SocBusError, SocTransaction, WORD_ACCESS, WRITE_TRANSACTION, type SocAccess } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf } from '../../src/soc/program';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { PLIC_DEFAULT_PRIORITY, PLIC_REGS, Rv32imPlic } from '../../src/soc/rv32im/plic';
import { divisorFor, UART16550_CLOCK_HZ, UART16550_DEFAULT_BAUD, UART_IER, UART_IIR, UART_LSR, UART_MCR, UART_MSR, Uart16550 } from '../../src/soc/uart16550/uart16550';
import { UartTerminalSession } from '../../src/soc/uart16550/terminal';
import { TestFinisher, type FinisherEvent } from '../../src/soc/profileV/finisher';
import { GOLDFISH_RTC_REG, GoldfishRtc } from '../../src/soc/profileV/goldfishRtc';
import { buildProfileV, PROFILE_V_RAM_BASE, PROFILE_V_TIMEBASE_HZ } from '../../src/soc/profileV/devices';
import { profileVDtb, profileVDts, profileVTree, type DtNode } from '../../src/soc/profileV/devicetree';
import { fdtCells, fdtFind, fdtPhandles, fdtRead, fdtStrings, fdtValueBytes, fdtWrite, type FdtNode } from '../../src/soc/profileV/fdt';
import { inboxType, resetInboxForTests, TERM_CLEAR } from '../../src/terminal/inbox';

const root = resolve(process.argv[2] ?? '.');
let failed = 0;
let passed = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    passed++;
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e instanceof Error ? (e.stack ?? e.message) : e).replace(/\n/g, '\n     ')}`);
  }
}
function eq<T>(got: T, want: T, what: string): void {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g !== w) throw new Error(`${what}: got ${g}, want ${w}`);
}

const hex = (n: number) => '0x' + (n >>> 0).toString(16);

// ---- bus helpers

function access(slave: { handle(t: SocTransaction): void }, type: number, address: number, data: number, size: SocAccess, hidden = false): SocTransaction {
  const t = new SocTransaction(type, address, data, size, 'test');
  t.hidden = hidden;
  slave.handle(t);
  return t;
}
const rd = (s: { handle(t: SocTransaction): void }, a: number, size: SocAccess = WORD_ACCESS) => {
  const t = access(s, READ_TRANSACTION, a, 0, size);
  if (t.hasError) throw new Error(`read ${hex(a)}: bus error ${t.error}`);
  return t.readData >>> 0;
};
const wr = (s: { handle(t: SocTransaction): void }, a: number, v: number, size: SocAccess = WORD_ACCESS) => {
  const t = access(s, WRITE_TRANSACTION, a, v, size);
  if (t.hasError) throw new Error(`write ${hex(a)}: bus error ${t.error}`);
};

// ---- PLIC

const PB = 0x0c000000;
const prio = (s: number) => PB + 4 * s;
const enable = (ctx: number, w = 0) => PB + PLIC_REGS.ENABLE + PLIC_REGS.ENABLE_STRIDE * ctx + 4 * w;
const threshold = (ctx: number) => PB + PLIC_REGS.CONTEXT + PLIC_REGS.CONTEXT_STRIDE * ctx;
const claimReg = (ctx: number) => threshold(ctx) + PLIC_REGS.CLAIM;

function plic(sources = 32): Rv32imPlic {
  const p = new Rv32imPlic('plic', () => 'plic');
  p.configure(PB, sources);
  return p;
}

check('PLIC: reset priorities, register arrays, unmapped offsets', () => {
  const p = plic(8);
  eq(rd(p, prio(1)), PLIC_DEFAULT_PRIORITY, 'priority 1 at reset');
  eq(rd(p, prio(0)), 0, 'source 0 priority');
  eq(rd(p, prio(9)), 0, 'priority past the sources');
  wr(p, prio(9), 5); // ignored
  eq(rd(p, prio(9)), 0, 'priority past the sources after a write');
  wr(p, prio(3), 0xff);
  eq(rd(p, prio(3)), 7, 'priority is 3 bits');
  wr(p, enable(0), 0xffffffff);
  eq(rd(p, enable(0)), 0x1fe, 'enable keeps sources 1..8');
  eq(rd(p, enable(0, 5)), 0, 'enable word 5');
  eq(rd(p, PB + PLIC_REGS.PENDING + 0x7c), 0, 'last pending word');
  eq(access(p, WRITE_TRANSACTION, PB + PLIC_REGS.PENDING, 1, WORD_ACCESS).error, SocBusError.readOnlyAccess, 'pending write');
  eq(access(p, READ_TRANSACTION, PB + 0x3000, 0, WORD_ACCESS).error, SocBusError.misalignedAddress, 'unmapped 0x3000');
  eq(access(p, READ_TRANSACTION, threshold(2), 0, WORD_ACCESS).error, SocBusError.misalignedAddress, 'context 2');
  eq(access(p, READ_TRANSACTION, threshold(0) + 8, 0, WORD_ACCESS).error, SocBusError.misalignedAddress, 'context reg +8');
  eq(access(p, READ_TRANSACTION, prio(1), 0, BYTE_ACCESS).error, SocBusError.accessTypeNotSupported, 'byte access');
  eq(access(p, READ_TRANSACTION, prio(1) + 2, 0, WORD_ACCESS).error, SocBusError.misalignedAddress, 'unaligned word');
});

check('PLIC: claim picks the highest priority above the threshold, lowest id among equals', () => {
  const p = plic();
  wr(p, prio(2), 2);
  wr(p, prio(5), 6);
  wr(p, prio(7), 6);
  wr(p, prio(9), 1);
  wr(p, enable(0), (1 << 2) | (1 << 5) | (1 << 7) | (1 << 9));
  for (const s of [2, 5, 7, 9]) p.setSource(s, true);
  eq(rd(p, PB + PLIC_REGS.PENDING), (1 << 2) | (1 << 5) | (1 << 7) | (1 << 9), 'pending');
  eq(p.meip, true, 'MEIP');
  wr(p, threshold(0), 6);
  eq(p.meip, false, 'MEIP with threshold 6');
  eq(rd(p, claimReg(0)), 0, 'claim with nothing above the threshold');
  wr(p, threshold(0), 1);
  eq(rd(p, claimReg(0)), 5, 'first claim');
  eq(rd(p, claimReg(0)), 7, 'second claim');
  eq(rd(p, claimReg(0)), 2, 'third claim');
  eq(p.meip, false, 'priority 1 source at threshold 1');
  eq(rd(p, claimReg(0)), 0, 'nothing left above the threshold');
  eq(rd(p, PB + PLIC_REGS.PENDING), 1 << 9, 'in-flight sources are not pending');
  // the lines are still high: completion makes them pending again
  wr(p, claimReg(0), 5);
  eq(p.isPending(5), true, 'pending again after complete while high');
  p.setSource(7, false);
  wr(p, claimReg(0), 7);
  eq(p.isPending(7), false, 'not pending after complete with the line low');
  // priority 0 never interrupts
  wr(p, threshold(0), 0);
  wr(p, prio(9), 0);
  wr(p, prio(5), 0);
  eq(rd(p, claimReg(0)), 0, 'priority 0 sources are never claimed');
});

check('PLIC: contexts route to MEIP and SEIP independently', () => {
  const p = plic();
  let outputs: [boolean, boolean][] = [];
  p.onOutputs = (m, s) => outputs.push([m, s]);
  wr(p, enable(1), 1 << 10);
  p.setSource(10, true);
  eq([p.meip, p.seip], [false, true], 'S context only');
  eq(outputs, [[false, true]], 'onOutputs');
  wr(p, enable(0), 1 << 3);
  p.setSource(3, true);
  eq([p.meip, p.seip], [true, true], 'both');
  eq(rd(p, claimReg(1)), 10, 'S claims 10');
  eq(rd(p, claimReg(0)), 3, 'M claims 3');
  eq([p.meip, p.seip], [false, false], 'none after the claims');
  // complete from a context the source is not enabled for is ignored
  wr(p, claimReg(0), 10);
  eq(p.isPending(10), false, 'complete of 10 by M ignored');
  wr(p, claimReg(1), 10);
  eq(p.seip, true, 'S again after its complete (line still high)');
  wr(p, threshold(1), 1);
  eq(p.seip, false, 'S threshold 1 masks priority 1');
  eq(rd(p, threshold(1)), 1, 'threshold reads back');
  outputs = [];
  p.reset();
  eq(outputs, [], 'no change after reset when nothing was pending');
  // a hidden read of claim does not claim
  wr(p, enable(0), 1 << 4);
  p.setSource(4, true);
  eq(access(p, READ_TRANSACTION, claimReg(0), 0, WORD_ACCESS, true).readData, 4, 'peek');
  eq(p.isPending(4), true, 'still pending after the peek');
});

check('PLIC: a pre-phase-D program (context 0, no priorities) behaves as before', () => {
  // the RV32IM part: IRQ pins sampled by updateIrqs, sources enabled, threshold 0, claim lowest id first
  const p = plic(4);
  wr(p, enable(0), 0x1e);
  p.updateIrqs([false, true, true, false]); // sources 2 and 3
  eq(p.interruptPending, true, 'MEIP');
  wr(p, threshold(0), 1);
  eq(p.interruptPending, false, 'non-zero threshold masks all');
  eq(rd(p, claimReg(0)), 0, 'claim while masked');
  wr(p, threshold(0), 0);
  eq(rd(p, claimReg(0)), 2, 'lowest id first');
  eq(rd(p, claimReg(0)), 3, 'then the next');
  p.updateIrqs([false, false, false, false]);
  wr(p, claimReg(0), 2);
  wr(p, claimReg(0), 3);
  eq(p.interruptPending, false, 'quiet after the lines dropped');
  // source 32 (the top bit of the second word)
  const q = plic(32);
  wr(q, enable(0, 1), 1);
  q.setSource(32, true);
  eq(rd(q, PB + PLIC_REGS.PENDING + 4), 1, 'source 32 pending');
  eq(rd(q, claimReg(0)), 32, 'source 32 claimed');
});

// ---- 16550

const UB = 0x10000000;
/** A UART on its own clock (advance()), its host keeping what arrives and sending `send` one byte at a time */
function uart(regShift: 0 | 2 = 0, send: number[] = []): { u: Uart16550; out: number[]; irqs: boolean[]; send: number[] } {
  const u = new Uart16550('uart', () => 'uart', { base: UB, regShift });
  const out: number[] = [];
  const irqs: boolean[] = [];
  u.host = { transmit: (b) => out.push(b), rxReady: () => send.length > 0, rxTake: () => send.shift() ?? -1 };
  u.onIrq = (l) => irqs.push(l);
  return { u, out, irqs, send };
}
const ur = (u: Uart16550, reg: number, shift = 0) => rd(u, UB + (reg << shift), BYTE_ACCESS);
const uw = (u: Uart16550, reg: number, v: number, shift = 0) => wr(u, UB + (reg << shift), v, BYTE_ACCESS);
/** 8N1 at the divisor `d` (2: 115200 baud from 3.6864 MHz) */
function line(u: Uart16550, d = 2, lcr = 0x03): void {
  uw(u, 3, 0x80 | lcr);
  uw(u, 0, d & 0xff);
  uw(u, 1, d >> 8);
  uw(u, 3, lcr);
}
const near = (got: number, want: number, what: string) => {
  if (Math.abs(got - want) > 1e-9 * Math.max(1, Math.abs(want))) throw new Error(`${what}: got ${got}, want ${want}`);
};

check('16550: reset values, DLAB and divisor latches, scratch, LCR / MCR', () => {
  const { u } = uart();
  eq(ur(u, 2), UART_IIR.NONE, 'IIR at reset');
  eq(ur(u, 5), UART_LSR.THRE | UART_LSR.TEMT, 'LSR at reset');
  eq(ur(u, 6), UART_MSR.CTS | UART_MSR.DSR | UART_MSR.DCD, 'MSR at reset');
  eq(ur(u, 3), 0, 'LCR at reset: 5 data bits, 1 stop bit, no parity (the data sheet)');
  eq(u.divisor, divisorFor(UART16550_CLOCK_HZ, UART16550_DEFAULT_BAUD), 'divisor after power-on: the current-speed');
  eq(u.divisor, 2, '3.6864 MHz / (16 * 115200) = 2');
  uw(u, 3, 0x83);
  uw(u, 0, 0x0c);
  uw(u, 1, 0x01);
  eq([ur(u, 0), ur(u, 1)], [0x0c, 0x01], 'DLL / DLM');
  eq(u.divisor, 0x10c, 'divisor');
  uw(u, 3, 0x03);
  eq(ur(u, 1), 0, 'IER behind the latch');
  eq(ur(u, 3), 0x03, 'LCR');
  uw(u, 7, 0xa5);
  eq(ur(u, 7), 0xa5, 'SCR');
  uw(u, 4, 0xff);
  eq(ur(u, 4), 0x1f, 'MCR keeps 5 bits');
  eq(access(u, READ_TRANSACTION, UB, 0, WORD_ACCESS).error, SocBusError.accessTypeNotSupported, 'word access with reg-shift 0');
  eq(access(u, READ_TRANSACTION, UB + 8, 0, BYTE_ACCESS).error, SocBusError.registerDoesNotExist, 'offset 8');
});

check('16550: the frame and the baud rate set the character time (LCR, divisor latch, clock)', () => {
  const { u } = uart();
  for (const [lcr, bits] of [
    [0x00, 7], // 5N1
    [0x03, 10], // 8N1
    [0x07, 11], // 8N2
    [0x0b, 11], // 8E1 (parity)
    [0x04, 7.5], // 5 data bits, 1.5 stop bits
    [0x1e, 11], // 7 data bits, even parity, 2 stop bits
  ] as const) {
    uw(u, 3, lcr);
    eq(u.frameBits, bits, `LCR ${hex(lcr)}: bits per character`);
  }
  line(u, 2);
  near(u.baud, 115200, 'divisor 2: 115200 baud');
  near(u.characterTime, 10 / 115200, '8N1 at 115200: 86.8 us');
  line(u, 24);
  near(u.baud, 9600, 'divisor 24: 9600 baud');
  line(u, 0);
  near(u.baud, UART16550_CLOCK_HZ / 16 / 65536, 'divisor 0 counts 65536');
  const slow = new Uart16550('u2', () => 'u2', { clockHz: 1843200 });
  eq(slow.divisor, 1, '1.8432 MHz: divisor 1 for 115200');
});

check('16550: transmit takes character time (THR -> shift register -> line), THRE / TEMT, holding register overwrite', () => {
  const { u, out } = uart();
  line(u);
  const ct = u.characterTime;
  uw(u, 0, 0x48); // H: straight into the idle shift register
  eq(ur(u, 5) & (UART_LSR.THRE | UART_LSR.TEMT), UART_LSR.THRE, 'H shifting: THR empty, transmitter not');
  uw(u, 0, 0x69); // i: waits in THR
  eq(ur(u, 5) & (UART_LSR.THRE | UART_LSR.TEMT), 0, 'i in THR: THRE clear');
  eq(u.txPending, 2, 'two bytes held');
  u.advance(ct * 0.99);
  eq(out, [], 'nothing out before the stop bit');
  u.advance(ct * 0.02);
  eq(String.fromCharCode(...out), 'H', 'H out after one character time');
  eq(ur(u, 5) & (UART_LSR.THRE | UART_LSR.TEMT), UART_LSR.THRE, 'i moved to the shift register');
  u.advance(ct);
  eq(String.fromCharCode(...out), 'Hi', 'i out one character later');
  eq(ur(u, 5) & (UART_LSR.THRE | UART_LSR.TEMT), UART_LSR.THRE | UART_LSR.TEMT, 'TEMT: all sent');
  // without FIFOs a write into a full THR overwrites the waiting byte
  uw(u, 0, 0x31);
  uw(u, 0, 0x32);
  uw(u, 0, 0x33);
  u.advance(3 * ct);
  eq(String.fromCharCode(...out.slice(2)), '13', 'THR overwritten: 2 lost');
  eq(u.transmitted, 4, 'bytes on the line');
});

check('16550: a polled print takes its bytes x character time of the machine\'s clock', () => {
  let now = 0;
  const u = new Uart16550('uart', () => 'uart', { base: UB, now: () => now });
  const out: number[] = [];
  u.host = { transmit: (b) => out.push(b) };
  line(u);
  const msg = [...'hello, world\n'].map((c) => c.charCodeAt(0));
  const step = 1e-6; // a poll every microsecond
  for (const b of msg) {
    while (!(ur(u, 5) & UART_LSR.THRE)) now += step;
    uw(u, 0, b);
  }
  while (!(ur(u, 5) & UART_LSR.TEMT)) now += step;
  eq(String.fromCharCode(...out), 'hello, world\n', 'text');
  const want = msg.length * u.characterTime;
  if (now < want - 1e-9 || now > want + 2 * step) throw new Error(`took ${now} s, want ${want} s`);
});

check('16550: transmit FIFO of 16 (FCR), a full FIFO drops the write, FCR clears it', () => {
  const { u, out } = uart();
  line(u);
  uw(u, 2, 0x01);
  const ct = u.characterTime;
  for (let i = 0; i < 20; i++) uw(u, 0, 0x40 + i);
  eq(u.txPending, 17, 'one shifting, 16 in the FIFO, 3 dropped');
  u.advance(17 * ct + 1e-9);
  eq(out, [...Array(17).keys()].map((i) => 0x40 + i), 'the first 17 bytes, in order');
  for (let i = 0; i < 5; i++) uw(u, 0, 0x61 + i);
  uw(u, 2, 0x05); // clear the TX FIFO: the shift register's byte still goes out
  u.advance(5 * ct);
  eq(String.fromCharCode(...out.slice(17)), 'a', 'only the byte already shifting');
});

check('16550: 7 data bits keep the low 7 bits both ways', () => {
  const { u, out, send } = uart();
  line(u, 2, 0x02);
  eq(u.frameBits, 9, '7N1: 9 bits');
  uw(u, 0, 0xff);
  u.advance(u.characterTime);
  eq(out, [0x7f], 'sent 0x7f');
  send.push(0xe1);
  u.sync();
  u.advance(u.characterTime);
  eq(ur(u, 0), 0x61, 'received 0x61');
});

check('16550: typed bytes arrive one character time each; without FIFOs a slow reader overruns RBR', () => {
  const { u, send } = uart(0, [0x61, 0x62, 0x63]);
  line(u);
  const ct = u.characterTime;
  u.sync();
  eq(ur(u, 5) & UART_LSR.DR, 0, 'nothing yet: a is on the line');
  u.advance(ct);
  eq(ur(u, 5) & UART_LSR.DR, UART_LSR.DR, 'a in after one character time');
  eq(access(u, READ_TRANSACTION, UB, 0, BYTE_ACCESS, true).readData, 0x61, 'hidden RBR peek');
  eq(ur(u, 0), 0x61, 'RBR a');
  u.advance(2 * ct); // b and c come in; nobody read b
  const lsr = ur(u, 5);
  eq(lsr & (UART_LSR.DR | UART_LSR.OE), UART_LSR.DR | UART_LSR.OE, 'OE: c overran b');
  eq(ur(u, 5) & UART_LSR.OE, 0, 'OE cleared by the LSR read');
  eq(ur(u, 0), 0x63, 'RBR holds c (it overwrote b)');
  eq(send.length, 0, 'the host sent everything');
  eq(u.receive(0x41), true, 'receive(): a byte complete now');
  eq(u.receive(0x42), false, 'a second one overruns');
});

check('16550: receive FIFO of 16, trigger levels, overrun keeps the FIFO, character timeout of 4 characters', () => {
  const { u, irqs } = uart();
  line(u);
  const ct = u.characterTime;
  uw(u, 2, 0x81); // FIFO on, trigger 8
  eq(ur(u, 2) & 0xc0, 0xc0, 'IIR FIFO bits');
  uw(u, 1, UART_IER.RDI | UART_IER.RLSI);
  for (let i = 0; i < 16; i++) if (!u.receive(i)) throw new Error(`byte ${i} lost`);
  eq(u.receive(99), false, '17th byte overruns');
  eq(ur(u, 2) & 0x0f, UART_IIR.RLSI, 'line status interrupt first');
  ur(u, 5);
  eq(ur(u, 2) & 0x0f, UART_IIR.RDI, 'RX data at trigger');
  const got: number[] = [];
  while (ur(u, 5) & UART_LSR.DR) got.push(ur(u, 0));
  eq(got, [...Array(16).keys()], 'FIFO order, the 17th lost');
  eq(ur(u, 2) & 0x0f, UART_IIR.NONE, 'quiet when empty');
  // below the trigger: only after 4 character times without a byte in or out
  u.receive(1);
  u.receive(2);
  eq(ur(u, 2) & 0x0f, UART_IIR.NONE, 'below trigger, no timeout yet');
  near(u.nextEvent()!, u.time + 4 * ct, 'nextEvent: the timeout');
  u.advance(3.9 * ct);
  eq(u.irq, false, '3.9 character times');
  u.advance(0.2 * ct);
  eq(ur(u, 2) & 0x0f, UART_IIR.TIMEOUT, 'character timeout');
  ur(u, 0);
  eq(u.irq, false, 'an RBR read restarts the timeout');
  u.advance(4 * ct);
  eq(ur(u, 2) & 0x0f, UART_IIR.TIMEOUT, 'and it comes again for the byte left');
  uw(u, 2, 0x83); // clear RX
  eq(ur(u, 5) & UART_LSR.DR, 0, 'FCR clears the RX FIFO');
  eq(irqs.length > 0 && irqs[irqs.length - 1] === false, true, 'irq line low at the end');
  // trigger 14 / 4 / 1
  uw(u, 2, 0xc1);
  for (let i = 0; i < 13; i++) u.receive(i);
  eq(u.irq, false, '13 below trigger 14');
  u.receive(13);
  eq(u.irq, true, '14 reaches trigger 14');
});

check('16550: THRE interrupt on enable, when the holding register empties, cleared by IIR read / THR write', () => {
  const { u, out, irqs } = uart();
  line(u);
  const ct = u.characterTime;
  uw(u, 1, UART_IER.THRI);
  eq(ur(u, 2) & 0x0f, UART_IIR.THRI, 'THRE on enable');
  eq(ur(u, 2) & 0x0f, UART_IIR.NONE, 'cleared by the IIR read');
  uw(u, 0, 0x55);
  eq(u.irq, true, 'THRE again: the byte moved to the idle shift register at once');
  uw(u, 0, 0x56);
  eq(u.irq, false, 'cleared by the THR write; THR full');
  near(u.nextEvent()!, u.time + ct, 'nextEvent: THR empties when 0x55 is out');
  u.advance(ct);
  eq(out, [0x55], 'sent');
  eq(u.irq, true, 'THRE when 0x56 went to the shift register');
  uw(u, 1, 0);
  eq(u.irq, false, 'disabled');
  eq(irqs, [true, false, true, false, true, false], 'irq edges');
  // with FIFOs: the interrupt when the FIFO empties (the last byte into the shift register)
  uw(u, 2, 0x01);
  u.advance(ct);
  for (let i = 0; i < 5; i++) uw(u, 0, 0x30 + i);
  uw(u, 1, UART_IER.THRI);
  eq(u.irq, false, 'FIFO not empty');
  near(u.nextEvent()!, u.time + 4 * ct, 'nextEvent: the FIFO empties after 4 characters');
  u.advance(4 * ct - 1e-9);
  eq(u.irq, false, 'not yet');
  u.advance(2e-9);
  eq(u.irq, true, 'FIFO empty');
  // RX data outranks THRE
  uw(u, 1, UART_IER.THRI | UART_IER.RDI);
  u.receive(7);
  eq(ur(u, 2) & 0x0f, UART_IIR.RDI, 'RX first');
  ur(u, 0);
  eq(ur(u, 2) & 0x0f, UART_IIR.THRI, 'then THRE');
});

check('16550: loopback (TX into RX after a character time, the line cut off) and modem status interrupt', () => {
  const { u, out, send } = uart();
  line(u);
  uw(u, 1, UART_IER.MSI);
  uw(u, 4, UART_MCR.LOOP);
  eq(u.irq, true, 'modem status change on entering loopback');
  const msr = ur(u, 6);
  eq(msr & 0xf0, 0, 'loopback MSR follows MCR (all off)');
  eq(msr & (UART_MSR.DCTS | UART_MSR.DDSR | UART_MSR.DDCD), UART_MSR.DCTS | UART_MSR.DDSR | UART_MSR.DDCD, 'deltas');
  eq(u.irq, false, 'cleared by the MSR read');
  uw(u, 4, UART_MCR.LOOP | UART_MCR.RTS | UART_MCR.OUT2);
  eq(ur(u, 6) & 0xf0, UART_MSR.CTS | UART_MSR.DCD, 'RTS -> CTS, OUT2 -> DCD');
  uw(u, 0, 0x5a);
  eq(ur(u, 5) & UART_LSR.DR, 0, 'not back yet');
  send.push(0x41);
  u.advance(u.characterTime);
  eq(out, [], 'loopback sends nothing out');
  eq(ur(u, 0), 0x5a, 'loopback receives it after one character time');
  eq(ur(u, 5) & UART_LSR.DR, 0, 'the host\'s byte did not reach the receiver');
  eq(u.receive(1), false, 'the line is disconnected in loopback');
});

check('16550: a clock that goes back keeps the line\'s pace', () => {
  let now = 5;
  const u = new Uart16550('uart', () => 'uart', { base: UB, now: () => now });
  const out: number[] = [];
  u.host = { transmit: (b) => out.push(b) };
  line(u);
  uw(u, 0, 0x41);
  now = 0; // a program wrote MTIME
  u.sync();
  eq(out, [], 'still shifting');
  now = u.characterTime;
  u.sync();
  eq(out, [0x41], 'out one character after the write');
});

check('16550: a real-time clock that ran on without the core brings one typed byte per sync, not the whole gap', () => {
  const ct = 10 / 115200;
  const typed = () => Array.from('grep MemTotal /proc/meminfo\r', (ch) => ch.charCodeAt(0));
  // unpaced (the instruction timebase: the core ran all that time): a 30-character gap fills the FIFO and overruns
  const a = uart(0, typed());
  line(a.u);
  uw(a.u, 2, 0x01);
  a.u.advance(30 * ct);
  eq(ur(a.u, 5) & UART_LSR.OE, UART_LSR.OE, 'unpaced: the gap overruns');
  // paced by sync: the same gap brings one byte; then each sync a character time apart brings the next, none lost
  const b = uart(0, typed());
  b.u.hostPacedBySync = true;
  line(b.u);
  uw(b.u, 2, 0x01);
  b.u.advance(ct * 1.01);
  b.u.advance(30 * ct);
  eq(ur(b.u, 5) & (UART_LSR.OE | UART_LSR.DR), UART_LSR.DR, 'paced: no overrun, a byte ready');
  let got = '';
  while (ur(b.u, 5) & UART_LSR.DR) got += String.fromCharCode(ur(b.u, 0));
  for (let i = 0; i < 40; i++) {
    b.u.advance(ct * 1.01);
    while (ur(b.u, 5) & UART_LSR.DR) got += String.fromCharCode(ur(b.u, 0));
  }
  eq(got, 'grep MemTotal /proc/meminfo\r', 'paced: the whole line, in order');
});

check('16550: reg-shift 2 with word accesses', () => {
  const { u } = uart(2);
  wr(u, UB + (7 << 2), 0x1234ab, WORD_ACCESS);
  eq(rd(u, UB + (7 << 2), WORD_ACCESS), 0xab, 'SCR word');
  eq(rd(u, UB + (7 << 2), BYTE_ACCESS), 0xab, 'SCR byte');
  eq(rd(u, UB + (5 << 2), HALF_WORD_ACCESS), UART_LSR.THRE | UART_LSR.TEMT, 'LSR half');
  eq(access(u, READ_TRANSACTION, UB + 1, 0, BYTE_ACCESS).error, SocBusError.misalignedAddress, 'between registers');
});

check('16550: terminal session (inbox on the RX line at the baud rate, TX to the screen, clear)', () => {
  resetInboxForTests();
  const { u } = uart();
  const s = new UartTerminalSession('uart-test', { cols: 20, rows: 4 });
  s.attach(u);
  line(u);
  uw(u, 2, 0x01);
  const ct = u.characterTime;
  for (const c of 'ok\n') uw(u, 0, c.charCodeAt(0));
  eq(s.text(false).trim(), '', 'nothing on the screen before the characters are out');
  u.advance(3 * ct);
  eq(s.text(false).split('\n')[0].trimEnd(), 'ok', 'screen');
  inboxType('uart-test', [...Array(20).keys()].map((i) => 0x61 + i));
  u.sync();
  u.advance(5 * ct);
  eq(u.rxCount, 5, 'five characters in after five character times');
  u.advance(15 * ct);
  eq(u.rxCount, 16, 'FIFO full');
  eq(ur(u, 5) & UART_LSR.OE, UART_LSR.OE, 'typing ahead of a program that does not read overruns the FIFO');
  const got: number[] = [];
  while (ur(u, 5) & UART_LSR.DR) got.push(ur(u, 0));
  eq(got, [...Array(16).keys()].map((i) => 0x61 + i), 'the first 16 bytes; the last 4 were lost');
  inboxType('uart-test', [TERM_CLEAR]);
  u.sync();
  eq(s.text(true).trim(), '', 'cleared screen');
  const st = s.state;
  const t = new UartTerminalSession('uart-test');
  t.restore(st);
  eq(t.rxReady(), false, 'a restored cursor does not take old bytes again');
});

// ---- finisher

check('finisher: pass, fail with code, reset, other values', () => {
  const f = new TestFinisher('t', () => 't');
  const ev: FinisherEvent[] = [];
  f.onFinish = (e) => ev.push(e);
  wr(f, 0x100000, 0x1234);
  wr(f, 0x100000, 0x5555);
  wr(f, 0x100000, (42 << 16) | 0x3333);
  wr(f, 0x100000, 0x7777);
  wr(f, 0x100004, 0x5555);
  eq(ev, [{ kind: 'pass', code: 0 }, { kind: 'fail', code: 42 }, { kind: 'reset', code: 0 }], 'events');
  eq(rd(f, 0x100000), 0, 'reads 0');
  eq(access(f, WRITE_TRANSACTION, 0x100000, 0x5555, BYTE_ACCESS).error, SocBusError.accessTypeNotSupported, 'byte write');
});

// ---- goldfish RTC

check('goldfish RTC: the host clock in ns, the high word latched, time writes, the alarm interrupt', () => {
  const B = 0x101000;
  const R = GOLDFISH_RTC_REG;
  const rtc = new GoldfishRtc('rtc', () => 'rtc', B);
  let host = Date.UTC(2026, 11, 27, 12, 0, 0);
  rtc.now = () => host;
  const lines: boolean[] = [];
  rtc.onIrq = (l) => lines.push(l);
  const time = () => {
    const lo = rd(rtc, B + R.TIME_LOW);
    return BigInt(rd(rtc, B + R.TIME_HIGH)) * 2n ** 32n + BigInt(lo);
  };
  eq(String(time()), String(BigInt(host) * 1000000n), 'TIME = the host clock in ns');
  // TIME_HIGH is the value latched by the TIME_LOW read, not the time now; a hidden read latches nothing
  rd(rtc, B + R.TIME_LOW);
  const hi = rd(rtc, B + R.TIME_HIGH);
  host += 8590; // more than 2^32 ns: the high word moves on
  eq(rd(rtc, B + R.TIME_HIGH), hi, 'latched high word');
  access(rtc, READ_TRANSACTION, B + R.TIME_LOW, 0, WORD_ACCESS, true);
  eq(rd(rtc, B + R.TIME_HIGH), hi, 'a hidden read does not latch');
  eq(access(rtc, READ_TRANSACTION, B, 0, BYTE_ACCESS).error, SocBusError.accessTypeNotSupported, 'byte read');
  // a time write (HIGH, then LOW, as rtc-goldfish does) keeps an offset that the host clock moves on from
  const set = 1_000_000_000n * 86400n * 365n; // 1971
  wr(rtc, B + R.TIME_HIGH, Number(set >> 32n));
  wr(rtc, B + R.TIME_LOW, Number(set & 0xffffffffn));
  eq(String(time()), String(set), 'time written');
  host += 1000;
  eq(String(time()), String(set + 1_000_000_000n), 'and it runs on');
  rtc.reset();
  eq(String(time()), String(BigInt(host) * 1000000n), 'reset: back to the host clock');
  // the alarm: armed by ALARM_LOW, fires at its time (poll), its interrupt reaches the line when enabled
  const at = BigInt(host) * 1000000n + 5_000_000_000n;
  wr(rtc, B + R.ALARM_HIGH, Number(at >> 32n));
  wr(rtc, B + R.ALARM_LOW, Number(at & 0xffffffffn));
  wr(rtc, B + R.IRQ_ENABLED, 1);
  eq([rd(rtc, B + R.ALARM_STATUS), rtc.irqLevel], [1, false], 'armed, not yet');
  host += 4000;
  rtc.poll();
  eq(rtc.irqLevel, false, '1 s before');
  host += 1000;
  rtc.poll();
  eq([rd(rtc, B + R.ALARM_STATUS), rtc.irqLevel, lines], [0, true, [true]], 'fired: disarmed, the line up');
  wr(rtc, B + R.CLEAR_INTERRUPT, 1);
  eq([rtc.irqLevel, lines], [false, [true, false]], 'CLEAR_INTERRUPT drops the line');
  // an alarm in the past fires at once; disabled, it stays pending until IRQ_ENABLED; CLEAR_ALARM disarms
  wr(rtc, B + R.IRQ_ENABLED, 0);
  wr(rtc, B + R.ALARM_LOW, 0);
  eq([rd(rtc, B + R.ALARM_STATUS), rtc.irqLevel], [0, false], 'past alarm fired, interrupt masked');
  wr(rtc, B + R.IRQ_ENABLED, 1);
  eq(rtc.irqLevel, true, 'enabled: the pending interrupt shows');
  wr(rtc, B + R.CLEAR_INTERRUPT, 1);
  wr(rtc, B + R.ALARM_HIGH, 0xffffffff);
  wr(rtc, B + R.ALARM_LOW, 0);
  wr(rtc, B + R.CLEAR_ALARM, 1);
  eq(rd(rtc, B + R.ALARM_STATUS), 0, 'CLEAR_ALARM disarms');
});

check('goldfish RTC in the device set: its alarm on PLIC source 11', () => {
  const v = buildProfileV('v', { ramBytes: 1 << 20 });
  const p = Object.assign(v, { handle: (t: SocTransaction) => v.transact(t) });
  v.rtc.now = () => 1000;
  wr(p, enable(0), 1 << 11);
  wr(p, 0x0c000000 + 4 * 11, 1);
  wr(p, 0x101000 + GOLDFISH_RTC_REG.IRQ_ENABLED, 1);
  wr(p, 0x101000 + GOLDFISH_RTC_REG.ALARM_LOW, 0);
  eq(p.plic.meip, true, 'the alarm raises MEIP');
  eq(rd(p, claimReg(0)), 11, 'claimed source 11');
  wr(p, 0x101000 + GOLDFISH_RTC_REG.CLEAR_INTERRUPT, 1);
  wr(p, claimReg(0), 11);
  eq(p.plic.meip, false, 'quiet after CLEAR_INTERRUPT and complete');
});

// ---- device set, DTS, DTB

check('device set: addresses, routing, UART irq to PLIC source 10', () => {
  const v = buildProfileV('v', { ramBytes: 1 << 20 });
  const p = Object.assign(v, { handle: (t: SocTransaction) => v.transact(t) });
  eq(
    p.devices.map((d) => [d.kind, hex(d.base), hex(d.size)]),
    [
      ['finisher', '0x100000', '0x1000'],
      ['rtc', '0x101000', '0x1000'],
      ['clint', '0x2000000', '0x10000'],
      ['plic', '0xc000000', '0x400000'],
      ['uart', '0x10000000', '0x100'],
      ['ram', '0x80000000', '0x100000'],
      ['gpio', '0xf0002000', '0x1000'],
    ],
    'devices',
  );
  eq(p.deviceAt(0x0200bff8)?.kind, 'clint', 'MTIME');
  eq(p.deviceAt(0x800fffff)?.kind, 'ram', 'last RAM byte');
  eq(p.deviceAt(0x80100000), undefined, 'past the RAM');
  eq(p.deviceAt(0x0), undefined, 'address 0');
  wr(p, PROFILE_V_RAM_BASE + 8, 0xdeadbeef);
  eq(rd(p, PROFILE_V_RAM_BASE + 9, BYTE_ACCESS), 0xbe, 'RAM byte');
  const t = new SocTransaction(READ_TRANSACTION, 0x30000000, 0, WORD_ACCESS, 'test');
  p.transact(t);
  eq(t.error, SocBusError.noResponse, 'hole');
  wr(p, enable(0), 1 << 10);
  wr(p, UB + 1, UART_IER.RDI, BYTE_ACCESS);
  p.uart.receive(0x31);
  eq(p.plic.meip, true, 'UART RX raises MEIP');
  eq(rd(p, claimReg(0)), 10, 'claimed source 10');
  rd(p, UB, BYTE_ACCESS);
  wr(p, claimReg(0), 10);
  eq(p.plic.meip, false, 'quiet after RBR read and complete');
  wr(p, 0x0200bff8, 1234);
  eq(p.clint.mtime, 1234, 'CLINT MTIME write');
  p.reset();
  eq(rd(p, PROFILE_V_RAM_BASE + 8), 0, 'RAM cleared on reset');
  const noRam = buildProfileV('w', { ram: false });
  eq([noRam.ram, noRam.deviceAt(PROFILE_V_RAM_BASE)?.slave], [null, undefined], 'no RAM slave when the machine brings its own');
});

/** A rough DTS syntax check: statement endings, balanced braces, labels, references to defined labels */
function dtsProblems(text: string): string[] {
  const problems: string[] = [];
  if (!text.startsWith('/dts-v1/;\n')) problems.push('no /dts-v1/; header');
  let depth = 0;
  const labels = new Set<string>();
  const refs = new Set<string>();
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('//') || line === '/dts-v1/;') continue;
    const node = /^(?:([a-z_][a-z0-9_]*): )?([a-zA-Z0-9,._+@-]+|\/) \{$/.exec(line);
    if (node) {
      if (node[1]) labels.add(node[1]);
      depth++;
      continue;
    }
    if (line === '};') {
      depth--;
      if (depth < 0) problems.push(`line ${i + 1}: unbalanced`);
      continue;
    }
    const prop = /^([#a-zA-Z0-9,._+?-]+)(?: = (.+))?;$/.exec(line);
    if (!prop) {
      problems.push(`line ${i + 1}: not a node, end or property: ${line}`);
      continue;
    }
    const v = prop[2];
    if (v && !/^(<[^<>]*>|"(?:[^"\\]|\\.)*"(?:, "(?:[^"\\]|\\.)*")*|\[[0-9a-f ]*\])$/.test(v)) problems.push(`line ${i + 1}: bad value ${v}`);
    for (const m of v?.matchAll(/&([a-z_][a-z0-9_]*)/g) ?? []) refs.add(m[1]);
  }
  if (depth !== 0) problems.push(`depth ${depth} at the end`);
  for (const r of refs) if (!labels.has(r)) problems.push(`&${r} has no label`);
  return problems;
}

check('DTS: generated text is syntactically plausible and has the profile-V nodes', () => {
  const p = buildProfileV('v', { ramBytes: 64 << 20, uartRegShift: 2 });
  const dts = profileVDts(p);
  const problems = dtsProblems(dts);
  if (problems.length) throw new Error(problems.join('\n') + '\n' + dts);
  for (const want of [
    'memory@80000000 {',
    'reg = <0x80000000 0x4000000>;',
    'riscv,isa = "rv32ima";',
    'mmu-type = "riscv,sv32";',
    'timebase-frequency = <0x989680>;',
    'cpu0_intc: interrupt-controller {',
    'compatible = "sifive,clint0", "riscv,clint0";',
    'interrupts-extended = <&cpu0_intc 3 &cpu0_intc 7>;',
    'plic: interrupt-controller@c000000 {',
    'compatible = "sifive,plic-1.0.0", "riscv,plic0";',
    'interrupts-extended = <&cpu0_intc 0xb &cpu0_intc 9>;',
    'riscv,ndev = <0x3f>;',
    'gpio0: gpio@f0002000 {',
    'compatible = "sifive,gpio0";',
    'gpio-controller;',
    '#gpio-cells = <2>;',
    'ngpios = <0x20>;',
    'uart0: serial@10000000 {',
    'compatible = "ns16550a";',
    'interrupts = <0xa>;',
    'current-speed = <0x1c200>;',
    'reg-shift = <2>;',
    'compatible = "sifive,test1", "sifive,test0", "syscon";',
    'compatible = "syscon-poweroff";',
    'rtc@101000 {',
    'compatible = "google,goldfish-rtc";',
    'interrupts = <0xb>;',
    'value = <0x5555>;',
    'stdout-path = "/soc/serial@10000000";',
    'bootargs = "console=ttyS0,115200 earlycon=sbi";',
  ])
    if (!dts.includes(want)) throw new Error(`missing ${JSON.stringify(want)}\n${dts}`);
  if (dtsProblems('/dts-v1/;\n\n/ {\n\tfoo = <1>\n};\n').length === 0) throw new Error('the checker accepts a missing ;');
  if (dtsProblems('/dts-v1/;\n\n/ {\n\tfoo = <&nolabel>;\n};\n').length === 0) throw new Error('the checker accepts an unknown label');
});

/** The tree as the blob should hold it: references replaced by phandles, phandle properties added */
function expectedTree(n: DtNode, ph: Map<string, number>): FdtNode {
  const props = n.props.map((p) => ({ name: p.name, value: fdtValueBytes(p.value, ph) }));
  if (n.label && ph.has(n.label)) props.push({ name: 'phandle', value: fdtValueBytes({ type: 'cells', cells: [ph.get(n.label)!] }, ph) });
  return { name: n.name, props, children: n.children.map((c) => expectedTree(c, ph)) };
}
const fdtJson = (n: FdtNode): unknown => ({ name: n.name, props: n.props.map((p) => [p.name, [...p.value]]), children: n.children.map(fdtJson) });

check('DTB: header, round trip through the reader, phandles, typed values', () => {
  const p = buildProfileV('v');
  const tree = profileVTree(p);
  const blob = profileVDtb(p);
  const view = new DataView(blob.buffer);
  eq(hex(view.getUint32(0)), '0xd00dfeed', 'magic');
  eq(view.getUint32(4), blob.length, 'totalsize');
  eq(view.getUint32(16) % 8, 0, 'reservation block 8-aligned');
  eq(view.getUint32(8) % 4, 0, 'structure block 4-aligned');
  const r = fdtRead(blob);
  eq([r.version, r.lastCompatibleVersion, r.bootCpuid, r.reservations], [17, 16, 0, []], 'header fields');
  const ph = fdtPhandles(tree);
  eq([...ph.keys()].sort(), ['cpu0_intc', 'plic', 'test'], 'referenced labels');
  eq(JSON.stringify(fdtJson(r.root)), JSON.stringify(fdtJson(expectedTree(tree, ph))), 'round trip');
  const uart = fdtFind(r.root, '/soc/serial@10000000')!;
  const get = (n: FdtNode, name: string) => n.props.find((x) => x.name === name)!.value;
  eq(fdtStrings(get(uart, 'compatible')), ['ns16550a'], 'uart compatible');
  eq(fdtCells(get(uart, 'reg')), [0x10000000, 0x100], 'uart reg');
  eq(fdtCells(get(uart, 'current-speed')), [115200], 'uart current-speed');
  const plicNode = fdtFind(r.root, '/soc/interrupt-controller@c000000')!;
  const intc = fdtFind(r.root, '/cpus/cpu@0/interrupt-controller')!;
  const intcPh = fdtCells(get(intc, 'phandle'))[0];
  eq(fdtCells(get(plicNode, 'interrupts-extended')), [intcPh, 11, intcPh, 9], 'PLIC contexts M, S');
  eq(fdtCells(get(uart, 'interrupt-parent')), fdtCells(get(plicNode, 'phandle')), 'uart interrupt-parent is the PLIC');
  eq(get(plicNode, 'interrupt-controller').length, 0, 'empty property');
  eq(fdtStrings(get(fdtFind(r.root, '/chosen')!, 'stdout-path')), ['/soc/serial@10000000'], 'stdout-path');
  // reservations and a corrupt blob
  const withRsv = fdtRead(fdtWrite(tree, { reservations: [{ address: 0x80000000, size: 0x200000 }], bootCpuid: 0 }));
  eq(withRsv.reservations, [{ address: 0x80000000, size: 0x200000 }], 'reservation');
  const bad = blob.slice();
  bad[0] = 0;
  let threw = false;
  try {
    fdtRead(bad);
  } catch {
    threw = true;
  }
  eq(threw, true, 'bad magic rejected');
  let unknown = false;
  try {
    fdtWrite({ name: '', props: [{ name: 'x', value: { type: 'cells', cells: [{ ref: 'nowhere' }] } }], children: [] });
  } catch {
    unknown = true;
  }
  eq(unknown, true, 'an unknown label is an error');
});

// ---- the C program on Rv32imCore

interface CompilerModule {
  readBuild(dir: string): { common: string[] };
  findClang(o: { settings?: { toolPaths?: { clang?: string } } }): { exe: string | null } | null;
}

function cProgram(): void {
  const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs')) as CompilerModule;
  const env = process.env.LDS_CLANG;
  const clang = cc.findClang({ settings: env ? { toolPaths: { clang: resolve(env) } } : {} })?.exe ?? null;
  if (!clang) {
    console.log('SKIP C program: no clang found (install LLVM, put it on PATH, or set LDS_CLANG to clang.exe)');
    return;
  }
  const build = cc.readBuild(join(root, 'toolchain', 'rv32i'));
  const here = join(root, 'tests', 'profile-v');
  const dir = mkdtempSync(join(tmpdir(), 'lds-profile-v-'));
  try {
    for (const [opt, exitCode] of [
      ['-O2', 0],
      ['-O0', 0],
      ['-O2', 5],
    ] as const) {
      check(`C program on profile V (${opt}, EXIT_CODE ${exitCode}): 16550 output, UART RX interrupt through the PLIC, finisher`, () => {
        const out = join(dir, `uart${opt}-${exitCode}.elf`);
        const args = [...build.common, '-march=rv32im_zicsr_zifencei', '-mno-relax', opt, `-DEXIT_CODE=${exitCode}`, '-T', join(root, 'toolchain', 'rv32i', 'lds-v.ld'), join(root, 'toolchain', 'rv32i', 'crt0-v.S'), join(here, 'uart.c'), '-o', out];
        const r = spawnSync(clang, args, { encoding: 'utf8' });
        const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
        if (r.status !== 0) throw new Error(`compile failed:\n${log}`);
        if (log) throw new Error(`compiler warnings:\n${log}`);
        const prog = programFromElf(readElf(new Uint8Array(readFileSync(out)), { machine: EM_RISCV, littleEndian: true }));
        resetInboxForTests();
        const p = buildProfileV('v', { ramBytes: 1 << 20, timebase: 'instructions' });
        p.ram!.load(prog);
        const session = new UartTerminalSession('v:uart');
        session.attach(p.uart);
        const core = new Rv32imCore({ transact: (t) => p.transact(t), master: () => 'cpu', timer: p.clint });
        let meipRises = 0;
        p.plic.onOutputs = (meip, seip) => {
          if (meip && !core.csr.meip) meipRises++;
          core.csr.meip = meip;
          core.csr.seip = seip;
        };
        let finished: FinisherEvent | null = null;
        p.finisher.onFinish = (e) => {
          finished = e;
          core.runState = 'stopped';
        };
        core.reset(prog.entry);
        core.toggleRun();
        let typed = 0;
        let interruptsBefore = 0;
        let steps = 0;
        while (core.runState === 'running' && steps++ < 20000) {
          const res = core.run(500);
          // a WFI sleeps until the UART's next event (MTIME at the device tree's 10 MHz)
          const next = p.uart.nextEvent();
          if (res.reason === 'wfi-idle' && next !== null) p.clint.setTime(Math.ceil(next * PROFILE_V_TIMEBASE_HZ));
          p.uart.sync();
          // type one byte a batch once the program is ready: three separate RX interrupts
          if (typed < 3 && session.text().includes('ready')) {
            if (typed === 0) interruptsBefore = Number(core.csr.instret);
            inboxType('v:uart', ['x', 'y', 'z'][typed].split('').map((c) => c.charCodeAt(0)));
            typed++;
          }
        }
        // the core stopped; the UART still sends what it holds (OsMachine.settle)
        const done = p.uart.txDoneAt;
        if (done !== null) p.clint.setTime(Math.ceil(done * PROFILE_V_TIMEBASE_HZ));
        p.uart.sync();
        const fin = finished as FinisherEvent | null;
        const text = session.text();
        eq(text.split('\n').map((l) => l.trimEnd()).filter(Boolean), ['hello from profile V', 'ready', 'got: xyz'], 'terminal output');
        if (!fin) throw new Error(`no finisher write: ${core.runState} ${JSON.stringify(core.halt)} pc ${hex(core.pc)}`);
        eq(fin, exitCode === 0 ? { kind: 'pass', code: 0 } : { kind: 'fail', code: exitCode }, 'finisher');
        if (!(interruptsBefore > 0)) throw new Error('never reached ready');
        eq(meipRises, 3, 'MEIP rises (one RX interrupt a typed byte)');
        console.log(`     ${Number(core.csr.instret)} instructions, ${p.uart.transmitted} bytes sent`);
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

cProgram();

console.log(`\nprofile-v: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
