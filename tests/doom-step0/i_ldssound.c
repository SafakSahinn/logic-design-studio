/* SPDX-License-Identifier: GPL-3.0-or-later */
/* doomgeneric sound module for the OS machine (profile V, docs/design/os-machine-sound.md): the game's effects are
 * mixed here, in the program, as the DMX library did on a PC, and the mix goes to the machine's sound output
 * (0x1000_3000) as 16-bit stereo frames at 22,050 Hz: Freedoom's effects are mostly at that rate (44 of its 69 DS*
 * lumps; 22 at Doom's 11,025 Hz, which play each sample twice). The host plays the frames at its audio clock.
 *
 * An effect is a WAD lump (DS*): a DMX header (format 3, the rate, the length), 8-bit unsigned mono samples, the
 * first and last 16 of them padding. Up to 16 channels play at once (Doom uses snd_channels = 8), each with a left and
 * a right volume from the game's volume and separation, as Chocolate Doom's SDL module computes them.
 *
 * The mix is made in the sound output's interrupt, as DMX made it in the Sound Blaster's: when the FIFO is at most
 * half full (2,048 frames queued) the device raises PLIC source 13, and the handler mixes the FIFO up to FILL_TO
 * frames. The game loop is far too uneven for the job on this machine (a frame of a level takes 80-200 ms at
 * 15 MIPS, as long as the whole FIFO at 22,050 Hz); the interrupt comes every 1,024 frames (46 ms) whatever the game
 * is doing. An effect then starts 93-139 ms after the game asks for it. The game's changes to the channels are made
 * with interrupts off: the handler reads the same channels.
 *
 * The music module (os-machine-sound.md §4) turns a song (a MUS lump, D_*) into a Standard MIDI File with
 * doomgeneric's mus2mid and hands it to the same device (MUSIC_ADDR / MUSIC_LEN, then MUSIC_CTRL); the host plays it
 * with a synthesizer of its own, so the music costs the machine nothing while it plays. */
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "doomtype.h"
#include "i_sound.h"
#include "memio.h"
#include "mus2mid.h"
#include "w_wad.h"
#include "z_zone.h"

#define AUDIO_BASE 0x10003000u
#define AUDIO_ID (*(volatile uint32_t *)(AUDIO_BASE + 0x00))
#define AUDIO_RATE (*(volatile uint32_t *)(AUDIO_BASE + 0x04))
#define AUDIO_CTRL (*(volatile uint32_t *)(AUDIO_BASE + 0x08))
#define AUDIO_STATUS (*(volatile uint32_t *)(AUDIO_BASE + 0x0c))
#define AUDIO_DATA (*(volatile uint32_t *)(AUDIO_BASE + 0x10))
#define AUDIO_FIFO 4096
#define AUDIO_IRQ 13
#define MIX_RATE 22050
#define NUM_CHANNELS 16
/* what the handler fills the FIFO to: the interrupt comes at 2,048 queued, so each one mixes at least 1,024 frames */
#define FILL_TO 3072

/* the PLIC's context 0 (M-mode) */
#define PLIC_PRIORITY(s) (*(volatile uint32_t *)(0x0c000000u + 4 * (s)))
#define PLIC_ENABLE0 (*(volatile uint32_t *)0x0c002000u)
#define PLIC_THRESHOLD0 (*(volatile uint32_t *)0x0c200000u)
#define PLIC_CLAIM0 (*(volatile uint32_t *)0x0c200004u)

/* m_config.c binds these when FEATURE_SOUND is on; this module does no sample rate conversion through a library */
int use_libsamplerate = 0;
float libsamplerate_scale = 0.65f;

/* mstatus.MIE off, returning what it was; back on only if it was on */
static inline uint32_t irq_off(void) {
  uint32_t s;
  __asm__ volatile("csrrci %0, mstatus, 8" : "=r"(s) : : "memory");
  return s;
}
static inline void irq_restore(uint32_t s) {
  if (s & 8) __asm__ volatile("csrsi mstatus, 8" : : : "memory");
}

