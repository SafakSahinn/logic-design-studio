/* SPDX-License-Identifier: GPL-3.0-or-later */
/* Minimal freestanding libc for the Doom step-0 measurement on the OS machine (profile V, bare M-mode).
 * Console on the 16550, one read-only memory file (the WAD the harness placed in RAM), a bump allocator. */
#include <stdint.h>
#include <stddef.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ctype.h>
#include <errno.h>
#include <unistd.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <math.h>

int errno;

/* ------------------------------------------------------------------ console */
#define UART ((volatile uint8_t *)0x10000000)
static int uart_ready;
static void uart_put(char c) {
  if (!uart_ready) {
    UART[3] = 0x80; UART[0] = 2; UART[1] = 0; UART[3] = 0x03; /* 115200 8N1 */
    uart_ready = 1;
  }
  if (c == '\n') uart_put('\r');
  while (!(UART[5] & 0x20)) {
  }
  UART[0] = (uint8_t)c;
}

/* ------------------------------------------------------------------ memory */
extern char __heap_start[], __heap_end[];
static char *brk_ptr = __heap_start;
typedef struct { size_t size; size_t pad; } hdr_t;
void *malloc(size_t n) {
  n = (n + 15) & ~(size_t)15;
  if (brk_ptr + sizeof(hdr_t) + n > __heap_end) { errno = ENOMEM; return NULL; }
  hdr_t *h = (hdr_t *)brk_ptr;
  h->size = n;
  brk_ptr += sizeof(hdr_t) + n;
  return h + 1;
}
void free(void *p) { (void)p; }
void *calloc(size_t n, size_t s) { void *p = malloc(n * s); if (p) memset(p, 0, n * s); return p; }
void *realloc(void *p, size_t n) {
  if (!p) return malloc(n);
  hdr_t *h = (hdr_t *)p - 1;
  if (n <= h->size) return p;
  void *q = malloc(n);
  if (q) memcpy(q, p, h->size);
  return q;
}
size_t lds_heap_used(void) { return (size_t)(brk_ptr - __heap_start); }

