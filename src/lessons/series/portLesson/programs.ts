// The C programs of the series "What is a port?": per lesson the starter (a sample in Tools > C / C++ program…, build
// target v) and the reference solution (tests/lessons compiles both: the solution passes the lesson's check, the
// starter fails it). Each program is one main.c: the platform's addresses at the top, then the platform layer (the
// student's part), then the game, which talks to the platform only through the layer's functions. Written with
// String.raw, so "\n" is C's and not JavaScript's.

/** The machine: profile V of the OS machine in the bare mode (docs/design/os-display-keyboard.md) */
const HEAD = String.raw`#include <stdint.h>

/* ---- the machine: profile V of the OS machine ---- */
#define UART ((volatile uint8_t *)0x10000000u)             /* 16550: THR 0, LCR 3, LSR 5 */
#define RTC_TIME_LOW (*(volatile uint32_t *)0x00101000u)    /* goldfish RTC, nanoseconds: read LOW first */
#define RTC_TIME_HIGH (*(volatile uint32_t *)0x00101004u)
#define DISPLAY_PRESENT (*(volatile uint32_t *)0x3000000cu) /* a write shows the picture */
#define DISPLAY_PALETTE ((volatile uint32_t *)0x30000400u)  /* 256 words, 0x00RRGGBB */
#define DISPLAY_PIXELS ((volatile uint32_t *)0x30010000u)   /* 320 x 200 palette indices, one a byte, row by row */
#define KBD_DATA (*(volatile uint32_t *)0x10002000u)        /* bit 31 an event, bit 8 down, bits 7:0 the USB HID usage */

void exit(int code);
/* a trap (an address where nothing answers, an illegal instruction) ends the program with 100 + mcause */
void trap_c(unsigned mcause) { exit(100 + (int)(mcause & 0xff)); }
`;

/** The console, ready (lessons 2..6): the UART's transmitter and a name=value line */
const CONSOLE = String.raw`
/* ---- the console (lesson 1's platform function) ---- */
static void console_init(void) { UART[3] = 3; /* 8 data bits, no parity, 1 stop bit */ }
static void console_putc(char c) {
  while (!(UART[5] & 0x20)) {
  }
  UART[0] = (uint8_t)c;
}
static void say(const char *s) {
  while (*s) console_putc(*s++);
}
void say_value(const char *name, int32_t v) {
  char digits[12];
  int i = 0;
  uint32_t u = v < 0 ? (uint32_t)-v : (uint32_t)v;
  say(name);
  console_putc('=');
  if (v < 0) console_putc('-');
  do {
    digits[i++] = (char)('0' + u % 10);
    u /= 10;
  } while (u);
  while (i) console_putc(digits[--i]);
  console_putc('\n');
}
`;

// ---- lesson 1: what is a port?

const PORT1_GAME = String.raw`
/* ---- the game: it knows nothing of the machine, only plat_init and plat_putc ---- */
static void game_say(const char *s) {
  while (*s) plat_putc(*s++);
}
static void game_say_number(unsigned n) {
  char digits[10];
  int i = 0;
  do {
    digits[i++] = (char)('0' + n % 10);
    n /= 10;
  } while (n);
  while (i) plat_putc(digits[--i]);
}

int main(void) {
  plat_init();
  unsigned score = 0;
  for (unsigned level = 1; level <= 3; level++) score += 7 * level;
  game_say("hello from the game\n");
  game_say("score ");
  game_say_number(score);
  game_say("\n");
  return 0;
}
`;

export const PORT1_STARTER = String.raw`/* What is a port? 1: the game talks to the platform through its functions.
 * Write plat_putc, so the game's text reaches the console. */
${HEAD}
/* ---- the platform layer: the only part that knows the machine ---- */
void plat_init(void) { UART[3] = 3; /* the line: 8 data bits, no parity, 1 stop bit */ }

void plat_putc(char c) {
  /* TODO: wait until the transmitter has room (LSR, UART[5], bit 5 is 1), then write c into THR (UART[0]) */
  (void)c;
}
${PORT1_GAME}`;

