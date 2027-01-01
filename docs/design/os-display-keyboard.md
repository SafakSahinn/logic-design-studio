# OS machine: display and keyboard (Doom step 1)

Turkish summary: [os-display-keyboard.tr.md](os-display-keyboard.tr.md).

Status: step 1 of the Doom plan (after [doom-step0.md](doom-step0.md)). Two devices of the OS machine's own on
profile V, so a bare program can draw a picture and read keys: the display and the keyboard. Code:
`src/soc/osMachine/display.ts`, `src/soc/osMachine/keyboard.ts`, wired in `src/soc/osMachine/profileV.ts`. They have
no device tree node (Linux does not drive them); a program finds them by address, as the memory map below says.

## 1. Memory map

| Device | Base | Size | Interrupt |
| --- | --- | --- | --- |
| Display | `0x3000_0000` | `0x2_0000` | - |
| Keyboard | `0x1000_2000` | `0x1000` | PLIC source 12 |

The addresses sit in holes of the QEMU `virt`-like map ([profile-v-devices.md](profile-v-devices.md)); PLIC source 12
was free (10 = UART, 11 = RTC, 24..31 = IRQ inputs, 32..63 = GPIO).

## 2. Display

A 320 × 200 picture of 8-bit indices into a 256-entry palette: the format Doom draws in (`CMAP256`), and the one of
many 1990s PC games (VGA mode 13h).

| Offset | Register | Access |
| --- | --- | --- |
| `0x0000` | `ID`: `0x4C44_5346` ("LDSF") | read, word |
| `0x0004` | `WIDTH`: 320 | read, word |
| `0x0008` | `HEIGHT`: 200 | read, word |
| `0x000C` | `PRESENT`: write shows the picture; read gives the number of writes since reset | word |
| `0x0400` | `PALETTE[256]`: `0x00RR_GGBB` | read / write, word |
| `0x1_0000` | `PIXELS[64000]`: row by row, one index a byte | read / write, byte, half-word, word |

Other offsets read 0 and ignore writes; a byte or half-word access to a register or the palette is a bus error.

**Why PRESENT.** The machine runs in time slices and the window draws between them, so it could catch a frame half
drawn. A PRESENT write composes the pixels through the palette into the shown frame at that moment; the window shows
only that. A program that never writes PRESENT still shows something: until the first PRESENT after a reset the window
shows the live pixels. A hidden access (the debugger, the loader) has no side effect.

**Why a copy and not a scan-out from RAM.** A real VGA card has its own memory too; the copy costs Doom about
16,000 word stores a frame, about 3 % of the 1.78 M instructions of an average frame (doom-step0.md §3).

## 3. Keyboard

Key-down and key-up events in a 32-entry FIFO with an interrupt.

| Offset | Register | Access |
| --- | --- | --- |
| `0x00` | `DATA`: read takes the oldest event: bit 31 valid, bit 8 = 1 down / 0 up, bits 7:0 the key; 0 when empty | read |
| `0x04` | `STATUS`: bits 5:0 events waiting, bit 8 an event was lost to a full FIFO (cleared by the read) | read |
| `0x08` | `CTRL`: bit 0 interrupt enable | read / write |

Word accesses only. The interrupt line is high while `CTRL.0` is set and an event waits (level, as the 16550's). A
hidden read of `DATA` or `STATUS` changes nothing.

**Key codes.** USB HID keyboard usage IDs (usage page 7): `0x04` = A .. `0x1D` = Z, `0x1E` = 1 .. `0x27` = 0,
`0x28` Enter, `0x29` Escape, `0x2C` Space, `0x3A..0x45` F1..F12, `0x4F..0x52` the arrows (right, left, down, up),
`0xE0..0xE7` the modifiers (left Ctrl, Shift, Alt, GUI, then the right ones). A standard, not Doom's own codes: turning
them into what the program wants is the port's job (`DG_GetKey`), which is the point of the "what is a port?" lesson
(plan step 4). The window turns the browser's `KeyboardEvent.code` into usages (`hidUsageOf`), so the layout of the
user's keyboard does not matter: the key at the place of W is W.

## 4. Time

The plan asked to check the timer's resolution. Two clocks are there already:

- **MTIME** (CLINT): on the instruction timebase it counts instructions, at a nominal 10 MHz; on a real-time timebase it
  follows the host's clock at the chosen rate. A program that does not know the chosen rate cannot turn it into
  milliseconds.
- **The goldfish RTC** (`0x0010_1000`): nanoseconds of the host's clock, at the resolution of `Date.now()` (1 ms).
  Always real time, whatever the timebase.

Doom needs real milliseconds (35 tics a second), 1 ms is enough: the port reads the RTC (`DG_GetTicksMs`,
`DG_SleepMs`). A headless run that must be deterministic replaces the RTC's clock (`GoldfishRtc.now`).

## 5. Window

In profile V the OS machine's window has a Display panel: the 320 × 200 picture, scaled by a whole number with sharp
pixels, redrawn only when the picture changed. A click on it gives it the focus: then every key down and up goes to
the keyboard (no auto-repeat: the program sees how long a key is held); when it loses the focus every key still held
is released, so none stays stuck.

## 6. Tests

`npm run test:os-machine`: the registers of both devices, the FIFO, the interrupt, and a C program on profile V that
draws, presents and takes key events through the PLIC. The Doom harness (`npm run measure:doom`) now takes its PNG
frames from the display.
