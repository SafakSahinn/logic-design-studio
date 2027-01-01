# The OS machine (v4 phase C, track C1)

Turkish summary: [os-machine.tr.md](os-machine.tr.md).

Status: implemented for profile T and profile V. Background: [v4-os-platform.md](v4-os-platform.md) §3.1, the profile:
[lds-m-profile.md](lds-m-profile.md) (§1 decision 2: the fast-core platform is a new part; the RV32IM part stays the
teaching part; wiring the machine to other parts comes later).

## 1. What it is

One part, **OS machine** (`src/parts/osMachine`), that holds a whole computer in one behavioural model
(`src/soc/osMachine`): `Rv32imCore` (RV32IM + Zicsr + Zifencei, M mode; RV32IMA in profile V: `OsProfile.atomics`), a flat ROM and RAM, the machine timer
(`Rv32imClint`), the PLIC (`Rv32imPlic`) and a UART to a terminal of its own. It does not run on the circuit's clock: its window
starts it, and it runs as fast as the computer allows. Its pins (GPIO in, GPIO out, IRQ0-7) connect it to the rest
of the circuit through a SiFive GPIO0 port and the PLIC (§9).

| File | What |
| --- | --- |
| `src/soc/osMachine/device.ts` | the device interface (`OsDevice`), the machine context devices get (`OsMachineContext`), the memory map types (`OsRegion`, `OsMemoryMap`, `OsProfile`) |
| `src/soc/osMachine/machine.ts` | `OsMachine`: the bus, program loading, reset, the console, the timebase, `run(n)` |
| `src/soc/osMachine/profileT.ts` | `PROFILE_T`: the template-compatible map and its devices (MMIO registers, LDS UART, empty expansion slots) |
| `src/soc/osMachine/profileV.ts` | `PROFILE_V`: the QEMU virt-like map, made of track D2's devices (`src/soc/profileV`, `src/soc/uart16550`) |
| `src/soc/osMachine/runner.ts` | `OsRunner`: the free run in time slices, WFI sleep, real-time MTIME, the speed readout, a gate for the GDB stub |
| `src/soc/osMachine/gdbTarget.ts` | the GDB stub's target on the machine (track C3's `Rv32imGdbTarget` plus a free run on the runner) |
| `src/parts/osMachine/` | the part: state, run-time objects, body, window, attribute row, GDB server, locales (en, tr) |
| `tests/os-machine/` | `npm run test:os-machine`; `gui.mjs`: a click check in the production desktop build (`npm run build` first) |

## 2. The bus

`OsMachine.transact(t)` routes the core's transactions:

