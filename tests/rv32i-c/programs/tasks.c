// The cooperative scheduler of lds_task.h: the round-robin order of task_yield, task_sleep_cycles on CYCLES (also
// across the counter's wrap past 2^32: run.ts starts CYCLES at 0xFFFF0000), task_kill, the slots, the stack
// high-water mark, task_next / task_info, task_uptime, and the stack overflow check, which ends the program.
// main is task 0, the idle task: it runs only while no other task is ready, so the checks that need tasks to stand
// still run in a task of their own.
#include "lds.h"
#include "lds_task.h"

static unsigned int stacks[LDS_TASK_MAX][160];
static char trace[64];
static int traced;
static int failures;

static void mark(char c) {
  if (traced < (int)sizeof trace - 1) trace[traced++] = c;
  trace[traced] = 0;
}

static void expect(int ok, const char *what) {
  if (!ok) {
    failures++;
    printf("FAIL %s\n", what);
  }
}

static int alive(int id) {
  struct task_info info;
  return task_info(id, &info) == 0;
}

// ---- 1. round robin: three tasks, three turns each ----
static void letters(void *arg) {
  for (int i = 0; i < 3; i++) {
    mark((char)(unsigned int)arg);
    task_yield();
  }
}

// ---- 2. sleeping on CYCLES, a busy task yielding beside it ----
static unsigned int slept_min = 0xffffffffu, slept_max;
static int wrapped;
static volatile int busy_stop;
static void sleeper(void *arg) {
  (void)arg;
  // until just before the wrap (at once when CYCLES started at 0), then a sleep across it
  task_sleep_until(0xfffff000u);
  unsigned int t0 = cycles();
  task_sleep_cycles(6000);
  unsigned int t1 = cycles();
  wrapped = t1 < t0;
  expect(t1 - t0 >= 6000 && t1 - t0 < 6800, "a sleep across the wrap");
  for (int i = 0; i < 10; i++) {
    unsigned int t0 = cycles();
    task_sleep_cycles(1000);
    unsigned int t1 = cycles();
    unsigned int d = t1 - t0;
    if (d < slept_min) slept_min = d;
    if (d > slept_max) slept_max = d;
  }
  busy_stop = 1;
}
static void busy(void *arg) {
  (void)arg;
  while (!busy_stop) task_yield();
}
static void wake_order(void *arg) {
  task_sleep_cycles((unsigned int)arg * 2000u);
  mark((char)('0' + (int)(unsigned int)arg));
}

// ---- 3. kill ----
static volatile unsigned int spins;
static void spinner(void *arg) {
  (void)arg;
  for (;;) {
    spins++;
    task_yield();
  }
}
static void killer(void *arg) {
  (void)arg;
  int sp = task_create(spinner, 0, stacks[2], sizeof stacks[2], "spin");
  for (int i = 0; i < 5; i++) task_yield();
  expect(spins == 5, "the spinner ran five turns");
  expect(task_kill(sp) == 0 && !alive(sp), "kill");
  for (int i = 0; i < 5; i++) task_yield();
  expect(spins == 5, "a killed task stays stopped");
  expect(task_kill(sp) == -1 && task_kill(0) == -1 && task_kill(-1) == -1 && task_kill(LDS_TASK_MAX) == -1, "kill refuses");
}
static void suicide(void *arg) {
  (void)arg;
  mark('s');
  task_kill(task_self());
  mark('X'); // never
}

// ---- 4. the stack high-water mark ----
static void deep(void *arg) {
  volatile unsigned char buf[300];
  for (unsigned int i = 0; i < sizeof buf; i++) buf[i] = (unsigned char)i;
  task_yield();
  (void)buf[(unsigned int)arg];
}
static void shallow(void *arg) {
  (void)arg;
  task_yield();
}
static void inspector(void *arg) {
  (void)arg;
  struct task_info di, si, mi, me;
  expect(task_info(1, &di) == 0 && task_info(2, &si) == 0 && task_info(0, &mi) == 0 && task_info(task_self(), &me) == 0, "task_info");
  if (!(di.stack_used >= 300 && di.stack_used < 300 + 240 && si.stack_used >= 64 && si.stack_used < 240)) printf("used %u %u\n", di.stack_used, si.stack_used);
  expect(di.stack_size <= sizeof stacks[1] && di.stack_size > sizeof stacks[1] - 16 && di.stack_used >= 300 && di.stack_used < 300 + 240, "deep's high-water mark");
  expect(si.stack_used >= 64 && si.stack_used < 240, "shallow's high-water mark");
  expect(mi.stack_size == 0 && di.runs == 1 && di.sp > (unsigned int)stacks[1] && di.sp < (unsigned int)stacks[2], "task_info fields");
  expect(me.state == TASK_RUNNING && me.sp == 0 && me.id == 3, "task_info of the running task");
  printf("stack ok %s %s %s %s\n", di.name, task_state_name(si.state), task_state_name(mi.state), task_state_name(me.state));
}

