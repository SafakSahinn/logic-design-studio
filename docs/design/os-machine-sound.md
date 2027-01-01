# OS machine: sound, and saves that outlive the machine (design; built)

Turkish version: [os-machine-sound.tr.md](os-machine-sound.tr.md).

Status: **approved by the user (2027-01-01) as proposed, §7 included. All three steps are built: the sound effects
(§3.1), the save store (§5.1) and the music (§4.1)**, each with how it came out and where it differs from the plan. It
answers the two open items of
[os-machine-doom.md](os-machine-doom.md) §6 that need a way out of the machine: Doom's sound (effects and music) and
saved games that survive a reset or closing the app. Both are new devices of the OS machine's own on profile V, with no
device tree node, found by address as the display and the keyboard are ([os-display-keyboard.md](os-display-keyboard.md)).

## 1. What Doom needs

- **Sound effects.** Doom's effects are lumps in the WAD (`DS*`): 8-bit unsigned mono PCM, almost all at 11,025 Hz.
  Up to 8 play at once (`snd_channels`), each with a volume and a left / right separation the game changes while it
  plays. The original DMX library mixed them in software; Chocolate Doom's SDL module does the same.
- **Music.** The songs are MUS lumps (`D_*`), a compact MIDI. Doom played them through an OPL2 FM chip (AdLib / Sound
  Blaster) with the instrument bank in the WAD (`GENMIDI`), or through a General MIDI synthesizer. doomgeneric
  carries `mus2mid.c` (MUS to a standard MIDI file) and the SDL music module hands the MIDI file to SDL_mixer.

## 2. Proposal in short

1. **A PCM output device** (`0x1000_3000`, PLIC source 13): the program writes 16-bit stereo samples into a FIFO, the
   page plays them through Web Audio. The program mixes its effects itself, as DMX did: the port's sound module
   (`i_ldssound.c`, a `sound_module_t`) mixes the 8 channels at 11,025 Hz. This is the same split as the display
   (the program makes the picture, the device only shows it) and it keeps the port a lesson: "what is a port?" now has
   a sound part.
2. **Music on the host, through the same device's music registers**: the port turns a song into a MIDI file with
   `mus2mid` and hands its address and length to the device (play / loop / stop / volume); the page reads the bytes
   once and plays them with a small synthesizer of its own (General MIDI programs approximated by a few Web Audio
   oscillator and noise voices). An OPL2 emulation in the program would sound like 1993 but costs the machine many
   MIPS it does not have (Doom already runs at 7-30 fps, os-machine-doom.md §3), so it is left as a later option.
3. **A save store device** (`0x1000_4000`, no interrupt) for files that outlive the machine: the C library's RAM files
   (os-machine-doom.md §6) are written through to it and read from it at start. The page keeps the files per part type
   and program (for Doom: the desktop app's user data folder, `doom-saves/`; the web edition: IndexedDB).

Steps: 1 (effects) first, then 3 (saves), then 2 (music); each is a commit with its tests, and the user looks at each.

## 3. PCM output device (`0x1000_3000`)

| Offset | Register | Access |
| --- | --- | --- |
| `0x00` | `ID`: `0x4C44_5341` ("LDSA") | read |
| `0x04` | `RATE`: samples a second, 8,000 .. 48,000 (default 11,025) | read / write |
| `0x08` | `CTRL`: bit 0 on (the page plays), bit 1 interrupt when the FIFO is at most half full | read / write |
| `0x0C` | `STATUS`: bits 15:0 free frames in the FIFO, bit 16 an underrun happened (cleared by the read) | read |
| `0x10` | `DATA`: a write queues one frame, left in bits 15:0, right in bits 31:16 (signed) | write |
| `0x20` | `MUSIC_ADDR`, `0x24` `MUSIC_LEN`: a MIDI file in RAM | read / write |
| `0x28` | `MUSIC_CTRL`: write 1 play once, 2 play looping, 0 stop | read / write |
| `0x2C` | `MUSIC_VOLUME`: 0 .. 127 | read / write |

Word accesses only, as the keyboard's. The FIFO holds 4,096 frames (about 0.37 s at 11,025 Hz): enough to ride over the
machine's slices (15 ms) and the page's frames, short enough that an effect starts within a frame or two of the game
asking for it.

**Who sets the pace.** The page's audio clock. The machine runs in slices at whatever speed it gets (13-30 MIPS), so the
device does not play a sample per instruction: the page takes frames out of the FIFO as its audio output needs them, and
`STATUS` counts free room from what the page has taken. The port fills the FIFO up to a target (about 2,048 frames)
in every game tic, which is 315 frames at 35 tics a second; when the machine is too slow the FIFO runs dry, the page
plays silence and sets the underrun bit, and the sound breaks up instead of slowing the game. The instruction timebase
does not change this: the port's time comes from the RTC (the host's clock), as the game's does.

