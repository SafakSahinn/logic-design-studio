// The jobs of the built-in chips attached through the expansion bus (play.ts runs them): the UART + Terminal, the VGA
// text controller and the tile and sprite chip on their presets (src/presets/rv32i/uartConsole.ts,
// vgaTextConsole.ts, tileSpriteConsole.ts), each running its C sample and its header's helpers on the compiled kernel,
// the engine keeping the kernel's state, and the programs the presets open with (periphImages.ts) fresh.
//   periphUart        the Serial Terminal sample typed at through the Terminal; printf; uart.h's include order
//   periphVga         the VGA Text sample's screen (cells and the monitor's picture), its buttons and switches;
//                     vga_text.h's helpers
//   periphTiles       the Tile & Sprite sample's chip registers, video memory and picture, the joystick; tilesprite.h
//   periphImages      src/presets/rv32i/periphImages.ts is the samples compiled now (PERIPH_IMAGES_UPDATE=1 writes it)
//   periphAllChips    the All Chips sample on the game console with all three chips (allChipsConsole.ts)
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import { CIRCUIT_PRESETS } from '../../src/utils/circuitEngine';
import { rv32iUartConsole } from '../../src/presets/rv32i/uartConsole';
import { rv32iVgaTextConsole } from '../../src/presets/rv32i/vgaTextConsole';
import { rv32iTileSpriteConsole } from '../../src/presets/rv32i/tileSpriteConsole';
import { rv32iAllChipsConsole } from '../../src/presets/rv32i/allChipsConsole';
import { PERIPH_IMAGES, type PeriphImage } from '../../src/presets/rv32i/periphImages';
import { withProgramImage } from '../../src/presets/rv32i/programImage';
import { rv32iTemplate, type Rv32iTemplate } from '../../src/presets/rv32i/template';
import { RV32I_TILESPRITE, RV32I_UART, RV32I_VGA_TEXT } from '../../src/presets/rv32i/memoryMap';
import { rv32iImageFromElf } from '../../src/rv32iProgram/load';
import { rv32iSample, samplePresetKeys } from '../../src/rv32iProgram/samples';
import en from '../../src/rv32iProgram/locales/en.json';
import tr from '../../src/rv32iProgram/locales/tr.json';
import { termScreenOf } from '../../src/parts/terminal/model';
import { termText } from '../../src/terminal/screen';
import { inboxType, resetInboxForTests } from '../../src/terminal/inbox';
import { cellOf, getTextConfig, shownCell, textLayout, textPixel, textRegsOf, TEXT_PALETTE } from '../../src/parts/vgaText/model';
import { monWindow, type MonRun } from '../../src/parts/vgaMonitor/model';
import { VIDEO_PAGE_SIZE } from '../../src/parts/rgbVideo/model';
import { getTsConfig, tsFrameClocks, tsRunOf, tsWord, TS_ID, TS_POWER_ON, type TsRun } from '../../src/parts/tileSprite/model';
import { tsRender, tsRgb } from '../../src/parts/tileSprite/render';
import { Machine, compile } from './harness';

type C = CircuitComponentInstance;

export interface PeriphContext {
  root: string;
  check: (ok: boolean, what: string) => void;
  notes: string[];
  timed: <T>(m: Machine, f: () => T) => T;
}

const hex = (n: number) => '0x' + (n >>> 0).toString(16);
const bytesOf = (s: string) => [...s].map((c) => c.charCodeAt(0));
const filesOf = (id: string) => rv32iSample(id)!.files;

