// A brick-breaking game in C++ for the RV32I Game Console: a sample program (samples.ts) that shows the C++ the
// toolchain takes (classes, virtual functions, templates, lambdas, constexpr, a global constructor). Kept as text
// so the app (and the web build) carries it without a file loader; tests/rv32i-games compiles and plays it on the
// circuit.
export const BRICKS_CPP = String.raw`// Bricks for the RV32I Game Console, in C++.
// LEFT / RIGHT (or the joystick) move the paddle, A or UP sends the ball off. Break every brick to reach the next
// level: a red, green or blue brick breaks at once (1 point), a pink one takes two hits and turns purple after the
// first (3 points), a yellow one plays a fanfare (5 points). Missing the ball costs one of the three lives shown at
// the top right. The score is on the hex digits; after GAME OVER press A for a new game.
//
// The C++ here needs no run-time library: brick kinds are classes with virtual functions, the wall is a template
// walked with lambdas, the column of each screen x comes from a table the compiler works out (constexpr), and the
// buzzer is a global object whose constructor runs before main (crt0 runs .init_array).
//
// The circuit runs a few thousand instructions a second, so a frame draws only what changed: the ball's old and
// new cell, the paddle's two end cells, a brick when it is hit. No multiply or divide in a frame (RV32I has none).
#include "lds.h"

#ifdef LDS_TEST
#define FRAME_CYCLES 0 /* the tests run it as fast as the circuit goes */
#else
#define FRAME_CYCLES 200 /* clock cycles a frame: about five frames a second at the ~1 kHz the game console runs at in the app */
#endif

namespace layout {
constexpr int W = LDS_SCREEN_W, H = LDS_SCREEN_H;
constexpr int BRICK_ROWS = 4, BRICK_COLS = 10, BRICK_W = 3;
constexpr int BRICK_TOP = 3;  /* the first row of bricks */
constexpr int PADDLE_Y = 30;  /* the ball is lost below it */
constexpr int PADDLE_W = 5;
constexpr int LIVES = 3;
constexpr int LIVES_X = 30;   /* the lives, leftwards on the top wall */
static_assert(1 + BRICK_COLS * BRICK_W == W - 1, "the bricks fill the space between the walls");
}  // namespace layout
using namespace layout;

/* The brick column of each screen x (255: none), made by the compiler: no divide at run time */
struct ColumnTable {
  unsigned char col[W];
  constexpr ColumnTable() : col() {
    for (int x = 0; x < W; x++) col[x] = x >= 1 && x <= BRICK_COLS * BRICK_W ? (unsigned char)((x - 1) / BRICK_W) : 255;
  }
};
constexpr ColumnTable COLUMNS;
static_assert(COLUMNS.col[1] == 0 && COLUMNS.col[30] == 9 && COLUMNS.col[31] == 255, "the column table");

/* Sounds: a note a frame (0x10 | note 0..14, as play_tone takes it), 0 ends one */
#define N(note) (0x10 | (note))
const unsigned char START_SOUND[] = {N(0), N(4), N(7), 0};
const unsigned char PADDLE_SOUND[] = {N(2), 0};
const unsigned char BREAK_SOUND[] = {N(9), 0};
const unsigned char CLANK_SOUND[] = {N(4), 0};
const unsigned char BONUS_SOUND[] = {N(7), N(11), N(14), 0};
const unsigned char LOST_SOUND[] = {N(4), N(2), N(0), 0};
const unsigned char LEVEL_SOUND[] = {N(7), N(9), N(11), N(14), 0};
const unsigned char OVER_SOUND[] = {N(7), N(7), N(4), N(4), N(0), N(0), N(0), 0};

/* The buzzer: the game loop moves a sound on a note a frame, so a sound never holds the game up */
class Buzzer {
  const unsigned char *note = nullptr;

 public:
  Buzzer() { stop_tone(); } /* a constructor with a side effect: runs before main, from .init_array */
  void play(const unsigned char *sound) {
    note = sound;
    step();
  }
  void step() {
    if (!note) return;
    if (*note) {
      play_tone(*note++);
    } else {
      stop_tone();
      note = nullptr;
    }
  }
  bool busy() const { return note != nullptr; }
  void quiet() {
    note = nullptr;
    stop_tone();
  }
};
Buzzer buzzer;

/* The score in binary-coded decimal, as the hex digits show it: adding needs no divide */
class Score {
  unsigned int bcd = 0;

 public:
  void reset() {
    bcd = 0;
    out(0);
  }
  void add(unsigned int points) { /* points 0..9 */
    unsigned int carry = points;
    for (int shift = 0; carry && shift < 32; shift += 4) {
      unsigned int digit = ((bcd >> shift) & 15u) + carry;
      carry = digit >= 10 ? 1 : 0;
      if (carry) digit -= 10;
      bcd = (bcd & ~(15u << shift)) | (digit << shift);
    }
    out(bcd);
  }
  void print() const { /* the decimal digits, without leading zeros */
    int shift = 28;
    while (shift > 0 && !((bcd >> shift) & 15u)) shift -= 4;
    for (; shift >= 0; shift -= 4) putchar('0' + ((bcd >> shift) & 15u));
  }
};
Score score;

/* ---- bricks: each kind is a class, a brick points at its kind ---- */

class BrickKind {
 public:
  virtual unsigned char color(unsigned char hitsLeft) const = 0;
  virtual unsigned char strength() const { return 1; }
  virtual unsigned char points() const { return 1; }
  virtual const unsigned char *sound(bool broken) const { return broken ? BREAK_SOUND : CLANK_SOUND; }
};

class PlainBrick : public BrickKind {
  unsigned char c;

 public:
  constexpr explicit PlainBrick(unsigned char color) : c(color) {}
  unsigned char color(unsigned char) const override { return c; }
};

class HardBrick : public BrickKind {
 public:
  unsigned char color(unsigned char hitsLeft) const override { return hitsLeft > 1 ? LDS_FUCHSIA : LDS_PURPLE; }
  unsigned char strength() const override { return 2; }
  unsigned char points() const override { return 3; }
};

class BonusBrick : public BrickKind {
 public:
  unsigned char color(unsigned char) const override { return LDS_YELLOW; }
  unsigned char points() const override { return 5; }
  const unsigned char *sound(bool) const override { return BONUS_SOUND; }
};

const PlainBrick RED_BRICK(LDS_RED), GREEN_BRICK(LDS_LIME), BLUE_BRICK(LDS_BLUE);
const HardBrick HARD_BRICK;
const BonusBrick BONUS_BRICK;

struct Brick {
  const BrickKind *kind;
  unsigned char hitsLeft; /* 0: gone */
};

/* A wall of Rows x Cols bricks */
template <int Rows, int Cols>
class BrickWall {
  Brick cells[Rows][Cols];
  int standing = 0;

 public:
  template <typename F>
  void forEach(F &&f) {
    for (int r = 0; r < Rows; r++)
      for (int c = 0; c < Cols; c++) f(r, c, cells[r][c]);
  }
  void set(int r, int c, const BrickKind &kind) {
    cells[r][c] = {&kind, kind.strength()};
  }
  /* The brick at a screen cell, if one stands there */
  Brick *at(int x, int y) {
    int r = y - BRICK_TOP;
    if (r < 0 || r >= Rows) return nullptr;
    unsigned int c = COLUMNS.col[x];
    if (c >= (unsigned int)Cols || !cells[r][c].hitsLeft) return nullptr;
    return &cells[r][c];
  }
  static void draw(int r, int c, unsigned char color) {
    int x = 1 + c * BRICK_W, y = BRICK_TOP + r;
    for (int i = 0; i < BRICK_W; i++) draw_pixel(x + i, y, color);
  }
  void count() {
    standing = 0;
    forEach([this](int, int, Brick &b) {
      if (b.hitsLeft) standing++;
    });
  }
  /* One hit on the brick at (x, y): redraws or removes it, scores, sounds */
  void hit(Brick &b, int x, int y) {
    int r = y - BRICK_TOP, c = COLUMNS.col[x];
    bool broken = --b.hitsLeft == 0;
    draw(r, c, broken ? LDS_BLACK : b.kind->color(b.hitsLeft));
    if (broken) {
      standing--;
      score.add(b.kind->points());
    }
    buzzer.play(b.kind->sound(broken));
  }
  bool cleared() const { return standing == 0; }
};
BrickWall<BRICK_ROWS, BRICK_COLS> wall;

/* Fills the wall for a level and draws it */
static void build_level(int level) {
  wall.forEach([level](int r, int c, Brick &) {
    const BrickKind *kind = r == 0 || (r == 1 && level > 1) ? static_cast<const BrickKind *>(&HARD_BRICK)
                            : r == 1                        ? &RED_BRICK
                            : r == 2                        ? &GREEN_BRICK
                                                            : &BLUE_BRICK;
    if (r == 2 - (level > 1 ? 0 : 1) && (c == 2 || c == 7)) kind = &BONUS_BRICK;
    wall.set(r, c, *kind);
    wall.draw(r, c, kind->color(kind->strength()));
  });
  wall.count();
}

/* ---- the paddle and the ball ---- */

template <typename T>
constexpr T clamp(T v, T lo, T hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

class Paddle {
 public:
  int x = (W - PADDLE_W) / 2; /* the left cell */

  void show() const {
    for (int i = 0; i < PADDLE_W; i++) draw_pixel(x + i, PADDLE_Y, LDS_AQUA);
  }
  /* One cell left (-1) or right (+1): two pixels change */
  bool move(int dir) {
    int nx = clamp(x + dir, 1, W - 1 - PADDLE_W);
    if (nx == x) return false;
    if (nx > x) {
      draw_pixel(x, PADDLE_Y, LDS_BLACK);
      draw_pixel(x + PADDLE_W, PADDLE_Y, LDS_AQUA);
    } else {
      draw_pixel(x + PADDLE_W - 1, PADDLE_Y, LDS_BLACK);
      draw_pixel(nx, PADDLE_Y, LDS_AQUA);
    }
    x = nx;
    return true;
  }
  bool covers(int cx) const { return cx >= x && cx < x + PADDLE_W; }
};
Paddle paddle;

class Ball {
 public:
  int x = 0, y = 0, dx = 1, dy = -1;
  bool served = false; /* false: it sits on the paddle */

  void put(int nx, int ny) {
    draw_pixel(x, y, y == PADDLE_Y && paddle.covers(x) ? LDS_AQUA : LDS_BLACK); /* the paddle may have moved under it */
    x = nx;
    y = ny;
    draw_pixel(x, y, LDS_WHITE);
  }
  void serve() {
    served = false;
    dx = 1;
    dy = -1;
    x = paddle.x + PADDLE_W / 2;
    y = PADDLE_Y - 1;
    draw_pixel(x, y, LDS_WHITE);
  }
  /* One frame; false when the ball is lost */
  bool step() {
    if (!served) {
      if (x != paddle.x + PADDLE_W / 2) put(paddle.x + PADDLE_W / 2, y);
      return true;
    }
    int nx = x + dx, ny = y + dy;
    if (nx <= 0 || nx >= W - 1) {
      dx = -dx;
      nx = x + dx;
    }
    if (ny <= 0) {
      dy = -dy;
      ny = y + dy;
    }
    /* bricks: beside, above / below, then corner to corner; a hit turns the ball where it is */
    bool bounced = false;
    if (Brick *b = wall.at(nx, y)) {
      wall.hit(*b, nx, y);
      dx = -dx;
      bounced = true;
    }
    if (Brick *b = wall.at(x, ny)) {
      wall.hit(*b, x, ny);
      dy = -dy;
      bounced = true;
    }
    if (!bounced) {
      if (Brick *b = wall.at(nx, ny)) {
        wall.hit(*b, nx, ny);
        dx = -dx;
        dy = -dy;
        bounced = true;
      }
    }
    if (bounced) return true;
    if (dy > 0 && ny == PADDLE_Y && (paddle.covers(nx) || paddle.covers(x))) {
      /* the paddle's ends send it outwards, its middle keeps its way */
      int at = nx - paddle.x;
      if (at <= 0) dx = -1;
      if (at >= PADDLE_W - 1) dx = 1;
      dy = -1;
      buzzer.play(PADDLE_SOUND);
      return true;
    }
    if (ny >= H) {
      draw_pixel(x, y, LDS_BLACK);
      return false;
    }
    put(nx, ny);
    return true;
  }
};
Ball ball;

/* ---- the game ---- */

static void show_lives(int lives) {
  for (int i = 0; i < LIVES; i++) draw_pixel(LIVES_X - i, 0, i < lives ? LDS_MAROON : LDS_GRAY);
}

static void new_screen() {
  clear_screen();
  for (int x = 0; x < W; x++) draw_pixel(x, 0, LDS_GRAY);
  for (int y = 1; y < H; y++) {
    draw_pixel(0, y, LDS_GRAY);
    draw_pixel(W - 1, y, LDS_GRAY);
  }
}

/* Waits until A is pressed (want true) or let go (want false), the sound going on a note a frame meanwhile */
static void wait_a(bool want, unsigned int *next) {
  while (((read_input() & BTN_A) != 0) != want)
    if (buzzer.busy() && (int)(cycles() - *next) >= 0) {
      *next += FRAME_CYCLES;
      buzzer.step();
    }
}

int main() {
  puts("BRICKS: LEFT/RIGHT, A serves");
  for (;;) {
    new_screen();
    score.reset();
    int lives = LIVES, level = 1;
    show_lives(lives);
    build_level(level);
    paddle = Paddle();
    paddle.show();
    ball.serve();
    buzzer.play(START_SOUND);
    unsigned int next = cycles(), held = 0;
    for (;;) {
      unsigned int keys = 0;
      do keys |= read_input();
      while ((int)(cycles() - next) < 0);
      next += FRAME_CYCLES;
      if ((int)(cycles() - next) > 0) next = cycles();
      unsigned int pressed = keys & ~held;
      held = keys;
      buzzer.step();
      if (keys & BTN_LEFT) paddle.move(-1);
      else if (keys & BTN_RIGHT) paddle.move(1);
      if (!ball.served && (pressed & (BTN_A | BTN_UP))) ball.served = true;
      if (!ball.step()) {
        show_lives(--lives);
        if (!lives) break;
        buzzer.play(LOST_SOUND);
        ball.serve();
      } else if (wall.cleared()) {
        level++;
        print("LEVEL ");
        print_int(level);
        putchar('\n');
        draw_pixel(ball.x, ball.y, LDS_BLACK);
        build_level(level);
        ball.serve();
        buzzer.play(LEVEL_SOUND);
      }
    }
    buzzer.play(OVER_SOUND);
    print("GAME OVER  score ");
    score.print();
    print("  level ");
    print_int(level);
    putchar('\n');
    puts("A: play again");
    next = cycles() + FRAME_CYCLES;
    wait_a(true, &next);
    wait_a(false, &next);
    buzzer.quiet();
  }
}
`;
