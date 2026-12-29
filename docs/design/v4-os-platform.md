# v4 roadmap: an OS / RTOS platform

Status: inventory, gap analysis and roadmap only (no product code). Base: `main` at 7459e72. Turkish summary:
[v4-os-platform.tr.md](v4-os-platform.tr.md).

Goal: LDS becomes a computer-engineering tool in which a student can build and run real RTOS / OS work, in two
layers that run the same C programs:

1. **Circuit layer**: the RV32I template (`src/presets/rv32i`) gains CSRs, traps, interrupts and a timer, built from
   visible standard parts, so a student can build (and open) every piece.
2. **Fast core layer**: a behavioural RISC-V core at MHz rates with the privileged architecture (M, later S and U
   modes), a CLINT-style timer and a PLIC-style interrupt controller, later an Sv32 MMU, enough for FreeRTOS and
   Zephyr and, at the end, a small Linux. GDB remote debugging, tracing and profiling on top.

Items marked *(verify)* come from knowledge of the external projects, not from a check made for this document.

## 1. Inventory: what exists today

### 1.1 Processor implementations

| What | Where | ISA | Privileged / traps | Clocking |
| --- | --- | --- | --- | --- |
| RV32I template (circuit) | `src/presets/rv32i/template.ts`, `units.ts` (8 unit ICs: PCU, DEC, IMM, REGS, ALU, BRU, LSU, BUS) | RV32I, single cycle | **None.** The decoder raises HALT for *every* SYSTEM opcode (ECALL, EBREAK, and so any CSR instruction or MRET); FENCE is a no-op; no illegal-instruction detection | one instruction per circuit clock cycle |
| `Rv32imCore` (behavioural) | `src/soc/rv32im/cpu.ts`, `csr.ts`, `isa.ts`, `plic.ts` | RV32IM + Zicsr; FENCE, FENCE.TSO, WFI (no-op), ECALL, EBREAK, MRET | **M-mode only**: mstatus (MIE, MPIE; MPP reads 3), misa (RV32IM), mie (MSIE/MTIE/MEIE bits writable), mip (only MEIP, from the PLIC), mtvec (direct and vectored), mepc, mcause, mtval, mscratch, mcycle(h), minstret(h), cycle/time/instret(h) shadows, mvendorid/marchid/mimpid/mhartid = 0, mstatush, and dcsr/dpc/tselect/tdata1/tdata2/tinfo as plain storage. Synchronous exceptions trap with the right causes (misaligned / faulting fetch, load, store; illegal; breakpoint; ecall-M). Interrupts: machine external only (cause 11). Before software writes mtvec, a trap halts the core with a message instead (ECALL / EBREAK then act as stop / breakpoint) | one instruction per rising edge of the part's clock pin |
| RV32IM part | `src/parts/rv32im` | as `Rv32imCore` | plus a minimal PLIC (`plic.ts`, at 0x0C00_0000 by default): up to 32 level-triggered sources (the IRQ pins), pending / enable / threshold / claim-complete at the standard context-0 offsets, **no priority registers** (an unmapped offset answers a bus error) | the circuit's clock |
| Nios II core / part | `src/soc/nios2`, `src/parts/nios2` | Nios II/e-like | estatus / bstatus, ienable, eret / bret, 32 IRQ inputs | the circuit's clock |
| Table-driven ISA | `src/isa` (RV32I description, `isa-diff` keeps it equal to `src/soc/rv32im`) | RV32I description file | none | assembler / disassembler only |

