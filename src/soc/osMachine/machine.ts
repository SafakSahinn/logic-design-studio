// The OS machine (v4 phase C, track C1; docs/design/os-machine.md): a whole computer in one behavioural model, not
// clocked by a circuit. Rv32imCore (RV32IM + Zicsr + Zifencei, M mode) on a bus of its own: a flat ROM and RAM, each
// one ArrayBuffer with typed-array views, routed first and without any lookup, then the profile's device table (the
// timer, the PLIC, the console UART, ...). Program loading, the console (typed bytes in, the program's bytes out),
// the end of the program (an exit register) and the timebase of MTIME live here; the free run in time slices is
// runner.ts.
//
// Timebase: 0 = instruction cycles (MTIME + 1 per instruction, the core counts, as profile T on the template: a run is
// deterministic), otherwise a rate in Hz: the owner sets MTIME from real time (setRealTime) between batches.
import { BYTE_ACCESS, HALF_WORD_ACCESS, READ_TRANSACTION, SocBusError, SocTransaction, WRITE_TRANSACTION } from '../bus/transaction';
import { Rv32imCore, type RunResult } from '../rv32im/cpu';
import type { Rv32imClint } from '../rv32im/clint';
import { MAX_IRQS, type Rv32imPlic } from '../rv32im/plic';
import type { ProgramImage } from '../program';
import type { OsDevice, OsMachineContext, OsProfile } from './device';
import { PROFILE_T } from './profileT';

export interface OsMachineOptions {
  profile?: OsProfile;
  /** ROM / RAM sizes in bytes (clamped to the profile's range, rounded up to 4 KB) */
  romBytes?: number;
  ramBytes?: number;
  /** 0: MTIME counts instructions; else its rate in Hz (real time, set by the owner) */
  timebaseHz?: number;
  /** Typed bytes kept at most (older ones are dropped) */
  inputLimit?: number;
}

export type OsLoadResult = { ok: true; bytes: number } | { ok: false; address: number; reason: 'outside' | 'empty' };

const PAGE = 4096;
const roundUp = (n: number) => Math.ceil(n / PAGE) * PAGE;
const clampSize = (n: number | undefined, min: number, max: number, fallback: number) =>
  roundUp(Math.min(max, Math.max(min, Number.isFinite(n) ? Math.trunc(n as number) : fallback)));

/** A flat memory: one buffer with byte, half-word and word views (little-endian, as every JS engine's host) */
class FlatMemory {
  readonly base: number;
  readonly size: number;
  readonly writable: boolean;
  readonly u8: Uint8Array;
  readonly u16: Uint16Array;
  readonly u32: Uint32Array;
  constructor(base: number, size: number, writable: boolean) {
    this.base = base >>> 0;
    this.size = size;
    this.writable = writable;
    const buffer = new ArrayBuffer(size);
    this.u8 = new Uint8Array(buffer);
    this.u16 = new Uint16Array(buffer);
    this.u32 = new Uint32Array(buffer);
  }
}

export class OsMachine implements OsMachineContext {
  readonly profile: OsProfile;
  readonly core: Rv32imCore;
  readonly timer: Rv32imClint;
  readonly plic: Rv32imPlic;
  readonly rom: FlatMemory | null;
  readonly ram: FlatMemory;
  readonly devices: readonly OsDevice[];
  /** Devices with an interrupt line */
  private readonly irqDevices: readonly OsDevice[];
  private readonly devBase: Uint32Array;
  private readonly devSize: Uint32Array;
  private readonly resetVector: number;
  private readonly poll: ((executed: number) => void) | null;
  private timebase: number;
  /** The program asked for a reboot: reset at the end of the run batch */
  private rebootPending = false;
  /** The loaded program (written again on every reset) */
  program: ProgramImage | null = null;
  /** The program's exit code once it wrote the exit register, else null */
  exitCode: number | null = null;
  /** The last value of the OUT register */
  out = 0;
  /** Called with every byte the program sends to the console */
  onOutput: ((byte: number) => void) | null = null;
  private input: number[] = [];
  private inputHead = 0;
  private readonly inputLimit: number;
  private readonly irqLevels: boolean[];
  /** The lines' levels at the last updateIrqs (bit n - 1 = source n) */
  private irqMask = 0;

