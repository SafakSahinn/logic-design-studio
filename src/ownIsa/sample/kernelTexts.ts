// The kernel samples of LDS-16 (6.x, docs/design/v6x-own-isa-os.md section 7): a small multitasking kernel in C with
// its context switch in the assembly tab (project source "cAsm"), in two stages:
//   - cooperative: a task gives the CPU away only by calling yield() or sleep(); the switch is a function call, so
//     only what a function must keep (r5, r6 and sp) is saved; ticks come from polling the timer,
//   - preemptive: the timer interrupt also takes the CPU from a task that never yields; the switch can happen
//     between any two instructions, so every register, EPC and STATUS are saved.
// Each sample's C text is its kernel part followed by its task part; the tests build the kernel parts with tasks of
// their own (tests/own-isa/kernel.ts).

// ---------------------------------------------------------------------------------------------------------------
// Stage 1: the cooperative kernel

export const LDS16_COOP_KERNEL_C = `// LDS-16 sample: a cooperative multitasking kernel. Three tasks take turns on one CPU; each one gives the CPU to
// the next by calling yield() (or sleep()). Nothing takes the CPU away from a task that does not, so there are no
// interrupts here at all: the next sample (preemptive kernel) adds them.
//
// Every task has its own stack. To switch tasks, yield() (in the assembly tab) pushes the two registers a C
// function must give back to its caller, r5 (fp) and r6 (the return address), on the running task's stack, hands
// that stack pointer to pick_next() below and continues on the stack pick_next() returns: it pops r5 and r6 there
// and returns with "jr r6" into the other task, which then returns from its own call of yield(). r1 - r4 need no
// saving: a called function may change them anyway.
//
// The saved frame of a task that is not running, sp points at word 0:
//     sp+0 r5     sp+1 r6 (where the task goes on)
// A new task's stack starts as if it had called yield(): r6 = task_start (assembly tab), and above the frame the
// address of the task's function, which task_start calls; when the function returns, it returns into task_exit().
//
// Time: the timer counts clock cycles with its interrupt off, and its pending bit is set on every wrap. The
// kernel looks at that bit at every switch: set means one tick passed (it is cleared then). When a task runs
// longer than a tick without yielding, the bit is set twice before the kernel sees it and a tick is lost: in a
// cooperative system one slow task delays all the others, and the clock too.
//
// Memory (DMEM, word addresses): the C globals from 0 up (the kernel tables and the task stacks), main()'s stack
// from 0x7FFF down. main() starts the tasks and then is the idle task: it runs when no task is ready.

/* ---------------- the kernel ---------------- */
#define MAX_TASKS   4               /* tasks 0..3; slot 4 is the idle task, main() itself */
#define IDLE        MAX_TASKS
#define STACK_WORDS 64              /* every task stack is unsigned stack[STACK_WORDS] */
#define CANARY      0x5AFE          /* stack[0]: changes only when the stack overflowed */
#define FREE        0               /* task states */
#define READY       1
#define SLEEPING    2
#define PANIC_STACK 0xE001          /* exit code: a task's stack overflowed */

#define timer_period ((volatile unsigned *)TIMER_PERIOD)
#define timer_ctrl   ((volatile unsigned *)TIMER_CTRL)
#define exit_code    ((volatile unsigned *)EXIT)

unsigned tick_period = 2000;        /* clock cycles per tick: longer than the longest stretch between two switches
                                       here (about 1700 cycles: task C's print_num divides), so no tick is missed */
unsigned ticks;                     /* ticks since kernel_start() */
int task_state[MAX_TASKS + 1];
unsigned *task_sp[MAX_TASKS + 1];   /* the saved frame of every task that is not running */
unsigned *task_stack[MAX_TASKS + 1];/* the lowest word of its stack, the canary (idle: none) */
unsigned task_wake[MAX_TASKS];      /* a SLEEPING task becomes READY at this tick */
int current = IDLE;                 /* the running task */
int last = MAX_TASKS - 1;           /* the task that ran last: the round robin goes on after it */
int live;                           /* tasks created and not finished */
unsigned switches;                  /* how often the CPU went to another task */

void yield(void);                   /* the assembly tab */
void task_start(void);

/* Called by yield() with the running task's saved frame; returns the frame of the task to run next */
unsigned *pick_next(unsigned *sp) {
    int i, n, next, cur = current;
    unsigned now;
    unsigned *base = task_stack[cur];
    task_sp[cur] = sp;
    if (base && *base != CANARY) *exit_code = PANIC_STACK;
    if (*timer_ctrl & 2) {          /* the timer wrapped: one tick */
        *timer_ctrl = 2;            /* clear pending (bit 1), interrupt stays off (bit 0) */
        now = ticks + 1;
        ticks = now;
        for (i = 0; i < MAX_TASKS; i++)   /* every tick is looked at, so "equal" finds each wake tick */
            if (task_state[i] == SLEEPING && task_wake[i] == now) task_state[i] = READY;
    }
    /* Round robin: the first ready task after the one that ran last; the idle task when nobody is ready. Every
       slot is looked at, so picking takes as long whichever task comes next: the time the kernel needs is taken
       from the next task's tick, and it must be the same for all of them. */
    next = IDLE;
    n = last;
    for (i = 0; i < MAX_TASKS; i++) {
        n = n + 1;
        if (n == MAX_TASKS) n = 0;
        if (task_state[n] == READY && next == IDLE) next = n;
    }
    if (next != cur) switches++;
    if (next != IDLE) last = next;
    current = next;
    return task_sp[next];
}

/* A task's function returns here: the slot is free again, and the task never runs again */
void task_exit(void) {
    task_state[current] = FREE;
    live--;
    yield();
}

/* A new task that runs fn on stack (STACK_WORDS words); its number, or -1 when all slots are taken */
int task_create(unsigned fn, unsigned *stack) {
    int id;
    unsigned *f;
    for (id = 0; id < MAX_TASKS && task_state[id] != FREE; id++) ;
    if (id == MAX_TASKS) return -1;
    stack[0] = CANARY;
    f = stack + STACK_WORDS - 3;    /* the frame, and fn above it */
    f[0] = 0;                       /* r5 */
    f[1] = (unsigned)task_start;    /* r6: yield() returns into task_start */
    f[2] = fn;
    task_sp[id] = f;
    task_stack[id] = stack;
    task_state[id] = READY;
    live++;
    return id;
}

/* Gives the CPU away for at least n ticks (sleep(0) is a yield) */
void sleep(unsigned n) {
    task_wake[current] = ticks + n;
    if (n) task_state[current] = SLEEPING;
    yield();
}

/* Starts the tick count; the caller (main) is the idle task from now on */
void kernel_start(void) {
    *timer_period = tick_period;
    *timer_ctrl = 2;
    yield();                        /* the first task starts now */
}
`;