`Rv32imCore` is already the reference model: `tests/rv32i/lockstep.ts` runs the template and the core in lockstep
(PC, x1..x31, RAM writes per instruction), `tests/rv32i-c` runs compiled C on it over `tests/rv32i/refBus.ts` (the
template's memory map as a behavioural bus).

Missing everywhere: the timer interrupt (no mtime / mtimecmp, `time` reads the cycle counter), the software
interrupt (MSIP), FENCE.I (Zifencei; decodes as illegal), the A extension (LR/SC, AMOs), the C extension, S and U
modes, medeleg / mideleg, satp and any address translation, PMP, `mcounteren`, the hardware performance counters,
WFI that actually waits.

### 1.2 Speed

**Update (2026-12-26, main at 3464329)**: since this inventory, `Rv32imCore` got a ring-buffer trace with lazy
disassembly, a decoded-instruction cache and numeric dispatch, and `SocMemory` paged typed arrays. `npm run
bench:cores` now gives **32 - 49 MIPS** on a flat bus and **16 - 21 MIPS** over the SoC bus (C programs at -O2
included); the RV32IM part in a circuit runs at the clock runner's rate (about 136 k instructions/s). So phase B's
engine target (30+ MIPS) is mostly met; what is left for the fast core is `run(n)` batching, the timer and the OS
machine's own free-running loop. The template also has gate-level variants now (`gateTemplate.ts`,
`src/presets/rv32i/gates`), which the privileged work leaves unchanged (see lds-m-profile.md §1). The figures
below are the original measurement.

Measured for this document on the same machine while two other agents were benchmarking (so numbers are on the low
side and noisy): the loop of `tests/rv32i/lockstep.ts`'s speed run (ALU, SW, LW, branch, shift, add, jump), headless
Node, `Rv32imCore.tick()` over `RefBus` (RAM write log disabled), 5 runs of 3 M instructions:

| Model | Instructions / s |
| --- | ---: |
| RV32I template, kernel, headless (v3 doc §4.1) | 18 k - 27 k |
| RV32I template, GUI, main thread / simulation worker (v3 doc §4.2) | 11.5 k / 26 k |
| `Rv32imCore`, headless, as it is | **3.1 - 3.6 M** |
| Throwaway minimal JS interpreter (scratch, not committed: switch on opcode, flat `Int32Array` RAM, no trace, same loop) | **180 - 210 M** |

A CPU profile of the `Rv32imCore` run: `addTrace` 34 % (`Array.unshift` on every instruction), `formatDecoded` +
disassembly helpers ~17 % (every instruction is disassembled for the trace, shown or not), `execute` 16 %, `decode`
6 % (no decode cache), GC 5 % (one `SocTransaction` object per fetch and per access), bus routing ~5 % (a linear scan
over all slaves plus the bus trace per transaction). So the core is held back by its debugging conveniences, not by
JavaScript: a full-featured interpreter (CSR checks, interrupts, MMU, device dispatch) realistically lands at
**30 - 100 MIPS in JS**, the minimal loop shows the ceiling.

In the GUI the RV32IM part executes one instruction per circuit clock edge, so it runs at the canvas clock rate
(kHz range), whatever the core could do. The SoC memory part (`src/soc/memory/memory.ts`) is a sparse
`Map<number, number>` (random values for unwritten words), fine for teaching, slow for an OS.

### 1.3 Memory maps, bus and peripherals

**Template (Harvard)**: ROM 64 KB at 0 (instruction fetch only: the data bus cannot read it), RAM 64 KB at
0x1000_0000, MMIO at 0xF000_0000: 32 word registers (+0 OUT, +4 TTY, +8 SWITCHES, +C CYCLES, +10 EXIT; +14..+1C
the game console; +20..+7C free), expansion bus at 0xF000_1000 (8 slots of 512 B) carrying the UART (slot 0, polled:
DATA / STATUS), Tile & Sprite (slot 2), VGA text (slots 4-7). There is **no interrupt input** on the template. The
only time source is the CYCLES register (and an 8-bit counter in the expansion demo).

**SoC parts** (behavioural, wired by bus id, not by wires): `socBus`, `socMemory` (2^10 .. 2^26 bytes, so up to
64 MB), `rv32im` (+PLIC), `nios2`, `socPio`, `socJtagUart` (Altera JTAG UART registers, RE/WE interrupts),
`socVga`, `socDma` (with IRQ). There is no SoC timer, no CLINT, no 16550 UART and no SoC preset; the user places and
connects the parts.