/* ------------------------------------------------------------------ string */
void *memcpy(void *d, const void *s, size_t n) {
  uint8_t *dp = d; const uint8_t *sp = s;
  if ((((uintptr_t)dp | (uintptr_t)sp) & 3) == 0) {
    while (n >= 16) { ((uint32_t *)dp)[0] = ((const uint32_t *)sp)[0]; ((uint32_t *)dp)[1] = ((const uint32_t *)sp)[1];
      ((uint32_t *)dp)[2] = ((const uint32_t *)sp)[2]; ((uint32_t *)dp)[3] = ((const uint32_t *)sp)[3]; dp += 16; sp += 16; n -= 16; }
    while (n >= 4) { *(uint32_t *)dp = *(const uint32_t *)sp; dp += 4; sp += 4; n -= 4; }
  }
  while (n--) *dp++ = *sp++;
  return d;
}
void *memmove(void *d, const void *s, size_t n) {
  uint8_t *dp = d; const uint8_t *sp = s;
  if (dp == sp || n == 0) return d;
  if (dp < sp || dp >= sp + n) return memcpy(d, s, n);
  dp += n; sp += n;
  while (n--) *--dp = *--sp;
  return d;
}
void *memset(void *d, int c, size_t n) {
  uint8_t *dp = d; uint8_t b = (uint8_t)c;
  while (n && ((uintptr_t)dp & 3)) { *dp++ = b; n--; }
  uint32_t w = b * 0x01010101u;
  while (n >= 16) { ((uint32_t *)dp)[0] = w; ((uint32_t *)dp)[1] = w; ((uint32_t *)dp)[2] = w; ((uint32_t *)dp)[3] = w; dp += 16; n -= 16; }
  while (n >= 4) { *(uint32_t *)dp = w; dp += 4; n -= 4; }
  while (n--) *dp++ = b;
  return d;
}
int memcmp(const void *a, const void *b, size_t n) {
  const uint8_t *x = a, *y = b;
  for (; n; n--, x++, y++) if (*x != *y) return *x - *y;
  return 0;
}
void *memchr(const void *s, int c, size_t n) {
  const uint8_t *p = s;
  for (; n; n--, p++) if (*p == (uint8_t)c) return (void *)p;
  return NULL;
}
size_t strlen(const char *s) { const char *p = s; while (*p) p++; return (size_t)(p - s); }
char *strcpy(char *d, const char *s) { char *r = d; while ((*d++ = *s++)) {} return r; }
char *strncpy(char *d, const char *s, size_t n) {
  size_t i = 0;
  for (; i < n && s[i]; i++) d[i] = s[i];
  for (; i < n; i++) d[i] = 0;
  return d;
}
char *strcat(char *d, const char *s) { strcpy(d + strlen(d), s); return d; }
char *strncat(char *d, const char *s, size_t n) {
  char *p = d + strlen(d);
  while (n-- && *s) *p++ = *s++;
  *p = 0;
  return d;
}
int strcmp(const char *a, const char *b) { while (*a && *a == *b) { a++; b++; } return (uint8_t)*a - (uint8_t)*b; }
int strncmp(const char *a, const char *b, size_t n) {
  for (; n; n--, a++, b++) { if (*a != *b || !*a) return (uint8_t)*a - (uint8_t)*b; }
  return 0;
}
int strcasecmp(const char *a, const char *b) {
  while (*a && tolower((uint8_t)*a) == tolower((uint8_t)*b)) { a++; b++; }
  return tolower((uint8_t)*a) - tolower((uint8_t)*b);
}
int strncasecmp(const char *a, const char *b, size_t n) {
  for (; n; n--, a++, b++) {
    int x = tolower((uint8_t)*a), y = tolower((uint8_t)*b);
    if (x != y || !x) return x - y;
  }
  return 0;
}
char *strchr(const char *s, int c) { for (;; s++) { if (*s == (char)c) return (char *)s; if (!*s) return NULL; } }
char *strrchr(const char *s, int c) { const char *r = NULL; for (;; s++) { if (*s == (char)c) r = s; if (!*s) return (char *)r; } }
char *strstr(const char *h, const char *n) {
  size_t l = strlen(n);
  if (!l) return (char *)h;
  for (; *h; h++) if (!strncmp(h, n, l)) return (char *)h;
  return NULL;
}
char *strdup(const char *s) { size_t l = strlen(s) + 1; char *p = malloc(l); if (p) memcpy(p, s, l); return p; }
char *strerror(int e) { (void)e; return "error"; }
size_t strspn(const char *s, const char *a) { size_t n = 0; while (s[n] && strchr(a, s[n])) n++; return n; }
size_t strcspn(const char *s, const char *r) { size_t n = 0; while (s[n] && !strchr(r, s[n])) n++; return n; }
char *strtok(char *s, const char *d) {
  static char *save;
  if (!s) s = save;
  if (!s) return NULL;
  s += strspn(s, d);
  if (!*s) { save = NULL; return NULL; }
  char *e = s + strcspn(s, d);
  if (*e) { *e = 0; save = e + 1; } else save = NULL;
  return s;
}

/* ------------------------------------------------------------------ numbers */
long strtol(const char *s, char **end, int base) {
  while (isspace((uint8_t)*s)) s++;
  int neg = 0;
  if (*s == '-' || *s == '+') neg = *s++ == '-';
  if ((base == 0 || base == 16) && s[0] == '0' && (s[1] == 'x' || s[1] == 'X')) { s += 2; base = 16; }
  else if (base == 0 && s[0] == '0') base = 8;
  else if (base == 0) base = 10;
  long v = 0;
  for (;; s++) {
    int d;
    if (isdigit((uint8_t)*s)) d = *s - '0';
    else if (isalpha((uint8_t)*s)) d = tolower((uint8_t)*s) - 'a' + 10;
    else break;
    if (d >= base) break;
    v = v * base + d;
  }
  if (end) *end = (char *)s;
  return neg ? -v : v;
}
unsigned long strtoul(const char *s, char **end, int base) { return (unsigned long)strtol(s, end, base); }
int atoi(const char *s) { return (int)strtol(s, NULL, 10); }
long atol(const char *s) { return strtol(s, NULL, 10); }
double strtod(const char *s, char **end) {
  long ip = strtol(s, (char **)&s, 10);
  double v = (double)ip, f = 0.1;
  if (*s == '.') for (s++; isdigit((uint8_t)*s); s++, f *= 0.1) v += (ip < 0 ? -1 : 1) * (*s - '0') * f;
  if (end) *end = (char *)s;
  return v;
}
double atof(const char *s) { return strtod(s, NULL); }
int abs(int x) { return x < 0 ? -x : x; }
long labs(long x) { return x < 0 ? -x : x; }
char *getenv(const char *n) { (void)n; return NULL; }
int system(const char *c) { (void)c; return -1; }
static unsigned rnd = 1;
int rand(void) { rnd = rnd * 1103515245u + 12345u; return (int)((rnd >> 1) & RAND_MAX); }
void srand(unsigned s) { rnd = s; }
void qsort(void *base, size_t n, size_t size, int (*cmp)(const void *, const void *)) {
  /* insertion sort: Doom sorts little */
  uint8_t *b = base, tmp[64];
  for (size_t i = 1; i < n; i++)
    for (size_t j = i; j > 0 && cmp(b + (j - 1) * size, b + j * size) > 0; j--) {
      for (size_t k = 0; k < size; k += sizeof tmp) {
        size_t c = size - k < sizeof tmp ? size - k : sizeof tmp;
        memcpy(tmp, b + (j - 1) * size + k, c);
        memcpy(b + (j - 1) * size + k, b + j * size + k, c);
        memcpy(b + j * size + k, tmp, c);
      }
    }
}
double fabs(double x) { return x < 0 ? -x : x; }
float fabsf(float x) { return x < 0 ? -x : x; }
double floor(double x) { long i = (long)x; return (double)(i > x ? i - 1 : i); }
double ceil(double x) { long i = (long)x; return (double)(i < x ? i + 1 : i); }
double sqrt(double x) { if (x <= 0) return 0; double r = x > 1 ? x : 1; for (int i = 0; i < 40; i++) r = 0.5 * (r + x / r); return r; }
double pow(double x, double y) {
  long n = (long)y;
  if ((double)n != y) return 0; /* integer powers only: nothing in the measured path needs more */
  double r = 1; int neg = n < 0; if (neg) n = -n;
  while (n--) r *= x;
  return neg ? 1 / r : r;
}

