// Messages between the app and the gate builder worker (worker.ts, client.ts)
import type { GateBuild, GateBuildOptions } from '../gatesynth/build';
import type { StoredNetlist } from '../hdl/types';

export interface BuildRequest {
  id: number;
  stored: StoredNetlist;
  options: GateBuildOptions;
}

/** A thrown error as data: GateSynthError keeps its code, params and line */
export interface BuildFailure {
  name: string;
  message: string;
  code?: string;
  params?: Record<string, string | number>;
  line?: number;
}

export type BuildReply =
  | { id: number; ok: true; build: GateBuild }
  | { id: number; ok: false; error: BuildFailure }
  /** Posted once the worker's modules have loaded: it started */
  | { id: 0; ready: true };
