# Debugging the RV32IM processor with gdb or lldb

[Türkçe](gdb.tr.md)

The desktop app has a **GDB server** in the RV32IM part. A debugger connects to it over TCP and controls the
processor: registers, CSRs, memory, breakpoints, watchpoints, single steps, and Ctrl-C. Any debugger that speaks the
GDB remote protocol works: `riscv64-unknown-elf-gdb`, `riscv32-unknown-elf-gdb`, `gdb-multiarch` or `lldb`. The web
edition has no sockets, so it does not show the control.

## 1. Start the server

1. Select the RV32IM part. Under its run controls, tick **GDB server**. The default port is 3333; change it before
   you tick the box.
2. The status line shows `Waiting for gdb on 127.0.0.1:3333`. If it reports an error, the port is in use: pick
   another one.
3. Load the program as usual ("Load ELF…" or the assembler window). Keep the ELF file: the debugger reads symbols
   and line numbers from it. Build it with `-g` for source-level debugging.

The server listens on 127.0.0.1, so only this computer can connect. The app-wide network setting (the one in the
Telnet terminal window) switches it to 0.0.0.0, so other machines on the network can connect too. Only one debugger
can be connected at a time.

## 2. Attach with gdb

```
riscv64-unknown-elf-gdb program.elf
(gdb) target remote 127.0.0.1:3333
(gdb) break main
(gdb) continue
(gdb) info registers
(gdb) stepi
(gdb) x/4wx $sp
(gdb) watch counter        # stops before the store that writes it
(gdb) detach
```

`gdb-multiarch` works the same way. gdb reads the target description from the stub, so it knows the machine is
RV32 and which CSRs exist (`info registers csr`, `p $mstatus`). `hbreak` sets a hardware breakpoint. `rwatch` and
`awatch` stop on reads and on any access. Ctrl-C stops a running program.

## 3. Attach with lldb

```
lldb program.elf
(lldb) gdb-remote 127.0.0.1:3333
(lldb) breakpoint set --name main
(lldb) continue
(lldb) register read
(lldb) stepi
(lldb) detach
```

The LLVM installer for Windows ships `lldb.exe` (for example in `C:\Program Files\LLVM\bin`).

## 4. How it behaves

- **On attach** the processor stops. On `detach` it runs on. `kill` leaves it stopped.
- **continue** lets the core run on the circuit's clock, one instruction per rising edge, so the simulation must be
  running. Peripherals see the program exactly as they do without a debugger. **stepi** runs one instruction at
  once, as the panel's Step button does, even when the clock is paused.
- **Breakpoints and watchpoints** are kept by the server, not written into memory, so they also work on ROM. A
  watchpoint stops *before* the load or store runs, as RISC-V debug triggers do. gdb then steps over the instruction
  itself and shows the old and the new value.
- The panel still works while gdb is attached. Its Pause button stops a continue (gdb reports SIGINT), and its
  breakpoints also stop the core (gdb reports SIGTRAP).
- An `ebreak`, or an `ecall` with no trap handler, stops with SIGTRAP. An illegal instruction stops with SIGILL. A
  misaligned access stops with SIGBUS and a failed bus access with SIGSEGV.
- Memory reads and writes go over the processor's bus and do not show up in the bus trace. A read-only memory may
  refuse a write, for example gdb's `load`.

## 4b. The processor on the canvas (the RV32I template)

The **RV32I debugger** window ("RV32I debugger…" in the menu) has the same **GDB server** row on the desktop. It
serves the processor the debugger finds on the canvas: the RV32I template, its privileged variant, or a processor of
your own whose parts are labelled or bound in the window (a PC and an IMEM at least).

- A packet from gdb pauses the canvas's clock. The server runs a copy of the circuit and shows it on the canvas after
  every stop, step or memory write, and a few times a second during a `continue`. If you run or edit the circuit
  on the canvas while gdb continues, the continue stops (gdb reports SIGINT) and the debugger goes on from the
  canvas.
- Memory is IMEM at 0x0000_0000 and DMEM at 0x1000_0000. Writes go into the memories' contents (gdb's `load` works);
  registers, the pc and CSRs cannot be written, and CSRs are not read.
- The program's end is reported: a write to EXIT as an exit with its code, a trap without a handler (mtvec = 0) as
  SIGTRAP (ecall, ebreak, an interrupt) or SIGILL (an illegal instruction).
- On the privileged template the pc is PCU's fetch PC, so a breakpoint on an interrupt handler stops before the
  handler's first instruction (the RV32IM part's core stops there too).

## 4c. The OS machine, and the Linux kernel on it

The OS machine's window has the same **GDB server** row on the desktop. A continue runs the machine at its own speed
on its runner (not on a circuit clock), with the server's breakpoint and watchpoint check before every instruction.

In the **Linux mode** memory is the current address space, as QEMU's gdb stub shows it: while the hart is in S- or
U-mode with paging on, an address goes through Sv32 with the hart's `satp`. So kernel addresses (0xC000_0000 and
up) and the running process's user addresses both work; a page that is not mapped reads as an error. The walk has
no side effects (it fills no TLB entry and sets no A / D bit) and ignores the page permissions, so a debugger can
read a user page from the kernel and kernel text from anywhere. With paging off (satp Bare, early boot) the address
is physical.

Debugging the kernel with the images of `scripts/linux` (`vmlinux` has the symbols and DWARF):

```
lldb vmlinux
(lldb) gdb-remote 127.0.0.1:3333          # the machine halts, usually in arch_cpu_idle
(lldb) breakpoint set --name do_sys_openat2
(lldb) continue                            # type a command in the window, e.g. cat /proc/version
(lldb) frame variable                      # filename="/proc/version": a user pointer, read through satp
(lldb) memory read --format c --count 13 &linux_banner
(lldb) breakpoint delete --force
(lldb) detach                              # the machine runs on
```

`riscv64-unknown-elf-gdb vmlinux` with `target remote 127.0.0.1:3333` works the same way. A breakpoint is checked
against the pc, which is a virtual address, so kernel symbols from `vmlinux` stop where they should. Watchpoints use
virtual addresses too. While the machine is halted no time passes for it: the guest's clock (MTIME) stands still on
the instruction timebase and is not advanced on a real-time one, so a long halt does not flood the kernel with timer
interrupts when it continues. The goldfish RTC keeps following the host's clock.

`npm run test:linux-boot` checks all of this headless when the images are there (`tests/linux-boot/gdb.ts`):
attach, registers and satp, `linux_banner` at its kernel address, a breakpoint on `do_sys_openat2` hit by a shell
command and its user-space file name argument, Ctrl-C, detach, and the same with lldb and `vmlinux` over TCP.

## 5. Protocol support (for tool authors)

The stub is `src/gdb/stub.ts`. It supports `qSupported` (PacketSize=4000, QStartNoAckMode, qXfer:features:read,
swbreak, hwbreak, vContSupported), `?`, `g`/`G`, `p`/`P`, `m`/`M`/`X`, `c`/`C`, `s`/`S`, `vCont` (c, C, s, S, t),
`Z0`-`Z4`/`z0`-`z4`, `k`, `vKill`, `D`, `qAttached`, `qC`, `qfThreadInfo`, `qHostInfo` and `qProcessInfo`, plus
Ctrl-C (0x03). Registers are numbered as gdb's riscv port numbers them: x0..x31 are 0..31, pc is 32, and CSR n is
65 + n. There is one thread (id 1) and the stub runs in all-stop mode. Other packets get the empty reply.
