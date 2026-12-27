# Profile V devices (v4 phase D, track D2)

Turkish summary: [profile-v-devices.tr.md](profile-v-devices.tr.md).

The device set of the fast core's profile V (`lds-m-profile.md` §7, QEMU `virt`-like), as an OS machine (track C1,
`src/soc/osMachine`) consumes it. Code: `src/soc/profileV/`, `src/soc/uart16550/`, `src/soc/rv32im/plic.ts`. Tests:
`npm run test:profile-v` (`tests/profile-v/`).

## Memory map

| Device | Base | Size | Module | Interrupt |
| --- | --- | --- | --- | --- |
| Test finisher (`sifive,test0`) | `0x0010_0000` | `0x1000` | `TestFinisher` | - |
| RTC (`google,goldfish-rtc`) | `0x0010_1000` | `0x1000` | `GoldfishRtc` (the host's clock) | PLIC source 11 (its alarm) |
| CLINT (`sifive,clint0`) | `0x0200_0000` | `0x1_0000` | `Rv32imClint`, layout `'clint'` | MSIP, MTIP |
| PLIC (`sifive,plic-1.0.0`) | `0x0C00_0000` | `0x40_0000` | `Rv32imPlic` | context 0 MEIP, context 1 SEIP |
| 16550A UART (`ns16550a`) | `0x1000_0000` | `0x100` | `Uart16550` | PLIC source 10 |
| GPIO port (`sifive,gpio0`) | `0xF000_2000` | `0x1000` | `SifiveGpio` (`src/soc/sifiveGpio`) | PLIC sources 32..63 (pin n = 32 + n) |
| IRQ inputs (the OS machine's IRQ0-7) | - | - | `OsMachine.setIrqInputs` | PLIC sources 24..31 |
| RAM | `0x8000_0000` | config, at most 64 MB | `FlatRam` (optional) | - |

## Building the set

```ts
import { buildProfileV, profileVDtb, UartTerminalSession } from '../soc';

const v = buildProfileV('machine-id', { ramBytes: 32 << 20, timebase: 'external' });
v.devices;            // ProfileVDevice[] sorted by base: { kind, node, base, size, slave?, irq? }
v.deviceAt(address);  // binary search over the table
v.transact(t);        // routes one SocTransaction (noResponse in a hole)
v.reset();
```

`ProfileVConfig` (all optional in the overrides): `ramBytes` (16 MB), `timebase` (`'external'`: the machine advances
MTIME, `'instructions'`: the core counts), `timebaseHz` (10 MHz, the DT's timebase-frequency), `plicSources` (63, at
most 63; at least 63 with `gpio`), `gpio` (true: the GPIO port; `v.gpio`, null without it),
`uartIrq` (10), `rtcIrq` (11, a free source), `uartRegShift` (0, or 2 for word-spaced registers), `uartClockHz`, `uartRxTimeout` (0), `isa`
(`"rv32ima"`), `mmuType` (`"riscv,sv32"`, `''` to leave it out), `bootargs`, `ram` (true; false when the machine
brings its own flat RAM, then the RAM descriptor has no `slave` and `v.ram` is null).

A descriptor's `slave` is a plain `SocSlave`; a machine with its own fast path may skip the table for RAM and call
`slave.handle(t)` only for the devices.

## Wiring into the core

- Core: the OS machine builds `new Rv32imCore(bus, RV32IMA)` in its bare mode (M-mode with the A extension) and
  `RV32IMA_SU` in the Linux mode, so the default `isa` (`"rv32ima"`) holds for both.
- CLINT: `new Rv32imCore({ transact, master, timer: v.clint })` (or `core.attachTimer(v.clint)`); with an external
  timebase the machine calls `v.clint.advance(ticks)` / `setTime()`.
- PLIC: `v.plic.onOutputs = (meip, seip) => { core.csr.meip = meip; core.csr.seip = seip; }` — called on every change
  of either line, so `run(n)` batches need no polling. Also readable as `v.plic.meip`, `v.plic.seip`
  (`interruptPending` = `meip`, the RV32IM part's name). `csr.seip` is or-ed into mip.SEIP (bit 9).
- Devices raise PLIC sources with `plic.setSource(id, level)` (level-triggered, as QEMU: pending follows the line
  while the source is not in flight; a completion re-arms it if the line is still high). `buildProfileV` connects
  the UART: `uart.onIrq = (level) => plic.setSource(uartIrq, level)`.
- Finisher: `v.finisher.onFinish = ({ kind, code }) => ...` with kind `'pass'` (0x5555), `'fail'` (0x3333, code =
  bits 31:16) or `'reset'` (0x7777); `v.finisher.last` keeps the last one.

## GPIO and the IRQ inputs

`buildProfileV` adds the GPIO port in its own function (`gpioDevice`): a `SifiveGpio` at `LDS_GPIO_BASE`
(0xF000_2000) whose pin n line drives PLIC source `LDS_GPIO_IRQ_BASE + n` (32 + n); its descriptor has `irqs` (32..63)
instead of `irq`. The OS machine drives the pins from outside with `setGpioInputs(value, driven)` and reads
`gpio.outputs()`. The machine's IRQ inputs, `setIrqInputs(levels)`, raise sources `LDS_EXT_IRQ_BASE + i` (24 + i,
`LDS_EXT_IRQS` = 8) level-sensitively; they are the machine's, not a device of the set, and have no DT node. The same
addresses and sources hold in profile T. Registers, semantics and the sync with the circuit: os-machine.md §9.

## UART and the terminal

`Uart16550` is a byte-register 16550A: RBR/THR/IER/IIR/FCR/LCR/MCR/LSR/MSR/SCR, DLAB with DLL/DLM, 16-byte FIFOs
with trigger levels 1/4/8/14, RX data, character timeout, THRE, line status (overrun) and modem status interrupts,
loopback. Transmission is instant (THRE is set again at once). The host side:

- `uart.host = { transmit(byte) }` receives what the program sends;
- `uart.receive(byte)` delivers a byte (false when it was lost: receiver full, or loopback);
- `uart.advance(ticks)` lets time pass for the character timeout (`uartRxTimeout` ticks; 0 = at once).

`UartTerminalSession` connects a UART to `src/terminal`: `new UartTerminalSession(inboxId, { cols, rows })`,
`session.attach(v.uart)`; transmitted bytes feed a `TermScreen` (`session.screen`, `session.text()`,
`session.subscribe(fn)`), and `session.pump()` moves bytes typed for `inboxId` (`inboxType`, the terminal window)
into the receiver while it has room, so typing ahead never overruns it. `TERM_CLEAR` clears the screen.
`session.state` / `restore()` keep the inbox cursor and the screen as plain values. A machine calls `pump()` and
`uart.advance(executed)` after each `run(n)` batch.

## Device tree

`profileVTree(v)` builds a `DtNode` tree from the set (memory, cpus with `riscv,isa`, `mmu-type`,
`timebase-frequency` and a `riscv,cpu-intc`, the CLINT on MSI / MTI, the PLIC with `interrupts-extended =
<&cpu0_intc 11 &cpu0_intc 9>` for the M and S contexts, `riscv,ndev`, `riscv,max-priority`, the UART with
`interrupt-parent = <&plic>`, the finisher with syscon-poweroff / syscon-reboot, the goldfish RTC, the GPIO port, chosen `stdout-path`
and `bootargs`). The GPIO node, as Linux's `gpio-sifive` expects it (one parent interrupt per pin):

```dts
gpio0: gpio@f0002000 {
	compatible = "sifive,gpio0";
	reg = <0xf0002000 0x1000>;
	interrupt-parent = <&plic>;
	interrupts = <32 33 34 ... 63>;
	gpio-controller;
	#gpio-cells = <2>;
	interrupt-controller;
	#interrupt-cells = <2>;
	ngpios = <32>;
};
```
`profileVDts(v)` is its source text; `profileVDtb(v)` the flattened blob (version 17, phandles for the
referenced labels) for a kernel or OpenSBI (a1 at boot). `fdtRead` / `fdtFind` / `fdtCells` / `fdtStrings` decode a
blob. Zephyr (`zephyr/boards/lds/lds_v`) and Linux 6.18 (`linux-boot.md`) boot with this tree.

## PLIC compatibility

The PLIC keeps the RV32IM part's behaviour: sources reset to priority 1, so programs that never write priorities
still interrupt, a non-zero threshold still masks them, equal priorities claim the lowest id first, and offsets
outside the register arrays still answer a bus error. Changes visible to old programs: the priority, pending and
enable arrays are mapped in full (entries past the sources read 0 instead of a bus error) and a completion is
ignored unless the source is enabled for that context (the PLIC specification).

## Test program

`toolchain/rv32i/lds-v.ld` (RAM at 0x8000_0000, 1 MB), `crt0-v.S` (stack, mtvec, .bss, exit through the finisher) and
`uart.c` (built with `-march=rv32im_zicsr_zifencei -mno-relax`) show the minimal profile-V C runtime; they are the
`build.json` target `v` (`lds-m-profile.md` §8).
