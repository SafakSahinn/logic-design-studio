// The sample programs of the own-processor window (6.x): each one is a whole LDS-16 project (the ISA description and
// C mapping of sampleOwnIsaProject, its targets) with its own assembly and C texts and the program source they are
// built as. The window's sample box shows the sample the project is as it comes, and asks before replacing texts
// that are none of them (the user's own work).
import { sampleOwnIsaProject, type OwnIsaProject, type OwnIsaSource, type OwnIsaTab } from './model';
import { LDS16_COOP_ASM_TEXT, LDS16_COOP_C_TEXT, LDS16_PREEMPT_ASM_TEXT, LDS16_PREEMPT_C_TEXT } from './sample/kernelTexts';
import { LDS16_ASM_TEXT, LDS16_C_TEXT, LDS16_TIMER_ASM_TEXT } from './sample/texts';

export type OwnIsaSampleId = 'lds16' | 'timer' | 'coopKernel' | 'preemptKernel';

export interface OwnIsaSample {
  id: OwnIsaSampleId;
  asm: string;
  c: string;
  source: OwnIsaSource;
  /** The tab the window opens on after loading it */
  tab: OwnIsaTab;
}

/** In the order the window lists them; the name and description are samples.<id>.name / .description (ownIsa) */
export const OWN_ISA_SAMPLES: readonly OwnIsaSample[] = [
  { id: 'lds16', asm: LDS16_ASM_TEXT, c: LDS16_C_TEXT, source: 'c', tab: 'c' },
  { id: 'timer', asm: LDS16_TIMER_ASM_TEXT, c: LDS16_C_TEXT, source: 'asm', tab: 'asm' },
  { id: 'coopKernel', asm: LDS16_COOP_ASM_TEXT, c: LDS16_COOP_C_TEXT, source: 'cAsm', tab: 'c' },
  { id: 'preemptKernel', asm: LDS16_PREEMPT_ASM_TEXT, c: LDS16_PREEMPT_C_TEXT, source: 'cAsm', tab: 'c' },
];

export const ownIsaSample = (id: string): OwnIsaSample | undefined => OWN_ISA_SAMPLES.find((s) => s.id === id);

/** The project a sample loads: every text, the source, the targets and the tab */
export function ownIsaSampleProject(s: OwnIsaSample): OwnIsaProject {
  return { ...sampleOwnIsaProject(), asm: s.asm, c: s.c, source: s.source, tab: s.tab };
}

/** The samples whose four texts the project has */
function sameTexts(p: OwnIsaProject): OwnIsaSample[] {
  const base = sampleOwnIsaProject();
  if (p.isa !== base.isa || p.mapping !== base.mapping) return [];
  return OWN_ISA_SAMPLES.filter((s) => s.asm === p.asm && s.c === p.c);
}

/** The sample whose four texts and source the project has, if any (the targets and the tab do not count) */
export const loadedOwnIsaSample = (p: OwnIsaProject): OwnIsaSample | undefined => sameTexts(p).find((s) => s.source === p.source);

/** Whether loading a sample would replace texts of the user's own: the four texts are none of a sample's */
export const ownIsaIsUserWork = (p: OwnIsaProject): boolean => sameTexts(p).length === 0;
