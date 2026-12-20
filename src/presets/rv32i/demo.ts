// The RV32I template's demo program: the first Fibonacci numbers on the hex display and, in hex, on the TTY; each
// is also kept in a table in RAM. RV32I_DEMO_WORDS is the program assembled (tests/rv32i checks that it still is
// RV32I_DEMO_SOURCE assembled), so the preset does not need the assembler.
export const RV32I_DEMO_SOURCE = `# Fibonacci numbers on OUT and the TTY, kept in RAM at 0x10000000
        .text
_start:
        lui   s0, 0xF0000        # s0 = MMIO base
        lui   s2, 0x10000        # s2 = table in RAM
        li    a0, 0              # fib(n)
        li    a1, 1              # fib(n + 1)
        li    s1, 24             # how many
loop:
        sw    a0, 0(s0)          # OUT = fib(n)
        sw    a0, 0(s2)          # table[n] = fib(n)
        addi  s2, s2, 4
        mv    a2, a0
        jal   ra, print_hex
        li    t0, 10             # newline
        sw    t0, 4(s0)
        add   t1, a0, a1
        mv    a0, a1
        mv    a1, t1
        addi  s1, s1, -1
        bnez  s1, loop
        sw    zero, 16(s0)       # EXIT 0: the core halts

# a2: the value, printed as 8 hex digits
print_hex:
        li    t2, 8
digit:
        srli  t3, a2, 28
        li    t4, 10
        blt   t3, t4, decimal
        addi  t3, t3, 39         # 'a' - '0' - 10
decimal:
        addi  t3, t3, 48         # '0'
        sw    t3, 4(s0)
        slli  a2, a2, 4
        addi  t2, t2, -1
        bnez  t2, digit
        ret
`;

export const RV32I_DEMO_WORDS: readonly number[] = [
  0xf0000437, 0x10000937, 0x00000513, 0x00100593, 0x01800493, 0x00a42023,
  0x00a92023, 0x00490913, 0x00050613, 0x024000ef, 0x00a00293, 0x00542223,
  0x00b50333, 0x00058513, 0x00030593, 0xfff48493, 0xfc049ae3, 0x00042823,
  0x00800393, 0x01c65e13, 0x00a00e93, 0x01de4463, 0x027e0e13, 0x030e0e13,
  0x01c42223, 0x00461613, 0xfff38393, 0xfe0390e3, 0x00008067,
];
