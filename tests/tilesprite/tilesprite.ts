// Unit tests of the tile and sprite graphics processor (src/parts/tileSprite): exact pixels of known tiles and
// sprites, flips, priority, palettes, scroll wrap, the sprite-per-line limit and its overflow flag, the hit and
// collision flags, the bus (registers, VDATA auto-increment, status reads, reset), and the example circuit on the
// engine and the kernel alike.
//
// Bundled and run by run.mjs (npm run test:tilesprite). Not part of the app build.
import '../fast-diff/det';
import {
  TS_ATTR_BEHIND,
  TS_ATTR_FLIP_H,
  TS_ATTR_FLIP_V,
  TS_ATTR_SHOW,
  TS_ATTR_TALL,
  TS_CTRL_BG,
  TS_CTRL_INC32,
  TS_CTRL_RESET,
  TS_CTRL_SPRITES,
  TS_ID,
  TS_LINES,
  TS_MAP_BASE,
  TS_MAP_FLIP_H,
  TS_MAP_FLIP_V,
  TS_PALETTE_BASE,
  TS_PATTERN_BASE,
  TS_REG,
  TS_SPRITE_BASE,
  TS_STATUS_COLLIDE,
  TS_STATUS_HIT,
  TS_STATUS_OVERFLOW,
  TS_STATUS_VBLANK,
  configureTs,
  getTsConfig,
  tsFrameClocks,
  tsRead,
  tsRunOf,
  tsStep,
  tsVblankPin,
  tsWord,
  tsWriteWord,
  type TsFrame,
  type TsMemory,
  type TsRun,
} from '../../src/parts/tileSprite/model';
import { tsCompose, tsRender, tsRgb } from '../../src/parts/tileSprite/render';
import { TS_DEMO_BLOCK, TS_DEMO_FRAMES, tsDemoFrame, tsDemoMemory, tsDemoProgram } from '../../src/parts/tileSprite/demo';
import { setKernelRuns, simulateCircuit, tickClocks } from '../../src/utils/circuitEngine';
import { createComponentInstance } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { kernelSimulate } from '../../src/kernel/engine';
import type { CircuitComponentInstance } from '../../src/types/circuit';
import { videoPixel } from '../../src/parts/rgbVideo/model';
import { TSR_SIZE, TSR_SPRITE0_Y, TSR_SPRITE1_START, tsRefChipMemory } from '../../src/presets/tileSpriteRef/content';

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${name}${detail ? `: ${detail}` : ''}`);
  }
}

// ---- A frame built word by word

const RED = 0xf00;
const GREEN = 0x0f0;
const BLUE = 0x00f;
const SKY = 0x08c;

function memOf(words: [number, number][]): TsMemory {
  let m: TsMemory = {};
  for (const [a, v] of words) m = tsWriteWord(m, a, v);
  return m;
}
/** Pattern words of a tile from 8 rows of 8 hex digits */
const tileWords = (n: number, rows: string[]): [number, number][] =>
  rows.flatMap((r, y) => [
    [TS_PATTERN_BASE + n * 16 + y * 2, parseInt(r.slice(0, 4), 16)] as [number, number],
    [TS_PATTERN_BASE + n * 16 + y * 2 + 1, parseInt(r.slice(4, 8), 16)] as [number, number],
  ]);
const sprite = (n: number, x: number, y: number, tile: number, attr: number): [number, number][] =>
  [x, y, tile, attr].map((v, i) => [TS_SPRITE_BASE + 4 * n + i, v & 0xffff] as [number, number]);

// Tile 1: an "L" in colour 1 with a colour-2 dot, everything else transparent
const L_TILE = ['10000000', '10000000', '10000000', '10000200', '10000000', '10000000', '11111111', '00000000'];
const lPixel = (col: number, row: number) => parseInt(L_TILE[row][col], 16);
// Tile 2: solid colour 3; tile 3: a single colour-1 pixel at (0, 0)
const SOLID = Array<string>(8).fill('33333333');
const DOT = ['10000000', ...Array<string>(7).fill('00000000')];
const BASE: [number, number][] = [
  [TS_PALETTE_BASE, SKY],
  [TS_PALETTE_BASE + 1, RED], // background palette 0
  [TS_PALETTE_BASE + 2, GREEN],
  [TS_PALETTE_BASE + 3, BLUE],
  [TS_PALETTE_BASE + 16 + 1, 0x111], // background palette 1
  [TS_PALETTE_BASE + 64 + 1, 0xff0], // sprite palette 0
  [TS_PALETTE_BASE + 64 + 2, 0x0ff],
  [TS_PALETTE_BASE + 64 + 3, 0xf0f],
  [TS_PALETTE_BASE + 64 + 16 + 3, 0x888], // sprite palette 1
  [TS_PALETTE_BASE + 64 + 48 + 1, 0x123], // sprite palette 3
  ...tileWords(1, L_TILE),
  ...tileWords(2, SOLID),
  ...tileWords(3, DOT),
];
const frame = (words: [number, number][], patch: Partial<TsFrame> = {}): TsFrame => ({
  ctrl: TS_CTRL_BG | TS_CTRL_SPRITES,
  sx: 0,
  sy: 0,
  mem: memOf([...BASE, ...words]),
  ...patch,
});
const px = (p: Int32Array, x: number, y: number) => p[y * 256 + x];

{
  // Pattern RAM layout: a hex digit a pixel, the left pixel in bits 15:12
  check('pattern row word', tsWord(memOf(tileWords(1, L_TILE)), TS_PATTERN_BASE + 16 + 3 * 2 + 1) === 0x0200);
  check('rgb444 to rgb888', tsRgb(0xf80) === 0xff8800 && tsRgb(0x123) === 0x112233);

  // A map entry at column 2, row 1: tile 1 in palette 0 at pixels (16..23, 8..15)
  const p = tsRender(frame([[TS_MAP_BASE + 32 + 2, 1]]), 240, 8);
  let ok = true;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const c = lPixel(x, y);
      const want = c === 0 ? tsRgb(SKY) : tsRgb([0, RED, GREEN, BLUE][c]);
      if (px(p, 16 + x, 8 + y) !== want) ok = false;
    }
  check('tile pixels exact', ok);
  check('backdrop elsewhere', px(p, 0, 0) === tsRgb(SKY) && px(p, 255, 239) === tsRgb(SKY));
  const lit = [...p].filter((v) => v !== tsRgb(SKY)).length;
  check('tile pixel count', lit === 15, String(lit));

  // Palette bits of the map entry: palette 1 colour 1
  const p1 = tsRender(frame([[TS_MAP_BASE, 1 | (1 << 8)]]), 240, 8);
  check('map palette', px(p1, 0, 0) === tsRgb(0x111) && px(p1, 1, 1) === tsRgb(SKY));

  // Flips: H mirrors the columns, V the rows
  const ph = tsRender(frame([[TS_MAP_BASE, 1 | TS_MAP_FLIP_H]]), 240, 8);
  const pv = tsRender(frame([[TS_MAP_BASE, 1 | TS_MAP_FLIP_V]]), 240, 8);
  const pb = tsRender(frame([[TS_MAP_BASE, 1 | TS_MAP_FLIP_H | TS_MAP_FLIP_V]]), 240, 8);
  let fh = true;
  let fv = true;
  let fb = true;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const col = (c: number) => (c === 0 ? tsRgb(SKY) : tsRgb([0, RED, GREEN, BLUE][c]));
      if (px(ph, x, y) !== col(lPixel(7 - x, y))) fh = false;
      if (px(pv, x, y) !== col(lPixel(x, 7 - y))) fv = false;
      if (px(pb, x, y) !== col(lPixel(7 - x, 7 - y))) fb = false;
    }
  check('map flip H', fh);
  check('map flip V', fv);
  check('map flip H+V', fb);

  // Scroll wraps: the tile at map column 0 seen at x = 6 with SCROLL_X = 250; rows wrap too
  const ps = tsRender(frame([[TS_MAP_BASE, 2]], { sx: 250, sy: 252 }), 240, 8);
  check('scroll wrap X and Y', px(ps, 6, 4) === tsRgb(BLUE) && px(ps, 13, 11) === tsRgb(BLUE) && px(ps, 5, 4) === tsRgb(SKY) && px(ps, 6, 3) === tsRgb(SKY) && px(ps, 14, 4) === tsRgb(SKY) && px(ps, 6, 12) === tsRgb(SKY));
  const ps2 = tsRender(frame([[TS_MAP_BASE + 31, 2]], { sx: 8 }), 240, 8);
  check('scroll: the last column at the right edge', px(ps2, 240, 0) === tsRgb(BLUE) && px(ps2, 247, 7) === tsRgb(BLUE) && px(ps2, 239, 0) === tsRgb(SKY));

  // Background off: backdrop only
  const off = tsRender(frame([[TS_MAP_BASE, 2]], { ctrl: TS_CTRL_SPRITES }), 240, 8);
  check('background off', [...off].every((v) => v === tsRgb(SKY)));
}

// ---- Sprites

{
  const S = TS_ATTR_SHOW;
  // Sprite 0 at (100, 50): tile 1 in sprite palette 0
  const p = tsRender(frame(sprite(0, 100, 50, 1, S)), 240, 8);
  let ok = true;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const c = lPixel(x, y);
      if (px(p, 100 + x, 50 + y) !== (c ? tsRgb([0, 0xff0, 0x0ff, 0xf0f][c]) : tsRgb(SKY))) ok = false;
    }
  check('sprite pixels exact', ok);
  check('hidden sprite', tsRender(frame(sprite(0, 100, 50, 1, 0)), 240, 8).every((v) => v === tsRgb(SKY)));
  // Sprite palette 3 (ATTR bits 1:0)
  check('sprite palette 3 colour 1', px(tsRender(frame(sprite(0, 10, 10, 3, S | 3)), 240, 8), 10, 10) === tsRgb(0x123));
  // Flips
  const fh = tsRender(frame(sprite(0, 0, 0, 3, S | TS_ATTR_FLIP_H)), 240, 8);
  const fv = tsRender(frame(sprite(0, 0, 0, 3, S | TS_ATTR_FLIP_V)), 240, 8);
  check('sprite flip H', px(fh, 7, 0) === tsRgb(0xff0) && px(fh, 0, 0) === tsRgb(SKY));
  check('sprite flip V', px(fv, 0, 7) === tsRgb(0xff0) && px(fv, 0, 0) === tsRgb(SKY));
  // 8 x 16: tile and tile + 1 below it; flip V swaps them
  const tall = tsRender(frame([...sprite(0, 0, 0, 2, S | TS_ATTR_TALL)]), 240, 8);
  check('tall sprite: top tile', px(tall, 3, 3) === tsRgb(0xf0f));
  check('tall sprite: bottom tile (tile + 1)', px(tall, 0, 8) === tsRgb(0xff0) && px(tall, 1, 8) === tsRgb(SKY));
  const tallV = tsRender(frame([...sprite(0, 0, 0, 2, S | TS_ATTR_TALL | TS_ATTR_FLIP_V)]), 240, 8);
  check('tall sprite flipped V', px(tallV, 0, 7) === tsRgb(0xff0) && px(tallV, 1, 7) === tsRgb(SKY) && px(tallV, 3, 3) === tsRgb(SKY) && px(tallV, 3, 12) === tsRgb(0xf0f));
  // Off the left and top edges (negative X / Y)
  const edge = tsRender(frame(sprite(0, -7, -7, 2, S)), 240, 8);
  check('sprite clipped at the top-left', px(edge, 0, 0) === tsRgb(0xf0f) && px(edge, 1, 0) === tsRgb(SKY) && px(edge, 0, 1) === tsRgb(SKY));

  // Priority: a sprite in front of the background, behind it only where the background is opaque
  const bg: [number, number][] = [[TS_MAP_BASE, 1]]; // L tile at (0..7, 0..7)
  const front = tsRender(frame([...bg, ...sprite(0, 0, 0, 2, S)]), 240, 8);
  const back = tsRender(frame([...bg, ...sprite(0, 0, 0, 2, S | TS_ATTR_BEHIND)]), 240, 8);
  check('sprite in front', px(front, 0, 0) === tsRgb(0xf0f) && px(front, 3, 3) === tsRgb(0xf0f));
  check('sprite behind: opaque background wins', px(back, 0, 0) === tsRgb(RED) && px(back, 5, 3) === tsRgb(GREEN));
  check('sprite behind: shows through transparent background', px(back, 3, 3) === tsRgb(0xf0f));
  // Sprite against sprite: the lower number wins, even when it is behind the background (its pixel is taken)
  const two = tsRender(frame([...sprite(0, 0, 0, 2, S), ...sprite(1, 4, 0, 2, S | 1)]), 240, 8);
  check('lower sprite number in front', px(two, 5, 0) === tsRgb(0xf0f) && px(two, 9, 0) === tsRgb(0x888));
  const quirk = tsRender(frame([...bg, ...sprite(0, 0, 0, 2, S | TS_ATTR_BEHIND), ...sprite(1, 0, 0, 2, S | 1)]), 240, 8);
  check('behind sprite 0 masks sprite 1 over opaque background', px(quirk, 0, 0) === tsRgb(RED) && px(quirk, 3, 3) === tsRgb(0xf0f));
}

// ---- Per-line limit, overflow, hit and collision flags

{
  const S = TS_ATTR_SHOW;
  // Nine sprites on line 20, side by side: the ninth is dropped with the limit 8, OVERFLOW is set
  const nine = Array.from({ length: 9 }, (_, n) => sprite(n, n * 10, 20, 2, S)).flat();
  const f9 = frame(nine);
  const p8 = tsRender(f9, 240, 8);
  check('limit 8: eight drawn', px(p8, 70, 20) === tsRgb(0xf0f));
  check('limit 8: ninth dropped', px(p8, 80, 20) === tsRgb(SKY));
  check('limit 8: overflow', (tsCompose(f9, 240, 8) & TS_STATUS_OVERFLOW) !== 0);
  check('limit 16: ninth drawn, no overflow', px(tsRender(f9, 240, 16), 80, 20) === tsRgb(0xf0f) && (tsCompose(f9, 240, 16) & TS_STATUS_OVERFLOW) === 0);
  // Eight on a line: no overflow; the limit is per line (nine spread over two lines)
  check('eight: no overflow', (tsCompose(frame(nine.slice(0, 8 * 4)), 240, 8) & TS_STATUS_OVERFLOW) === 0);
  const spread = Array.from({ length: 9 }, (_, n) => sprite(n, n * 10, n < 5 ? 20 : 40, 2, S)).flat();
  check('nine on two lines: no overflow', (tsCompose(frame(spread), 240, 8) & TS_STATUS_OVERFLOW) === 0);
  // Below the visible lines nothing counts
  const low = Array.from({ length: 9 }, (_, n) => sprite(n, n * 10, 200, 2, S)).flat();
  check('overflow on line 200 of 240', (tsCompose(frame(low), 240, 8) & TS_STATUS_OVERFLOW) !== 0);
  check('no overflow off a 192-line screen', (tsCompose(frame(low), 192, 8) & TS_STATUS_OVERFLOW) === 0);
  check('sprites off: no overflow', (tsCompose(frame(nine, { ctrl: TS_CTRL_BG }), 240, 8) & TS_STATUS_OVERFLOW) === 0);

  // Sprite 0 hit: its opaque pixel over an opaque background pixel
  const bg: [number, number][] = [[TS_MAP_BASE + 32 * 4 + 4, 3]]; // a dot at (32, 32)
  check('hit', (tsCompose(frame([...bg, ...sprite(0, 32, 32, 3, S)]), 240, 8) & TS_STATUS_HIT) !== 0);
  check('hit also when behind', (tsCompose(frame([...bg, ...sprite(0, 32, 32, 3, S | TS_ATTR_BEHIND)]), 240, 8) & TS_STATUS_HIT) !== 0);
  check('no hit one pixel off', (tsCompose(frame([...bg, ...sprite(0, 33, 32, 3, S)]), 240, 8) & TS_STATUS_HIT) === 0);
  check('no hit by sprite 1', (tsCompose(frame([...bg, ...sprite(1, 32, 32, 3, S)]), 240, 8) & TS_STATUS_HIT) === 0);
  // Collision: two opaque sprite pixels on one screen pixel
  check('collide', (tsCompose(frame([...sprite(3, 50, 50, 3, S), ...sprite(9, 50, 50, 3, S)]), 240, 8) & TS_STATUS_COLLIDE) !== 0);
  check('no collide when only transparent pixels meet', (tsCompose(frame([...sprite(3, 50, 50, 3, S), ...sprite(9, 51, 50, 3, S)]), 240, 8) & TS_STATUS_COLLIDE) === 0);
  check('dropped sprites do not collide', (tsCompose(frame([...nine, ...sprite(9, 80, 20, 2, S)]), 240, 8) & TS_STATUS_COLLIDE) === 0);
}

// ---- The bus: registers, memory, VDATA, the beam, status reads, reset

function chip(patch: Parameters<typeof configureTs>[1] = {}): CircuitComponentInstance {
  return configureTs(createComponentInstance('tileSprite' as never, 0, 0, 'ts', 'ts'), patch);
}
/** One clock edge with a write (addr / data) or none */
function edge(c: CircuitComponentInstance, addr = -1, data = -1, rst = false): CircuitComponentInstance {
  const part = tsStep(c, rst, true, addr >= 0, addr, data);
  return { ...c, state: { ...c.state, part } };
}
const read = (c: CircuitComponentInstance, addr: number) => tsRead(tsRunOf(c), getTsConfig(c), addr);

{
  let c = chip({ timing: 0 });
  check('power-on CTRL', read(c, TS_REG.CTRL) === TS_CTRL_RESET);
  check('ID register', read(c, TS_REG.ID) === TS_ID);
  check('unused register reads 0', read(c, 8) === 0 && read(c, 0x20) === 0);
  c = edge(c, TS_REG.SCROLL_X, 0x1234);
  c = edge(c, TS_REG.SCROLL_Y, 0x00ff);
  c = edge(c, TS_REG.CTRL, 0xfff3);
  check('scroll registers keep 8 bits', read(c, TS_REG.SCROLL_X) === 0x34 && read(c, TS_REG.SCROLL_Y) === 0xff);
  check('CTRL keeps 4 bits', read(c, TS_REG.CTRL) === 3);
  // Direct memory writes and reads, masked to their region
  c = edge(c, TS_PALETTE_BASE + 5, 0xabcd);
  c = edge(c, TS_PATTERN_BASE + 77, 0xbeef);
  c = edge(c, TS_MAP_BASE + 1000, 0xf123);
  c = edge(c, 0x0300, 0x5555); // unused
  check('palette word 12 bits', read(c, TS_PALETTE_BASE + 5) === 0xbcd);
  check('pattern word 16 bits', read(c, TS_PATTERN_BASE + 77) === 0xbeef);
  check('map word 12 bits', read(c, TS_MAP_BASE + 1000) === 0x123);
  check('unused address reads 0', read(c, 0x0300) === 0);
  // VDATA with auto-increment by 1, then by 32 (a column of the map)
  c = edge(c, TS_REG.VADDR, TS_MAP_BASE);
  for (const v of [11, 12, 13]) c = edge(c, TS_REG.VDATA, v);
  check('VDATA +1', read(c, TS_MAP_BASE) === 11 && read(c, TS_MAP_BASE + 2) === 13 && read(c, TS_REG.VADDR) === TS_MAP_BASE + 3);
  check('VDATA reads the word at VADDR', read(c, TS_REG.VDATA) === 0 && (() => {
    const d = edge(c, TS_REG.VADDR, TS_MAP_BASE + 1);
    return read(d, TS_REG.VDATA) === 12 && read(d, TS_REG.VADDR) === TS_MAP_BASE + 1;
  })());
  c = edge(c, TS_REG.CTRL, TS_CTRL_RESET | TS_CTRL_INC32);
  c = edge(c, TS_REG.VADDR, TS_MAP_BASE + 5);
  for (const v of [21, 22]) c = edge(c, TS_REG.VDATA, v);
  check('VDATA +32', read(c, TS_MAP_BASE + 5) === 21 && read(c, TS_MAP_BASE + 37) === 22 && read(c, TS_REG.VADDR) === TS_MAP_BASE + 69);
  check('read-only registers ignore writes', (() => {
    const d = edge(edge(c, TS_REG.LINE, 99), TS_REG.ID, 1);
    return read(d, TS_REG.ID) === TS_ID && read(d, TS_REG.LINE) === read(c, TS_REG.LINE) + 2;
  })());

  // The beam: 1 line a clock; VBLANK from line 240; FRAME counts at each vertical blank
  let b = chip({ timing: 0 });
  const lines: number[] = [];
  let vblankAt = -1;
  for (let i = 0; i < TS_LINES + 5; i++) {
    b = edge(b);
    lines.push(read(b, TS_REG.LINE));
    if (vblankAt < 0 && read(b, TS_REG.STATUS) & TS_STATUS_VBLANK) vblankAt = i + 1;
  }
  check('LINE counts', lines[0] === 1 && lines[238] === 239 && lines[262] === 263 && lines[263] === 0 && lines[264] === 1, `${lines[0]} ${lines[263]}`);
  check('VBLANK starts on line 240', vblankAt === 240, String(vblankAt));
  check('FRAME counted once', read(b, TS_REG.FRAME) === 1);
  check('VBLANK pin', (() => {
    let d = chip({ timing: 0 });
    for (let i = 0; i < 240; i++) d = edge(d);
    const on = tsVblankPin(tsRunOf(d), getTsConfig(d));
    const off = tsVblankPin(tsRunOf(edge(d, TS_REG.CTRL, 3)), getTsConfig(d));
    return on && !off;
  })());
  check('frame clocks', tsFrameClocks(-3) === 33 && tsFrameClocks(0) === 264 && tsFrameClocks(3) === 2112);
  for (const [k, h] of [[-3, 240], [-1, 192], [2, 240]] as const) {
    let d = chip({ timing: k, height: h });
    let n = 0;
    for (let i = 0; i < 3 * tsFrameClocks(k); i++) {
      d = edge(d);
      if (read(d, TS_REG.FRAME) !== n) n = read(d, TS_REG.FRAME);
    }
    check(`3 frames at timing ${k}, height ${h}`, n === 3, String(n));
  }

  // The flags of the latched frame, read through STATUS; the screen keeps the latched words
  let f = chip({ timing: -3 });
  for (const [a, v] of [...BASE, [TS_MAP_BASE + 32 * 4 + 4, 3], ...sprite(0, 32, 32, 3, TS_ATTR_SHOW)] as [number, number][]) f = edge(f, a, v);
  for (const [a, v] of Array.from({ length: 9 }, (_, n) => sprite(n + 1, n * 10, 100, 2, TS_ATTR_SHOW)).flat()) f = edge(f, a, v);
  while (!(read(f, TS_REG.STATUS) & TS_STATUS_VBLANK)) f = edge(f);
  const st = read(f, TS_REG.STATUS);
  check('STATUS: vblank, overflow, hit', (st & 7) === 7 && !(st & TS_STATUS_COLLIDE), st.toString(2));
  const latched = tsRunOf(f)!.front!;
  f = edge(f, TS_PALETTE_BASE, 0xfff);
  check('screen keeps the latched frame', tsRunOf(f)!.front === latched && tsWord(latched.mem, TS_PALETTE_BASE) === SKY);

  // RST: registers, beam and screen back to power-on; the memory stays
  const r = edge(f, -1, -1, true);
  const rr = tsRunOf(r) as TsRun;
  check('reset registers', read(r, TS_REG.CTRL) === TS_CTRL_RESET && read(r, TS_REG.LINE) === 0 && read(r, TS_REG.FRAME) === 0 && read(r, TS_REG.STATUS) === 0);
  check('reset keeps memory, clears the screen', rr.mem === tsRunOf(f)!.mem && !rr.front);
  check('reset again keeps the object', edge(r, -1, -1, true).state.part === r.state.part);
  check('reset of power-on stays power-on', tsRunOf(edge(chip(), -1, -1, true)) === undefined);
}

// ---- The example circuit: engine and kernel alike

{
  const words = tsDemoProgram();
  check('demo program size', words.length === TS_DEMO_FRAMES * TS_DEMO_BLOCK && words.every((w) => w >= 0 && w < 2 ** 29));
  const mem = tsDemoMemory();
  const f0 = tsDemoFrame(0);
  check('demo memory: sprites of frame 0', Object.entries(f0.sprites).every(([n, s]) => s.every((v, i) => tsWord(mem, TS_SPRITE_BASE + 4 * Number(n) + i) === (v & 0xffff))));
  const pic = tsRender({ ctrl: TS_CTRL_RESET, sx: 0, sy: 0, mem }, 240, 8);
  check('demo picture: many colours', new Set(pic).size >= 12, String(new Set(pic).size));
  check('demo picture: within the per-line limit', (tsCompose({ ctrl: TS_CTRL_RESET, sx: 0, sy: 0, mem }, 240, 8) & TS_STATUS_OVERFLOW) === 0);

  const demo = CIRCUIT_PRESETS.find((p) => p.id === 'tilesprite_seaside_demo');
  check('demo preset registered', !!demo && demo.category === 'music_graphics');
  if (demo) {
    const runTicks = (kernel: boolean, ticks: number) => {
      setKernelRuns(false);
      const sim = (c: CircuitComponentInstance[], w: typeof demo.wires) => (kernel ? kernelSimulate(c, w)! : simulateCircuit(c, w, undefined, { timing: 'fast' }));
      let s = sim(demo.components, demo.wires);
      for (let t = 0; t < ticks; t++) s = sim(tickClocks(s.components), s.wires);
      return s.components;
    };
    // Two ticks a clock period: 5 frames of 33 clocks
    const ticks = 2 * 5 * 33 + 4;
    const e = runTicks(false, ticks);
    const k = runTicks(true, ticks);
    const ec = e.find((c) => c.type === 'tileSprite')!;
    const kc = k.find((c) => c.type === 'tileSprite')!;
    const run = tsRunOf(ec);
    check('demo: frames shown', run?.frame === 5, String(run?.frame));
    check('demo: engine and kernel alike', JSON.stringify(ec.state) === JSON.stringify(kc.state));
    check('demo: every part alike', JSON.stringify(e.map((c) => c.state)) === JSON.stringify(k.map((c) => c.state)));
    if (run?.front) {
      // The frame latched at the fifth vertical blank shows frame 4's block (frame 0 is the memory as loaded)
      const want = tsDemoFrame(4);
      check('demo: scroll moves with the frames', run.front.sx === want.scroll, `${run.front.sx} vs ${want.scroll}`);
      check('demo: gull moved', tsWord(run.front.mem, TS_SPRITE_BASE + 8) === (want.sprites[2][0] & 0xffff));
      check('demo: the picture renders', new Set(tsRender(run.front, 240, 8)).size >= 12);
    }
  }
}


// ---- The reference design from standard parts: the same picture as the chip

{
  const FRAME = TSR_SIZE * TSR_SIZE;
  for (const step of [1, 2] as const) {
    const preset = CIRCUIT_PRESETS.find((p) => p.id === `tilesprite_ref_step${step}`);
    check(`reference step ${step} registered`, !!preset);
    if (!preset) continue;
    const types = new Set(preset.components.map((c) => c.type));
    check(`reference step ${step}: standard parts only`, !types.has('tileSprite') && !types.has('subcircuit'), [...types].join(' '));
    const run = (kernel: boolean, ticks: number) => {
      setKernelRuns(false);
      const sim = (c: CircuitComponentInstance[], w: typeof preset.wires) => (kernel ? kernelSimulate(c, w) : simulateCircuit(c, w, undefined, { timing: 'fast' }));
      let st = sim(preset.components, preset.wires);
      if (!st) return undefined;
      for (let t = 0; t < ticks; t++) st = sim(tickClocks(st.components), st.wires)!;
      return st.components;
    };
    // Two ticks a clock: three full frames, the beam back at (0, 0)
    const frames = 3;
    const comps = run(true, 2 * frames * FRAME);
    check(`reference step ${step} runs on the kernel`, !!comps);
    if (!comps) continue;
    const at = (id: string) => comps.find((c) => c.id === `tsr${step}_${id}`)!;
    const q = (c: CircuitComponentInstance) => {
      const o = c.outputs.find((p) => (p.width ?? 1) === 6)!;
      return o.bits ? o.bits.reduce<number>((n, b, i) => n + (b === 1 ? 2 ** i : 0), 0) : -1;
    };
    check(`reference step ${step}: beam back at (0, 0)`, q(at('x')) === 0 && q(at('y')) === 0, `${q(at('x'))}, ${q(at('y'))}`);
    // The frame drawn last showed sprite 0 at the frame count it had during lines 0-62 (one less than now)
    const sprites = step === 2 ? [{ x: (q(at('frame')) + 63) & 63, y: TSR_SPRITE0_Y }, TSR_SPRITE1_START] : [];
    const want = tsRender({ ctrl: TS_CTRL_BG | TS_CTRL_SPRITES, sx: 0, sy: 0, mem: tsRefChipMemory(sprites) }, 240, 8);
    const video = at('video');
    let bad = 0;
    let first = '';
    for (let y = 0; y < TSR_SIZE; y++)
      for (let x = 0; x < TSR_SIZE; x++)
        if (videoPixel(video, x, y) !== px(want, x, y)) {
          if (!bad) first = `(${x}, ${y}) ${videoPixel(video, x, y).toString(16)} vs ${px(want, x, y).toString(16)}`;
          bad++;
        }
    check(`reference step ${step}: every pixel as the chip draws it`, bad === 0, `${bad} differ, first ${first}`);
    if (step === 2) {
      const sp = new Set<number>();
      for (let y = 0; y < 40; y++) for (let x = 0; x < TSR_SIZE; x++) sp.add(videoPixel(video, x, y));
      check('reference step 2: both sprites on the screen', sp.has(0xee2222) && sp.has(0x111122), [...sp].map((v) => v.toString(16)).join(' '));
      // the engine draws the same
      const e = run(false, 2 * FRAME + 2);
      const k = run(true, 2 * FRAME + 2);
      check('reference step 2: engine and kernel alike', !!e && !!k && JSON.stringify(e.map((c) => c.state)) === JSON.stringify(k.map((c) => c.state)));
    }
  }
}

console.log(`tilesprite: ${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
