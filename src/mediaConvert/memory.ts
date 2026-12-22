// The circuit's memories the converters can fill (RAM, ROM, dual-port RAM) and their contents after a load.
import type { CircuitComponentInstance } from '../types/circuit';
import { getRamConfig } from '../parts/shared/ram';
import { wordsToPages } from './writers';

const MEMORY_TYPES: ReadonlySet<string> = new Set(['ram', 'rom', 'dualRam']);

export interface MemoryTarget {
  id: string;
  type: 'ram' | 'rom' | 'dualRam';
  label: string;
  addrWidth: number;
  dataWidth: number;
  /** Words the memory holds */
  capacity: number;
}

/** The memories of a circuit, in canvas order */
export function memoryTargets(components: CircuitComponentInstance[]): MemoryTarget[] {
  return components
    .filter((c) => MEMORY_TYPES.has(c.type))
    .map((c) => {
      const cfg = getRamConfig(c);
      return {
        id: c.id,
        type: c.type as MemoryTarget['type'],
        label: c.label?.trim() ?? '',
        addrWidth: cfg.addrWidth,
        dataWidth: cfg.dataWidth,
        capacity: 2 ** cfg.addrWidth,
      };
    });
}

/** What a load of `count` words from `start` does to a memory: how many land, how many are cut off */
export function loadFit(target: MemoryTarget, start: number, count: number): { stored: number; dropped: number } {
  const stored = Math.max(0, Math.min(count, target.capacity - start));
  return { stored, dropped: count - stored };
}

/** The memory's contents with the words written from `start` (the rest of the contents is kept) */
export function loadedPages(comp: CircuitComponentInstance, start: number, words: ArrayLike<number>): Record<string, number[]> {
  const cfg = getRamConfig(comp);
  return wordsToPages(words, start, cfg.dataWidth, 2 ** cfg.addrWidth, comp.state.memPages ?? {});
}
