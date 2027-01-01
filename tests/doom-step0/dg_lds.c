/* SPDX-License-Identifier: GPL-3.0-or-later */
/* doomgeneric platform layer for the Doom step-0 measurement (OS machine, profile V, bare M-mode).
 * DG_DrawFrame counts instructions per frame with minstret; after MAXFRAMES frames it prints a summary and ends. */
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "doomgeneric.h"
#include "i_video.h"

/* frames copied out for the harness: the 320x200 indices and the 256 palette entries at 0x81ff0000 */
#define SNAP_AREA ((uint8_t *)0x81ff0000)

#ifndef MAXFRAMES
#define MAXFRAMES 300
#endif
#ifndef NOMINAL_MIPS
#define NOMINAL_MIPS 15
#endif

uint64_t lds_mtime(void);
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

void DG_Init(void) {}

void DG_DrawFrame(void) {
  uint64_t now = instret();
  if (frames == 0) {
    printf("LDS first frame after %u instructions\n", (unsigned)now);
  } else {
    uint32_t d = (uint32_t)(now - t_last);
    sum_frame += d;
    if (d < min_frame) min_frame = d;
    if (d > max_frame) max_frame = d;
    if (frames % 25 == 0) printf("LDS frame %d: %u instructions\n", frames, (unsigned)d);
  }
  /* a cheap picture checksum so a broken render shows */
  for (int i = 0; i < DOOMGENERIC_RESX * DOOMGENERIC_RESY; i += 97) checksum = checksum * 31 + DG_ScreenBuffer[i];
  if (frames == 100 || frames == 200 || frames == 300 || frames == 1000 || frames == 2000) {
    memcpy(SNAP_AREA, DG_ScreenBuffer, DOOMGENERIC_RESX * DOOMGENERIC_RESY);
    memcpy(SNAP_AREA + DOOMGENERIC_RESX * DOOMGENERIC_RESY, colors, sizeof colors);
    printf("LDS snap %d\n", frames);
  }
  if (frames > 1 && frames % 500 == 0) printf("LDS running: %d frames, avg %u instructions per frame\n", frames - 1, (unsigned)(sum_frame / (frames - 1)));
  t_last = now;
  frames++;
  if (frames > MAXFRAMES) {
    int n = frames - 1;
    printf("LDS summary: %d frames, avg %u, min %u, max %u instructions per frame, heap %u bytes, checksum %x\n",
           n, (unsigned)(sum_frame / n), (unsigned)min_frame, (unsigned)max_frame, (unsigned)lds_heap_used(), (unsigned)checksum);
    exit(0);
  }
}

void DG_SleepMs(uint32_t ms) {
  uint64_t until = lds_mtime() + (uint64_t)ms * NOMINAL_MIPS * 1000;
  while (lds_mtime() < until) {
  }
}

uint32_t DG_GetTicksMs(void) { return (uint32_t)(lds_mtime() / (NOMINAL_MIPS * 1000)); }

int DG_GetKey(int *pressed, unsigned char *key) { (void)pressed; (void)key; return 0; }

void DG_SetWindowTitle(const char *title) { (void)title; }

int main(void) {
#ifndef DEMO
#define DEMO "demo1"
#endif
#ifdef NODRAW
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
