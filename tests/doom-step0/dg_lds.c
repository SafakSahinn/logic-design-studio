/* SPDX-License-Identifier: GPL-3.0-or-later */
/* doomgeneric platform layer for the OS machine (profile V, bare M-mode), Doom step 1: frames go to the display
 * (0x3000_0000), keys come from the keyboard (0x1000_2000), time from the goldfish RTC (0x0010_1000).
 * DG_DrawFrame counts instructions per frame with minstret; after MAXFRAMES frames it prints a summary and ends.
 * MAXFRAMES=0 (the app's build, scripts/bundle-doom.mjs): no frame limit, only the "LDS running" line every 500 frames.
 * Lines the harness (run.ts) reads: "LDS first frame after", "LDS frame N", "LDS snap N" (the PRESENT of frame N is
 * one to save), "LDS running", "LDS summary", "LDS settings". */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "doomgeneric.h"
#include "doomkeys.h"
#include "i_video.h"
#include "m_config.h"

/* the display: PRESENT shows the pixels through the palette; the palette takes words only */
#define DISPLAY_BASE 0x30000000u
#define DISPLAY_PRESENT (*(volatile uint32_t *)(DISPLAY_BASE + 0x000c))
#define DISPLAY_PALETTE ((volatile uint32_t *)(DISPLAY_BASE + 0x0400))
#define DISPLAY_PIXELS ((volatile uint32_t *)(DISPLAY_BASE + 0x10000))
/* the keyboard: a DATA read pops the oldest event (bit 31 valid, bit 8 down, bits 7:0 the USB HID usage), 0 = none */
#define KBD_DATA (*(volatile uint32_t *)0x10002000u)
#define KBD_VALID 0x80000000u
#define KBD_DOWN 0x100u

#ifndef MAXFRAMES
#define MAXFRAMES 300
#endif

uint64_t lds_rtc_ns(void);
size_t lds_heap_used(void);

static inline uint64_t instret(void) {
  uint32_t hi, lo, hi2;
  do {
    __asm__ volatile("csrr %0, minstreth" : "=r"(hi));
    __asm__ volatile("csrr %0, minstret" : "=r"(lo));
    __asm__ volatile("csrr %0, minstreth" : "=r"(hi2));
  } while (hi != hi2);
  return ((uint64_t)hi << 32) | lo;
}

static uint64_t t_last;
static int frames;
static uint64_t sum_frame;
static uint32_t min_frame = 0xffffffffu, max_frame;
static uint32_t checksum;
static uint64_t rtc_base;
/* the palette as last sent to the display (valid once palette_sent) */
static uint32_t palette_shadow[256];
static int palette_sent;

void DG_Init(void) { rtc_base = lds_rtc_ns(); }

/*
 * The settings the menus change, kept in default.cfg (in Doom's "name value" lines). doomgeneric builds m_config.c
 * without its file code (ORIGCODE is off), so M_LoadDefaults and M_SaveDefaults read and write nothing; the link wraps
 * both (build.mjs: --wrap), and the wrappers below read and write this file. libc.c keeps *.cfg files in RAM and in
 * the machine's save store, as the saves. Doom writes its settings only when it quits, and the machine is rarely quit
 * (it is paused, reset or closed), so DG_DrawFrame looks at them once a second and writes the file when one changed.
 * Only the app's build (INTERACTIVE) does this: the timedemo runs keep Doom's defaults.
 */