export const PORT1_SOLUTION = String.raw`${HEAD}
void plat_init(void) { UART[3] = 3; }

void plat_putc(char c) {
  while (!(UART[5] & 0x20)) {
  }
  UART[0] = (uint8_t)c;
}
${PORT1_GAME}`;

// ---- lesson 2: drawing

const PORT2_GAME = String.raw`
/* ---- the game: draws into its own memory, with its own colours ---- */
#define W 320
#define H 200
static uint8_t screen[W * H];
static const uint32_t colours[4] = {0x000000, 0x000080, 0xFFFF00, 0xFF0000}; /* black, navy, yellow, red */

static void game_draw(void) {
  for (int i = 0; i < W * H; i++) screen[i] = 1;                                  /* the navy sky */
  for (int x = 0; x < W; x++) screen[10 * W + x] = 3;                             /* a red line on row 10 */
  for (int y = 85; y < 115; y++)
    for (int x = 140; x < 180; x++) screen[y * W + x] = 2;                        /* a yellow box */
}

int main(void) {
  game_draw();
  plat_draw_frame(screen, colours, 4);
  return 0;
}
`;

export const PORT2_STARTER = String.raw`/* What is a port? 2: drawing. The game draws palette indices into its own memory; the platform shows them.
 * Complete plat_draw_frame: the palette, the pixels, then PRESENT. */
${HEAD}
/* ---- the platform layer ---- */
void plat_draw_frame(const uint8_t *pixels, const uint32_t *palette, int count) {
  /* TODO 1: the colours: palette[i] into DISPLAY_PALETTE[i], for i < count */
  (void)palette;
  (void)count;
  volatile uint8_t *dst = (volatile uint8_t *)DISPLAY_PIXELS;
  for (int i = 0; i < 320 * 200; i++) dst[i] = pixels[i];
  /* TODO 2: the picture is complete: write DISPLAY_PRESENT */
}
${PORT2_GAME}`;

export const PORT2_SOLUTION = String.raw`${HEAD}
void plat_draw_frame(const uint8_t *pixels, const uint32_t *palette, int count) {
  for (int i = 0; i < count; i++) DISPLAY_PALETTE[i] = palette[i];
  const uint32_t *src = (const uint32_t *)pixels;
  for (int i = 0; i < 320 * 200 / 4; i++) DISPLAY_PIXELS[i] = src[i];
  DISPLAY_PRESENT = 1;
}
${PORT2_GAME}`;

// ---- lesson 3: input

const PORT3_KEYS = String.raw`
/* ---- the game's own key codes ---- */
enum { KEY_NONE, KEY_LEFT, KEY_RIGHT, KEY_FIRE, KEY_QUIT };
static const char *const key_names[] = {"NONE", "LEFT", "RIGHT", "FIRE", "QUIT"};
`;

const PORT3_REST = String.raw`
/* the next event for the game: 1 with the key and whether it went down, 0 when no event waits */
int plat_get_key(int *pressed, int *key) {
  for (;;) {
    uint32_t ev = KBD_DATA;
    if (!(ev & 0x80000000u)) return 0; /* bit 31: an event */
    int k = key_of(ev & 0xff);
    if (k == KEY_NONE) continue; /* a key the game has no use for */
    *pressed = (ev & 0x100) != 0; /* bit 8: down */
    *key = k;
    return 1;
  }
}

/* ---- the game: prints every key until QUIT goes down ---- */
int main(void) {
  console_init();
  for (int32_t wait = 0; wait < 200000; wait++) {
    int pressed, key;
    while (plat_get_key(&pressed, &key)) {
      say(pressed ? "down " : "up ");
      say(key_names[key]);
      say("\n");
      if (key == KEY_QUIT && pressed) return 0;
    }
  }
  say("no quit key\n");
  return 0;
}
`;