  constructor(options: OsMachineOptions = {}) {
    const profile = options.profile ?? PROFILE_T;
    this.profile = profile;
    this.rom = profile.rom ? new FlatMemory(profile.rom.base, clampSize(options.romBytes, PAGE, profile.rom.maxBytes, profile.rom.defaultBytes), profile.rom.writable) : null;
    this.ram = new FlatMemory(profile.ram.base, clampSize(options.ramBytes, PAGE, profile.ram.maxBytes, profile.ram.defaultBytes), profile.ram.writable);
    this.timebase = Math.max(0, Math.trunc(options.timebaseHz ?? 0));
    this.inputLimit = Math.max(16, options.inputLimit ?? 65536);
    this.irqLevels = new Array(MAX_IRQS).fill(false);
    const map = profile.build(this, this.timebase === 0 ? 'instructions' : 'external');
    this.timer = map.timer;
    this.plic = map.plic;
    this.poll = map.poll ?? null;
    this.devices = map.devices;
    this.resetVector = map.resetVector >>> 0;
    this.irqDevices = map.devices.filter((d) => d.irqSource !== undefined && d.irqLevel);
    this.devBase = Uint32Array.from(map.devices, (d) => d.startAddress() >>> 0);
    this.devSize = Uint32Array.from(map.devices, (d) => d.sizeInBytes() >>> 0);
    this.core = new Rv32imCore({ transact: (t) => this.transact(t), master: () => 'cpu' });
    this.core.attachTimer(this.timer);
    this.core.resetVector = this.resetVector;
    // a device that drives its PLIC source itself (plic.setSource) reaches MEIP this way
    this.plic.onOutputs = (meip) => {
      this.core.csr.meip = meip;
    };
    this.reset();
  }

  // ---- the bus

  /** Routes one transaction: the RAM, then the ROM, then the device table; nothing there is a bus error */
  transact(t: SocTransaction): void {
    const a = t.address;
    const ram = this.ram;
    let o = (a - ram.base) >>> 0;
    if (o < ram.size) {
      if ((t.type & WRITE_TRANSACTION) !== 0) {
        const v = t.writeData;
        if (t.access === BYTE_ACCESS) ram.u8[o] = v;
        else if (t.access === HALF_WORD_ACCESS) ram.u16[o >>> 1] = v;
        else ram.u32[o >>> 2] = v;
      } else t.readData = t.access === BYTE_ACCESS ? ram.u8[o] : t.access === HALF_WORD_ACCESS ? ram.u16[o >>> 1] : ram.u32[o >>> 2];
      return;
    }
    const rom = this.rom;
    if (rom !== null) {
      o = (a - rom.base) >>> 0;
      if (o < rom.size) {
        if ((t.type & WRITE_TRANSACTION) !== 0) {
          // the loader and the debugger (hidden transactions) may write the ROM, the program may not
          if (!rom.writable && !t.hidden) {
            t.error = SocBusError.readOnlyAccess;
            return;
          }
          const v = t.writeData;
          if (t.access === BYTE_ACCESS) rom.u8[o] = v;
          else if (t.access === HALF_WORD_ACCESS) rom.u16[o >>> 1] = v;
          else rom.u32[o >>> 2] = v;
        } else t.readData = t.access === BYTE_ACCESS ? rom.u8[o] : t.access === HALF_WORD_ACCESS ? rom.u16[o >>> 1] : rom.u32[o >>> 2];
        return;
      }
    }
    const base = this.devBase;
    const size = this.devSize;
    for (let i = 0; i < base.length; i++) {
      if (((a - base[i]) >>> 0) < size[i]) {
        const d = this.devices[i];
        d.handle(t);
        // the PLIC's own registers (claim, complete, enable) change MEIP; another device only through its line
        if (d === this.plic) this.updateIrqs();
        else this.sampleIrqs();
        return;
      }
    }
    t.error = SocBusError.noResponse;
  }

  /** A byte as the program would load it, without side effects (listings, memory views); undefined on a bus error */
  peekByte(address: number): number | undefined {
    const t = new SocTransaction(READ_TRANSACTION, address >>> 0, 0, BYTE_ACCESS, 'debug');
    t.hidden = true;
    this.transact(t);
    return t.error === SocBusError.none ? t.readData & 0xff : undefined;
  }

  // ---- interrupts

  /** The PLIC follows the devices' interrupt lines; mip.MEIP follows the PLIC */
  updateIrqs(): void {
    const devs = this.irqDevices;
    if (devs.length !== 0) {
      const levels = this.irqLevels;
      let mask = 0;
      for (const d of devs) {
        const on = d.irqLevel!();
        levels[d.irqSource! - 1] = on;
        if (on) mask |= 1 << (d.irqSource! - 1);
      }
      this.irqMask = mask;
      this.plic.updateIrqs(levels);
    }
    this.core.csr.meip = this.plic.interruptPending;
  }

  /** updateIrqs() only when a line changed since the last time (a device polled in a loop costs no PLIC update) */
  private sampleIrqs(): void {
    const devs = this.irqDevices;
    let mask = 0;
    for (let i = 0; i < devs.length; i++) if (devs[i].irqLevel!()) mask |= 1 << (devs[i].irqSource! - 1);
    if (mask !== this.irqMask) this.updateIrqs();
  }