/* ------------------------------------------------------------------ files */
/* kind 1: the WAD, 2: console, 3: sink, 4: a save file in RAM (slot: its ram_files entry, wrote: opened to write) */
struct lds_file { const uint8_t *data; long size, pos; int kind, slot, wrote; };
static FILE con_out = { 0, 0, 0, 2 }, con_in = { 0, 0, 0, 3 };
FILE *stdout = &con_out, *stderr = &con_out, *stdin = &con_in;
#define WAD_HEADER ((volatile uint32_t *)0x81fffff0)   /* magic, length: written by the harness */
#define WAD_DATA ((const uint8_t *)0x82000000)
static FILE handles[8];
static FILE sink = { 0, 0, 0, 3 };

/*
 * Save games (*.dsg) and the settings (*.cfg) are worked on in RAM. Doom writes a save to temp.dsg, then removes the
 * slot's file and renames temp.dsg to it (G_DoSaveGame); the menu reads the slots' descriptions and a load reads one
 * whole. The settings are default.cfg, read at start and written when a menu changes one (dg_lds.c). The RAM files are
 * named by their base name (Doom's names carry its save folder, "./.savegame/"). The allocator never frees, so a
 * removed file keeps its buffer for the next file: the files take at most a few buffers of a save's size. Other files
 * written go nowhere.
 *
 * The machine's save store (0x1000_4000, docs/design/os-machine-sound.md §5) makes them outlive the machine: before
 * the first file operation the *.dsg and *.cfg files it holds are read into RAM files, and each change goes through
 * to it (a write when the file is closed, a remove, a rename as a write and a remove). Without the store they last
 * until the machine is reset, as before.
 */
#define RAM_FILES 16
static struct ram_file { char name[96]; uint8_t *buf; long size, cap; } ram_files[RAM_FILES];
static const char *base_name(const char *name) {
  const char *b = strrchr(name, '/');
  return b ? b + 1 : name;
}
/* A save (*.dsg) or a settings file (*.cfg): kept in RAM and in the save store */
static int is_save(const char *name) {
  size_t n = strlen(name);
  return n > 4 && (!strcasecmp(name + n - 4, ".dsg") || !strcasecmp(name + n - 4, ".cfg")) && n < sizeof ram_files[0].name;
}
static int ram_find(const char *name) {
  name = base_name(name);
  for (int i = 0; i < RAM_FILES; i++)
    if (ram_files[i].name[0] && !strcmp(ram_files[i].name, name)) return i;
  return -1;
}
/* A free entry, the one with the largest buffer first; -1 when all hold files */
static int ram_free(void) {
  int best = -1;
  for (int i = 0; i < RAM_FILES; i++)
    if (!ram_files[i].name[0] && (best < 0 || ram_files[i].cap > ram_files[best].cap)) best = i;
  return best;
}
/* A RAM file's buffer of at least `size` bytes (grown as fwrite grows it); 0 when the heap is full */
static int ram_reserve(struct ram_file *r, long size) {
  if (size <= r->cap) return 1;
  long cap = r->cap ? r->cap : 64 * 1024;
  while (cap < size) cap *= 2;
  uint8_t *b = realloc(r->buf, (size_t)cap);
  if (!b) return 0;
  r->buf = b;
  r->cap = cap;
  return 1;
}

