# LDS-M profile, version 1.1 (version 1 fixed for v4 phases B and C; 1.1 adds options: the TRACE register, §10, the ROM data port and the 128 KB ROM, §7)

Status: **fixed**. Every v4 track (the template's privileged variant, the fast core, the toolchain, the tests) builds
against this page. A change here is a decision of its own: update the version line and every track that follows it.
Roadmap and background: [v4-os-platform.md](v4-os-platform.md) (§3.2 is the sketch this page settles). Turkish
summary: [lds-m-profile.tr.md](lds-m-profile.tr.md).

The profile is what one C program may rely on so that it runs, unchanged and with the same results, on:

- **layer T-circuit**: the RV32I template's new privileged variant (a circuit of visible parts, one instruction a
  clock cycle), and
- **layer T-fast**: `Rv32imCore` (and later the OS machine) with the template-compatible memory map.

The lockstep test (`tests/rv32i/lockstep.ts`) checks the two against each other, interrupts included.

## 1. Decisions this page records (2026-12-26)

1. Timer at the template's free MMIO registers +20..+2C (below), and **no ROM data port** by default: the template
   stays Harvard. *Since 1.1*: the ROM data port is a template option (§7, off by default), and with it Zephyr runs on
   the template too (the `lds_t` board).
2. The fast-core platform is a **new "OS machine" part** (phase C). The RV32IM part stays the teaching part; both use
   the same core. *Later, optional*: wiring the OS machine to other parts.
3. A **built-in SBI** for phase E (no OpenSBI).
4. **No C extension** for now; Linux and busybox are built `rv32ima` (phase E).
5. The template's privileged hardware is built at **unit level** first, as a **new variant**: the existing RV32I
   units (DEC, PCU, BUS, ...) and their gate-level twins in `src/presets/rv32i/gates` are not changed, so the v3
   gate-level presets and their equivalence tests stay as they are. *Later*: a gate-level privileged variant (after
   phase E, or earlier if a step would otherwise have to be redone).
   Gate-level variant: done (2026-12-27, [v4-gate-priv.md](v4-gate-priv.md)).

## 2. ISA