/* one effect, as the lump holds it */
typedef struct {
  const uint8_t *samples;
  uint32_t length;
  uint32_t step; /* 16.16: source samples per output frame (the lump's rate over MIX_RATE) */
} lds_sfx_t;

typedef struct {
  const lds_sfx_t *sfx; /* NULL: the channel is free */
  uint32_t pos;         /* 16.16 into the samples */
  int left, right;      /* 0..254 */
} lds_channel_t;

static lds_channel_t channels[NUM_CHANNELS];
static boolean sound_ready;
static boolean sfx_prefix;
/* interrupts taken and frames mixed in them (for a debugger's look at the handler) */
volatile uint32_t lds_sound_irqs, lds_sound_frames;

static boolean LDS_Init(boolean use_sfx_prefix) {
  if (AUDIO_ID != 0x4c445341u) return false; /* "LDSA": no sound output on this machine */
  sfx_prefix = use_sfx_prefix;
  memset(channels, 0, sizeof channels);
  AUDIO_RATE = MIX_RATE;
  sound_ready = true;
  /* the half-full interrupt to M-mode; the FIFO is empty, so the line is high at once and the first fill comes now */
  PLIC_PRIORITY(AUDIO_IRQ) = 1;
  PLIC_THRESHOLD0 = 0;
  PLIC_ENABLE0 |= 1u << AUDIO_IRQ;
  AUDIO_CTRL = 3; /* on, with the interrupt */
  __asm__ volatile("csrs mie, %0" : : "r"(1u << 11)); /* MEIE */
  __asm__ volatile("csrsi mstatus, 8");
  printf("LDS sound: %d Hz, %d channels, mixed in the interrupt\n", MIX_RATE, NUM_CHANNELS);
  return true;
}

static void LDS_Shutdown(void) {
  if (!sound_ready) return;
  uint32_t s = irq_off();
  AUDIO_CTRL = 0;
  PLIC_ENABLE0 &= ~(1u << AUDIO_IRQ);
  sound_ready = false;
  irq_restore(s);
}

static int LDS_GetSfxLumpNum(sfxinfo_t *sfx) {
  char name[9];
  if (sfx->link) sfx = sfx->link;
  if (sfx_prefix) snprintf(name, sizeof name, "ds%s", sfx->name);
  else snprintf(name, sizeof name, "%s", sfx->name);
  return W_GetNumForName(name);
}

/* The effect's samples from its lump, once (NULL: not a sound DMX would play) */
static const lds_sfx_t *cache(sfxinfo_t *sfxinfo) {
  if (sfxinfo->driver_data) return sfxinfo->driver_data;
  int lump = sfxinfo->lumpnum;
  const uint8_t *data = W_CacheLumpNum(lump, PU_STATIC);
  uint32_t lumplen = (uint32_t)W_LumpLength(lump);
  if (lumplen < 8 || data[0] != 3 || data[1] != 0) return NULL;
  uint32_t rate = (uint32_t)(data[3] << 8 | data[2]);
  uint32_t length = (uint32_t)data[7] << 24 | (uint32_t)data[6] << 16 | (uint32_t)data[5] << 8 | data[4];
  /* as DMX (and i_sdlsound.c): too long for its lump, or 48 samples or fewer, is not a sound */
  if (length > lumplen - 8 || length <= 48 || rate == 0) return NULL;
  lds_sfx_t *s = Z_Malloc(sizeof *s, PU_STATIC, 0);
  s->samples = data + 8 + 16; /* DMX skips the first and the last 16 */
  s->length = length - 32;
  s->step = (uint32_t)(((uint64_t)rate << 16) / MIX_RATE);
  sfxinfo->driver_data = s;
  return s;
}

static void set_params(lds_channel_t *ch, int vol, int sep) {
  int left = ((254 - sep) * vol) / 127, right = (sep * vol) / 127;
  ch->left = left < 0 ? 0 : left > 254 ? 254 : left;
  ch->right = right < 0 ? 0 : right > 254 ? 254 : right;
}