export const PORT3_STARTER = String.raw`/* What is a port? 3: input. The keyboard sends USB HID usages; the game wants its own key codes.
 * Fill in the translation table key_of. */
${HEAD}${CONSOLE}${PORT3_KEYS}
/* ---- the platform layer ---- */
/* the translation table: a USB HID usage to the game's key, KEY_NONE for a key the game does not use */
static int key_of(unsigned usage) {
  /* TODO: Left arrow (0x50) and A (0x04) are KEY_LEFT, Right arrow (0x4F) and D (0x07) KEY_RIGHT,
   * Space (0x2C) and left Ctrl (0xE0) KEY_FIRE, Escape (0x29) KEY_QUIT */
  (void)usage;
  return KEY_NONE;
}
${PORT3_REST}`;

export const PORT3_SOLUTION = String.raw`${HEAD}${CONSOLE}${PORT3_KEYS}
static int key_of(unsigned usage) {
  switch (usage) {
  case 0x50: case 0x04: return KEY_LEFT;
  case 0x4f: case 0x07: return KEY_RIGHT;
  case 0x2c: case 0xe0: return KEY_FIRE;
  case 0x29: return KEY_QUIT;
  default: return KEY_NONE;
  }
}
${PORT3_REST}`;

// ---- lesson 4: time

const PORT4_GAME = String.raw`
/* ---- the game: 10 frames, one every 20 ms (50 frames a second) ---- */
#define FRAME_MS 20

static void draw_frame(int frame) {
  DISPLAY_PALETTE[1] = 0xFFFFFF;
  volatile uint8_t *px = (volatile uint8_t *)DISPLAY_PIXELS;
  for (int y = 90; y < 110; y++) px[y * 320 + 20 + 28 * frame] = 1; /* one more bar a frame */
  DISPLAY_PRESENT = 1;
}

int main(void) {
  plat_init();
  uint32_t next = plat_ticks_ms();
  for (int frame = 0; frame < 10; frame++) {
    draw_frame(frame);
    next += FRAME_MS;
    while (plat_ticks_ms() < next) { /* wait for the next frame's time */
    }
  }
  say_value("ms", (int32_t)plat_ticks_ms());
  return 0;
}
`;

const PORT4_RTC = String.raw`
/* ---- the platform layer ---- */
static uint64_t rtc_ns(void) {
  uint32_t lo = RTC_TIME_LOW; /* reading the low word keeps the high word for the next read */
  uint32_t hi = RTC_TIME_HIGH;
  return ((uint64_t)hi << 32) | lo;
}
static uint64_t start_ns;

void plat_init(void) {
  console_init();
  start_ns = rtc_ns();
}
`;

export const PORT4_STARTER = String.raw`/* What is a port? 4: time. The game counts milliseconds; the machine's clock counts nanoseconds.
 * Write plat_ticks_ms, so the 10 frames take 200 ms. */
${HEAD}${CONSOLE}${PORT4_RTC}
/* milliseconds since plat_init */
uint32_t plat_ticks_ms(void) {
  /* TODO: this is the time since plat_init, but in what unit? The game wants milliseconds */
  return (uint32_t)(rtc_ns() - start_ns);
}
${PORT4_GAME}`;

export const PORT4_SOLUTION = String.raw`${HEAD}${CONSOLE}${PORT4_RTC}
uint32_t plat_ticks_ms(void) { return (uint32_t)((rtc_ns() - start_ns) / 1000000u); }
${PORT4_GAME}`;

// ---- lesson 5: the four functions of doomgeneric

const DG_API = String.raw`
/* ---- doomgeneric's interface: what the game needs from a platform ---- */
#define DOOMGENERIC_RESX 320
#define DOOMGENERIC_RESY 200
#define KEY_RIGHTARROW 0xae /* doomkeys.h */
#define KEY_LEFTARROW 0xac
#define KEY_ESCAPE 27
uint8_t DG_ScreenBuffer[DOOMGENERIC_RESX * DOOMGENERIC_RESY]; /* the game draws palette indices here */
uint32_t DG_Palette[256];                                       /* and its colours here, 0x00RRGGBB */
`;

