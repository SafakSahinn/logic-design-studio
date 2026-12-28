// v5 compiled gate islands: the Preferences switch (Performance > Compiled gate island, experimental, off by default)
// bound to the kernel flag (kernel/island/flag.ts) on the page; client.ts passes it to the sim worker when the worker
// starts and when it changes. The flag is read when a kernel compiles, so it takes effect at the next start.
import { setKernelIsland } from '../kernel/island/flag';
import { getPreferences, subscribePreferences } from './store';

let on = getPreferences().kernelIsland;
setKernelIsland(on);
const listeners = new Set<(on: boolean) => void>();
subscribePreferences(() => {
  const next = getPreferences().kernelIsland;
  if (next === on) return;
  on = next;
  setKernelIsland(on);
  listeners.forEach((l) => l(on));
});

export function islandPreference(): boolean {
  return on;
}

/** Called on every change of the switch; returns the unsubscribe */
export function onIslandPreference(l: (on: boolean) => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
