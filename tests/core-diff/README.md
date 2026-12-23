# Fast cores against the reference cores

`diff.ts` checks that the speed work on the behavioural cores changed no behaviour. `ref/` holds the RV32IM core,
the Nios II core and the SoC memory as they were before it (commit 3cd940e, imports adjusted only); the test runs
each next to the current one on identical inputs and compares the whole visible state after every action.

```sh
npm run test:core-diff                          # 4 seeds of 200 000 actions; exits with code 1 on a difference
npm run test:core-diff -- --seeds=10 --steps=1000000 --seed=7
```

| Part | What it does |
| --- | --- |
| directed | every RV32IM R / I ALU operation and every Nios II R-type and I-type ALU operation on 16 edge-case operands, all at one pc (so the decode cache must notice each new word) |
| RV32IM, Nios II | random instruction streams in an 8 KB memory mirrored over the address space (pcs alias in the decode cache; stores rewrite code), its top eighth answering with a bus error; ticks, steps, run / stop, resets, breakpoints and interrupt lines at random |
| memory | random reads and writes of every width, peeks, new ranges and clears, with the same random values for unwritten words |

Compared: pc, registers and which are valid, the last written register, run state, halt message, CSRs / control
registers and counters, the custom-instruction outputs, every bus transaction (type, address, data, width, master,
result) and, at random moments, the execution trace (it is disassembled lazily now).
