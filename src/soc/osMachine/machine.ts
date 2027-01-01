// The OS machine (v4 phase C, track C1; docs/design/os-machine.md): a whole computer in one behavioural model, not
// clocked by a circuit. Rv32imCore (RV32IM + Zicsr + Zifencei, M mode) on a bus of its own: a flat ROM and RAM, each
// one ArrayBuffer with typed-array views, routed first and without any lookup, then the profile's device table (the
// timer, the PLIC, the console UART, ...). Program loading, the console (typed bytes in, the program's bytes out),
// the end of the program (an exit register) and the timebase of MTIME live here; the free run in time slices is
// runner.ts.
//
// Timebase: 0 = instruction cycles (MTIME + 1 per instruction, the core counts, as profile T on the template: a run is
// deterministic), otherwise a rate in Hz: the owner sets MTIME from real time (setRealTime) between batches.
// Devices with time of their own (profile V's 16550) run on now() = MTIME over its rate (the profile's idleHz on the
// instruction timebase): run(n) polls them before and after the batch and, on the instruction timebase, ends the
// batch at their next interrupt event (one a register access sets up within the batch stops the core after that
// instruction, and run(n) goes on from there); a WFI sleep ends there too (timerDeadline); when the core stops the board runs
// on until they are done (settle: the console's last character reaches the terminal).
// The core: RV32IM on profile T; RV32IMA (M-mode with the A extension) on profile V's bare mode.
//
// Linux mode (v4 phase E, track E1; profile V only): the core is RV32IMA with M, S and U modes (RV32IMA_SU), the
// PLIC's S context drives mip.SEIP, and the built-in SBI (sbi.ts) is the M-mode layer. Every reset boots the loaded
// payload (a kernel Image or an ELF) in S-mode with a device tree made for this machine (linuxBoot.ts) at the top of
// the RAM and the initramfs, if one is set, below it: a0 = 0 (the hart id), a1 = the device tree's address.
//
// The data file (os-machine.md "A file in memory"): a bare program has no disk, so the owner may hand the machine one
// file (setDataFile). Every reset in the bare mode writes its bytes into the RAM at DATA_FILE_ADDRESS (0x8200_0000)
// and a header at DATA_FILE_HEADER (0x81FF_FFF0, just below): word 0 DATA_FILE_MAGIC ("LDSW" read as a little-endian
// word, 0x4C44_5357), word 1 the file's length in bytes. A program finds the file there (a magic that is not
// DATA_FILE_MAGIC: no file) and reads it as memory; a store into it changes the copy until the next reset. The RAM
// must reach DATA_FILE_ADDRESS + the length (profile V with 64 MB: 32 MB at most); the Linux mode does not take one
// (it has its initramfs).
//
// Pins (track O, os-machine.md §9): the profile's GPIO port (gpio) and the external IRQ inputs (PLIC sources
// LDS_EXT_IRQ_BASE..). The owner sets their inputs between run batches (setGpioInputs, setIrqInputs) and hears of a
// change of the port's outputs (onPinsChange). With yieldOnPins set (OsRunner's pin sync, os-machine.md §9 "Latency")
// such a change also ends the run batch right after the instruction that made it (run() returns, pinsYielded() says
// why), so the owner can let the circuit see every output level before the program goes on.
import { BYTE_ACCESS, HALF_WORD_ACCESS, READ_TRANSACTION, SocBusError, SocTransaction, WRITE_TRANSACTION } from '../bus/transaction';
import { Rv32imCore, RV32IMA, RV32IMA_SU, type RunResult } from '../rv32im/cpu';
import type { Rv32imClint } from '../rv32im/clint';
import { MAX_IRQS, type Rv32imPlic } from '../rv32im/plic';
import { LDS_EXT_IRQ_BASE, LDS_EXT_IRQS } from '../sifiveGpio/layout';
import type { SifiveGpio } from '../sifiveGpio/sifiveGpio';
import { Uart16550 } from '../uart16550/uart16550';
import type { ProgramImage } from '../program';
import type { OsDevice, OsMachineContext, OsProfile } from './device';
import type { OsAudio } from './audio';
import type { OsDisplay } from './display';
import type { OsKeyboard } from './keyboard';
import type { OsSaveStore } from './saveStore';
import { PROFILE_T } from './profileT';
import { BuiltinSbi } from './sbi';
import { LINUX_DEFAULT_BOOTARGS, isElf, linuxBootLayout, linuxImageProgram, parseLinuxImage, type LinuxBootLayout, type LinuxImageError } from './linuxBoot';
import { EM_RISCV, readElf } from '../elf/reader';
import { programFromElf } from '../program';