| Item | T-circuit | T-fast |
| --- | --- | --- |
| RV32I | yes | yes |
| Zicsr (CSRRW, CSRRS, CSRRC, CSRRWI, CSRRSI, CSRRCI) | yes | yes |
| Zifencei (FENCE.I) | yes, a no-op | yes, a no-op that also drops the decode cache |
| FENCE, FENCE.TSO | no-op | no-op |
| M | **no** (the runtime's helpers do mul / div) | yes |
| A, C, F, D | no | no (A comes in phase D, on the fast core only) |

Compiler targets: `-march=rv32i_zicsr_zifencei` (runs on both), `-march=rv32im_zicsr_zifencei` (T-fast only).
`-mabi=ilp32` for both.

CSR instruction rules (both layers, from the spec): CSRRS / CSRRC with rs1 = x0 and CSRRSI / CSRRCI with uimm = 0
do not write (no side effect, no illegal trap on a read-only CSR); CSRRW / CSRRWI with rd = x0 do not read. A write
to a read-only CSR (address bits 11:10 = 3) or to an unimplemented CSR traps as an illegal instruction.

## 3. Privilege and CSRs

Machine mode only. The hart is always in M; `mstatus.MPP` reads 3 and ignores writes.

| CSR | Number | Profile content | Reset |
| --- | --- | --- | --- |
| mstatus | 0x300 | MIE (bit 3), MPIE (bit 7) writable; MPP (12:11) reads 3; every other bit reads 0 | MIE = MPIE = 0 |
| misa | 0x301 | read only in effect (writes ignored): T-circuit 0x4000_0100 (RV32I), T-fast 0x4000_1100 (RV32IM) | |
| mie | 0x304 | MSIE (3), MTIE (7), MEIE (11) writable; other bits read 0 | 0 |
| mtvec | 0x305 | BASE (31:2) writable; MODE (1:0): T-circuit reads 0 (direct only), T-fast 0 or 1 (vectored) | 0 |
| mscratch | 0x340 | 32-bit storage | 0 |
| mepc | 0x341 | bits 31:2 writable, bits 1:0 read 0 | 0 |
| mcause | 0x342 | bit 31 interrupt, bits 30:0 the code | 0 |
| mtval | 0x343 | **may read 0** (T-circuit always 0; T-fast writes the faulting address / instruction as the spec allows). Profile programs do not rely on its value | 0 |
| mip | 0x344 | read only: MSIP (3) from the MSIP register, MTIP (7) from the timer, MEIP (11) from the IRQ input / PLIC | |
| mcycle, mcycleh | 0xB00, 0xB80 | the cycle count (T-circuit: one cycle = one instruction) | 0 |
| minstret, minstreth | 0xB02, 0xB82 | instructions retired | 0 |
| cycle, time, instret (+h) | 0xC00-0xC02, 0xC80-0xC82 | read-only shadows; **time = mtime** (§5) | |
| mvendorid, marchid, mimpid, mhartid | 0xF11-0xF14 | read 0 | |

Profile programs **do not write** mcycle / minstret (T-circuit ignores such writes, T-fast performs them). Any other
CSR number traps as illegal on T-circuit. T-fast keeps the extra CSRs it has today (mstatush, dcsr, dpc, tselect,
tdata1, tdata2, tinfo) as storage; profile programs do not use them.

## 4. Traps

**Exceptions** (synchronous), with mcause:

| Cause | Code | T-circuit | T-fast |
| --- | ---: | --- | --- |
| Illegal instruction (unknown opcode / funct, bad CSR access) | 2 | yes | yes |
| Breakpoint (EBREAK) | 3 | yes | yes |
| Environment call from M (ECALL) | 11 | yes | yes |
| Misaligned / faulting fetch, load, store | 0, 1, 4-7 | **not checked**: profile programs must not cause them | yes |

**Interrupts**, mcause bit 31 set: machine software 3 (MSIP), machine timer 7 (MTIP), machine external 11 (MEIP).

**When**: an interrupt is taken at an instruction boundary, before the next instruction executes, when
`mstatus.MIE = 1` and `(mip & mie) != 0`. With several pending, the order is MEI, then MSI, then MTI (the spec's
order). Both layers take it at the same boundary given the same mtime; the lockstep test checks this.

**Entry** (exception or interrupt): `mepc` = the PC of the instruction that trapped (exception) or of the next one to
execute (interrupt); `mcause` set; `mtval` per §3; `MPIE = MIE`, `MIE = 0`; PC = `mtvec.BASE` (direct), or for an
interrupt in vectored mode (T-fast only) `BASE + 4 * code`. ECALL and EBREAK do not advance mepc: the handler adds 4.

**MRET**: PC = mepc, `MIE = MPIE`, `MPIE = 1`.

**WFI**: a no-op on both (it retires as one instruction). The OS machine (phase C) may sleep until an interrupt is
pending, which is invisible to the program.

**No handler yet**: a trap taken while `mtvec = 0` (its reset value) **halts** the core, as today's template does on
every SYSTEM opcode and as today's `Rv32imCore` does before mtvec is written (it changes from "mtvec never written"
to "mtvec = 0", the same for any program that sets mtvec). So existing programs, which end through the EXIT
register, behave as before.

## 5. Timer and software interrupt (MMIO, profile T)

In the template's MMIO register file, word registers 8-12 (free today):

| Address | Register | Access |
| --- | --- | --- |
| 0xF000_0020 | MTIME low 32 bits | read only (writes ignored) |
| 0xF000_0024 | MTIME high 32 bits | read only |
| 0xF000_0028 | MTIMECMP low 32 bits | read / write |
| 0xF000_002C | MTIMECMP high 32 bits | read / write |
| 0xF000_0030 | MSIP: bit 0 drives mip.MSIP | read / write, other bits read 0 |