/** FNV-1a of a text */
function fnv(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The sample's preset, its texts in both languages and the mark in the sample list */
function sampleChecks({ check }: PeriphContext, id: string, preset: string, loaded: string): void {
  const s = rv32iSample(id);
  check(s?.preset === preset, `${id}: the sample is not for ${preset}`);
  if (s) check(samplePresetKeys(s).loaded === loaded, `${id}: the notice after loading is ${samplePresetKeys(s).loaded}`);
  for (const [lang, dict] of [['en', en], ['tr', tr]] as const) {
    const t = (dict.samples as Record<string, unknown>)[id] as { name?: string; description?: string } | undefined;
    check(!!t?.name && !!t.description, `${id}: no ${lang} name / description`);
    check(!!(dict.samples as Record<string, unknown>)[loaded.split('.')[1]], `${id}: no ${lang} text ${loaded}`);
  }
  const p = CIRCUIT_PRESETS.find((x) => x.id === preset);
  check(!!p && p.category === 'processor' && !!p.name && p.name !== preset && p.timing === 'fast', `preset ${preset}: missing, without a name or not in fast mode`);
}

// ---------------------------------------------------------------------------------------------------------------
// UART + Terminal

/** The Terminal's text, scrollback included (lines without trailing blanks: the prompt "> " shows as ">") */
const termOf = (m: Machine): string => termText(termScreenOf(m.part('rv_terminal')), true);

/** Types `line` on the Terminal and runs until the next prompt is written and the UART is quiet */
function typeLine(m: Machine, line: string, max = 200_000): string {
  const before = termOf(m);
  inboxType('rv_terminal', bytesOf(line));
  m.until(() => {
    const t = termOf(m);
    return t.length > before.length + line.length && t.endsWith('\n>');
  }, max, 200);
  return termOf(m).slice(before.length);
}

/** The typed session; `short`: the greeting and two commands only (for the slower engine) */
function uartSession(m: Machine, check: PeriphContext['check'], short = false): string[] {
  const out: string[] = [];
  m.until(() => termOf(m).endsWith('\n>'), 100_000, 200);
  out.push(termOf(m));
  const say = (line: string) => {
    const got = typeLine(m, line);
    out.push(got);
    return got;
  };
  check(say('help\r') === " help\necho TEXT  add A B  hex N\nout N  sw  cycles  quit\n>", `uart: help gave ${JSON.stringify(out[out.length - 1])}`);
  check(say('echo hi there\r') === ' echo hi there\nhi there\n>', `uart: echo gave ${JSON.stringify(out[out.length - 1])}`);
  if (short) return out;
  check(say('add 2 40\r') === ' add 2 40\n2 + 40 = 42\n>', `uart: add gave ${JSON.stringify(out[out.length - 1])}`);
  check(say('hex -1\r') === ' hex -1\n-1 = 0xFFFFFFFF\n>', `uart: hex gave ${JSON.stringify(out[out.length - 1])}`);
  check(say('out 0x1234abcd\r') === ' out 0x1234abcd\nOUT = 1234abcd\n>' && m.out() === 0x1234abcd, `uart: out gave ${JSON.stringify(out[out.length - 1])} OUT ${hex(m.out())}`);
  m.set((c) => c.id === 'rv_switches', { inputValue: 0xa5 });
  check(say('sw\r') === ' sw\nswitches = a5\n>', `uart: sw gave ${JSON.stringify(out[out.length - 1])}`);
  // Backspace: the line editor takes the last character back on the screen and in the line
  check(say('adx\b\bdd 1 1\r') === ' add 1 1\n1 + 1 = 2\n>', `uart: backspace gave ${JSON.stringify(out[out.length - 1])}`);
  check(say('frob\r') === ' frob\nunknown: frob (try help)\n>', `uart: unknown gave ${JSON.stringify(out[out.length - 1])}`);
  check(/^ cycles\n\d+ cycles, 9 lines\n>$/.test(say('cycles\r')), `uart: cycles gave ${JSON.stringify(out[out.length - 1])}`);
  inboxType('rv_terminal', bytesOf('quit\r'));
  m.until(() => m.halt() !== null, 100_000, 200);
  out.push(termOf(m));
  check(JSON.stringify(m.halt()) === '{"cause":"exit","code":0}' && termOf(m).endsWith('> quit\nBye.'), `uart: quit ended ${JSON.stringify(m.halt())} with ${JSON.stringify(termOf(m).slice(-20))}`);
  return out;
}

export async function periphUart(ctx: PeriphContext): Promise<void> {
  const { root, check, notes, timed } = ctx;
  sampleChecks(ctx, 'serial', 'rv32i_uart', 'samples.loadedUart');
  const elf = await compile(root, filesOf('serial'));
  // each machine below starts with an empty keyboard log (a Terminal of the same id would take the bytes typed before)
  resetInboxForTests();
  const m = new Machine(rv32iUartConsole(), elf);
  const session = timed(m, () => uartSession(m, check));
  check(session[0] === "Hello from RV32I over the UART!\nUART at 0xf0001000, type 'help'.\n>", `uart: the greeting ${JSON.stringify(session[0])}`);
  check(m.engineRuns === 0, 'uart: runs on the engine');
  check(m.tty() === '', `uart: the TTY got ${JSON.stringify(m.tty())}`);
  notes.push(`serial session ${m.cycles} cycles`);

  // the engine keeps the kernel's state through the same session (typed at the same cycles)
  resetInboxForTests();
  const k = new Machine(rv32iUartConsole(), elf);
  const kSession = uartSession(k, check, true);
  resetInboxForTests();
  const e = new Machine(rv32iUartConsole(), elf, false);
  const eSession = uartSession(e, check, true);
  check(JSON.stringify(eSession) === JSON.stringify(kSession) && e.cycles === k.cycles && termOf(e) === termOf(k), `uart: the engine's session differs (${e.cycles} / ${k.cycles} cycles)`);

  // printf's conversions, on the TTY of the plain template (uart.h not included: the standard output stays there)
  const printfText = `#include "lds.h"
int main(void) {
  printf("[%d|%i|%u|%%]\\n", -42, 7, 4000000000u);
  printf("[%x|%X|%c|%s|%p]\\n", 0xbeefu, 0xbeefu, 'Q', "str", (void *)0x10000010);
  printf("[%5d|%-5d|%05d|%-6s|%3s]\\n", 42, 42, -42, "ab", "abcd");
  printf("[%08x|%2x|%ld|%hd]\\n", 0xabcu, 0x12345u, 9L, (short)-3);
  printf("[%d|%d|%u|%s]\\n", 0, -2147483647 - 1, 0u, (const char *)0);
  return printf("x\\n");
}
`;
  const p = toEnd(new Machine(rv32iTemplate(), await compile(root, [{ name: 'main.c', text: printfText }])));
  // (each line shorter than the TTY's 32 columns, which wrap)
  const want = '[-42|7|4000000000|%]\n[beef|BEEF|Q|str|0x10000010]\n[   42|42   |-0042|ab    |abcd]\n[00000abc|12345|9|-3]\n[0|-2147483648|0|(null)]\nx\n';
  check(JSON.stringify(p.halt()) === '{"cause":"exit","code":2}' && p.tty() === want, `printf: ${JSON.stringify(p.halt())} ${JSON.stringify(p.tty())}`);

  // uart.h after lds.h: the standard output stays on the TTY, the uart_ functions reach the UART
  const order = `#include "lds.h"
#include "uart.h"
int main(void) {
  print("tty");
  uart_puts("uart\\n");
  uart_flush();
  return 0;
}
`;
  resetInboxForTests();
  const o = toEnd(new Machine(rv32iUartConsole(), await compile(root, [{ name: 'main.c', text: order }])));
  check(o.tty() === 'tty' && termOf(o) === 'uart', `uart.h after lds.h: TTY ${JSON.stringify(o.tty())} terminal ${JSON.stringify(termOf(o))}`);
  // getchar on the UART: Enter (CR) comes back as '\\n'; STATUS shows RXAV only while a byte waits
  const gc = `#include "uart.h"
int main(void) {
  unsigned int before = UART_STATUS;
  int c = getchar();
  printf("%x %d %x\\n", before, c, UART_STATUS & UART_RXAV);
  uart_flush();
  return c;
}
`;
  resetInboxForTests();
  const g = new Machine(rv32iUartConsole(), await compile(root, [{ name: 'main.c', text: gc }]));
  g.run(200);
  inboxType('rv_terminal', [13]);
  toEnd(g);
  check(JSON.stringify(g.halt()) === '{"cause":"exit","code":10}' && termOf(g) === '2 10 0', `getchar: ${JSON.stringify(g.halt())} ${JSON.stringify(termOf(g))}`);
}

function toEnd(m: Machine, max = 200_000): Machine {
  m.until(() => m.halt() !== null, max, 100);
  return m;
}

// ---------------------------------------------------------------------------------------------------------------
// VGA text

/** The text screen as it shows: rows of characters, and the cell words */
function vgaScreen(m: Machine): { rows: string[]; words: number[][] } {
  const c = m.part('rv_vga_text');
  const l = textLayout(getTextConfig(c));
  const regs = textRegsOf(c);
  const words = Array.from({ length: l.rows }, (_, y) => Array.from({ length: l.cols }, (_, x) => cellOf(c.state.memPages, shownCell(l, regs, y, x))));
  return { rows: words.map((r) => r.map((w) => String.fromCharCode(w & 255)).join('')), words };
}

/** Pixels of the monitor that differ from the controller's own pixel, over the screen rows `rows` (8 pixels each) */
function monitorDiff(m: Machine, rows: readonly number[]): number {
  const comps = m.sync();
  const txt = comps.find((c) => c.id === 'rv_vga_text')!;
  const mon = comps.find((c) => c.id === 'rv_vga_monitor')!;
  const run = (mon.state.part as { run?: MonRun }).run;
  const w = monWindow(run);
  if (!run || !w) return -1;
  const l = textLayout(getTextConfig(txt));
  const regs = textRegsOf(txt);
  const read = (i: number) => cellOf(txt.state.memPages, i);
  const at4 = (rgb: number) => (((rgb >> 20) & 15) * 17 * 65536 + ((rgb >> 12) & 15) * 17 * 256 + ((rgb >> 4) & 15) * 17) >>> 0;
  let bad = 0;
  for (const row of rows)
    for (let y = row * 8; y < row * 8 + 8; y++)
      for (let x = 0; x < 160; x++) {
        const i = (w.y + y) * run.lockL + w.x + x;
        const got = (mon.state.videoPages?.[Math.floor(i / VIDEO_PAGE_SIZE)]?.[i % VIDEO_PAGE_SIZE] ?? 0) & 0xffffff;
        if (got !== at4(textPixel(l, regs, read, x, y))) bad++;
      }
  return bad;
}

const vgaPrint = (m: Machine) => {
  const c = m.part('rv_vga_text');
  return fnv(JSON.stringify([vgaScreen(m).words, textRegsOf(c), m.out()]));
};

export async function periphVga(ctx: PeriphContext): Promise<void> {
  const { root, check, notes, timed } = ctx;
  sampleChecks(ctx, 'vgaText', 'rv32i_vga_text', 'samples.loadedVgaText');
  check(RV32I_VGA_TEXT.slot === 4 && RV32I_VGA_TEXT.regSlot === 7, 'vga: the slots');
  const elf = await compile(root, filesOf('vgaText'), ['LDS_TEST']);
  const m = new Machine(rv32iVgaTextConsole(), elf);
  // six frames: the monitor locks on after stable ones and then draws a whole frame
  timed(m, () => m.run(6 * 26_400 + 2_000));
  const s = vgaScreen(m);
  const want = ['  RV32I  VGA TEXT   ', ' Counter            ', ' Switches 00000000  ', ' Menu', ' >Count up', '  Count down', '  Stop', '  Zero', '  Colours', 'UP/DOWN choose, A ok'];
  const got = [s.rows[0], s.rows[2].slice(0, 10) + ' '.repeat(10), s.rows[3], s.rows[5].trimEnd(), s.rows[7].trimEnd(), s.rows[8].trimEnd(), s.rows[9].trimEnd(), s.rows[10].trimEnd(), s.rows[11].trimEnd(), s.rows[14]];
  check(JSON.stringify(got) === JSON.stringify(want), `vga: the screen\n${s.rows.join('\n')}`);
  check(s.words[0][2] === 0xb052 && s.words[7][1] === 0xe13e && s.words[8][2] === 0x1f43, `vga: the colours ${s.words[0][2].toString(16)} ${s.words[7][1].toString(16)} ${s.words[8][2].toString(16)}`);
  check(s.words[13].slice(2, 18).every((w, c) => w === (0x7f | (c << 8) | (1 << 12))), 'vga: the colour row');
  const counter = () => Number(vgaScreen(m).rows[2].slice(10, 16));
  const c0 = counter();
  check(c0 >= m.cycles / 2000 - 4 && c0 <= m.cycles / 2000 && [c0, c0 - 1].map((n) => parseInt(String(n), 16)).includes(m.out()), `vga: the counter ${c0} (OUT ${hex(m.out())}) after ${m.cycles} cycles at 2000 a step`);
  check(m.engineRuns === 0, 'vga: runs on the engine');
  // the monitor shows the controller's pixels (the title and the menu, which did not change for frames)
  check(monitorDiff(m, [0, 1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) === 0, `vga: the monitor differs at ${monitorDiff(m, [0, 1, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])} pixels`);

  // DOWN twice, then A on "Stop": the counter stops; the switches show in binary
  const press = (id: string) => {
    m.button(id, true);
    m.run(2000);
    m.button(id, false);
    m.run(2000);
  };
  press('rv_btn_down');
  press('rv_btn_down');
  const menu = vgaScreen(m);
  check(menu.rows[9].startsWith(' >Stop') && menu.rows[7].startsWith('  Count up') && menu.words[9][2] === 0xe153, `vga: the menu after DOWN DOWN\n${menu.rows.slice(7, 12).join('\n')}`);
  press('rv_btn_a');
  const stopped = counter();
  m.run(10_000);
  check(counter() === stopped, `vga: Stop did not stop the counter (${stopped} -> ${counter()})`);
  press('rv_btn_up');
  press('rv_btn_a');
  m.run(10_000);
  check(counter() < stopped || (stopped < 6 && counter() > 999990), `vga: Count down: ${stopped} -> ${counter()}`);
  m.set((c) => c.id === 'rv_switches', { inputValue: 0xa5 });
  m.run(3000);
  check(vgaScreen(m).rows[3] === ' Switches 10100101  ', `vga: switches ${JSON.stringify(vgaScreen(m).rows[3])}`);
  notes.push(`sample: counter ${c0} after ${6 * 26_400 + 2_000} cycles`);

  // the engine keeps the kernel's state
  const prints = (kernel: boolean) => {
    const x = new Machine(rv32iVgaTextConsole(), elf, kernel);
    const p: string[] = [];
    for (let i = 0; i < 12; i++) {
      x.run(1000);
      if (i === 4) x.button('rv_btn_down', true);
      if (i === 6) x.button('rv_btn_down', false);
      p.push(vgaPrint(x));
    }
    return p;
  };
  const k = prints(true);
  const e = prints(false);
  const bad = k.findIndex((p, i) => p !== e[i]);
  check(bad < 0, `vga: the engine differs from the kernel at check ${bad}: ${e[bad]} want ${k[bad]}`);

  // vga_text.h's helpers
  const text = `#include "vga_text.h"
int main(void) {
  vga_clear(VGA_WHITE, VGA_BLUE);
  vga_put(0, 0, 'A', VGA_YELLOW, VGA_RED);
  vga_print_uint(0, 1, 12345, 7, VGA_WHITE, VGA_BLUE);
  vga_print_uint(0, 2, 0, 1, VGA_WHITE, VGA_BLUE);
  vga_scroll(VGA_WHITE, VGA_BLACK);
  unsigned int x = vga_print(18, 14, "xyz", VGA_GREEN, VGA_BLACK);
  vga_put(5, 5, 'B', VGA_YELLOW, VGA_RED);
  vga_cursor(3, 4);
  vga_cursor_style(VGA_CURSOR_SHOWN | VGA_CURSOR_BLOCK);
  return (int)x;
}
`;
  const h = toEnd(new Machine(rv32iVgaTextConsole(), await compile(root, [{ name: 'main.c', text }])));
  const hc = h.part('rv_vga_text');
  const regs = textRegsOf(hc);
  const cell = (i: number) => cellOf(hc.state.memPages, i);
  const rows = vgaScreen(h).rows;
  check(JSON.stringify(h.halt()) === '{"cause":"exit","code":21}', `vga_text.h: ended ${JSON.stringify(h.halt())}`);
  // one scroll: START on a row; the old row 1 is the top row now; the new bottom row (the old top) cleared; "xyz" goes
  // on from the bottom right corner to the top left
  check(regs.start === 20 && regs.cursor === 20 + 4 * 20 + 3 && regs.style === 5, `vga_text.h: registers ${JSON.stringify(regs)}`);
  check(rows[0] === 'z 12345' + ' '.repeat(13) && rows[1] === '0' + ' '.repeat(19) && rows[14] === ' '.repeat(18) + 'xy' && rows[5].slice(5, 6) === 'B', `vga_text.h: the screen\n${rows.join('\n')}`);
  check(cell(0) === 0x0f20 && cell(18) === 0x0278 && cell(20) === 0x027a && cell(21) === 0x1f20 && cell(125) === 0x4e42, `vga_text.h: cells ${[0, 18, 20, 21, 125].map((i) => hex(cell(i))).join(' ')}`);
  check(TEXT_PALETTE.length === 16, 'vga: the palette');
}

// ---------------------------------------------------------------------------------------------------------------
// Tile and sprite

const tsOf = (m: Machine): TsRun => tsRunOf(m.part('rv_tilesprite')) ?? TS_POWER_ON;

/** Runs until the chip has counted `n` more frames */
function frames(m: Machine, n: number): void {
  const want = (tsOf(m).frame + n) & 0xffff;
  const clocks = tsFrameClocks(RV32I_TILESPRITE.timing);
  m.until(() => tsOf(m).frame === want, n * clocks + 1000, 5);
  // the program's work for the new frame (it starts when FRAME changes and takes about 100 cycles)
  m.run(150);
}

const sprite0 = (r: TsRun) => [0, 1, 2, 3].map((k) => tsWord(r.mem, 0x100 + k));

export async function periphTiles(ctx: PeriphContext): Promise<void> {
  const { root, check, notes, timed } = ctx;
  sampleChecks(ctx, 'tileSprite', 'rv32i_tilesprite', 'samples.loadedTileSprite');
  const elf = await compile(root, filesOf('tileSprite'));
  const m = new Machine(rv32iTileSpriteConsole(), elf);
  check(getTsConfig(m.part('rv_tilesprite')).timing === RV32I_TILESPRITE.timing, 'tiles: the chip timing');
  // the set-up (palettes, tiles, map, sprite table) takes many frames; the main loop starts with the plane in place
  timed(m, () => {
    check(m.until(() => tsOf(m).mem !== undefined && sprite0(tsOf(m))[3] === 0x80, 400_000, 200), 'tiles: the set-up ends');
    frames(m, 3);
  });
  let r = tsOf(m);
  check(r.mem !== undefined && tsWord(r.mem, 0x80) === 0x5af && tsWord(r.mem, 0x83) === 0x2a2 && tsWord(r.mem, 0x81 + 0x40) === 0xd22, 'tiles: the palettes');
  check(tsWord(r.mem, 0x1000 + 16) === 0x3333 && tsWord(r.mem, 0x1000 + 5 * 16 + 6) === 0x1122, 'tiles: the patterns');
  check(tsWord(r.mem, 0x400 + 32 * 24) === 1 && tsWord(r.mem, 0x400 + 32 * 25) === 2 && tsWord(r.mem, 0x400 + 32 * 22 + 3) === 1 && tsWord(r.mem, 0x400 + 32 * 31 + 31) === 2, 'tiles: the hills');
  check(tsWord(r.mem, 0x400 + 32 * 4 + 3) === 3 && tsWord(r.mem, 0x400 + 32 * 4 + 4) === 4 && tsWord(r.mem, 0x400 + 32 * 10) === 0, 'tiles: the clouds');
  check(JSON.stringify(sprite0(r)) === JSON.stringify([40, 100, 5, 0x80]) && tsWord(r.mem, 0x104 + 3) === 0, `tiles: sprite 0 ${JSON.stringify(sprite0(r))}`);
  const sx0 = r.sx;
  frames(m, 2);
  r = tsOf(m);
  check(r.sx === ((sx0 + 2) & 255) && r.sy === 0 && m.out() === r.frame, `tiles: the scroll ${sx0} -> ${r.sx}, OUT ${hex(m.out())} frame ${r.frame}`);
  check(m.engineRuns === 0, 'tiles: runs on the engine');

  // the joystick right: one pixel a frame; with A: three; the LEFT button flips the plane
  m.joystick(14, 0);
  frames(m, 4);
  const x1 = sprite0(tsOf(m))[0];
  frames(m, 4);
  const x2 = sprite0(tsOf(m))[0];
  m.button('rv_btn_a', true);
  frames(m, 4);
  const x3 = sprite0(tsOf(m))[0];
  m.button('rv_btn_a', false);
  m.joystick(0, 0);
  m.button('rv_btn_left', true);
  m.button('rv_btn_down', true);
  frames(m, 3);
  m.button('rv_btn_left', false);
  m.button('rv_btn_down', false);
  frames(m, 2);
  r = tsOf(m);
  const [x4, y4, , attr4] = sprite0(r);
  check(x2 - x1 === 4 && x3 - x2 === 12 && x4 === x3 - 3 && y4 === 103 && attr4 === 0x84, `tiles: the plane moved ${x1} ${x2} ${x3} ${x4},${y4} attr ${hex(attr4)}`);
  // the picture: the plane where its sprite is (flipped: its nose at the left), the sky and the land around it
  const f = r.front!;
  const pic = tsRender(f, 240, 8);
  const px = (x: number, y: number) => pic[y * 256 + x] >>> 0;
  const fx = sprite0({ ...r, mem: f.mem } as TsRun)[0];
  const fy = sprite0({ ...r, mem: f.mem } as TsRun)[1];
  check(px(fx + 7, fy + 3) === tsRgb(0xd22) && px(fx + 1, fy + 3) === tsRgb(0xfff) && px(fx, fy + 3) === tsRgb(0x222), `tiles: the plane at ${fx},${fy}: ${px(fx + 7, fy + 3).toString(16)} ${px(fx + 1, fy + 3).toString(16)} ${px(fx, fy + 3).toString(16)}`);
  check(px(128, 4) === tsRgb(0x5af) && px((256 - f.sx) & 255, 24 * 8) === tsRgb(0x2a2), `tiles: sky ${px(128, 4).toString(16)} grass ${px((256 - f.sx) & 255, 192).toString(16)}`);
  notes.push(`sample ${m.cycles} cycles for ${r.frame} frames`);

  // the engine keeps the kernel's state (over the set-up and two frames)
  const prints = (kernel: boolean) => {
    const x = new Machine(rv32iTileSpriteConsole(), elf, kernel);
    const p: string[] = [];
    for (let i = 0; i < 16; i++) {
      x.run(1000);
      if (i === 12) x.joystick(14, 14);
      const t = tsOf(x);
      p.push(fnv(JSON.stringify([t.ctrl, t.sx, t.sy, t.vaddr, t.line, t.frame, t.flags, t.mem, t.front?.sx, x.out()])));
    }
    return p;
  };
  const k = prints(true);
  const e = prints(false);
  const bad = k.findIndex((p, i) => p !== e[i]);
  check(bad < 0, `tiles: the engine differs from the kernel at check ${bad}: ${e[bad]} want ${k[bad]}`);

  // tilesprite.h's helpers; every check a bit of the exit code (0 when all hold)
  const text = `#include "tilesprite.h"
static const unsigned short w3[3] = {0x111, 0x222, 0x333};
int main(void) {
  unsigned int bad = 0;
  if (TS_ID != 0x5453u) bad |= 1;
  ts_poke(0x1234, 0xbeef);
  if (ts_peek(0x1234) != 0xbeef) bad |= 2;
  ts_write(TS_PALETTE_ADDR(1, 2), w3, 3);
  if (ts_peek(TS_PALETTE_ADDR(1, 4)) != 0x333) bad |= 4;
  ts_fill(TS_MAP_ADDR(30, 31), TS_ENTRY(7, 2) | TS_MAP_FLIP_V, 2);
  if (ts_peek(TS_MAP_ADDR(31, 31)) != 0xA07) bad |= 8;
  ts_sprite(63, -5, 300, 9, TS_ATTR_SHOW | TS_ATTR_TALL);
  ts_sprite_move(62, 7, -1);
  ts_scroll(300, 17);
  unsigned int f = ts_frame();
  if (ts_wait_frame() != ((f + 1) & 0xffffu)) bad |= 16;
  ts_wait_vblank();
  // the blank is 24 lines; at the preset's timing (a line a clock) the beam may wrap to line 0 before LINE is read
  unsigned int line = TS_LINE;
  if (line < 240 && line > 8) bad |= 32;
  if (EXP_REG(TS_SLOT, 0x10) != 0) bad |= 64;
  ts_color(7, 15, TS_RGB(1, 2, 3));
  return (int)bad;
}
`;
  const h = toEnd(new Machine(rv32iTileSpriteConsole(), await compile(root, [{ name: 'main.c', text }])), 60_000);
  const hr = tsOf(h);
  check(JSON.stringify(h.halt()) === '{"cause":"exit","code":0}', `tilesprite.h: ended ${JSON.stringify(h.halt())}`);
  const sp = (n: number) => [0, 1, 2, 3].map((k) => tsWord(hr.mem, 0x100 + 4 * n + k));
  check(JSON.stringify(sp(63)) === JSON.stringify([0xfffb, 300, 9, 0xa0]) && JSON.stringify(sp(62)) === JSON.stringify([7, 0xffff, 0, 0]), `tilesprite.h: sprites ${JSON.stringify(sp(63))} ${JSON.stringify(sp(62))}`);
  check(hr.sx === 44 && hr.sy === 17 && tsWord(hr.mem, 0x80 + 16 * 7 + 15) === 0x123 && tsWord(hr.mem, 0x1234) === 0xbeef, `tilesprite.h: scroll ${hr.sx},${hr.sy} colour ${hex(tsWord(hr.mem, 0xff))}`);
  check(TS_ID === 0x5453, 'tiles: ID');
}

// ---------------------------------------------------------------------------------------------------------------
// The programs the presets open with

const IMAGE_SAMPLES = ['serial', 'vgaText', 'tileSprite', 'allChips'] as const;
const PRESET_OF: Record<(typeof IMAGE_SAMPLES)[number], [string, () => Rv32iTemplate]> = {
  serial: ['rv32i_uart', rv32iUartConsole],
  vgaText: ['rv32i_vga_text', rv32iVgaTextConsole],
  tileSprite: ['rv32i_tilesprite', rv32iTileSpriteConsole],
  allChips: ['rv32i_all_chips', rv32iAllChipsConsole],
};

export async function periphImages({ root, check, notes }: PeriphContext): Promise<void> {
  const images: Record<string, PeriphImage> = {};
  for (const id of IMAGE_SAMPLES) {
    const loaded = rv32iImageFromElf(await compile(root, filesOf(id)));
    check(loaded.ok, `periphImages: ${id} does not load`);
    if (!loaded.ok) return;
    images[id] = { rom: loaded.image.rom, ram: loaded.image.ram, symbols: loaded.image.symbols ?? [] };
  }
  const text = IMAGE_SAMPLES.map((id) => `${JSON.stringify(id)}: ${JSON.stringify(images[id])}`).join(',\n  ');
  const file = join(root, 'src/presets/rv32i/periphImages.ts');
  const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const head = source.slice(0, source.indexOf('export const PERIPH_IMAGES'));
  const fresh = `${head}export const PERIPH_IMAGES: Readonly<Record<string, PeriphImage>> = {\n  ${text},\n};\n`;
  if (process.env.PERIPH_IMAGES_UPDATE) {
    writeFileSync(file, fresh);
    notes.push('periphImages: file written');
    return;
  }
  check(source === fresh, 'periphImages: src/presets/rv32i/periphImages.ts is not the samples compiled now (run with PERIPH_IMAGES_UPDATE=1)');
  // each preset runs its sample from its own ROM: the registered preset is the circuit with the image
  for (const id of IMAGE_SAMPLES) {
    const [presetId, make] = PRESET_OF[id];
    const p = CIRCUIT_PRESETS.find((x) => x.id === presetId)!;
    const rom = (cs: readonly C[]) => cs.find((c) => c.id === 'rv_imem')?.state.memPages;
    check(JSON.stringify(rom(p.components)) === JSON.stringify(PERIPH_IMAGES[id].rom), `periphImages: preset ${presetId} does not hold ${id}`);
    const m = new Machine(withProgramImage(make(), PERIPH_IMAGES[id]), null);
    m.run(30_000);
    const shows =
      id === 'serial'
        ? termOf(m).startsWith('Hello from RV32I')
        : id === 'vgaText'
          ? vgaScreen(m).rows[0] === '  RV32I  VGA TEXT   '
          : id === 'tileSprite'
            ? tsWord(tsOf(m).mem, 0x80) === 0x5af
            : termOf(m).startsWith(ALL_CHIPS_HELLO) && vgaScreen(m).rows[0] === ALL_CHIPS_TITLE;
    check(shows, `periphImages: preset ${presetId} does not start its sample on its own`);
  }
  notes.push(`periphImages: ${IMAGE_SAMPLES.map((id) => Object.values(images[id].rom).reduce((n, p) => n + p.length, 0)).join('/')} ROM cells, each preset starts its sample`);
  check(RV32I_UART.slot === 0, 'uart: the slot');
}

// ---------------------------------------------------------------------------------------------------------------
// All three chips on the game console

const ALL_CHIPS_HELLO = 'Hello from RV32I: the UART, VGA text\nand tile & sprite on one console.\nType here: it shows on the VGA screen.';
const ALL_CHIPS_TITLE = '  RV32I  ALL CHIPS  ';

export async function periphAllChips(ctx: PeriphContext): Promise<void> {
  const { root, check, notes, timed } = ctx;
  sampleChecks(ctx, 'allChips', 'rv32i_all_chips', 'samples.loadedAllChips');
  const elf = await compile(root, filesOf('allChips'));
  resetInboxForTests();
  const m = new Machine(rv32iAllChipsConsole(), elf);
  // the set-up of the three chips, then the main loop with the ball shown
  timed(m, () => {
    check(m.until(() => termOf(m).startsWith(ALL_CHIPS_HELLO) && tsOf(m).mem !== undefined && sprite0(tsOf(m))[3] === 0x80, 200_000, 200), `all chips: the set-up ends: ${JSON.stringify(termOf(m))}`);
    frames(m, 2);
  });
  const vga = vgaScreen(m);
  check(vga.rows[0] === ALL_CHIPS_TITLE && vga.rows[4].startsWith(' Typed on the UART:'), `all chips: the VGA screen ${JSON.stringify(vga.rows.slice(0, 5))}`);
  let r = tsOf(m);
  check(tsWord(r.mem, 0x81) === 0x236 && tsWord(r.mem, 0x81 + 0x40) === 0xfc2 && tsWord(r.mem, 0x400) === 1 && tsWord(r.mem, 0x400 + 32 * 32 - 1) === 1, 'all chips: the palettes and the floor');
  const [bx0, by0] = sprite0(r);
  frames(m, 16);
  r = tsOf(m);
  const [bx1, by1] = sprite0(r);
  check(bx1 !== bx0 && by1 !== by0 && (bx1 - bx0) % 2 === 0, `all chips: the ball ${bx0},${by0} -> ${bx1},${by1}`);
  check(/^ Frame +\d+/.test(vgaScreen(m).rows[2]) && m.out() > 0, `all chips: the frame count ${JSON.stringify(vgaScreen(m).rows[2])} OUT ${hex(m.out())}`);

  // typing on the Terminal: echoed there and put on the VGA screen
  const before = termOf(m);
  inboxType('rv_terminal', bytesOf('hi\r'));
  m.until(() => termOf(m).length > before.length + 2, 100_000, 200);
  m.run(2000);
  check(termOf(m) === `${before}\nhi`, `all chips: the Terminal after typing ${JSON.stringify(termOf(m).slice(before.length))}`);
  check(vgaScreen(m).rows[6].startsWith(' hi '), `all chips: the VGA row ${JSON.stringify(vgaScreen(m).rows[6])}`);
  check(m.engineRuns === 0, 'all chips: runs on the engine');
  check(m.tty() === '', `all chips: the TTY got ${JSON.stringify(m.tty())}`);
  notes.push(`sample ${m.cycles} cycles, ball ${bx0},${by0} -> ${bx1},${by1}`);

  // the engine keeps the kernel's state with all three chips (over the set-up and some frames)
  const prints = (kernel: boolean) => {
    resetInboxForTests();
    const x = new Machine(rv32iAllChipsConsole(), elf, kernel);
    const p: string[] = [];
    for (let i = 0; i < 12; i++) {
      x.run(1000);
      const t = tsOf(x);
      p.push(fnv(JSON.stringify([t.sx, t.vaddr, t.frame, t.mem, vgaScreen(x).words, termOf(x), x.out()])));
    }
    return p;
  };
  const k = prints(true);
  const e = prints(false);
  const bad = k.findIndex((p, i) => p !== e[i]);
  check(bad < 0, `all chips: the engine differs from the kernel at check ${bad}: ${e[bad]} want ${k[bad]}`);
}