**In the page.** The OS machine's runtime (`src/parts/osMachine/runtime.ts`) gets an audio sink per machine: an
`AudioWorkletNode` fed from the FIFO through a `MessagePort` (the worklet keeps its own ring; the page posts blocks as
slices fill them). It starts on the first `CTRL.0` write after a user gesture (the browser's autoplay rule: pressing
Start or a key counts), stops when the machine pauses or its part leaves the sheet, and follows a Mute button in the
machine's window plus the app's sound mute, which the tone generator and the buzzer follow too. GUI tests keep
`--mute-audio`.

### 3.1 As built (step 1)

- **The device** (`src/soc/osMachine/audio.ts`, `OsAudio`) has the registers `0x00`-`0x10` of the table; the
  `MUSIC_*` ones come with the music (step 3) and read 0 until then. Two details the table leaves open: turning
  `CTRL.0` off drops the queued frames, and a `DATA` write into a full FIFO is dropped. The host takes frames with
  `take` (`OsMachine.takeAudio` samples the interrupt line afterwards).
- **22,050 Hz, not 11,025.** Freedoom's effects are mostly 22,050 Hz lumps (44 of its 69 `DS*`; 22 at 11,025 Hz,
  one each at 16,000, 17,990 and 44,100), so the port mixes at 22,050 Hz and plays an 11,025 Hz lump's samples twice.
  The FIFO then holds 186 ms.