- MTIME is a 64-bit counter, 0 at reset, **+1 every instruction cycle** on profile T (T-circuit: every running
  clock cycle; T-fast: every executed tick, **including a tick whose instruction traps**, so the two agree in
  lockstep). mcycle counts the same way. A read of MTIME, mcycle or time during the k-th tick (from 0) returns k,
  the count before that instruction; minstret returns the instructions retired before it. An interrupt is entered
  in the same tick as the handler's first instruction, whose CSR reads already see the entry's mstatus, mepc and
  mcause (amended 2026-12-26 from track B2's circuit). The OS machine in free run uses its own
  timebase (phase C), declared to software as `LDS_TIMEBASE_HZ`.
- MTIMECMP resets to 0xFFFF_FFFF_FFFF_FFFF (no interrupt at reset).
- MTIP = (MTIME >= MTIMECMP), unsigned 64-bit, level: it clears when MTIMECMP is rewritten above MTIME.
- Read MTIME as hi / lo / hi (retry if hi changed); write MTIMECMP as: low = 0xFFFF_FFFF, high, low (the FreeRTOS
  order). The CYCLES register (+0C) is unchanged.
- FreeRTOS: `configMTIME_BASE_ADDRESS = 0xF0000020`, `configMTIMECMP_BASE_ADDRESS = 0xF0000028`.

## 6. External interrupt

- T-circuit: one **IRQ input pin** on the privileged template (level, high = MEIP). Devices drive it through gates;
  there is no interrupt controller in the circuit.
- T-fast: MEIP comes from the existing PLIC (`src/soc/rv32im/plic.ts`, 0x0C00_0000). In phase D it gains priority
  registers and an S-mode context.
- Gateways (2026-12-28, before 4.0.0): level-triggered as the RISC-V PLIC specification (1.0.0) has them. A line high
  on a source not in flight sets its pending bit; a claim clears it and puts the source in flight; a completion takes
  it out of flight and, with the line still high, sets the pending bit again. A line that drops before the claim
  leaves the pending bit set (the request was forwarded): QEMU's sifive_plic clears it there, LDS does not. Linux,
  Zephyr, OpenSBI and the riscv-tests do not depend on the difference; the OS machine samples (osGpio.ts,
  osGpioRtos.ts) were written for it: they read the button's release as complete-then-pending.

## 7. Memory maps

**Profile T** (both layers; `tests/rv32i/refBus.ts` models it): ROM 64 KB at 0x0000_0000 (fetch only on T-circuit
unless the ROM data port below is on),
RAM 64 KB at 0x1000_0000, MMIO registers at 0xF000_0000 (+00 OUT, +04 TTY, +08 SWITCHES, +0C CYCLES, +10 EXIT, +14..+1C
game console, +20..+30 timer / MSIP, +34..+7C free), expansion bus at 0xF000_1000 (8 slots of 512 B; UART slot 0).
T-fast may give larger ROM / RAM in the same places.

**ROM size** (option, v1.1, 2026-12-27; template option `romKb`, plain and privileged, RTL and gate level): 64 KB
(the default: every preset without the ROM data port, every image and test as in version 1) or **128 KB**, a word
address of 15 bits (PC[16:2]; the data port reads bits 16:2 too). The ROM repeats over its region at its own size.
The two ROM data port presets have 128 KB (code and constant data share the ROM there); target `t-rom` (§8) links
for it, and the Zephyr board variant `lds_t/lds_t/rom128` (128 KB ROM in its devicetree) is the one for the shell
sample (about 100 KB of ROM, 13 KB of RAM). The RAM stays 64 KB: nothing needs more yet. T-fast: the OS machine's
ROM size setting (64 KB to 1 MB; 128 KB for these programs); `tests/rv32i/refBus.ts` takes the ROM size, and the
lockstep tests run the 128 KB ROM with code and tables above 64 KB. The program loader takes the sizes from the
template's IMEM / DMEM, so a program past 64 KB loads only into a 128 KB ROM. The riscv-arch-test I group's branch
and JAL tests stay too large for the template (160 KB to 1.7 MB of code).

**ROM data port** (optional, v1.1, 2026-12-27; template option `romDataPort`, off by default; presets *RV32I + ROM
Data Port* and *RV32I + CSR / Interrupts + UART Terminal + ROM Data Port*): the ROM gets a second read port (IMEM
becomes a two-port memory, its write ports tied off), and loads from the ROM region (address bits 31..28 = 0) read
the ROM through it. Stores to the ROM change nothing: the plain template ignores them (as without the option); the
privileged variant raises a **store access fault** (mcause 7; mtval reads 0 on the template, as for its other
traps) and, with mtvec = 0, halts on the store.
Two new unit ICs and top-level wiring do it, the existing units are unchanged: ROMP (the ROM select of the data
address and the store-to-ROM line) and, on the privileged variant, AFAULT (merges that fault into TRAP's EXC /
ECAUSE / KILL / HALT / HOLD; TRAP's own exceptions win). Without the option the circuits are as in version 1.
T-fast models the privileged choice already: in profile T the OS machine's ROM reads as data and a store there is a
store access fault; `tests/rv32i/refBus.ts` models both (`'ignore'` / `'fault'`), and the lockstep tests run with
the option on. A program that loads from the ROM (target `t-rom`, §8) needs the option; any other program runs the
same with it on or off.

**Profile V** (fast core only, from phase C / D; QEMU `virt`-like): test / power-off device 0x0010_0000, CLINT
0x0200_0000 (MSIP +0, MTIMECMP +0x4000, MTIME +0xBFF8), PLIC 0x0C00_0000, 16550 UART 0x1000_0000, RAM at 0x8000_0000
(size per machine, up to 64 MB).

## 8. Toolchain (phase B, track B3)

- `toolchain/rv32i/build.json` targets: `t` (`-march=rv32i_zicsr_zifencei`, today's linker script), `t-m`
  (`rv32im_zicsr_zifencei`, T-fast), later `v` (profile V linker script and crt0). Existing samples keep building
  as now; the default target stays the one they use. *1.1*: `t-rom` (`rv32i_zicsr_zifencei`, `lds-rom.ld`:
  `.rodata` and the constructor table stay in the ROM, a 128 KB ROM) for the ROM data port (§7).
- crt0: as today, plus a default `mtvec` only when the program links a trap handler (weak symbol
  `lds_trap_handler`); an interrupt stack symbol `__lds_irq_stack_top` (and `__freertos_irq_stack_top` as an
  alias) at the top of RAM below the main stack.
- `lds.h`: `csr_read(csr)`, `csr_write(csr, v)`, `csr_set`, `csr_clear` (macros with the CSR as a literal),
  `irq_enable()` / `irq_disable()` (mstatus.MIE), `timer_now()` (64-bit, hi / lo / hi), `timer_set(t)` (safe
  order), `msip_set(on)`, the addresses of §5 and the cause codes of §4.

## 9. Conformance

- riscv-tests: `rv32ui-p-*` on both layers (T-circuit minus `fence_i` and tests that read .text as data),
  `rv32um-p-*` on T-fast, `rv32mi-p-*` on both as far as the profile goes (misaligned tests on T-fast only; tests of
  CSRs outside §3 are skipped with a reason). Pass / fail through `tohost`.
- Lockstep programs: CSR read / write rules, each exception, MRET, nested enable / disable, a timer interrupt at a
  fixed MTIME, MSIP, the IRQ pin against a scripted PLIC source.

## 10. Optional (v1.1): the TRACE register

Status: **optional** addition of 2026-12-26 (track C4). Nothing above changes; a program that never writes it, and a
machine that does not have it, are both profile programs as before.

| Address | Register | Access |
| --- | --- | --- |
| 0xF000_0034 | TRACE: an event word for the tracer | word write; programs never read it |

- The word is `event << 24 | arg` (arg 24 bits): 1 task `arg` starts to run, 2 an interrupt handler starts (arg: its
  cause code), 3 it ends, 4 a mark (arg: any value). Other event codes are reserved and ignored.
- The write has no effect on the program (on the template it lands in a free MMIO register). The tracer (the
  processor's Profile window, `src/trace`) sees the store itself, so no device answers it there; it turns the words
  into a task timeline exported as Chrome trace-event JSON. Without TRACE writes the timeline is guessed from the
  traps and MRET.
- `lds.h`: `lds_trace(event, arg)`, `LDS_TRACE_TASK`, `LDS_TRACE_ISR_ENTER`, `LDS_TRACE_ISR_EXIT`, `LDS_TRACE_MARK`.
  An RTOS port can call it from its trace hooks (FreeRTOS: `traceTASK_SWITCHED_IN()` with the task's number).
- On a bus that does not map 0xF000_0034 (profile V, a custom SoC) the store would fault: write it on profile T only.
