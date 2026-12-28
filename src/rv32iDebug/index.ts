// The RV32I debugger (v2.0 step C-5): the watched parts (target.ts), reading them (read.ts), the program's symbols
// and listing (symbols.ts), run control (run.ts), the PC-sampling profiler (profile.ts), the trap unit it reads
// (traps.ts) and the window (ui/DebuggerWindow.tsx). Its dictionaries here.
import { registerNamespace } from '../i18n';
import en from './locales/en.json';
import tr from './locales/tr.json';

export const RV32I_DEBUG_NAMESPACE = 'rv32iDebug';

registerNamespace(RV32I_DEBUG_NAMESPACE, { en, tr });

export * from './target';
export * from './read';
export * from './symbols';
export * from './run';
export * from './saved';
export * from './roles';
export * from './profile';
export * from './traps';