static void LDS_UpdateSoundParams(int handle, int vol, int sep) {
  if (!sound_ready || handle < 0 || handle >= NUM_CHANNELS) return;
  uint32_t s = irq_off();
  set_params(&channels[handle], vol, sep);
  irq_restore(s);
}

static int LDS_StartSound(sfxinfo_t *sfxinfo, int channel, int vol, int sep) {
  if (!sound_ready || channel < 0 || channel >= NUM_CHANNELS) return -1;
  const lds_sfx_t *sfx = cache(sfxinfo);
  if (!sfx) return -1;
  uint32_t s = irq_off();
  channels[channel].sfx = sfx;
  channels[channel].pos = 0;
  set_params(&channels[channel], vol, sep);
  irq_restore(s);
  return channel;
}

static void LDS_StopSound(int handle) {
  if (handle < 0 || handle >= NUM_CHANNELS) return;
  uint32_t s = irq_off();
  channels[handle].sfx = NULL;
  irq_restore(s);
}

static boolean LDS_SoundIsPlaying(int handle) {
  return sound_ready && handle >= 0 && handle < NUM_CHANNELS && channels[handle].sfx != NULL;
}

/* The channels playing now, for one fill (most frames mix none or one) */
static lds_channel_t *active[NUM_CHANNELS];
static int active_n;

/* One frame of the mix: the channels' samples (centred on 0) times their volumes, halved so eight loud ones rarely
 * clip, clipped to 16 bits */
static uint32_t mix_frame(void) {
  int32_t l = 0, r = 0;
  for (int c = 0; c < active_n; c++) {
    lds_channel_t *ch = active[c];
    const lds_sfx_t *s = ch->sfx;
    if (!s) continue;
    uint32_t i = ch->pos >> 16;
    if (i >= s->length) {
      ch->sfx = NULL;
      continue;
    }
    int32_t x = (int32_t)s->samples[i] - 128;
    l += x * ch->left;
    r += x * ch->right;
    ch->pos += s->step;
  }
  l >>= 1;
  r >>= 1;
  if (l > 32767) l = 32767; else if (l < -32768) l = -32768;
  if (r > 32767) r = 32767; else if (r < -32768) r = -32768;
  return (uint32_t)(uint16_t)l | (uint32_t)(uint16_t)r << 16;
}

/* Mixes the FIFO up to FILL_TO frames (in the interrupt: nothing else touches the channels meanwhile) */
static void fill(void) {
  uint32_t queued = AUDIO_FIFO - (AUDIO_STATUS & 0xffffu);
  if (queued >= FILL_TO) return;
  active_n = 0;
  for (int c = 0; c < NUM_CHANNELS; c++)
    if (channels[c].sfx) active[active_n++] = &channels[c];
  lds_sound_frames += FILL_TO - queued;
  if (active_n == 0)
    for (; queued < FILL_TO; queued++) AUDIO_DATA = 0;
  else
    for (; queued < FILL_TO; queued++) AUDIO_DATA = mix_frame();
}

/* libc.c's trap handler: a machine external interrupt. Claims it, fills for the sound output's, completes it */
void lds_external_irq(void) {
  uint32_t id = PLIC_CLAIM0;
  if (id == AUDIO_IRQ) {
    lds_sound_irqs++;
    if (sound_ready) fill();
  }
  if (id) PLIC_CLAIM0 = id;
}

/* Nothing to do in the game loop: the interrupt keeps the FIFO filled */
static void LDS_Update(void) {}

static void LDS_PrecacheSounds(sfxinfo_t *sounds, int num_sounds) {
  (void)sounds;
  (void)num_sounds; /* the effects are read from their lumps when they first play */
}

static snddevice_t sound_devices[] = { SNDDEVICE_SB, SNDDEVICE_PAS, SNDDEVICE_GUS, SNDDEVICE_WAVEBLASTER, SNDDEVICE_SOUNDCANVAS, SNDDEVICE_AWE32 };