void __real_M_LoadDefaults(void);
void __real_M_SaveDefaults(void);
#if defined(INTERACTIVE)
static char *const settings[] = { "mouse_sensitivity", "sfx_volume", "music_volume", "show_messages", "screenblocks", "detaillevel" };
#define SETTINGS ((int)(sizeof settings / sizeof settings[0]))
#define SETTINGS_FILE "default.cfg"
static int settings_seen[SETTINGS];
static uint32_t settings_at;
static void settings_remember(void) {
  for (int i = 0; i < SETTINGS; i++) settings_seen[i] = M_GetIntVariable(settings[i]);
}
static void settings_write(void) {
  FILE *f = fopen(SETTINGS_FILE, "w");
  if (!f) return;
  for (int i = 0; i < SETTINGS; i++) fprintf(f, "%-30s%d\n", settings[i], M_GetIntVariable(settings[i]));
  fclose(f);
}
#endif
void __wrap_M_LoadDefaults(void) {
  __real_M_LoadDefaults();
#if defined(INTERACTIVE)
  FILE *f = fopen(SETTINGS_FILE, "r");
  if (f) {
    char line[128], name[80], value[100];
    while (fgets(line, sizeof line, f))
      if (sscanf(line, "%79s %99[^\r\n]", name, value) == 2)
        for (int i = 0; i < SETTINGS; i++)
          if (!strcmp(name, settings[i])) M_SetVariable(settings[i], value);
    fclose(f);
  }
  settings_remember();
  printf("LDS settings %s:", f ? "read" : "default");
  for (int i = 0; i < SETTINGS; i++) printf(" %s %d", settings[i], settings_seen[i]);
  printf("\n");
#endif
}
/* (Doom calls it when it quits) */
void __wrap_M_SaveDefaults(void) {
  __real_M_SaveDefaults();
#if defined(INTERACTIVE)
  settings_write();
#endif
}
#if defined(INTERACTIVE)
static void settings_check(void) {
  uint32_t now = DG_GetTicksMs();
  if (now - settings_at < 1000) return;
  settings_at = now;
  for (int i = 0; i < SETTINGS; i++)
    if (M_GetIntVariable(settings[i]) != settings_seen[i]) {
      settings_remember();
      settings_write();
      printf("LDS settings written\n");
      return;
    }
}
#endif

/* DG_ScreenBuffer and colors to the display, then PRESENT */
static void present(void) {
  const uint32_t *pal = (const uint32_t *)colors; /* struct color {b, g, r, a} is the word 0xAARRGGBB */
  if (!palette_sent || memcmp(palette_shadow, pal, sizeof palette_shadow) != 0) {
    for (int i = 0; i < 256; i++) DISPLAY_PALETTE[i] = palette_shadow[i] = pal[i];
    palette_sent = 1;
  }
  const uint32_t *src = (const uint32_t *)DG_ScreenBuffer;
  volatile uint32_t *dst = DISPLAY_PIXELS;
  for (int i = 0; i < DOOMGENERIC_RESX * DOOMGENERIC_RESY / 4; i += 8) {
    uint32_t a = src[i], b = src[i + 1], c = src[i + 2], d = src[i + 3];
    uint32_t e = src[i + 4], f = src[i + 5], g = src[i + 6], h = src[i + 7];
    dst[i] = a; dst[i + 1] = b; dst[i + 2] = c; dst[i + 3] = d;
    dst[i + 4] = e; dst[i + 5] = f; dst[i + 6] = g; dst[i + 7] = h;
  }
  DISPLAY_PRESENT = 1;
}

void DG_DrawFrame(void) {
  uint64_t now = instret();
  if (frames == 0) {
    printf("LDS first frame after %u instructions\n", (unsigned)now);
  } else {
    uint32_t d = (uint32_t)(now - t_last);
    sum_frame += d;
    if (d < min_frame) min_frame = d;
    if (d > max_frame) max_frame = d;
#if MAXFRAMES > 0
    if (frames % 25 == 0) printf("LDS frame %d: %u instructions\n", frames, (unsigned)d);
#endif
  }
  /* a cheap picture checksum so a broken render shows */
  for (int i = 0; i < DOOMGENERIC_RESX * DOOMGENERIC_RESY; i += 97) checksum = checksum * 31 + DG_ScreenBuffer[i];
  present();
#if MAXFRAMES > 0
  if (frames == 100 || frames == 200 || frames == 300 || frames == 1000 || frames == 2000) printf("LDS snap %d\n", frames);
#endif
  if (frames > 1 && frames % 500 == 0) printf("LDS running: %d frames, avg %u instructions per frame\n", frames - 1, (unsigned)(sum_frame / (frames - 1)));
  t_last = now;
  frames++;
#if defined(INTERACTIVE)
  settings_check();
#endif
#if MAXFRAMES > 0
  if (frames > MAXFRAMES) {
    int n = frames - 1;
    printf("LDS summary: %d frames, avg %u, min %u, max %u instructions per frame, heap %u bytes, checksum %x\n",
           n, (unsigned)(sum_frame / n), (unsigned)min_frame, (unsigned)max_frame, (unsigned)lds_heap_used(), (unsigned)checksum);
    exit(0);
  }
#endif
}

