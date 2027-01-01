// The Mini RTOS sample (samples.ts): the cooperative scheduler of toolchain/rv32i/lds_task.h running a shell on the
// UART of the "RV32I + UART Terminal" preset (src/presets/rv32i/uartConsole.ts) beside a counter, a blinking pair of
// digits and a prime search, so the Terminal answers while the other tasks go on. tests/rv32i-c (run.ts) types at it
// on Rv32imCore, tests/rv32i-games (miniRtos.ts) on the circuit.
export const MINI_RTOS_C = String.raw`// Mini RTOS: a cooperative scheduler (lds_task.h) runs five tasks on the RV32I template. A shell on the UART
// (type on the TERMINAL part: click its screen first, or double-click it for its window), a counter on the right
// four digits of OUT, a blinking pair of digits on the left, the seconds in between, and a search for prime numbers.
// Needs the "RV32I + UART Terminal" circuit (Presets, Processors). Try: help, ps, kill 2, ps, start count, uptime.
//
// Each task gives the processor up by itself: task_yield(), task_sleep_ms() or waiting for the UART. The shell's
// output and input wait by yielding (tput, tgetc below), so a long listing does not stop the other tasks.
#include "uart.h"
#include "lds_task.h"

extern char __bss_end[], __stack_top[];

// ---- output and input that let the other tasks run while they wait ----

// One byte to the UART. While its FIFO is full the shell waits (a byte leaves every 40 cycles), but once it has had
// 50 ms of the processor, the other tasks get a turn: a long listing does not stop them.
static int tput(int c) {
  while (!(UART_STATUS & UART_TXRDY)) task_yield_after(LDS_TASK_HZ / 20u);
  UART_DATA = (unsigned int)c & 0xffu;
  task_yield_after(LDS_TASK_HZ / 20u);
  return c & 0xff;
}

__attribute__((format(printf, 1, 2))) static void tprintf(const char *fmt, ...) {
  __builtin_va_list ap;
  __builtin_va_start(ap, fmt);
  lds_vprintf(tput, fmt, ap);
  __builtin_va_end(ap);
}

// The next byte from the UART: while none waits, the other tasks run
static int tgetc(void) {
  int c;
  while ((c = uart_poll()) < 0) task_yield();
  return c;
}

// ---- the tasks on the hex digits: each owns some digits of OUT ----

static unsigned int shown;
static void show(unsigned int mask, unsigned int value) {
  shown = (shown & ~mask) | (value & mask);
  out(shown);
}

// One more in BCD (a decimal digit a hex digit: 0x0999 + 1 = 0x1000), from 0 again after last. No division:
// RV32I has none, and the run-time's is slow.
static unsigned int bcd_next(unsigned int v, unsigned int last) {
  if (v == last) return 0;
  v++;
  for (unsigned int shift = 0; shift < 28 && ((v >> shift) & 0xfu) == 0xau; shift += 4) v += 6u << shift;
  return v;
}

// digits 3:0: counts 0000..9999, ten steps a second
static void count_task(void *arg) {
  (void)arg;
  unsigned int t = cycles();
  for (unsigned int n = 0;; n = bcd_next(n, 0x9999u)) {
    show(0x0000ffffu, n);
    t += LDS_TASK_HZ / 10u;
    task_sleep_until(t);
  }
}

// digits 7:6: 88 on and off, twice a second
static void blink_task(void *arg) {
  (void)arg;
  unsigned int t = cycles();
  for (unsigned int on = 1;; on ^= 1) {
    show(0xff000000u, on ? 0x88000000u : 0);
    t += LDS_TASK_HZ / 4u;
    task_sleep_until(t);
  }
}

// digits 5:4: the seconds since the task started, 00..59
static void seconds_task(void *arg) {
  (void)arg;
  unsigned int t = cycles();
  for (unsigned int s = 0;; s = bcd_next(s, 0x59u)) {
    show(0x00ff0000u, s << 16);
    t += LDS_TASK_HZ;
    task_sleep_until(t);
  }
}

// The primes in order, below 311 * 311, by an incremental sieve: the first 64 primes each keep their next multiple,
// and a number none of them hits is a prime. Additions only (RV32I has no division). A task with a lot of work in
// short steps: it gives the others a turn every 10 ms of work (task_yield_after), and ends when it is done.
#define BASE 64
#define PRIMES_TO (311u * 311u)
static unsigned int base[BASE], multiple[BASE], square[BASE], bases;
static unsigned int primes_found, last_prime;
static void primes_task(void *arg) {
  (void)arg;
  primes_found = last_prime = bases = 0;
  for (unsigned int n = 2; n < PRIMES_TO; n++) {
    int prime = 1;
    for (unsigned int i = 0; i < bases && square[i] <= n; i++) {
      if (multiple[i] < n) multiple[i] += base[i];
      if (multiple[i] == n) {
        prime = 0;
        break;
      }
    }
    task_yield_after(LDS_TASK_HZ / 100u);
    if (!prime) continue;
    primes_found++;
    last_prime = n;
    if (bases < BASE) {
      base[bases] = n;
      square[bases] = multiple[bases] = n * n;
      bases++;
    }
  }
}

// ---- the programs the shell can start: a stack each (static: there is no heap) ----

static void shell_task(void *arg);

static unsigned int shell_stack[384], count_stack[96], blink_stack[96], seconds_stack[96], primes_stack[96];

struct program {
  const char *name;
  void (*fn)(void *);
  unsigned int *stack;
  unsigned int size;
};

static const struct program programs[] = {
  {"shell", shell_task, shell_stack, sizeof shell_stack},
  {"count", count_task, count_stack, sizeof count_stack},
  {"blink", blink_task, blink_stack, sizeof blink_stack},
  {"seconds", seconds_task, seconds_stack, sizeof seconds_stack},
  {"primes", primes_task, primes_stack, sizeof primes_stack},
};
#define PROGRAMS (int)(sizeof programs / sizeof programs[0])

static int same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
}

// The task running a program, or -1
static int task_named(const char *name) {
  struct task_info info;
  for (int id = task_next(-1); id >= 0; id = task_next(id))
    if (task_info(id, &info) == 0 && same(info.name, name)) return id;
  return -1;
}

static int start(const char *name) {
  for (int i = 0; i < PROGRAMS; i++)
    if (same(programs[i].name, name)) return task_create(programs[i].fn, 0, programs[i].stack, programs[i].size, programs[i].name);
  return -2;
}

// ---- the shell ----

// Reads a line, echoing it; Backspace (BS or DEL) takes the last character back. Ends at Enter (CR or LF).
static int read_line(char *buf, int size) {
  int n = 0;
  for (;;) {
    int c = tgetc();
    if (c == '\r' || c == '\n') {
      tput('\n');
      buf[n] = 0;
      return n;
    }
    if (c == '\b' || c == 0x7f) {
      if (n > 0) {
        n--;
        tput('\b');
        tput(' ');
        tput('\b');
      }
      continue;
    }
    if (c < ' ' || c > '~' || n >= size - 1) continue;
    buf[n++] = (char)c;
    tput(c);
  }
}

// The first word of s and the rest after the spaces: s is cut at the end of the word
static char *split_word(char *s) {
  while (*s && *s != ' ') s++;
  if (!*s) return s;
  *s++ = 0;
  while (*s == ' ') s++;
  return s;
}

// A decimal number, or -1
static int number(const char *s) {
  int v = 0;
  if (!*s) return -1;
  for (; *s; s++) {
    if (*s < '0' || *s > '9' || v > 100000) return -1;
    v = v * 10 + (*s - '0');
  }
  return v;
}

// The cycles each task had at the last ps: its share of the processor since then
static unsigned int ps_cycles[LDS_TASK_MAX];

static void ps(void) {
  // a snapshot first: the other tasks go on running while the list is written
  struct task_info list[LDS_TASK_MAX];
  unsigned int used[LDS_TASK_MAX], total = 0;
  int n = 0;
  for (int id = task_next(-1); id >= 0; id = task_next(id))
    if (task_info(id, &list[n]) == 0) {
      used[n] = list[n].cycles - ps_cycles[id];
      ps_cycles[id] = list[n].cycles;
      total += used[n++];
    }
  tprintf("ID NAME    STATE STACK     CPU\n");
  for (int i = 0; i < n; i++) {
    struct task_info *t = &list[i];
    unsigned int pct = (used[i] / 16u) * 100u / (total / 16u + 1u);
    tprintf("%2d %-7s %-5s ", t->id, t->name, task_state_name(t->state));
    if (t->stack_size) tprintf("%4u/%-4u %3u%%\n", t->stack_used, t->stack_size, pct);
    else tprintf("main      %3u%%\n", pct);
  }
}

static void mem(void) {
  struct task_info idle;
  task_info(0, &idle);
  unsigned int data = (unsigned int)__bss_end - 0x10000000u;
  tprintf("RAM   64 KB at 0x10000000\n");
  tprintf("data  %u B up to 0x%08x\n", data, (unsigned int)__bss_end);
  tprintf("main  stack from 0x%08x down\n", (unsigned int)__stack_top);
  tprintf("free  %u B between them\n", idle.sp - (unsigned int)__bss_end);
  unsigned int stacks = 0;
  for (int i = 0; i < PROGRAMS; i++) stacks += programs[i].size;
  tprintf("tasks %u B of stacks in data\n", stacks);
}

static void uptime(void) {
  unsigned long long c = task_uptime();
  unsigned int tenths = (unsigned int)(c / (LDS_TASK_HZ / 10u));
  tprintf("up %u.%u s (%u cycles at %u Hz)\n", tenths / 10u, tenths % 10u, (unsigned int)c, LDS_TASK_HZ);
  tprintf("%u task switches\n", task_switches());
}

static void help(void) {
  tprintf("ps        the tasks\n");
  tprintf("mem       the memory\n");
  tprintf("kill ID   end a task\n");
  tprintf("start P   start count, blink,\n");
  tprintf("          seconds or primes\n");
  tprintf("echo TEXT write TEXT\n");
  tprintf("uptime    the time since reset\n");
  tprintf("primes    the primes found\n");
}

static void shell_task(void *arg) {
  (void)arg;
  char line[40];
  tprintf("Mini RTOS: %d tasks. Type 'help'.\n", PROGRAMS);
  for (;;) {
    tprintf("> ");
    read_line(line, sizeof line);
    char *args = split_word(line);
    if (line[0] == 0) {
      continue;
    } else if (same(line, "help")) {
      help();
    } else if (same(line, "ps")) {
      ps();
    } else if (same(line, "mem")) {
      mem();
    } else if (same(line, "echo")) {
      tprintf("%s\n", args);
    } else if (same(line, "uptime")) {
      uptime();
    } else if (same(line, "primes")) {
      tprintf("%u primes so far, the last %u\n", primes_found, last_prime);
    } else if (same(line, "kill")) {
      int id = number(args);
      struct task_info info;
      if (id < 0) tprintf("usage: kill ID (see ps)\n");
      else if (id == task_self()) tprintf("the shell cannot kill itself\n");
      else if (id == 0) tprintf("task 0 is the idle task\n");
      else if (task_info(id, &info) != 0) tprintf("no task %d\n", id);
      else {
        task_kill(id);
        tprintf("killed %d (%s)\n", id, info.name);
      }
    } else if (same(line, "start")) {
      if (task_named(args) >= 0) {
        tprintf("%s runs already\n", args);
      } else {
        int id = start(args);
        if (id == -2) tprintf("usage: start count|blink|seconds|primes\n");
        else if (id < 0) tprintf("no free task slot\n");
        else tprintf("started %d (%s)\n", id, args);
      }
    } else {
      tprintf("unknown: %s (try help)\n", line);
    }
  }
}

int main(void) {
  for (int i = 0; i < PROGRAMS; i++) start(programs[i].name);
  task_run();
  return 0;
}
`;