### 1.4 Program loading and toolchain

- Bundled LLVM 23.1.7 (clang + ld.lld, `build/llvm`), flags in `toolchain/rv32i/build.json`:
  `--target=riscv32-unknown-elf -march=rv32i -mabi=ilp32 -ffreestanding -nostdlib`, `-O2`, gc-sections; desktop
  through `electron/rv32iCompiler.cjs`, web through a WebAssembly clang (`src/tools/rv32iClang`).
- Runtime: `crt0.S` (stack, .bss, .init_array, main, EXIT), `lds-rt.c` (libgcc-like mul/div/shift helpers,
  mem*/str*, a printf formatter, C++ stubs), headers `lds.h`, `uart.h`, `vga_text.h`, `tilesprite.h`, `g3d.h`. No C
  library, no heap, no `setjmp`.
- Linker script `lds-rv32i.ld`: .text in ROM, .rodata / .init_array / .data / .bss / stack in RAM (Harvard, the
  loader writes the RAM image directly).
- `src/rv32iProgram/load.ts` loads an ELF into the template's IMEM / DMEM; `src/soc/elf/reader.ts` (ELF32, checked,
  up to 128 MB file / 64 MB loadable / 200 k symbols) and `src/soc/program.ts` load into SoC memory over the bus.
- Samples (`src/rv32iProgram/samples`): small, serial (a hello, an echo and a tiny command line on the UART), snake,
  blocks, bricks, colour blocks, VGA text, tile/sprite, 3D, expansion, all chips.

### 1.5 Debugger and terminal