export const LDS16_COOP_TASKS_C = `
/* ---------------- the tasks ---------------- */
#define out ((volatile unsigned *)OUT)
#define tty ((volatile int *)TTY)

unsigned stack_a[STACK_WORDS], stack_b[STACK_WORDS], stack_c[STACK_WORDS];
unsigned count_a, blinks_b, lines_c;

/* OUT is one 16-bit register shown as four hex digits: task A owns the two low digits, task B the two high ones.
   Changing one byte reads OUT and writes it back; no other task can run in between, because a task is only left
   where it calls yield() or sleep(). */
void out_set(unsigned mask, unsigned value) {
    *out = (*out & ~mask) | value;
}

void putc(int c) { *tty = c; }
void puts(char *s) { while (*s) putc(*s++); }
void print_num(unsigned n) {
    char d[6];
    int i = 0;
    do { d[i++] = '0' + n % 10; n = n / 10; } while (n != 0);
    while (i > 0) putc(d[--i]);
}

/* Task A: counts 1..255 on the low digits, one step per turn */
void task_a(void) {
    while (count_a < 255) {
        count_a++;
        out_set(0x00FF, count_a);
        yield();
    }
}

/* Task B: blinks the high digits, AA and 55, every tick, 16 times */
void task_b(void) {
    while (blinks_b < 16) {
        out_set(0xFF00, blinks_b & 1 ? 0x5500 : 0xAA00);
        blinks_b++;
        sleep(1);
    }
}

/* Task C: a line on the TTY every 4 ticks; a yield between two characters */
void task_c(void) {
    char *s;
    while (lines_c < 4) {
        lines_c++;
        for (s = "Task C, line "; *s; s++) { putc(*s); yield(); }
        print_num(lines_c);
        putc('\\n');
        sleep(4);
    }
}

int main(void) {
    task_create((unsigned)task_a, stack_a);
    task_create((unsigned)task_b, stack_b);
    task_create((unsigned)task_c, stack_c);
    kernel_start();
    while (live > 0) yield();       /* the idle task: the kernel comes back here when no task is ready */
    return switches;                /* every task has finished */
}
`;

export const LDS16_COOP_C_TEXT = LDS16_COOP_KERNEL_C + LDS16_COOP_TASKS_C;