/* ---- the save store: a request block, REQ, GO, RESULT */
#define STORE_ID (*(volatile uint32_t *)0x10004000)
#define STORE_REQ (*(volatile uint32_t *)0x10004004)
#define STORE_GO (*(volatile uint32_t *)0x10004008)
#define STORE_RESULT (*(volatile uint32_t *)0x1000400c)
enum { STORE_LIST, STORE_READ, STORE_WRITE, STORE_REMOVE };
static struct { uint32_t op, buffer, length, out; char name[64]; } store_block;
static int store_state; /* 0: not looked at, 1: there, -1: no store */
static uint32_t store_run(uint32_t op, const char *name, const void *buffer, uint32_t length) {
  store_block.op = op;
  store_block.buffer = (uint32_t)(uintptr_t)buffer;
  store_block.length = length;
  store_block.out = 0;
  memset(store_block.name, 0, sizeof store_block.name);
  if (name) strncpy(store_block.name, base_name(name), sizeof store_block.name - 1);
  STORE_REQ = (uint32_t)(uintptr_t)&store_block;
  STORE_GO = 1;
  return STORE_RESULT;
}
/* Once, before the first file operation: the store's *.dsg and *.cfg files into RAM files */
static void store_load(void) {
  if (store_state) return;
  store_state = STORE_ID == 0x4c445353u ? 1 : -1;
  if (store_state < 0) return;
  static uint8_t list[32 * 68];
  if (store_run(STORE_LIST, 0, list, sizeof list) != 0) return;
  for (uint32_t off = 0; off < store_block.out; off += 68) {
    const char *name = (const char *)list + off;
    uint32_t size = list[off + 64] | list[off + 65] << 8 | list[off + 66] << 16 | (uint32_t)list[off + 67] << 24;
    int i;
    if (!is_save(name) || ram_find(name) >= 0 || (i = ram_free()) < 0) continue;
    struct ram_file *r = &ram_files[i];
    if (!ram_reserve(r, (long)size) || store_run(STORE_READ, name, r->buf, (uint32_t)r->cap) != 0) continue;
    strcpy(r->name, name);
    r->size = (long)size;
    printf("LDS save file %s: %ld bytes from the save store\n", r->name, r->size);
  }
}
static void store_write(const struct ram_file *r) {
  if (store_state > 0) {
    uint32_t e = store_run(STORE_WRITE, r->name, r->buf, (uint32_t)r->size);
    if (e) printf("LDS save store: %s not kept (error %u)\n", r->name, (unsigned)e);
  }
}
static void store_remove(const char *name) {
  if (store_state > 0) store_run(STORE_REMOVE, name, 0, 0);
}

static FILE *handle(FILE init) {
  for (int i = 0; i < 8; i++)
    if (!handles[i].kind) { handles[i] = init; return &handles[i]; }
  errno = EMFILE;
  return NULL;
}

