// The texts of the LDS-16 sample (v2.0 step B) as the editor shows them: its ISA description, its C mapping, an
// assembly program and a C program. The circuit is circuit.ts; the instruction-level model cpu.ts.

export const LDS16_ISA_TEXT = `{
  "name": "LDS-16",
  "wordBits": 16,
  "addressUnit": "word",
  "endian": "little",
  "mnemonicPad": 5,
  "registers": {
    "count": 8,
    "names": ["r0", "r1", "r2", "r3", "r4", "r5", "r6", "r7"],
    "aliases": { "zero": 0, "fp": 5, "lr": 6, "sp": 7 }
  },
  "names": {
    "creg": { "count": 8, "numberedPrefix": "c", "names": ["epc", "status", "cause", "ivec"] }
  },
  "operands": { "rd": "reg", "rs": "reg", "rt": "reg" },
  "formats": {
    "R": { "layout": "op:4 rd:3 rs:3 rt:3 fn:3" },
    "I": { "layout": "op:4 rd:3 rs:3 imm:6", "operands": { "imm": "simm" } },
    "S": { "layout": "op:4 rt:3 rs:3 imm:6", "operands": { "imm": "simm" } },
    "L": { "layout": "op:4 rd:3 z:1 imm:8", "operands": { "imm": "hex" } },
    "B": { "layout": "op:4 rs:3 off:9", "operands": { "off": "pcrel" } },
    "J": { "layout": "op:4 addr:12", "operands": { "addr": "hex" } }
  },
  "instructions": [
    { "name": "add",  "format": "R", "fixed": { "op": 0, "fn": 0 }, "syntax": "rd, rs, rt" },
    { "name": "sub",  "format": "R", "fixed": { "op": 0, "fn": 1 }, "syntax": "rd, rs, rt" },
    { "name": "and",  "format": "R", "fixed": { "op": 0, "fn": 2 }, "syntax": "rd, rs, rt" },
    { "name": "or",   "format": "R", "fixed": { "op": 0, "fn": 3 }, "syntax": "rd, rs, rt" },
    { "name": "xor",  "format": "R", "fixed": { "op": 0, "fn": 4 }, "syntax": "rd, rs, rt" },
    { "name": "slt",  "format": "R", "fixed": { "op": 0, "fn": 5 }, "syntax": "rd, rs, rt" },
    { "name": "sltu", "format": "R", "fixed": { "op": 0, "fn": 6 }, "syntax": "rd, rs, rt" },
    { "name": "addi", "format": "I", "fixed": { "op": 1 }, "syntax": "rd, rs, imm" },
    { "name": "lw",   "format": "I", "fixed": { "op": 2 }, "syntax": "rd, imm(rs)" },
    { "name": "sw",   "format": "S", "fixed": { "op": 3 }, "syntax": "rt, imm(rs)" },
    { "name": "ldi",  "format": "L", "fixed": { "op": 4, "z": 0 }, "syntax": "rd, imm", "operands": { "imm": "simm" } },
    { "name": "lui",  "format": "L", "fixed": { "op": 5, "z": 0 }, "syntax": "rd, imm" },
    { "name": "ori",  "format": "L", "fixed": { "op": 6, "z": 0 }, "syntax": "rd, imm" },
    { "name": "bz",   "format": "B", "fixed": { "op": 7 }, "syntax": "rs, off" },
    { "name": "bnz",  "format": "B", "fixed": { "op": 8 }, "syntax": "rs, off" },
    { "name": "jmp",  "format": "J", "fixed": { "op": 9 }, "syntax": "addr" },
    { "name": "jal",  "format": "J", "fixed": { "op": 10 }, "syntax": "addr" },
    { "name": "jr",   "format": "R", "fixed": { "op": 11, "rd": 0, "rt": 0, "fn": 0 }, "syntax": "rs" },
    { "name": "eret", "format": "R", "fixed": { "op": 12, "fn": 0 }, "syntax": "", "ignore": ["rd", "rs", "rt"] },
    { "name": "ei",   "format": "R", "fixed": { "op": 12, "fn": 1 }, "syntax": "", "ignore": ["rd", "rs", "rt"] },
    { "name": "di",   "format": "R", "fixed": { "op": 12, "fn": 2 }, "syntax": "", "ignore": ["rd", "rs", "rt"] },
    { "name": "trap", "format": "R", "fixed": { "op": 12, "fn": 3 }, "syntax": "", "ignore": ["rd", "rs", "rt"] },
    { "name": "mfc",  "format": "R", "fixed": { "op": 13, "fn": 0 }, "syntax": "rd, rt", "operands": { "rt": "name:creg" }, "ignore": ["rs"] },
    { "name": "mtc",  "format": "R", "fixed": { "op": 13, "fn": 1 }, "syntax": "rt, rs", "operands": { "rt": "name:creg" }, "ignore": ["rd"] },
    { "name": "halt", "format": "J", "fixed": { "op": 15, "addr": 0 }, "syntax": "" }
  ],
  "pseudo": [
    { "name": "nop", "syntax": "", "expand": ["add r0, r0, r0"], "alias": true },
    { "name": "mov", "syntax": "rd, rs", "expand": ["add rd, rs, r0"], "alias": true },
    { "name": "neg", "syntax": "rd, rs", "expand": ["sub rd, r0, rs"], "alias": true },
    { "name": "li", "syntax": "rd, imm", "operands": { "imm": "imm32" }, "variants": [
      { "when": "imm >= -128 && imm <= 127", "expand": ["ldi rd, imm"] },
      { "expand": ["lui rd, (imm >> 8) & 0xff", "ori rd, imm & 0xff"] }
    ] },
    { "name": "la", "syntax": "rd, sym", "operands": { "sym": "imm32" }, "expand": ["lui rd, (sym >> 8) & 0xff", "ori rd, sym & 0xff"] },
    { "name": "call", "syntax": "target", "operands": { "target": "imm32" }, "expand": ["jal target"] },
    { "name": "ret", "syntax": "", "expand": ["jr r6"], "alias": true }
  ]
}
`;