export interface OsMachineOptions {
  profile?: OsProfile;
  /** ROM / RAM sizes in bytes (clamped to the profile's range, rounded up to 4 KB) */
  romBytes?: number;
  ramBytes?: number;
  /** 0: MTIME counts instructions; else its rate in Hz (real time, set by the owner) */
  timebaseHz?: number;
  /** Typed bytes kept at most (older ones are dropped) */
  inputLimit?: number;
  /** Linux mode: S / U modes, Sv32, the A extension and the built-in SBI; the payload boots in S-mode (profile V) */
  linux?: boolean;
}

export type OsLoadResult = { ok: true; bytes: number } | { ok: false; address: number; reason: 'outside' | 'empty' };

/** What the Linux mode boots with besides the payload */
export interface OsBootConfig {
  /** chosen/bootargs */
  bootargs: string;
  /** An initramfs (cpio, gzip-compressed or not), null for none */
  initrd: Uint8Array | null;
}

/** Where a data file's bytes go in the RAM (the bare mode) */
export const DATA_FILE_ADDRESS = 0x8200_0000;
/** Where its header goes: word 0 DATA_FILE_MAGIC, word 1 the length in bytes */
export const DATA_FILE_HEADER = 0x81ff_fff0;
/** The header's magic ("LDSW" as a little-endian word) */
export const DATA_FILE_MAGIC = 0x4c44_5357;

/** A file in memory for a bare program (setDataFile) */
export interface OsDataFile {
  bytes: Uint8Array;
  name: string;
}

