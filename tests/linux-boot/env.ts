// An in-memory localStorage for the app's modules in Node (the parts and i18n read it), English text; imported before
// anything from the app. The clocks stay real (the OS machine's runner and the RTC need them).
const store = new Map<string, string>([
  ['lds.language', 'en'],
  ['i18nextLng', 'en'],
]);
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() {
    return store.size;
  },
};
export {};