- **RV32I debugger** (`src/rv32iDebug`): finds PC, x1..x31, IMEM / DMEM on the canvas by labels or by user roles (so
  it works on a student's own processor too), symbols from the ELF kept in the ROM's state, listing with names,
  breakpoints by address or symbol, instruction step, run control over the clock runner (reads only the PC per run,
  so a watched run costs about an unwatched one). No watchpoints, no CSR view, no call stack, no GDB.
- The **RV32IM / Nios II parts** have their own panels (`src/parts/shared/cpu`): registers, pc, a 21-entry trace,
  breakpoints, assembler window, ELF load.
- **Terminal** (`src/terminal`): a VT100 / ANSI subset screen emulator with scrollback, keyboard focus on the canvas,
  a terminal window, an inbox that feeds typed bytes deterministically on clock edges. Parts: Terminal, UART, TTY,
  Telnet (`electron/telnetServer.cjs`: real TCP servers in the main process, 127.0.0.1 by default), which is the
  model for a GDB server.

## 2. Gap analysis

### 2.1 Cooperative mini RTOS: works today

Needs only RV32I, a stack per task and a context switch in software (save ra, sp, s0-s11 into the task control
block, load the next ones, `ret`), which is a few lines of assembly in the program. Time comes from the CYCLES
register, I/O from the polled UART. No hardware change, runs on the template (at ~10 - 25 k instructions/s in the
GUI, enough for a shell and a few blinking tasks) and on `Rv32imCore`. Missing only as content: a scheduler library
in `toolchain/rv32i` and a sample.

### 2.2 Preemptive RTOS

| Needs | Template | `Rv32imCore` |
| --- | --- | --- |
| Zicsr (CSRRW/S/C and immediates) | missing (SYSTEM = HALT) | done |
| mstatus.MIE / MPIE, MPP = 3 | missing | done |
| mtvec (direct; vectored nice to have) | missing | done |
| mepc, mcause, mtval (0 allowed), mscratch | missing | done |
| mie / mip with MTIE / MTIP | missing | mie bit writable, **MTIP never set** |
| MRET | missing | done |
| ECALL trapping (cause 11) | halts | done |
| A timer interrupt source: 64-bit mtime + mtimecmp, MTIP = mtime >= mtimecmp | missing | **missing** |
| External interrupt input | missing | done (PLIC) |
| WFI | halts | no-op (allowed by the spec) |

### 2.3 FreeRTOS RISC-V port (`portable/GCC/RISC-V`, FreeRTOS-Kernel V10.4+ / V11, MIT)

Exact requirements *(verify against the vendored version)*:

1. Base ISA RV32I (or RV32E); build with `-march=rv32i_zicsr` (clang 23 wants Zicsr named to accept CSR
   instructions). M is optional (the runtime's helpers cover mul/div).
2. Machine mode only. CSRs used by `port.c` / `portASM.S`: `mstatus` (MIE, MPIE, MPP set to 3 in each task's initial
   mstatus), `mie` (MTIE bit 7, MEIE bit 11), `mepc`, `mcause` (bit 31 = interrupt; 7 = machine timer, 11 = machine
   external; exception 11 = ecall from M), `mtvec` (direct mode pointing at `freertos_risc_v_trap_handler`; a
   vectored table is optional in V11). `mscratch` / `mtval` are not required.
3. `MRET` to start the first task and to return from every trap.
4. `ECALL` from M-mode for `portYIELD()`; the handler adds 4 to `mepc`.
5. A machine timer: memory-mapped 64-bit `mtime` and `mtimecmp` at **any** addresses given by
   `configMTIME_BASE_ADDRESS` / `configMTIMECMP_BASE_ADDRESS` (a CLINT layout is not required), MTIP asserted while
   mtime >= mtimecmp and cleared when mtimecmp is rewritten. The port reads mtime as hi / lo / hi and writes
   mtimecmp safely in two halves; the tick increment is `configCPU_CLOCK_HZ / configTICK_RATE_HZ`, so
   configCPU_CLOCK_HZ must be the mtime rate. Without an mtime, both addresses are 0 and the application supplies
   the tick from its own interrupt (`freertos_risc_v_application_interrupt_handler`).
6. An interrupt stack: linker symbol `__freertos_irq_stack_top` (or `configISR_STACK_SIZE_WORDS`).
7. The chip extensions header `freertos_risc_v_chip_specific_extensions.h`: the
   `RISCV_MTIME_CLINT_no_extensions` variant (`portasmHAS_MTIME 1`, `portasmADDITIONAL_CONTEXT_SIZE 0`).
8. `memset` / `memcpy` (in `lds-rt.c`), one heap file (`heap_4.c`, `configTOTAL_HEAP_SIZE` in RAM).
9. Size: kernel ~6 - 10 KB code; 64 KB of RAM is enough for 4 - 8 tasks with 1 - 2 KB stacks. The template's
   Harvard split is no problem: FreeRTOS never reads its .text as data and the LDS linker script puts .rodata in RAM.

### 2.4 Zephyr, minimal *(verify)*

**Status (track D3): runs on the OS machine in profile V.** Board `lds_v` in the out-of-tree board root `zephyr/`
(`zephyr/boards/lds/lds_v/README.md`), Zephyr v4.5.1, SDK 1.0.1, RV32IMA + Zicsr + Zifencei (no C, no PMP; A since
the v4 leftovers, when the bare profile-V core got it), timebase-frequency 10 MHz; hello_world, synchronization,
philosophers, the shell sample, `zephyr/samples/atomics` and `zephyr/samples/gpio_irq` (GPIO pin interrupts on PLIC
sources 32..63 through `sifive,gpio0`; the board's `MAX_IRQ_PER_AGGREGATOR` is 64) are in `tests/zephyr/elf` and boot in
`npm run test:zephyr`. No device needed a change. The notes below were the plan.

- ISA: RV32I + Zicsr + **Zifencei** (Zephyr's RISC-V arch always adds `_zicsr_zifencei`; FENCE.I must decode, as a
  no-op on a cacheless core). M, A, C optional (atomics fall back to C code with interrupt locking without A).
- Privileged: M-mode, mstatus / mie / mip / mtvec / mepc / mcause / mtval, MRET, ECALL (Zephyr uses it for
  `irq_offload`, kernel oops / panic and syscalls). `mscratch` with some options. PMP optional (stack guard off).
- Timer: the `riscv,machine-timer` binding (separate mtime / mtimecmp registers) or `sifive,clint0`; 64-bit.
- Interrupt controller: optional; the `sifive,plic-1.0.0` driver writes per-source **priority** registers (base +
  4 n), so the LDS PLIC needs them (at least as storage) before Zephyr can use it.
- Console UART: `ns16550` (the common choice) or `altera,jtag-uart` (exists in Zephyr for the Nios II boards, would
  match `socJtagUart`).
- A board in an out-of-tree board root: board.yml, Kconfig, devicetree (memory, cpu, timer, uart), defconfig.
- Built outside LDS with the Zephyr SDK (GCC) and west; LDS loads the ELF.
- Sizes: hello world ~15 - 20 KB ROM, ~4 - 8 KB RAM; the shell sample ~50 KB ROM, ~20 KB RAM.
- **The template cannot run it as is**: with XIP Zephyr copies .data from ROM to RAM at boot and keeps .rodata in
  ROM, i.e. it reads the ROM as data, which the Harvard template cannot. Either a data read port on the ROM (a
  template option), or Zephyr only on the fast core.

### 2.5 Linux-class *(verify)*

- **MMU Linux (mainline)**: RV32IMA + Zicsr + Zifencei (C optional with `CONFIG_RISCV_ISA_C=n`, but almost every
  prebuilt RV32 image uses C); M, S and U modes; medeleg / mideleg; the S CSRs (sstatus with SUM / MXR, sie, sip,
  stvec, sepc, scause, stval, sscratch, satp, scounteren) and mcounteren; **Sv32** (2-level tables, 4 KB pages and
  4 MB megapages, A / D bits updated by hardware or reported as page faults), SFENCE.VMA, the full page-fault causes
  12 / 13 / 15; `rdtime` (implemented or emulated by the SBI); WFI.
- **SBI** (v0.2+): OpenSBI (BSD-2-Clause) as M-mode firmware (`fw_jump` / `fw_dynamic`, generic platform from the
  device tree; it also emulates misaligned accesses and `rdtime`), or a small SBI built into the emulator (base,
  TIME `set_timer`, IPI, RFENCE, HSM, SRST, DBCN / legacy console), as many small emulators do.
- Platform: a device tree blob (memory, `riscv,isa = "rv32ima"`, `mmu-type = "riscv,sv32"`, timebase-frequency,
  CLINT / ACLINT, PLIC with priorities and an S-mode context, `ns16550a` UART, bootargs), the kernel `Image`, an
  initramfs (busybox).
- RAM: 32 MB minimum with a busybox initramfs, 64 MB comfortable (`socMemory` already allows 2^26).
- **nommu alternative**: Linux in M-mode without MMU (`CONFIG_MMU=n`, `CONFIG_RISCV_M_MODE`), RV32IMA + CLINT + UART
  only, as cnlohr's mini-rv32ima shows; check that current mainline / buildroot still support RV32 nommu.
- Boot needs hundreds of millions of instructions: minutes at today's 3 MIPS, seconds at 50+ MIPS.

## 3. Proposed architecture

### 3.1 The fast OS core

`Rv32imCore` becomes the fast OS core: it already has the M-mode CSR file, the trap entry, MRET, the PLIC and a
lockstep test bench against the template. It is split into:

- an **execution engine** (`src/soc/rv32im/` or a new `src/vcpu/`): `run(n)` batches, a decode cache (per word, or
  per page of pre-decoded instructions invalidated on writes to it), registers in an `Int32Array`, a flat
  `ArrayBuffer` RAM with a direct fast path for RAM regions, devices dispatched by address range from a small sorted
  table (no transaction object on the fast path), the trace as a ring buffer of (pc, word) disassembled only when
  shown, interrupts checked when a pending bit changes or at batch boundaries;
- the existing **teaching wrapper** (bus transactions, per-instruction trace, the RV32IM part), which keeps working
  as now and uses the same engine with "observe everything" on.

A new **OS machine** (one part, or a window that hosts a machine) holds a whole platform inside one behavioural
model: core, flat RAM, CLINT, PLIC, a 16550-compatible UART (to the existing terminal), optional block device. It
runs in the simulation worker, free-running at its own rate (time-sliced: N instructions per frame, mtime from real
time or from instructions), and talks to the circuit only through optional pins / the expansion bus. This keeps the
circuit clock from limiting it.

**Phase D, track D1 (done):** `new Rv32imCore(bus, RV32IMA_SU)` (`src/soc/rv32im`) has the M, S and U modes
(mstatus SIE / SPIE / SPP / MPP / MPRV / SUM / MXR / TVM / TW / TSR, sstatus, medeleg / mideleg, the S CSRs,
mcounteren / scounteren, SRET, ECALL causes 8 / 9, delegation, interrupt enables per mode, WFI illegal in U and with
TW), Sv32 (`mmu.ts`: hardware A / D update, a 256-entry direct-mapped TLB without ASIDs, flushed by SFENCE.VMA, satp
and PMP writes; fetches through it, the decode cache stays keyed by virtual pc and checked against the fetched word),
16 PMP entries (`pmp.ts`: OFF / TOR / NA4 / NAPOT, lock, G = 0) and the A extension (one reservation, cleared by a
trap and by SC). misa reads 0x4014_1101. Without options the core is the profile-T core unchanged (the lockstep,
core-diff and rv32mi still run on it); with them, software that stays in M-mode differs only in misa and in MPP,
which MRET sets to U as the spec asks. `csr.seip` takes the PLIC's S context. riscv-tests rv32si-p, rv32ua-p,
rv32ui-v, rv32um-v, rv32ua-v pass (tests/riscv-tests/README.md).

### 3.2 One C program on both layers: the LDS-M profile

Both layers implement one documented profile, and the toolchain gets a matching target:

- **ISA**: RV32I + Zicsr (+ M on the fast core only; the compiler flag decides) + FENCE.I as a no-op.
- **CSRs**: mstatus (MIE, MPIE; MPP reads 3), misa, mie / mip (MSIE, MTIE, MEIE), mtvec (direct required, vectored
  optional), mepc, mcause, mtval (may read 0), mscratch, mcycle(h), minstret(h), mhartid. Any other CSR traps as
  illegal on both (the template's DEC then needs an illegal-instruction path; today unknown opcodes do something
  undefined).
- **Instructions**: ECALL, EBREAK, MRET, WFI (may be a no-op), FENCE.
- **Timer**: 64-bit mtime / mtimecmp at the same addresses on both, in the template's free MMIO registers:
  +20 mtime lo, +24 mtime hi, +28 mtimecmp lo, +2C mtimecmp hi (0xF000_0020..2C). The fast core's template-compatible
  map puts them there too; FreeRTOS and Zephyr take any addresses.
- **External interrupt**: one IRQ input on the template (machine external, cause 11), the PLIC on the fast core.
- **Memory maps**: profile *T* (template-compatible: ROM 0, RAM 0x1000_0000, MMIO 0xF000_0000, as `refBus.ts`) on
  both; profile *V* (QEMU `virt`-like: CLINT 0x0200_0000, PLIC 0x0C00_0000, UART 0x1000_0000, RAM 0x8000_0000) on the
  fast core only, so the existing Zephyr `qemu_riscv32` and Linux `virt` configurations need few changes.
- `build.json` gains a target per profile (`-march=rv32i_zicsr` / `rv32im_zicsr_zifencei`, linker script, crt0 that
  sets mtvec and an interrupt stack). `lds.h` gets `csr_read/csr_write`, `irq_enable/disable`, `timer_now`,
  `timer_set`.

The lockstep test (`tests/rv32i/lockstep.ts`) is extended with CSR, trap, MRET and timer-interrupt programs: the
template and the core must agree on the PC and registers after each instruction, interrupt timing included (an
interrupt is taken at the same instruction boundary on both, given the same mtime).

### 3.3 Conformance tests

- **riscv-tests** (github.com/riscv-software-src/riscv-tests, BSD-3-Clause): `rv32ui-p-*` (RV32I), `rv32um-p-*`
  (M), `rv32mi-p-*` (CSRs, illegal, misaligned, ecall, ebreak, mcsr, shamt), later `rv32si-p-*`, `rv32ua-p-*`,
  `rv32ui-v-*` (virtual memory). They report through HTIF `tohost`; the harness watches writes to the `tohost`
  symbol (from the ELF) and reads pass / fail from it. Build the ELFs once with the bundled clang plus the
  repository's `env/p` and a linker script per profile; vendor sources and prebuilt ELFs under `tests/` with the
  license file.
- For the Harvard template: only `rv32ui` (and `rv32mi` after phase B), with a linker script that puts the test data
  in RAM, minus `fence_i` and any test that reads .text as data.
- **riscv-arch-test** (github.com/riscv-non-isa/riscv-arch-test, BSD-3-Clause and Apache-2.0 per directory, check
  each file vendored): signature-based; the reference signatures come from Sail or Spike. Run the reference once
  outside LDS (or use the reference outputs shipped by the older 2.x / 3.x layouts) and commit the signatures; the
  LDS harness dumps the signature region and compares. RISCOF itself is not needed in CI.
- Apache-2.0 and BSD code is compatible with LDS's GPL-3.0; Linux (GPL-2.0) images are built outside, and if a
  prebuilt image is ever shipped its corresponding source must be offered.

### 3.4 GDB remote stub

- Transport: a TCP server in the Electron main process (`net`, as `electron/telnetServer.cjs`: 127.0.0.1 by
  default, the app-wide network setting for 0.0.0.0), bytes over IPC to the renderer / worker where the machine runs.
  Web edition later: a WebSocket bridge or none.
- Protocol (pure TS module, testable in Node): packets with checksums and acks, `qSupported`, `?`, `g` / `G`, `p` /
  `P` (x0..x31, pc, CSRs by number), `m` / `M` / `X`, `c`, `s`, `vCont`, `Z0`/`z0` (software breakpoints, kept in
  the engine's breakpoint set, not patched into memory), `Z2`-`Z4` watchpoints, `k`, `D`, Ctrl-C interrupt,
  `qXfer:features:read` with `org.gnu.gdb.riscv.cpu` / `.csr` target descriptions, `T05` stop replies with
  `swbreak` / `watch`.
- Works for the fast core first; for the template the same stub can drive the RV32I debugger's run control (PC
  breakpoints, step, registers by label), so `riscv32-unknown-elf-gdb` / `lldb` (with its gdb-remote) attach to a
  student's own circuit too.

### 3.5 Tracing and profiling

- Instruction trace as a ring buffer (pc, word, rd value), disassembled on demand; trap / interrupt log (cause, epc,
  tval, time); export as text.
- Per-PC execution counts folded to functions with the ELF symbols (flat profile, hottest functions, instruction
  mix); cycles per function for the template (cycle = instruction there).
- RTOS-aware view: a trace MMIO register (or FreeRTOS trace hooks writing task switches to it) turned into a task
  timeline, exportable as Chrome trace-event JSON.
- Memory protection (later): PMP (with U-mode) for FreeRTOS-MPU style isolation, and Sv32 for processes.

### 3.6 C++ candidates

A C++ core is worth it only for Linux-class work, and only after the JS engine is measured. Candidates, in order:

1. The execution engine itself (decode cache, MMU / TLB, CLINT / PLIC / UART) in C++, compiled to **WebAssembly**
   first (runs in the simulation worker on desktop and later on the web; near-native speed, no rebuild per
   Electron / Node version); an N-API addon only if WASM measurably falls short.
2. A block / trace JIT (later still, only if Linux boot time demands it).

Rule: same test suites (riscv-tests, lockstep, Linux boot to shell) on the JS and the C++ engine; ship C++ only with a
measured gain.

## 4. Phased roadmap

Estimates are focused working days for one developer with tests, both locales and docs; ranges cover unknowns.

| Phase | Content | Hardware change | Estimate |
| --- | --- | --- | ---: |
| **A** cooperative RTOS + shell | `toolchain/rv32i/lds_task.h` (+ a tiny .S context switch): task create, yield, sleep on CYCLES, round-robin; sample "Mini RTOS" on the RV32I + UART Terminal preset: a shell task (`ps`, `mem`, `kill`, `echo`, `uptime`) and LED / counter tasks; guide page (en + tr); a C test on `Rv32imCore` (`tests/rv32i-c`) | none | **3 - 5 days** |
| **B** CSR / trap / timer in both layers | Template: a CSR unit IC (mstatus, mie, mip, mtvec, mepc, mcause, mtval, mscratch, mcycle) from standard registers / muxes / gates, DEC decodes SYSTEM (CSR*, MRET, ECALL / EBREAK as traps, illegal-instruction trap), PCU gets the trap / MRET next-PC paths, a CLINT-style timer block (64-bit counter, comparator) in MMIO +20..+2C, an IRQ pin; lockstep tests extended. Fast core: MTIP / MSIP and the timer block, FENCE.I, `time` = mtime, engine refactor (§3.1) for 30+ MIPS, profile T / V memory maps; toolchain targets; riscv-tests rv32ui / um / mi harness | template: ~60 - 100 more RTL parts | **3 - 4 weeks** |
| **C** preemptive scheduler + FreeRTOS | A small preemptive scheduler sample (timer tick, ecall yield) for teaching; vendored FreeRTOS-Kernel (MIT) with an LDS port config and a demo (tasks, queue, mutex, software timers) on the terminal, on both layers (template at a slow tick, e.g. 50 - 100 Hz at a 20 kHz clock); the GDB stub (§3.4); trace / profile view (§3.5) | none | **3 - 4 weeks** (GDB stub ~1 week of it) |
| **D** S / U modes, MMU | U and S modes, medeleg / mideleg, S CSRs, Sv32 with TLB, SFENCE.VMA, page faults, PMP, A extension (LR/SC, AMOs), PLIC priorities and an S-mode context, a 16550 UART; Zephyr board (out-of-tree) on profile V; riscv-tests rv32si / ua / ui-v, arch-test signatures | none (fast core only) | **4 - 6 weeks** |
| **E** Linux-class | OS machine with 32 - 64 MB flat RAM, built-in SBI or OpenSBI, device tree generation, Image / dtb / initramfs loader, C extension (if prebuilt images are wanted), boot to a busybox shell in the terminal, speed work (WASM C++ engine if JS is too slow), optional nommu path first | none | **5 - 8 weeks** |

Order notes: A can start immediately and needs no decisions. In B the fast-core work (engine refactor, timer) and
the template's CSR unit are independent tracks; the profile (§3.2) is decided first, because both follow it. D and
E concern only the fast core; the template stops at M-mode (B / C), which is what a student builds by hand.

## 5. Open decisions

**Settled on 2026-12-26** in [lds-m-profile.md](lds-m-profile.md) §1: timer at +20..+2C and no ROM data port; a
new OS machine part; a built-in SBI; no C extension; the template's privileged work as a new unit-level variant
(gate level later). v4 covers phases A to E in full; lesson mode, the README and the docs come after v4
(lesson mode: planned for 5.1, [roadmap.md](roadmap.md)). The list
below is kept as it was asked:

1. The template's timer addresses (+20..+2C proposed) and whether the template gets a ROM data port (needed for
   Zephyr on the template, not for FreeRTOS).
2. Whether the fast-core platform is a new "OS machine" part / window or a mode of the RV32IM part.
3. SBI: OpenSBI (standard, bigger) or a built-in SBI (smaller, easier to teach).
4. Whether to add the C extension (needed for most prebuilt binaries, not for programs built by LDS).
