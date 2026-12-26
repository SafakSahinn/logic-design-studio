// The privileged RV32I template's demo program (privTemplate.ts): timer interrupts count on OUT and print a star on
// the TTY each; after 16 the main loop makes an ECALL, whose handler writes the count to EXIT. RV32I_PRIV_DEMO_WORDS
// is the source assembled (tests/rv32i-priv checks that it still is), so the preset does not need the assembler.
export const RV32I_PRIV_DEMO_SOURCE = `# Timer interrupts and an ECALL on the privileged RV32I template
        .text
_start:
        lui   s0, 0xF0000        # s0 = MMIO base
        la    t0, trap
        csrw  mtvec, t0          # the trap handler
        li    s1, 0              # ticks
        li    s2, 16             # how many
        lw    t1, 32(s0)         # MTIME (low word)
        addi  t1, t1, 500
        li    t2, -1             # MTIMECMP = MTIME + 500: low = -1, high, low
        sw    t2, 40(s0)
        sw    zero, 44(s0)
        sw    t1, 40(s0)
        li    t0, 128            # mie.MTIE
        csrw  mie, t0
        csrsi mstatus, 8         # mstatus.MIE: interrupts on
main:
        addi  a0, a0, 1          # count while waiting
        blt   s1, s2, main
        ecall                    # a system call: the handler ends the program

trap:
        csrr  t3, mcause
        bltz  t3, tick           # bit 31 set: an interrupt
        sw    s1, 16(s0)         # ECALL: EXIT = ticks, the core halts
tick:
        addi  s1, s1, 1
        sw    s1, 0(s0)          # OUT = ticks
        li    t4, 42             # '*'
        sw    t4, 4(s0)
        lw    t1, 40(s0)         # the next deadline, 500 cycles on
        addi  t1, t1, 500
        sw    t1, 40(s0)
        mret
`;

export const RV32I_PRIV_DEMO_WORDS: readonly number[] = [
  0xf0000437, 0x00000297, 0x04428293, 0x30529073, 0x00000493, 0x01000913,
  0x02042303, 0x1f430313, 0xfff00393, 0x02742423, 0x02042623, 0x02642423,
  0x08000293, 0x30429073, 0x30046073, 0x00150513, 0xff24cee3, 0x00000073,
  0x34202e73, 0x000e4463, 0x00942823, 0x00148493, 0x00942023, 0x02a00e93,
  0x01d42223, 0x02842303, 0x1f430313, 0x02642423, 0x30200073,
];
