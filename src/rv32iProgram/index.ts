// The C / C++ program of the RV32I template (v2.0 step C-3c): the model in model.ts, its dictionaries here.
import { registerNamespace } from '../i18n';
import en from './locales/en.json';
import tr from './locales/tr.json';
import type { Rv32iProgramProblem } from './model';

export const RV32I_PROGRAM_NAMESPACE = 'rv32iProgram';

registerNamespace(RV32I_PROGRAM_NAMESPACE, { en, tr });

export * from './model';

/** The i18n key and values of a problem: t(key, params) in the rv32iProgram namespace */
export const problemMessage = (p: Rv32iProgramProblem): { key: string; params: Record<string, string | number> } => ({
  key: `problem.${p.code}`,
  params: { file: p.file ?? '', ...(p.params ?? {}) },
});