FILE *fopen(const char *name, const char *mode) {
  const char *base = strrchr(name, '/');
  base = base ? base + 1 : name;
  if (mode[0] == 'r' && WAD_HEADER[0] == 0x4c445357u && !strcasecmp(base, "freedoom1.wad"))
    return handle((FILE){ WAD_DATA, (long)WAD_HEADER[1], 0, 1, 0, 0 });
  if (is_save(name)) {
    store_load();
    int i = ram_find(name);
    if (mode[0] == 'r') {
      if (i < 0) { errno = ENOENT; return NULL; }
      return handle((FILE){ 0, ram_files[i].size, 0, 4, i, 0 });
    }
    if (mode[0] == 'w') {
      if (i < 0 && (i = ram_free()) < 0) { errno = ENOSPC; return NULL; }
      strcpy(ram_files[i].name, base_name(name));
      ram_files[i].size = 0;
      return handle((FILE){ 0, 0, 0, 4, i, 1 });
    }
  }
  if (mode[0] == 'w' || mode[0] == 'a') return &sink; /* the config and other files go nowhere */
  errno = ENOENT;
  return NULL;
}
int fclose(FILE *f) {
  if (f->kind == 4 && f->wrote) {
    printf("LDS save file %s: %ld bytes written\n", ram_files[f->slot].name, ram_files[f->slot].size);
    store_write(&ram_files[f->slot]);
  }
  else if (f->kind == 4 && f->pos >= ram_files[f->slot].size) printf("LDS save file %s: %ld bytes read\n", ram_files[f->slot].name, f->pos);
  if (f->kind == 1 || f->kind == 4) f->kind = 0;
  return 0;
}
size_t fread(void *p, size_t s, size_t n, FILE *f) {
  if (f->kind == 4) f->data = ram_files[f->slot].buf, f->size = ram_files[f->slot].size;
  if ((f->kind != 1 && f->kind != 4) || s == 0) return 0;
  long want = (long)(s * n), left = f->size - f->pos;
  if (want > left) want = left - left % (long)s;
  memcpy(p, f->data + f->pos, (size_t)want);
  f->pos += want;
  return (size_t)want / s;
}
size_t fwrite(const void *p, size_t s, size_t n, FILE *f) {
  if (f->kind == 2) { const char *c = p; for (size_t i = 0; i < s * n; i++) uart_put(c[i]); }
  if (f->kind == 4 && f->wrote) {
    struct ram_file *r = &ram_files[f->slot];
    long end = f->pos + (long)(s * n);
    if (!ram_reserve(r, end)) { errno = ENOSPC; return 0; }
    if (f->pos > r->size) memset(r->buf + r->size, 0, (size_t)(f->pos - r->size));
    memcpy(r->buf + f->pos, p, s * n);
    f->pos = end;
    if (end > r->size) r->size = end;
    f->size = r->size;
  }
  return n;
}
int fseek(FILE *f, long off, int whence) {
  if (f->kind == 4) f->size = ram_files[f->slot].size;
  long np = whence == SEEK_SET ? off : whence == SEEK_CUR ? f->pos + off : f->size + off;
  if (np < 0) return -1;
  f->pos = np;
  return 0;
}
long ftell(FILE *f) { return f->pos; }
int fflush(FILE *f) { (void)f; return 0; }
int feof(FILE *f) { if (f->kind == 4) f->size = ram_files[f->slot].size; return f->pos >= f->size; }
int fgetc(FILE *f) {
  if (f->kind == 4) f->data = ram_files[f->slot].buf, f->size = ram_files[f->slot].size;
  if ((f->kind != 1 && f->kind != 4) || f->pos >= f->size) return EOF;
  return f->data[f->pos++];
}
int getc(FILE *f) { return fgetc(f); }
int ungetc(int c, FILE *f) { if (f->pos > 0) f->pos--; return c; }
char *fgets(char *s, int n, FILE *f) {
  int i = 0, c = 0;
  while (i < n - 1 && (c = fgetc(f)) != EOF) { s[i++] = (char)c; if (c == '\n') break; }
  if (i == 0) return NULL;
  s[i] = 0;
  return s;
}
int fputc(int c, FILE *f) {
  if (f->kind == 2) uart_put((char)c);
  else if (f->kind == 4) { char b = (char)c; if (!fwrite(&b, 1, 1, f)) return EOF; }
  return c;
}
int fputs(const char *s, FILE *f) { while (*s) fputc(*s++, f); return 0; }
int putchar(int c) { uart_put((char)c); return c; }
int puts(const char *s) { while (*s) uart_put(*s++); uart_put('\n'); return 0; }
int remove(const char *n) {
  if (is_save(n)) store_load();
  int i = is_save(n) ? ram_find(n) : -1;
  if (i < 0) { errno = ENOENT; return -1; }
  store_remove(ram_files[i].name);
  ram_files[i].name[0] = 0; /* (its buffer stays for the next file) */
  ram_files[i].size = 0;
  return 0;
}
int rename(const char *a, const char *b) {
  if (is_save(a)) store_load();
  int i = is_save(a) && is_save(b) ? ram_find(a) : -1;
  if (i < 0) { errno = ENOENT; return -1; }
  int j = ram_find(b);
  if (j >= 0 && j != i) remove(b);
  store_remove(ram_files[i].name);
  strcpy(ram_files[i].name, base_name(b));
  store_write(&ram_files[i]);
  return 0;
}
void setbuf(FILE *f, char *b) { (void)f; (void)b; }
int setvbuf(FILE *f, char *b, int m, size_t s) { (void)f; (void)b; (void)m; (void)s; return 0; }
int access(const char *p, int m) { (void)m; FILE *f = fopen(p, "r"); if (!f) return -1; fclose(f); return 0; }
int unlink(const char *p) { return remove(p); }
int isatty(int fd) { (void)fd; return 0; }
int stat(const char *p, struct stat *s) { FILE *f = fopen(p, "r"); if (!f) return -1; s->st_size = f->size; s->st_mode = 0100000; fclose(f); return 0; }
int mkdir(const char *p, mode_t m) { (void)p; (void)m; return 0; }
int open(const char *p, int flags, ...) { (void)p; (void)flags; return -1; }