- **Mixed in the interrupt, not in the game loop.** The plan's top-up once a game tic did not keep up: a frame of a
  level takes 80-200 ms at 15 MIPS, as long as the whole FIFO, and a quarter of the frames went missing in the
  headless test. The port (`tests/doom-step0/i_ldssound.c`) now enables the half-full interrupt (PLIC source 13,
  M-mode context 0) and mixes the FIFO up to 3,072 frames in its handler, as DMX did in the Sound Blaster's DMA
  interrupt: one interrupt every 1,024 frames (46 ms) whatever the game is doing, and not a frame missing in the
  headless test, the WAD's loading included. An effect starts 93-139 ms after the game asks for it. The game's own
  changes to the channels are made with interrupts off (`libc.c`'s trap handler calls `lds_external_irq`).
- **Cost.** 300 frames of demo1: 2,482,623 instructions a frame before, 2,630,414 with the sound (+6 %).
- **The page** (`src/parts/osMachine/sound.ts`, pumped by `runtime.ts` every 10 ms while a machine of the shown
  sheet runs): one `AudioContext`, an `AudioWorkletNode` per playing machine (its processor comes from a Blob URL and
  resamples linearly to the context's rate), the frames taken `LEAD_MS` (80 ms) ahead of the audio clock. While the
  window's Sound button or the app's sound switch mutes it, or before the browser lets the context start, the frames
  are still taken, at the wall clock, and dropped, so the program sees the same device either way. After a stall at
  most 250 ms of the backlog is taken.

**Headless.** The model (`src/soc/osMachine/audio.ts`) has no Web Audio: a host takes its frames through a callback, so
`npm run measure:doom` can count the frames a run made and check the mix (a shot's sample at a known volume, silence
when nothing plays).

## 4. Music (the same device, `MUSIC_*`)

The port's music module (`i_ldsmusic.c`) keeps the MIDI file `mus2mid` made in its heap and writes its address and
length; a `MUSIC_CTRL` write makes the page copy the bytes out of RAM once (a hidden read, no bus traffic for the
program) and play them. The page's synthesizer reads the MIDI file (format 0 / 1, tempo, note on / off, program change,
controller 7 volume and 10 pan, pitch bend, channel 10 drums) and plays each program with one of a few voice shapes
(square, saw, triangle, a short noise burst for the drums), with an envelope. It will not sound like an OPL2 or a
General MIDI module, but the tunes are recognizable and it costs the machine nothing. The synthesizer is our own code:
no sound font or third-party bank is bundled.

### 4.1 As built (step 3)

- **Device.** `OsAudio` (`src/soc/osMachine/audio.ts`) has the four registers at `0x20` .. `0x2C`: `MUSIC_ADDR`,
  `MUSIC_LEN` (at most 512 KB), `MUSIC_CTRL` (write 1 once, 2 looping, 0 stop, 3 pause, 4 resume; read 0 / 1 / 2 as the
  song plays, bit 8 paused) and `MUSIC_VOLUME` (0 .. 127, clamped). The play write copies the file out of RAM then, with
  the machine's `memory()` view (no bus traffic); a file outside RAM or too long plays nothing (the read gives 0). The
  song is `audio.music` {seq, bytes, loop, paused, volume}: `seq` is bumped on every play, stop and reset, so the host
  starts over when it changes. When the host has played a play-once song to its end it calls `endMusic(seq)`, and
  `MUSIC_CTRL` reads 0 from then on (in a headless run, with no host playing, such a song reads 1 until stopped). A
  hidden `MUSIC_CTRL` write does nothing; reset stops the song.
- **Port.** The music module sits in `i_ldssound.c` next to the effects (not its own `i_ldsmusic.c`: they share the
  device's address and the sound device list). `RegisterSong` turns a MUS lump into a MIDI file with doomgeneric's
  `mus2mid` (added to `build.mjs`'s list) and keeps the memory file; a lump that is a MIDI file already is handed over as
  it is. Freedoom's 41 songs are all MIDI files, so with the bundled WAD `mus2mid` runs only for another WAD's MUS
  songs. `PlaySong` writes the address, the length and 1 or 2; Doom's music volume (0 .. 127) goes to `MUSIC_VOLUME`.
- **Host.** `src/parts/osMachine/midi.ts` reads the file (format 0 / 1, ticks per quarter note, the tempo map of any
  track, running status, note on with velocity 0 as off; sysex and other meta events skipped; SMPTE time and format 2
  refused). `midiSynth.ts` plays it on the sound output's AudioContext: a voice shape per General MIDI family of eight
  programs (pianos and guitars a plucked decay, organs and reeds a held square, strings and pads a slow attack, basses
  a triangle an octave down), channel 10 a kit of noise bursts through filters (snares, hats, cymbals, toms) and a
  falling sine for the kicks, each played its whole length whatever the note off; controllers 7, 10, 11, 120 / 123, pitch bend ±2 semitones; at most 40 voices (the oldest
  goes). It schedules 150 ms ahead on every 10 ms sound tick. `MachineMusic` (`sound.ts`) follows the device: a new
  `seq` reads the song again, the volume follows, and while the sound is off, muted or blocked, or the song paused, the
  synthesizer stops and later goes on where it was. It is made with the machine's first song, so a machine that plays
  none makes no nodes.
- **Tests.** `test:os-machine`: the registers (copy at the write, loop / once / stop, pause and resume, a file outside
  RAM or over 512 KB, the volume clamp, a hidden write, reset) and the MIDI reader (format 1 with a tempo change in
  another track, running status, velocity 0, a controller, a bend; a bad file and SMPTE time refused).
  `measure:doom -- sound`: the title's song is handed over to play once (2,792 bytes, 174 notes, 7.0 s) and the
  level's replaces it, looping (50,124 bytes, 5,483 notes, 130.6 s), both read by `midi.ts`. The GUI test: in the
  window, with Doom on its title screen, the synthesizer starts notes (about 50 a second). How it sounds is for the ear:
  no test judges that.

## 5. Save store device (`0x1000_4000`)

A file store with a command block in RAM (the program builds a request, the device runs it when `GO` is written):

| Offset | Register | Access |
| --- | --- | --- |
| `0x00` | `ID`: `0x4C44_5353` ("LDSS") | read |
| `0x04` | `REQ`: the address of a request block in RAM | read / write |
| `0x08` | `GO`: a write runs the request | write |
| `0x0C` | `RESULT`: 0 done, else an error (no such file, full, too large) | read |

A request block: operation (list / read / write / remove), a file name (up to 63 bytes), a buffer address and length.
The device runs it at once, between two instructions, with hidden bus accesses (no DMA timing to model). Limits: 32
files, 1 MB each (a Doom save is about 60 KB at the start of a map, 180 KB at most with the vanilla limit).

**Where the files go.** Per program, not per circuit: the page names the store by the part's built-in program
(`doom`) or, for a program the user loads, by its file name. The desktop app keeps them under its user data folder
(`doom-saves/` and so on) through a small bridge next to the Doom files' one (`builtIn.ts`); the web edition keeps
them in IndexedDB. The machine's window shows the store (its files, sizes, a Clear button), so a user can see and
remove what the program saved.

**In the port.** libc.c's RAM files stay the working copy: at start the port lists the store and reads the `*.dsg`
files into RAM files; a `fclose` after a write and a `remove` / `rename` go through to the store. Doom does not notice
anything but that its saves are still there after a reset or the next day.

### 5.1 As built (step 2)

- **The device** (`src/soc/osMachine/saveStore.ts`, `OsSaveStore`): the request block is 80 bytes: `op` (0 list,
  1 read, 2 write, 3 remove), `buffer`, `length`, `out` (written by the device: a read's file length, also when the
  buffer is too small; a list's bytes) and the name at +16 (64 bytes, NUL-terminated). A list writes 68-byte records in
  name order (the name NUL-padded to 64 bytes, then the length). `RESULT`: 0 done, 1 no such file, 2 full (32 files),
  3 too large (over 1 MB), 4 buffer too small, 5 bad request (the block or the buffer not in RAM, an unknown op, a name
  the store does not take). A name is 1 .. 63 printable ASCII bytes, without `/ \ : * ? " < > |`, not starting with `.`,
  not ending with `.` or a space and not a reserved device name of Windows (`con`, `nul`, `com1` and so on, with any
  extension), so a host can keep it as a file of that name; the desktop's check is the same. The device reaches RAM through the machine's new
  `OsMachineContext.memory`. A machine reset keeps the files; a hidden (debugger) write to `GO` runs nothing.
- **The files are the page's** (`src/parts/osMachine/saves.ts`): the device holds a map that every machine of one
  program shares (`attach`), loaded once from the backend, and each change goes to the backend in order in the
  background. A store is named by the program: `doom` for the built-in Doom, else the loaded ELF's file name. The
  desktop app keeps them in `<userData>/<store>-saves/` (`electron/osSaves.cjs`, which checks both names again, also
  against Windows' reserved ones, and writes through a temporary file); the web edition in IndexedDB
  (`lds-os-saves`). Doom starts once its saves are loaded.
- **The port**: the RAM files are named by their base name (Doom's names carry `./.savegame/`); the first file
  operation reads the store's `*.dsg` files into RAM files, a write goes through at `fclose`, a `remove` removes, a
  `rename` writes the new name and removes the old one. The settings file `default.cfg` is kept the same way (added
  after 6.4.0: [os-machine-doom.md](os-machine-doom.md) §6).
- **The window** (`savesRow.tsx`) lists the program's saves with their sizes; Clear removes them all after a second
  click (a running program keeps its RAM copy until the reset).
- Not tested yet: the web edition's IndexedDB backend (the web edition has no Doom; it serves a user's own program).

## 6. Tests (planned)

- `npm run test:os-machine`: the PCM device at register level (ID, RATE, the FIFO's room as a host takes frames,
  underrun, the half-full interrupt on PLIC source 13), the music registers (a hidden copy of the MIDI bytes), the
  save store (list / read / write / remove, the limits, errors).
- `npm run measure:doom -- sound` (headless): a shot fired in a new game makes non-silent frames of the pistol's
  sound, a quiet title screen makes silence; music: the title song's MIDI file is handed over and parses.
- `npm run measure:doom -- saves`: also across a reset (the save store keeps the file, the next boot loads it).
- `node tests/os-machine/gui.mjs`: in the app (muted), the Doom step checks that the audio sink started and frames flow,
  and that a save made before a reset is in the load menu after it.

## 7. Questions for the user

1. The order: effects, then saves that outlive the machine, then music. Or music before saves?
2. Music through a small built-in synthesizer on the host (no CPU cost, not the 1993 sound), as proposed; or an OPL2
   emulation in the program later, at a cost in frame rate?
3. Saves kept per program in the app's user data (desktop) and IndexedDB (web), visible and removable in the machine's
   window: fine?