export const LDS16_MAPPING_TEXT = `{
  "intBits": 16,
  "registers": { "temps": ["r1", "r2", "r3", "r4"], "ret": "r1", "sp": "r7", "fp": "r5", "scratch": "r6" },
  "returnSlots": 1,
  "startup": ["li r7, 0x8000", "mov r5, r7"],
  "exit": ["li r2, 0xff02", "sw r1, 0(r2)", "halt"],
  "defines": {
    "TTY": "0xFF00", "OUT": "0xFF01", "EXIT": "0xFF02", "SWITCHES": "0xFF03",
    "TIMER_PERIOD": "0xFF04", "TIMER_COUNT": "0xFF05", "TIMER_CTRL": "0xFF06"
  },
  "interrupt": { "enter": [], "leave": [] },
  "ops": {
    "li": "li {d}, {imm}",
    "la": "la {d}, {label}",
    "mov": "mov {d}, {a}",
    "add": "add {d}, {a}, {b}",
    "sub": "sub {d}, {a}, {b}",
    "and": "and {d}, {a}, {b}",
    "or": "or {d}, {a}, {b}",
    "xor": "xor {d}, {a}, {b}",
    "neg": "neg {d}, {a}",
    "slt": "slt {d}, {a}, {b}",
    "sltu": "sltu {d}, {a}, {b}",
    "addi": { "asm": "addi {d}, {a}, {imm}", "imm": [-32, 31] },
    "load": { "asm": "lw {d}, {imm}({a})", "imm": [-32, 31] },
    "store": { "asm": "sw {b}, {imm}({a})", "imm": [-32, 31] },
    "jmp": "jmp {label}",
    "bz": "bz {a}, {label}",
    "bnz": "bnz {a}, {label}",
    "call": "jal {label}",
    "enter": ["addi r7, r7, -1", "sw r6, 0(r7)"],
    "ret": ["lw r6, 0(r7)", "addi r7, r7, 1", "jr r6"],
    "iret": "eret",
    "ei": "ei",
    "di": "di",
    "trap": "trap",
    "mfc": "mfc {d}, c{imm}",
    "mtc": "mtc c{imm}, {a}"
  }
}
`;

export const LDS16_ASM_TEXT = `; LDS-16 sample: prints a greeting, then counts 0..15 on the hex display and halts.
        .equ TTY, 0xff00
        .equ OUT, 0xff01

        .text
start:  la   r1, message      ; r1 = the next character
        li   r2, TTY
print:  lw   r3, 0(r1)
        bz   r3, count
        sw   r3, 0(r2)
        addi r1, r1, 1
        jmp  print

count:  li   r4, OUT
        ldi  r1, 0
        ldi  r3, 16
again:  sw   r1, 0(r4)
        addi r1, r1, 1
        sub  r2, r1, r3
        bnz  r2, again
        halt

        .data
message: .string "Hello from LDS-16!\\n"
`;

