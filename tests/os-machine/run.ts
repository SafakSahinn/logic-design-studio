// The OS machine (src/soc/osMachine, v4 C1), headless: C programs built with the bundled clang for target t-m
// (toolchain/rv32i/build.json) boot on it and are checked by their console output and exit code:
//   hello.c      a greeting on the UART, a line typed back
//   timer.c      tests/rv32i-c's timer / software interrupt sample, on the instruction timebase and on a real-time one
//   wfi.c        WFI between timer interrupts: the runner sleeps (skips MTIME) instead of spinning
//   uartirq.c    the UART's receive line through the PLIC as a machine external interrupt, typed at while in WFI
//   Mini RTOS    the sample (src/rv32iProgram/samples/miniRtos.ts) typed at over the UART
//   speed.c      a CPU-bound mix: its output against Rv32imCore on the reference bus, and the machine's MIPS
//   display_v.c  profile V: the display's palette, pixels and PRESENT, then key events through the keyboard's
//                interrupt (PLIC source 12) taken while in WFI
// plus the bus (fast RAM / ROM path, the device table, faults), the display and the keyboard at register level
// (profile V's Doom step 1 devices: ID / palette / pixel widths / PRESENT and the RGBA frame; the FIFO, lost flag,
// CTRL and hidUsageOf; the sound output's RATE, CTRL, FIFO room, underrun and half-full interrupt; all routed through
// the machine; the music registers' hidden copy of a MIDI file, and the MIDI reader), the save store (list / read / write / remove through a request block, the limits and the errors, the
// files kept across a reset and shared with the owner), the runner (slices, pause, step, the gate) and the GDB stub on
// the machine (breakpoint, CSR read, continue to the end), and the data file (a file in memory at 0x8200_0000 with its
// header, bare mode only). Prints SKIP for the C parts without clang.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { BYTE_ACCESS, HALF_WORD_ACCESS, READ_TRANSACTION, SocBusError, SocTransaction, WORD_ACCESS, WRITE_TRANSACTION } from '../../src/soc/bus/transaction';
import { EM_RISCV, readElf } from '../../src/soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../src/soc/program';
import { Rv32imCore } from '../../src/soc/rv32im/cpu';
import { DATA_FILE_ADDRESS, DATA_FILE_HEADER, DATA_FILE_MAGIC, OsMachine } from '../../src/soc/osMachine/machine';
import { PROFILE_V } from '../../src/soc/osMachine/profileV';
import { OS_DISPLAY_BASE, OS_DISPLAY_REG, OsDisplay } from '../../src/soc/osMachine/display';
import { hidUsageOf, OS_KEYBOARD_BASE, OS_KEYBOARD_IRQ, OsKeyboard } from '../../src/soc/osMachine/keyboard';
import { OS_AUDIO_BASE, OS_AUDIO_FIFO, OS_AUDIO_IRQ, OsAudio } from '../../src/soc/osMachine/audio';
import { parseMidi } from '../../src/parts/osMachine/midi';
import { OS_SAVE_ERROR, OS_SAVE_MAX_BYTES, OS_SAVE_MAX_FILES, OS_SAVE_OP, OS_SAVE_RECORD_BYTES } from '../../src/soc/osMachine/saveStore';
import { OsRunner, type OsRunnerHost } from '../../src/soc/osMachine/runner';
import { osMachineGdbTarget } from '../../src/soc/osMachine/gdbTarget';
import { GdbStub } from '../../src/gdb/stub';
import { framePacket, fromBytes, le32OfHex, toBytes } from '../../src/gdb/packet';
import { MINI_RTOS_C } from '../../src/rv32iProgram/samples/miniRtos';
import { RV32I_RAM_BASE } from '../../src/presets/rv32i/memoryMap';
import { RV32I_RAM_BYTES, RV32I_ROM_BYTES } from '../rv32i/refBus';
import { TaskBus } from '../rv32i-c/taskBus';

const root = resolve(process.argv[2] ?? '.');
const programs = join(root, 'tests', 'os-machine', 'programs');
const toolchain = join(root, 'toolchain', 'rv32i');

