// The own-processor project (v2.0 step B): the ISA description, the C mapping, an assembly program and a C program
// of a processor the user designed, and where the program goes in the circuit (the labels of its code and data
// memories, and their start addresses). It is saved inside the circuit file (the top-level `ownIsaProject` field of
// the project JSON). Every change goes through ownIsaReducer; parseOwnIsaProject reads a saved one tolerantly.
import { LDS16_ASM_TEXT, LDS16_C_TEXT, LDS16_ISA_TEXT, LDS16_MAPPING_TEXT } from './sample/texts';

export type OwnIsaTab = 'isa' | 'mapping' | 'asm' | 'c';
export const OWN_ISA_TABS: readonly OwnIsaTab[] = ['isa', 'mapping', 'asm', 'c'];

/**
 * Which program "build" and "load into circuit" use: the assembly tab, the C tab, or both (6.x): the assembly tab
 * is assembled after the code generated from C, the two sharing their labels (C names are `_name` there).
 */
export type OwnIsaSource = 'asm' | 'c' | 'cAsm';
export const OWN_ISA_SOURCES: readonly OwnIsaSource[] = ['asm', 'c', 'cAsm'];

export interface OwnIsaProject {
  isa: string;
  mapping: string;
  asm: string;
  c: string;
  source: OwnIsaSource;
  tab: OwnIsaTab;
  /** Labels of the ROM / RAM parts the code and the data go to (the same label: one memory for both) */
  codeLabel: string;
  dataLabel: string;
  /** Label of the pushbutton that resets the processor */
  resetLabel: string;
  /** Address of the code memory's first word, in the ISA's address units */
  codeBase: number;
  /** Address of the data memory's first word; null: the data follows the code */
  dataBase: number | null;
}

export const OWN_ISA_LIMITS = {
  textBytes: 1024 * 1024,
  totalBytes: 4 * 1024 * 1024,
  labelLength: 64,
} as const;

export type OwnIsaProblemCode = 'limit.textBytes' | 'limit.totalBytes' | 'label.empty' | 'label.long' | 'base';

/** A rule the project breaks; code is a key of the ownIsa namespace ("problem.<code>") */
export interface OwnIsaProblem {
  code: OwnIsaProblemCode;
  params?: Record<string, string | number>;
}

const utf8 = new TextEncoder();
const bytes = (s: string) => utf8.encode(s).length;
const isAddress = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffffffff;

export function ownIsaProblems(p: OwnIsaProject): OwnIsaProblem[] {
  const out: OwnIsaProblem[] = [];
  let total = 0;
  for (const tab of OWN_ISA_TABS) {
    const n = bytes(p[tab]);
    total += n;
    if (n > OWN_ISA_LIMITS.textBytes) out.push({ code: 'limit.textBytes', params: { tab, max: OWN_ISA_LIMITS.textBytes } });
  }
  if (total > OWN_ISA_LIMITS.totalBytes) out.push({ code: 'limit.totalBytes', params: { max: OWN_ISA_LIMITS.totalBytes } });
  for (const [what, l] of [['code', p.codeLabel], ['data', p.dataLabel], ['reset', p.resetLabel]] as const) {
    if (l.trim() === '') out.push({ code: 'label.empty', params: { what } });
    else if (l.length > OWN_ISA_LIMITS.labelLength) out.push({ code: 'label.long', params: { what, max: OWN_ISA_LIMITS.labelLength } });
  }
  if (!isAddress(p.codeBase) || (p.dataBase !== null && !isAddress(p.dataBase))) out.push({ code: 'base' });
  return out;
}

/** The LDS-16 sample: the preset "LDS-16 Processor" runs what this builds */
export const sampleOwnIsaProject = (): OwnIsaProject => ({
  isa: LDS16_ISA_TEXT,
  mapping: LDS16_MAPPING_TEXT,
  asm: LDS16_ASM_TEXT,
  c: LDS16_C_TEXT,
  source: 'c',
  tab: 'c',
  codeLabel: 'IMEM',
  dataLabel: 'DMEM',
  resetLabel: 'RESET',
  codeBase: 0,
  dataBase: 0,
});

export type OwnIsaAction =
  | { type: 'edit'; tab: OwnIsaTab; text: string }
  | { type: 'tab'; tab: OwnIsaTab }
  | { type: 'source'; source: OwnIsaSource }
  | { type: 'targets'; codeLabel?: string; dataLabel?: string; resetLabel?: string; codeBase?: number; dataBase?: number | null }
  | { type: 'replace'; project: OwnIsaProject };

/** Applies one change; a refused one (a bad value, no change) returns the same object */
export function ownIsaReducer(p: OwnIsaProject, a: OwnIsaAction): OwnIsaProject {
  switch (a.type) {
    case 'edit':
      return p[a.tab] === a.text || bytes(a.text) > OWN_ISA_LIMITS.textBytes ? p : { ...p, [a.tab]: a.text };
    case 'tab':
      return p.tab === a.tab || !OWN_ISA_TABS.includes(a.tab) ? p : { ...p, tab: a.tab };
    case 'source':
      return p.source === a.source || !OWN_ISA_SOURCES.includes(a.source) ? p : { ...p, source: a.source };
    case 'targets': {
      const next = { ...p };
      let changed = false;
      for (const k of ['codeLabel', 'dataLabel', 'resetLabel'] as const) {
        const v = a[k];
        if (v !== undefined && v.length <= OWN_ISA_LIMITS.labelLength && v !== p[k]) {
          next[k] = v;
          changed = true;
        }
      }
      if (a.codeBase !== undefined && isAddress(a.codeBase) && a.codeBase !== p.codeBase) {
        next.codeBase = a.codeBase;
        changed = true;
      }
      if (a.dataBase !== undefined && (a.dataBase === null || isAddress(a.dataBase)) && a.dataBase !== p.dataBase) {
        next.dataBase = a.dataBase;
        changed = true;
      }
      return changed ? next : p;
    }
    case 'replace':
      return a.project;
  }
}

/**
 * Reads a saved project (the project JSON's ownIsaProject field); null when there is none. Tolerant: a missing or
 * wrong field takes the sample's value (texts: empty), over-long texts are kept and ownIsaProblems() reports them.
 */
export function parseOwnIsaProject(raw: unknown): OwnIsaProject | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const d = sampleOwnIsaProject();
  const text = (k: OwnIsaTab) => (typeof r[k] === 'string' ? (r[k] as string) : '');
  const label = (k: 'codeLabel' | 'dataLabel' | 'resetLabel') =>
    typeof r[k] === 'string' && (r[k] as string).length <= OWN_ISA_LIMITS.labelLength ? (r[k] as string) : d[k];
  return {
    isa: text('isa'),
    mapping: text('mapping'),
    asm: text('asm'),
    c: text('c'),
    source: OWN_ISA_SOURCES.includes(r.source as OwnIsaSource) ? (r.source as OwnIsaSource) : d.source,
    tab: OWN_ISA_TABS.includes(r.tab as OwnIsaTab) ? (r.tab as OwnIsaTab) : d.tab,
    codeLabel: label('codeLabel'),
    dataLabel: label('dataLabel'),
    resetLabel: label('resetLabel'),
    codeBase: isAddress(r.codeBase) ? r.codeBase : d.codeBase,
    dataBase: r.dataBase === null ? null : isAddress(r.dataBase) ? r.dataBase : d.dataBase,
  };
}

/** What the project JSON stores: a plain copy */
export const serializeOwnIsaProject = (p: OwnIsaProject): OwnIsaProject => ({ ...p });
