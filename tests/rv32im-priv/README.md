# The fast core against the LDS-M profile

`priv.ts` checks `Rv32imCore` (`src/soc/rv32im`) against the privileged part of the LDS-M profile, version 1
([docs/design/lds-m-profile.md](../../docs/design/lds-m-profile.md)). It is not part of the app build; `run.mjs`
bundles it with rolldown and runs it with Node.

```sh
npm run test:rv32im-priv                 # both files; exits with code 1 on any failure
npm run test:rv32im-priv -- supervisor   # one of them (priv, supervisor)
```

The programs are assembly (the app's RV32IM assembler) on the profile-T reference bus (`tests/rv32i/refBus.ts`, the
timer / MSIP device at 0xF000_0020..30, attached to the core) plus a PLIC at 0x0C00_0000 whose source 1 follows a
scripted IRQ line. A common trap handler logs mcause, mepc, mtval, mstatus, MTIME and a0 for every trap into RAM.

| Check | What it covers |
| --- | --- |
| memory map | `RV32I_TIMER_MMIO` and the timer device's 'lds-t' layout agree |
| CSR instruction rules | CSRRS / CSRRC with x0 and CSRRSI / CSRRCI with 0 on read-only CSRs do not trap; CSRRW with rd = x0; writes to read-only CSRs and any access to unimplemented ones trap as illegal (mtval = the instruction) |
| CSR fields | mstatus (MIE, MPIE, MPP = 3), mie, mepc bits 1:0, misa, mip, mtvec modes, the id CSRs |
| 64-bit counters | mcycle / minstret written near 2^64 wrap to 0 in both words; a minstreth write keeps 32 bits |
| exceptions | ECALL, EBREAK and illegal words: mcause, mepc, mtval, mstatus in the handler, MRET with MPIE 1 and 0 |
| halt rule | a trap while mtvec = 0 halts (ecall: stopped, ebreak: breakpoint, illegal / interrupt: error), also after mtvec was set back to 0 |
| timer interrupt | MTIMECMP = 200: the handler is entered at MTIME 200 exactly, mepc is the next instruction |
| timer registers | time / timeh = MTIME, MTIME read only, MTIMECMP in the FreeRTOS write order, MSIP bit 0; without a timer time counts cycles |
| MSIP, MEIP | a software interrupt at the next boundary; an external one from the PLIC at the cycle its line rises (claim / complete) |
| priority | MEI, MSI, MTI pending together are taken in that order |
| vectored mtvec | interrupts at BASE + 4 * code, the ecall at BASE |
| FENCE.I | code written to RAM, run, patched, FENCE.I, run again; the decode cache is empty after it |
| run(n) | limit, breakpoint (and on past it), ebreak, ecall, EXIT, wfi-idle until MTIP, and batches of 37 against ticks |
| external timebase, CLINT | MTIME left to the owner; the profile-V CLINT layout as a bus slave |

## supervisor.ts: the v4 phase-D core

`supervisor.ts` checks `Rv32imCore` made with `RV32IMA_SU` (S / U modes, Sv32, PMP, A) where the riscv-tests suites
(`tests/riscv-tests`: rv32si, rv32ua, rv32ui-v, ...) leave corners open, and that a core without the options still
traps on all of it. Assembly programs on one 1 MB RAM at 0x8000_0000 (a store to 0x0010_0000 ends a run); page
tables are written by the test. Common M and S handlers log every trap (who, cause, epc, tval, status) and step past
it (fetch faults return to ra; interrupts are switched off).

| Check | What it covers |
| --- | --- |
| profile-T core | AMOs, LR / SC, SRET, SFENCE.VMA, the S / PMP CSRs are illegal; misa 0x4000_1100; mstatus all ones reads 0x1888 |
| atomics only | misa.A, AMOs run, SRET still illegal |
| CSR fields | misa 0x4014_1101, mstatus / sstatus masks, MPP WARL, medeleg / mideleg, mie, sie / sip views, mip software bits, satp (no ASID), mcounteren |
| ECALL, delegation | cause 8 / 9 / 11, MPP, medeleg to S with SPP / SPIE / sepc |
| privilege checks | U: M / S CSRs, counters, WFI, SRET, MRET, SFENCE.VMA illegal; S: its CSRs work, M's trap; TW / TSR / TVM; mcounteren / scounteren |
| interrupts | delegated SSI taken in U with SIE = 0, in S only with SIE, never in M; an undelegated STI taken in S with MIE = 0; SEIP from `csr.seip` (the PLIC's S context), also seen by the trace observer |
| Sv32 | SUM, MXR, R / W / X, hardware A / D, causes 12 / 13 / 15 and stval, misaligned megapage, U fetch of an S page, MPRV |
| TLB | a changed PTE is not seen before SFENCE.VMA, then is (with an address and without); code remapped at one virtual address runs (the decode cache is checked against the fetched word) |
| PMP | priority, a locked entry binds M and ignores writes, NA4, TOR, no match fails for U, no entry set fails for S |
| A | LR / SC, the reservation cleared by SC and by a trap, misaligned AMO (6) and LR (4), an AMO on a read-only page (15) |
| assembler | every A mnemonic with .aq / .rl, SRET, SFENCE.VMA forms, assembled and disassembled back |