/* ------------------------------------------------------------------ scanf */
/*
 * What Doom reads with it: the numbers of its settings (m_config.c's "%x" and "%i", m_misc.c's " 0x%x", " 0%o", " %d")
 * and dg_lds.c's lines of default.cfg ("%79s %99[^\n]"). Conversions: d i u o x X, s, c, [set] (with ^ and a leading ]), n, % ; a width, * to
 * skip, the size letters ignored (int and long are one size here). No floats: Doom reads those with atof.
 */
typedef struct { const char *s; FILE *f; int n; } in_t;
static int in_get(in_t *in) {
  int c = in->f ? fgetc(in->f) : *in->s ? (uint8_t)*in->s++ : EOF;
  if (c != EOF) in->n++;
  return c;
}
static void in_unget(in_t *in, int c) {
  if (c == EOF) return;
  in->n--;
  if (in->f) ungetc(c, in->f); else in->s--;
}
static int digit_of(int c, int base) {
  int d = isdigit(c) ? c - '0' : isalpha(c) ? tolower(c) - 'a' + 10 : 99;
  return d < base ? d : -1;
}
static int vscan(in_t *in, const char *fmt, va_list ap) {
  int got = 0, c = 0;
/* a matching failure gives the conversions so far; an input failure before the first one gives EOF */
#define SCAN_FAIL return c == EOF && !got ? EOF : got
  for (; *fmt; fmt++) {
    if (isspace((uint8_t)*fmt)) {
      while ((c = in_get(in)) != EOF && isspace(c)) {}
      in_unget(in, c);
      continue;
    }
    if (*fmt != '%' || fmt[1] == '%') {
      if (*fmt == '%') {
        fmt++;
        while ((c = in_get(in)) != EOF && isspace(c)) {}
      } else c = in_get(in);
      if (c != (uint8_t)*fmt) { in_unget(in, c); SCAN_FAIL; }
      continue;
    }
    fmt++;
    int skip = 0, width = 0;
    if (*fmt == '*') { skip = 1; fmt++; }
    while (isdigit((uint8_t)*fmt)) width = width * 10 + (*fmt++ - '0');
    while (*fmt == 'l' || *fmt == 'h' || *fmt == 'z' || *fmt == 'j' || *fmt == 't') fmt++;
    const char conv = *fmt;
    if (!conv) break;
    if (conv == 'n') { if (!skip) *va_arg(ap, int *) = in->n; continue; }
    if (conv != 'c' && conv != '[') {
      while ((c = in_get(in)) != EOF && isspace(c)) {}
      in_unget(in, c);
    }
    if (conv == 's' || conv == 'c' || conv == '[') {
      const char *set = 0;
      size_t set_len = 0;
      int negate = 0;
      if (conv == '[') {
        fmt++;
        if (*fmt == '^') { negate = 1; fmt++; }
        set = fmt;
        if (*fmt == ']') fmt++;
        while (*fmt && *fmt != ']') fmt++;
        if (!*fmt) return got;
        set_len = (size_t)(fmt - set);
      }
      if (!width) width = conv == 'c' ? 1 : 0x7fffffff;
      char *out = skip ? 0 : va_arg(ap, char *);
      int k = 0;
      while (k < width && (c = in_get(in)) != EOF) {
        int take = conv == 'c' || (conv == 's' ? !isspace(c) : (memchr(set, c, set_len) != 0) != negate);
        if (!take) { in_unget(in, c); break; }
        if (out) out[k] = (char)c;
        k++;
      }
      if (!k) SCAN_FAIL;
      if (out && conv != 'c') out[k] = 0;
      if (out) got++;
      continue;
    }
    int base = conv == 'd' || conv == 'u' ? 10 : conv == 'x' || conv == 'X' ? 16 : conv == 'o' ? 8 : conv == 'i' ? 0 : -1;
    if (base < 0) return got;
    if (!width) width = 0x7fffffff;
    int k = 0, digits = 0, neg = 0;
    unsigned long v = 0;
    c = in_get(in);
    if (k < width && (c == '-' || c == '+')) { neg = c == '-'; k++; c = in_get(in); }
    if (k < width && c == '0' && (base == 0 || base == 16)) {
      k++, digits++;
      c = in_get(in);
      if (k < width && (c == 'x' || c == 'X')) { k++; base = 16; c = in_get(in); }
      else if (base == 0) base = 8;
    }
    if (base == 0) base = 10;
    for (int d; k < width && c != EOF && (d = digit_of(c, base)) >= 0; k++, digits++, c = in_get(in)) v = v * (unsigned)base + (unsigned)d;
    in_unget(in, c);
    if (!digits) SCAN_FAIL;
    if (!skip) { *va_arg(ap, int *) = (int)(neg ? 0 - v : v); got++; }
  }
#undef SCAN_FAIL
  return got;
}
int vsscanf(const char *s, const char *fmt, va_list ap) { in_t in = { s, 0, 0 }; return vscan(&in, fmt, ap); }
int sscanf(const char *s, const char *fmt, ...) { va_list ap; va_start(ap, fmt); int r = vsscanf(s, fmt, ap); va_end(ap); return r; }
int fscanf(FILE *f, const char *fmt, ...) { va_list ap; va_start(ap, fmt); in_t in = { 0, f, 0 }; int r = vscan(&in, fmt, ap); va_end(ap); return r; }