1. **RAM**, then **ROM**: one `ArrayBuffer` each, with `Uint8Array` / `Uint16Array` / `Uint32Array` views; a hit is one
   unsigned compare and one typed-array access, no lookup and no call into a device. The core traps misaligned
   accesses before they reach the bus, so every access is naturally aligned. The program may not store to the ROM
   (`readOnlyAccess`, a store access fault); hidden transactions (the loader, the debugger, gdb's `load`) may.
2. The **device table**, in order: the first device whose `[startAddress(), startAddress() + sizeInBytes())` holds the
   address handles it (earlier entries win where ranges overlap). After every device access the machine samples the
   devices' interrupt lines into the PLIC and sets `mip.MEIP` from it.
3. Nothing there: `noResponse`, which the core takes as an access fault (cause 1, 5 or 7).

The core still makes one `SocTransaction` per fetch and access (its bus port is the only memory interface it has).
Measured: pooling that object instead of allocating it changes nothing (22.4 / 23.1 against 22.9 / 18.7 MIPS, noise), so
the per-instruction cost is in the core itself, not in the bus. A faster path needs a core change (§7).

## 3. The device interface

```ts
interface OsDevice extends SocSlave {      // src/soc/bus/bus.ts: key, name(), startAddress(), sizeInBytes(), canHandle(t), handle(t)
  reset?(): void;                          // machine reset
  readonly irqSource?: number;             // PLIC source (1-based) its interrupt line drives
  irqLevel?(): boolean;                    // the line's level now
}
```

- `handle(t)` sets `t.readData` for a load or `t.error` (a `SocBusError`) to make the access fault; `t.access` is the
  width (1 byte, 2 half word, 3 word), `t.isWrite` / `t.writeData` the store.
- `t.hidden` marks the loader / a debugger: a device must not have side effects for it (a hidden load of a FIFO's data
  register must not pop it; the LDS UART returns 0).
- The existing slaves fit as they are: `Rv32imClint`, `Rv32imPlic`, track D2's `Uart16550` and `TestFinisher` are in
  the tables unchanged.
- An interrupt line reaches the PLIC in one of two ways: the device declares `irqSource` / `irqLevel()` and the machine
  samples it after each access to a device and after input arrives (profile T's LDS UART; the PLIC is updated only
  when a level changed, so a program polling the UART costs no PLIC work), or the device drives its source itself with
  `plic.setSource` (the 16550's `onIrq`). The PLIC's `onOutputs` sets mip.MEIP either way.

What a profile's devices get from the machine (`OsMachineContext`): the console (`output(byte)`, `inputReady()`,
`takeInput()`, `inputPending()`), `exit(code)` (the core stops after the instruction; the window shows the code; gdb
gets `W`), `reboot()` (the core stops, the machine resets with the program and runs on), and `setOut(value)`.

## 4. Memory maps

```ts
interface OsProfile {
  id: string;                                    // saved with the part: 'T' or 'V'
  rom: OsRegion | null;                          // null: no ROM
  ram: OsRegion;                                 // { base, defaultBytes, maxBytes, writable }
  build(ctx: OsMachineContext, timebase: Timebase): OsMemoryMap;
}
interface OsMemoryMap {
  timer: Rv32imClint;                            // attached to the core (MTIP, MSIP); its timebase from the machine
  plic: Rv32imPlic;                              // its onOutputs drives mip.MEIP
  devices: OsDevice[];                           // routing order; the timer and the PLIC are in it where mapped
  resetVector: number;
  poll?(executed: number): void;                 // before and after each run batch, and after input arrived
  nextEvent?(): number | null;                   // seconds: when a device's interrupt line may next change by itself
  settleTime?(): number | null;                  // seconds: when the devices are done (the console's last stop bit)
  consoleIn?(): number;                          // the Linux mode's SBI console: a received byte, -1 for none
  consoleOut?(byte: number): boolean;            // the SBI console: a byte into the transmitter, false while full
  consoleInit?(): void;                          // the SBI's set-up of the console device at boot
}
```

The machine sizes the ROM / RAM from the part (rounded up to 4 KB, clamped to `maxBytes`) and routes them before the
table, so a profile lists only devices.

**Profile T** (`PROFILE_T`, lds-m-profile.md §7): ROM at 0 (64 KB default, up to 1 MB), RAM at 0x1000_0000 (64 KB,
up to 64 MB), then the table:

| Range | Device |
| --- | --- |
| 0xF000_0020 - 0xF000_0033 | timer / MSIP (`Rv32imClint`, layout `lds-t`: MTIME +00, MTIMECMP +08, MSIP +10) |
| 0xF000_0000 - 0xF000_0FFF | MMIO registers: +00 OUT, +04 TTY (to the console), +08 SWITCHES (0), +0C CYCLES, +10 EXIT; the rest read 0 |
| 0xF000_1000 - 0xF000_11FF | LDS UART, expansion slot 0: +0 DATA, +4 STATUS (RXAV, TXRDY), as `RV32I_UART`; its receive line is PLIC source 1 |
| 0xF000_1200 - 0xF000_1FFF | the empty expansion slots: loads read 0, stores are ignored |
| 0xF000_2000 - 0xF000_2FFF | GPIO port (SiFive GPIO0, §9): the part's GPIO pins, PLIC sources 32..63 |
| 0x0C00_0000 + 4 MB | PLIC (63 sources: 1 the UART, 24..31 the IRQ inputs, 32..63 the GPIO pins) |

Differences from the template, all invisible to profile programs: sending on the UART takes no time (TXRDY is always
set, TXBUSY never), the RX FIFO is the console's input queue, the UART's receive line reaches the PLIC (the template has
no interrupt controller), and addresses the template does not decode (0xF000_3000 and up, between the memories) fault
instead of mirroring. The GPIO port at 0xF000_2000 is the OS machine's own (the template has no such device).

**CYCLES** reads MTIME's low word: on the instruction timebase that is the instruction cycles, as on the template; on a
real-time timebase it counts at that rate, so a program that paces itself by CYCLES (`lds_task.h`, `LDS_TASK_HZ` 10000)
keeps real time with the 10 kHz timebase.

**Profile V** (`PROFILE_V`, lds-m-profile.md §7, [profile-v-devices.md](profile-v-devices.md)): no ROM, RAM at
0x8000_0000 (16 MB default, up to 64 MB; the machine's own flat RAM, so `buildProfileV` runs with `ram: false`), and
track D2's device set from `buildProfileV`:

| Range | Device |
| --- | --- |
| 0x0010_0000 + 4 KB | test finisher (`sifive,test0`): 0x5555 ends the program with code 0, 0x3333 with the code in bits 31:16, 0x7777 reboots |
| 0x0200_0000 + 64 KB | CLINT (`Rv32imClint`, layout `clint`: MSIP +0, MTIMECMP +0x4000, MTIME +0xBFF8) |
| 0x0010_1000 + 4 KB | goldfish RTC on PLIC source 11 (track L) |
| 0x0C00_0000 + 4 MB | PLIC (63 sources, contexts 0 = M, 1 = S) |
| 0x1000_0000 + 256 B | 16550A UART on PLIC source 10: the machine's console |
| 0xF000_2000 + 4 KB | GPIO port (`sifive,gpio0`, §9): the part's GPIO pins, PLIC sources 32..63 |

The 16550 is the console, timed as the chip (profile-v-devices.md, "UART and the terminal") on the machine's clock:
`ctx.now()` = MTIME over its rate (the real-time timebase's Hz, or idleHz = 10 MHz on the instruction timebase). A
byte the program transmits reaches the terminal when its stop bit is out (115200 baud 8N1: 86.8 µs, 868 instructions
on the instruction timebase); the machine's input queue is the terminal's send buffer: its bytes travel the receive
line one character time each, with no flow control, so a program that does not read in time overruns the receiver
(LSR.OE, bytes lost), as on hardware; bytes in the FIFOs are lost by a reboot. After reset LCR selects 5-bit
characters (the data sheet): a bare program sets 8N1 first (`tests/profile-v/uart.c`); the divisor latch starts at
115200 baud (the device tree's `current-speed`). The machine runs the devices on time: `run(n)` polls them first (an
interrupt that came due during a sleep is raised before the core runs), ends an instruction-timebase batch at the
UART's next interrupt event (`nextEvent`; an event a register access sets up within the batch stops the core after
that instruction and the batch goes on from there), and `timerDeadline` (where a WFI sleep ends) is the earliest of MTIMECMP,
that event and the console's last stop bit (`settleTime`). When the core stops (exit, error, breakpoint) the board
runs on: MTIME moves to `settleTime`, so a program's last line reaches the terminal after it ends. The machine keeps
its own console queue for both profiles (the window, the tests and the GDB target type into `OsMachine.type()`), so
track D2's `UartTerminalSession`, which reads the app-wide terminal inbox, is not used here. Programs are linked at
0x8000_0000: `toolchain/rv32i/lds-v.ld` and `crt0-v.S` (build target `v`) (1 MB of RAM, the stack at its top) are the minimal runtime until
the toolchain gets a `v` target (lds-m-profile.md §8). The machine is M-mode only: mip.SEIP (the PLIC's context 1)
waits for track D1's CSR change, and no device tree is passed in a1 yet. The bare mode's core has the A extension
(`RV32IMA`: LR.W / SC.W and the AMOs, misa.A; rv32ua-p passes on it), so Zephyr's `lds_v` board builds with
`CONFIG_RISCV_ISA_EXT_A`; profile T stays RV32IM.

## 5. Running

`OsRunner` (`runner.ts`) runs the machine in **time slices**: batches of `core.run(n)` (8192 instructions, 1024 on a
real-time timebase) until `sliceMs` (15) have passed, then a rest so that the run takes about `duty` (0.8) of the
time, then the next slice. Start / pause / step / reset, a speed readout (MIPS over the last second), and `type(bytes)`
for the console.

- **Timebase** (the part's attribute): 0 = instruction cycles (the core adds 1 to MTIME per instruction, every run is
  the same, as on the template), or 10 kHz / 100 kHz / 1 MHz / 10 MHz of real time: before each batch the runner sets
  MTIME from the clock (`anchorTicks + elapsed * hz`), so a timer interrupt comes within one batch of its time
  (about 50 µs at 20 MIPS). Profile V's timebase-frequency is 10 MHz, the matching setting. Paused, time stands still. Software reads the rate as `LDS_TIMEBASE_HZ` /
  `configCPU_CLOCK_HZ`, which the program must be built with (the machine has no register for it).
- **WFI**: `core.run` returns `wfi-idle` when a WFI ran with no enabled interrupt pending. On the instruction timebase
  the runner sets MTIME to the timer's deadline at once (the sleep costs no instructions); without a deadline it waits
  for input. A profile with `idleHz` (profile V: 10 MHz, its device tree's timebase-frequency) skips only a deadline
  at most `IDLE_SKIP_MS` (1 s) of that rate away; a later one, or none, is a program waiting for something else (an
  idle Zephyr arms its longest timeout): the runner then sleeps on the host's clock and MTIME follows it at `idleHz`
  (as QEMU's icount with sleep on), so an idle shell's uptime stays real instead of jumping days ahead. On a real-time timebase it sleeps until the deadline (at most 100 ms, then looks again). A typed byte
  wakes it (the UART's receive line through the PLIC). The program cannot tell the sleep from a no-op WFI.
- **Gate**: while `runner.gate` is set it is asked before every instruction; true stops the run there (the GDB stub's
  breakpoints and watchpoints, so a continue runs at the machine's speed less the check).

**Where it runs: the page's thread**, in those slices, not the simulation worker. Reasons: the simulation worker is
optional (a preference, off by default) and runs a copy of the circuit only while the circuit's clock runs, posting the
circuit's lists back; the OS machine must run whether the circuit runs or not (its pins, §9, keep the circuit on the
page as well). Its
window, the registers view and the GDB stub (whose `GdbTarget` interface is synchronous) read and change the machine
directly. Slices of 15 ms with rests keep the page at its frame rate. The model (`src/soc/osMachine`) has no DOM and
takes its clock and scheduler from an `OsRunnerHost`, so a dedicated worker per machine is a later option (it would need
the window, the registers and the GDB bytes over messages).

**One machine per sheet and part** (`src/parts/osMachine/runtime.ts`): the page keeps the machines by the sheet and the
component id, and the canvas says which sheet it shows (`setMachineSheet`) before its parts draw or simulate. Two sheets
holding the same id (an older file, a lesson's sheet, a part cut on one sheet and pasted on another) are two machines,
each with its program, data file and console. The shown sheet's machines run; another sheet's pause at the next
simulation and keep their state, and GPIO out for a worker run is the shown sheet's.

## 6. The part

- **Body** (420 x 330): the name, the map and sizes, the status line (running at n MIPS, asleep in WFI, paused, the
  exit code, or why the core stopped) and an 80 x 24 copy of the console; on the bottom edge IRQ0-7, GPIO in (32
  bits) and GPIO out (32 bits), §9. The body follows the machine on its own
  (a subscription), so the canvas does not simulate the circuit for it.
- **Attributes**: ROM size, RAM size (a change builds a new machine and loads the program again), timebase (applies at
  once), memory map (profile T or V; a change builds a new machine, and a RAM left at the old profile's default takes the
  new one's; the ROM size is hidden for V), the machine row (open the window, start / pause, reset), status.
- **Window** (double-click, or "Open window"): a floating window, the canvas stays usable. The terminal (keys typed on
  the screen go to the UART at once; the input line sends a line and CR; paste; clear), Start / Pause, Step, Reset,
  Load ELF (a file, or the program window's last compiled ELF: `src/rv32iProgram/lastElf.ts`), the timebase, the
  speed, the registers (x0-x31 with ABI names, pc, mstatus, mie, mip, mtvec, mepc, mcause, mtval, mscratch, MTIME,
  MTIMECMP, instret, OUT), and the GDB server row (desktop only, as the RV32IM part's).
- A machine whose part left the circuit pauses (`syncRun`); copies are new machines.

## 7. Notes for the core (not changed by this track)

- A breakpoint on the **first instruction of a trap handler** never hits when the handler is entered by an interrupt:
  the core enters the trap and runs the handler's first instruction in the same tick (lds-m-profile.md §5), so a check
  "before the instruction at pc" (the GDB stub, the runner's gate, the core's own breakpoints) sees the interrupted pc,
  then the handler's second instruction. The tests break on the second instruction. A fix would take the interrupt as
  a step of its own when a debugger watches.
- Speed: 20 - 23 MIPS headless on a C mix at -O2 (`test:os-machine`), against 18 - 20 for the same core on the
  reference bus, so the bus is no longer the limit. More needs the core: an optional memory interface on
  `Rv32imBusPort` (fetch / load / store of a flat region without a transaction), and the trace ring and the decode
  cache check off the hot path when nothing watches.
- In the desktop app (`tests/os-machine/gui.mjs`) the window's readout showed 19.3 MIPS for a CPU-bound program
  (speed.c) with slices of 15 ms at duty 0.8 on an otherwise idle computer, against 21 - 22 headless; with other test
  suites running beside it, 8 - 9 MIPS. The rests are what keep the page responsive; a dedicated worker per machine
  would give the full speed (section 5).

## 8. The Linux mode (v4 phase E, track E1)

Profile V has a second mode (`OsMachineOptions.linux`, the part's **Mode** attribute): the core is RV32IMA with M, S
and U modes, Sv32 and the PMP (`RV32IMA_SU`), the PLIC's S context drives mip.SEIP, and the built-in SBI
(`src/soc/osMachine/sbi.ts`) is the M-mode layer: the core hands it every trap that would enter M-mode from S or U
(`Rv32imCore.machineTrap`), so no guest M-mode code runs. Profile V's bare mode is an M-mode RV32IMA core (`RV32IMA`: the A extension without S and U).

- **Boot** (every reset; `linuxBoot.ts`): a kernel Image goes to the RAM base, 0x8000_0000 (text_offset, 4 MB on RV32, is
  the room a firmware in RAM keeps below the kernel; the built-in SBI takes none, and an RV32 kernel ignores the RAM
  below its load address; track E3); either magic, "RISCV\0\0\0" or "RSC\x05", is accepted; image_size covers .bss), an ELF payload where its
  program headers say. The device tree (profile V's tree plus riscv,isa-base / riscv,isa-extensions
  i m a zicsr zifencei zicntr, mmu-type riscv,sv32, memory = the machine RAM, timebase-frequency = the timebase or a
  nominal 10 MHz on the instruction timebase, chosen bootargs, linux,initrd-start / end) goes at the top of RAM,
  aligned down to 2 MB (4 KB when that would reach the payload); the initramfs right below it, 4 KB aligned. The
  hart starts in S-mode at the entry with a0 = 0, a1 = the device tree, satp = 0. Before that the firmware opens the
  PMP (pmpaddr0 = all ones, pmpcfg0 = 0x1f), sets mcounteren = scounteren = 7, medeleg = 0xB109 (instruction
  misaligned, breakpoint, U ecall, the page faults) and mideleg = 0x222, as OpenSBI does.
- **SBI v2.0**: Base (impl id 0x4C4453 "LDS", version 1), TIME (M timer interrupt forwarded as STIP), IPI (SSIP), RFENCE
  (TLB flush; no H fences), HSM (hart 0 only), SRST (shutdown: exit code 0, 1 for reason "system failure", n for
  vendor reason 0xF000_0000 + n; cold / warm reboot), DBCN, the legacy extensions 0x00 - 0x08. The console is the 16550, as
  OpenSBI's uart8250 drives it: at boot the SBI sets it up (IER 0, divisor for 115200 from the device tree's
  `current-speed`, 8N1, FIFOs on); output goes into its transmitter (DBCN write is non-blocking and takes what the
  FIFO has room for, the payload calls again; write_byte and the legacy putchar block: the ECALL runs again until
  there is room), input is its receiver (LSR.DR, RBR).
- **M-mode emulation**: misaligned loads and stores from S / U, byte by byte through the trapping mode's translation;
  any other trap is redirected to S as if delegated, unless stvec = 0 (the machine halts then).
- **Window**: the profile V row (mode, RAM 32 / 64 MB), Kernel… (Image or ELF), Initramfs…, bootargs, and the Profile
  button (src/trace's window on the machine's core), the privilege and the S CSRs in the registers view.
- Tests: `test:sbi` (an S-mode mini kernel in C: tests/sbi/programs). Speed with Sv32 on, headless: 3 - 7 MIPS on a
  stride over 1024 pages (93% TLB misses) and about 5 MIPS when it hits the TLB, against 10 - 11 MIPS for the bare
  machine on speed.c, measured with other suites running beside it (E1; about 17 / 19 MIPS after E3's core fixes).
- The real Linux + BusyBox boots to a shell (track E3): `test:linux-boot`, docs/design/linux-boot.md.

## 9. The pins: GPIO port and IRQ inputs (v4 leftovers, track O)

The part has three kinds of pins on its bottom edge (`src/parts/osMachine/pins.ts`):

| Pin | Width | Connects to |
| --- | --- | --- |
| IRQ0 - IRQ7 (inputs, x = 20 + 20 i) | 1 | PLIC source 24 + i, level-sensitive (high = asserted) |
| GPIO in (input, x = 250) | 32 | the GPIO port's pins as driven from outside: bit n = pin n; a bit that is not 0 or 1 (Z, X, unconnected) is not driven |
| GPIO out (output, x = 370) | 32 | the port's pins the program drives: bit n = output_val ^ out_xor where output_en is set, Z elsewhere |

The same addresses and sources in profile T and V, so one header serves both (`toolchain/rv32i/lds_gpio.h`):

| | Profile T | Profile V |
| --- | --- | --- |
| GPIO port | 0xF000_2000, 4 KB | 0xF000_2000, 4 KB |
| GPIO pin n interrupt | PLIC source 32 + n | PLIC source 32 + n |
| IRQ input i | PLIC source 24 + i | PLIC source 24 + i |
| PLIC sources | 63 (UART 1) | 63 (UART 10, RTC 11) |

**The port** (`src/soc/sifiveGpio/sifiveGpio.ts`, `SifiveGpio`) is register-compatible with SiFive's GPIO0
(FE310 / FU540, QEMU `sifive_gpio`), so Linux's `gpio-sifive` driver runs it unchanged. 32-bit word access only
(other sizes answer accessTypeNotSupported); hidden (debugger) stores change nothing.

| Offset | Register | |
| --- | --- | --- |
| 0x00 | input_val | read only: the pin levels & input_en |
| 0x04 | input_en | |
| 0x08 | output_en | |
| 0x0C | output_val | |
| 0x10 | pue | pull-up: an undriven pin with output_en clear reads 1 |
| 0x14 | ds | read back, no effect |
| 0x18 / 0x1C | rise_ie / rise_ip | |
| 0x20 / 0x24 | fall_ie / fall_ip | |
| 0x28 / 0x2C | high_ie / high_ip | |
| 0x30 / 0x34 | low_ie / low_ip | |
| 0x38 / 0x3C | iof_en / iof_sel | read back, no effect (no I/O functions) |
| 0x40 | out_xor | inverts the driven level |
| 0x44 / 0x48 | passthru_high_ie / passthru_low_ie | read back, no effect |

A pin's level is its external drive when driven, else output_val ^ out_xor when output_en is set, else its pull-up
(pue), else 0. The `*_ip` registers are sticky and cleared by writing 1; a level pending bit (high_ip, low_ip) is set
again at once while the level holds. Pin n's interrupt line (PLIC source 32 + n) is the OR of rise, fall, high and
low (ip & ie). The pins interrupt only with input_en set, as the hardware.

**Sync with the circuit.** The part has a `simulate` hook and, for fast mode, a kernel hook that does the same on
the compiled kernel's planes (`compileOsMachine`), so a circuit with an OS machine stays on the kernel: on the page and
in the simulation worker. On the page the machine and the circuit share one thread:

- inputs: each simulation of the part passes GPIO in and IRQ0-7 to the machine (`applyPins`: only on a change), which
  sets the port's drive and the PLIC sources at once; a change wakes a runner asleep in WFI (`OsRunner.wake`), so the
  interrupt is taken at the start of the next batch, well within one slice;
- outputs: a store that changes the port's outputs (`SifiveGpio.onOutputs`) asks the canvas for one more simulation
  (`requestSimulation`, at most one queued, on the page's zero delay), which reads the outputs back; the part is
  `volatile`, so the canvas simulates it every frame as well. While GPIO out is wired the machine waits for that
  simulation before it runs on (pin sync, below), so the circuit sees every level the program drives.
- with no pins connected nothing is added to the run loop (the port is only a slave on the bus): `speed.c` stays at
  the same MIPS (`test:os-machine`); with GPIO in / IRQ wired but GPIO out open the run does not wait either.

**With the simulation worker** (Preferences > Performance, track Q; `src/parts/osMachine/pinLink.ts`). The machines
stay on the page (section 5); the worker runs the circuit around them on its kernel copy, which has no machine. The two
meet through the link:

- page to worker: the start message carries GPIO out of every machine (`osPins`, `[value, enable]` by component id);
  while a worker run holds the link, a change of a port's outputs posts them again (`{ type: 'osPins' }`, once a task)
  instead of asking the canvas to simulate. The worker keeps the copy (`loadMirrored`), and the part drives GPIO out
  from it where it has no machine (`gpioOutOf`); the run loop re-evaluates the parts whose outputs changed and runs
  the circuit (`SimRunLoop.touchParts`, through `ClockRunner.setStates` with no keys);
- worker to page: a snapshot carries the part's input pins as the worker's run left them; the client hands the
  parts a snapshot changed to their `fromWorker` hook (`PartDefinition.fromWorker`, `partsFromWorker`), and the OS
  machine's gives GPIO in and IRQ0-7 to its machine (`applyPinsShown`). Every level in between goes too: the kernel
  hook in the worker (no machine there) logs each change of the inputs its evaluations read (`logOsInputs`, at most
  `OS_EDGES_MAX` = 4096 a part between two snapshots, the oldest dropped past that), the next snapshot carries the log
  (`osEdges`; a snapshot goes for it even when the lists did not change) and the client replays it into the machine
  in order before the snapshot's own levels (`osEdgesShown`), so every edge latches (`*_ip`, the PLIC's gateway) as
  on the page. During a worker run a simulation of the page's copy does not hand the machine its inputs (they would
  arrive twice, out of order). An input clicked on the page is the page's own
  run (its simulate on the page passes the levels at once) and an input edit for the worker, as for any part.
- a machine made (its window, its attribute row) or built anew (a new profile or memory size) takes the levels its
  part already shows at once (`applyPinsOf`, `inputs.ts`), on the page and during a worker run: neither a
  simulation nor a snapshot would bring inputs that do not change;
- when a run during which a port's outputs changed ends (its final snapshot applied, the wait for it over, or a
  refusal), the client asks the canvas to simulate once (`settleOsPins`), unless a new run has begun: the last change
  may have reached the worker after the last snapshot the page showed (a final on a base whose insides were of their
  time carries no parts).

With pin sync (below) a machine waits after a change of its outputs until a snapshot names the post that carried them
(`osSeq`): the client counts its `osPins` posts (`osPinsSeq`), the worker keeps the last one it took and names it in
its next snapshot, which goes even when the circuit did not change. Inputs reach the machine one snapshot late (at most
a frame). Before track Q the part had no kernel hook:
fast mode left the whole circuit on the engine and the worker refused it. Measured with
`node tests/sim-worker/osMachine.mjs blocks` (the RV32I Game Console running Blocks next to an OS machine,
2 s each, three rounds alternating before and after on a loaded machine, so read them as relative): at 63c039f the
page's clock runner ran it at 0.03 kHz (on the engine) with the pins open or wired, and the worker refused it; after,
17 kHz on the page and 16 kHz in the worker, open or wired, the same as the circuit without the machine (17 / 15.5
kHz). The test checks the worker does not refuse and the runner stays on the kernel. `tests/os-gpio/gui.mjs` checks
the same in the app (the Brick Game device with and without a machine beside it, the worker on).

**Latency (pin sync).** On a real SoC a store to the GPIO block reaches the pad within a few core cycles, and a pin's
new level shows in `input_val` after the input synchroniser's two flip-flops (SiFive GPIO0 on the FE310); the PLIC
latches a level-high source in its gateway at once. So a program sees the circuit's answer to its own output within a
load or two, and the circuit sees every edge the program makes. The machine here runs free, in slices of up to 15 ms
(section 5), and until this change met the circuit only between slices:

| Measured headless (`test:os-gpio` part 11, `tests/os-gpio/latency.ts`; GPIO out 0 wired back to GPIO in 0, instruction timebase) | before | after |
| --- | --- | --- |
| 400 toggles of GPIO out 0 as fast as the program can: edges the circuit sees (normal, fast, worker) | 0 (one slice made them all; the circuit saw the last level) | 400 |
| store to the simulation that shows it | up to a slice (about 300 000 instructions at 20 MIPS) | 1 instruction |
| toggle, then poll `input_val` until the loopback follows: loads a trip (normal, fast, worker) | about 90 000 (one trip a slice) | 1.0 |

How (`OsRunner.pinSync`, `OsMachine.yieldOnPins`): while the part's GPIO out is wired (as the last simulation of the
part on the page found it: `SimContext.isConnected`, `KernelIo.outConnected` on the kernel), a change of the port's
outputs stops the core right after the store (as the exit register does; the batch returns and `pinsYielded()` says
why), the slice ends and the run holds until the runtime says the circuit has taken the new levels
(`OsRunner.pinsTaken`): on the page the part's next simulation, on the engine or the kernel (`pinsTakenOnPage`), whose
settled answer on GPIO in and IRQ0-7 the machine then has; during a worker run the first snapshot that names the post
(above). Nothing calls it (no canvas, a hidden page whose worker paused): the run goes on after `PIN_WAIT_MS` (50 ms).
The program cannot tell: on the instruction timebase the wait takes no instructions and no MTIME; on a real-time
timebase MTIME follows the host's clock through it, as real time passes for the circuit too.

The cost is one simulation of the circuit (on the page) or one snapshot round (worker) per change of the outputs:
headless with a one-part circuit about 0.1 ms on the page and 1 ms through the worker thread (which acks at once); in
the app a page simulation includes the canvas's render, and the worker's snapshots go at most a frame apart while one
is in flight, so a program that bit-bangs GPIO out runs at a few hundred to a few thousand edges a second instead of
millions. That is the price of showing every edge; a program that changes its outputs on a timer (the preset's
running light, Linux's gpioset) does not notice it. `speed.c` (no pins) stays at the same MIPS.

What is still not as on the hardware:

- the machine and the circuit share no time axis: the circuit's clock (the clock runner's rate) and the machine's
  instructions or MTIME run side by side, so how many circuit clock ticks pass between two stores depends on the
  host, not on the program; a circuit that must see an exact number of instructions between edges needs the
  instruction timebase and its own clock driven from GPIO out;
- `input_val` takes a new level at once, not two cycles later (within the 2-load bound the test checks);
- through the simulation worker the machine gets the circuit's input levels one snapshot late (at most about a
  frame), all of them in order (above), but not at their time: a program that measures a pulse's width by polling
  `input_val` sees the levels of one snapshot in a burst. Edges and the PLIC's latch are as on the hardware.
  Measured (`test:os-gpio` part 11: a 5 kHz clock on IRQ0 and GPIO in 0, run by the worker, the machine paused):
  before, 17 rises of IRQ0 reached the machine in 80 snapshots over 4284 clock steps; after, 2157 in 76 snapshots
  over 4313 steps, every rise.

**Files saved before the pins.** A part saved before track O (main b267a9e and older) has no pins; its file opens
through the old-file converter (`src/utils/legacyOsMachine.ts`, from `upgradeLegacyCircuit`: the page's file open,
the autosave restore and the IC library), which gives it the pins with a new part's ids and places, and keeps its
settings. Its body is 30 px taller than it was (the strip for the pins' names).

The part never builds its machine from `simulate` (it only looks one up), so headless runs of a circuit stay
deterministic; the body builds it on the page.

**The device tree** (profile V, also in the Linux mode's tree; `devicetree.ts` `gpioNodes`):

```dts
gpio0: gpio@f0002000 {
	compatible = "sifive,gpio0";
	reg = <0xf0002000 0x1000>;
	interrupt-parent = <&plic>;
	interrupts = <32 33 34 ... 63>;   /* one PLIC source per pin, as gpio-sifive expects */
	gpio-controller;
	#gpio-cells = <2>;
	interrupt-controller;
	#interrupt-cells = <2>;
	ngpios = <32>;
};
```

The IRQ inputs have no node of their own (a program claims sources 24..31 directly). With the kernel's
`CONFIG_GPIO_SIFIVE`, `GPIO_CDEV` and libgpiod (track L) the BusyBox shell sees `gpiochip0 [f0002000.gpio] (32
lines)`; `test:linux-boot` drives it with gpioset / gpioget / gpiomon.

**C**: `lds_gpio.h` (`gpio_output`, `gpio_input`, `gpio_write` / `set` / `clear` / `toggle` / `read`,
`gpio_irq_rise` / `fall` / `high` / `low`, `gpio_irq_clear`, `plic_enable` / `disable` / `claim` / `complete` /
`pending`, M context; `LDS_GPIO_IRQ(n)`, `LDS_EXT_IRQ(i)`). Complete a claimed source before disabling it: the PLIC
ignores a completion for a disabled source. The PLIC's gateways follow the RISC-V PLIC specification, not QEMU: a
level-triggered source's pending bit is set while its line is high and the source is not in flight, and only a claim
clears it (a line that drops before the claim leaves it set; QEMU's sifive_plic clears it). So the pending bit is no
level reading: a program that needs the line's level (the button's release) completes the claimed source and reads
the pending bit right after: set means the line is still high. The samples hold the button's source in flight while
it is held and look for the release that way. The sample "OS machine pins" (`src/rv32iProgram/samples/osGpio.ts`, build
target t-m) and the preset **OS machine: LEDs, Switches and a Button** (`os_machine_gpio`, Processor; its built-in
ELF in `src/presets/osMachine/gpioDemoElf.ts`, rebuilt by `OS_GPIO_ELF_UPDATE=1 npm run test:os-gpio`): a running
light on GPIO out 7:0 paced by the machine timer (1 MHz timebase), its speed from 8 switches on GPIO in 23:16 (a GPIO
interrupt on each change), a button on IRQ0 counting presses on two hex digits (GPIO out 15:8) and the terminal.
Saved parts keep a built-in program as `elf` (base64), `elfName` and `autorun`.

**RTOS samples** (`src/rv32iProgram/samples/osGpioRtos.ts`, track Q): the same program on the same preset with
FreeRTOS ("OS machine pins with FreeRTOS", target t-m-freertos: a task steps the light, a higher-priority task waits on
a queue that the interrupt handler `freertos_risc_v_application_interrupt_handler` fills with the PLIC sources it
claims) and with the Mini RTOS ("OS machine pins with the Mini RTOS", `lds_task.h`, target t-m: cooperative tasks, no
interrupts; the button's task polls the PLIC for IRQ input 0: pending bit, claim, and complete-then-pending for the
release, with the source enabled and mie.MEIE off). Load their ELF in the machine's window.
FreeRTOSConfig.h counts 2000 MTIME counts a tick (made for the template); on the 1 MHz timebase a tick is 2 ms, so the
FreeRTOS sample converts milliseconds itself (`MS()`, 500 ticks a second). The Mini RTOS sample sets `LDS_TASK_HZ` to
the timebase (CYCLES reads MTIME on the OS machine).

Tests: `npm run test:os-gpio` (the port's registers, the IRQ path on T and V, the device tree, a C program on both
profiles, the WFI wake, the preset run through its circuit, a machine saved before the pins opened and run, the two RTOS
samples on the preset, the preset with a clock run by the simulation worker in a worker thread while the machine
runs on the main thread, and the latency bounds above).

## 10. A file in memory (the data file; Doom step 2)

A bare program has no disk. The machine can hold one file for it instead (`OsMachine.setDataFile({ bytes, name })`,
the window's **Data file** row in profile V's bare mode): every reset writes the file's bytes into the RAM at
`DATA_FILE_ADDRESS` = `0x8200_0000` and, just below, a header at `DATA_FILE_HEADER` = `0x81FF_FFF0`:

| Address | Word |
| --- | --- |
| `0x81FF_FFF0` | `DATA_FILE_MAGIC` = `0x4C44_5357` ("LDSW" as a little-endian word); anything else: no file |
| `0x81FF_FFF4` | the file's length in bytes |
| `0x8200_0000` | the file |

- The program reads the file as memory (the Doom port's `fopen` of its WAD hands out a `FILE` over it); a store into it
  changes the copy until the next reset. The program's own chunks are written after the file, so an image that
  overlaps the area wins; a program that uses the file keeps its heap and stack out of `0x81FF_FFF0` and above.
- The RAM must reach the header and the whole file: 32 MB at most with 64 MB of RAM, none with 16 MB or in profile T
  (RAM at `0x1000_0000`). `setDataFile` returns false (nothing changes) when it does not fit; the Linux mode refuses
  it (Linux takes an initramfs).
- The part keeps the file in its run-time object (as the initramfs: not in the circuit file) and gives it to every
  machine built anew; one built with a smaller RAM does not hold it, and the row says so. Loading or clearing it resets
  the machine, paused.
- Tests: `npm run test:os-machine` (placement, the header, a reset and a program load keep it, too large and the
  Linux mode refused, cleared).

The preset "OS machine: Doom" uses it for freedoom1.wad: [os-machine-doom.md](os-machine-doom.md).
