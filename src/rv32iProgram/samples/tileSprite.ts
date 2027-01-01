// The tile and sprite sample (samples.ts): a scrolling scene on the tile and sprite chip of the "RV32I + Tile &
// Sprite" preset (src/presets/rv32i/tileSpriteConsole.ts), through tilesprite.h, with one sprite moved by the game
// console's joystick or buttons.
export const TILE_SPRITE_C = String.raw`// Tile & Sprite: a landscape of tiles that scrolls by itself, clouds and hills, and a little plane you fly with
// the joystick or the arrow buttons (A flies faster). The chip draws the picture; the program only sets it up once
// and then moves the scroll and one sprite each frame. Needs the "RV32I + Tile & Sprite" circuit (Presets, Processors).
#include "tilesprite.h"

// Colours, 0x0RGB. Background palette 0: colour 0 is the backdrop (the sky)
static const unsigned short land[16] = {
    0x5AF, 0xFFF, 0xBCD, 0x2A2, 0x161, 0x963, 0x642, 0x888,
};
// Sprite palette 0 (palette RAM 4): colour 0 is transparent
static const unsigned short plane_colours[16] = {0x000, 0xD22, 0xFD2, 0x222, 0xFFF};

// Tiles, 8 x 8 pixels, one hex digit a pixel (a colour of the palette), two words a row
static const unsigned short grass[16] = {
    0x3333, 0x3333, 0x3433, 0x3433, 0x4434, 0x4344, 0x5545, 0x5545,
    0x5555, 0x5555, 0x5655, 0x5565, 0x5555, 0x5555, 0x5556, 0x5555,
};
static const unsigned short dirt[16] = {
    0x5555, 0x5555, 0x5565, 0x5555, 0x5555, 0x5565, 0x5655, 0x5555,
    0x5555, 0x5555, 0x5555, 0x6555, 0x6555, 0x5555, 0x5555, 0x5655,
};
static const unsigned short cloud_left[16] = {
    0x0000, 0x0111, 0x0001, 0x1111, 0x0111, 0x1111, 0x1111, 0x1111,
    0x1111, 0x1111, 0x2111, 0x1111, 0x0222, 0x2222, 0x0000, 0x0000,
};
static const unsigned short cloud_right[16] = {
    0x1100, 0x0000, 0x1111, 0x0000, 0x1111, 0x1100, 0x1111, 0x1110,
    0x1111, 0x1111, 0x1111, 0x1112, 0x2222, 0x2220, 0x0000, 0x0000,
};
static const unsigned short plane[16] = {
    0x0100, 0x0000, 0x0110, 0x0000, 0x0121, 0x2200, 0x1122, 0x2243,
    0x1122, 0x2243, 0x0121, 0x2200, 0x0110, 0x0000, 0x0100, 0x0000,
};
enum { SKY, GRASS, DIRT, CLOUD_L, CLOUD_R, PLANE };

// Height of the hills: the grass row of each of the 32 map columns
static const unsigned char ground[32] = {24, 24, 23, 22, 22, 23, 24, 24, 24, 25, 25, 24, 23, 23, 23, 24,
                                         24, 24, 22, 21, 21, 22, 23, 24, 24, 25, 25, 25, 24, 24, 23, 24};
// Clouds: column, row
static const unsigned char clouds[][2] = {{3, 4}, {12, 7}, {20, 3}, {27, 9}, {8, 12}};

int main(void) {
  // the video memory keeps its words through RESET: clear the map and the sprite table first
  ts_fill(TS_MAP_ADDR(0, 0), TS_ENTRY(SKY, 0), 32u * 32u);
  ts_fill(TS_SPRITE_ADDR(0), 0, 4u * 64u);
  ts_palette(0, land);
  ts_palette(4, plane_colours);
  ts_fill(TS_PATTERN_ADDR(SKY), 0, 16);
  ts_tile(GRASS, grass);
  ts_tile(DIRT, dirt);
  ts_tile(CLOUD_L, cloud_left);
  ts_tile(CLOUD_R, cloud_right);
  ts_tile(PLANE, plane);

  // the hills, a column at a time: VDATA steps by 32 (down the column) while CTRL has INC32
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN | TS_CTRL_INC32;
  for (unsigned int c = 0; c < 32; c++) {
    TS_VADDR = TS_MAP_ADDR(c, ground[c]);
    TS_VDATA = TS_ENTRY(GRASS, 0);
    for (unsigned int r = ground[c] + 1u; r < 32; r++) TS_VDATA = TS_ENTRY(DIRT, 0);
  }
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;
  for (unsigned int i = 0; i < sizeof clouds / sizeof clouds[0]; i++) {
    ts_map(clouds[i][0], clouds[i][1], TS_ENTRY(CLOUD_L, 0));
    ts_map(clouds[i][0] + 1u, clouds[i][1], TS_ENTRY(CLOUD_R, 0));
  }

  int x = 40, y = 100;
  unsigned int attr = TS_ATTR_SHOW, scroll = 0;
  ts_sprite(0, x, y, PLANE, attr);
  for (;;) {
    unsigned int frame = ts_wait_frame();
    // the land scrolls one pixel a frame
    ts_scroll(++scroll, 0);
    unsigned int keys = read_input();
    int speed = keys & BTN_A ? 3 : 1;
    if (keys & BTN_LEFT) x -= speed, attr = TS_ATTR_SHOW | TS_ATTR_FLIP_H;
    if (keys & BTN_RIGHT) x += speed, attr = TS_ATTR_SHOW;
    if (keys & BTN_UP) y -= speed;
    if (keys & BTN_DOWN) y += speed;
    if (x < 0) x = 0;
    if (x > 248) x = 248;
    if (y < 0) y = 0;
    if (y > 232) y = 232;
    ts_sprite(0, x, y, PLANE, attr);
    out(frame);
  }
}
`;
