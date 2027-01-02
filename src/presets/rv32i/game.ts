// The RV32I game circuit (v2.0 step D): the template (template.ts) with a screen, a joystick, six buttons and a
// buzzer on the MMIO registers it leaves free (memoryMap.ts, RV32I_GAME_MMIO). The processor, the memories and the
// template's I/O are the template's own parts with the same ids and labels, so the program loader and the debugger
// find them the same way; the game parts come after them.
//
//   VIDEO  a 32 x 32 RGB video, 16 colours: a store to +14 paints one pixel on the clock edge (X = bits 4:0,
//          Y = bits 12:8, colour = bits 19:16); a store to +1C, or RESET, blanks it on the clock edge. The reset is
//          synchronous: an asynchronous one would also take the glitches of the MMIO decoder while the datapath
//          settles after an edge
//   INPUT  a load from +18: the buttons (bits 0-5) and the joystick's X and Y (4 bits each, bits 11:8 and 15:12)
//   TONE   a store to +18 keeps bits 4:0 in a register: bit 4 sounds the buzzer, bits 3:0 choose the note
//   G3D    a store to +0C (the cycle counter's register, read-only until now) gives the 3D graphics chip one command
//          on the clock edge: CMD = bits 19:16, DATA = bits 15:0, WE = the register's write strobe; RESET resets
//          the chip
import { configureMem } from '../../utils/componentModel';
import { configureVideoPins } from '../../parts/rgbVideo/model';
import { configureG3d } from '../../parts/graphics3d/model';
import { configureIo5Pins } from '../../parts/shared/io5';
import type { Pin, Sheet } from './sheet';
import { buildRv32iTemplate, type Rv32iTemplate, type Rv32iTemplateIo, type Rv32iTemplateOptions } from './template';
import { RV32I_GAME_G3D, RV32I_GAME_JOY_BITS, RV32I_GAME_LABELS, RV32I_GAME_MMIO, RV32I_GAME_SCREEN } from './memoryMap';
import { RV32I_DEMO_WORDS } from './demo';

/**
 * The game circuit with `program` in the ROM and `data` in the RAM (default: the template's demo); `options` as the
 * template takes them (the gate-level console: its unit ICs)
 */
export function rv32iGame(program: readonly number[] = RV32I_DEMO_WORDS, data: readonly number[] = [], options: Rv32iTemplateOptions = {}): Rv32iTemplate {
  return buildRv32iTemplate(program, data, addGameIo, options);
}

/** A second writer of the screen (the 2D GPU, gpu2dConsole.ts): its pixel this cycle */
export interface GamePixelSource {
  /** It writes a pixel this cycle (never while STALL, the CPU's write, is 1) */
  we: Pin;
  x: Pin;
  y: Pin;
  colour: Pin;
}

/**
 * The game console's own I/O on the template's sheet (a variant with more parts calls it from its own `extend`).
 * `pixels`, when given, places a second writer of the screen: it gets STALL (the CPU writes the screen this cycle,
 * which the CPU then has) and gives its pixel, which the screen takes in the other cycles
 */
