// The all-chips sample (samples.ts): the three built-in chips of the expansion bus driven by one program on the
// "RV32I Console + All Chips" preset (src/presets/rv32i/allChipsConsole.ts), through uart.h, vga_text.h and
// tilesprite.h together.
export const ALL_CHIPS_C = String.raw`// All Chips: the UART, the VGA text controller and the tile and sprite chip on one console. The Terminal greets
// you and what you type there shows on the VGA text screen too; the tile and sprite chip bounces a ball over a
// checked floor; the VGA screen counts the chip's frames. Needs the "RV32I Console + All Chips" circuit (Presets,
// Processors). Each chip has slots of its own on the expansion bus, so the three headers work side by side.
#include "uart.h" // first: printf and getchar go to the UART
#include "vga_text.h"
#include "tilesprite.h"

#define FG VGA_WHITE
#define BG VGA_BLUE
#define TYPE_Y 6u

// Tile and sprite colours, 0x0RGB: background palette 0 (colour 0 the backdrop), sprite palette 0 (palette RAM 4,
// colour 0 transparent)
static const unsigned short floor_colours[16] = {0x112, 0x236, 0x348};
static const unsigned short ball_colours[16] = {0x000, 0xFC2, 0xFFF};
// 8 x 8 tiles, one hex digit a pixel (a colour of the palette), two words a row
static const unsigned short checks[16] = {
    0x1111, 0x2222, 0x1111, 0x2222, 0x1111, 0x2222, 0x1111, 0x2222,
    0x2222, 0x1111, 0x2222, 0x1111, 0x2222, 0x1111, 0x2222, 0x1111,
};
static const unsigned short ball[16] = {
    0x0011, 0x1100, 0x0111, 0x1110, 0x1121, 0x1111, 0x1111, 0x1111,
    0x1111, 0x1111, 0x1111, 0x1111, 0x0111, 0x1110, 0x0011, 0x1100,
};
enum { CHECKS = 1, BALL };

int main(void) {
  // the tile and sprite chip: the video memory keeps its words through RESET, so set all of it that is used
  ts_fill(TS_SPRITE_ADDR(0), 0, 4u * 64u);
  ts_palette(0, floor_colours);
  ts_palette(4, ball_colours);
  ts_tile(CHECKS, checks);
  ts_tile(BALL, ball);
  ts_fill(TS_MAP_ADDR(0, 0), TS_ENTRY(CHECKS, 0), 32u * 32u);
  TS_CTRL = TS_CTRL_BG | TS_CTRL_SPRITES | TS_CTRL_VBLANK_PIN;

  // the VGA text screen
  vga_clear(FG, BG);
  vga_cursor_style(0);
  vga_print(0, 0, "  RV32I  ALL CHIPS  ", VGA_BLACK, VGA_LIGHT_CYAN);
  vga_print(1, 2, "Frame", VGA_LIGHT_GRAY, BG);
  vga_print(1, 4, "Typed on the UART:", VGA_LIGHT_GRAY, BG);

  // the UART: the Terminal shows it
  printf("Hello from RV32I: the UART, VGA text\n");
  printf("and tile & sprite on one console.\n");
  printf("Type here: it shows on the VGA screen.\n");

  int x = 24, y = 40, dx = 2, dy = 1;
  unsigned int tx = 1, ty = TYPE_Y;
  for (;;) {
    unsigned int frame = ts_wait_frame();
    // the ball: one step a frame, bouncing off the edges of the 256 x 240 picture
    x += dx;
    y += dy;
    if (x <= 0 || x >= 248) dx = -dx;
    if (y <= 0 || y >= 232) dy = -dy;
    ts_sprite(0, x, y, BALL, TS_ATTR_SHOW);
    if ((frame & 7u) == 0) vga_print_uint(8, 2, frame, 5, VGA_YELLOW, BG);
    out(frame);

    // a character from the Terminal: echo it there and put it on the VGA screen
    int c = uart_poll();
    if (c < 0) continue;
    if (c == '\r' || c == '\n') {
      putchar('\n');
      tx = 1;
      ty = ty + 1u < VGA_ROWS ? ty + 1u : TYPE_Y;
      vga_clear_row(ty, FG, BG);
      continue;
    }
    putchar(c);
    vga_put(tx, ty, c, VGA_LIGHT_GREEN, BG);
    if (++tx == VGA_COLS - 1u) {
      tx = 1;
      ty = ty + 1u < VGA_ROWS ? ty + 1u : TYPE_Y;
      vga_clear_row(ty, FG, BG);
    }
  }
}
`;