const PAGE = 4096;
/** MTIME's nominal rate on the instruction timebase for a profile without idleHz (profile T): QEMU virt's 10 MHz */
const INSTRUCTION_TIMEBASE_HZ = 10_000_000;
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
  /** The built-in SBI of the Linux mode, null otherwise */
  readonly sbi: BuiltinSbi | null;
  /** The GPIO port of the part's pins (null: the profile has none) */
  readonly gpio: SifiveGpio | null;
  /** The display (profile V), null when the profile has none */
  readonly display: OsDisplay | null;
  /** The keyboard (profile V), null when the profile has none */
  readonly keyboard: OsKeyboard | null;
  /** The sound output (profile V), null when the profile has none */
  readonly audio: OsAudio | null;
  /** The save store (profile V), null when the profile has none */
  readonly saves: OsSaveStore | null;
  /** Called when the GPIO port's outputs change (gpio.outputs()) */
  onPinsChange: (() => void) | null = null;
  /** A change of the GPIO port's outputs by the program ends the run batch after its instruction */
  yieldOnPins = false;
  /** The last run batch ended for a change of the outputs (taken by pinsYielded) */
  private pinsYield = false;
  /** The external IRQ inputs' levels (bit i = IRQ i) */
  private irqInputs = 0;
  /** The Linux mode's boot configuration (applies at the next load / reset) */
  boot: OsBootConfig = { bootargs: LINUX_DEFAULT_BOOTARGS, initrd: null };
  /** The data file every reset puts into the RAM (the bare mode), null for none */
  dataFile: OsDataFile | null = null;
  /** Where the last boot put the device tree and the initramfs (Linux mode with a payload), else null */
  bootLayout: LinuxBootLayout | null = null;
  private readonly consoleIn: (() => number) | null;
  private readonly consoleOut: ((byte: number) => boolean) | null;
  private readonly consoleInit: (() => void) | null;
  private readonly nextEvent: (() => number | null) | null;
  private readonly settleTime: (() => number | null) | null;
  /** The MTIME the current run batch ends at (the instruction timebase with timed devices), else null */
  private batchEnd: number | null = null;
  /** sampleDeadline stopped the core for a device event within the batch */
  private yielded = false;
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
    if (options.linux && profile.id !== 'V') throw new RangeError('The Linux mode needs profile V');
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
    this.consoleIn = map.consoleIn ?? null;
    this.consoleOut = map.consoleOut ?? null;
    this.consoleInit = map.consoleInit ?? null;
    this.nextEvent = map.nextEvent ?? null;
    this.settleTime = map.settleTime ?? null;
    this.devices = map.devices;
    this.gpio = map.gpio ?? null;
    this.display = map.display ?? null;
    this.keyboard = map.keyboard ?? null;
    this.audio = map.audio ?? null;
    this.saves = map.saves ?? null;
    if (this.gpio)
      this.gpio.onOutputs = () => {
        // (the core stops after this instruction, as exit() does; run() makes it run on)
        if (this.yieldOnPins && this.core.runState === 'running') {
          this.pinsYield = true;
          this.core.runState = 'stopped';
        }
        this.onPinsChange?.();
      };
    this.resetVector = map.resetVector >>> 0;
    this.irqDevices = map.devices.filter((d) => d.irqSource !== undefined && d.irqLevel);
    this.devBase = Uint32Array.from(map.devices, (d) => d.startAddress() >>> 0);
    this.devSize = Uint32Array.from(map.devices, (d) => d.sizeInBytes() >>> 0);
    this.core = new Rv32imCore({ transact: (t) => this.transact(t), master: () => 'cpu', ram: this.ram }, options.linux ? RV32IMA_SU : profile.atomics ? RV32IMA : {});
    this.core.attachTimer(this.timer);
    this.core.resetVector = this.resetVector;
    // a device that drives its PLIC source itself (plic.setSource) reaches MEIP / SEIP this way
    this.plic.onOutputs = (meip, seip) => {
      this.core.csr.meip = meip;
      this.core.csr.seip = seip;
    };
    this.sbi = options.linux
      ? new BuiltinSbi({
          core: this.core,
          timer: this.timer,
          transact: (t) => this.transact(t),
          putc: (b) => this.consolePutc(b),
          getc: () => this.consoleGetc(),
          exit: (code) => this.exit(code),
          reboot: () => this.reboot(),
        })
      : null;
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
        if (this.batchEnd !== null) this.sampleDeadline();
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

  /**
   * The PLIC follows the devices' interrupt lines; mip.MEIP follows the PLIC. Only the lines of the devices with
   * irqLevel() are set here: the sources the other devices, the GPIO port and the IRQ inputs drive keep their levels.
   */
  updateIrqs(): void {
    const devs = this.irqDevices;
    if (devs.length !== 0) {
      const levels = this.irqLevels;
      let mask = 0;
      for (const d of devs) {
        const on = d.irqLevel!();
        const s = d.irqSource!;
        if (levels[s - 1] !== on) this.plic.setSource(s, on);
        levels[s - 1] = on;
        if (on) mask |= 1 << (s - 1);
      }
      this.irqMask = mask;
    }
    this.core.csr.meip = this.plic.interruptPending;
    this.core.csr.seip = this.plic.seip;
  }

  /** updateIrqs() only when a line changed since the last time (a device polled in a loop costs no PLIC update) */
  private sampleIrqs(): void {
    const devs = this.irqDevices;
    let mask = 0;
    for (let i = 0; i < devs.length; i++) if (devs[i].irqLevel!()) mask |= 1 << (devs[i].irqSource! - 1);
    if (mask !== this.irqMask) this.updateIrqs();
  }

  // ---- pins (track O)

  /** The GPIO pins' levels from the circuit: `value` where `driven` has a 1 (the others float) */
  setGpioInputs(value: number, driven: number): void {
    this.gpio?.setInputs(value, driven);
  }

  /** The external IRQ inputs' levels (bit i = IRQ i, level-high on PLIC source LDS_EXT_IRQ_BASE + i) */
  setIrqInputs(levels: number): void {
    const next = (levels & ((1 << LDS_EXT_IRQS) - 1)) >>> 0;
    const changed = next ^ this.irqInputs;
    if (changed === 0) return;
    this.irqInputs = next;
    for (let i = 0; i < LDS_EXT_IRQS; i++) if ((changed >>> i) & 1) this.plic.setSource(LDS_EXT_IRQ_BASE + i, ((next >>> i) & 1) === 1);
  }

  /** The external IRQ inputs' levels as last set */
  get irqInputLevels(): number {
    return this.irqInputs;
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

  now(): number {
    return this.timer.mtime / this.tickHz;
  }

  memory(address: number, length: number): Uint8Array | null {
    const ram = this.ram;
    const o = (address - ram.base) >>> 0;
    return length >= 0 && o <= ram.size && length <= ram.size - o ? ram.u8.subarray(o, o + length) : null;
  }

  /** MTIME's rate: the real-time timebase, else the profile's nominal rate for instruction cycles */
  get tickHz(): number {
    return this.timebase || this.profile.idleHz || INSTRUCTION_TIMEBASE_HZ;
  }

  /**
   * The SBI console's input: a byte the profile's console device has received (the oldest; typed bytes reach it over
   * its line), else, without such a device, a typed one
   */
  private consoleGetc(): number {
    if (!this.consoleIn) return this.takeInput();
    const d = this.consoleIn();
    if (d >= 0) this.updateIrqs();
    return d;
  }

  /** The SBI console's output: into the console device's transmitter (false: no room yet), else to the terminal */
  private consolePutc(byte: number): boolean {
    if (!this.consoleOut) {
      this.output(byte);
      return true;
    }
    const ok = this.consoleOut(byte);
    this.updateIrqs();
    return ok;
  }

  /** MTIME of the devices' next event (nextEvent), null for none */
  private get deviceDeadline(): number | null {
    const at = this.nextEvent?.() ?? null;
    return at === null ? null : Math.ceil(at * this.tickHz);
  }

  /** Bytes typed into the console (oldest dropped past the input limit) */
  type(bytes: readonly number[]): void {
    for (const b of bytes) this.input.push(b & 0xff);
    const over = this.input.length - this.inputHead - this.inputLimit;
    if (over > 0) this.inputHead += over;
    this.poll?.(0);
    this.updateIrqs();
  }

  /** A key went down or up on the keyboard (a USB HID usage ID); false: no keyboard, or its FIFO was full */
  keyEvent(usage: number, down: boolean): boolean {
    const ok = this.keyboard?.press(usage, down) ?? false;
    this.updateIrqs();
    return ok;
  }

  /**
   * The host plays up to `max` sound frames (audio.ts take: into `out`, oldest first); the interrupt line follows
   * the FIFO's new level. Returns the frames taken (0: no sound output, or it is off)
   */
  takeAudio(out: Uint32Array, max = out.length): number {
    const a = this.audio;
    if (!a) return 0;
    const n = a.take(out, max);
    this.updateIrqs();
    return n;
  }

  // ---- timebase

  /** 0: instruction cycles; else Hz (MTIME then follows setRealTime) */
  get timebaseHz(): number {
    return this.timebase;
  }

  setTimebase(hz: number): void {
    this.timebase = Math.max(0, Math.trunc(hz) || 0);
    this.timer.setTimebase(this.timebase === 0 ? 'instructions' : 'external');
    // a 16550's host line follows: on a real-time timebase MTIME runs on between the slices (Uart16550Options.hostPacedBySync)
    for (const d of this.devices) if (d instanceof Uart16550) d.hostPacedBySync = this.timebase !== 0;
  }

  // ---- program and reset

  /** Writes the program into the ROM / RAM and resets the machine to its entry point (stopped) */
  load(image: ProgramImage): OsLoadResult {
    if (image.chunks.length === 0) return { ok: false, address: image.entry >>> 0, reason: 'empty' };
    for (const ch of image.chunks) {
      const end = ch.address + ch.data.length + ch.zeroFill;
      if (!this.regionOf(ch.address, end)) return { ok: false, address: ch.address >>> 0, reason: 'outside' };
    }
    // the Linux mode: the device tree and the initramfs must fit above the payload
    if (this.sbi && !this.layoutFor(image)) return { ok: false, address: (this.ram.base + this.ram.size) >>> 0, reason: 'outside' };
    this.program = image;
    this.core.breakpoints.clear();
    this.core.entryPoint = image.entry >>> 0;
    this.reset();
    let bytes = 0;
    for (const ch of image.chunks) bytes += ch.data.length + ch.zeroFill;
    return { ok: true, bytes };
  }

  /**
   * Linux mode: loads a kernel Image (its header says where) or an ELF payload; the error names what was wrong with
   * the file ('elf' when it is not a RISC-V ELF either)
   */
  loadKernel(bytes: Uint8Array): OsLoadResult | { ok: false; error: LinuxImageError | 'elf' } {
    if (isElf(bytes)) {
      let image: ProgramImage;
      try {
        image = programFromElf(readElf(bytes, { machine: EM_RISCV, littleEndian: true }));
      } catch {
        return { ok: false, error: 'elf' };
      }
      return this.load(image);
    }
    const h = parseLinuxImage(bytes);
    if (!h.ok) return { ok: false, error: h.error };
    return this.load(linuxImageProgram(bytes, h.header, this.ram.base));
  }

  /** Sets the Linux mode's bootargs / initramfs; a loaded payload boots with them now (reset). False: they do not fit */
  setBoot(config: Partial<OsBootConfig>): boolean {
    const next = { ...this.boot, ...config };
    const prev = this.boot;
    this.boot = next;
    if (this.program && this.sbi && !this.layoutFor(this.program)) {
      this.boot = prev;
      return false;
    }
    if (this.program) this.reset();
    return true;
  }

  /** Whether a data file of `length` bytes fits: the bare mode, and the RAM holds the header and the whole file */
  dataFileFits(length: number): boolean {
    const end = this.ram.base + this.ram.size;
    return !this.sbi && DATA_FILE_HEADER >= this.ram.base && DATA_FILE_ADDRESS + length <= end;
  }

  /**
   * Sets (or with null clears) the data file; the machine resets, so the RAM holds it at once. False: the Linux mode,
   * or it does not fit in the RAM (nothing changes)
   */
  setDataFile(file: OsDataFile | null): boolean {
    if (file && !this.dataFileFits(file.bytes.length)) return false;
    this.dataFile = file;
    this.reset();
    return true;
  }

  private layoutFor(image: ProgramImage): LinuxBootLayout | null {
    let end = this.ram.base;
    for (const ch of image.chunks) end = Math.max(end, ch.address + ch.data.length + ch.zeroFill);
    return linuxBootLayout({ ramBase: this.ram.base, ramBytes: this.ram.size, payloadEnd: end, timebaseHz: this.timebase, bootargs: this.boot.bootargs, initrd: this.boot.initrd });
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
    const f = this.dataFile;
    if (f && !this.sbi) {
      const v = new DataView(this.ram.u8.buffer, this.ram.u8.byteOffset, this.ram.u8.byteLength);
      v.setUint32(DATA_FILE_HEADER - this.ram.base, DATA_FILE_MAGIC, true);
      v.setUint32(DATA_FILE_HEADER - this.ram.base + 4, f.bytes.length, true);
      this.ram.u8.set(f.bytes, DATA_FILE_ADDRESS - this.ram.base);
    }
    if (!this.program) return;
    for (const ch of this.program.chunks) {
      const m = this.regionOf(ch.address, ch.address + ch.data.length + ch.zeroFill)!;
      const o = ch.address - m.base;
      m.u8.set(ch.data, o);
      m.u8.fill(0, o + ch.data.length, o + ch.data.length + ch.zeroFill);
    }
    const b = this.bootLayout;
    if (b) {
      this.ram.u8.set(b.dtb, b.dtbAddress - this.ram.base);
      if (b.initrd && this.boot.initrd) this.ram.u8.set(this.boot.initrd, b.initrd.start - this.ram.base);
    }
  }

  /** Power-on reset: memories hold the program again, the core, the timer, the PLIC and the devices start over */
  reset(): void {
    // the Linux mode's device tree follows the machine as it is now (the timebase, the bootargs)
    this.bootLayout = this.sbi && this.program ? this.layoutFor(this.program) : null;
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
    if (this.sbi && this.bootLayout) {
      this.consoleInit?.();
      this.sbi.boot(this.core.pc, this.bootLayout.dtbAddress);
    }
    // the PLIC's reset dropped the lines: the IRQ inputs are still where the circuit holds them
    for (let i = 0; i < LDS_EXT_IRQS; i++) if ((this.irqInputs >>> i) & 1) this.plic.setSource(LDS_EXT_IRQ_BASE + i, true);
    this.irqLevels.fill(false);
    this.updateIrqs();
  }

  // ---- running

  /** Executes up to `n` instructions (the core must be running: core.toggleRun) */
  run(n: number): RunResult {
    const timed = this.timebase === 0 && this.nextEvent !== null;
    let left = n;
    let executed = 0;
    for (;;) {
      // the devices catch up first: an interrupt that came due while the machine slept is raised before the core runs
      this.poll?.(0);
      let k = left;
      if (timed) {
        // the instruction timebase: the batch ends at the devices' next event, so its interrupt comes on time
        const d = this.deviceDeadline;
        if (d !== null) k = Math.max(1, Math.min(k, d - this.timer.mtime));
        this.batchEnd = this.timer.mtime + k;
      }
      const r = this.core.run(k);
      this.batchEnd = null;
      executed += r.executed;
      left -= r.executed;
      this.poll?.(r.executed);
      if (this.pinsYield) {
        // a change of the watched GPIO outputs stopped the core after its store: the batch ends here, so the circuit
        // takes the new levels before the program runs on (pinsYielded)
        this.yielded = false;
        if (this.core.runState === 'stopped' && this.exitCode === null && !this.rebootPending) {
          this.core.runState = 'running';
          return { executed, reason: 'limit' };
        }
        this.pinsYield = false;
      }
      if (this.yielded) {
        // a device access set up an event before the batch's end (sampleDeadline): run on from there
        this.yielded = false;
        if (this.core.runState === 'stopped' && this.exitCode === null && !this.rebootPending) {
          this.core.runState = 'running';
          if (left > 0) continue;
          return { executed, reason: 'limit' };
        }
      }
      if (!this.rebootPending && this.core.runState === 'stopped') this.settle();
      if (this.rebootPending) {
        // a reboot keeps the program and the typed input that has not been read yet, and runs on
        const input = this.input.slice(this.inputHead);
        this.reset();
        this.input = input;
        this.poll?.(0);
        this.updateIrqs();
        this.core.toggleRun();
        return { executed, reason: 'limit' };
      }
      // an interrupt the devices raised after the core went to sleep (a real-time timebase's batch) wakes it
      if (r.reason === 'wfi-idle' && (this.core.csr.mie & this.core.csr.mip) !== 0) return { executed, reason: 'limit' };
      if (r.reason === 'limit' && left > 0) continue;
      return { executed, reason: r.reason };
    }
  }

  /**
   * After a device access within a run batch (the instruction timebase): when the devices now have an event before
   * the batch's end (a THR write started a character), the core stops after this instruction and run() goes on from
   * there, so that the event's interrupt is not late
   */
  private sampleDeadline(): void {
    if (this.batchEnd === null) return;
    const d = this.deviceDeadline;
    if (d === null || d >= this.batchEnd || this.core.runState !== 'running') return;
    this.yielded = true;
    this.core.runState = 'stopped';
  }

  /**
   * The core stopped, the board did not: MTIME runs on until the devices are done (the console UART sends what its
   * transmitter still holds, so a program's last line reaches the terminal after it ends)
   */
  private settle(): void {
    const at = this.settleTime?.() ?? null;
    if (at === null) return;
    const ticks = Math.ceil(at * this.tickHz);
    if (ticks > this.timer.mtime) this.timer.setTime(ticks);
    this.poll?.(0);
  }

  /** Whether the last run batch ended for a change of the GPIO outputs (yieldOnPins), not yet taken */
  get pinsYieldPending(): boolean {
    return this.pinsYield;
  }

  /** Whether the last run batch ended for a change of the GPIO outputs (yieldOnPins); clears it */
  pinsYielded(): boolean {
    const y = this.pinsYield;
    this.pinsYield = false;
    return y;
  }

  /** Real-time timebase: MTIME becomes `ticks` (never backwards) */
  setRealTime(ticks: number): void {
    if (ticks > this.timer.mtime) this.timer.setTime(ticks);
  }

  /**
   * The MTIME a WFI sleep ends at, null for none: the earliest of MTIMECMP (when set below all ones), a device's next
   * interrupt event and the moment the devices are done (the console's last character out, so it reaches the screen)
   */
  get timerDeadline(): number | null {
    const cmp = this.timer.mtimecmp;
    let d = cmp >= 2 ** 64 - 1 ? Infinity : cmp;
    const next = this.deviceDeadline;
    if (next !== null) d = Math.min(d, next);
    const settle = this.settleTime?.() ?? null;
    if (settle !== null) d = Math.min(d, Math.ceil(settle * this.tickHz));
    if (d === Infinity) return null;
    // a device deadline is in the future (poll caught up); a tick ahead at least, so a sleep always moves on
    return d === cmp ? d : Math.max(d, this.timer.mtime + 1);
  }
}
