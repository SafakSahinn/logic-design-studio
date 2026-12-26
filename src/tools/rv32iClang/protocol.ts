// Messages between web.ts (the page) and worker.ts (the Worker that runs clang and ld.lld), v2.0 step C-7.
import type { Rv32iCompileResult } from '../rv32iCompile';

export interface CompileMessage {
  type: 'compile';
  id: number;
  /** Absolute URL of the folder scripts/fetch-web-clang.mjs fills (ends with /) */
  baseUrl: string;
  /** pack.json files: name -> { bytes, sha256 } */
  pins: Record<string, { bytes: number; sha256: string }>;
  /** Cache Storage name for the checked files, or null to keep them only in memory */
  cacheName: string | null;
  files: Record<string, string | Uint8Array>;
  optimization?: string;
  /** A target of toolchain/rv32i/build.json (default: its defaultTarget) */
  target?: string;
}

export type WorkerMessage =
  | { type: 'download'; id: number; loaded: number; total: number }
  | { type: 'step'; id: number; tool: 'clang' | 'ld.lld'; file: string; index: number; total: number }
  | { type: 'done'; id: number; result: Rv32iCompileResult }
  | { type: 'failed'; id: number; kind: 'download' | 'integrity' | 'internal'; message: string };
