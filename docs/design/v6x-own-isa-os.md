# Version 6.x: an OS on your own CPU (LDS-16): design

[Türkçe özet](v6x-own-isa-os.tr.md)

Status: steps S1 - S7 done (2026-12-31): model, circuit, assembler, C compiler, both kernels and the window's
sample picker, all tested; S8: the guide chapter (en + tr) and the roadmap done, the release notes open. Sections 2 - 7 describe the starting point and the design. This document fixes what the
own-ISA path (`src/ownIsa`) gains so that a small multitasking kernel runs on the LDS-16 sample processor:
interrupts, a timer, traps, interrupt support in the C compiler and the kernel itself, in small steps.

## 1. Goal and scope

A student opens the LDS-16 preset, picks the "kernel" sample in the own-ISA window, builds it and watches **two or
more tasks share one CPU that they can see down to its registers and multiplexers**: a timer interrupt arrives, the
CPU saves the PC, jumps to the handler, the kernel saves one task's registers and loads another's, and returns.

- **LDS-16 only.** The ISA description format (`src/isa`) and the C mapping stay general, but the new features are
  added and tested on LDS-16. RV32I keeps its own path: Zephyr at gate level, Linux on the OS machine (version 4).
- **Both levels move together.** The instruction-level model (`sample/cpu.ts`) and the circuit
  (`sample/circuit.ts`, standard parts) gain the same features in the same step; `test:own-isa-circuit` keeps
  running them in lockstep.
- **Old programs keep working.** After RESET interrupts are off, so every program built so far runs unchanged.
- Desktop and web: the own-ISA path is plain TypeScript; nothing here needs the desktop. (The web stays at 5.0 by
  release decision, so it ships with the desktop only unless the user decides otherwise.)

Non-goals: memory protection or an MMU, a file system, porting an existing RTOS, Linux or Zephyr to LDS-16,
expanding LDS-16 to gates.

## 2. What exists

| Piece | Where | Note |
| --- | --- | --- |
| LDS-16 circuit, single-cycle, Harvard, word-addressed | `src/ownIsa/sample/circuit.ts` | before 6.x opcodes 12 - 14 did nothing |
| Instruction-level model | `src/ownIsa/sample/cpu.ts` | lockstep reference of the circuit |
| Memory map | `sample/memoryMap.ts` | MMIO: any address with bit 15 set, bits 1:0 pick TTY / OUT / EXIT / SWITCHES |
| ISA description + assembler | `src/isa`, `src/ownIsa/asm.ts`, `sample/texts.ts` | new instructions are new JSON rows |
| C subset compiler, mapping-driven | `src/ownIsa/c` | no `switch`/`struct`; `volatile` parsed; no inline assembly; C *or* assembly is built, not both |
| Tests | `tests/own-isa` (`test:own-isa`, `test:own-isa-circuit`) | compiler vs reference interpreter; circuit vs model |
| Guide | `docs/guide/chapters/*/12-own-cpu.tex` | "Your own instruction set" section |

Useful fact: `sw rX, imm6(r0)` reaches the words 0x0000 - 0x001F (and 0xFFE0 - 0xFFFF, MMIO) without any free
register. An interrupt handler can therefore save registers to fixed low words before it has a register to spare.

## 3. The interrupt model (proposal)

Single entry, like MIPS or RISC-V "direct" mode:

- Three new machine registers: **EPC** (16 bits, the PC to return to), **STATUS** (bit 0 IE: interrupts enabled,
  bit 1 PIE: IE before the trap), **CAUSE** (which source, small number), and **IVEC** (16 bits, the entry address,
  set by software, so the program layout from address 0 does not change).
- Taking an interrupt (or a trap) is one clock cycle, instead of the instruction at PC: EPC = PC, PIE = IE, IE = 0,
  CAUSE = source, PC = IVEC. Return with **`eret`**: PC = EPC, IE = PIE.