/* ------------------------------------------------------------------ printf */
typedef struct { char *buf; size_t cap, len; FILE *f; } out_t;
static void out_c(out_t *o, char c) {
  if (o->f) fputc(c, o->f);
  else if (o->len + 1 < o->cap) o->buf[o->len] = c;
  o->len++;
}
int vsnprintf_impl(out_t *o, const char *fmt, va_list ap) {
  for (; *fmt; fmt++) {
    if (*fmt != '%') { out_c(o, *fmt); continue; }
    fmt++;
    int left = 0, zero = 0, plus = 0, space = 0, width = 0, prec = -1, lng = 0;
    for (;; fmt++) {
      if (*fmt == '-') left = 1; else if (*fmt == '0') zero = 1; else if (*fmt == '+') plus = 1;
      else if (*fmt == ' ') space = 1; else if (*fmt == '#') {} else break;
    }
    if (*fmt == '*') { width = va_arg(ap, int); if (width < 0) { left = 1; width = -width; } fmt++; }
    else while (isdigit((uint8_t)*fmt)) width = width * 10 + (*fmt++ - '0');
    if (*fmt == '.') {
      fmt++; prec = 0;
      if (*fmt == '*') { prec = va_arg(ap, int); fmt++; }
      else while (isdigit((uint8_t)*fmt)) prec = prec * 10 + (*fmt++ - '0');
    }
    while (*fmt == 'l' || *fmt == 'h' || *fmt == 'z' || *fmt == 'j' || *fmt == 't') { if (*fmt == 'l') lng++; fmt++; }
    char tmp[40]; const char *s = tmp; int n = 0, neg = 0;
    switch (*fmt) {
      case 'd': case 'i': case 'u': case 'x': case 'X': case 'o': case 'p': {
        unsigned long long v; int base = 10;
        if (*fmt == 'p') { v = (uintptr_t)va_arg(ap, void *); base = 16; }
        else if (*fmt == 'd' || *fmt == 'i') {
          long long sv = lng >= 2 ? va_arg(ap, long long) : lng ? va_arg(ap, long) : va_arg(ap, int);
          if (sv < 0) { neg = 1; v = (unsigned long long)-sv; } else v = (unsigned long long)sv;
        } else {
          v = lng >= 2 ? va_arg(ap, unsigned long long) : lng ? va_arg(ap, unsigned long) : va_arg(ap, unsigned);
          base = *fmt == 'o' ? 8 : *fmt == 'u' ? 10 : 16;
        }
        const char *dig = *fmt == 'X' ? "0123456789ABCDEF" : "0123456789abcdef";
        char rev[24]; int r = 0;
        do { rev[r++] = dig[v % base]; v /= base; } while (v);
        while (r < prec) rev[r++] = '0';
        if (neg) tmp[n++] = '-'; else if (plus) tmp[n++] = '+'; else if (space) tmp[n++] = ' ';
        int signlen = n;
        if (zero && !left && prec < 0) while (r + signlen < width) rev[r++] = '0';
        while (r) tmp[n++] = rev[--r];
        break;
      }
      case 'f': case 'g': case 'e': {
        double d = va_arg(ap, double);
        if (d < 0) { tmp[n++] = '-'; d = -d; }
        if (prec < 0) prec = 6;
        unsigned long ip = (unsigned long)d; double fr = d - (double)ip;
        char rev[24]; int r = 0;
        do { rev[r++] = (char)('0' + ip % 10); ip /= 10; } while (ip);
        while (r) tmp[n++] = rev[--r];
        if (prec) { tmp[n++] = '.'; for (int i = 0; i < prec && n < 38; i++) { fr *= 10; int dd = (int)fr; tmp[n++] = (char)('0' + dd); fr -= dd; } }
        break;
      }
      case 'c': tmp[n++] = (char)va_arg(ap, int); break;
      case 's': s = va_arg(ap, const char *); if (!s) s = "(null)"; n = (int)strlen(s); if (prec >= 0 && n > prec) n = prec; break;
      case '%': tmp[n++] = '%'; break;
      default: tmp[n++] = '%'; tmp[n++] = *fmt; break;
    }
    int pad = width > n ? width - n : 0;
    if (!left) while (pad--) out_c(o, ' ');
    for (int i = 0; i < n; i++) out_c(o, s[i]);
    if (left) while (pad-- > 0) out_c(o, ' ');
    if (!*fmt) break;
  }
  if (!o->f && o->cap) o->buf[o->len < o->cap ? o->len : o->cap - 1] = 0;
  return (int)o->len;
}
int vsnprintf(char *s, size_t n, const char *fmt, va_list ap) { out_t o = { s, n, 0, 0 }; return vsnprintf_impl(&o, fmt, ap); }
int vsprintf(char *s, const char *fmt, va_list ap) { return vsnprintf(s, (size_t)-1 >> 1, fmt, ap); }
int vfprintf(FILE *f, const char *fmt, va_list ap) { out_t o = { 0, 0, 0, f }; return vsnprintf_impl(&o, fmt, ap); }
int vprintf(const char *fmt, va_list ap) { return vfprintf(stdout, fmt, ap); }
int snprintf(char *s, size_t n, const char *fmt, ...) { va_list ap; va_start(ap, fmt); int r = vsnprintf(s, n, fmt, ap); va_end(ap); return r; }
int sprintf(char *s, const char *fmt, ...) { va_list ap; va_start(ap, fmt); int r = vsprintf(s, fmt, ap); va_end(ap); return r; }
int fprintf(FILE *f, const char *fmt, ...) { va_list ap; va_start(ap, fmt); int r = vfprintf(f, fmt, ap); va_end(ap); return r; }
int printf(const char *fmt, ...) { va_list ap; va_start(ap, fmt); int r = vfprintf(stdout, fmt, ap); va_end(ap); return r; }