export const LDS16_COOP_ASM_TEXT = `; The cooperative kernel's context switch (the C tab has the kernel). C calls these routines like C functions:
; the argument at sp + 0, the result in r1, r5 and r7 kept, return with "jr r6".
        .text

; void yield(void): gives the CPU to the next ready task and returns when this task's turn comes again.
_yield: addi r7, r7, -2
        sw   r5, 0(r7)        ; the frame: r5 and r6 (where this task goes on)
        sw   r6, 1(r7)
        mov  r1, r7           ; r1 = this task's frame
        addi r7, r7, -1
        sw   r1, 0(r7)        ; the argument of pick_next
        jal  _pick_next       ; r1 = the frame of the task to run (it may be this one)
        mov  r7, r1           ; the switch: from here on the other task's stack
        lw   r5, 0(r7)
        lw   r6, 1(r7)
        addi r7, r7, 2
        jr   r6               ; into the other task, out of its own call of yield()

; A new task's first turn: yield() returns here with the task's function on the stack. The function is called with
; r6 = task_exit, so returning from it ends the task.
_task_start:
        lw   r1, 0(r7)
        addi r7, r7, 1        ; the task's stack is empty now
        la   r6, _task_exit
        jr   r1
`;

// ---------------------------------------------------------------------------------------------------------------
// Stage 2: the preemptive kernel

