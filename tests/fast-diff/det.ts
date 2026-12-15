// Determinism for the fast-vs-unit comparison; imported before anything from the app. Date.now / performance.now
// are frozen, Math.random is a seeded PRNG (mulberry32); resetDet() restarts both per circuit. An in-memory
// localStorage stands in for the browser's (the IC library reads and writes it).
const store = new Map<string, string>();
const g = globalThis as unknown as Record<string, unknown>;
g.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};
store.set('lds.language', 'tr');
store.set('i18nextLng', 'tr');

let seed = 1;
let now = 1_700_000_000_000;
export function resetDet(s = 1): void {
  seed = s >>> 0 || 1;
  now = 1_700_000_000_000;
}
Math.random = () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
Date.now = () => now;
g.performance = { now: () => 0, mark() {}, measure() {} };
