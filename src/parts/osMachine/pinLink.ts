// The OS machine's pins and the simulation worker (track Q; docs/design/os-machine.md §9). The machines run on the
// page (runtime.ts: their windows, the GDB stub and the console read them synchronously); the worker runs the
// circuit around them on a kernel copy of its own. The two meet through this link:
//   - page to worker: GPIO out of every machine, [value, enable] by component id, with the run's start and again
//     after each change of a port's outputs (once a task); the worker keeps the copy here (loadMirrored), and the
//     part's simulate / kernel evaluator drives GPIO out from it where there is no machine (pins.ts gpioOutOf)
//   - worker to page: each snapshot carries the part's input pins as the worker's run left them; the client hands the
//     part to its fromWorker hook (index.ts), which gives GPIO in and IRQ0-7 to the machine (pins.ts applyPins)
// While a worker run holds the link, a change of the outputs goes to the worker instead of asking the canvas to
// simulate (the page does not run the circuit then). Pin sync (runtime.ts): a machine waiting for the circuit to take
// its new outputs goes on once the page handles a snapshot whose circuit took the post that carried them: the posts
// are counted (osPinsSeq), the worker names the last one it took in its next snapshot (osSeq), even an empty one.

/** GPIO out of each machine: [value, enable] (bit n of enable: pin n drives bit n of value) by component id */
export type OsPinOuts = Record<string, [number, number]>;

// ---- the page's side

let provider: () => OsPinOuts = () => ({});
let link: (() => void) | null = null;

/** runtime.ts: where the outputs come from */
export function setOsPinOutsProvider(fn: () => OsPinOuts): void {
  provider = fn;
}

/** GPIO out of every machine on the page now */
export const osPinOutsNow = (): OsPinOuts => provider();

/** A worker run takes the outputs' changes (client.ts) until the returned function is called */
export function linkOsPins(onChange: () => void): () => void {
  link = onChange;
  return () => {
    if (link === onChange) link = null;
  };
}

/** A worker run holds the link (the page does not run the circuit) */
export const osPinsLinked = (): boolean => link !== null;

let snapshotShown: (seq: number) => void = () => {};
let seq = 0;

/** runtime.ts: what a snapshot handled on the page does (the machines waiting for their posted outputs go on) */
export function setOsSnapshotHandler(fn: (seq: number) => void): void {
  snapshotShown = fn;
}

/** The client handled a snapshot whose circuit took the posts up to `seq` */
export function osSnapshotShown(taken: number): void {
  snapshotShown(taken);
}

/** The count of the changes handed to a worker run (the client posts it with the outputs) */
export const osPinsSeq = (): number => seq;

/** The outputs changed: true when a worker run took the change (the canvas need not simulate) */
export function osPinsChanged(): boolean {
  if (!link) return false;
  seq++;
  link();
  return true;
}

// ---- the worker's side

const mirrored = new Map<string, [number, number]>();

/** The page's outputs (a whole copy: a machine missing from it drives nothing); returns the ids whose outputs changed */
export function loadMirrored(outs: OsPinOuts): string[] {
  const changed: string[] = [];
  for (const [id, now] of mirrored) if (!outs[id]) {
    mirrored.delete(id);
    if (now[1] !== 0) changed.push(id);
  }
  for (const id of Object.keys(outs)) {
    const was = mirrored.get(id);
    const [value, enable] = outs[id];
    if (was && was[0] === value && was[1] === enable) continue;
    mirrored.set(id, [value >>> 0, enable >>> 0]);
    if ((was?.[1] ?? 0) !== 0 || enable !== 0) changed.push(id);
  }
  return changed;
}

/** GPIO out of the machine `id` as the page last posted it (the worker), undefined when none */
export const mirroredOut = (id: string): [number, number] | undefined => mirrored.get(id);