export const LDS16_PREEMPT_KERNEL_C = `// LDS-16 sample: a preemptive multitasking kernel. Three tasks share one CPU; the timer interrupt moves it from
// one to the next, also away from a task that never gives it up (task A).
//
// The timer interrupts every tick_period clock cycles. The CPU then stops the running task between two
// instructions: EPC = the PC it was at, STATUS.PIE = IE, IE = 0, CAUSE = 1, PC = IVEC = kernel_entry (assembly tab).
// kernel_entry saves every register of the task on the task's own stack, with EPC and STATUS, and calls
// schedule() below on the kernel's own stack. schedule() keeps the task's stack pointer, picks the next ready task
// and returns its stack pointer; kernel_entry switches sp to it, restores what was saved there and returns into
// that task with eret. yield() and sleep() enter the same way with the trap instruction (CAUSE = 2).
//
// The saved frame of a task that is not running, sp points at word 0 (8 words):
//     sp+0 r1   sp+1 r2   sp+2 r3   sp+3 r4   sp+4 r5 (fp)   sp+5 r6 (lr)   sp+6 EPC   sp+7 STATUS
// STATUS is saved with IE = 0 (as the interrupt left it) and PIE = the task's IE, so eret gives every task back
// its own IE. A new task's stack starts with such a frame: EPC = the task's function, STATUS.PIE = 1, r6 =
// task_exit, so the first eret starts the function with interrupts on and its return ends the task.
//
// Kernel tables are changed by schedule() (interrupts off) and by the tasks. A task changes them only with
// interrupts off, irq_save() ... irq_restore(), or the timer could run schedule() in the middle of the change.
//
// Memory (DMEM, word addresses): the C globals from 0 up (the kernel tables, the task stacks), then the kernel
// stack (assembly tab); main()'s stack from 0x7FFF down. main() starts the tasks and then is the idle task: it runs
// when no task is ready.

/* ---------------- the kernel ---------------- */
#define MAX_TASKS   4               /* tasks 0..3; slot 4 is the idle task, main() itself */
#define IDLE        MAX_TASKS
#define STACK_WORDS 64              /* every task stack is unsigned stack[STACK_WORDS] */
#define CANARY      0x5AFE          /* stack[0]: changes only when the stack overflowed */
#define FREE        0               /* task states */
#define READY       1
#define SLEEPING    2
#define FRAME_WORDS 8               /* the saved frame, see above */
#define STATUS_PIE  2
#define CAUSE_TIMER 1
#define CAUSE_TRAP  2
#define PANIC_STACK 0xE001          /* exit codes: a task's stack overflowed, */
#define PANIC_CAUSE 0xE002          /* an illegal instruction */

#define timer_period ((volatile unsigned *)TIMER_PERIOD)
#define timer_ctrl   ((volatile unsigned *)TIMER_CTRL)
#define exit_code    ((volatile unsigned *)EXIT)

unsigned tick_period = 1000;        /* clock cycles per tick. A switch costs about 190 cycles (260 at most), taken
                                       from the tick of the task that comes next; it must stay well below the period */
volatile unsigned ticks;            /* ticks since kernel_start() */
int task_state[MAX_TASKS + 1];
unsigned *task_sp[MAX_TASKS + 1];   /* the saved frame of every task that is not running */
unsigned *task_stack[MAX_TASKS + 1];/* the lowest word of its stack, the canary (idle: none) */
unsigned task_wake[MAX_TASKS];      /* a SLEEPING task becomes READY at this tick */
int current = IDLE;                 /* the running task */
int last = MAX_TASKS - 1;           /* the task that ran last: the round robin goes on after it */
int live;                           /* tasks created and not finished */
unsigned switches;                  /* how often the CPU went to another task */
int partial;                        /* the running task came in through a trap, part way into a tick */

void kernel_entry(void);            /* the assembly tab */

/* Interrupts off; returns STATUS from before, for irq_restore */
unsigned irq_save(void) {
    unsigned s = __mfc(1);
    __di();
    return s;
}
void irq_restore(unsigned s) { __mtc(1, s); }

/* Called by kernel_entry (interrupts off) with the running task's saved frame; returns the frame to run next */
unsigned *schedule(unsigned *sp) {
    int i, n, next, cur = current;
    unsigned now, cause = __mfc(2);
    unsigned *base = task_stack[cur];
    task_sp[cur] = sp;
    if (base && *base != CANARY) *exit_code = PANIC_STACK;
    if (cause == CAUSE_TIMER) {
        *timer_ctrl = 3;            /* clear pending (bit 1), the interrupt stays on (bit 0) */
        now = ticks + 1;
        ticks = now;
        for (i = 0; i < MAX_TASKS; i++)   /* every tick is looked at, so "equal" finds each wake tick */
            if (task_state[i] == SLEEPING && task_wake[i] == now) task_state[i] = READY;
        /* A task that came in part way into the tick (another one yielded) keeps the CPU for the next whole
           tick. Without this rule a task could get only the rest of a tick every time, as little as one
           instruction, and never get anything done. */
        if (partial && cur != IDLE && task_state[cur] == READY) {
            partial = 0;
            return sp;
        }
    } else if (cause != CAUSE_TRAP) *exit_code = PANIC_CAUSE;
    partial = cause != CAUSE_TIMER;
    /* Round robin: the first ready task after the one that ran last; the idle task when nobody is ready. Every
       slot is looked at, so picking takes as long whichever task comes next: the time the kernel needs is taken
       from the next task's tick, and it must be the same for all of them. */
    next = IDLE;
    n = last;
    for (i = 0; i < MAX_TASKS; i++) {
        n = n + 1;
        if (n == MAX_TASKS) n = 0;
        if (task_state[n] == READY && next == IDLE) next = n;
    }
    if (next != cur) switches++;
    if (next != IDLE) last = next;
    current = next;
    return task_sp[next];
}

/* Gives the CPU to the next ready task (this one stays ready) */
void yield(void) { __trap(); }

/* A task's function returns here: the slot is free again, and the task never runs again */
void task_exit(void) {
    __di();
    task_state[current] = FREE;
    live--;
    __trap();
}

/* A new task that runs fn on stack (STACK_WORDS words); its number, or -1 when all slots are taken */
int task_create(unsigned fn, unsigned *stack) {
    int id, i;
    unsigned *f;
    unsigned s = irq_save();
    for (id = 0; id < MAX_TASKS && task_state[id] != FREE; id++) ;
    if (id == MAX_TASKS) {
        irq_restore(s);
        return -1;
    }
    stack[0] = CANARY;
    f = stack + STACK_WORDS - FRAME_WORDS;
    for (i = 0; i < 4; i++) f[i] = 0;   /* r1 - r4 */
    f[4] = (unsigned)(stack + STACK_WORDS); /* r5 */
    f[5] = (unsigned)task_exit;     /* r6: the function returns into task_exit */
    f[6] = fn;                      /* EPC */
    f[7] = STATUS_PIE;              /* eret turns interrupts on in the task */
    task_sp[id] = f;
    task_stack[id] = stack;
    task_state[id] = READY;
    live++;
    irq_restore(s);
    return id;
}

/* Gives the CPU away for at least n ticks (sleep(0) is a yield) */
void sleep(unsigned n) {
    unsigned s = irq_save();
    task_wake[current] = ticks + n;
    if (n) task_state[current] = SLEEPING;
    __trap();                       /* taken with interrupts off; the task goes on here when it is woken */
    irq_restore(s);
}

/* Starts the timer; the caller (main) is the idle task from now on */
void kernel_start(void) {
    __mtc(3, kernel_entry);         /* IVEC */
    *timer_period = tick_period;
    *timer_ctrl = 1;                /* the timer may interrupt */
    __ei();
    yield();                        /* the first task starts now, not at the first tick */
}
`;

