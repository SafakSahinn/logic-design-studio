// The runtime routines of the C subset (v2.0 step B), written in the subset itself. When a mapping has no template
// for an operation that can be built from the others (multiply, divide, remainder, shifts, bitwise and / or / xor),
// the compiler calls one of these instead; only the ones a program uses are compiled into it. They use nothing but
// add, subtract, comparisons and branches, so they work on any processor the mapping describes. __INT_BITS__ is the
// width of int.

/** The routine of each operation */
export const RUNTIME_ROUTINE = {
  mul: '__mul',
  divu: '__divu',
  remu: '__remu',
  div: '__div',
  rem: '__rem',
  shl: '__shl',
  shr: '__shr',
  sra: '__sra',
  and: '__and',
  or: '__or',
  xor: '__xor',
} as const;

export const RUNTIME_SOURCE = `
unsigned __mul(unsigned a, unsigned b) {
    unsigned r = 0;
    int i;
    for (i = 0; i < __INT_BITS__; i++) {
        r = r + r;
        if ((int)b < 0) r = r + a;
        b = b + b;
    }
    return r;
}

unsigned __udivmod(unsigned n, unsigned d, int rem) {
    unsigned q = 0, r = 0;
    int i, top;
    for (i = 0; i < __INT_BITS__; i++) {
        top = (int)r < 0;
        r = r + r;
        if ((int)n < 0) r = r + 1;
        n = n + n;
        q = q + q;
        if (top || r >= d) {
            r = r - d;
            q = q + 1;
        }
    }
    return rem ? r : q;
}

unsigned __divu(unsigned n, unsigned d) { return __udivmod(n, d, 0); }
unsigned __remu(unsigned n, unsigned d) { return __udivmod(n, d, 1); }

int __div(int a, int b) {
    int neg = 0;
    if (a < 0) { a = -a; neg = 1; }
    if (b < 0) { b = -b; neg = 1 - neg; }
    a = (int)__udivmod((unsigned)a, (unsigned)b, 0);
    return neg ? -a : a;
}

int __rem(int a, int b) {
    int neg = 0;
    if (a < 0) { a = -a; neg = 1; }
    if (b < 0) b = -b;
    a = (int)__udivmod((unsigned)a, (unsigned)b, 1);
    return neg ? -a : a;
}

unsigned __shl(unsigned x, unsigned n) {
    if (n >= __INT_BITS__) return 0;
    while (n != 0) {
        x = x + x;
        n = n - 1;
    }
    return x;
}

unsigned __shr(unsigned x, unsigned n) {
    unsigned r = 0;
    int i;
    if (n >= __INT_BITS__) return 0;
    for (i = (int)n; i < __INT_BITS__; i++) {
        r = r + r;
        if ((int)x < 0) r = r + 1;
        x = x + x;
    }
    return r;
}

int __sra(int x, unsigned n) {
    if (x < 0) return -1 - (int)__shr((unsigned)(-1 - x), n);
    return (int)__shr((unsigned)x, n);
}

unsigned __and(unsigned a, unsigned b) {
    unsigned r = 0;
    int i;
    for (i = 0; i < __INT_BITS__; i++) {
        r = r + r;
        if ((int)a < 0 && (int)b < 0) r = r + 1;
        a = a + a;
        b = b + b;
    }
    return r;
}

unsigned __or(unsigned a, unsigned b) {
    unsigned r = 0;
    int i;
    for (i = 0; i < __INT_BITS__; i++) {
        r = r + r;
        if ((int)a < 0 || (int)b < 0) r = r + 1;
        a = a + a;
        b = b + b;
    }
    return r;
}

unsigned __xor(unsigned a, unsigned b) {
    unsigned r = 0;
    int i;
    for (i = 0; i < __INT_BITS__; i++) {
        r = r + r;
        if (((int)a < 0) != ((int)b < 0)) r = r + 1;
        a = a + a;
        b = b + b;
    }
    return r;
}
`;
