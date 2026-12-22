// The tile and sprite graphics processor's example circuit (tilesprite_seaside_demo): a seaside scene. The chip's
// video memory comes loaded with the palettes, the tiles (original art, drawn here as hex digits or computed), the
// tile map and the sprite table, as a cartridge would bring its graphics; a ROM sequencer then only moves things:
// one block of 16 bus writes a frame (the scroll, two seagulls, a jumping fish, a sailing boat).
//
// Scene (32 x 32 map, 30 rows visible): sky with clouds, three islands on the horizon, the sea and a sandy beach.
// Sprites: 0-1 the sun (8 x 16 each, BEHIND, so the clouds pass in front of it and set the sprite 0 hit flag), 2-3
// seagulls (two wing tiles), 4 a fish (8 x 16, BEHIND: hidden by the water, seen above it; flipped on the way down),
// 5-6 a boat (8 x 16 each).
import {
  TS_ATTR_BEHIND,
  TS_ATTR_FLIP_H,
  TS_ATTR_FLIP_V,
  TS_ATTR_SHOW,
  TS_ATTR_TALL,
  TS_CTRL_RESET,
  TS_MAP_BASE,
  TS_MAP_FLIP_H,
  TS_PAGE,
  TS_PALETTE_BASE,
  TS_PATTERN_BASE,
  TS_REG,
  TS_SPRITE_BASE,
  type TsMemory,
} from './model';

export const TS_DEMO_FRAMES = 256;
export const TS_DEMO_BLOCK = 16;

/** Palette RAM: 4 background palettes, then 4 sprite palettes, 16 colours each (0x0RGB; colour 0 transparent) */
const PALETTES: number[][] = [
  [0x7cf], // 0: colour 0 is the backdrop, the sky
  [0, 0xfff, 0xdef, 0xace], // 1: clouds
  [0, 0x153, 0x2a4, 0x7d6], // 2: island hills
  [0, 0x13a, 0x26c, 0x4ae, 0xeff, 0xec8, 0xca6, 0xfaa], // 3: sea and beach
  [0, 0xff4, 0xfc2, 0xf92], // sprite 0: sun
  [0, 0x334, 0xfff, 0xf90], // sprite 1: seagull
  [0, 0xf62, 0xfb3, 0x000, 0xfff], // sprite 2: fish
  [0, 0x742, 0x421, 0xfff, 0xe22], // sprite 3: boat
];

/** Tile numbers */
const T = {
  CLOUD: 1, // 1-6: 3 x 2 tiles
  HILL: 7, // 7-14: 4 x 2 tiles
  WAVE: 15,
  WATER: 16,
  DEEP: 17,
  SPARKLE: 18,
  SHORE: 19,
  SAND: 20,
  SHELL: 21,
  SUN: 32, // 32-35: two 8 x 16 columns
  BIRD_UP: 36,
  BIRD_DOWN: 37,
  FISH: 38, // 38-39
  BOAT: 40, // 40-43: two 8 x 16 columns
} as const;

/** A picture as rows of hex digits ('.' = 0), cut into 8 x 8 tiles column by column within each 8-pixel band of rows */
function cut(rows: string[], tall = false): number[][][] {
  const h = rows.length;
  const w = rows[0].length;
  for (const r of rows) if (r.length !== w) throw new Error(`tile art row "${r}" is not ${w} wide`);
  const px = rows.map((r) => [...r].map((c) => (c === '.' ? 0 : parseInt(c, 16))));
  const tiles: number[][][] = [];
  const tile = (tx: number, ty: number) => Array.from({ length: 8 }, (_, y) => px[ty * 8 + y].slice(tx * 8, tx * 8 + 8));
  // tall: each 8-pixel column is a top / bottom pair (an 8 x 16 sprite); else row by row
  if (tall) for (let tx = 0; tx < w / 8; tx++) for (let ty = 0; ty < h / 8; ty++) tiles.push(tile(tx, ty));
  else for (let ty = 0; ty < h / 8; ty++) for (let tx = 0; tx < w / 8; tx++) tiles.push(tile(tx, ty));
  return tiles;
}

/** A picture computed per pixel */
const paint = (w: number, h: number, f: (x: number, y: number) => number): string[] =>
  Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => f(x, y).toString(16)).join(''));

const CLOUD = [
  '..........1111..........',
  '........11111111........',
  '...111.1111111111.......',
  '..11111111111111111.....',
  '.1111111111111111111.11.',
  '.11111111111111111111111',
  '111111111111111111111111',
  '111111111111111111111111',
  '111111111111111111111111',
  '211111111111111111111112',
  '221111111111111111111122',
  '.2222111111111111112222.',
  '..33222222222222222233..',
  '...333333333333333333...',
  '........................',
  '........................',
];

