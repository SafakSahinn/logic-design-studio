// What the simulation worker does with a message before its run loop takes it (worker.ts; the Node test calls it the
// same way): the IC definitions the page posts go into the worker's own library (it has no local storage), the bytes
// typed into terminals and UARTs into its inbox, the OS machines' GPIO out into the parts' copy (the machines run on
// the page; a change runs the circuit again), and the TTL pulses' run clock follows the run.
import type { SimRunLoop } from './runLoop';
import { registerSubcircuit } from '../utils/subcircuitManager';
import { setTtlRunning } from '../parts/ttl/chips';
import { inboxLoad } from '../terminal/inbox';
import { loadMirrored, setOsEdgeLog } from '../parts/osMachine/pinLink';
import type { ToWorker } from './protocol';

export function handleToWorker(loop: SimRunLoop, m: ToWorker): void {
  if (m.type === 'inbox') {
    inboxLoad(m.logs);
    return;
  }
  if (m.type === 'osPins') {
    loop.touchParts(loadMirrored(m.outs), m.seq);
    return;
  }
  if ((m.type === 'start' || m.type === 'edit') && m.subcircuits) for (const def of m.subcircuits) registerSubcircuit(def);
  if (m.type === 'start') {
    inboxLoad(m.inbox);
    loadMirrored(m.osPins ?? {});
    setOsEdgeLog(true);
    setTtlRunning(true);
  }
  if (m.type === 'stop') {
    setTtlRunning(false);
    setOsEdgeLog(false);
  }
  loop.handle(m);
}
