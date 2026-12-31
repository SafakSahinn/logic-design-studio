// The toolchain of the user's own processor (v2.0 step B): an ISA description (src/isa), an assembler for it, a C
// subset compiler that writes its output through a C mapping, the project kept in the circuit file, and the loader
// into labelled ROM / RAM parts. The LDS-16 sample processor is in sample/.
import { registerNamespace } from '../i18n';
import { OWN_ISA_NAMESPACE } from './ns';
import en from './locales/en.json';
import tr from './locales/tr.json';
import type { OwnIsaProblem } from './model';

registerNamespace(OWN_ISA_NAMESPACE, { en, tr });

export { OWN_ISA_NAMESPACE } from './ns';
export * from './model';
export { assembleOwn, type OwnAsmResult, type OwnDiagnostic, type OwnListingRow } from './asm';
export { buildOwnIsa, compileIsaText, type OwnBuildResult, type PlacedDiagnostic, type OwnDiagnosticPlace } from './build';
export { OWN_ISA_SAMPLES, loadedOwnIsaSample, ownIsaIsUserWork, ownIsaSample, ownIsaSampleProject, type OwnIsaSample, type OwnIsaSampleId } from './samples';
export { planOwnLoad, withOwnLoad, isOwnReset, ownLoad, type OwnLoadPlan, type OwnLoadProblem, type OwnLoadOutcome } from './load';

/** The i18n key and values of a project problem: t(key, params) in the ownIsa namespace */
export const ownIsaProblemMessage = (p: OwnIsaProblem): { key: string; params: Record<string, string | number> } => ({
  key: `problem.${p.code}`,
  params: { ...(p.params ?? {}) },
});
