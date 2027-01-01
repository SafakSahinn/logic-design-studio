// The OS machine's pluggable parts (v4 phase C, track C1; docs/design/os-machine.md): a device is a SoC bus slave
// (src/soc/bus/bus.ts SocSlave: base, size, handle(transaction)) with an optional reset and an optional interrupt
// line into the machine's PLIC; a profile says where the ROM and the RAM are and builds the timer, the PLIC and the
// devices of its memory map from the machine's context. Profile T (profileT.ts) is the template-compatible map,
// profile V (profileV.ts) the QEMU virt-like one of src/soc/profileV.
import type { SocSlave } from '../bus/bus';
import type { Rv32imClint, Timebase } from '../rv32im/clint';
import type { Rv32imPlic } from '../rv32im/plic';
import type { SifiveGpio } from '../sifiveGpio/sifiveGpio';
import type { OsAudio } from './audio';
import type { OsDisplay } from './display';
import type { OsKeyboard } from './keyboard';
import type { OsSaveStore } from './saveStore';

/**
 * A memory-mapped device. The machine routes a load or store to the first device of its table whose range
 * [startAddress(), startAddress() + sizeInBytes()) holds the address (earlier entries win where ranges overlap) and
 * calls handle(t): set t.readData for a load, or t.error (SocBusError) to make the access fault. Accesses are
 * naturally aligned (the core traps misaligned ones before they reach the bus); t.access gives the width. A
 * transaction with t.hidden set comes from a debugger or the program loader, not from the program: a device should
 * not let it have side effects (a hidden load of a FIFO's data register must not pop it).
 */
export interface OsDevice extends SocSlave {
  /** Machine reset: back to the power-on state */
  reset?(): void;
  /**
   * PLIC source (1-based) this device's interrupt line drives; with irqLevel(), the machine samples the line after
   * each access to a device and after input arrives. A device may instead drive its source itself
   * (plic.setSource, as the profile-V 16550 does) and leave both out.
   */
  readonly irqSource?: number;
  /** The level of the interrupt line now (asked after every access to a device and after input arrives) */
  irqLevel?(): boolean;
}

/** One of the machine's flat memories */
export interface OsRegion {
  /** Unsigned base address, a multiple of 4 KB */
  base: number;
  /** Size in bytes when the machine names none */
  defaultBytes: number;
  /** The largest size the machine may choose */
  maxBytes: number;
  /** Data stores allowed (a ROM takes them from the loader and the debugger only) */
  writable: boolean;
}

/** What a profile's devices get from the machine */
export interface OsMachineContext {
  /** A byte the program sent to the console (the machine's terminal) */
  output(byte: number): void;
  /** Whether a typed byte waits */
  inputReady(): boolean;
  /** Takes the oldest typed byte (-1 when none waits) */
  takeInput(): number;
  /** Typed bytes waiting */
  inputPending(): number;
  /** The program ended with this code (an exit register): the core stops after the instruction */
  exit(code: number): void;
  /** A value the program showed (the OUT register of profile T) */
  setOut(value: number): void;
  /** The program asked for a reboot (profile V's test finisher): the core stops after the instruction, the machine
   *  resets and runs on */
  reboot(): void;
  /** The machine's time in seconds: MTIME over its rate (the instruction timebase counts at the profile's idleHz) */
  now(): number;
  /**
   * The RAM bytes [address, address + length) as a view a device may read and write (a hidden access: a device that
   * works on a request block, as the save store); null when they are not all in RAM
   */
  memory(address: number, length: number): Uint8Array | null;
}

/**
 * What a profile builds: the timer and the PLIC (the machine attaches them to the core: MTIP / MSIP, MEIP), the
 * device table in routing order (the timer and the PLIC are mapped through it too), the reset vector without a
 * program, and an optional poll the machine calls after each run batch and after input arrives.
 */
export interface OsMemoryMap {
  timer: Rv32imClint;
  plic: Rv32imPlic;
  devices: OsDevice[];
  resetVector: number;
  /**
   * Gives the devices time: they catch up to the machine's time (now()); `executed` instructions ran since the last
   * call (0 before a run batch and after input arrived)
   */
  poll?(executed: number): void;
  /**
   * When a device's interrupt line may next change by itself, in seconds of the machine's time (a character
   * finishing on the console UART), null for none: the instruction timebase ends a run batch there, and a WFI sleep
   * wakes there
   */
  nextEvent?(): number | null;
  /**
   * The core stopped (an exit, an error, a breakpoint) but the board runs on: when the devices will have finished
   * what they were doing (the console UART's last stop bit), in seconds of the machine's time; null: nothing left
   */
  settleTime?(): number | null;
  /** A byte the console device has received, taken from it (-1: none); the Linux mode's SBI console reads it */
  consoleIn?(): number;
  /**
   * The Linux mode's SBI console: a byte into the console device's transmitter, false when it has no room (the
   * firmware waits); absent: the byte goes to the terminal at once
   */
  consoleOut?(byte: number): boolean;
  /** The firmware's set-up of the console device at boot (the Linux mode's SBI, as OpenSBI's uart8250_init) */
  consoleInit?(): void;
  /**
   * The GPIO port of the part's GPIO pins (track O), in the table too; its interrupt lines already drive their PLIC
   * sources. The external IRQ inputs are PLIC sources LDS_EXT_IRQ_BASE.. in every profile with this set.
   */
  gpio?: SifiveGpio;
  /** The display (profile V, display.ts), in the table too */
  display?: OsDisplay;
  /** The keyboard (profile V, keyboard.ts), in the table too; its line is sampled as any irqLevel() device's */
  keyboard?: OsKeyboard;
  /** The sound output (profile V, audio.ts), in the table too; its line is sampled as any irqLevel() device's */
  audio?: OsAudio;
  /** The save store (profile V, saveStore.ts), in the table too */
  saves?: OsSaveStore;
}

/** A memory map the machine can run (profile T, profile V) */
export interface OsProfile {
  /** Short id saved with the part ('T', 'V') */
  id: string;
  /** null: no ROM (profile V boots from RAM) */
  rom: OsRegion | null;
  ram: OsRegion;
  /** The core has the A extension (profile V; profile T stays RV32IM, lds-m-profile.md) */
  atomics?: boolean;
  /**
   * The rate the profile's software counts MTIME at (its device tree's timebase-frequency). On the instruction
   * timebase a WFI whose timer deadline is far away (or absent) then sleeps on the host's clock with MTIME at this
   * rate, instead of skipping to the deadline (OsRunner); unset: it always skips.
   */
  idleHz?: number;
  /**
   * Builds the map for one machine; the ROM and the RAM are not in the table (the machine routes them first).
   * `timebase` is the timer's to start with: 'instructions' or 'external' (the machine sets MTIME from real time).
   */
  build(ctx: OsMachineContext, timebase: Timebase): OsMemoryMap;
}
