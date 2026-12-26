/* SPDX-License-Identifier: MIT
 * lds_task.h: a cooperative scheduler (a tiny RTOS) for the RV32I template in Logic Design Studio.
 *
 * Every task is a C function with a stack of its own. A task runs until it gives the processor up, with
 * task_yield(), task_sleep_cycles() / task_sleep_ms() or task_exit(); then the next ready task runs (round robin).
 * Nothing interrupts a task: a loop that never yields keeps the other tasks waiting. That is the whole difference to
 * a preemptive RTOS, and it needs nothing but RV32I: no interrupts, no CSRs, no timer hardware. Time comes from the
 * CYCLES register (one clock cycle per instruction), so it works on the template and on every RV32I core.
 *
 *   static unsigned int stack[128];                        // 512 bytes, static: there is no heap
 *   static void blink(void *arg) { for (;;) { out(1); task_sleep_ms(500); out(0); task_sleep_ms(500); } }
 *   int main(void) {
 *     task_create(blink, 0, stack, sizeof stack, "blink");
 *     task_run();                                          // main becomes the idle task
 *     return 0;                                            // here once every task has ended
 *   }
 *
 * main() is task 0, the idle task: it runs only when no other task is ready. task_run() keeps it yielding until the
 * other tasks have all ended. The scheduler's tables are static, LDS_TASK_MAX slots (task 0 included).
 *
 * The context switch saves ra, sp and s0-s11 (the registers a called function must keep, by the RISC-V calling
 * convention) on the old task's stack, stores its sp in the task's slot, loads the new task's sp and restores the
 * same registers from there. The other registers need no saving: task_yield() is an ordinary function call, so the
 * compiler has already assumed they change.
 *
 * Each stack is filled with LDS_TASK_FILL when its task is created; the words never written show how much of it the
 * task has used (task_info's stack_used, the "high-water mark"). When a task gives the processor up with one of the
 * lowest LDS_TASK_GUARD words of its stack overwritten, it has run past its stack: the program ends with the exit
 * code LDS_TASK_OVERFLOW_EXIT + the task's id. (A function's frame can skip words, so a deep call may still jump
 * over the guard band and hit what lies below unseen: give each task room to spare, and read ps.)
 *
 * Header only; it can be included in several source files of a program (its functions and tables are weak symbols,
 * the linker keeps one copy). Include it after uart.h when the standard output goes to the UART.
 */
#ifndef LDS_TASK_H
#define LDS_TASK_H

