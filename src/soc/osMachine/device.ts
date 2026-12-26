// The OS machine's pluggable parts (v4 phase C, track C1; docs/design/os-machine.md): a device is a SoC bus slave
// (src/soc/bus/bus.ts SocSlave: base, size, handle(transaction)) with an optional reset and an optional interrupt
// line into the machine's PLIC; a profile says where the ROM and the RAM are and builds the devices of its memory
// map from the machine's context. Profile T (profileT.ts) is the template-compatible map; profile V (QEMU virt-like)
// plugs in the same way.
import type { SocSlave } from '../bus/bus';
import type { Rv32imClint, TimerLayout } from '../rv32im/clint';
import type { Rv32imPlic } from '../rv32im/plic';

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
  /** PLIC source (1-based) this device's interrupt line drives; with irqLevel() */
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
  /** The machine timer (MTIME / MTIMECMP / MSIP), made in the profile's layout; the profile maps it */
  readonly timer: Rv32imClint;
  /** The interrupt controller (MEIP); the profile maps it */
  readonly plic: Rv32imPlic;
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
  /** CYCLES as profile T reads it: the timer's MTIME (instruction cycles, or the real-time timebase's ticks) */
  cycles(): number;
}

/** What a profile builds: the device table in routing order, and the machine's reset vector without a program */
export interface OsMemoryMap {
  devices: OsDevice[];
  resetVector: number;
}

/** A memory map the machine can run (profile T now, profile V later) */
export interface OsProfile {
  /** Short id saved with the part ('T', 'V') */
  id: string;
  /** null: no ROM (profile V boots from RAM) */
  rom: OsRegion | null;
  ram: OsRegion;
  /** The timer's register layout and its base address */
  timer: { layout: TimerLayout; base: number };
  /** The PLIC's base address and its sources */
  plic: { base: number; sources: number };
  /** Builds the device table; the ROM and the RAM are not in it (the machine routes them first) */
  build(ctx: OsMachineContext): OsMemoryMap;
}