// ---- 5. a stack overflow: the task's stack is the top of a larger array, so what it overwrites is that array ----
static unsigned int overflow_room[1024];
static int recurse(int n) {
  volatile int pad[8];
  for (int i = 0; i < 8; i++) pad[i] = n;
  return n > 0 ? recurse(n - 1) + pad[0] : 0;
}
static void overflow(void *arg) {
  (void)arg;
  recurse(20);
  task_yield();
}

int main(void) {
  // 1
  task_create(letters, (void *)'A', stacks[1], sizeof stacks[1], "a");
  task_create(letters, (void *)'B', stacks[2], sizeof stacks[2], "b");
  task_create(letters, (void *)'C', stacks[3], sizeof stacks[3], "c");
  task_run();
  printf("order %s\n", trace);
  expect(task_next(-1) == 0 && task_next(0) == -1, "only task 0 after the run");

  // 2: CYCLES goes past 2^32 while the sleeper sleeps (wait_until does nothing when CYCLES starts at 0)
  wait_until(0xffff8000u);
  int busy_id = task_create(busy, 0, stacks[1], sizeof stacks[1], "busy");
  task_create(sleeper, 0, stacks[2], sizeof stacks[2], "sleeper");
  traced = 0;
  task_create(wake_order, (void *)3, stacks[3], sizeof stacks[3], "w3");
  task_create(wake_order, (void *)1, stacks[4], sizeof stacks[4], "w1");
  task_create(wake_order, (void *)2, stacks[5], sizeof stacks[5], "w2");
  task_run();
  expect(busy_id == 1, "the first free slot");
  if (!(slept_min >= 1000 && slept_max < 1800)) printf("slept %u..%u\n", slept_min, slept_max);
  expect(slept_min >= 1000 && slept_max < 1800, "sleep 1000 cycles");
  printf("sleep ok wrap %d wake %s\n", wrapped, trace);
  // task 0 sleeps too, while nothing else runs
  unsigned int t0 = cycles();
  task_sleep_cycles(500);
  expect(cycles() - t0 >= 500, "task 0 sleeps");

  // 3
  task_create(killer, 0, stacks[1], sizeof stacks[1], "killer");
  task_run();
  traced = 0;
  task_create(suicide, 0, stacks[1], sizeof stacks[1], "suicide");
  task_run();
  printf("kill ok %s\n", trace);

  // the slots: LDS_TASK_MAX - 1 tasks, then none; a stack too small
  int n = 0;
  for (int i = 1; i < LDS_TASK_MAX; i++) n += task_create(shallow, 0, stacks[i], sizeof stacks[i], "s") == i;
  expect(n == LDS_TASK_MAX - 1 && task_create(shallow, 0, stacks[0], sizeof stacks[0], "x") == -1, "every slot taken");
  int count = 0;
  for (int i = task_next(-1); i >= 0; i = task_next(i)) count++;
  expect(count == LDS_TASK_MAX, "task_next lists every task");
  task_run();
  expect(task_create(shallow, 0, stacks[0], LDS_TASK_MIN_STACK - 16, "tiny") == -1, "a stack too small");

  // 4
  task_create(deep, (void *)7, stacks[1], sizeof stacks[1], "deep");
  task_create(shallow, 0, stacks[2], sizeof stacks[2], "shallow");
  task_create(inspector, 0, stacks[3], sizeof stacks[3], "inspector");
  task_run();

  // the 64-bit uptime counted the wrap
  expect(task_uptime() >> 32 == 1, "task_uptime counts the wrap");
  printf("switches %s, %d failed\n", task_switches() > 50 ? "many" : "few", failures);

  // 5: ends the program with LDS_TASK_OVERFLOW_EXIT + 1
  task_create(overflow, 0, overflow_room + 1024 - 64, 64 * 4, "overflow");
  task_run();
  return 1;
}