/* ------------------------------------------------------------------ process */
void _exit(int code) __attribute__((noreturn));
/* exit() is crt0-v.S's */
void abort(void) { puts("abort"); _exit(99); }
int atexit(void (*fn)(void)) { (void)fn; return 0; }
void lds_assert_fail(const char *e, const char *f, int l) { printf("assert %s at %s:%d\n", e, f, l); _exit(98); }
/* the goldfish RTC of profile V: nanoseconds since 1970; reading TIME_LOW latches TIME_HIGH */
#define RTC_TIME_LOW (*(volatile uint32_t *)0x00101000)
#define RTC_TIME_HIGH (*(volatile uint32_t *)0x00101004)
uint64_t lds_rtc_ns(void) {
  uint32_t lo = RTC_TIME_LOW;
  uint32_t hi = RTC_TIME_HIGH;
  return ((uint64_t)hi << 32) | lo;
}
int gettimeofday(struct timeval *tv, void *tz) { (void)tz; uint64_t us = lds_rtc_ns() / 1000; tv->tv_sec = (long)(us / 1000000); tv->tv_usec = (long)(us % 1000000); return 0; }
unsigned sleep(unsigned s) { (void)s; return 0; }
int usleep(unsigned us) { (void)us; return 0; }
/* A machine external interrupt goes to the sound module (i_ldssound.c: the sound output's half-full interrupt through
 * the PLIC); any other trap ends the program */
void lds_external_irq(void);
void trap_c(unsigned mcause) {
  if (mcause == 0x8000000bu) { lds_external_irq(); return; }
  printf("trap mcause=%x\n", mcause);
  _exit(97);
}