/** The platform layer of lesson 5's solution, without DG_DrawFrame (lesson 6 measures it) */
const DG_PLATFORM = String.raw`
/* ---- the platform layer ---- */
static uint64_t rtc_ns(void) {
  uint32_t lo = RTC_TIME_LOW;
  uint32_t hi = RTC_TIME_HIGH;
  return ((uint64_t)hi << 32) | lo;
}
static uint64_t start_ns;

void DG_Init(void) {
  console_init();
  start_ns = rtc_ns();
}

static unsigned char key_of(unsigned usage) {
  switch (usage) {
  case 0x4f: return KEY_RIGHTARROW;
  case 0x50: return KEY_LEFTARROW;
  case 0x29: return KEY_ESCAPE;
  default: return 0;
  }
}

int DG_GetKey(int *pressed, unsigned char *key) {
  for (;;) {
    uint32_t ev = KBD_DATA;
    if (!(ev & 0x80000000u)) return 0;
    unsigned char k = key_of(ev & 0xff);
    if (k == 0) continue;
    *pressed = (ev & 0x100) != 0;
    *key = k;
    return 1;
  }
}

uint32_t DG_GetTicksMs(void) { return (uint32_t)((rtc_ns() - start_ns) / 1000000u); }

void DG_SleepMs(uint32_t ms) {
  uint64_t until = rtc_ns() + (uint64_t)ms * 1000000u;
  while (rtc_ns() < until) {
  }
}
`;

const DG_DRAW = String.raw`
void DG_DrawFrame(void) {
  for (int i = 0; i < 256; i++) DISPLAY_PALETTE[i] = DG_Palette[i];
  const uint32_t *src = (const uint32_t *)DG_ScreenBuffer;
  for (int i = 0; i < DOOMGENERIC_RESX * DOOMGENERIC_RESY / 4; i++) DISPLAY_PIXELS[i] = src[i];
  DISPLAY_PRESENT = 1;
}
`;

/** The fake game of lessons 5 and 6: a box the arrow keys move, 40 frames a second until Escape */
const dgGame = (measure: boolean) => String.raw`
/* ---- the game: it knows only the DG_ functions ---- */
static int x = 100, dx, quit;

static void game_tick(void) {
  int pressed;
  unsigned char key;
  while (DG_GetKey(&pressed, &key)) {
    if (key == KEY_RIGHTARROW) dx = pressed ? 4 : 0;
    else if (key == KEY_LEFTARROW) dx = pressed ? -4 : 0;
    else if (key == KEY_ESCAPE && pressed) quit = 1;
  }
  x += dx;
  for (int i = 90 * DOOMGENERIC_RESX; i < 110 * DOOMGENERIC_RESX; i++) DG_ScreenBuffer[i] = 0; /* the box's strip */
  for (int y = 90; y < 110; y++)
    for (int i = 0; i < 20; i++) DG_ScreenBuffer[y * DOOMGENERIC_RESX + x + i] = 1;
  DG_DrawFrame();
}

int main(void) {
  DG_Palette[0] = 0x202020;
  DG_Palette[1] = 0x00FF00;
  DG_Init();
  uint32_t start = DG_GetTicksMs(), next = start;
  int frames = 0;
  while (!quit && frames < 100) {
${measure ? '    uint32_t t0 = instret();\n    game_tick();\n    tick_sum += instret() - t0;' : '    game_tick();'}
    frames++;
    next += 25; /* 40 frames a second */
    uint32_t now = DG_GetTicksMs();
    if (now < next) DG_SleepMs(next - now);
  }
  say_value("frames", frames);
  say_value("x", x);
  say_value("ms", (int32_t)(DG_GetTicksMs() - start));
${measure ? '  say_value("copy", (int32_t)(copy_sum / frames));\n  say_value("tick", (int32_t)(tick_sum / frames));\n  say_value("share", (int32_t)(copy_sum * 100u / tick_sum));' : ''}  return 0;
}
`;

