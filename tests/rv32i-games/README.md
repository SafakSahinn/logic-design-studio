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
| `bricks` | The C++ sample. The start screen (walls, the level 1 wall of bricks, each brick three cells of one colour, the paddle, the ball on it, three lives), the start tune. LEFT and the joystick move the paddle with the ball riding on it; A serves it up and to the right, a cell a frame (instructions per frame). An autopilot following the ball with LEFT / RIGHT breaks bricks without losing a ball: the brick, paddle, pink-brick and bonus sounds, a pink brick turning purple, then the whole of level 1: LEVEL 2 on the TTY, its tune, score 68 on the hex digits, the level 2 wall. Steering away loses the ball: the lost-ball tune, a life gone, the score equal to the points of the bricks gone. Two more lost balls: GAME OVER with the score and level on the TTY, its tune, quiet while waiting, and A starts a new game. |
| `bricks-engine` | Bricks under one scripted input (paddle right, serve, paddle left) on the compiled kernel and on the engine: the same fingerprint (screen, OUT, TTY, buzzer, PC) at each of the checks over 4000 cycles. |
| `expansion` | The expansion bus (`src/presets/rv32i/expansion.ts`). The Expansion Bus sample on the RV32I Expansion Bus Example: the running light reaches the peripheral's LED register and reads back (OUT 1, 2, 4 ... 128 twice, then A5), its timer counts the 100 cycles waited, an empty slot reads 0, the LED bar shows A5; the same with the peripheral's parts on the top sheet instead of in its IC (same cycles and TTY); the engine keeps the kernel's OUT, TTY, PC and LEDs at every 100 cycles. On the plain template and the game console, stores to the window reach no built-in register (OUT, TTY, EXIT, VIDEO) and loads read 0. |
| `samples` | Hello on the template and the game console, Fibonacci, and Switches driven by the switch. The sample list, the "ask before replacing" rule, and every sample text in English and Turkish. |
| `skeleton` | The empty CPU: the loader takes the circuit, it runs on the kernel, its pins. A working CPU in the IC (`rv32iReferenceCpu`) runs Hello and Fibonacci with the template's output, exit and cycle count, and stops at ECALL. |
| `harmless` | `lds.h`'s game I/O on the plain template does nothing there; on the game console it paints the pixels. |
| `colorBlocks` | Color Blocks (`src/presets/rv32i/colorBlocks.ts`, sample `colorBlocks`) on the tile and sprite chip: the preset, the sample and their en / tr texts (no trademarked name), the 4.2 kHz clock and the chip's timing. The title (PRESS A, the headings, the block stack), LEFT / RIGHT choose the level, A starts with a square as 4 sprites and NEXT on the map. A row falls in 30 frames of 140 cycles at level 1. Five squares and ten upright long pieces moved and dropped with B: the well's map tiles follow a model of the well, the full rows flash, 2 and then 4 rows clear, the score (with 2 points a dropped row) on SCORE and OUT, LINES, the landing, row and four-row sounds. UP pauses (PAUSE shows, the piece stays) and goes on. Dropping the rest reaches GAME OVER: the grey fill, HIGH takes the score, the tune; A goes to the title, A starts a new game with HIGH kept. The engine keeps the kernel's chip state. |
| `colorBlocksImage` | `src/presets/rv32i/colorBlocksImage.ts` is the sample compiled now (`COLOR_BLOCKS_IMAGE_UPDATE=1` writes it) and the registered preset holds it; the preset plays from its own ROM, and with LEFT / RIGHT pressed every 3 frames a row still falls every 30 x 140 cycles (30 frames a second at 4.2 kHz). |
| `miniRtos` | The Mini RTOS sample (`toolchain/rv32i/lds_task.h`) on the RV32I + UART Terminal preset: its preset and en / tr texts, the greeting, `echo`, `ps` (every task), `kill 2` stops the counter on the hex digits while the blinking pair goes on, `uptime`; typed a key every 500 cycles through the Terminal. The note gives the cycles a key waits to be echoed and the clock rate that answers every key within 0.1 s, beside the sample's nominal 10 kHz. |
| `layout` | No two parts overlap on the template, the game console, the skeleton, the expansion example (IC and flat) or inside their ICs. The template and the game console have every expansion connector tunnel. The game console has every part, label and wire of the template. The four presets are registered. |

Every job also fails when a kernel run falls back to the engine (`bricks-engine` runs the engine on purpose, once). The last line of each job
gives the circuit's rate on this computer and the frame rate that rate allows for the measured work of a frame.
