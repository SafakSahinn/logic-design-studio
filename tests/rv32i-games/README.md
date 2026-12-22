# RV32I games and samples on the circuit

This test covers step D and the circuit part of C-6: the RV32I Game Console preset (`src/presets/rv32i/game.ts`),
the "build it yourself" preset (`skeleton.ts`), the game I/O in `toolchain/rv32i/lds.h`, and the sample programs
(`src/rv32iProgram/samples.ts`). It is not part of the app build.

```sh
npm run test:rv32i-games                          # exits with code 1 on any failure
RV32I_GAMES_ONLY=snake,blocks npm run test:rv32i-games
RV32I_GAMES_ONLY=g3d npm run test:rv32i-games
LDS_CLANG=/path/to/clang npm run test:rv32i-games
```

The programs are compiled by the app's own compiler module (`electron/rv32iCompiler.cjs`), loaded the way the app
loads them (`withRv32iImage`, RESET pressed and released), and run on the compiled kernel by the clock runner. Each
job runs in a process of its own, side by side. The games are compiled with `LDS_TEST` defined, so they do not wait
between steps (the cycle counter paces them otherwise) and the falling-block game deals five O pieces first. With no
clang found, the test prints `SKIP` and exits with code 0.

| Job | What it checks |
| --- | --- |
| `snake` | The start screen (walls, snake, food). Steps move the head right. DOWN and the joystick turn the snake. An autopilot holding the buttons eats three foods: the score on the hex digits counts in decimal, the snake grows. Running into a wall prints GAME OVER on the TTY, and A starts a clean new game. The buzzer, read every cycle, plays each sound note by note and goes quiet in time: the start jingle, a blip for each food, the GAME OVER tune (quiet before A is pressed). Instructions per step. |
| `blocks` | The walls and the first piece. Instructions per frame, from the rate a piece falls. Five O pieces moved with LEFT / RIGHT and dropped with B clear two rows (score 35, empty well). A turns the next piece. Dropping the rest fills the well: GAME OVER on the TTY with the score on the hex digits. A starts a new game. The buzzer, read every cycle, plays each sound note by note and goes quiet in time: a blip as each piece lands, the two-row run, the turn tick, the GAME OVER tune; moving sideways is silent. |
| `g3d` | `g3d.h` on the game console: every helper's commands reach the 3D graphics chip (its state is the chip model's for the same commands), nothing else changes, the plain template ignores them, RESET clears the chip. The 3D Shapes sample: 70 frames, each frame's draw list checked at the start and across the turn's wrap, the frame number on OUT, the cycles a frame takes within the 100 the program gives it, every shape drawn in its own quarter, and the engine keeping exactly the kernel's chip state for 300 cycles. The 3D Turn sample: a frame only on a change, the arrows and the joystick turn the shape, A and B change the mode and the shape once a press. |
| `samples` | Hello on the template and the game console, Fibonacci, and Switches driven by the switch. The sample list, the "ask before replacing" rule, and every sample text in English and Turkish. |
| `skeleton` | The empty CPU: the loader takes the circuit, it runs on the kernel, its pins. A working CPU in the IC (`rv32iReferenceCpu`) runs Hello and Fibonacci with the template's output, exit and cycle count, and stops at ECALL. |
| `harmless` | `lds.h`'s game I/O on the plain template does nothing there; on the game console it paints the pixels. |
| `layout` | No two parts overlap on the template, the game console, the skeleton or inside their ICs. The game console has every part, label and wire of the template. The three presets are registered. |

Every job also fails when a run falls back to the engine instead of the compiled kernel. The last line of each job
gives the circuit's rate on this computer and the frame rate that rate allows for the measured work of a frame.
