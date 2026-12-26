/* SPDX-License-Identifier: MIT
 * lds_preempt.h: a small preemptive scheduler (a teaching RTOS) for the RV32I template's privileged variant and the
 * fast core in Logic Design Studio: LDS-M profile T (docs/design/lds-m-profile.md), build target t or t-m.
 *
 * lds_task.h is cooperative: a task runs until it gives the processor up. Here the machine timer takes it away: every
 * LDS_PREEMPT_TICK instruction cycles MTIME reaches MTIMECMP, the timer interrupt stops whatever runs, the trap
 * handler saves every register of the interrupted task, and the scheduler picks the task to run next. A loop that
 * never yields still shares the processor.
 *
 *   static unsigned int stack[256];                                  // 1 KB, static: there is no heap
 *   static void spin(void *arg) { for (;;) counter++; }              // never yields: preempted all the same
 *   int main(void) {
 *     rtos_create(spin, 0, stack, sizeof stack, 1, "spin");          // priority 1
 *     rtos_start();                                                  // main becomes the idle task; never returns
 *   }
 *
 * The pieces, in the order a timer interrupt meets them:
 *
 * 1. The trap entry, lds_trap_handler (assembly below; crt0.S writes its address to mtvec). The processor jumped
 *    here with mepc = the interrupted instruction, mcause = why, and interrupts off (mstatus.MIE = 0, the old MIE in
 *    MPIE). It pushes a frame of 32 words on the task's own stack: slot 0 mepc, slot 2 mstatus, slot n register xn
 *    for every other n (x1 and x3..x31; x0 is always 0, and x2, sp, is the frame's own address). Then it moves to the
 *    interrupt stack (__lds_irq_stack_top) and calls lds_preempt_trap_(frame) in C.
 * 2. The C part saves the frame's address in the task's slot: that one number is the whole stopped task. It handles
 *    the cause (a tick: count it, set MTIMECMP for the next one, wake the sleepers whose time has come; an ecall:
 *    rtos_yield(), so step mepc past it) and picks the next task: the highest priority among the ready ones, and
 *    among equals the one that waited longest (round robin, below). It returns that task's frame address.
 * 3. The trap entry takes sp from that address, writes mepc and mstatus back, loads the 31 registers and runs mret:
 *    the processor goes on at mepc, with MIE = MPIE, in the task that was picked, as if it had never stopped.
 *
 * mstatus is saved per task, so a task that yields with interrupts off (rtos_sleep and the mutex do, to change the
 * scheduler's tables safely) gets them off again when it resumes, and the other tasks keep theirs on.
 *
 * Priorities: 1 (lowest) .. LDS_PREEMPT_PRIORITIES - 1. A task of higher priority that becomes ready (its sleep is
 * over at a tick, or a mutex it waits for is unlocked) runs at once; tasks of a lower priority run only while every
 * higher one sleeps or waits. Task 0 is main: the idle task, priority 0, it runs when nothing else can (and waits in
 * wfi). A task of the highest priority that never sleeps starves all the others: that is what priorities mean.
 *
 * The mutex: rtos_mutex_lock() takes it, or, while another task holds it, marks the task blocked and yields; the
 * scheduler never picks a blocked task. rtos_mutex_unlock() makes the waiting tasks ready again (they try again in
 * priority order). It has no priority inheritance: a low-priority holder kept from running by a middle-priority task
 * also holds back a high-priority waiter ("priority inversion"; FreeRTOS's mutexes lift the holder's priority).
 *
 * Round robin among equals: each task keeps the number of the switch that last gave it the processor, and of the
 * ready tasks of the highest priority the scheduler takes the one that waited longest. A turn ends at the first tick
 * after the task has run at least half a tick (LDS_PREEMPT_TICK / 2 cycles) in it: a task that got the processor in
 * the middle of a tick, after a higher-priority one (the shell at a key) slept again, still gets a whole turn.
 *
 * The CPU share: at every trap the MTIME cycles since the last one go to the task that ran (the trap's own cycles
 * too). Times are in ticks; rtos_sleep_ms() converts at the nominal clock LDS_PREEMPT_HZ (fast mode runs the
 * template as fast as the computer allows: a millisecond here is one at that rate).
 *
 * Each stack is filled with LDS_PREEMPT_FILL when its task is created (task info's stack_used: the high-water
 * mark). When a task is switched out with one of the lowest LDS_PREEMPT_GUARD words changed, it has run past its
 * stack: the program ends with exit code LDS_PREEMPT_OVERFLOW_EXIT + the task's id. An exception the scheduler does
 * not handle (an illegal instruction, an EBREAK) ends it with LDS_PREEMPT_FAULT_EXIT + mcause.
 *
 * Needs a target with Zicsr (build target t or t-m) and the timer of profile T (the privileged template's MMIO
 * +20..+30, or the fast core): on the plain template the timer interrupt never comes. Header only; it can be
 * included in several source files (weak symbols, one copy kept). Include it after uart.h when printf should go to
 * the UART. The program must not define lds_trap_handler itself: this header does.
 */
