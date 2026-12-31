// Fixed C programs of the own-ISA tests (v2.0 step B). They print through the TTY (memory-mapped through a pointer
// cast) and return a value; the target's TTY / EXIT addresses come from its mapping's defines. The same text runs
// on 16- and 32-bit targets, so results that depend on the width are fine: each target is compared with the
// reference interpreter of its own width.

const PRINT = `
#define tty ((volatile int *)TTY)
void putc(int c) { *tty = c; }
void puts(char *s) { while (*s) putc(*s++); }
void print_int(int n) {
    char buf[12];
    int i = 0;
    unsigned u;
    if (n < 0) { putc('-'); u = -(unsigned)n; } else u = n;
    do { buf[i++] = '0' + u % 10; u /= 10; } while (u);
    while (i) putc(buf[--i]);
}
`;

export const PROGRAMS: Record<string, string> = {
  'recursion.c': `${PRINT}
int fact(int n) { return n <= 1 ? 1 : n * fact(n - 1); }
int fib(int n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); }
int ack(int m, int n) {
    if (m == 0) return n + 1;
    if (n == 0) return ack(m - 1, 1);
    return ack(m - 1, ack(m, n - 1));
}
int gcd(int a, int b) { return b == 0 ? a : gcd(b, a % b); }
int main(void) {
    int i;
    for (i = 0; i < 8; i++) { print_int(fact(i)); putc(' '); }
    for (i = 0; i < 15; i++) { print_int(fib(i)); putc(','); }
    print_int(ack(2, 3));
    putc(' ');
    print_int(gcd(1071, 462));
    putc('\\n');
    return fib(12) - ack(1, 5);
}
`,

  'arrays.c': `${PRINT}
int data[10] = { 9, -3, 7, 0, 22, -15, 4, 4, 100, 1 };
char msg[] = "sorted:";
char *greet = "hi there";
int *third = &data[2];
int total;

void sort(int *a, int n) {
    int i, j, t;
    for (i = 0; i < n - 1; i++)
        for (j = 0; j < n - 1 - i; j++)
            if (a[j] > a[j + 1]) { t = a[j]; a[j] = a[j + 1]; a[j + 1] = t; }
}
int strlen_(char *s) { char *p = s; while (*p) p++; return p - s; }
void copy(char *d, char *s) { while ((*d++ = *s++) != 0) ; }
int main(void) {
    char buf[20];
    int local[4] = { 1, 2 };
    int i, *q;
    print_int(*third);
    putc(' ');
    sort(data, 10);
    puts(msg);
    for (i = 0; i < 10; i++) { putc(' '); print_int(data[i]); total += data[i]; }
    copy(buf, greet);
    buf[2] = '_';
    putc(' ');
    puts(buf);
    print_int(strlen_(buf));
    for (q = local; q < local + 4; q++) print_int(*q);
    q = &local[1];
    *q++ += 5;
    *q = q[-1] * 2;
    print_int(local[1] + local[2] + local[3]);
    putc('\\n');
    return total + sizeof(data) / sizeof(data[0]) + sizeof(msg);
}
`,

  'loops.c': `${PRINT}
int main(void) {
    int i, j, n = 0, sum = 0;
    for (i = 0; i < 20; i++) {
        if (i % 3 == 0) continue;
        if (i > 15) break;
        sum += i;
    }
    i = 0;
    do { n += i; i += 2; } while (i < 10);
    j = 100;
    while (1) { j -= 7; if (j < 0) break; }
    for (i = 0; i < 5; i++)
        for (j = 0; j < 5; j++) {
            if (j > i) break;
            n++;
        }
    print_int(sum); putc(' '); print_int(n); putc(' '); print_int(j);
    putc('\\n');
    return sum + n;
}
`,

  'arith.c': `${PRINT}
unsigned hash(char *s) {
    unsigned h = 5381;
    while (*s) h = (h << 5) + h + *s++;
    return h;
}
int main(void) {
    int a = -17, b = 5, sh = 3;
    unsigned u = 40000, v = 7;
    int r = 0;
    print_int(a / b); putc(' ');
    print_int(a % b); putc(' ');
    print_int(-a / b); putc(' ');
    print_int((int)(u / v)); putc(' ');
    print_int((int)(u % v)); putc(' ');
    print_int(a >> 2); putc(' ');
    print_int((int)(u >> sh)); putc(' ');
    print_int(a << sh); putc(' ');
    print_int((a & 0xf0) | (b ^ 6)); putc(' ');
    print_int(~a); putc(' ');
    print_int(!a + !0); putc(' ');
    print_int(a < b); print_int(u < (unsigned)a); print_int(a >= -17); print_int(b != 5); putc(' ');
    print_int((int)hash("own isa")); putc(' ');
    r = a * b * -3;
    r += 1000 / (b - 3);
    r -= (a, b);
    print_int(r);
    putc('\\n');
    return r;
}
`,

  'chars.c': `${PRINT}
char narrow(int x) { return x; }
int main(void) {
    char c = 'a';
    char s[8];
    int i, sum = 0;
    for (i = 0; i < 7; i++) s[i] = c + i;
    s[7] = 0;
    puts(s);
    putc(' ');
    c = 300;
    print_int(c);
    putc(' ');
    print_int(narrow(-1));
    putc(' ');
    s[0]++;
    s[1] += 200;
    print_int(s[0] + s[1]);
    putc(' ');
    for (i = 0; s[i]; i++) sum += s[i];
    print_int(sum);
    putc('\\n');
    return (char)(sum * 3);
}
`,

  'pressure.c': `${PRINT}
int id(int x) { return x; }
int add3(int a, int b, int c) { return a + b + c; }
int g = 3;
int main(void) {
    int a = 1, b = 2, c = 3, d = 4, e = 5, f = 6;
    int r = a + (b + (c + (d + (e + (f + (a * b + (c * d + (e * f + g))))))));
    int s = id(1) + id(2) * (id(3) - id(4)) + add3(id(5), add3(a, b, c), id(6) * id(7));
    int t = (a < b ? id(c) + d : e) * (f > g ? id(a + b + c + d + e + f) : 0);
    int u = (a && id(0)) + (b || id(0)) * 10 + (!c && 1) * 100;
    print_int(r); putc(' '); print_int(s); putc(' '); print_int(t); putc(' '); print_int(u);
    putc('\\n');
    return r + s + t + u;
}
`,

  'mmio.c': `
#define out ((volatile int *)OUT)
int main(void) {
    volatile int *t = (volatile int *)TTY;
    char *p = "MMIO ok\\n";
    while (*p) *t = *p++;
    *out = 0x1234;
    return *out == 0x1234 ? 7 : 9;
}
`,
  // Leaf functions (no calls) keep their most used locals and parameters in registers (codegen.ts registerPlan):
  // in-place steps, x++ as a value, a narrow char, pointers, parameters written to, an address-taken local, deep
  // expressions that spill with the two temps left, loops tested at the bottom, constant loop conditions
  'regvars.c': `${PRINT}
int arr[6];
int steps(int n) {
    int i, j = 0, k, total = 0;
    for (i = 0; i < n; i++) { k = i++; total = total + k + i; j += 2; }
    while (0) total = total + 1000;
    for (; 0;) total = total + 2000;
    do { total = total - 1; } while (0);
    k = --j;
    total = total + k + j-- + j;
    return total;
}
int chars(void) {
    char c = 250;
    int old, sum = 0;
    old = c++;
    sum = sum + old + old + c;
    c += 10;
    sum = sum + c;
    old = c--;
    return sum + old + c;
}
int pointers(int n) {
    int *p = arr, *q;
    int sum = 0, z;
    int *zp = &z;
    while (p != arr + 6) { *p = n; n = n + 3; p++; }
    p = arr;
    p = p + 2;
    p = p - 1;
    q = p + 3;
    while (q != p) { sum += *q; *q = sum; q--; }
    *zp = sum;
    return z + *p + arr[5] - (q - arr);
}
int params(int a, int b) {
    int m;
    while (a > 0) { b = b + a; a = a - 3; }
    m = a > b ? a : b;
    a = -a;
    b = ~b;
    return m + a + b + !a + !(b + 1);
}
int compares(int x, int y) {
    int r = 0;
    r = r + (x == 3); r = r + r;
    r = r + (x != -5); r = r + r;
    r = r + (x < y); r = r + r;
    r = r + (x >= y); r = r + r;
    r = r + (y <= x); r = r + r;
    r = r + (y > 7); r = r + r;
    if (x == 3 && y != 4) r = r + 1;
    if (x == y || y == -1) r = r + 100;
    return r;
}
int deep(int a, int b, int c, int d, int e, int f) {
    int t, u, v;
    t = (a + b) - (c - (d + (e - f)));
    u = ((a - b) + (c + d)) - ((e + f) - (a - (b + c)));
    v = t;
    v += u;
    v -= 3;
    v &= 0x7FF;
    v |= a;
    v ^= 5;
    v <<= 1;
    return t + u + v;
}
int nested(int n) {
    int i, j, s = 0, w = 1;
    for (i = 0; i < n; i++)
        for (j = i; j < n; j++) { s = s + j - i; w = w + 1; }
    return s + w;
}
int main(void) {
    int i;
    print_int(steps(9)); putc(' ');
    print_int(chars()); putc(' ');
    print_int(pointers(4)); putc(' ');
    for (i = 0; i < 6; i++) { print_int(arr[i]); putc(','); }
    print_int(params(10, 2)); putc(' ');
    print_int(params(-4, 6)); putc(' ');
    print_int(compares(3, 9)); putc(' ');
    print_int(compares(9, 3)); putc(' ');
    print_int(compares(3, -1)); putc(' ');
    print_int(deep(1, 2, 3, 4, 5, 6)); putc(' ');
    print_int(deep(-7, 30, 11, -2, 9, 100)); putc(' ');
    print_int(nested(7));
    putc('\\n');
    return steps(4) + chars();
}
`,
};
