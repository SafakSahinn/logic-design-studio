/* lds_preempt.h (build targets t and t-m): two spinners of priority 1 that never yield both make progress (the tick
 * preempts them) and share the processor about evenly (round robin), two more tasks of priority 1 update a pair of
 * words under a mutex that keeps it whole across preemptions, a priority-2 task wakes from rtos_sleep at its ticks, a
 * task returning from its function ends, and a priority-3 judge ends the program after 60 ticks. MTIME counts
 * instruction cycles, so the run is deterministic. */
#include "lds_preempt.h"

static volatile unsigned int spin[2], wakes, late, torn, guarded, ended;
static volatile unsigned int pair_a, pair_b;
static struct rtos_mutex lock = RTOS_MUTEX_INIT;

static void spinner(void *arg) {
  volatile unsigned int *me = (volatile unsigned int *)arg;
  for (;;) ++*me;
}

static void locker(void *arg) {
  (void)arg;
  for (;;) {
    rtos_mutex_lock(&lock);
    if (pair_a != pair_b) torn++;
    pair_a++;
    for (volatile int i = 0; i < 30; i++) {
    }
    pair_b++;
    guarded++;
    rtos_mutex_unlock(&lock);
    for (volatile int i = 0; i < 30; i++) {
    }
  }
}

static void sleeper(void *arg) {
  (void)arg;
  for (;;) {
    unsigned int before = rtos_ticks();
    rtos_sleep(3);
    if (rtos_ticks() - before != 3) late++;
    wakes++;
  }
}

static void short_task(void *arg) {
  (void)arg;
  ended = 1; /* returns: rtos_exit frees the slot */
}

static unsigned int stacks[7][128];

static void judge(void *arg) {
  (void)arg;
  rtos_sleep(60);
  unsigned int a = spin[0], b = spin[1];
  unsigned int lo = a < b ? a : b, hi = a < b ? b : a;
  struct rtos_info info;
  int free_slot = rtos_info(6, &info) != 0;
  printf("spinners %s, share %s\n", a > 1000 && b > 1000 ? "both ran" : "starved", hi - lo < hi / 4 ? "even" : "uneven");
  printf("wakes %u late %u\n", wakes, late);
  printf("mutex %s torn %u\n", guarded > 10 && lock.waits > 0 ? "used" : "idle", torn);
  printf("ended %u free %d\n", ended, free_slot);
  printf("preempted %s\n", rtos_preemptions() > 20 ? "yes" : "no");
  exit(wakes == 19 && late == 0 && torn == 0 && ended && free_slot ? 0 : 1);
}

int main(void) {
  rtos_create(spinner, (void *)&spin[0], stacks[0], sizeof stacks[0], 1, "spin1");
  rtos_create(spinner, (void *)&spin[1], stacks[1], sizeof stacks[1], 1, "spin2");
  rtos_create(locker, 0, stacks[5], sizeof stacks[5], 1, "lock1");
  rtos_create(locker, 0, stacks[6], sizeof stacks[6], 1, "lock2");
  rtos_create(sleeper, 0, stacks[2], sizeof stacks[2], 2, "sleeper");
  rtos_create(short_task, 0, stacks[3], sizeof stacks[3], 1, "short");
  rtos_create(judge, 0, stacks[4], sizeof stacks[4], 3, "judge");
  rtos_start();
}