/** An island hill, 32 x 16: half an ellipse, lit from the upper left, a dark rim */
const HILL = paint(32, 16, (x, y) => {
  const dx = (x + 0.5 - 16) / 16;
  const dy = (y + 0.5 - 16) / 15;
  const d = dx * dx + dy * dy;
  if (d > 1) return 0;
  if (d > 0.8) return 1;
  if (dx < -0.1 && dy < -0.35) return 3;
  return (x * 7 + y * 3) % 11 === 0 ? 1 : 2;
});

const WAVE = ['44333344', '33444433', '33333333', '23322332', '22222222', '22222222', '22122222', '22222212'];
const WATER = ['22222222', '22222222', '22122222', '22222222', '11222222', '22222222', '22222122', '22222222'];
const DEEP = ['11111111', '11211111', '11111111', '11111121', '11111111', '12111111', '11111111', '11111111'];
const SPARKLE = ['11111111', '11114111', '11143411', '11114111', '11111111', '11111111', '11111111', '11111111'];
const SHORE = ['22222222', '32223222', '43334333', '44444444', '45444454', '55555555', '55655555', '55555565'];
const SAND = ['55555555', '55555655', '56555555', '55555555', '55565555', '55555556', '55555555', '65555555'];
const SHELL = ['55555555', '55577555', '55777755', '55577555', '55555555', '55555565', '56555555', '55555555'];

/** The sun, 16 x 16: a disc in three rings */
const SUN = paint(16, 16, (x, y) => {
  const d = Math.hypot(x - 7.5, y - 7.5);
  return d < 5 ? 1 : d < 6.6 ? 2 : d < 7.7 ? 3 : 0;
});
const BIRD_UP = ['........', '21....12', '.21..12.', '..22223.', '...11...', '........', '........', '........'];
const BIRD_DOWN = ['........', '........', '........', '..22223.', '.21..12.', '21....12', '........', '........'];
const FISH = [
  '...11...',
  '..1111..',
  '.112211.',
  '.134211.',
  '.122221.',
  '.122221.',
  '.122221.',
  '.112211.',
  '..1221..',
  '..1111..',
  '...11...',
  '...11...',
  '..1..1..',
  '.11..11.',
  '11....11',
  '........',
];
const BOAT = [
  '.......24.......',
  '.......244......',
  '.......2........',
  '......3233......',
  '.....33233......',
  '....333233......',
  '...3333233......',
  '..33333233......',
  '.333333233......',
  '.......2........',
  '1111111211111111',
  '.11111111111111.',
  '..222222222222..',
  '...2222222222...',
  '................',
  '................',
];

/** Every tile's pixels by tile number */
function tiles(): Map<number, number[][]> {
  const map = new Map<number, number[][]>();
  const put = (first: number, list: number[][][]) => list.forEach((t, i) => map.set(first + i, t));
  put(T.CLOUD, cut(CLOUD));
  put(T.HILL, cut(HILL));
  put(T.WAVE, cut(WAVE));
  put(T.WATER, cut(WATER));
  put(T.DEEP, cut(DEEP));
  put(T.SPARKLE, cut(SPARKLE));
  put(T.SHORE, cut(SHORE));
  put(T.SAND, cut(SAND));
  put(T.SHELL, cut(SHELL));
  put(T.SUN, cut(SUN, true));
  put(T.BIRD_UP, cut(BIRD_UP));
  put(T.BIRD_DOWN, cut(BIRD_DOWN));
  put(T.FISH, cut(FISH, true));
  put(T.BOAT, cut(BOAT, true));
  return map;
}

/** A tile map entry: tile, palette, flip H */
const entry = (tile: number, palette: number, flipH = false) => tile | (palette << 8) | (flipH ? TS_MAP_FLIP_H : 0);

/** The 32 x 32 tile map, row by row */
function tileMap(): number[] {
  const m = new Array<number>(32 * 32).fill(0);
  const set = (col: number, row: number, e: number) => (m[row * 32 + (col & 31)] = e);
  // a fixed scatter: column c of row r gets a sparkle / shell when this hash is small
  const hash = (c: number, r: number) => (c * 37 + r * 91 + ((c * r) % 13)) % 29;
  for (const [col, row] of [[3, 2], [12, 6], [21, 3], [28, 9]]) for (let i = 0; i < 6; i++) set(col + (i % 3), row + (i >= 3 ? 1 : 0), entry(T.CLOUD + i, 1));
  for (const [col, flip] of [[2, false], [13, true], [24, false]] as const)
    for (let i = 0; i < 8; i++) {
      const tx = i % 4;
      set(col + (flip ? 3 - tx : tx), 14 + (i >= 4 ? 1 : 0), entry(T.HILL + i, 2, flip));
    }
  for (let c = 0; c < 32; c++) {
    set(c, 16, entry(T.WAVE, 3, c % 2 === 1));
    for (let r = 17; r <= 19; r++) set(c, r, entry(T.WATER, 3, (c + r) % 3 === 0));
    for (let r = 20; r <= 25; r++) set(c, r, entry(hash(c, r) < 2 ? T.SPARKLE : T.DEEP, 3));
    set(c, 26, entry(T.SHORE, 3));
    for (let r = 27; r < 32; r++) set(c, r, entry(hash(c, r) < 2 ? T.SHELL : T.SAND, 3, (c + r) % 2 === 0));
  }
  return m;
}

