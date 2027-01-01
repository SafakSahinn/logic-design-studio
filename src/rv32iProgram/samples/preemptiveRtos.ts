// The Preemptive RTOS sample (samples.ts): the preemptive scheduler of toolchain/rv32i/lds_preempt.h on the
// privileged template with the UART Terminal ("RV32I + CSR / Interrupts + UART Terminal", privUartConsole.ts), built
// for target t. Two tasks that never yield share the processor with a shell and a blinking task: the machine
// timer's interrupt takes it from them. tests/rv32i-c (preempt.ts) types at it on Rv32imCore, tests/rv32i-games
// (preemptiveRtos.ts) on the circuit.
export const PREEMPTIVE_RTOS_C = String.raw`// Preemptive RTOS: the timer interrupt shares the processor (lds_preempt.h). Two "spinner" tasks count in loops that
// never yield, a shell answers on the UART (type on the TERMINAL part: click its screen first), and a task blinks 88
// on the left two digits of OUT. The right four digits show the first spinner's counter going on.
// Needs the "RV32I + CSR / Interrupts + UART Terminal" circuit (Presets, Processors) and build target t (the sample
// sets it). Try: help, ps, count, pair, mutex off, pair, mutex on, nice 2 2, ps, nice 2 1.
//
// Every LDS_PREEMPT_TICK (2000) instruction cycles the machine timer interrupts whatever runs. The trap handler in
// lds_preempt.h saves all 31 registers and mepc of that task on its stack, and the scheduler picks the next task:
// the highest priority that is ready, and among equals the next in turn. The shell (priority 2) sleeps while no key
// waits, so the spinners (priority 1) get the processor; when a key comes it runs at the next tick.
#include "uart.h"
#include "lds_preempt.h"

// ---- the digits: each task owns some digits of OUT; interrupts off while the word changes ----

static unsigned int shown;
static void show(unsigned int mask, unsigned int value) {
  unsigned int m = rtos_irq_save();
  shown = (shown & ~mask) | (value & mask);
  out(shown);
  rtos_irq_restore(m);
}

// ---- two spinners that never yield, and a pair of numbers they share ----

struct spinner {
  volatile unsigned int count;
};
static struct spinner spinners[2];

// pair_a and pair_b go up together. Between the two additions a spinner can be preempted; if the other one then
// looks, it sees them differ (a "torn" update). With the mutex on, only one task at a time is between the two.
static volatile unsigned int pair_a, pair_b, torn;
static volatile int use_mutex = 1;
static struct rtos_mutex pair_lock = RTOS_MUTEX_INIT;

static void update_pair(void) {
  int locked = use_mutex;
  if (locked) rtos_mutex_lock(&pair_lock);
  if (pair_a != pair_b) torn++;
  pair_a++;
  for (volatile int i = 0; i < 20; i++) {
  } // some work between the two halves: a tick can come here
  pair_b++;
  if (locked) rtos_mutex_unlock(&pair_lock);
}

// Back to the mutex. Without it updates were not only torn but lost too (pair_a++ is a load, an add and a store: a
// spinner preempted between its load and its store writes back a stale number), so the two may differ for good.
// A spinner can still be in the middle of an update without the lock: wait a few ticks, then make them equal.
static void mutex_on(void) {
  use_mutex = 1;
  rtos_sleep(3);
  rtos_mutex_lock(&pair_lock);
  pair_b = pair_a;
  rtos_mutex_unlock(&pair_lock);
}

static void spin_task(void *arg) {
  struct spinner *me = (struct spinner *)arg;
  for (;;) {
    unsigned int n = ++me->count;
    if ((n & 31u) == 0) update_pair();
    if (me == &spinners[0] && (n & 1023u) == 0) show(0x0000ffffu, n >> 10);
  }
}

// ---- 88 on and off, twice a second: priority 3, so it runs as soon as its sleep is over ----

static void blink_task(void *arg) {
  (void)arg;
  for (unsigned int on = 1;; on ^= 1) {
    show(0xff000000u, on ? 0x88000000u : 0);
    rtos_sleep_ms(500);
  }
}

// ---- the shell ----

// The next byte from the UART: while none waits, the shell sleeps a tick, and the spinners run
static int shell_getc(void) {
  int c;
  while ((c = uart_poll()) < 0) rtos_sleep(1);
  return c;
}

// Reads a line, echoing it; Backspace (BS or DEL) takes the last character back. Ends at Enter (CR or LF).
static int read_line(char *buf, int size) {
  int n = 0;
  for (;;) {
    int c = shell_getc();
    if (c == '\r' || c == '\n') {
      putchar('\n');
      buf[n] = 0;
      return n;
    }
    if (c == '\b' || c == 0x7f) {
      if (n > 0) {
        n--;
        print("\b \b");
      }
      continue;
    }
    if (c < ' ' || c > '~' || n >= size - 1) continue;
    buf[n++] = (char)c;
    putchar(c);
  }
}

static int same(const char *a, const char *b) {
  while (*a && *a == *b) a++, b++;
  return *a == *b;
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

// The cycles each task had run at the last ps: its share of the processor since then
static unsigned int ps_cycles[LDS_PREEMPT_MAX];

static void ps(void) {
  struct rtos_info list[LDS_PREEMPT_MAX];
  unsigned int used[LDS_PREEMPT_MAX], total = 0;
  int n = 0;
  for (int id = rtos_next(-1); id >= 0; id = rtos_next(id))
    if (rtos_info(id, &list[n]) == 0) {
      used[n] = list[n].cycles - ps_cycles[id];
      ps_cycles[id] = list[n].cycles;
      total += used[n++];
    }
  printf("ID NAME   P STATE STACK     CPU\n");
  for (int i = 0; i < n; i++) {
    struct rtos_info *t = &list[i];
    unsigned int pct = (used[i] / 16u) * 100u / (total / 16u + 1u);
    printf("%2d %-6s %d %-5s ", t->id, t->name, t->priority, rtos_state_name(t->state));
    if (t->stack_size) printf("%4u/%-4u%3u%%\n", t->stack_used, t->stack_size, pct);
    else printf("main     %3u%%\n", pct);
  }
}

static void help(void) {
  printf("ps         the tasks, CPU shares\n");
  printf("count      the spinners' counts\n");
  printf("pair       the shared pair\n");
  printf("mutex on|off  guard the pair\n");
  printf("nice ID P  priority P (1, 2)\n");
  printf("uptime     ticks and switches\n");
}

static void uptime(void) {
  unsigned int t = rtos_ticks();
  unsigned int tenths = t * (LDS_PREEMPT_TICK / (LDS_PREEMPT_HZ / 10u));
  printf("up %u.%u s: %u ticks\n", tenths / 10u, tenths % 10u, t);
  printf("%u switches, %u preempted\n", rtos_switches(), rtos_preemptions());
}

static void shell_task(void *arg) {
  (void)arg;
  char line[40];
  printf("Preemptive RTOS: 5 tasks.\nType 'help'.\n");
  for (;;) {
    printf("> ");
    read_line(line, sizeof line);
    char *args = split_word(line);
    if (line[0] == 0) {
      continue;
    } else if (same(line, "help")) {
      help();
    } else if (same(line, "ps")) {
      ps();
    } else if (same(line, "count")) {
      printf("spin1 %u\nspin2 %u\n", spinners[0].count, spinners[1].count);
    } else if (same(line, "pair")) {
      rtos_mutex_lock(&pair_lock);
      unsigned int a = pair_a, b = pair_b;
      rtos_mutex_unlock(&pair_lock);
      printf("pair %u %u, torn %u\n", a, b, torn);
      printf("mutex %s, %u waits\n", use_mutex ? "on" : "off", pair_lock.waits);
    } else if (same(line, "mutex")) {
      if (same(args, "on")) mutex_on();
      else if (same(args, "off")) use_mutex = 0;
      else printf("usage: mutex on|off\n");
      printf("mutex %s\n", use_mutex ? "on" : "off");
    } else if (same(line, "nice")) {
      char *p = split_word(args);
      int id = number(args), prio = number(p);
      if (id < 0 || prio < 1 || prio > 2) printf("usage: nice ID 1|2\n");
      else if (id == 0 || id == rtos_self()) printf("not the idle task or the shell\n");
      else if (rtos_set_priority(id, prio) != 0) printf("no task %d\n", id);
      else printf("task %d: priority %d\n", id, prio);
    } else if (same(line, "uptime")) {
      uptime();
    } else {
      printf("unknown: %s (try help)\n", line);
    }
  }
}

// ---- the tasks' stacks (static: there is no heap) ----

static unsigned int shell_stack[256], spin1_stack[128], spin2_stack[128], blink_stack[128];

int main(void) {
  rtos_create(shell_task, 0, shell_stack, sizeof shell_stack, 2, "shell");
  rtos_create(spin_task, &spinners[0], spin1_stack, sizeof spin1_stack, 1, "spin1");
  rtos_create(spin_task, &spinners[1], spin2_stack, sizeof spin2_stack, 1, "spin2");
  rtos_create(blink_task, 0, blink_stack, sizeof blink_stack, 3, "blink");
  rtos_start(); // main is the idle task from here on
}
`;
