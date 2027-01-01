// The VGA text sample (samples.ts): a text screen on the VGA text controller of the "RV32I + VGA Text" preset
// (src/presets/rv32i/vgaTextConsole.ts), through vga_text.h: a title, a counter, the switches and a menu worked with
// the game console's buttons.
export const VGA_TEXT_C = String.raw`// VGA Text: a 20 x 15 text screen on a VGA monitor. A title, a counter, the switches in binary and a menu:
// UP / DOWN (or the joystick) choose, A runs the choice. Needs the "RV32I + VGA Text" circuit (Presets, Processors).
// Only cells that change are written: one store a character.
#include "vga_text.h"

#define FG VGA_WHITE
#define BG VGA_BLUE

// the counter steps every TICK clock cycles: about once a second at the few thousand cycles a second the console
// reaches on the canvas
#define TICK 2000u

static const char *const items[] = {"Count up", "Count down", "Stop", "Zero", "Colours"};
#define ITEMS 5u
#define MENU_Y 7u

// Menu line i, highlighted when it is the choice
static void draw_item(unsigned int i, unsigned int chosen) {
  unsigned int fg = i == chosen ? VGA_BLUE : FG, bg = i == chosen ? VGA_YELLOW : BG;
  vga_put(1, MENU_Y + i, i == chosen ? '>' : ' ', fg, bg);
  unsigned int x = vga_print(2, MENU_Y + i, items[i], fg, bg);
  while (x < 14) vga_put(x++, MENU_Y + i, ' ', fg, bg);
}

int main(void) {
  vga_clear(FG, BG);
  vga_cursor_style(0);
  vga_print(0, 0, "  RV32I  VGA TEXT   ", VGA_BLACK, VGA_LIGHT_CYAN);
  vga_print(1, 2, "Counter", VGA_LIGHT_GRAY, BG);
  vga_print(1, 3, "Switches", VGA_LIGHT_GRAY, BG);
  vga_print(1, 5, "Menu", VGA_YELLOW, BG);
  vga_print(0, 14, "UP/DOWN choose, A ok", VGA_LIGHT_GRAY, BG);
  for (unsigned int i = 0; i < ITEMS; i++) draw_item(i, 0);
  // the colour row: the 16 colours as blocks
  for (unsigned int c = 0; c < 16; c++) vga_put(2 + c, 13, 0x7F, c, BG); // 0x7F: the full block

  unsigned int chosen = 0, count = 0, held = 0, sw = 0x100, colour = VGA_LIGHT_GREEN;
  int step = 1;
  unsigned int next = cycles() + TICK;
  vga_print_uint(10, 2, count, 6, colour, BG);
  for (;;) {
    unsigned int keys = read_input();
    unsigned int pressed = keys & ~held;
    held = keys;
    if (pressed & (BTN_UP | BTN_DOWN)) {
      unsigned int was = chosen;
      chosen = pressed & BTN_UP ? (chosen + ITEMS - 1u) % ITEMS : (chosen + 1u) % ITEMS;
      draw_item(was, chosen);
      draw_item(chosen, chosen);
    }
    if (pressed & BTN_A) {
      if (chosen == 0) step = 1;
      if (chosen == 1) step = -1;
      if (chosen == 2) step = 0;
      if (chosen == 3) count = 0;
      if (chosen == 4) colour = colour == VGA_WHITE ? VGA_LIGHT_BLUE : colour + 1u;
      vga_print_uint(10, 2, count, 6, colour, BG);
    }
    if ((int)(cycles() - next) >= 0) {
      next += TICK;
      // six digits: 999999 and 0 follow each other both ways
      if (step > 0) count = count == 999999u ? 0 : count + 1u;
      if (step < 0) count = count == 0 ? 999999u : count - 1u;
      vga_print_uint(10, 2, count, 6, colour, BG);
      out_decimal(count);
    }
    unsigned int s = switches();
    if (s != sw) {
      sw = s;
      for (unsigned int i = 0; i < 8; i++) vga_put(17 - i, 3, (s >> i) & 1u ? '1' : '0', VGA_LIGHT_GREEN, BG);
    }
  }
}
`;
