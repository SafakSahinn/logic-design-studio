// The C++ the toolchain's README promises, beyond ctor.cpp: constructors of globals in init_priority order, virtual
// dispatch through base references (a two-level hierarchy, an object built by placement new), templates (a class,
// a variadic fold, constexpr recursion), std::initializer_list, lambdas (no capture as a function pointer, by value,
// by reference, mutable, generic, passed to a template), std::move / std::swap and a namespace. Prints one line a
// part and exits with 0 when all hold, with the number of the first check that fails otherwise.
#include "lds.h"
#include <initializer_list>
#include <new>
#include <utility>

// ---- constructors of globals: numbered priorities first (lowest first), then the rest in declaration order ----
static char order[8];
static int built = 0;
struct Mark {
  char c;
  explicit Mark(char ch) : c(ch) { order[built++] = ch; }
};
Mark late __attribute__((init_priority(300)))('c');
Mark plain('d');
Mark early __attribute__((init_priority(101)))('a');
Mark plain2('e');
Mark middle __attribute__((init_priority(200)))('b');

// ---- virtual functions ----
namespace zoo {
struct Animal {
  virtual const char *sound() const = 0;
  virtual int legs() const { return 4; }
  virtual ~Animal() = default;
};
struct Dog : Animal {
  const char *sound() const override { return "woof"; }
};
struct Puppy final : Dog {
  const char *sound() const override { return "yip"; }
};
struct Bird : Animal {
  const char *sound() const override { return "tweet"; }
  int legs() const override { return 2; }
};
}  // namespace zoo

static zoo::Dog dog;
static zoo::Puppy puppy;
alignas(zoo::Bird) static unsigned char bird_room[sizeof(zoo::Bird)];

static int describe(const zoo::Animal &a) {
  print(a.sound());
  putchar(' ');
  return a.legs();
}

// ---- templates ----
template <typename T, int N>
class Stack {
  T items[N];
  int size_ = 0;

 public:
  bool push(T v) {
    if (size_ == N) return false;
    items[size_++] = v;
    return true;
  }
  T pop() { return items[--size_]; }
  int size() const { return size_; }
};

template <typename... T>
constexpr int sum(T... v) {
  return (0 + ... + v);
}

template <int N>
struct Factorial {
  static constexpr int value = N * Factorial<N - 1>::value;
};
template <>
struct Factorial<0> {
  static constexpr int value = 1;
};
static_assert(Factorial<5>::value == 120, "constexpr recursion");

template <typename T>
static T largest(std::initializer_list<T> list) {
  T best = *list.begin();
  for (T v : list)
    if (v > best) best = v;
  return best;
}

template <typename F>
static int apply_all(F f, std::initializer_list<int> list) {
  int total = 0;
  for (int v : list) total += f(v);
  return total;
}

// ---- std::move and std::swap on a type that counts its moves ----
static int moves = 0;
struct Box {
  int v;
  explicit Box(int x) : v(x) {}
  Box(Box &&o) noexcept : v(o.v) {
    o.v = -1;
    moves++;
  }
  Box &operator=(Box &&o) noexcept {
    v = o.v;
    o.v = -1;
    moves++;
    return *this;
  }
};

static int once() {
  static Mark local('f');  // built on the first call only
  return built;
}

static void line(const char *label, int a, int b) {
  print(label);
  putchar(' ');
  print_int(a);
  putchar(' ');
  print_int(b);
  putchar('\n');
}

int main() {
  // constructors of globals
  order[built] = 0;
  print("order ");
  puts(order);
  if (built != 5 || order[0] != 'a' || order[1] != 'b' || order[2] != 'c' || order[3] != 'd' || order[4] != 'e') return 1;
  if (once() != 6 || once() != 6) return 2;

  // virtual dispatch, one object built by placement new
  zoo::Animal *bird = new (bird_room) zoo::Bird();
  const zoo::Animal *animals[] = {&dog, &puppy, bird};
  int legs = 0;
  for (const zoo::Animal *a : animals) legs += describe(*a);
  putchar('\n');
  if (legs != 10) return 3;
  bird->~Animal();

  // templates
  Stack<int, 4> ints;
  Stack<char, 2> chars;
  for (int i = 1; i <= 5; i++) ints.push(i);  // the fifth does not fit
  chars.push('x');
  chars.push('y');
  if (ints.size() != 4 || ints.pop() != 4 || chars.pop() != 'y' || chars.size() != 1) return 4;
  line("templates", sum(1, 2, 3, 4, 5), Factorial<5>::value);
  if (sum(1, 2, 3, 4, 5) != 15 || largest({3, 9, -2, 7}) != 9 || largest({'q', 'z', 'a'}) != 'z') return 5;

  // lambdas
  int (*twice)(int) = [](int x) { return x + x; };
  int base = 10;
  auto add_base = [base](int x) { return x + base; };
  int seen = 0;
  auto count = [&seen](int x) {
    seen++;
    return x;
  };
  auto next_id = [id = 100]() mutable { return id++; };
  auto bigger = [](auto a, auto b) { return a > b ? a : b; };
  base = 1000;  // add_base keeps its own copy
  int a = apply_all(twice, {1, 2, 3});     // 12
  int b = apply_all(add_base, {1, 2});     // 23
  int c = apply_all(count, {5, 6, 7, 8});  // 26, seen 4
  next_id();
  int d = next_id();                       // 101
  line("lambdas", a + b + c, d);
  if (a != 12 || b != 23 || c != 26 || seen != 4 || d != 101 || bigger(3, 8) != 8 || bigger('m', 'k') != 'm') return 6;

  // std::move and std::swap
  Box p(1), q(2);
  std::swap(p, q);  // three moves
  Box r(std::move(p));
  line("moves", moves, r.v * 10 + q.v);
  if (moves != 4 || p.v != -1 || q.v != 1 || r.v != 2) return 7;

  puts("cxx ok");
  return 0;
}
