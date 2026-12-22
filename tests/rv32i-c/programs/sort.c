// Quicksort (recursive) and insertion sort of the same data, a const table (.rodata in the RAM), struct copies
// (memcpy) and a cleared array (memset); exits with 0 when everything checks out
#include "lds.h"
#include <stdint.h>
#include <string.h>

#ifdef LDS_SMALL  // for the template circuit
#define N 32
#else
#define N 200
#endif

static const int16_t seed_table[8] = {-32768, 32767, 0, -1, 1, 12345, -12345, 7};

struct Batch {
  int values[N];
  unsigned int count;
};

static struct Batch input;

static uint32_t lcg_state = 2463534242u;
static int next_value(void) {
  lcg_state = lcg_state * 1664525u + 1013904223u;
  return (int)(lcg_state >> 7) - (1 << 24);
}

static void swap(int *a, int *b) {
  int t = *a;
  *a = *b;
  *b = t;
}

static void quicksort(int *v, int lo, int hi) {
  while (lo < hi) {
    int pivot = v[lo + (hi - lo) / 2];
    int i = lo, j = hi;
    while (i <= j) {
      while (v[i] < pivot) i++;
      while (v[j] > pivot) j--;
      if (i <= j) swap(&v[i++], &v[j--]);
    }
    // recurse into the smaller side, loop on the larger: the stack stays small
    if (j - lo < hi - i) {
      quicksort(v, lo, j);
      lo = i;
    } else {
      quicksort(v, i, hi);
      hi = j;
    }
  }
}

static void insertion_sort(int *v, int n) {
  for (int i = 1; i < n; i++) {
    int x = v[i], j = i - 1;
    while (j >= 0 && v[j] > x) {
      v[j + 1] = v[j];
      j--;
    }
    v[j + 1] = x;
  }
}

int main(void) {
  for (int i = 0; i < N; i++) input.values[i] = i < 8 ? seed_table[i] : next_value();
  input.count = N;

  struct Batch a = input;  // a struct copy: memcpy
  struct Batch b;
  memcpy(&b, &input, sizeof b);
  quicksort(a.values, 0, N - 1);
  insertion_sort(b.values, N);

  int64_t sum_in = 0, sum_a = 0;
  for (int i = 0; i < N; i++) {
    sum_in += input.values[i];
    sum_a += a.values[i];
    if (a.values[i] != b.values[i]) return 1;
    if (i > 0 && a.values[i - 1] > a.values[i]) return 2;
  }
  if (sum_in != sum_a) return 3;

  memset(&b, 0, sizeof b);
  for (int i = 0; i < N; i++) {
    if (b.values[i] != 0) return 4;
  }
  if (memcmp(&a, &b, sizeof a) == 0 || strlen("sorted") != 6) return 5;

  print("sorted ");
  print_int((int)a.count);
  print(": ");
  print_int(a.values[0]);
  print(" .. ");
  print_int(a.values[N - 1]);
  putchar('\n');
  return 0;
}