sound_module_t DG_sound_module = {
  sound_devices,
  sizeof sound_devices / sizeof sound_devices[0],
  LDS_Init,
  LDS_Shutdown,
  LDS_GetSfxLumpNum,
  LDS_Update,
  LDS_UpdateSoundParams,
  LDS_StartSound,
  LDS_StopSound,
  LDS_SoundIsPlaying,
  LDS_PrecacheSounds,
};

/* ---- music */
#define MUSIC_ADDR (*(volatile uint32_t *)(AUDIO_BASE + 0x20))
#define MUSIC_LEN (*(volatile uint32_t *)(AUDIO_BASE + 0x24))
#define MUSIC_CTRL (*(volatile uint32_t *)(AUDIO_BASE + 0x28))
#define MUSIC_VOLUME (*(volatile uint32_t *)(AUDIO_BASE + 0x2c))

/* a registered song: the MIDI file (in the memory file that holds it) */
typedef struct {
  MEMFILE *mem; /* NULL: the song was a MIDI file already, `data` is the WAD's */
  const void *data;
  size_t len;
} lds_song_t;

static boolean music_ready;

static boolean M_Init(void) {
  music_ready = AUDIO_ID == 0x4c445341u;
  if (music_ready) MUSIC_VOLUME = 127;
  return music_ready;
}

static void M_Shutdown(void) {
  if (music_ready) MUSIC_CTRL = 0;
}

/* Doom's music volume is 0 .. 127 already */
static void M_SetVolume(int volume) {
  if (music_ready) MUSIC_VOLUME = (uint32_t)(volume < 0 ? 0 : volume > 127 ? 127 : volume);
}

static void M_Pause(void) {
  if (music_ready) MUSIC_CTRL = 3;
}

static void M_Resume(void) {
  if (music_ready) MUSIC_CTRL = 4;
}

/* A MUS lump becomes a MIDI file here, once per song (a MIDI lump is handed over as it is) */
static void *M_Register(void *data, int len) {
  if (!music_ready || len < 4) return NULL;
  lds_song_t *s = Z_Malloc(sizeof *s, PU_STATIC, 0);
  if (!memcmp(data, "MThd", 4)) {
    s->mem = NULL;
    s->data = data;
    s->len = (size_t)len;
    return s;
  }
  MEMFILE *in = mem_fopen_read(data, (size_t)len), *out = mem_fopen_write();
  /* (mus2mid returns true on an error) */
  boolean bad = mus2mid(in, out);
  mem_fclose(in);
  if (bad) {
    mem_fclose(out);
    Z_Free(s);
    return NULL;
  }
  void *buf;
  size_t n;
  mem_get_buf(out, &buf, &n);
  s->mem = out;
  s->data = buf;
  s->len = n;
  printf("LDS music: a song of %d bytes as MIDI, %u bytes\n", len, (unsigned)n);
  return s;
}

static void M_Unregister(void *handle) {
  lds_song_t *s = handle;
  if (!s) return;
  if (s->mem) mem_fclose(s->mem);
  Z_Free(s);
}

/* The device copies the file at the MUSIC_CTRL write: the song can go after it */
static void M_Play(void *handle, boolean looping) {
  const lds_song_t *s = handle;
  if (!music_ready || !s) return;
  MUSIC_ADDR = (uint32_t)(uintptr_t)s->data;
  MUSIC_LEN = (uint32_t)s->len;
  MUSIC_CTRL = looping ? 2 : 1;
}

static void M_Stop(void) {
  if (music_ready) MUSIC_CTRL = 0;
}

static boolean M_IsPlaying(void) {
  return music_ready && (MUSIC_CTRL & 3) != 0;
}

static void M_Poll(void) {}

music_module_t DG_music_module = {
  sound_devices,
  sizeof sound_devices / sizeof sound_devices[0],
  M_Init,
  M_Shutdown,
  M_SetVolume,
  M_Pause,
  M_Resume,
  M_Register,
  M_Unregister,
  M_Play,
  M_Stop,
  M_IsPlaying,
  M_Poll,
};