export function addGameIo(s: Sheet, { clk, rst, wdata, sel, mmioRead }: Rv32iTemplateIo, pixels?: (stall: Pin) => GamePixelSource): void {
  const L = RV32I_GAME_LABELS;
  const link = (from: Pin, key: string) => s.link(from, [mmioRead, key]);

  // ---- input: six buttons and the joystick ----
  s.col(11);
  const button = (label: string, id: string): [Pin, number] => [[s.add('pushbutton', { label, id }), 'out'], 1];
  const joy = s.add('joystick', { label: L.joystick, id: 'joystick', configure: (c) => configureIo5Pins(c, { joyBits: RV32I_GAME_JOY_BITS }) });
  const buttons = [button(L.left, 'btn_left'), button(L.right, 'btn_right'), button(L.up, 'btn_up'), button(L.down, 'btn_down'), button(L.a, 'btn_a'), button(L.b, 'btn_b')];
  s.col(12);
  const input = s.concat(
    [...buttons, [s.constant(0, 2, '0'), 2], [[joy, 'x'], RV32I_GAME_JOY_BITS], [[joy, 'y'], RV32I_GAME_JOY_BITS]],
    'INPUT',
  );
  link(s.extend(input, 16, 32, 'zero'), `in${RV32I_GAME_MMIO.INPUT / 4}`);

  // ---- tone: a 5-bit register and the buzzer ----
  s.col(11);
  const [tone5] = s.slice(wdata, 32, [[0, 4]], 'tone');
  const tone = s.add('register', { label: L.tone, id: 'tone', configure: (c) => configureMem(c, { width: 5 }) });
  s.link(tone5, [tone, 'd']);
  s.link(clk, [tone, 'clk']);
  s.link(rst, [tone, 'clr']);
  s.link(sel[RV32I_GAME_MMIO.TONE / 4], [tone, 'en']);
  s.col(12);
  const [n0, n1, n2, n3, en] = s.slice([tone, 'q'], 5, [[0, 0], [1, 1], [2, 2], [3, 3], [4, 4]], 'note / on');
  const buzzer = s.add('buzzer', { label: L.buzzer, id: 'buzzer' });
  s.link(en, [buzzer, 'in']);
  [n0, n1, n2, n3].forEach((p, i) => s.link(p, [buzzer, `pitch${i}`]));

  // ---- video ----
  s.col(12);
  const { width, height, color, scale } = RV32I_GAME_SCREEN;
  link(s.constant(width | (height << 8), 32, `${width} x ${height}`), `in${RV32I_GAME_MMIO.VIDEO / 4}`);
  link(s.constant(0, 32, '0'), `in${RV32I_GAME_MMIO.CLEAR / 4}`);
  const [px, py, pc] = s.slice(wdata, 32, [[0, 4], [8, 12], [16, 19]], 'x / y / colour');
  const clear = sel[RV32I_GAME_MMIO.CLEAR / 4];
  const blank = s.gate('or', [rst, clear], 1, [], 'blank');
  const cpuWe = s.gate('or', [sel[RV32I_GAME_MMIO.VIDEO / 4], blank], 1, [], 'pixel / blank');
  let we = cpuWe;
  let [vx, vy, vc] = [px, py, pc];
  if (pixels) {
    const gpu = pixels(cpuWe);
    s.col(12);
    we = s.gate('or', [cpuWe, gpu.we], 1, [], 'CPU or GPU pixel');
    vx = s.mux(cpuWe, 1, [gpu.x, px], 5, 'X: CPU first');
    vy = s.mux(cpuWe, 1, [gpu.y, py], 5, 'Y: CPU first');
    vc = s.mux(cpuWe, 1, [gpu.colour, pc], 4, 'colour: CPU first');
  }
  s.col(13);
  const video = s.add('rgbVideo', {
    label: L.video,
    id: 'video',
    configure: (c) => configureVideoPins(c, { width, height, color, scale, cursor: false, reset: 'sync' }),
  });
  s.link(blank, [video, 'rst']);
  s.link(clk, [video, 'clk']);
  s.link(we, [video, 'we']);
  s.link(vx, [video, 'x']);
  s.link(vy, [video, 'y']);
  s.link(vc, [video, 'data']);

  // ---- 3D graphics chip ----
  s.col(12);
  const [g3dData, g3dCmd] = s.slice(wdata, 32, [[0, 15], [16, 19]], 'data / cmd');
  s.col(13);
  const g3d = s.add('graphics3d', {
    label: L.g3d,
    id: 'g3d',
    configure: (c) => configureG3d(c, RV32I_GAME_G3D),
  });
  s.link(rst, [g3d, 'rst']);
  s.link(clk, [g3d, 'clk']);
  s.link(sel[RV32I_GAME_MMIO.G3D / 4], [g3d, 'we']);
  s.link(g3dCmd, [g3d, 'cmd']);
  s.link(g3dData, [g3d, 'data']);
}