let failed = 0;
let passed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? `\n     ${detail.replace(/\n/g, '\n     ')}` : ''}`);
}
const text = (bytes: readonly number[]) => String.fromCharCode(...bytes);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hrNow = () => Number(process.hrtime.bigint()) / 1e6;

// ---------------------------------------------------------------- helpers

/** A host whose clock is the runner's instructions at `mips` plus the time it slept: deterministic runs */
class FakeHost implements OsRunnerHost {
  private t = 0;
  private queue: { at: number; fn: () => void; dead: boolean }[] = [];
  runner: OsRunner | null = null;
  slept = 0;
  constructor(readonly mips: number) {}
  now = (): number => this.t + (this.runner?.executed ?? 0) / (this.mips * 1000);
  schedule = (fn: () => void, ms: number): (() => void) => {
    const e = { at: this.now() + ms, fn, dead: false };
    this.queue.push(e);
    return () => {
      e.dead = true;
    };
  };
  /** Runs scheduled work until `until` holds or nothing is left; false when it ran out of steps */
  drain(until: () => boolean, steps = 200000): boolean {
    for (let i = 0; i < steps; i++) {
      if (until()) return true;
      this.queue = this.queue.filter((e) => !e.dead);
      if (this.queue.length === 0) return until();
      this.queue.sort((a, b) => a.at - b.at);
      const e = this.queue.shift()!;
      const wait = e.at - this.now();
      if (wait > 0) {
        this.t += wait;
        this.slept += wait;
      }
      e.fn();
    }
    return until();
  }
}

function machineWith(image: ProgramImage, timebaseHz = 0): { m: OsMachine; out: number[] } {
  const m = new OsMachine({ timebaseHz });
  const out: number[] = [];
  m.onOutput = (b) => out.push(b);
  const r = m.load(image);
  if (!r.ok) throw new Error(`load failed at 0x${r.address.toString(16)} (${r.reason})`);
  return { m, out };
}

/** Runs the machine directly (no runner) until `until` holds, it stops, or `max` instructions */
function runUntil(m: OsMachine, until: () => boolean, max = 50_000_000): number {
  if (m.core.runState !== 'running') m.core.toggleRun();
  let n = 0;
  while (!until() && n < max) {
    m.updateIrqs();
    const r = m.run(10000);
    n += r.executed;
    if (r.reason === 'halt' || r.reason === 'breakpoint') break;
  }
  return n;
}

// ---------------------------------------------------------------- 1. the bus, without a program

{
  const m = new OsMachine({ romBytes: 5000, ramBytes: 100 });
  check('sizes: rounded up to 4 KB, at least one page', m.rom!.size === 8192 && m.ram.size === 4096, `${m.rom!.size} ${m.ram.size}`);
  const big = new OsMachine({ romBytes: 1 << 30, ramBytes: 1 << 30 });
  check('sizes: clamped to the profile (1 MB ROM, 64 MB RAM)', big.rom!.size === 1 << 20 && big.ram.size === 64 << 20, `${big.rom!.size} ${big.ram.size}`);
  const tx = (type: number, address: number, data = 0, access: 1 | 2 | 3 = WORD_ACCESS, hidden = false) => {
    const t = new SocTransaction(type, address, data, access, 'test');
    t.hidden = hidden;
    m.transact(t);
    return t;
  };
  tx(WRITE_TRANSACTION, 0x10000010, 0x11223344);
  check('RAM: a word, its bytes and halves', tx(READ_TRANSACTION, 0x10000010).readData === 0x11223344 && tx(READ_TRANSACTION, 0x10000011, 0, BYTE_ACCESS).readData === 0x33 && tx(READ_TRANSACTION, 0x10000012, 0, 2).readData === 0x1122);
  check('ROM: the program cannot store to it', tx(WRITE_TRANSACTION, 0x100, 1).error === SocBusError.readOnlyAccess);
  check('ROM: the loader / debugger can', tx(WRITE_TRANSACTION, 0x100, 0xabcd, WORD_ACCESS, true).error === SocBusError.none && tx(READ_TRANSACTION, 0x100).readData === 0xabcd);
  check('unmapped: a bus error', tx(READ_TRANSACTION, 0x20000000).error === SocBusError.noResponse && tx(READ_TRANSACTION, 0x10001000).error === SocBusError.noResponse);
  check('MMIO: free registers and empty slots read 0', tx(READ_TRANSACTION, 0xf0000040).readData === 0 && tx(READ_TRANSACTION, 0xf0001400).readData === 0);
  tx(WRITE_TRANSACTION, 0xf0000028, 1234);
  check('timer: MTIMECMP low at +28 (the lds-t layout)', m.timer.readRegister(8) === 1234);
  m.type([65]);
  check('UART: STATUS RXAV | TXRDY with a byte waiting, a hidden DATA load does not take it', tx(READ_TRANSACTION, 0xf0001004).readData === 3 && tx(READ_TRANSACTION, 0xf0001000, 0, WORD_ACCESS, true).readData === 0 && m.inputPending() === 1);
  check('UART: DATA takes it', tx(READ_TRANSACTION, 0xf0001000).readData === 65 && tx(READ_TRANSACTION, 0xf0001004).readData === 2);
  const said: number[] = [];
  m.onOutput = (b) => said.push(b);
  tx(WRITE_TRANSACTION, 0xf0001000, 0x41);
  tx(WRITE_TRANSACTION, 0xf0000004, 0x42);
  check('console: UART DATA and TTY both reach it', text(said) === 'AB');
  tx(WRITE_TRANSACTION, 0xf0000000, 0xcafe);
  tx(WRITE_TRANSACTION, 0xf0000010, 7);
  check('OUT and EXIT', m.out === 0xcafe && m.exitCode === 7);
}

// ---------------------------------------------------------------- 2. the display and the keyboard, without a program

{
  type Slave = { handle(t: SocTransaction): void };
  const txOn = (s: Slave, type: number, address: number, data = 0, access: 1 | 2 | 3 = WORD_ACCESS, hidden = false) => {
    const t = new SocTransaction(type, address, data, access, 'test');
    t.hidden = hidden;
    s.handle(t);
    return t;
  };
  const D = OS_DISPLAY_BASE;
  const d = new OsDisplay('test:display');
  const rd = (o: number, access: 1 | 2 | 3 = WORD_ACCESS, hidden = false) => txOn(d, READ_TRANSACTION, D + o, 0, access, hidden);
  const wr = (o: number, v: number, access: 1 | 2 | 3 = WORD_ACCESS, hidden = false) => txOn(d, WRITE_TRANSACTION, D + o, v, access, hidden);
  const P = OS_DISPLAY_REG.PIXELS;
  const PAL = OS_DISPLAY_REG.PALETTE;
  check('display: ID "LDSF", WIDTH 320, HEIGHT 200, PRESENT 0 after reset', rd(0).readData === 0x4c445346 && rd(4).readData === 320 && rd(8).readData === 200 && rd(0xc).readData === 0 && rd(0).responder === 'test:display', `${rd(0).readData.toString(16)} ${rd(4).readData} ${rd(8).readData}`);
  wr(PAL + 4 * 3, 0xab123456);
  wr(PAL + 4 * 255, 0x00fedcba);
  check('display: palette words read back (the top byte kept)', rd(PAL + 12).readData === 0xab123456 && rd(PAL + 4 * 255).readData === 0xfedcba && d.palette[3] === 0xab123456, `${rd(PAL + 12).readData.toString(16)}`);
  wr(0x10, 5);
  wr(PAL + 0x400, 9);
  check('display: past the palette and unused register offsets read 0, writes ignored', rd(0x10).readData === 0 && rd(PAL + 0x400).readData === 0 && rd(0x3fc).readData === 0 && rd(0xfffc).readData === 0);
  const regErr = [rd(0, BYTE_ACCESS), rd(4, HALF_WORD_ACCESS), wr(0xc, 1, BYTE_ACCESS), wr(PAL, 1, HALF_WORD_ACCESS), rd(PAL + 1, BYTE_ACCESS)];
  check('display: a byte / half-word register or palette access is accessTypeNotSupported', regErr.every((t) => t.error === SocBusError.accessTypeNotSupported) && d.presents === 0 && d.palette[0] === 0, regErr.map((t) => t.error).join(' '));
  wr(P + 0, 0x11, BYTE_ACCESS);
  wr(P + 2, 0x3322, HALF_WORD_ACCESS);
  wr(P + 4, 0x77665544, WORD_ACCESS);
  const bytes = [...d.pixels.slice(0, 8)];
  check('display: pixel byte / half / word writes land little-endian', bytes.join(',') === [0x11, 0, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77].join(','), bytes.map((b) => b.toString(16)).join(' '));
  check('display: pixel byte / half / word reads', rd(P + 5, BYTE_ACCESS).readData === 0x55 && rd(P + 6, HALF_WORD_ACCESS).readData === 0x7766 && rd(P + 0, WORD_ACCESS).readData === 0x33220011 && rd(P + 4).readData === 0x77665544, `${rd(P).readData.toString(16)}`);
  const last = P + 64000 - 4;
  wr(last, 0xa1b2c3d4);
  wr(P + 64000, 1);
  check('display: the last pixel word works, past the pixels reads 0 and ignores writes', rd(last).readData === 0xa1b2c3d4 && d.pixels[63999] === 0xa1 && rd(P + 64000).readData === 0 && rd(0x1fffc).readData === 0);
  // the picture: pixel i = i & 255 over a palette of distinct colours (index 3 with a top byte that must not show)
  d.reset();
  for (let i = 0; i < 256; i++) wr(PAL + 4 * i, ((i << 16) | ((255 - i) << 8) | (i ^ 0x5a) | (i === 3 ? 0xab000000 : 0)) >>> 0);
  for (let i = 0; i < 64000; i += 4) wr(P + i, ((i & 255) | (((i + 1) & 255) << 8) | (((i + 2) & 255) << 16) | (((i + 3) & 255) << 24)) >>> 0);
  const rgbaOk = (f: Uint8ClampedArray, pick: (i: number) => number) => {
    for (let i = 0; i < 64000; i++) {
      const c = pick(i);
      if (f[4 * i] !== c || f[4 * i + 1] !== 255 - c || f[4 * i + 2] !== (c ^ 0x5a) || f[4 * i + 3] !== 255) return `pixel ${i}: ${[...f.slice(4 * i, 4 * i + 4)].join(',')} want index ${c}`;
    }
    return '';
  };
  const live = rgbaOk(d.render(), (i) => i & 255);
  check('display: before the first PRESENT render() shows the live pixels', live === '' && d.presents === 0 && d.frame.every((b) => b === 0), live);
  const v0 = d.version;
  wr(0xc, 1, WORD_ACCESS, true);
  check('display: a hidden PRESENT write does nothing', d.presents === 0 && d.version === v0 && d.frame[3] === 0);
  let presented = 0;
  d.onPresent = () => presented++;
  wr(0xc, 0);
  const shown = rgbaOk(d.frame, (i) => i & 255);
  check('display: PRESENT counts, frame = palette[pixel] as R, G, B, A = 255 (the palette top byte ignored)', shown === '' && rd(0xc).readData === 1 && presented === 1 && d.version > v0, shown);
  const v1 = d.version;
  for (let i = 0; i < 64000; i += 4) wr(P + i, 0x07070707);
  wr(PAL + 4 * 7, 0xffffff);
  const held = rgbaOk(d.frame, (i) => i & 255) + rgbaOk(d.render(), (i) => i & 255);
  check('display: pixels / palette written after PRESENT do not change the frame (nor render) until the next', held === '' && d.version === v1, held);
  wr(0xc, 0);
  const white = d.frame.every((b) => b === 255);
  check('display: the next PRESENT shows them (index 7, now white)', white && rd(0xc).readData === 2 && presented === 2, `${[...d.frame.slice(0, 4)].join(',')}`);
  d.reset();
  check('display: reset clears the pixels, the palette, the frame and the count', d.presents === 0 && rd(0xc).readData === 0 && d.pixels.every((b) => b === 0) && d.palette.every((c) => c === 0) && d.frame.every((b) => b === 0));

  // the keyboard
  const K = OS_KEYBOARD_BASE;
  const k = new OsKeyboard('test:keyboard');
  const krd = (o: number, hidden = false, access: 1 | 2 | 3 = WORD_ACCESS) => txOn(k, READ_TRANSACTION, K + o, 0, access, hidden);
  const kwr = (o: number, v: number, access: 1 | 2 | 3 = WORD_ACCESS) => txOn(k, WRITE_TRANSACTION, K + o, v, access);
  check('keyboard: empty: DATA 0, STATUS 0, CTRL 0, no interrupt', krd(0).readData === 0 && krd(4).readData === 0 && krd(8).readData === 0 && !k.irqLevel() && k.irqSource === 12);
  k.press(0x04, true);
  k.press(0x04, false);
  k.press(0x1e4, true); // only bits 7:0 are the usage
  check('keyboard: STATUS counts the events; a hidden DATA read does not pop', krd(4).readData === 3 && krd(0, true).readData === (0x80000104 | 0) >>> 0 && k.pending === 3);
  const popped = [krd(0).readData, krd(0).readData, krd(0).readData, krd(0).readData];
  check('keyboard: DATA pops in order: valid, down bit, usage; then 0', popped.join(',') === [0x80000104, 0x80000004, 0x800001e4, 0].join(','), popped.map((x) => x.toString(16)).join(' '));
  let accepted = 0;
  for (let i = 0; i < 33; i++) if (k.press(0x10 + i, true)) accepted++;
  const full = krd(4, true).readData;
  const st1 = krd(4).readData;
  const st2 = krd(4).readData;
  check('keyboard: a full FIFO (32) loses the 33rd: STATUS bit 8, cleared by the read (not by a hidden one)', accepted === 32 && full === 0x120 && st1 === 0x120 && st2 === 0x20, `${accepted} ${full.toString(16)} ${st1.toString(16)} ${st2.toString(16)}`);
  let order = true;
  for (let i = 0; i < 32; i++) order &&= krd(0).readData === (0x80000100 | (0x10 + i)) >>> 0;
  check('keyboard: the 32 kept events come out in order (the FIFO wraps)', order && krd(0).readData === 0 && k.press(0x2a, false) && krd(0).readData === 0x8000002a);
  k.press(0x05, true);
  const noIrq = k.irqLevel();
  kwr(8, 3);
  const ctrl = krd(8).readData;
  const irqOn = k.irqLevel();
  krd(0);
  const irqDrained = k.irqLevel();
  k.press(0x06, true);
  const irqAgain = k.irqLevel();
  kwr(8, 0);
  check('keyboard: CTRL bit 0 enables the line; it is high while an event waits', !noIrq && ctrl === 1 && irqOn && !irqDrained && irqAgain && !k.irqLevel() && krd(8).readData === 0, `${noIrq} ${ctrl} ${irqOn} ${irqDrained} ${irqAgain}`);
  const kErr = [krd(0, false, BYTE_ACCESS), krd(4, false, HALF_WORD_ACCESS), kwr(8, 1, BYTE_ACCESS)];
  check('keyboard: a byte / half-word access is accessTypeNotSupported and pops nothing', kErr.every((t) => t.error === SocBusError.accessTypeNotSupported) && k.pending === 1 && krd(8).readData === 0 && krd(0xc).readData === 0);
  kwr(8, 1);
  k.press(0x07, true);
  k.reset();
  check('keyboard: reset empties the FIFO, clears lost and CTRL', k.pending === 0 && krd(0).readData === 0 && krd(4).readData === 0 && krd(8).readData === 0 && !k.irqLevel());
  const usages: [string, number][] = [['KeyA', 0x04], ['KeyZ', 0x1d], ['Digit1', 0x1e], ['Digit9', 0x26], ['Digit0', 0x27], ['Enter', 0x28], ['Escape', 0x29], ['Space', 0x2c], ['ArrowUp', 0x52], ['ArrowRight', 0x4f], ['ControlLeft', 0xe0], ['F1', 0x3a], ['F12', 0x45], ['F13', 0], ['Keya', 0], ['Unknown', 0]];
  const badUsage = usages.filter(([c, u]) => hidUsageOf(c) !== u).map(([c, u]) => `${c}: ${hidUsageOf(c).toString(16)} want ${u.toString(16)}`);
  check('keyboard: hidUsageOf (letters, digits, Enter, arrows, modifiers, F-keys, unknown = 0)', badUsage.length === 0, badUsage.join('; '));

  // the sound output
  const A = OS_AUDIO_BASE;
  const a = new OsAudio('test:audio');
  const ard = (o: number, hidden = false, access: 1 | 2 | 3 = WORD_ACCESS) => txOn(a, READ_TRANSACTION, A + o, 0, access, hidden);
  const awr = (o: number, v: number, access: 1 | 2 | 3 = WORD_ACCESS) => txOn(a, WRITE_TRANSACTION, A + o, v, access);
  const out = new Uint32Array(OS_AUDIO_FIFO + 8);
  check('audio: ID "LDSA", RATE 11,025, CTRL 0, STATUS all 4,096 frames free, source 13, no interrupt', ard(0).readData === 0x4c445341 && ard(4).readData === 11025 && ard(8).readData === 0 && ard(0xc).readData === 4096 && a.irqSource === 13 && !a.irqLevel());
  awr(4, 22050);
  const r22 = ard(4).readData;
  awr(4, 1000);
  const rLow = ard(4).readData;
  awr(4, 96000);
  const rHigh = ard(4).readData;
  awr(4, 11025);
  check('audio: RATE takes 22,050 and clamps to 8,000 .. 48,000', r22 === 22050 && rLow === 8000 && rHigh === 48000, `${r22} ${rLow} ${rHigh}`);
  awr(0x10, 0x00020001);
  awr(0x10, 0xfffe7fff);
  const offTake = a.take(out, 4);
  check('audio: DATA queues frames; STATUS counts the room; off, the host takes nothing and no underrun', ard(0xc).readData === 4094 && offTake === 0 && a.pending === 2 && ard(0x10).readData === 0);
  awr(8, 1);
  const got = a.take(out, 2);
  check('audio: on, the host takes the frames in order, as written (left low, right high)', got === 2 && out[0] === 0x00020001 && out[1] === 0xfffe7fff && ard(0xc).readData === 4096, `${got} ${out[0].toString(16)} ${out[1].toString(16)}`);
  awr(0x10, 5);
  const short = a.take(out, 3);
  const stHidden = ard(0xc, true).readData;
  const st1a = ard(0xc).readData;
  const st2a = ard(0xc).readData;
  check('audio: taking more than is queued is an underrun: STATUS bit 16, cleared by the read (not by a hidden one)', short === 1 && out[0] === 5 && stHidden === 0x11000 && st1a === 0x11000 && st2a === 0x1000, `${short} ${stHidden.toString(16)} ${st1a.toString(16)} ${st2a.toString(16)}`);
  let kept = 0;
  for (let i = 0; i < OS_AUDIO_FIFO + 5; i++) awr(0x10, i);
  kept = a.pending;
  const full0 = ard(0xc).readData;
  let inOrder = a.take(out, OS_AUDIO_FIFO) === OS_AUDIO_FIFO;
  for (let i = 0; i < OS_AUDIO_FIFO; i++) inOrder &&= out[i] === i;
  check('audio: a full FIFO (4,096) drops the rest; the kept frames come out in order', kept === OS_AUDIO_FIFO && full0 === 0 && inOrder && ard(0xc).readData === 0x1000);
  ard(0xc);
  for (let i = 0; i < 3000; i++) awr(0x10, i);
  const noIrqA = a.irqLevel();
  awr(8, 3);
  const aboveHalf = a.irqLevel();
  a.take(out, 3000 - 2048);
  const atHalf = a.irqLevel();
  check('audio: CTRL bit 1: the line is high while at most half the FIFO (2,048 frames) is queued', !noIrqA && !aboveHalf && atHalf && ard(8).readData === 3, `${noIrqA} ${aboveHalf} ${atHalf}`);
  awr(8, 0);
  check('audio: turning it off drops the queued frames', a.pending === 0 && ard(0xc).readData === 4096 && !a.irqLevel() && ard(8).readData === 0);
  const aErr = [ard(0, false, BYTE_ACCESS), ard(0xc, false, HALF_WORD_ACCESS), awr(0x10, 1, BYTE_ACCESS)];
  check('audio: a byte / half-word access is accessTypeNotSupported and queues nothing', aErr.every((t) => t.error === SocBusError.accessTypeNotSupported) && a.pending === 0 && ard(0x20).readData === 0);
  awr(4, 44100);
  awr(8, 3);
  awr(0x10, 1);
  a.reset();
  check('audio: reset: RATE 11,025, CTRL 0, the FIFO empty, the counts 0', a.rate === 11025 && ard(8).readData === 0 && a.pending === 0 && a.queued === 0 && a.taken === 0 && !a.irqLevel());

  // through the machine: the devices at their profile V addresses, the key events on PLIC source 12
  const m = new OsMachine({ profile: PROFILE_V, ramBytes: 1 << 20 });
  const mtx = (type: number, address: number, data = 0) => {
    const t = new SocTransaction(type, address, data, WORD_ACCESS, 'test');
    m.transact(t);
    return t;
  };
  const id = mtx(READ_TRANSACTION, 0x30000000);
  mtx(WRITE_TRANSACTION, 0x30010000, 0x01020304);
  check('machine V: the display answers at 0x3000_0000 (ID, the pixels at +0x1_0000)', m.display !== null && id.readData === 0x4c445346 && id.error === SocBusError.none && id.responder === 'os:display' && m.display.pixels[0] === 4 && m.display.pixels[3] === 1);
  mtx(WRITE_TRANSACTION, 0x3000000c, 0);
  check('machine V: PRESENT through the bus', m.display!.presents === 1 && mtx(READ_TRANSACTION, 0x3000000c).readData === 1);
  const queued = m.keyEvent(0x52, true);
  const quiet = m.plic.isPending(OS_KEYBOARD_IRQ);
  check('machine V: keyEvent reaches the keyboard at 0x1000_2000; CTRL off: no PLIC request', m.keyboard !== null && queued && !quiet && mtx(READ_TRANSACTION, 0x10002004).readData === 1 && mtx(READ_TRANSACTION, 0x10002000).readData === 0x80000152);
  mtx(WRITE_TRANSACTION, 0x10002008, 1);
  m.keyEvent(0x52, false);
  check('machine V: CTRL on, keyEvent raises PLIC source 12 pending', m.plic.isPending(OS_KEYBOARD_IRQ) && m.keyboard!.irqLevel());
  const aid = mtx(READ_TRANSACTION, 0x10003000);
  mtx(WRITE_TRANSACTION, 0x10003008, 1);
  for (let i = 0; i < 2049; i++) mtx(WRITE_TRANSACTION, 0x10003010, i);
  mtx(WRITE_TRANSACTION, 0x10003008, 3);
  const halfIrq = !m.plic.isPending(OS_AUDIO_IRQ);
  const buf = new Uint32Array(16);
  const took = m.takeAudio(buf, 1);
  check('machine V: the sound output at 0x1000_3000 on PLIC source 13; more than half full no request; takeAudio drains it to half and the line raises it', m.audio !== null && aid.readData === 0x4c445341 && aid.responder === 'os:audio' && halfIrq && took === 1 && buf[0] === 0 && m.audio.irqLevel() && m.plic.isPending(OS_AUDIO_IRQ));
  // the music: a MIDI file in RAM handed over, copied at the MUSIC_CTRL write
  const song = Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 4, 0, 0xff, 0x2f, 0]);
  m.ram.u8.set(song, 0x100);
  const seq0 = m.audio!.music.seq;
  mtx(WRITE_TRANSACTION, 0x10003020, 0x80000100);
  mtx(WRITE_TRANSACTION, 0x10003024, song.length);
  mtx(WRITE_TRANSACTION, 0x10003028, 2);
  m.ram.u8[0x100] = 0; // (the copy was made at the write)
  const mu = m.audio!.music;
  const copied = mu.bytes !== null && mu.bytes.length === song.length && mu.bytes[0] === 0x4d && mu.loop && mu.seq === seq0 + 1;
  const ctrlLoop = mtx(READ_TRANSACTION, 0x10003028).readData;
  mtx(WRITE_TRANSACTION, 0x10003028, 3);
  const paused = mtx(READ_TRANSACTION, 0x10003028).readData;
  mtx(WRITE_TRANSACTION, 0x10003028, 4);
  const resumed = mtx(READ_TRANSACTION, 0x10003028).readData;
  check('machine V: music: MUSIC_CTRL 2 copies the MIDI file out of RAM (looping, a new seq); 3 pauses, 4 resumes', copied && ctrlLoop === 2 && paused === 0x102 && resumed === 2 && mu.seq === seq0 + 1, `${copied} ${ctrlLoop} ${paused.toString(16)} ${resumed}`);
  m.audio!.endMusic(mu.seq);
  const loopNotEnded = mu.bytes !== null;
  mtx(WRITE_TRANSACTION, 0x10003028, 1);
  const once = mtx(READ_TRANSACTION, 0x10003028).readData === 1 && !mu.loop && mu.seq === seq0 + 2;
  m.audio!.endMusic(mu.seq - 1);
  const staleEnd = mu.bytes !== null;
  m.audio!.endMusic(mu.seq);
  const ended = mu.bytes === null && mtx(READ_TRANSACTION, 0x10003028).readData === 0;
  mtx(WRITE_TRANSACTION, 0x10003028, 1);
  mtx(WRITE_TRANSACTION, 0x10003028, 0);
  const stopped = mu.bytes === null && mtx(READ_TRANSACTION, 0x10003028).readData === 0 && mu.seq === seq0 + 4;
  check('machine V: music: the host ending a play-once song makes MUSIC_CTRL read 0 (not a looping song, not an older song)', loopNotEnded && staleEnd && ended);
  mtx(WRITE_TRANSACTION, 0x10003020, 0x00001000);
  mtx(WRITE_TRANSACTION, 0x10003028, 2);
  const outside = mu.bytes === null && mtx(READ_TRANSACTION, 0x10003028).readData === 0;
  mtx(WRITE_TRANSACTION, 0x10003020, 0x80000100);
  mtx(WRITE_TRANSACTION, 0x10003024, 600 * 1024);
  mtx(WRITE_TRANSACTION, 0x10003028, 2);
  const tooLong = mu.bytes === null;
  check('machine V: music: 1 plays once, 0 stops; a file outside RAM or over 512 KB plays nothing', once && stopped && outside && tooLong, `${once} ${stopped} ${outside} ${tooLong}`);
  mtx(WRITE_TRANSACTION, 0x1000302c, 300);
  const volMax = mtx(READ_TRANSACTION, 0x1000302c).readData;
  mtx(WRITE_TRANSACTION, 0x1000302c, 40);
  const hiddenCtrl = new SocTransaction(WRITE_TRANSACTION, 0x10003028, 2, WORD_ACCESS, 'debug');
  hiddenCtrl.hidden = true;
  mtx(WRITE_TRANSACTION, 0x10003024, song.length);
  const seqBefore = mu.seq;
  m.transact(hiddenCtrl);
  check('machine V: music: MUSIC_VOLUME clamps to 127; a hidden MUSIC_CTRL write plays nothing', volMax === 127 && mu.volume === 40 && mu.seq === seqBefore && mu.bytes === null);
  mtx(WRITE_TRANSACTION, 0x10003028, 2);
  m.reset();
  check('machine V: reset stops the music (a new seq), volume 127, MUSIC_ADDR / LEN 0', mu.bytes === null && mu.seq === seqBefore + 2 && mu.volume === 127 && mtx(READ_TRANSACTION, 0x10003020).readData === 0 && mtx(READ_TRANSACTION, 0x10003024).readData === 0);
  check('machine V: reset clears the display and the keyboard', m.display!.presents === 0 && m.display!.pixels[0] === 0 && m.keyboard!.pending === 0 && !m.keyboard!.irqLevel());
  const t = new OsMachine({});
  check('machine T: no display, no keyboard, no sound; keyEvent is false, takeAudio 0', t.display === null && t.keyboard === null && t.audio === null && !t.keyEvent(4, true) && t.takeAudio(new Uint32Array(4)) === 0);
}

// ---------------------------------------------------------------- 2a. the MIDI reader (the music's host side)

{
  const vlq = (n: number) => (n < 128 ? [n] : [0x80 | (n >> 7), n & 0x7f]);
  const track = (body: number[]) => [0x4d, 0x54, 0x72, 0x6b, 0, 0, (body.length >> 8) & 0xff, body.length & 0xff, ...body];
  // format 1, 96 ticks a quarter: track 0 the tempo (120 bpm, then 60 bpm at tick 192); track 1 a program change,
  // two notes in running status (the second note's off as an on with velocity 0), a controller and a pitch bend
  const t0 = track([0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, ...vlq(192), 0xff, 0x51, 3, 0x0f, 0x42, 0x40, 0, 0xff, 0x2f, 0]);
  const t1 = track([0, 0xc3, 30, 0, 0x93, 60, 100, ...vlq(96), 60, 0, 0, 64, 90, ...vlq(192), 64, 0, 0, 0xb3, 7, 80, 0, 0xe3, 0, 0x50, 0, 0xff, 0x2f, 0]);
  const file = Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, 0, 96, ...t0, ...t1]);
  const s = parseMidi(file);
  const got = s.events.map((e) => `${e.time.toFixed(3)} ${e.type}${'key' in e ? ` ${e.key}` : ''}${'program' in e ? ` ${e.program}` : ''}${'value' in e ? ` ${e.value}` : ''}`).join(', ');
  // tick 96 = 0.5 s; tick 192 = 1.0 s; tick 288 at 60 bpm = 2.0 s
  const want = '0.000 program 30, 0.000 on 60, 0.500 off 60, 0.500 on 64, 2.000 off 64, 2.000 control 80, 2.000 bend 2048';
  check('midi: format 1, the tempo map across tracks, running status, velocity 0 as off, controllers and bend', got === want && s.tempos === 2 && s.duration === 2 && s.events.every((e) => e.ch === 3), got);
  let threw = 0;
  for (const bad of [Uint8Array.from([1, 2, 3]), Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0xe7, 0x28])]) {
    try {
      parseMidi(bad);
    } catch {
      threw++;
    }
  }
  check('midi: not a MIDI file, SMPTE time: refused', threw === 2);
}

// ---------------------------------------------------------------- 2b. the save store, without a program

{
  const m = new OsMachine({ profile: PROFILE_V, ramBytes: 4 << 20 });
  const S = 0x10004000;
  const BLOCK = 0x80001000, BUF = 0x80010000;
  const word = (address: number, data?: number) => {
    const t = new SocTransaction(data === undefined ? READ_TRANSACTION : WRITE_TRANSACTION, address, data ?? 0, WORD_ACCESS, 'test');
    m.transact(t);
    return t;
  };
  const ram = m.ram.u8;
  const at = (a: number) => a - m.ram.base;
  const dv = new DataView(ram.buffer);
  /** A request: the block at BLOCK, REQ, GO; returns RESULT and the block's out word */
  const req = (op: number, name: string, length = 0, buffer = BUF) => {
    ram.fill(0, at(BLOCK), at(BLOCK) + 80);
    dv.setUint32(at(BLOCK), op, true);
    dv.setUint32(at(BLOCK) + 4, buffer, true);
    dv.setUint32(at(BLOCK) + 8, length, true);
    for (let i = 0; i < name.length; i++) ram[at(BLOCK) + 16 + i] = name.charCodeAt(i);
    word(S + 4, BLOCK);
    word(S + 8, 1);
    return { result: word(S + 12).readData, out: dv.getUint32(at(BLOCK) + 12, true) };
  };
  const saves = m.saves!;
  check('saves: ID "LDSS" at 0x1000_4000, REQ reads back, RESULT 0, no files', m.saves !== null && word(S).readData === 0x4c445353 && word(S).responder === 'os:saves' && (word(S + 4, 0x80000040), word(S + 4).readData === 0x80000040) && word(S + 12).readData === 0 && saves.files.size === 0);
  const changes: string[] = [];
  const owner = new Map<string, Uint8Array>();
  saves.attach(owner, (name, bytes) => changes.push(`${name}:${bytes ? bytes.length : 'gone'}`));
  for (let i = 0; i < 1000; i++) ram[at(BUF) + i] = (i * 7) & 0xff;
  const w1 = req(OS_SAVE_OP.WRITE, 'doomsav0.dsg', 1000);
  ram.fill(0, at(BUF), at(BUF) + 1000);
  const w2 = req(OS_SAVE_OP.WRITE, 'b.dsg', 3);
  check('saves: write stores a copy of the buffer in the owner\'s map and tells it', w1.result === 0 && w1.out === 1000 && w2.result === 0 && owner.get('doomsav0.dsg')?.[999] === ((999 * 7) & 0xff) && owner.get('b.dsg')?.length === 3 && changes.join(' ') === 'doomsav0.dsg:1000 b.dsg:3', changes.join(' '));
  const r1 = req(OS_SAVE_OP.READ, 'doomsav0.dsg', 1000);
  let same = r1.result === 0 && r1.out === 1000;
  for (let i = 0; i < 1000; i++) same &&= ram[at(BUF) + i] === ((i * 7) & 0xff);
  check('saves: read copies the file into the buffer, out its length', same, JSON.stringify(r1));
  const small = req(OS_SAVE_OP.READ, 'doomsav0.dsg', 999);
  const missing = req(OS_SAVE_OP.READ, 'nothere.dsg', 100);
  check('saves: read into a smaller buffer is SMALL_BUFFER with the length in out; a missing file NOT_FOUND', small.result === OS_SAVE_ERROR.SMALL_BUFFER && small.out === 1000 && missing.result === OS_SAVE_ERROR.NOT_FOUND);
  const list = req(OS_SAVE_OP.LIST, '', 2 * OS_SAVE_RECORD_BYTES);
  const rec = (i: number) => String.fromCharCode(...ram.subarray(at(BUF) + i * 68, at(BUF) + i * 68 + 64)).replace(/\0.*$/s, '') + '=' + dv.getUint32(at(BUF) + i * 68 + 64, true);
  const listSmall = req(OS_SAVE_OP.LIST, '', 100);
  check('saves: list writes a record per file in name order (name padded to 64 bytes, then the length); a short buffer SMALL_BUFFER', list.result === 0 && list.out === 136 && rec(0) === 'b.dsg=3' && rec(1) === 'doomsav0.dsg=1000' && listSmall.result === OS_SAVE_ERROR.SMALL_BUFFER && listSmall.out === 136, `${rec(0)} ${rec(1)}`);
  const bad = [req(OS_SAVE_OP.WRITE, '', 1), req(OS_SAVE_OP.WRITE, '../x', 1), req(OS_SAVE_OP.WRITE, '.hidden', 1), req(OS_SAVE_OP.WRITE, 'a:b', 1), req(OS_SAVE_OP.WRITE, 'x'.repeat(64), 1), req(OS_SAVE_OP.WRITE, 'a.dsg.', 1), req(OS_SAVE_OP.WRITE, 'a.dsg ', 1), req(OS_SAVE_OP.WRITE, 'con.sav', 1), req(OS_SAVE_OP.WRITE, 'COM1', 1), req(9, 'a.dsg', 1), req(OS_SAVE_OP.WRITE, 'a.dsg', 16, 0x00001000), req(OS_SAVE_OP.WRITE, 'a.dsg', 8 << 20)];
  word(S + 4, 0x00002000);
  word(S + 8, 1);
  const badBlock = word(S + 12).readData;
  check('saves: bad names (a path, a leading or trailing dot, a trailing space, a reserved device name), an unknown op, a buffer or a block outside RAM are BAD_REQUEST; over 1 MB TOO_LARGE', bad.slice(0, 11).every((r) => r.result === OS_SAVE_ERROR.BAD_REQUEST) && bad[11].result === OS_SAVE_ERROR.TOO_LARGE && badBlock === OS_SAVE_ERROR.BAD_REQUEST && owner.size === 2, bad.map((r) => r.result).join(','));
  const big = req(OS_SAVE_OP.WRITE, 'big.dsg', OS_SAVE_MAX_BYTES);
  for (let i = owner.size; i < OS_SAVE_MAX_FILES; i++) req(OS_SAVE_OP.WRITE, `f${i}.dsg`, 1);
  const full = req(OS_SAVE_OP.WRITE, 'one-more.dsg', 1);
  const over = req(OS_SAVE_OP.WRITE, 'b.dsg', 5);
  check('saves: 1 MB is allowed; a 33rd file is FULL, rewriting one of the 32 is not', big.result === 0 && full.result === OS_SAVE_ERROR.FULL && over.result === 0 && owner.size === OS_SAVE_MAX_FILES && owner.get('b.dsg')!.length === 5);
  const rm = req(OS_SAVE_OP.REMOVE, 'b.dsg');
  const rm2 = req(OS_SAVE_OP.REMOVE, 'b.dsg');
  check('saves: remove deletes the file and tells the owner; again NOT_FOUND', rm.result === 0 && rm2.result === OS_SAVE_ERROR.NOT_FOUND && !owner.has('b.dsg') && changes[changes.length - 1] === 'b.dsg:gone');
  const e = [new SocTransaction(READ_TRANSACTION, S, 0, BYTE_ACCESS, 'test')];
  m.transact(e[0]);
  const hidden = new SocTransaction(WRITE_TRANSACTION, S + 8, 1, WORD_ACCESS, 'debug');
  hidden.hidden = true;
  const before = saves.requests;
  m.transact(hidden);
  check('saves: a byte access is accessTypeNotSupported; a hidden GO runs nothing', e[0].error === SocBusError.accessTypeNotSupported && saves.requests === before);
  m.reset();
  check('saves: a machine reset keeps the files (REQ and RESULT start over)', owner.has('doomsav0.dsg') && saves.files === owner && word(S + 4).readData === 0 && word(S + 12).readData === 0);
  check('machine T: no save store', new OsMachine({}).saves === null);
}

// ---------------------------------------------------------------- 3. the data file (a file in memory, bare mode)

{
  const MB = 1024 * 1024;
  const m = new OsMachine({ profile: PROFILE_V, ramBytes: 64 * MB, timebaseHz: 0 });
  const word = (a: number) => new DataView(m.ram.u8.buffer).getUint32(a - m.ram.base, true);
  const bytes = Uint8Array.from({ length: 5000 }, (_, i) => (i * 7 + 3) & 0xff);
  const ok = m.setDataFile({ bytes, name: 'test.wad' });
  const at = DATA_FILE_ADDRESS - m.ram.base;
  const placed = () => m.ram.u8.subarray(at, at + bytes.length).every((b, i) => b === bytes[i]);
  check('data file: placed at 0x8200_0000 at once', ok && m.dataFile?.name === 'test.wad' && placed());
  check('data file: the header at 0x81FF_FFF0 (magic 0x4C445357, the length)', DATA_FILE_HEADER === 0x81fffff0 && word(DATA_FILE_HEADER) === DATA_FILE_MAGIC && DATA_FILE_MAGIC === 0x4c445357 && word(DATA_FILE_HEADER + 4) === bytes.length, `${word(DATA_FILE_HEADER).toString(16)} ${word(DATA_FILE_HEADER + 4)}`);
  // a store into it changes the copy; a reset writes it again, as a program load does
  m.ram.u8[at] ^= 0xff;
  m.reset();
  check('data file: a reset writes it again', placed() && word(DATA_FILE_HEADER) === DATA_FILE_MAGIC);
  const image: ProgramImage = { entry: 0x80000000, chunks: [{ address: 0x80000000, data: Uint8Array.of(0x6f, 0, 0, 0), zeroFill: 0 }], sections: [], symbols: [] } as unknown as ProgramImage;
  const loaded = m.load(image);
  check('data file: survives a program load (beside the program)', loaded.ok && placed() && m.ram.u8[0] === 0x6f && m.dataFile?.bytes === bytes);
  // the largest that fits 64 MB: up to the top of the RAM; one byte more is refused and the old file stays
  const room = m.ram.base + m.ram.size - DATA_FILE_ADDRESS;
  check('data file: too large for the RAM is refused, the old one stays', room === 32 * MB && !m.setDataFile({ bytes: new Uint8Array(room + 1), name: 'big' }) && m.dataFile?.name === 'test.wad' && placed());
  check('data file: exactly to the top of the RAM fits', m.dataFileFits(room) && !m.dataFileFits(room + 1));
  check('data file: cleared, no header', m.setDataFile(null) && m.dataFile === null && word(DATA_FILE_HEADER) === 0 && m.ram.u8[at] === 0);
  const small = new OsMachine({ profile: PROFILE_V, ramBytes: 16 * MB, timebaseHz: 0 });
  check('data file: a 16 MB RAM does not reach 0x8200_0000', !small.setDataFile({ bytes: Uint8Array.of(1), name: 'x' }) && small.dataFile === null);
  const t = new OsMachine({});
  check('data file: profile T (RAM at 0x1000_0000) refuses it', !t.setDataFile({ bytes: Uint8Array.of(1), name: 'x' }));
  const linux = new OsMachine({ profile: PROFILE_V, ramBytes: 64 * MB, timebaseHz: 10_000_000, linux: true });
  linux.dataFile = { bytes: Uint8Array.of(1, 2, 3), name: 'forced' };
  linux.reset();
  check('data file: the Linux mode refuses it, and a reset there writes no header', !linux.setDataFile({ bytes: Uint8Array.of(1), name: 'x' }) && new DataView(linux.ram.u8.buffer).getUint32(DATA_FILE_HEADER - linux.ram.base, true) === 0);
}

// ---------------------------------------------------------------- the C programs

interface CompilerModule {
  readBuild(dir: string): unknown;
  buildArgs(build: unknown, o: { toolchainDir: string; sources: string[]; optimization?: string; output: string; target?: string }): string[];
  findClang(o: { settings?: { toolPaths?: { clang?: string } } }): { exe: string | null } | null;
}
const cc = createRequire(join(root, 'package.json'))(join(root, 'electron', 'rv32iCompiler.cjs')) as CompilerModule;
const build = cc.readBuild(toolchain);
const env = process.env.LDS_CLANG;
const clang = cc.findClang({ settings: env ? { toolPaths: { clang: resolve(env) } } : {} })?.exe ?? null;
const dir = mkdtempSync(join(tmpdir(), 'lds-os-machine-'));

function compile(file: string, extra: string[] = [], target = 't-m'): ProgramImage {
  const out = join(dir, `${file.replace(/\W/g, '_')}-${target}.elf`);
  const source = isAbsolute(file) ? file : join(programs, file);
  const args = [...cc.buildArgs(build, { toolchainDir: toolchain, sources: [source], optimization: '-O2', output: out, target }), ...extra];
  const r = spawnSync(clang!, args, { encoding: 'utf8' });
  const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) throw new Error(`compile ${file} failed:\n${log}`);
  if (log) throw new Error(`compile ${file}: warnings:\n${log}`);
  return programFromElf(readElf(new Uint8Array(readFileSync(out)), { machine: EM_RISCV, littleEndian: true }));
}

/** A program for profile V: toolchain/rv32i's crt0-v.S and lds-v.ld (RAM at 0x8000_0000, exit through the finisher) */
function compileV(file: string, extra: string[] = []): ProgramImage {
  const out = join(dir, `${file.replace(/\W/g, '_')}-v.elf`);
  const common = (build as { common: string[] }).common;
  const args = [...common, '-march=rv32im_zicsr_zifencei', '-mno-relax', '-O2', ...extra, '-T', join(toolchain, 'lds-v.ld'), join(toolchain, 'crt0-v.S'), join(programs, file), '-o', out];
  const r = spawnSync(clang!, args, { encoding: 'utf8' });
  const log = `${r.stdout ?? ''}${r.stderr ?? ''}`.trim();
  if (r.status !== 0) throw new Error(`compile ${file} failed:\n${log}`);
  if (log) throw new Error(`compile ${file}: warnings:\n${log}`);
  return programFromElf(readElf(new Uint8Array(readFileSync(out)), { machine: EM_RISCV, littleEndian: true }));
}

function machineV(image: ProgramImage, timebaseHz = 0): { m: OsMachine; out: number[] } {
  const m = new OsMachine({ profile: PROFILE_V, ramBytes: 1 << 20, timebaseHz });
  const out: number[] = [];
  m.onOutput = (b) => out.push(b);
  const r = m.load(image);
  if (!r.ok) throw new Error(`load failed at 0x${r.address.toString(16)} (${r.reason})`);
  return { m, out };
}

async function profileV(): Promise<void> {
  // tests/profile-v's own program: 16550 set-up, RX interrupts through the PLIC (source 10), the finisher
  {
    const pv = join(root, 'tests', 'profile-v');
    const out = join(dir, 'uart-v.elf');
    const common = (build as { common: string[] }).common;
    const r = spawnSync(clang!, [...common, '-march=rv32im_zicsr_zifencei', '-mno-relax', '-O2', '-T', join(toolchain, 'lds-v.ld'), join(toolchain, 'crt0-v.S'), join(pv, 'uart.c'), '-o', out], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(r.stderr);
    const image = programFromElf(readElf(new Uint8Array(readFileSync(out)), { machine: EM_RISCV, littleEndian: true }));
    const { m, out: said } = machineV(image);
    check('profile V: no ROM, RAM at 0x8000_0000, the program starts at its entry', m.rom === null && m.ram.base === 0x80000000 && m.core.pc === image.entry);
    runUntil(m, () => text(said).endsWith('ready\n'), 5_000_000);
    check('profile V: tests/profile-v/uart.c greets through the 16550', text(said) === 'hello from profile V\nready\n', JSON.stringify(text(said)));
    m.type([...toBytes('xyz')]);
    runUntil(m, () => m.exitCode !== null, 5_000_000);
    check('profile V: typed bytes reach it through the RX interrupt; the finisher ends it with code 0', text(said).endsWith('got: xyz\n') && m.exitCode === 0, `${JSON.stringify(text(said))} exit ${m.exitCode}`);
  }
  // the CLINT timer, both timebases
  const timer = compileV('timer_v.c');
  const want = 'tick 1\ntick 2\ntick 3\ntick 4\ntick 5\n';
  {
    const { m, out } = machineV(timer);
    const n = runUntil(m, () => m.exitCode !== null, 5_000_000);
    check('profile V: five CLINT timer interrupts (instruction timebase), WFI between them', text(out) === want && m.exitCode === 0 && n < 60_000, `${JSON.stringify(text(out))} exit ${m.exitCode} after ${n}`);
  }
  {
    const { m, out } = machineV(timer, 10_000_000);
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.start();
    host.drain(() => runner.status === 'stopped');
    // five periods of 10000 ticks at 10 MHz: 5 ms, most of it asleep (a line at 115200 baud takes 0.6 ms)
    check('profile V: on a 10 MHz real-time timebase the runner sleeps through WFI and the timer wakes it', text(out) === want && m.exitCode === 0 && runner.status === 'stopped' && host.slept > 0.3, `${JSON.stringify(text(out))} exit ${m.exitCode} ${runner.status} slept ${host.slept} ms`);
    runner.dispose();
  }
  // the finisher: reboot, then an exit code; input typed ahead waits in the machine
  {
    const { m, out } = machineV(compileV('reboot_v.c'));
    runUntil(m, () => text(out) === 'boot\n', 1_000_000);
    m.type([...toBytes('r')]);
    runUntil(m, () => text(out) === 'boot\nboot\n', 1_000_000);
    check('profile V: the finisher\'s reset reboots the machine and it runs on', text(out) === 'boot\nboot\n' && m.exitCode === null && m.core.runState === 'running', `${JSON.stringify(text(out))} ${m.core.runState}`);
    m.type([...toBytes('A')]);
    runUntil(m, () => m.exitCode !== null, 1_000_000);
    check('profile V: the finisher\'s fail gives the exit code', m.exitCode === 65, `exit ${m.exitCode}`);
  }
  // display_v.c: a palette and a pattern, PRESENT; then key events through the keyboard's interrupt
  {
    const { m, out } = machineV(compileV('display_v.c'));
    const disp = m.display!;
    runUntil(m, () => disp.presents > 0 || m.exitCode !== null, 5_000_000);
    const frameBad = (() => {
      for (let y = 0; y < 200; y++)
        for (let x = 0; x < 320; x++) {
          const c = (3 * x + 7 * y) & 255;
          const p = 4 * (y * 320 + x);
          const f = disp.frame;
          if (f[p] !== c || f[p + 1] !== 255 - c || f[p + 2] !== (c ^ 0x5a) || f[p + 3] !== 255) return `(${x}, ${y}): ${[...f.slice(p, p + 4)].join(',')} want index ${c}`;
        }
      return '';
    })();
    check('display_v.c: after its PRESENT the frame is palette[(3x + 7y) & 255] (byte, half and word rows)', disp.presents === 1 && frameBad === '', `presents ${disp.presents} ${frameBad} ${JSON.stringify(text(out))} exit ${m.exitCode}`);
    runUntil(m, () => text(out).endsWith('ready\n') || m.exitCode !== null, 5_000_000);
    check('display_v.c: a pixel written after PRESENT is in the pixels, not in the frame', text(out) === 'presented\nready\n' && disp.pixels[0] === 7 && disp.frame[0] === 0 && disp.presents === 1, `${JSON.stringify(text(out))} pixel ${disp.pixels[0]} frame ${disp.frame[0]}`);
    // asleep in WFI: two events, run a while, then four more at once
    runUntil(m, () => false, 20_000);
    m.keyEvent(hidUsageOf('KeyA'), true);
    m.keyEvent(hidUsageOf('KeyA'), false);
    runUntil(m, () => m.keyboard!.pending === 0, 100_000);
    const first = m.keyboard!.pending === 0 && m.exitCode === null;
    m.keyEvent(hidUsageOf('ArrowUp'), true);
    m.keyEvent(hidUsageOf('Space'), true);
    m.keyEvent(hidUsageOf('ArrowUp'), false);
    m.keyEvent(hidUsageOf('Space'), false);
    runUntil(m, () => m.exitCode !== null, 5_000_000);
    check('display_v.c: the key events come in through PLIC source 12, in order, with their down bits; exit 0', first && text(out) === 'presented\nready\nd04 u04 d52 d2c u52 u2c\n' && m.exitCode === 0, `first ${first} ${JSON.stringify(text(out))} exit ${m.exitCode}`);
  }
}

async function cPrograms(): Promise<void> {
  // ---- hello on the UART
  {
    const { m, out } = machineWith(compile('hello.c'));
    runUntil(m, () => text(out).endsWith('name? '));
    // the program polls the UART for a while: the speed of a loop of device loads
    const t0 = hrNow();
    const n = runUntil(m, () => false, 5_000_000);
    console.log(`     hello.c polling the UART: ${(n / (hrNow() - t0) / 1000).toFixed(1)} MIPS`);
    m.type([...toBytes('Ada\r')]);
    runUntil(m, () => m.exitCode !== null);
    check('hello.c: the greeting, the line typed back, EXIT', text(out) === 'Hello from the OS machine!\nname? Ada\nhi Ada (3)\n' && m.exitCode === 3, JSON.stringify(text(out)) + ` exit ${m.exitCode}`);
  }

  // ---- timer.c (tests/rv32i-c) on the instruction timebase, then on a real-time 1 MHz one
  const timer = compile(join(root, 'tests', 'rv32i-c', 'programs', 'timer.c'));
  const timerWant = 'ticks 3 soft 1 other 0\ntime ok, late ok\ntime csr ok\n';
  {
    const { m, out } = machineWith(timer);
    runUntil(m, () => m.exitCode !== null);
    check('timer.c: instruction timebase', text(out) === timerWant && m.exitCode === 0, JSON.stringify(text(out)) + ` exit ${m.exitCode} ${JSON.stringify(m.core.halt)}`);
  }
  {
    const { m, out } = machineWith(timer, 1_000_000);
    const host = new FakeHost(20); // the machine at 20 MIPS: 20 instructions a tick
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.start();
    host.drain(() => runner.status === 'stopped');
    const mtime = m.timer.mtime;
    check('timer.c: real-time timebase at 1 MHz (a clock at 20 MIPS)', text(out) === timerWant && m.exitCode === 0 && Math.abs(mtime - runner.executed / 20) < 2000, JSON.stringify(text(out)) + ` exit ${m.exitCode} mtime ${mtime} executed ${runner.executed}`);
  }

  // ---- wfi.c: the runner sleeps instead of spinning
  const wfi = compile('wfi.c');
  {
    const { m, out } = machineWith(wfi);
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.start();
    host.drain(() => runner.status === 'stopped');
    check('wfi.c: instruction timebase, MTIME skips to each deadline', text(out) === 'ticks 10 mtime far\n' && runner.executed < 20000 && m.timer.mtime >= 1_000_000, `${JSON.stringify(text(out))} executed ${runner.executed} mtime ${m.timer.mtime}`);
  }
  {
    const { m, out } = machineWith(wfi, 1_000_000);
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    let waits = 0;
    runner.onChange = () => {
      if (runner.status === 'waiting') waits++;
    };
    runner.start();
    host.drain(() => runner.status === 'stopped');
    check('wfi.c: real-time timebase, the runner waits (about 1 s asleep)', text(out) === 'ticks 10 mtime far\n' && waits >= 10 && host.slept > 900 && runner.executed < 50000, `${JSON.stringify(text(out))} waits ${waits} slept ${host.slept.toFixed(0)} ms executed ${runner.executed}`);
  }

  // ---- uartirq.c: typed while asleep in WFI, taken in the PLIC interrupt
  {
    const { m, out } = machineWith(compile('uartirq.c'));
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.start();
    host.drain(() => text(out) === 'ready\n' && runner.status === 'waiting');
    const asleep = runner.status === 'waiting';
    runner.type([...toBytes('abcq')]);
    host.drain(() => runner.status === 'stopped');
    check('uartirq.c: asleep in WFI, woken by the typed bytes through the PLIC', asleep && text(out) === 'ready\ngot abcq irqs ok\n' && m.exitCode === 0, `asleep ${asleep} ${JSON.stringify(text(out))} exit ${m.exitCode}`);
  }

  // ---- the Mini RTOS sample, typed at
  {
    const source = join(dir, 'miniRtos.c');
    writeFileSync(source, MINI_RTOS_C);
    const { m, out } = machineWith(compile(source));
    const PROMPT = '\n> ';
    const say = (line: string): string => {
      const before = out.length;
      m.type([...toBytes(line + '\r')]);
      runUntil(m, () => m.inputPending() === 0 && out.length > before && text(out).endsWith(PROMPT), 20_000_000);
      return text(out.slice(before));
    };
    runUntil(m, () => text(out).endsWith(PROMPT), 20_000_000);
    check('Mini RTOS: the greeting', text(out) === "Mini RTOS: 5 tasks. Type 'help'." + PROMPT, JSON.stringify(text(out)));
    runUntil(m, () => false, 10000 * 2); // two seconds of LDS_TASK_HZ cycles
    const help = say('help');
    check('Mini RTOS: help', help.startsWith('help\nps        the tasks\n') && help.endsWith('primes    the primes found\n> '), JSON.stringify(help));
    const echo = say('echo hello  world');
    check('Mini RTOS: echo', echo === 'echo hello  world\nhello  world\n> ', JSON.stringify(echo));
    const ps = say('ps');
    const rows = ps.split('\n').slice(2, -1);
    check('Mini RTOS: ps lists the six tasks', ps.startsWith('ps\nID NAME    STATE STACK     CPU\n') && rows.length === 6 && /shell/.test(rows[1]) && /primes/.test(rows[5]), JSON.stringify(ps));
    const kill = say('kill 2');
    const ps2 = say('ps');
    check('Mini RTOS: kill 2, then ps without the counter', kill === 'kill 2\nkilled 2 (count)\n> ' && !ps2.includes('count') && ps2.split('\n').length === 8, JSON.stringify(kill + ps2));
    const up = say('uptime');
    check('Mini RTOS: uptime from CYCLES (= MTIME)', /^uptime\nup \d+\.\d s \(\d+ cycles at 10000 Hz\)\n\d+ task switches\n> $/.test(up), JSON.stringify(up));
  }

  // ---- speed.c: the same output as Rv32imCore on the reference bus, then the machine's speed
  {
    const image = compile('speed.c');
    const ref = (() => {
      const rom = new Uint8Array(RV32I_ROM_BYTES);
      const ram = new Uint8Array(RV32I_RAM_BYTES);
      for (const ch of image.chunks) {
        if (ch.address >>> 28 === RV32I_RAM_BASE >>> 28) ram.set(ch.data, ch.address - RV32I_RAM_BASE);
        else rom.set(ch.data, ch.address);
      }
      const bus = new TaskBus(rom, ram);
      const core = new Rv32imCore(bus);
      core.reset(image.entry);
      core.toggleRun();
      const t0 = hrNow();
      let n = 0;
      while (!bus.exited && core.runState === 'running' && n < 400_000_000) n += core.run(100000).executed;
      return { tty: String.fromCharCode(...bus.tty), n, ms: hrNow() - t0 };
    })();
    const runs: number[] = [];
    let same = true;
    let executed = 0;
    for (let rep = 0; rep < 3; rep++) {
      const { m, out } = machineWith(image);
      m.core.toggleRun();
      const t0 = hrNow();
      let n = 0;
      while (m.exitCode === null && m.core.runState === 'running') n += m.run(100000).executed;
      const ms = hrNow() - t0;
      runs.push(n / ms / 1000);
      executed = n;
      same &&= text(out) === ref.tty && m.exitCode === 0;
    }
    check('speed.c: the output of Rv32imCore on the reference bus', same && ref.tty.startsWith('sum '), `ref ${JSON.stringify(ref.tty)}`);
    const best = Math.max(...runs);
    console.log(`     speed.c: ${executed} instructions; OS machine ${runs.map((r) => r.toFixed(1)).join(' / ')} MIPS (best ${best.toFixed(1)}), Rv32imCore on the reference bus ${(ref.n / ref.ms / 1000).toFixed(1)} MIPS`);
    check('speed: at least 8 MIPS headless (aim 20+)', best >= 8, `${best.toFixed(1)} MIPS`);

    // the runner's slices: the speed readout, and how much of the time the run took at duty 0.7
    const { m } = machineWith(compile('speed.c', ['-DROUNDS=400']));
    const real: OsRunnerHost = {
      now: hrNow,
      schedule: (fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => clearTimeout(id);
      },
    };
    const duty = Number(process.env.OS_DUTY ?? 0.8);
    const runner = new OsRunner(m, real, { sliceMs: 15, duty });
    runner.start();
    await sleep(1500);
    const mips = runner.mips;
    runner.pause();
    console.log(`     runner (slices of 15 ms, duty ${duty}): ${mips.toFixed(1)} MIPS shown`);
    check('runner: a speed readout while running, 0 when paused', mips > 1 && runner.mips === 0 && runner.status === 'paused', `${mips}`);
  }

  // ---- the runner's controls and the GDB stub on the machine
  {
    const image = compile(join(root, 'tests', 'rv32i-c', 'programs', 'timer.c'));
    // the handler's second instruction: an interrupt enters the handler and runs its first instruction in one tick
    // (LDS-M profile §5), so a check before each instruction never sees the pc at the entry
    const handler = (image.symbols.find((s) => s.name === 'lds_trap_handler')!.address + 4) >>> 0;
    const { m, out } = machineWith(image);
    const host = new FakeHost(20);
    const runner = new OsRunner(m, host);
    host.runner = runner;
    runner.step();
    runner.step();
    check('runner: step runs one instruction at a time while paused', runner.executed === 2 && m.core.pc === (image.entry + 8) >>> 0 && runner.status === 'paused', `pc 0x${m.core.pc.toString(16)}`);
    let hits = 0;
    runner.gate = () => m.core.pc === handler && ++hits > 0;
    runner.start();
    host.drain(() => runner.status !== 'running');
    check('runner: the gate stops before the instruction', runner.status === 'paused' && m.core.pc === handler && hits === 1, `${runner.status} pc 0x${m.core.pc.toString(16)}`);
    runner.gate = null;
    out.length = 0;
    runner.reset();
    check('runner: reset goes back to the entry, paused', m.core.pc === image.entry && runner.executed === 0 && runner.status === 'paused' && out.length === 0);

    // GDB: a real-time host (the stub polls the free run)
    const real: OsRunnerHost = {
      now: hrNow,
      schedule: (fn, ms) => {
        const id = setTimeout(fn, ms);
        return () => clearTimeout(id);
      },
    };
    const live = new OsRunner(m, real);
    let rx = '';
    const stub = new GdbStub(osMachineGdbTarget(live), { send: (b) => (rx += fromBytes(b)) });
    const packet = async (data: string, ms = 5000): Promise<string> => {
      rx = '';
      stub.receive(toBytes(framePacket(data)));
      const until = hrNow() + ms;
      for (;;) {
        const s = rx.replace(/^[+-]+/, '');
        const end = s.indexOf('#');
        if (s.startsWith('$') && end > 0 && s.length >= end + 3) {
          stub.receive(toBytes('+'));
          return s.slice(1, end);
        }
        if (hrNow() > until) return `(no reply to ${data})`;
        await sleep(2);
      }
    };
    await packet('QStartNoAckMode');
    const z = await packet(`Z0,${handler.toString(16)},4`);
    const stop = await packet('c');
    const pcHex = /20:([0-9a-f]{8});/.exec(stop)?.[1];
    const pc = pcHex ? le32OfHex(pcHex) : null;
    const mcause = await packet(`p${(65 + 0x342).toString(16)}`);
    check('gdb: a breakpoint in the trap handler, continue stops there; mcause is the timer interrupt', z === 'OK' && /^T05/.test(stop) && stop.includes('swbreak') && pc === handler && le32OfHex(mcause) === 0x80000007, `${z} ${stop} mcause ${mcause}`);
    await packet(`z0,${handler.toString(16)},4`);
    const end = await packet('c');
    check('gdb: continue to the end: exit code 0, the program ran on the machine', end === 'W00' && text(out) === timerWant, `${end} ${JSON.stringify(text(out))}`);
    stub.close();
    live.dispose();
  }
}

try {
  if (!clang) console.log('SKIP the C programs: no clang found (install LLVM, put it on PATH, or set LDS_CLANG)');
  else {
    await cPrograms();
    await profileV();
  }
} catch (e) {
  failed++;
  console.log(`FAIL ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} passed`);
process.exitCode = failed ? 1 : 0;