const SUN_ATTR = TS_ATTR_SHOW | TS_ATTR_TALL | TS_ATTR_BEHIND | 0;
const BIRD_ATTR = TS_ATTR_SHOW | 1;
const FISH_ATTR = TS_ATTR_SHOW | TS_ATTR_TALL | TS_ATTR_BEHIND | 2;
const BOAT_ATTR = TS_ATTR_SHOW | TS_ATTR_TALL | 3;

/** Where everything moving is in frame f (0 .. 255): the scroll and the sprites' words */
export function tsDemoFrame(f: number): { scroll: number; sprites: Record<number, [x: number, y: number, tile: number, attr: number]> } {
  const wave = (period: number, amp: number, phase = 0) => Math.round(amp * Math.sin(((f + phase) * 2 * Math.PI) / period));
  // the gulls cross the screen once in 256 frames, starting and ending off screen
  const across = f + (f >> 3) - 16;
  const gull = (n: number) => (((f >> 2) + n) & 1 ? T.BIRD_DOWN : T.BIRD_UP);
  // the fish jumps every 64 frames, 32 frames in the air, a little further each time, head down on the way back
  const p = f & 63;
  const lift = p < 32 ? (p * (32 - p)) >> 2 : 0;
  const boatX = ((f * 17) >> 4) - 16;
  const bob = (f >> 4) & 1;
  return {
    scroll: f & 255,
    sprites: {
      0: [196, 20, T.SUN, SUN_ATTR],
      1: [204, 20, T.SUN + 2, SUN_ATTR],
      2: [across, 44 + wave(64, 8), gull(0), BIRD_ATTR],
      3: [254 - across, 70 + wave(48, 6, 12), gull(1), BIRD_ATTR | TS_ATTR_FLIP_H],
      4: [36 + (f >> 6) * 52 + (p < 32 ? p : 32), 134 - lift, T.FISH, FISH_ATTR | (p >= 16 && p < 32 ? TS_ATTR_FLIP_V : 0)],
      5: [boatX, 117 + bob, T.BOAT, BOAT_ATTR],
      6: [boatX + 8, 117 + bob, T.BOAT + 2, BOAT_ATTR],
    },
  };
}

/** The video memory the example circuit's chip starts with: palettes, patterns, tile map and the sprites of frame 0 */
export function tsDemoMemory(): TsMemory {
  const words = new Map<number, number>();
  PALETTES.forEach((pal, p) => pal.forEach((c, i) => words.set(TS_PALETTE_BASE + p * 16 + i, c)));
  for (const [n, px] of tiles())
    for (let y = 0; y < 8; y++)
      for (let half = 0; half < 2; half++) {
        const row = px[y].slice(half * 4, half * 4 + 4);
        words.set(TS_PATTERN_BASE + n * 16 + y * 2 + half, (row[0] << 12) | (row[1] << 8) | (row[2] << 4) | row[3]);
      }
  tileMap().forEach((e, i) => words.set(TS_MAP_BASE + i, e));
  for (const [n, s] of Object.entries(tsDemoFrame(0).sprites)) s.forEach((w, i) => words.set(TS_SPRITE_BASE + 4 * Number(n) + i, w & 0xffff));
  const mem: Record<string, number[]> = {};
  for (const [a, v] of words) {
    if (!v) continue;
    const key = String(a >> 8);
    (mem[key] ??= new Array<number>(TS_PAGE).fill(0))[a & 255] = v;
  }
  return mem;
}

/** The bus words of frame f's block, (ADDR << 16) | DATA each */
function frameBlock(f: number): number[] {
  const { scroll, sprites } = tsDemoFrame(f);
  const w = (addr: number, data: number) => addr * 65536 + (data & 0xffff);
  const spr = (n: number, i: number) => w(TS_SPRITE_BASE + 4 * n + i, sprites[n][i]);
  return [
    w(TS_REG.SCROLL_X, scroll),
    spr(2, 0), spr(2, 1), spr(2, 2),
    spr(3, 0), spr(3, 1), spr(3, 2),
    spr(4, 0), spr(4, 1), spr(4, 3),
    spr(5, 0), spr(6, 0), spr(5, 1), spr(6, 1),
    w(TS_REG.CTRL, TS_CTRL_RESET),
    w(TS_REG.SCROLL_Y, 0),
  ];
}

/** The ROM words: frame f's 16 bus writes at addresses 16f .. 16f + 15 (ADDR in bits 28:16, DATA in bits 15:0) */
export function tsDemoProgram(): number[] {
  const words: number[] = [];
  for (let f = 0; f < TS_DEMO_FRAMES; f++) words.push(...frameBlock(f));
  return words;
}