export const PORT5_STARTER = String.raw`/* What is a port? 5: the four functions. doomgeneric asks a platform for DG_DrawFrame, DG_GetKey,
 * DG_GetTicksMs and DG_SleepMs (and DG_Init). Write them for this machine; the game below is a tiny stand-in for Doom. */
${HEAD}${CONSOLE}${DG_API}
/* ---- the platform layer ---- */
void DG_Init(void) {
  console_init();
  /* TODO: remember the RTC's time, for DG_GetTicksMs */
}

/* DG_Palette to the display's palette, DG_ScreenBuffer to its pixels, then PRESENT */
void DG_DrawFrame(void) { /* TODO */ }

/* the next key event: 1 with *pressed and *key (doomkeys.h codes), 0 when none waits.
 * Right arrow (0x4F) is KEY_RIGHTARROW, Left arrow (0x50) KEY_LEFTARROW, Escape (0x29) KEY_ESCAPE */
int DG_GetKey(int *pressed, unsigned char *key) {
  /* TODO */
  (void)pressed;
  (void)key;
  return 0;
}

/* milliseconds since DG_Init */
uint32_t DG_GetTicksMs(void) { return 0; /* TODO */ }

/* wait ms milliseconds */
void DG_SleepMs(uint32_t ms) { (void)ms; /* TODO */ }
${dgGame(false)}`;

export const PORT5_SOLUTION = String.raw`${HEAD}${CONSOLE}${DG_API}${DG_PLATFORM}${DG_DRAW}${dgGame(false)}`;

// ---- lesson 6: where the time goes

const MEASURE = String.raw`
/* instructions retired since reset (the low word: enough for differences under 4 billion) */
static inline uint32_t instret(void) {
  uint32_t v;
  __asm__ volatile("csrr %0, minstret" : "=r"(v));
  return v;
}
static uint32_t copy_sum, tick_sum;
`;

export const PORT6_STARTER = String.raw`/* What is a port? 6: where the time goes. The port of lesson 5, with the game's work measured: tick_sum counts the
 * instructions of every game_tick. Measure the copy in DG_DrawFrame the same way, into copy_sum. */
${HEAD}${CONSOLE}${DG_API}${MEASURE}${DG_PLATFORM}
void DG_DrawFrame(void) {
  for (int i = 0; i < 256; i++) DISPLAY_PALETTE[i] = DG_Palette[i];
  /* TODO: read instret() before the copy and after it, and add the difference to copy_sum */
  const uint32_t *src = (const uint32_t *)DG_ScreenBuffer;
  for (int i = 0; i < DOOMGENERIC_RESX * DOOMGENERIC_RESY / 4; i++) DISPLAY_PIXELS[i] = src[i];
  DISPLAY_PRESENT = 1;
}
${dgGame(true)}`;

export const PORT6_SOLUTION = String.raw`${HEAD}${CONSOLE}${DG_API}${MEASURE}${DG_PLATFORM}
void DG_DrawFrame(void) {
  for (int i = 0; i < 256; i++) DISPLAY_PALETTE[i] = DG_Palette[i];
  uint32_t t0 = instret();
  const uint32_t *src = (const uint32_t *)DG_ScreenBuffer;
  for (int i = 0; i < DOOMGENERIC_RESX * DOOMGENERIC_RESY / 4; i++) DISPLAY_PIXELS[i] = src[i];
  copy_sum += instret() - t0;
  DISPLAY_PRESENT = 1;
}
${dgGame(true)}`;

/** Per lesson (1..6): the starter and the solution */
export const PORT_PROGRAMS: readonly { starter: string; solution: string }[] = [
  { starter: PORT1_STARTER, solution: PORT1_SOLUTION },
  { starter: PORT2_STARTER, solution: PORT2_SOLUTION },
  { starter: PORT3_STARTER, solution: PORT3_SOLUTION },
  { starter: PORT4_STARTER, solution: PORT4_SOLUTION },
  { starter: PORT5_STARTER, solution: PORT5_SOLUTION },
  { starter: PORT6_STARTER, solution: PORT6_SOLUTION },
];
