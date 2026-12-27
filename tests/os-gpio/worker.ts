// The simulation worker's side for test:os-gpio part 8 (run.ts), in a Node worker thread: the run loop and the
// message handler of src/simWorker (host.ts, runLoop.ts) as worker.ts hosts them in the browser, with modules of its
// own (no OS machine here: the machines run on the "page", the test's main thread).
import '../fast-diff/det';
import { parentPort } from 'node:worker_threads';
import { SimRunLoop } from '../../src/simWorker/runLoop';
import { handleToWorker } from '../../src/simWorker/host';
import type { FromWorker, ToWorker } from '../../src/simWorker/protocol';

const port = parentPort!;
const now = () => Number(process.hrtime.bigint()) / 1e6;
const loop = new SimRunLoop({
  post: (m: FromWorker) => port.postMessage(m),
  now,
  schedule(fn, delayMs) {
    const safe = () => {
      try {
        fn();
      } catch (err) {
        port.postMessage({ type: 'error', epoch: -1, message: String((err as Error)?.stack ?? err) } satisfies FromWorker);
      }
    };
    if (delayMs > 0) setTimeout(safe, delayMs);
    else setImmediate(safe);
  },
});
port.on('message', (m: ToWorker) => {
  try {
    handleToWorker(loop, m);
  } catch (err) {
    port.postMessage({ type: 'error', epoch: -1, message: String((err as Error)?.stack ?? err) } satisfies FromWorker);
  }
});
