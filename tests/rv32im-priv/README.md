# The fast core against the LDS-M profile

`priv.ts` checks `Rv32imCore` (`src/soc/rv32im`) against the privileged part of the LDS-M profile, version 1
([docs/design/lds-m-profile.md](../../docs/design/lds-m-profile.md)). It is not part of the app build; `run.mjs`
bundles it with rolldown and runs it with Node.

```sh
npm run test:rv32im-priv   # exits with code 1 on any failure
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
