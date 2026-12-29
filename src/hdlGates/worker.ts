// The gate builder worker (v6 M6): a stored gate netlist -> the IC tree (src/gatesynth storedToGates), off the UI
// thread (PicoRV32 takes about 2 s). client.ts terminates it to cancel.
/// <reference lib="webworker" />
import { storedToGates } from '../gatesynth';
import type { BuildReply, BuildRequest } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<BuildRequest>) => {
  const { id, stored, options } = e.data;
  let reply: BuildReply;
  try {
    reply = { id, ok: true, build: storedToGates(stored, options) };
  } catch (err) {
    const x = err as Error & { code?: string; params?: Record<string, string | number>; line?: number };
    reply = { id, ok: false, error: { name: x?.name ?? 'Error', message: x?.message ?? String(err), code: x?.code, params: x?.params, line: x?.line } };
  }
  ctx.postMessage(reply);
};
ctx.postMessage({ id: 0, ready: true } satisfies BuildReply);