- An interrupt is taken when IE = 1 and a source is pending; at most one in flight, the handler polls CAUSE (or the
  timer's pending bit) to see what came. Priority among sources is fixed in hardware.

Alternative: a vector table (one entry per source). More hardware (an adder or a table lookup on the next-PC path),
little gain with two or three sources. Decision D1.

## 4. New instructions (proposal)

Opcode 12 becomes a system group (fn in bits 2:0, R format), opcode 13 moves to and from machine registers:

| Instruction | Meaning |
| --- | --- |
| `eret` | return from interrupt / trap |
| `ei`, `di` | IE = 1 / IE = 0 |
| `trap` | software trap (a system call): CAUSE = 2, taken like an interrupt, EPC = PC + 1 |
| `mfc rd, cN` | rd = machine register N (EPC, STATUS, CAUSE, IVEC) |
| `mtc cN, rs` | machine register N = rs |

Opcode 14 stays free. With decision D3 "no privilege levels" these instructions work everywhere.

**Encoding (fixed in S2; the model `sample/cpu.ts` is the reference).** Both opcodes use the R layout
`op:4 rd:3 rs:3 rt:3 fn:3`; fields an instruction does not use are written 0 and ignored by the hardware.

| Word | Instruction | Effect |
| --- | --- | --- |
| op 12, fn 0 | `eret` | PC = EPC, IE = PIE (PIE unchanged) |
| op 12, fn 1 / 2 | `ei` / `di` | IE = 1 / IE = 0, seen from the next cycle |
| op 12, fn 3 | `trap` | EPC = PC + 1, PIE = IE, IE = 0, CAUSE = 2, PC = IVEC (whatever IE is) |
| op 13, fn 0 | `mfc rd, cN` | rd = machine register N, N in the rt field (bits 5:3) |
| op 13, fn 1 | `mtc cN, rs` | machine register N = rs (rs in bits 8:6) |
| op 12 fn 4-7, op 13 fn 2-7, op 14 | illegal | IE = 1: EPC = PC, PIE = IE, IE = 0, CAUSE = 3, PC = IVEC; IE = 0: halt (PC + 1, as HALT) |

Machine registers: c0 EPC, c1 STATUS (bit 0 IE, bit 1 PIE, other bits read 0), c2 CAUSE (read only: `mtc` ignores
it), c3 IVEC; c4 - c7 read 0 and ignore writes. RESET clears all four and the timer.

Taking the timer interrupt: a cycle that starts with IE = 1, the timer's interrupt enable = 1 and pending = 1
executes no instruction (no register write, no store, no halt) and does EPC = PC, PIE = 1, IE = 0, CAUSE = 1,
PC = IVEC. Pending stays set until the handler clears it, so a handler must clear it before `eret` (or keep IE = 0).
Every register, the timer's included, changes at the clock edge from the values before the edge.

## 5. Timer and MMIO

The MMIO decode widens from bits 1:0 to bits 2:0 (0xFF00 - 0xFF07); the four existing registers keep their addresses.

| Address | Register |
| --- | --- |
| 0xFF04 TIMER_PERIOD | write: cycles between ticks (0 stops the timer) |
| 0xFF05 TIMER_COUNT | read: the counter |
| 0xFF06 TIMER_CTRL | bit 0 enable interrupt; read bit 1 pending; write 1 to bit 1 clears pending |

The counter counts clock cycles while the CPU runs and wraps at PERIOD, setting pending. Pending raises the
interrupt (level, cleared by the handler). Decision D2 (MMIO vs machine registers).

Exact rules (fixed in S2), per running clock cycle (halted: nothing changes):

- wrap = PERIOD != 0 and COUNT + 1 = PERIOD (16 bits).
- COUNT = 0 if PERIOD was written this cycle, PERIOD = 0, or wrap; else COUNT + 1. So with PERIOD = P a tick
  comes every P cycles.
- pending = 1 on wrap; else 0 if CTRL was written with bit 1 = 1; else unchanged (a wrap wins over a clear).
- interrupt enable = bit 0 of a CTRL write; PERIOD = the written value.
- Reads: 0xFF04 PERIOD, 0xFF05 COUNT, 0xFF06 `enable | pending << 1`, 0xFF07 reads 0; writes to 0xFF03, 0xFF05,
  0xFF07 are ignored. Reads see the values before this cycle's edge.
- The MMIO decode looks at bit 15 and bits 2:0 only, so 0xFF08 aliases 0xFF00 again.

## 6. Traps

| CAUSE | Source |
| --- | --- |
| 1 | timer |
| 2 | `trap` instruction |
| 3 | illegal instruction (opcode 14, unused fn codes) |

An illegal instruction with interrupts off halts the CPU, as HALT does, so a broken program still stops visibly.
Today opcodes 12 - 14 do nothing; the compiler never emits them, so no shipped program changes.

## 7. C compiler, kernel, samples

**C compiler (decision D4).** Proposal, all through the mapping so another ISA can describe its own:

- `__interrupt void handler(void)`: saves every register the compiler may touch (temps, scratch, fp, lr) to the
  stack, restores them and ends with the mapping's new `"iret"` op instead of `"ret"`. The mapping gains
  `"interrupt": { "enter": [...], "leave": [...] }` and optional ops `"ei"`, `"di"`, `"trap"`, `"mfc"`, `"mtc"`,
  exposed as built-ins `__ei()`, `__di()`, `__trap()`, `__mfc(n)`, `__mtc(n, v)`.
- Building C **and** the assembly tab together (the assembly is appended after the generated code, labels shared),
  so the context switch, which must touch sp directly, is a few lines of assembly beside the C kernel.
- `volatile` already parses; the compiler keeps every memory access, so no new work is needed for it.

**Kernel (decision D5).** Proposal: preemptive round robin, written in C plus one assembly routine.

- At most 4 tasks, each with its own stack in DMEM and a saved-register block; `task_create(fn, stack)`,
  `yield()`, `sleep(ticks)`, a tick counter. The timer interrupt saves the running task, picks the next ready one and
  returns into it. An idle task runs when none is ready.
- Built in two stages: cooperative first (`yield` only, no timer), then preemptive on the timer.

**Samples (decision D7).** "Two tasks + TTY": task A counts on the hex display, task B blinks a pattern on OUT,
task C prints to the TTY; plus a small assembly sample "timer interrupt counts seconds" for the guide.

## 8. Decisions

Decided 2026-12-31: every proposal is taken as written in sections 3-7.

- **D1** Interrupt model: **single entry with CAUSE and IVEC** (section 3). Rejected: a vector table, more
  hardware on the next-PC path for little gain with two or three sources.
- **D2** Timer: **MMIO registers** (section 5). Rejected: machine registers through `mfc`/`mtc`.
- **D3** Privilege levels: **none**; every task may touch everything. Rejected for now: user / kernel.
- **D4** C compiler: **`__interrupt` + built-ins + C-and-assembly build** (section 7). Rejected: inline
  `__asm("...")`, and a C-only context switch through sp built-ins.
- **D5** Kernel: **preemptive round robin**, built in two stages, cooperative first (section 7).
- **D6** Level: **the model and the circuit together**, the circuit checked against the model in lockstep.
- **D7** Samples: **as in section 7** (two tasks + TTY kernel sample, assembly "timer interrupt counts seconds").

## 9. Steps

Each step is one or a few commits with its tests green.

| Step | Content | Tests |
| --- | --- | --- |
| S1 | This design and the decisions | |
| S2 | Model: machine registers, `eret`/`ei`/`di`/`trap`/`mfc`/`mtc`, timer, traps | new interpreter cases in `tests/own-isa` |
| S3 | Circuit: the same in `circuit.ts` (next-PC mux, machine registers, timer, wider MMIO decode) | `test:own-isa-circuit` lockstep, old programs unchanged |
| S4 | ISA text and an assembly sample (timer interrupt) | `test:own-isa` asm |
| S5 | C compiler: `__interrupt`, built-ins, C + assembly build, mapping fields | compiler vs interpreter with interrupts |
| S6 | Kernel, cooperative | circuit lockstep run of the kernel sample |
| S7 | Kernel, preemptive + the samples in the own-ISA window | same, long run |
| S8 | Guide section (en + tr), roadmap, release notes | |
