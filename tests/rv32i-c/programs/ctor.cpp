// C++ without exceptions or RTTI: global constructors (.init_array, run by crt0 in order), a global with a
// destructor (__cxa_atexit), virtual functions, a function-local static, a template; exits with 0 when all hold
#include "lds.h"

static int ctor_order[8];
static int ctor_count = 0;

struct Tracker {
  int id;
  int value;
  explicit Tracker(int i) : id(i), value(i * 3) { ctor_order[ctor_count++] = i; }
  ~Tracker() { out(0xdeadu); }  // never runs: the program ends at EXIT
};

Tracker first(1);
Tracker second(2);
static Tracker third(3);

struct Shape {
  virtual ~Shape() {}
  virtual int area() const = 0;
  virtual const char *name() const { return "shape"; }
};

struct Rect : Shape {
  int w, h;
  Rect(int w_, int h_) : w(w_), h(h_) {}
  int area() const override { return w * h; }
  const char *name() const override { return "rect"; }
};

struct Square : Rect {
  explicit Square(int s) : Rect(s, s) {}
  const char *name() const override { return "square"; }
};

struct Tri : Shape {
  int b, h;
  Tri(int b_, int h_) : b(b_), h(h_) {}
  int area() const override { return b * h / 2; }
};

Rect global_rect(3, 4);
Square global_square(5);

template <typename T, int N>
struct Ring {
  T items[N];
  int head = 0;
  void push(T v) {
    items[head] = v;
    head = (head + 1) % N;
  }
  T sum() const {
    T s = 0;
    for (int i = 0; i < N; i++) s += items[i];
    return s;
  }
};

static int counter() {
  static int calls = 100;  // a function-local static (no thread-safe guard: -fno-threadsafe-statics)
  return ++calls;
}

int main() {
  if (ctor_count != 3) return 1;
  if (ctor_order[0] != 1 || ctor_order[1] != 2 || ctor_order[2] != 3) return 2;
  if (first.value + second.value * 10 + third.value * 100 != 963) return 3;

  Tri tri(6, 7);
  const Shape *shapes[] = {&global_rect, &global_square, &tri};
  int total = 0;
  for (const Shape *s : shapes) {
    print(s->name());
    putchar('=');
    print_int(s->area());
    putchar(' ');
    total += s->area();
  }
  putchar('\n');
  if (total != 12 + 25 + 21) return 4;

  Ring<int, 5> ring;
  for (int i = 1; i <= 12; i++) ring.push(i);
  if (ring.sum() != 8 + 9 + 10 + 11 + 12) return 5;

  counter();
  counter();
  if (counter() != 103) return 6;

  puts("ctor ok");
  return 0;
}
