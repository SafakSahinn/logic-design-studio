# v4: the privileged RV32I template at gate level

Status: **done** (2026-12-27). The privileged variant of the RV32I template (`src/presets/rv32i/privTemplate.ts`, the
LDS-M profile's layer T-circuit: [lds-m-profile.md](lds-m-profile.md)) now also exists with every unit IC opened
down to logic gates and D flip-flops, as the v3 gate-level template has the plain one
([v3-gate-level-rv32i.md](v3-gate-level-rv32i.md)). Turkish summary: [v4-gate-priv.tr.md](v4-gate-priv.tr.md).

## 1. What it is

- Two presets in the gate-level category (`src/presets/rv32i/gatePrivTemplate.ts`):
  - `rv32i_gate_priv`, "RV32I + CSR / Interrupts at Gate Level (v4 preview)": the privileged template with its demo
    (16 timer interrupts, then an ECALL);
  - `rv32i_gate_priv_uart`, the same with the UART Terminal on slot 0 and the "Serial Terminal" sample in the ROM,
    as "RV32I + CSR / Interrupts + UART Terminal" has it.
- The top level is the privileged template's own: `buildRv32iPrivTemplate` builds both, the gate presets pass
  `options.units` (unit ICs with the same ports and the library they hold) and `options.glue` (the four top-level
  word multiplexers, ALU A, ALU B, write back and write back / CSR, as the gate library's MUX2x32 / MUX4x32 ICs).
  Without those options the RTL preset is built exactly as before.
- Twelve unit ICs: the seven the variant shares with the plain template (DEC, IMM, REGS, ALU, BRU, LSU, BUS: the v3
  gate units, unchanged) and gate-level twins of its own five (`src/presets/rv32i/gates`):

| Unit | Module | Ports | Gates | D flip-flops | Parts on its sheet |
| --- | --- | --- | ---: | ---: | ---: |
| PDEC (privileged decoder) | `gates/pdec.ts` | as `privUnits.ts` | 112 | 0 | 55 |
| TRAP (trap control) | `gates/trap.ts` | as `privUnits.ts` | 20 | 0 | 38 |
| CSR (CSR file) | `gates/csr.ts` | as `privUnits.ts` | 1 634 | 197 | 66 |
| PPCU (PC with traps) | `gates/ppcu.ts` | as `privUnits.ts` | 739 | 32 | 31 |
| TIMER (machine timer) | `gates/timer.ts` | as `privUnits.ts` | 677 | 129 | 26 |

  The ROM data port option (`romDataPort`, [lds-m-profile.md](lds-m-profile.md) §7) has gate-level twins of its two
  ICs too (`gates/romPort.ts`, the same ports as `romPort.ts`), so the gate presets' builders take the option and
  the 128 KB ROM option (`rv32iGatePrivTemplate(program, data, { romDataPort, romKb })`, and `rv32iGateTemplate` the
  same for the plain gate template, which needs only ROMP):

| Unit | Module | Ports | Gates | D flip-flops | Parts on its sheet |
| --- | --- | --- | ---: | ---: | ---: |
| ROMP (ROM data port select) | `gates/romPort.ts` | as `romPort.ts` | 2 | 0 | 7 |
| AFAULT (store access fault) | `gates/romPort.ts` | as `romPort.ts` | 44 | 0 | 60 |

  Gates count every level opened (constants, splitters, ports excluded). The whole gate-level privileged core (twelve
  units and four glue multiplexers) is **8 243 gates and 1 350 flip-flops**, against 5 410 and 1 024 for the v3 gate
  template; on the kernel both run flat (one level of parts, no IC boundaries).

## 2. New library blocks

All follow the v3 library's rules (section 13 of the v3 page): at most 70 parts a sheet, only gates, D flip-flops,
splitters, constants and library ICs, no constant inside a combinational block (it stays pure and settles with its
gates), flip-flop clock / clear straight from input ports.

| Block | Module | What it is |
| --- | --- | --- |
| INC32 | `gates/counter.ts` | Y = A + CI, 32 half adders |
| CNT32 | `gates/counter.ts` | 32-bit counter: REG32 (EN = CT), D = Q + CI; CO = all ones and CI |
| CNT64 | `gates/counter.ts` | two CNT32, HI counts on LO's carry (mtime, minstret) |
| NOT32 | `gates/logic.ts` | 32 inverters |
| REG32S | `gates/register.ts` | 32-bit register that starts and resets to all ones (REG32 kept inverted, NOT32 before D and after Q): MTIMECMP |
| SYSDEC | `gates/pdec.ts` | ECALL / EBREAK / MRET / WFI from funct12 |
| CSRGRP | `gates/csrDecode.ts` | one line per CSR group from csr[11:4] |
| CSRADDR | `gates/csrDecode.ts` | BAD, the write selects, the one-hot read select (12 words) |
| CSRALU | `gates/csrData.ts` | the value CSRRW / CSRRS / CSRRC (and the immediate forms) write |
| MSTAT | `gates/csrData.ts` | mstatus MIE / MPIE next-state logic |
| TRAPREG | `gates/csrData.ts` | a trap-saved CSR (mepc, mcause): SEEN and the next value |
| SEL3x32, SEL4x32, OR2x32 (AO3, AO4) | `gates/select.ts` | new sizes of the existing one-hot word selector and word OR (the CSR ALU, the CSR read multiplexer) |

The read multiplexer of the CSR file is an 8-word selector (mstatus ... mip) and a 4-word one (time, instret) joined
by an OR: a single 12-word selector was too slow to rotate in the editor (964 ms against the 1 s limit of the
editing test).

## 3. Kernel rules that shaped the design

The kernel flattens a stateful IC only if each input port's net is read by edge pins (clock, clear, enable, D) or
by gates, never both (`edgePlan` in `src/kernel/flatten.ts`). So:

- the counters take a carry-in rather than gating CT into an adder (CT only drives enables);
- in the TIMER, WD feeds only the MTIMECMP registers and a splitter whose bit 0 is the MSIP flip-flop's D;
- the CSR file's RUN goes through one buffer before it reaches both flip-flop enables and the commit gate;
- TRAP's constant cause bits come from a tie cell (MIE OR NOT MIE = 1, its NOT = 0), so TRAP has no constant part.

The RTL TIMER keeps MTIMECMP inverted, so it reads all ones before any reset; the gate twin does the same with
REG32S (a flip-flop preset on RST alone was not enough: the irq / msip / csr-rules programs read mip before a reset
ever reached the register and saw MTIP set).

## 4. Tests

`npm run test:v4-gate-priv` (`tests/v4-gate-priv/run.mjs`, jobs selectable by name):

- `units` (`tests/v4-gate-priv/units.ts`): every new block against a reference function (exhaustive where small:
  SYSDEC, CSRGRP, MSTAT; all 4 096 CSR numbers for CSRADDR; random and edge words elsewhere, counter wrap by
  preloading the flip-flops) and the five units side by side with their RTL chips from `privUnits.ts` (random and
  edge vectors, from power-up without a reset; CSR RDATA is compared wherever the RTL chip drives it: PDEC 5 752,
  TRAP 1 424, PPCU 1 602, TIMER 1 602, CSR 2 402 steps), ROMP and AFAULT side by side with theirs from
  `romPort.ts` (every region and every combination of AFAULT's 1-bit inputs, then random words: 432 and 656 steps);
  the sheet rules and the gate counts above.
- `refs`: `tests/rv32i-priv/units.ts` with `RV32I_PRIV_GATES=1`, the privileged units' reference tests run on the
  gate twins (kernel and fast mode), ROMP's and AFAULT's too.
- `layout`, `editing`: `tests/v3-gate-level/layout.ts` / `editing.ts` over the privileged library
  (`V4_GATE_PRIV=1`): 73 IC sheets (71 before ROMP and AFAULT), 0 overlaps, 0 touches, 0 segments through parts;
  slowest edit 35 ms, slowest rotation 681 ms.
- `programs`: `tests/rv32i-priv/programs.ts` with `RV32I_PRIV_GATES=1`: every privileged program (CSR rules,
  exceptions, timer, MSIP, priority, IRQ, nesting, the demo, and the UART variants; the ROM data port's cases,
  rom-data, rom-store-halt and rom-128k-fault, and exceptions / IRQ, on the gate template with the option and the
  128 KB ROM) on the gate presets, in
  lockstep with `Rv32imCore`, checked to run flat on the kernel and to hold no RTL unit IC. The one SKIP is the same
  as on the RTL preset (m-illegal: T-fast has the M extension).

`npm run test:v3-gates` and `npm run test:rv32i-priv` are unchanged and pass: `allGateIcs()` is still exactly the
v3 library (the closure of the plain blocks, `gateIcsUnder`), whatever else the process built.

## 5. Speed and clock

- Headless, on the kernel (programs speed section, 4 000 cycles): about 4 500 - 5 000 instructions/s against
  5 900 - 6 900 for the v3 gate template on the same run, so about three quarters of its speed.
- The presets' clock runs at its own 2 kHz (`RV32I_GATE_PRIV_CLOCK_HZ = RV32I_GATE_CLOCK_HZ`). In the desktop build
  with the simulation worker (the default), `node tests/gui-perf/run.mjs gatePriv --sim-worker` measures a real
  2.0 kHz (worker 1.95 kHz, 29.9 snapshots/s), as `gateTemplate`. On the main thread alone (worker off) it fell to
  120 Hz on a loaded machine, where `gateTemplate` gave 715 Hz in the same run: drawing the larger top level takes
  most of each batch (42.8 ms show against 2.4 ms simulation).

## 6. Not done

- The gate-level privileged template is not part of the OS machine or the fast core; T-fast stays `Rv32imCore`.
- No gate-level preset with the ROM data port: the option is there on the builders (section 1), the presets stay
  the two above.
