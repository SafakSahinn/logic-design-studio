// Loading an own-processor program into the circuit (v2.0 step B): the assembled units become the contents of the
// ROM / RAM parts the project names by label. A memory word may hold several units (a 32-bit RAM of a
// byte-addressed processor holds four, in the ISA's byte order) or exactly one (a word-addressed processor whose
// memory is as wide as its unit). Pure functions over the components; the canvas puts the result in its state and
// presses RESET. As for the RV32I template, the loaded contents are kept beside the live ones (state.loadedPages)
// so RESET can bring them back: withLoadedPagesRestored (src/rv32iProgram/load.ts) does that for every memory.
import type { CircuitComponentInstance } from '../types/circuit';
import { getRamConfig, MEM_PAGE_SIZE } from '../parts/shared/ram';
import type { OwnAsmResult } from './asm';
import type { OwnIsaProject } from './model';

type C = CircuitComponentInstance;
type Pages = Record<string, number[]>;

/** Why a program cannot be loaded; code is a key of the ownIsa namespace ("load.error.<code>") */
export type OwnLoadProblem =
  | { code: 'noMemory'; params: { label: string } }
  | { code: 'manyMemories'; params: { label: string } }
  | { code: 'width'; params: { label: string; width: number; unit: number } }
  | { code: 'outside'; params: { label: string; address: string } }
  | { code: 'overlap'; params: { label: string; address: string } }
  | { code: 'empty' };

export interface OwnMemoryContents {
  /** The memory part's id */
  id: string;
  label: string;
  pages: Pages;
  /** Units the program put there */
  units: number;
}

export interface OwnLoadPlan {
  memories: OwnMemoryContents[];
  /** The pushbutton that resets the processor, when there is one */
  resetId: string | null;
}

const isMemory = (c: C) => c.type === 'rom' || c.type === 'ram';
const hex = (n: number) => `0x${(n >>> 0).toString(16)}`;

/** The one ROM / RAM part labelled `label` */
export function findOwnMemory(components: readonly C[], label: string): C | OwnLoadProblem {
  const found = components.filter((c) => isMemory(c) && c.label === label);
  if (!found.length) return { code: 'noMemory', params: { label } };
  if (found.length > 1) return { code: 'manyMemories', params: { label } };
  return found[0];
}

/** The project's reset button */
export const isOwnReset = (c: C, project: Pick<OwnIsaProject, 'resetLabel'>): boolean => c.type === 'pushbutton' && c.label === project.resetLabel;

/**
 * The contents of each target memory: the code section goes to the memory labelled codeLabel, the data section to
 * dataLabel (one memory when the labels are the same). unitBits and littleEndian are the ISA's.
 */
export function planOwnLoad(
  components: readonly C[],
  project: Pick<OwnIsaProject, 'codeLabel' | 'dataLabel' | 'resetLabel'>,
  asm: Pick<OwnAsmResult, 'chunks' | 'textBase' | 'dataBase'>,
  isa: { unitBits: number; littleEndian: boolean },
): OwnLoadPlan | OwnLoadProblem {
  const targets = new Map<string, { comp: C; base: number; pages: Pages; units: number; seen: Set<number> | null }>();
  const memoryFor = (section: 'text' | 'data') => {
    const label = section === 'text' ? project.codeLabel : project.dataLabel;
    const comp = findOwnMemory(components, label);
    if ('code' in comp) return comp;
    let t = targets.get(comp.id);
    if (!t) {
      t = { comp, base: section === 'text' ? asm.textBase : asm.dataBase, pages: {}, units: 0, seen: null };
      targets.set(comp.id, t);
    }
    return t;
  };
  const code = memoryFor('text');
  if ('code' in code) return code;
  const data = memoryFor('data');
  if ('code' in data) return data;
  // one memory for both: addresses count from the code's start
  if (code === data) code.base = Math.min(asm.textBase, asm.dataBase);

  for (const t of targets.values()) {
    const cfg = getRamConfig(t.comp);
    if (cfg.dataWidth < isa.unitBits || cfg.dataWidth % isa.unitBits !== 0) {
      return { code: 'width', params: { label: (t.comp.label ?? ''), width: cfg.dataWidth, unit: isa.unitBits } };
    }
  }
  let total = 0;
  for (const chunk of asm.chunks) {
    const t = chunk.section === 'text' ? code : data;
    const cfg = getRamConfig(t.comp);
    const per = cfg.dataWidth / isa.unitBits;
    const words = 2 ** cfg.addrWidth;
    const shared = code === data;
    for (let k = 0; k < chunk.units.length; k++) {
      const address = chunk.address + k;
      const offset = address - t.base;
      const word = Math.floor(offset / per);
      if (offset < 0 || word >= words) return { code: 'outside', params: { label: (t.comp.label ?? ''), address: hex(address) } };
      if (shared) {
        t.seen ??= new Set();
        if (t.seen.has(offset)) return { code: 'overlap', params: { label: (t.comp.label ?? ''), address: hex(address) } };
        t.seen.add(offset);
      }
      t.units++;
      total++;
      const v = chunk.units[k];
      if (!v) continue;
      const lane = offset % per;
      const shift = isa.unitBits * (isa.littleEndian ? lane : per - 1 - lane);
      const key = String(Math.floor(word / MEM_PAGE_SIZE));
      const page = (t.pages[key] ??= new Array<number>(MEM_PAGE_SIZE).fill(0));
      const i = word % MEM_PAGE_SIZE;
      page[i] = (page[i] + v * 2 ** shift) >>> 0;
    }
  }
  if (!total || code.units === 0) return { code: 'empty' };
  const reset = components.find((c) => isOwnReset(c, project));
  return {
    memories: [...targets.values()].map((t) => ({ id: t.comp.id, label: (t.comp.label ?? ''), pages: t.pages, units: t.units })),
    resetId: reset?.id ?? null,
  };
}

/** The components with the plan's contents in their memories, live and kept for RESET */
export function withOwnLoad(components: readonly C[], plan: OwnLoadPlan): C[] {
  const byId = new Map(plan.memories.map((m) => [m.id, m]));
  return components.map((c) => {
    const m = byId.get(c.id);
    return m ? { ...c, state: { ...c.state, memPages: m.pages, loadedPages: m.pages } } : c;
  });
}

export type OwnLoadOutcome = { ok: true; components: C[]; plan: OwnLoadPlan } | { ok: false; problem: OwnLoadProblem };

/** planOwnLoad + withOwnLoad: the components with the program in place, or why not (the canvas then presses RESET) */
export function ownLoad(
  components: readonly C[],
  project: Pick<OwnIsaProject, 'codeLabel' | 'dataLabel' | 'resetLabel'>,
  asm: Pick<OwnAsmResult, 'chunks' | 'textBase' | 'dataBase'>,
  isa: { unitBits: number; littleEndian: boolean },
): OwnLoadOutcome {
  const plan = planOwnLoad(components, project, asm, isa);
  if ('code' in plan) return { ok: false, problem: plan };
  return { ok: true, components: withOwnLoad(components, plan), plan };
}
