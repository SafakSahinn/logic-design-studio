# Showcase circuits

The saved projects (File → Open Project…) behind five of the README pictures. The scenes in
`docs/img/tools/scenes.mjs` open them the way File → Open Project does: the canvas's hidden `.json` file input gets the
file over the DevTools protocol, so the native dialog does not open (`openFile` in `docs/img/tools/showcase.mjs`). The
file names are the ones they were saved under (Turkish).

| File | Circuit | Scene |
| --- | --- | --- |
| `1-logo-cizen-devre.json` | The logo drawn by a circuit: a pixel clock steps a 16-bit address counter over a 64K × 12 ROM holding the picture, and a 320 × 80 RGB video screen paints each address's pixel. Saved at 100 kHz, Timing Fast; Reset starts the picture again. | `showcase-logo`: the global clock set to 10 kHz (100 kHz sweeps the 64K addresses in under a second), a Reset, then recorded in real time. |
| `2-rv32im-mandelbrot.json` | An RV32IM processor, the SoC bus, 512 kB of SoC memory and a 320 × 240 VGA frame buffer. The Mandelbrot program is saved in the processor's assembler, not in the memory. | `showcase-mandelbrot`: the processor's Assembler… window assembles and loads the program, the processor is started and the drawing is recorded as a time-lapse until the program's `ebreak`. For the picture the bus and the memory are moved (in the file the memory lies under the bus, and the bus over the processor's lower edge). |
| `3-ttl-dijital-saat.json` | A 24-hour clock from six 74192 counters, six 7447 decoders, a 7408 and six seven-segment displays; 1 Hz, from 00:00:00. | `showcase-ttl-clock`: its clock set to follow the global one, run at 1 kHz (Timing Fast) for a few seconds, then recorded at 1 Hz. |
| `4-fsm-trafik-isigi.json` | The circuit the FSM designer draws for its 3-phase traffic light preset (two D flip-flops, the next-state and output gates, switch X). | `showcase-fsm`: behind the FSM designer, opened on the 3-Phase Traffic Light preset. |
| `5-fpga-ttl-saat-de10-lite.json` | The TTL clock with its displays mapped on HEX0–HEX5 of a Terasic DE10-Lite. | `showcase-fpga`: the FPGA board map window (Tools menu). |

Run them with `npm run build`, then `npm run showcase:shots -- --only=showcase-logo,showcase-mandelbrot` (and so on);
`--lang=en` or `--lang=tr` picks the UI language.