#ifndef LDS_PREEMPT_H
#define LDS_PREEMPT_H

#include "lds.h"

#if !defined(__riscv_zicsr)
#error "lds_preempt.h needs a target with Zicsr: build target t or t-m (-march=rv32i_zicsr_zifencei)"
#endif

#ifdef __cplusplus
extern "C" {
#endif

/* The number of task slots, task 0 (main, the idle task) included */
#ifndef LDS_PREEMPT_MAX
#define LDS_PREEMPT_MAX 8
#endif

/* Instruction cycles between two timer interrupts (MTIME counts one per instruction on profile T). The handler and
 * the scheduler take about 150 - 250 of them: 2000 leaves the tasks about nine tenths of the processor. */
#ifndef LDS_PREEMPT_TICK
#define LDS_PREEMPT_TICK 2000u
#endif

/* The nominal clock rate rtos_sleep_ms() assumes (Hz): about what the privileged template runs in fast mode. With
 * the defaults a tick is 100 ms. */
#ifndef LDS_PREEMPT_HZ
#define LDS_PREEMPT_HZ 20000u
#endif

/* Priorities 0 (the idle task only) .. LDS_PREEMPT_PRIORITIES - 1 */
#ifndef LDS_PREEMPT_PRIORITIES
#define LDS_PREEMPT_PRIORITIES 8
#endif

/* The smallest stack rtos_create() takes (bytes): the trap frame (128 bytes) and a few calls */
#define LDS_PREEMPT_MIN_STACK 256u
#define LDS_PREEMPT_FILL 0x5a5a5a5au
#define LDS_PREEMPT_GUARD 4u
/* Exit codes: a stack overflow (+ the task's id), an exception (+ mcause) */
#define LDS_PREEMPT_OVERFLOW_EXIT 0x0bad0000
#define LDS_PREEMPT_FAULT_EXIT 0x0bad1000

/* The trap frame: 32 words, slot n holds register xn, except slot 0 (mepc) and slot 2 (mstatus) */
#define LDS_PREEMPT_FRAME_WORDS 32u
#define LDS_PREEMPT_SLOT_MEPC 0
#define LDS_PREEMPT_SLOT_RA 1
#define LDS_PREEMPT_SLOT_MSTATUS 2
#define LDS_PREEMPT_SLOT_A0 10

/* A task's state */
enum { RTOS_FREE, RTOS_READY, RTOS_RUNNING, RTOS_SLEEPING, RTOS_BLOCKED };

/* A mutex: struct rtos_mutex m = RTOS_MUTEX_INIT; */
struct rtos_mutex {
  int owner;          /* the task holding it, -1: free */
  unsigned int depth; /* the times the owner has locked it (it may lock it again) */
  unsigned int waits; /* the times a task had to wait for it */
};
#define RTOS_MUTEX_INIT {-1, 0, 0}

/* What rtos_info() tells about a task */
struct rtos_info {
  int id;
  const char *name;
  int priority;
  int state;               /* RTOS_READY, RTOS_RUNNING, RTOS_SLEEPING or RTOS_BLOCKED */
  unsigned int stack_size; /* bytes; 0 for task 0, which runs on main's stack */
  unsigned int stack_used; /* bytes ever used (the high-water mark) */
  unsigned int cycles;     /* the instruction cycles it has run (its CPU share; counts past 2^32 back to 0) */
  unsigned int runs;       /* the times the scheduler switched to it */
  unsigned int wake;       /* a sleeping task: the tick it wakes at */
};

/* ---- the scheduler's state (internal: use the functions below) ---- */

struct lds_preempt_slot_ {
  unsigned int *frame; /* where its trap frame is: the stopped task */
  unsigned int *stack;
  unsigned int words;
  const char *name;
  int priority;
  int state;
  unsigned int wake;
  struct rtos_mutex *wait; /* RTOS_BLOCKED: the mutex it waits for */
  unsigned int turn;       /* the switch that last gave it the processor (round robin: the oldest goes first) */
  unsigned int cycles;
  unsigned int runs;
};

struct lds_preempt_sched_ {
  int cur;                       /* the running task */
  unsigned int ticks;            /* timer interrupts since rtos_start() */
  unsigned long long next;       /* MTIME of the next tick */
  unsigned int since;            /* MTIME (low word) at the last trap: the cycles after it go to the running task */
  unsigned int turn_from;        /* MTIME (low word) when the running task's turn began */
  unsigned int switches;         /* task switches */
  unsigned int preemptions;      /* of them, the ones a tick forced on a task that could have gone on */
  unsigned int yields;           /* ecalls */
};

__attribute__((weak)) struct lds_preempt_slot_ lds_preempt_slots_[LDS_PREEMPT_MAX];
__attribute__((weak)) struct lds_preempt_sched_ lds_preempt_sched_;

/*
 * The trap entry (mtvec). Saves the interrupted task's registers in a frame on its stack, calls the scheduler on
 * the interrupt stack, and restores the registers of the task whose frame the scheduler returns.
 */
__asm__(
    "  .pushsection .text.lds_trap_handler, \"ax\", @progbits\n"
    "  .globl lds_trap_handler\n"
    "  .type lds_trap_handler, @function\n"
    "  .p2align 2\n"
    "lds_trap_handler:\n"
    /* the frame: 32 words on the task's stack (sp stays 16-byte aligned) */
    "  addi sp, sp, -128\n"
    "  sw x1, 4(sp)\n"
    "  sw x3, 12(sp)\n"
    "  sw x4, 16(sp)\n"
    "  sw x5, 20(sp)\n"
    "  sw x6, 24(sp)\n"
    "  sw x7, 28(sp)\n"
    "  sw x8, 32(sp)\n"
    "  sw x9, 36(sp)\n"
    "  sw x10, 40(sp)\n"
    "  sw x11, 44(sp)\n"
    "  sw x12, 48(sp)\n"
    "  sw x13, 52(sp)\n"
    "  sw x14, 56(sp)\n"
    "  sw x15, 60(sp)\n"
    "  sw x16, 64(sp)\n"
    "  sw x17, 68(sp)\n"
    "  sw x18, 72(sp)\n"
    "  sw x19, 76(sp)\n"
    "  sw x20, 80(sp)\n"
    "  sw x21, 84(sp)\n"
    "  sw x22, 88(sp)\n"
    "  sw x23, 92(sp)\n"
    "  sw x24, 96(sp)\n"
    "  sw x25, 100(sp)\n"
    "  sw x26, 104(sp)\n"
    "  sw x27, 108(sp)\n"
    "  sw x28, 112(sp)\n"
    "  sw x29, 116(sp)\n"
    "  sw x30, 120(sp)\n"
    "  sw x31, 124(sp)\n"
    /* t0 is saved, so it can carry the two CSRs: slot 0 mepc, slot 2 mstatus */
    "  csrr t0, mepc\n"
    "  sw t0, 0(sp)\n"
    "  csrr t0, mstatus\n"
    "  sw t0, 8(sp)\n"
    /* the scheduler in C, on the interrupt stack: a0 = this frame in, the frame to resume out */
    "  mv a0, sp\n"
    "  lui sp, %hi(__lds_irq_stack_top)\n"
    "  addi sp, sp, %lo(__lds_irq_stack_top)\n"
    "  call lds_preempt_trap_\n"
    "  mv sp, a0\n"
    /* back into the task the scheduler picked */
    "  lw t0, 0(sp)\n"
    "  csrw mepc, t0\n"
    "  lw t0, 8(sp)\n"
    "  csrw mstatus, t0\n"
    "  lw x1, 4(sp)\n"
    "  lw x3, 12(sp)\n"
    "  lw x4, 16(sp)\n"
    "  lw x5, 20(sp)\n"
    "  lw x6, 24(sp)\n"
    "  lw x7, 28(sp)\n"
    "  lw x8, 32(sp)\n"
    "  lw x9, 36(sp)\n"
    "  lw x10, 40(sp)\n"
    "  lw x11, 44(sp)\n"
    "  lw x12, 48(sp)\n"
    "  lw x13, 52(sp)\n"
    "  lw x14, 56(sp)\n"
    "  lw x15, 60(sp)\n"
    "  lw x16, 64(sp)\n"
    "  lw x17, 68(sp)\n"
    "  lw x18, 72(sp)\n"
    "  lw x19, 76(sp)\n"
    "  lw x20, 80(sp)\n"
    "  lw x21, 84(sp)\n"
    "  lw x22, 88(sp)\n"
    "  lw x23, 92(sp)\n"
    "  lw x24, 96(sp)\n"
    "  lw x25, 100(sp)\n"
    "  lw x26, 104(sp)\n"
    "  lw x27, 108(sp)\n"
    "  lw x28, 112(sp)\n"
    "  lw x29, 116(sp)\n"
    "  lw x30, 120(sp)\n"
    "  lw x31, 124(sp)\n"
    "  addi sp, sp, 128\n"
    "  mret\n"
    "  .size lds_trap_handler, . - lds_trap_handler\n"
    "  .popsection\n");

/* Holds interrupts off and returns how they were (for rtos_irq_restore) */
static inline unsigned int rtos_irq_save(void) {
  unsigned int m;
  __asm__ volatile("csrrci %0, mstatus, 8" : "=r"(m) : : "memory");
  return m & LDS_MSTATUS_MIE;
}

/* Lets interrupts in again if rtos_irq_save found them on */
static inline void rtos_irq_restore(unsigned int m) {
  if (m) irq_enable();
}

/* Gives the processor to the next task now: an ecall, which traps into the scheduler. A task of a higher priority
 * runs, else the next one of the same priority (round robin), else this one goes on. */
static inline void rtos_yield(void) { __asm__ volatile("ecall" : : : "memory"); }

/* The next task to run: the highest priority among the ready ones (the running one too, unless it sleeps or waits),
 * and among those the one whose last turn is the oldest, so tasks of the same priority take turns. The running task
 * had the latest turn: it goes on only when no other task of its priority is ready. */
__attribute__((weak)) int lds_preempt_pick_(void) {
  int next = 0;
  int best = -1;
  unsigned int oldest = 0;
  for (int j = 0; j < LDS_PREEMPT_MAX; j++) {
    struct lds_preempt_slot_ *t = &lds_preempt_slots_[j];
    if (t->state != RTOS_READY && t->state != RTOS_RUNNING) continue;
    /* turns are counted with wraps: a - b < 0 as a signed number means a is older */
    if (t->priority > best || (t->priority == best && (int)(t->turn - oldest) < 0)) {
      best = t->priority;
      oldest = t->turn;
      next = j;
    }
  }
  return next;
}

/* The scheduler, called by lds_trap_handler with the interrupted task's frame; returns the frame to resume */
__attribute__((weak, used)) unsigned int *lds_preempt_trap_(unsigned int *frame) {
  struct lds_preempt_sched_ *s = &lds_preempt_sched_;
  struct lds_preempt_slot_ *t = &lds_preempt_slots_[s->cur];
  unsigned int cause = csr_read(mcause);
  t->frame = frame;
  unsigned int now_lo = LDS_MTIME;
  t->cycles += now_lo - s->since;
  s->since = now_lo;
  int forced = 0, keep = 0;
  if (cause == (LDS_CAUSE_INTERRUPT | LDS_IRQ_TIMER)) {
    /* a tick: the next one LDS_PREEMPT_TICK cycles after this one (or after now, if ticks were missed) */
    unsigned long long now = timer_now();
    s->next += LDS_PREEMPT_TICK;
    if ((long long)(s->next - now) <= 0) s->next = now + LDS_PREEMPT_TICK;
    timer_set(s->next);
    s->ticks++;
    for (int j = 1; j < LDS_PREEMPT_MAX; j++) {
      struct lds_preempt_slot_ *w = &lds_preempt_slots_[j];
      if (w->state == RTOS_SLEEPING && (int)(s->ticks - w->wake) >= 0) w->state = RTOS_READY;
    }
    forced = t->state == RTOS_RUNNING;
    /* a turn shorter than half a tick goes on (unless a higher priority is ready, below) */
    keep = forced && now_lo - s->turn_from < LDS_PREEMPT_TICK / 2u;
  } else if (cause == LDS_CAUSE_ECALL_M) {
    /* rtos_yield(): the processor left mepc on the ecall, the task goes on after it */
    frame[LDS_PREEMPT_SLOT_MEPC] += 4;
    s->yields++;
  } else {
    exit(LDS_PREEMPT_FAULT_EXIT + (int)(cause & 0xfffu));
  }
  int next = lds_preempt_pick_();
  if (keep && lds_preempt_slots_[next].priority == t->priority) next = s->cur;
  if (next == s->cur) return frame;
  /* the task leaves the processor: did it run past its stack? */
  if (t->words)
    for (unsigned int g = 0; g < LDS_PREEMPT_GUARD; g++)
      if (t->stack[g] != LDS_PREEMPT_FILL) exit(LDS_PREEMPT_OVERFLOW_EXIT + s->cur);
  struct lds_preempt_slot_ *n = &lds_preempt_slots_[next];
  if (t->state == RTOS_RUNNING) t->state = RTOS_READY;
  if (forced) s->preemptions++;
  s->switches++;
  n->state = RTOS_RUNNING;
  n->runs++;
  n->turn = s->switches;
  s->turn_from = now_lo;
  s->cur = next;
  return n->frame;
}

/* ---- the API ---- */

/* The id of the running task (0: main, the idle task) */
static inline int rtos_self(void) { return lds_preempt_sched_.cur; }

/* The ticks since rtos_start() */
static inline unsigned int rtos_ticks(void) { return lds_preempt_sched_.ticks; }

/* Milliseconds as ticks at LDS_PREEMPT_HZ (at least 1 for ms > 0). With the defaults a tick is a whole number of
 * milliseconds (100), so it is one 32-bit division; else 64-bit arithmetic, which the run-time does slowly. */
static inline unsigned int rtos_ms_to_ticks(unsigned int ms) {
#if (LDS_PREEMPT_TICK * 1000ull) % LDS_PREEMPT_HZ == 0
  unsigned int t = ms / (unsigned int)(LDS_PREEMPT_TICK * 1000ull / LDS_PREEMPT_HZ);
#else
  unsigned int t = (unsigned int)((unsigned long long)ms * LDS_PREEMPT_HZ / (1000ull * LDS_PREEMPT_TICK));
#endif
  return t ? t : ms ? 1u : 0u;
}

/* Ends the running task (returning from its function does the same); its slot is free again */
__attribute__((weak, noreturn)) void rtos_exit(void) {
  irq_disable();
  if (lds_preempt_sched_.cur == 0) exit(0);
  lds_preempt_slots_[lds_preempt_sched_.cur].state = RTOS_FREE;
  rtos_yield(); /* never comes back: a free slot is never picked */
  exit(-1);
}

/*
 * Starts fn(arg) as a new task of `priority` (1 .. LDS_PREEMPT_PRIORITIES - 1) on `stack` (`size` bytes, at least
 * LDS_PREEMPT_MIN_STACK; a static array), named `name` (not copied). Returns its id (1 .. LDS_PREEMPT_MAX - 1), or -1
 * when every slot is taken, the stack is too small or the priority out of range. Before rtos_start() or from a task.
 *
 * The new task's stack gets a frame as if a trap had stopped it just before its first instruction: mepc = fn,
 * a0 = arg, ra = rtos_exit (where fn returns to), mstatus with MPIE set (interrupts on once mret runs).
 */
__attribute__((weak)) int rtos_create(void (*fn)(void *), void *arg, void *stack, unsigned int size, int priority, const char *name) {
  unsigned int base = ((unsigned int)stack + 3u) & ~3u;
  unsigned int top = ((unsigned int)stack + size) & ~15u;
  if (!fn || priority < 1 || priority >= LDS_PREEMPT_PRIORITIES || top < base + LDS_PREEMPT_MIN_STACK) return -1;
  unsigned int m = rtos_irq_save();
  int id = 1;
  while (id < LDS_PREEMPT_MAX && lds_preempt_slots_[id].state != RTOS_FREE) id++;
  if (id >= LDS_PREEMPT_MAX) {
    rtos_irq_restore(m);
    return -1;
  }
  struct lds_preempt_slot_ *t = &lds_preempt_slots_[id];
  t->stack = (unsigned int *)base;
  t->words = (top - base) / 4u;
  for (unsigned int i = 0; i < t->words; i++) t->stack[i] = LDS_PREEMPT_FILL;
  unsigned int *frame = (unsigned int *)(top - 4u * LDS_PREEMPT_FRAME_WORDS);
  for (unsigned int i = 0; i < LDS_PREEMPT_FRAME_WORDS; i++) frame[i] = 0;
  frame[LDS_PREEMPT_SLOT_MEPC] = (unsigned int)fn;
  frame[LDS_PREEMPT_SLOT_RA] = (unsigned int)&rtos_exit;
  frame[LDS_PREEMPT_SLOT_MSTATUS] = LDS_MSTATUS_MPIE | (3u << 11); /* MPIE: MIE = 1 after mret; MPP = machine */
  frame[LDS_PREEMPT_SLOT_A0] = (unsigned int)arg;
  t->frame = frame;
  t->name = name ? name : "?";
  t->priority = priority;
  t->wake = 0;
  t->wait = 0;
  t->turn = lds_preempt_sched_.switches;
  t->cycles = 0;
  t->runs = 0;
  t->state = RTOS_READY;
  rtos_irq_restore(m);
  /* a task of a higher priority than the running one runs at once */
  if (lds_preempt_slots_[0].state != RTOS_FREE && priority > lds_preempt_slots_[lds_preempt_sched_.cur].priority) rtos_yield();
  return id;
}

/*
 * Starts the scheduler: main becomes task 0, the idle task, the timer ticks every LDS_PREEMPT_TICK cycles, and the
 * highest-priority task runs. Never returns: main goes on as the idle loop (wfi) whenever nothing else can run.
 */
__attribute__((weak, noreturn)) void rtos_start(void) {
  struct lds_preempt_sched_ *s = &lds_preempt_sched_;
  struct lds_preempt_slot_ *idle = &lds_preempt_slots_[0];
  irq_disable();
  idle->state = RTOS_RUNNING;
  idle->priority = 0;
  idle->name = "idle";
  s->cur = 0;
  s->since = s->turn_from = LDS_MTIME;
  s->next = timer_now() + LDS_PREEMPT_TICK;
  timer_set(s->next);
  csr_set(mie, LDS_MIE_MTIE);
  irq_enable();
  rtos_yield();
  for (;;) __asm__ volatile("wfi");
}

/* Sleeps `ticks` ticks (0: only yields); the other tasks run meanwhile */
__attribute__((weak)) void rtos_sleep(unsigned int ticks) {
  if (ticks) {
    unsigned int m = rtos_irq_save();
    struct lds_preempt_slot_ *t = &lds_preempt_slots_[lds_preempt_sched_.cur];
    t->wake = lds_preempt_sched_.ticks + ticks;
    t->state = RTOS_SLEEPING;
    rtos_yield(); /* comes back at the first tick at or after t->wake */
    rtos_irq_restore(m);
  } else {
    rtos_yield();
  }
}

/* Sleeps `ms` milliseconds at LDS_PREEMPT_HZ (rounded down to ticks, at least one) */
static inline void rtos_sleep_ms(unsigned int ms) { rtos_sleep(rtos_ms_to_ticks(ms)); }

/* Takes the mutex: waits (blocked, not spinning) while another task holds it. The owner may take it again. */
__attribute__((weak)) void rtos_mutex_lock(struct rtos_mutex *mx) {
  unsigned int m = rtos_irq_save();
  int self = lds_preempt_sched_.cur;
  while (mx->owner >= 0 && mx->owner != self) {
    struct lds_preempt_slot_ *t = &lds_preempt_slots_[self];
    t->state = RTOS_BLOCKED;
    t->wait = mx;
    mx->waits++;
    rtos_yield(); /* back once rtos_mutex_unlock made it ready: try again */
  }
  mx->owner = self;
  mx->depth++;
  rtos_irq_restore(m);
}

/* Takes the mutex if it is free (or this task's): returns 1, else 0 at once */
__attribute__((weak)) int rtos_mutex_trylock(struct rtos_mutex *mx) {
  unsigned int m = rtos_irq_save();
  int self = lds_preempt_sched_.cur;
  int ok = mx->owner < 0 || mx->owner == self;
  if (ok) {
    mx->owner = self;
    mx->depth++;
  }
  rtos_irq_restore(m);
  return ok;
}

/* Gives the mutex back (as often as it was taken); the tasks waiting for it are ready again, and one of a higher
 * priority than this task runs at once */
__attribute__((weak)) void rtos_mutex_unlock(struct rtos_mutex *mx) {
  unsigned int m = rtos_irq_save();
  int self = lds_preempt_sched_.cur;
  int higher = 0;
  if (mx->owner == self && --mx->depth == 0) {
    mx->owner = -1;
    for (int j = 1; j < LDS_PREEMPT_MAX; j++) {
      struct lds_preempt_slot_ *w = &lds_preempt_slots_[j];
      if (w->state == RTOS_BLOCKED && w->wait == mx) {
        w->state = RTOS_READY;
        w->wait = 0;
        if (w->priority > lds_preempt_slots_[self].priority) higher = 1;
      }
    }
  }
  if (higher) rtos_yield();
  rtos_irq_restore(m);
}

/* Changes task `id`'s priority (1 .. LDS_PREEMPT_PRIORITIES - 1); returns 0, or -1 for task 0, a free slot or a bad
 * priority. The scheduler goes by it from the next yield or tick on. */
__attribute__((weak)) int rtos_set_priority(int id, int priority) {
  if (id <= 0 || id >= LDS_PREEMPT_MAX || priority < 1 || priority >= LDS_PREEMPT_PRIORITIES) return -1;
  unsigned int m = rtos_irq_save();
  int ok = lds_preempt_slots_[id].state != RTOS_FREE;
  if (ok) lds_preempt_slots_[id].priority = priority;
  rtos_irq_restore(m);
  if (ok) rtos_yield();
  return ok ? 0 : -1;
}

/* The id of the next task after `id` (start with -1), or -1 after the last */
__attribute__((weak)) int rtos_next(int id) {
  for (int j = id < 0 ? 0 : id + 1; j < LDS_PREEMPT_MAX; j++)
    if (j == 0 || lds_preempt_slots_[j].state != RTOS_FREE) return j;
  return -1;
}

/* Fills *info about task `id`; returns 0, or -1 when there is no such task */
__attribute__((weak)) int rtos_info(int id, struct rtos_info *info) {
  if (id < 0 || id >= LDS_PREEMPT_MAX) return -1;
  unsigned int m = rtos_irq_save();
  struct lds_preempt_slot_ *t = &lds_preempt_slots_[id];
  if (id != 0 && t->state == RTOS_FREE) {
    rtos_irq_restore(m);
    return -1;
  }
  unsigned int free_words = 0;
  while (free_words < t->words && t->stack[free_words] == LDS_PREEMPT_FILL) free_words++;
  info->id = id;
  info->name = t->name ? t->name : "main";
  info->priority = t->priority;
  info->state = t->state == RTOS_FREE ? RTOS_RUNNING : t->state;
  info->stack_size = t->words * 4u;
  info->stack_used = (t->words - free_words) * 4u;
  info->cycles = t->cycles + (id == lds_preempt_sched_.cur ? LDS_MTIME - lds_preempt_sched_.since : 0);
  info->runs = t->runs;
  info->wake = t->wake;
  rtos_irq_restore(m);
  return 0;
}

/* A state's name: "ready", "run", "sleep", "wait" or "free" */
static inline const char *rtos_state_name(int state) {
  return state == RTOS_READY ? "ready" : state == RTOS_RUNNING ? "run" : state == RTOS_SLEEPING ? "sleep" : state == RTOS_BLOCKED ? "wait" : "free";
}

/* Task switches, of them the ones a tick forced (preemptions), and the yields (ecalls) since rtos_start() */
static inline unsigned int rtos_switches(void) { return lds_preempt_sched_.switches; }
static inline unsigned int rtos_preemptions(void) { return lds_preempt_sched_.preemptions; }
static inline unsigned int rtos_yields(void) { return lds_preempt_sched_.yields; }

#ifdef __cplusplus
}
#endif

#endif
