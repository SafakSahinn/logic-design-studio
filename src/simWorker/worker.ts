// The simulation worker (the page starts it through client.ts): runs the clock at speed off the page's thread
// (runLoop.ts). The IC definitions come with each start, as the worker has no library of its own, and so do the bytes
// typed into terminals and UARTs (the page posts them again on every byte typed).
/// <reference lib="webworker" />
// The run loop (with the engine) first: the modules' order of evaluation is then the one the app and the Node tests
// have (the IC library first meets a preset that looks it up while it loads)
import { SimRunLoop } from './runLoop';
import { handleToWorker } from './host';
import { islandWasmInWorker } from './islandWasm';
import type { FromWorker, IslandWasmToWorker, ToWorker } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

// A zero-delay wake-up that does not wait behind timers (nested setTimeout(0) is clamped to 4 ms)
const channel = new MessageChannel();
const soon: (() => void)[] = [];
channel.port1.onmessage = () => soon.shift()?.();

const loop = new SimRunLoop({
  post: (m: FromWorker) => ctx.postMessage(m),
  now: () => performance.now(),
  schedule(fn, delayMs) {
    const safe = () => {
      try {
        fn();
      } catch (err) {
        ctx.postMessage({ type: 'error', epoch: -1, message: String((err as Error)?.stack ?? err) } satisfies FromWorker);
      }
    };
    if (delayMs > 0) setTimeout(safe, delayMs);
    else {
      soon.push(safe);
      channel.port2.postMessage(0);
    }
  },
});

ctx.onmessage = (e: MessageEvent<ToWorker | IslandWasmToWorker>) => {
  const m = e.data;
  // (an island's wasm build: islandWasm.ts)
  if (islandWasmInWorker(m, (x) => ctx.postMessage(x))) return;
  try {
    handleToWorker(loop, m);
  } catch (err) {
    ctx.postMessage({ type: 'error', epoch: 'epoch' in m ? m.epoch : -1, message: String((err as Error)?.stack ?? err) } satisfies FromWorker);
  }
};
