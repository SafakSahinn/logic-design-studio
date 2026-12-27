/*
 * Copyright (c) 2026 Logic Design Studio contributors
 * SPDX-License-Identifier: Apache-2.0
 *
 * The A extension on the lds_v board: four threads of one priority, time-sliced every tick, each add to shared
 * counters ROUNDS times: an atomic_t through atomic_inc (AMOADD.W), another through an atomic_cas retry loop
 * (LR.W / SC.W), and a plain int inside a k_spinlock. With CONFIG_RISCV_ISA_EXT_A Zephyr's atomics are the compiler
 * builtins, so every count is exact only if the core's AMOs and its LR / SC reservation work. The main thread joins
 * the workers and prints the totals, then the shell-less image idles.
 */

#include <zephyr/kernel.h>
#include <zephyr/spinlock.h>
#include <zephyr/sys/atomic.h>
#include <zephyr/sys/printk.h>

#define WORKERS    4
#define ROUNDS     20000
#define STACK_SIZE 1024

static atomic_t amo_count;
static atomic_t cas_count;
static atomic_t flags;
static struct k_spinlock lock;
static int locked_count;
static int slices[WORKERS];

K_THREAD_STACK_ARRAY_DEFINE(stacks, WORKERS, STACK_SIZE);
static struct k_thread threads[WORKERS];

static void worker(void *p1, void *p2, void *p3)
{
	int id = (int)(uintptr_t)p1;
	int64_t last = k_uptime_ticks();

	ARG_UNUSED(p2);
	ARG_UNUSED(p3);
	for (int i = 0; i < ROUNDS; i++) {
		atomic_inc(&amo_count);

		atomic_val_t old;

		do {
			old = atomic_get(&cas_count);
		} while (!atomic_cas(&cas_count, old, old + 1));

		k_spinlock_key_t key = k_spin_lock(&lock);

		locked_count++;
		k_spin_unlock(&lock, key);

		/* a tick went by: some other worker may have run in between */
		int64_t now = k_uptime_ticks();

		if (now != last) {
			slices[id]++;
			last = now;
		}
	}
	atomic_set_bit(&flags, id);
}

int main(void)
{
	printk("atomics: %d threads x %d rounds\n", WORKERS, ROUNDS);
	for (int i = 0; i < WORKERS; i++) {
		k_thread_create(&threads[i], stacks[i], STACK_SIZE, worker, (void *)(uintptr_t)i, NULL, NULL,
				K_PRIO_PREEMPT(1), 0, K_NO_WAIT);
	}
	for (int i = 0; i < WORKERS; i++) {
		k_thread_join(&threads[i], K_FOREVER);
	}

	int want = WORKERS * ROUNDS;
	int ticks = 0;

	for (int i = 0; i < WORKERS; i++) {
		ticks += slices[i];
	}
	printk("atomic_inc %ld, atomic_cas %ld, spinlock %d (want %d), flags 0x%lx, ticks seen %d\n",
	       (long)atomic_get(&amo_count), (long)atomic_get(&cas_count), locked_count, want,
	       (long)atomic_get(&flags), ticks);
	printk("atomics: %s\n",
	       atomic_get(&amo_count) == want && atomic_get(&cas_count) == want && locked_count == want &&
			       atomic_get(&flags) == (1 << WORKERS) - 1
		       ? "PASS"
		       : "FAIL");
	return 0;
}
