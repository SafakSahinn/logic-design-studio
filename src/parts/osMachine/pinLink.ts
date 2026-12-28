// The OS machine's pins and the simulation worker (track Q; docs/design/os-machine.md §9). The machines run on the
// page (runtime.ts: their windows, the GDB stub and the console read them synchronously); the worker runs the
// circuit around them on a kernel copy of its own. The two meet through this link:
//   - page to worker: GPIO out of every machine, [value, enable] by component id, with the run's start and again
//     after each change of a port's outputs (once a task); the worker keeps the copy here (loadMirrored), and the
//     part's simulate / kernel evaluator drives GPIO out from it where there is no machine (pins.ts gpioOutOf)
//   - worker to page: each snapshot carries the part's input pins as the worker's run left them; the client hands the
//     part to its fromWorker hook (index.ts), which gives GPIO in and IRQ0-7 to the machine (pins.ts applyPins).
//     Every change of those inputs in between goes too: the worker's kernel logs each level its evaluations of the
//     part read (logOsInputs), the next snapshot carries the log (osEdges), and the page replays it into the machine in
//     order before the snapshot's own levels (osEdgesShown), so a pulse shorter than a snapshot latches its edge
//     (*_ip, the PLIC's gateway) as on the page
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

let edgesShown: (edges: OsPinEdges) => void = () => {};

/** runtime.ts: what the input levels a snapshot carries do (replayed into the machines) */
export function setOsEdgesHandler(fn: (edges: OsPinEdges) => void): void {
  edgesShown = fn;
}

/** The client shows a snapshot that carries input levels (before the parts take its own) */
export function osEdgesShown(edges: OsPinEdges): void {
  edgesShown(edges);
}

/** The outputs changed: true when a worker run took the change (the canvas need not simulate) */
export function osPinsChanged(): boolean {
  if (!link) return false;
  seq++;
  link();
  return true;
}

// ---- the worker's side

/**
 * Input levels a worker's circuit gave OS machine parts since the last snapshot, by component id: triples of GPIO in's
 * value, its driven bits and IRQ0-7 (bit i = IRQ i), oldest first
 */
export type OsPinEdges = Record<string, number[]>;

/** Levels kept per part between two snapshots at most (past it the oldest go: a circuit toggling faster than that) */
export const OS_EDGES_MAX = 4096;

let edgeLogging = false;
const edgeLog = new Map<string, number[]>();
const lastIn = new Map<string, string>();

/** The worker's run logs the parts' input levels (host.ts: on at a start, off at a stop) */
export function setOsEdgeLog(on: boolean): void {
  edgeLogging = on;
  edgeLog.clear();
  lastIn.clear();
}

/** An evaluation of part `id` in the worker read these inputs: logged when they changed */
export function logOsInputs(id: string, value: number, driven: number, irq: number): void {
  if (!edgeLogging) return;
  const key = `${value}:${driven}:${irq}`;
  if (lastIn.get(id) === key) return;
  lastIn.set(id, key);
  let log = edgeLog.get(id);
  if (!log) edgeLog.set(id, (log = []));
  log.push(value >>> 0, driven >>> 0, irq);
  if (log.length > 3 * OS_EDGES_MAX) log.splice(0, log.length - 3 * OS_EDGES_MAX);
}

/** Whether levels wait for the next snapshot */
export const osEdgesPending = (): boolean => edgeLog.size !== 0;

/** The levels logged since the last call (undefined: none), for a snapshot */
export function takeOsEdges(): OsPinEdges | undefined {
  if (edgeLog.size === 0) return undefined;
  const out: OsPinEdges = {};
  for (const [id, log] of edgeLog) out[id] = log;
  edgeLog.clear();
  return out;
}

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