/* milliseconds since DG_Init on the RTC */
uint32_t DG_GetTicksMs(void) { return (uint32_t)((lds_rtc_ns() - rtc_base) / 1000000u); }

void DG_SleepMs(uint32_t ms) {
  uint64_t until = lds_rtc_ns() + (uint64_t)ms * 1000000u;
  while (lds_rtc_ns() < until) {
  }
}

/* USB HID keyboard usages (page 7) to doomgeneric keys; 0 = not used */
static unsigned char hid_to_doom(unsigned usage) {
  if (usage >= 0x04 && usage <= 0x1d) return (unsigned char)('a' + (usage - 0x04)); /* a..z */
  if (usage >= 0x1e && usage <= 0x26) return (unsigned char)('1' + (usage - 0x1e)); /* 1..9 */
  if (usage >= 0x3a && usage <= 0x43) return (unsigned char)(KEY_F1 + (usage - 0x3a)); /* F1..F10 */
  switch (usage) {
  case 0x27: return '0';
  case 0x28: return KEY_ENTER;
  case 0x29: return KEY_ESCAPE;
  case 0x2a: return KEY_BACKSPACE;
  case 0x2b: return KEY_TAB;
  case 0x2c: return KEY_USE; /* Space */
  case 0x2d: return KEY_MINUS;
  case 0x2e: return KEY_EQUALS;
  case 0x2f: return '[';
  case 0x30: return ']';
  case 0x31: return '\\';
  case 0x33: return ';';
  case 0x34: return '\'';
  case 0x35: return '`';
  case 0x36: return ',';
  case 0x37: return '.';
  case 0x38: return '/';
  case 0x39: return KEY_CAPSLOCK;
  case 0x44: return KEY_F11;
  case 0x45: return KEY_F12;
  case 0x46: return KEY_PRTSCR;
  case 0x47: return KEY_SCRLCK;
  case 0x48: return KEY_PAUSE;
  case 0x49: return KEY_INS;
  case 0x4a: return KEY_HOME;
  case 0x4b: return KEY_PGUP;
  case 0x4c: return KEY_DEL;
  case 0x4d: return KEY_END;
  case 0x4e: return KEY_PGDN;
  case 0x4f: return KEY_RIGHTARROW;
  case 0x50: return KEY_LEFTARROW;
  case 0x51: return KEY_DOWNARROW;
  case 0x52: return KEY_UPARROW;
  case 0x58: return KEY_ENTER; /* keypad Enter */
  case 0xe0: case 0xe4: return KEY_FIRE; /* Ctrl, as doomgeneric's SDL and X11 ports */
  case 0xe1: case 0xe5: return KEY_RSHIFT; /* Shift: run */
  case 0xe2: case 0xe6: return KEY_LALT; /* Alt: strafe */
  default: return 0;
  }
}

int DG_GetKey(int *pressed, unsigned char *key) {
  for (;;) {
    uint32_t ev = KBD_DATA;
    if (!(ev & KBD_VALID)) return 0;
    unsigned char k = hid_to_doom(ev & 0xff);
    if (k == 0) continue; /* a key Doom has no use for */
    *pressed = (ev & KBD_DOWN) ? 1 : 0;
    *key = k;
    return 1;
  }
}

void DG_SetWindowTitle(const char *title) { (void)title; }

int main(void) {
#ifndef DEMO
#define DEMO "demo1"
#endif
#if defined(INTERACTIVE)
  static char *argv[] = { "doom", "-iwad", "freedoom1.wad", 0 };
#elif defined(NODRAW)
  static char *argv[] = { "doom", "-iwad", "freedoom1.wad", "-timedemo", DEMO, "-nodraw", 0 };
#else
  static char *argv[] = { "doom", "-iwad", "freedoom1.wad", "-timedemo", DEMO, 0 };
#endif
  printf("LDS main at %u instructions\n", (unsigned)instret());
  doomgeneric_Create((int)(sizeof argv / sizeof argv[0]) - 1, argv);
  printf("LDS init done at %u instructions\n", (unsigned)instret());
  for (;;) doomgeneric_Tick();
  return 0;
}
