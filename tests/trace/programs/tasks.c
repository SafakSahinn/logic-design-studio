/* Timeline test (tests/trace): a round robin of three "tasks" that announce each switch through the TRACE register
 * (LDS-M v1.1), plus one mark; task 0 does the most work. */
#include "lds.h"

static volatile unsigned int work[3];

__attribute__((noinline)) static void run_task(unsigned int id, unsigned int steps) {
  lds_trace(LDS_TRACE_TASK, id);
  for (unsigned int i = 0; i < steps; i++) work[id] += i;
}

int main(void) {
  for (int round = 0; round < 4; round++) {
    run_task(0, 300);
    run_task(1, 100);
    run_task(2, 50);
  }
  lds_trace(LDS_TRACE_MARK, 0x1234);
  return work[0] != 0 ? 0 : 1;
}