#ifdef __cplusplus
extern "C" {
#endif

/* The number of task slots, task 0 (main, the idle task) included */
#ifndef LDS_TASK_MAX
#define LDS_TASK_MAX 8
#endif

/* The clock rate task_sleep_ms() takes CYCLES to count at (Hz). In fast mode the circuit runs as fast as the
 * computer allows, so a millisecond here is a millisecond at this nominal rate. Define it before the include. */
#ifndef LDS_TASK_HZ
#define LDS_TASK_HZ 10000u
#endif

/* The smallest stack task_create() takes (bytes): the saved registers and a few calls */
#define LDS_TASK_MIN_STACK 128u
/* The word a new stack is filled with */
#define LDS_TASK_FILL 0x5a5a5a5au
/* The words at the bottom of a stack that must keep LDS_TASK_FILL: a guard band against a stack overflow */
#define LDS_TASK_GUARD 4u
/* The exit code of a stack overflow: this + the task's id */
#define LDS_TASK_OVERFLOW_EXIT 0x0bad0000

/* A task's state */
enum { TASK_FREE, TASK_READY, TASK_RUNNING, TASK_SLEEPING };

/* What task_info() tells about a task */
struct task_info {
  int id;
  const char *name;
  int state;               /* TASK_READY, TASK_RUNNING or TASK_SLEEPING */
  unsigned int stack_size; /* bytes; 0 for task 0, which runs on main's stack */
  unsigned int stack_used; /* bytes ever used (the high-water mark); 0 for task 0 */
  unsigned int sp;         /* the stack pointer it stopped at (the running task: 0) */
  unsigned int runs;       /* the times the scheduler switched to it */
  unsigned int cycles;     /* the clock cycles it has run (counts past 2^32 back to 0) */
  unsigned int wake;       /* a sleeping task: the CYCLES value it wakes at */
};

/* ---- the scheduler's state (internal: use the functions below) ---- */

struct lds_task_slot_ {
  unsigned int sp;
  unsigned int wake;
  unsigned int *stack;
  unsigned int words;
  void (*fn)(void *);
  void *arg;
  const char *name;
  unsigned int runs;
  unsigned int cycles;
  int state;
};

struct lds_task_sched_ {
  int cur;              /* the running task */
  unsigned int last;    /* CYCLES at the last switch (for the cycles each task has run) */
  unsigned int turn;    /* CYCLES when the running task's turn began (for task_yield_after) */
  unsigned int seen;    /* CYCLES when task_yield() or task_uptime() last looked, and */
  unsigned int wraps;   /* how often CYCLES has gone past 2^32 */
  unsigned int switches;
};

__attribute__((weak)) struct lds_task_slot_ lds_task_slots_[LDS_TASK_MAX];
__attribute__((weak)) struct lds_task_sched_ lds_task_sched_;

#define LDS_TASK_CYCLES_ (*(volatile unsigned int *)0xF000000Cu)

/* Saves ra, s0-s11 on the stack and sp into *save_sp, then takes the registers of the task stopped at new_sp. A
 * function of its own, so the compiler treats it as any call it cannot see into. */
void lds_task_switch(unsigned int *save_sp, unsigned int new_sp);
__asm__(
    "  .pushsection .text.lds_task_switch, \"ax\", @progbits\n"
    "  .weak lds_task_switch\n"
    "  .type lds_task_switch, @function\n"
    "  .p2align 2\n"
    "lds_task_switch:\n"
    "  addi sp, sp, -64\n"
    "  sw ra, 0(sp)\n"
    "  sw s0, 4(sp)\n"
    "  sw s1, 8(sp)\n"
    "  sw s2, 12(sp)\n"
    "  sw s3, 16(sp)\n"
    "  sw s4, 20(sp)\n"
    "  sw s5, 24(sp)\n"
    "  sw s6, 28(sp)\n"
    "  sw s7, 32(sp)\n"
    "  sw s8, 36(sp)\n"
    "  sw s9, 40(sp)\n"
    "  sw s10, 44(sp)\n"
    "  sw s11, 48(sp)\n"
    "  sw sp, 0(a0)\n"
    "  mv sp, a1\n"
    "  lw ra, 0(sp)\n"
    "  lw s0, 4(sp)\n"
    "  lw s1, 8(sp)\n"
    "  lw s2, 12(sp)\n"
    "  lw s3, 16(sp)\n"
    "  lw s4, 20(sp)\n"
    "  lw s5, 24(sp)\n"
    "  lw s6, 28(sp)\n"
    "  lw s7, 32(sp)\n"
    "  lw s8, 36(sp)\n"
    "  lw s9, 40(sp)\n"
    "  lw s10, 44(sp)\n"
    "  lw s11, 48(sp)\n"
    "  addi sp, sp, 64\n"
    "  ret\n"
    "  .size lds_task_switch, . - lds_task_switch\n"
    "  .popsection\n");

/* The bytes of the frame lds_task_switch keeps on a stack (ra, s0-s11, rounded up to keep sp 16-byte aligned) */
#define LDS_TASK_FRAME_ 64u

__attribute__((noreturn)) void exit(int code);
__attribute__((noreturn)) void task_exit(void);

/* Where a new task starts: the first switch to it "returns" here */
__attribute__((weak, noreturn)) void lds_task_entry_(void) {
  struct lds_task_slot_ *t = &lds_task_slots_[lds_task_sched_.cur];
  lds_task_sched_.turn = LDS_TASK_CYCLES_;
  t->fn(t->arg);
  task_exit();
}

/* ---- the API ---- */

/* The id of the running task (0: main, the idle task) */
__attribute__((weak)) int task_self(void) { return lds_task_sched_.cur; }

/*
 * Gives the processor to the next ready task, round robin from the running one; comes back when this task's turn
 * comes again. A sleeping task whose time has come is ready again. With no other task ready the running task goes on
 * (or, when it sleeps, task 0 runs: the idle task).
 */
__attribute__((weak)) void task_yield(void) {
  struct lds_task_sched_ *s = &lds_task_sched_;
  unsigned int now = LDS_TASK_CYCLES_;
  int cur = s->cur;
  int next = 0;
  for (int i = 1; i <= LDS_TASK_MAX; i++) {
    int j = cur + i;
    if (j >= LDS_TASK_MAX) j -= LDS_TASK_MAX;
    if (j == 0) continue;
    struct lds_task_slot_ *t = &lds_task_slots_[j];
    if (t->state == TASK_SLEEPING && (int)(now - t->wake) >= 0) t->state = TASK_READY;
    if (t->state == TASK_READY || t->state == TASK_RUNNING) {
      next = j;
      break;
    }
  }
  struct lds_task_slot_ *o = &lds_task_slots_[cur];
  if (o->words && o->state != TASK_FREE)
    for (unsigned int g = 0; g < LDS_TASK_GUARD; g++)
      if (o->stack[g] != LDS_TASK_FILL) exit(LDS_TASK_OVERFLOW_EXIT + cur);
  o->cycles += now - s->last;
  s->last = now;
  if (now < s->seen) s->wraps++;
  s->seen = now;
  if (next == cur) {
    o->state = TASK_RUNNING;
    s->turn = now;
    return;
  }
  if (o->state == TASK_RUNNING) o->state = TASK_READY;
  struct lds_task_slot_ *n = &lds_task_slots_[next];
  n->state = TASK_RUNNING;
  n->runs++;
  s->switches++;
  s->cur = next;
  lds_task_switch(&o->sp, n->sp);
  /* this task's turn again */
  s->turn = LDS_TASK_CYCLES_;
}

/*
 * Yields only when the running task has had the processor for `n` cycles or more since its turn began: a time slice
 * for a task with a lot of short steps (writing a long text, say), which should neither hog the processor nor pay
 * for a switch at every step.
 */
static inline void task_yield_after(unsigned int n) {
  if (LDS_TASK_CYCLES_ - lds_task_sched_.turn >= n) task_yield();
}

/*
 * Starts fn(arg) as a new task on `stack` (`size` bytes, at least LDS_TASK_MIN_STACK; a static array: there is no
 * heap), named `name` (the text is not copied). It runs at its turn, after the running task yields. Returns its id
 * (1 .. LDS_TASK_MAX - 1), or -1 when every slot is taken or the stack is too small.
 */
__attribute__((weak)) int task_create(void (*fn)(void *), void *arg, void *stack, unsigned int size, const char *name) {
  if (lds_task_slots_[0].state == TASK_FREE) {
    lds_task_slots_[0].state = TASK_RUNNING;
    lds_task_slots_[0].name = "main";
    lds_task_sched_.last = LDS_TASK_CYCLES_;
  }
  int id = 1;
  while (id < LDS_TASK_MAX && lds_task_slots_[id].state != TASK_FREE) id++;
  unsigned int base = ((unsigned int)stack + 3u) & ~3u;
  unsigned int top = ((unsigned int)stack + size) & ~15u;
  if (id >= LDS_TASK_MAX || !fn || top < base + LDS_TASK_MIN_STACK) return -1;
  struct lds_task_slot_ *t = &lds_task_slots_[id];
  t->stack = (unsigned int *)base;
  t->words = (top - base) / 4u;
  for (unsigned int i = 0; i < t->words; i++) t->stack[i] = LDS_TASK_FILL;
  unsigned int *frame = (unsigned int *)(top - LDS_TASK_FRAME_);
  for (unsigned int i = 0; i < LDS_TASK_FRAME_ / 4u; i++) frame[i] = 0;
  frame[0] = (unsigned int)&lds_task_entry_; /* ra: where the first switch goes */
  t->sp = (unsigned int)frame;
  t->fn = fn;
  t->arg = arg;
  t->name = name ? name : "?";
  t->runs = 0;
  t->cycles = 0;
  t->wake = 0;
  t->state = TASK_READY;
  return id;
}

/* Ends the running task; its slot is free again. In task 0 (main) it ends the program (exit code 0). */
__attribute__((weak, noreturn)) void task_exit(void) {
  int cur = lds_task_sched_.cur;
  if (cur == 0) exit(0);
  lds_task_slots_[cur].state = TASK_FREE;
  task_yield(); /* never comes back: a free slot is never picked */
  exit(-1);
}

/* Ends task `id` (the running one too). Returns 0, or -1 for task 0, an id out of range or a free slot. */
__attribute__((weak)) int task_kill(int id) {
  if (id <= 0 || id >= LDS_TASK_MAX || lds_task_slots_[id].state == TASK_FREE) return -1;
  if (id == lds_task_sched_.cur) task_exit();
  lds_task_slots_[id].state = TASK_FREE;
  return 0;
}

/* Sleeps `n` clock cycles (n instructions): the other tasks run meanwhile. Up to 2^31 - 1 cycles. */
__attribute__((weak)) void task_sleep_cycles(unsigned int n) {
  unsigned int wake = LDS_TASK_CYCLES_ + n;
  struct lds_task_slot_ *t = &lds_task_slots_[lds_task_sched_.cur];
  t->wake = wake;
  t->state = TASK_SLEEPING;
  task_yield();
  /* task 0 is switched to when nothing else is ready, even while it sleeps: it waits here, yielding */
  while ((int)(LDS_TASK_CYCLES_ - wake) < 0) task_yield();
}

/*
 * Sleeps until CYCLES reaches `t` (counting past 2^32 too); at once when t has passed. For a steady pace, move t on
 * by a period each time: unsigned int t = cycles(); for (;;) { t += period; task_sleep_until(t); ... }
 */
static inline void task_sleep_until(unsigned int t) {
  int left = (int)(t - LDS_TASK_CYCLES_);
  if (left > 0) task_sleep_cycles((unsigned int)left);
}

/* Sleeps `ms` milliseconds at LDS_TASK_HZ */
static inline void task_sleep_ms(unsigned int ms) {
#if LDS_TASK_HZ % 1000u == 0
  task_sleep_cycles(ms * (LDS_TASK_HZ / 1000u));
#else
  task_sleep_cycles((unsigned int)((unsigned long long)ms * LDS_TASK_HZ / 1000u));
#endif
}

/*
 * Runs the tasks: main becomes the idle task and yields until every other task has ended, then returns. Call it
 * after creating the first tasks; tasks can create others.
 */
__attribute__((weak)) void task_run(void) {
  if (lds_task_slots_[0].state == TASK_FREE) lds_task_sched_.last = LDS_TASK_CYCLES_;
  lds_task_slots_[0].state = TASK_RUNNING;
  lds_task_slots_[0].name = "idle";
  for (;;) {
    int live = 0;
    for (int j = 1; j < LDS_TASK_MAX; j++) live |= lds_task_slots_[j].state != TASK_FREE;
    if (!live) return;
    task_yield();
  }
}

/* The id of the next task after `id` (start with -1), or -1 after the last: for (int i = task_next(-1); i >= 0; i = task_next(i)) */
__attribute__((weak)) int task_next(int id) {
  for (int j = id < 0 ? 0 : id + 1; j < LDS_TASK_MAX; j++)
    if (j == 0 || lds_task_slots_[j].state != TASK_FREE) return j;
  return -1;
}

/* Fills *info about task `id`; returns 0, or -1 when there is no such task */
__attribute__((weak)) int task_info(int id, struct task_info *info) {
  if (id < 0 || id >= LDS_TASK_MAX) return -1;
  struct lds_task_slot_ *t = &lds_task_slots_[id];
  if (id != 0 && t->state == TASK_FREE) return -1;
  int running = id == lds_task_sched_.cur;
  unsigned int free_words = 0;
  while (free_words < t->words && t->stack[free_words] == LDS_TASK_FILL) free_words++;
  info->id = id;
  info->name = t->name ? t->name : "main";
  info->state = running ? TASK_RUNNING : t->state == TASK_FREE ? TASK_READY : t->state;
  info->stack_size = t->words * 4u;
  info->stack_used = (t->words - free_words) * 4u;
  info->sp = running ? 0 : t->sp;
  info->runs = t->runs;
  info->cycles = t->cycles + (running ? LDS_TASK_CYCLES_ - lds_task_sched_.last : 0);
  info->wake = t->wake;
  return 0;
}

/* A state's name: "ready", "run", "sleep" or "free" */
static inline const char *task_state_name(int state) {
  return state == TASK_READY ? "ready" : state == TASK_RUNNING ? "run" : state == TASK_SLEEPING ? "sleep" : "free";
}

/* The task switches since the start */
static inline unsigned int task_switches(void) { return lds_task_sched_.switches; }

/*
 * The clock cycles since reset as 64 bits: CYCLES with the times it went past 2^32. task_yield() counts the wraps
 * too, so they are all seen while some task yields (or this is called) at least once every 2^32 cycles.
 */
__attribute__((weak)) unsigned long long task_uptime(void) {
  unsigned int now = LDS_TASK_CYCLES_;
  if (now < lds_task_sched_.seen) lds_task_sched_.wraps++;
  lds_task_sched_.seen = now;
  return ((unsigned long long)lds_task_sched_.wraps << 32) | now;
}

#ifdef __cplusplus
}
#endif

#endif