export const LDS16_PREEMPT_TASKS_C = `
/* ---------------- the tasks ---------------- */
#define out ((volatile unsigned *)OUT)
#define tty ((volatile int *)TTY)

unsigned stack_a[STACK_WORDS], stack_b[STACK_WORDS], stack_c[STACK_WORDS];
unsigned count_a, blinks_b, lines_c;

/* OUT is one 16-bit register shown as four hex digits: task A owns the two low digits, task B the two high ones.
   Changing one byte reads OUT and writes it back. A switch between the read and the write would put the other
   task's old byte back, so interrupts are off for those steps. */
void out_set(unsigned mask, unsigned value) {
    unsigned s = irq_save();
    *out = (*out & ~mask) | value;
    irq_restore(s);
}

void putc(int c) { *tty = c; }
void puts(char *s) { while (*s) putc(*s++); }
void print_num(unsigned n) {
    char d[6];
    int i = 0;
    do { d[i++] = '0' + n % 10; n = n / 10; } while (n != 0);
    while (i > 0) putc(d[--i]);
}

/* Task A: counts on the low digits as fast as it can and never yields; only the timer takes the CPU from it */
void task_a(void) {
    for (;;) {
        count_a++;
        out_set(0x00FF, count_a & 0xFF);
    }
}

/* Task B: blinks the high digits, AA and 55, every 2 ticks */
void task_b(void) {
    for (;;) {
        out_set(0xFF00, blinks_b & 1 ? 0x5500 : 0xAA00);
        blinks_b++;
        sleep(2);
    }
}

/* Task C: a line on the TTY every 3 ticks, 8 lines, then it ends */
void task_c(void) {
    puts("Task C starts\\n");
    while (lines_c < 8) {
        sleep(3);
        lines_c++;
        puts("Task C, line ");
        print_num(lines_c);
        putc('\\n');
    }
    puts("Task C is done\\n");
}

int main(void) {
    task_create((unsigned)task_a, stack_a);
    task_create((unsigned)task_b, stack_b);
    task_create((unsigned)task_c, stack_c);
    kernel_start();
    while (live > 0) ;              /* the idle task: runs when no task is ready */
    __di();
    return switches;                /* every task has finished */
}
`;

export const LDS16_PREEMPT_C_TEXT = LDS16_PREEMPT_KERNEL_C + LDS16_PREEMPT_TASKS_C;

export const LDS16_PREEMPT_ASM_TEXT = `; The preemptive kernel's context switch (the C tab has the kernel). The timer interrupt and the trap instruction
; (yield, sleep) enter here, IVEC = kernel_entry, with interrupts off. Nothing here may change a register before it
; is saved, and the frame must be exactly the one task_create() builds:
;     sp+0 r1   sp+1 r2   sp+2 r3   sp+3 r4   sp+4 r5   sp+5 r6   sp+6 EPC   sp+7 STATUS
        .text
_kernel_entry:
        addi r7, r7, -8       ; the frame, on the running task's stack
        sw   r1, 0(r7)
        sw   r2, 1(r7)
        sw   r3, 2(r7)
        sw   r4, 3(r7)
        sw   r5, 4(r7)
        sw   r6, 5(r7)
        mfc  r1, epc          ; where the task goes on
        sw   r1, 6(r7)
        mfc  r1, status       ; IE = 0, PIE = the task's IE
        sw   r1, 7(r7)
        mov  r1, r7           ; r1 = this task's frame
        la   r7, kstack_top   ; schedule() runs on the kernel stack, not on a task's
        addi r7, r7, -1
        sw   r1, 0(r7)        ; the argument of schedule
        jal  _schedule        ; r1 = the frame of the task to run (it may be this one)
        mov  r7, r1           ; the switch: from here on the other task's stack
        lw   r1, 7(r7)
        mtc  status, r1       ; still IE = 0; PIE = that task's IE, which eret puts back
        lw   r1, 6(r7)
        mtc  epc, r1
        lw   r1, 0(r7)
        lw   r2, 1(r7)
        lw   r3, 2(r7)
        lw   r4, 3(r7)
        lw   r5, 4(r7)
        lw   r6, 5(r7)
        addi r7, r7, 8        ; the task's sp as it was when it stopped
        eret                  ; PC = EPC, IE = PIE: into the task

        .data
kstack: .space 48             ; the kernel stack: schedule() and what it calls
kstack_top:
`;
