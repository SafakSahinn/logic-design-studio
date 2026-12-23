// The simulation worker (the page starts it through client.ts): runs the clock at speed off the page's thread
// (runLoop.ts). The IC definitions come with each start, as the worker has no library of its own.
/// <reference lib="webworker" />
// The run loop (with the engine) first: the modules' order of evaluation is then the one the app and the Node tests
// have (the IC library first meets a preset that looks it up while it loads)
import { SimRunLoop } from './runLoop';
import { registerSubcircuit } from '../utils/subcircuitManager';
import { setTtlRunning } from '../parts/ttl/chips';
import type { FromWorker, ToWorker } from './protocol';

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

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    if (m.type === 'start') {
      for (const def of m.subcircuits) registerSubcircuit(def);
      setTtlRunning(true);
    }
    if (m.type === 'stop') setTtlRunning(false);
    loop.handle(m);
  } catch (err) {
    ctx.postMessage({ type: 'error', epoch: 'epoch' in m ? m.epoch : -1, message: String((err as Error)?.stack ?? err) } satisfies FromWorker);
  }
};