  // ---- OsMachineContext (what the devices call)

  output(byte: number): void {
    this.onOutput?.(byte & 0xff);
  }
  inputReady(): boolean {
    return this.inputHead < this.input.length;
  }
  inputPending(): number {
    return this.input.length - this.inputHead;
  }
  takeInput(): number {
    if (this.inputHead >= this.input.length) return -1;
    const b = this.input[this.inputHead++];
    if (this.inputHead > 4096 && this.inputHead * 2 > this.input.length) {
      this.input = this.input.slice(this.inputHead);
      this.inputHead = 0;
    }
    return b;
  }
  exit(code: number): void {
    this.exitCode = code | 0;
    // the core stops after this instruction (run() returns 'halt')
    this.core.runState = 'stopped';
  }
  setOut(value: number): void {
    this.out = value >>> 0;
  }
  reboot(): void {
    this.rebootPending = true;
    this.core.runState = 'stopped';
  }

  /** Bytes typed into the console (oldest dropped past the input limit) */
  type(bytes: readonly number[]): void {
    for (const b of bytes) this.input.push(b & 0xff);
    const over = this.input.length - this.inputHead - this.inputLimit;
    if (over > 0) this.inputHead += over;
    this.poll?.(0);
    this.updateIrqs();
  }

  // ---- timebase

  /** 0: instruction cycles; else Hz (MTIME then follows setRealTime) */
  get timebaseHz(): number {
    return this.timebase;
  }

  setTimebase(hz: number): void {
    this.timebase = Math.max(0, Math.trunc(hz) || 0);
    this.timer.setTimebase(this.timebase === 0 ? 'instructions' : 'external');
  }

  // ---- program and reset

  /** Writes the program into the ROM / RAM and resets the machine to its entry point (stopped) */
  load(image: ProgramImage): OsLoadResult {
    if (image.chunks.length === 0) return { ok: false, address: image.entry >>> 0, reason: 'empty' };
    for (const ch of image.chunks) {
      const end = ch.address + ch.data.length + ch.zeroFill;
      if (!this.regionOf(ch.address, end)) return { ok: false, address: ch.address >>> 0, reason: 'outside' };
    }
    this.program = image;
    this.core.breakpoints.clear();
    this.core.entryPoint = image.entry >>> 0;
    this.reset();
    let bytes = 0;
    for (const ch of image.chunks) bytes += ch.data.length + ch.zeroFill;
    return { ok: true, bytes };
  }

  /** Forgets the program: the memories are cleared and the core starts at the reset vector */
  unload(): void {
    this.program = null;
    this.core.clearProgram();
    this.reset();
  }

  private regionOf(start: number, end: number): FlatMemory | null {
    for (const m of [this.ram, this.rom]) if (m && start >= m.base && end <= m.base + m.size) return m;
    return null;
  }

  private writeImage(): void {
    this.ram.u8.fill(0);
    this.rom?.u8.fill(0);
    if (!this.program) return;
    for (const ch of this.program.chunks) {
      const m = this.regionOf(ch.address, ch.address + ch.data.length + ch.zeroFill)!;
      const o = ch.address - m.base;
      m.u8.set(ch.data, o);
      m.u8.fill(0, o + ch.data.length, o + ch.data.length + ch.zeroFill);
    }
  }

  /** Power-on reset: memories hold the program again, the core, the timer, the PLIC and the devices start over */
  reset(): void {
    this.writeImage();
    this.timer.reset();
    this.plic.reset();
    for (const d of this.devices) d.reset?.();
    this.exitCode = null;
    this.rebootPending = false;
    this.out = 0;
    this.input = [];
    this.inputHead = 0;
    this.core.reset();
    this.updateIrqs();
  }

  // ---- running

  /** Executes up to `n` instructions (the core must be running: core.toggleRun) */
  run(n: number): RunResult {
    const r = this.core.run(n);
    this.poll?.(r.executed);
    if (this.rebootPending) {
      // a reboot keeps the program and the typed input that has not been read yet, and runs on
      const input = this.input.slice(this.inputHead);
      this.reset();
      this.input = input;
      this.poll?.(0);
      this.updateIrqs();
      this.core.toggleRun();
      return { executed: r.executed, reason: 'limit' };
    }
    return r;
  }

  /** Real-time timebase: MTIME becomes `ticks` (never backwards) */
  setRealTime(ticks: number): void {
    if (ticks > this.timer.mtime) this.timer.setTime(ticks);
  }

  /** MTIMECMP when one is set (below all ones), else null */
  get timerDeadline(): number | null {
    const cmp = this.timer.mtimecmp;
    if (cmp >= 2 ** 64 - 1) return null;
    return cmp;
  }
}