export const LDS16_C_TEXT = `// LDS-16 sample: C on a processor that is not RISC-V. The C mapping turns every operation into LDS-16
// instructions; multiply, divide and shifts come from runtime routines, because LDS-16 has no such instructions.
#define tty ((volatile int *)TTY)
#define out ((volatile int *)OUT)

int primes[20];

void putc(int c) { *tty = c; }

void puts(char *s) {
    while (*s) putc(*s++);
}

void print_num(unsigned n) {
    char digits[6];
    int i = 0;
    do {
        digits[i++] = '0' + n % 10;
        n = n / 10;
    } while (n != 0);
    while (i > 0) putc(digits[--i]);
}

int fib(int n) {
    if (n < 2) return n;
    return fib(n - 1) + fib(n - 2);
}

int main(void) {
    int count = 0, n, d, prime;
    puts("Fibonacci:");
    for (n = 0; n < 10; n++) {
        putc(' ');
        print_num(fib(n));
    }
    puts("\\nPrimes:");
    for (n = 2; count < 20; n++) {
        prime = 1;
        for (d = 0; d < count && primes[d] * primes[d] <= n; d++)
            if (n % primes[d] == 0) { prime = 0; break; }
        if (prime) {
            primes[count++] = n;
            putc(' ');
            print_num(n);
        }
    }
    putc('\\n');
    *out = primes[count - 1];
    return fib(10);
}
`;

export const LDS16_TIMER_ASM_TEXT = `; LDS-16 sample: a timer interrupt counts seconds on the hex display (OUT) while the main program keeps working.
;
; The timer counts clock cycles and raises its interrupt every PERIOD cycles. The CPU then stops the main program
; between two instructions: EPC = the PC it was at, interrupts off (STATUS.IE = 0), CAUSE = 1, PC = IVEC. The handler
; adds one to the seconds, clears the timer's pending bit and returns with eret: PC = EPC, interrupts on again.
;
; One second: the CPU does one instruction per clock cycle, and a CLK that toggles on every tick of the run rate
; makes one cycle per two ticks. At a run rate of 1 kHz that is 500 cycles a second, so PERIOD = 500. For another
; rate change PERIOD (10 kHz: 5000; it must fit 16 bits).
        .equ TTY,          0xff00
        .equ TIMER_PERIOD, 0xff04     ; TIMER_CTRL is TIMER_PERIOD + 2
        .equ PERIOD,       500        ; clock cycles between two timer interrupts
        .equ CAUSE_TIMER,  1

; The memory decode looks at bit 15 and bits 2:0 of an address only, so 0xFFE1 (-31 as 16 bits) is OUT and
; 0xFFE6 (-26) is TIMER_CTRL. "sw r1, -31(r0)" reaches them without a register holding the address.
        .equ OUT_R0,       -31
        .equ CTRL_R0,      -26

        .text
start:  la   r1, handler
        mtc  ivec, r1         ; interrupts (and traps) enter at handler
        li   r1, TIMER_PERIOD
        li   r2, PERIOD
        sw   r2, 0(r1)        ; TIMER_PERIOD = 500: the count starts again from 0
        ldi  r2, 1
        sw   r2, 2(r1)        ; TIMER_CTRL bit 0 = 1: the timer may interrupt
        ei                    ; STATUS.IE = 1: the CPU takes interrupts from now on

        la   r1, message      ; print a line; the timer may already interrupt here
        li   r2, TTY
print:  lw   r3, 0(r1)
        bz   r3, work
        sw   r3, 0(r2)
        addi r1, r1, 1
        jmp  print

; The main program: r1 counts up and r2 is always twice r1 at "work". The handler uses r1 and r2 too, so it has to
; give them back unchanged, or the pair would break.
work:   ldi  r1, 0
        ldi  r2, 0
spin:   addi r1, r1, 1
        add  r2, r1, r1
        jmp  spin

; The interrupt handler. Every register it changes must be saved first and restored before eret. No register is
; free yet, so it stores r1 and r2 to DMEM words 0 and 1 with r0 (always 0) as the base.
handler:
        sw   r1, save_r1(r0)
        sw   r2, save_r2(r0)
        mfc  r1, cause        ; why are we here?
        ldi  r2, CAUSE_TIMER
        sub  r2, r1, r2
        bnz  r2, unexpected   ; not the timer: a trap or an illegal instruction
        lw   r1, seconds(r0)
        addi r1, r1, 1
        sw   r1, seconds(r0)
        sw   r1, OUT_R0(r0)   ; show the seconds on the hex display
        ldi  r1, 3
        sw   r1, CTRL_R0(r0)  ; TIMER_CTRL: bit 1 clears pending, bit 0 keeps the interrupt enabled
        lw   r1, save_r1(r0)
        lw   r2, save_r2(r0)
        eret                  ; back to the main program, interrupts on again

unexpected:
        halt                  ; stop where it can be seen (EPC and CAUSE tell what happened)

        .data
save_r1: .cell 0              ; DMEM 0: r1 while the handler runs
save_r2: .cell 0              ; DMEM 1: r2
seconds: .cell 0              ; DMEM 2: the seconds so far
message: .string "Counting seconds on OUT\\n"
`;
