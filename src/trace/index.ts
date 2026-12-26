// Tracing and profiling of a processor core (v4 §3.5): the instruction trace ring and its text export (ring.ts),
// the per-pc profile folded to the ELF's functions (profile.ts, symbols.ts), the trap log names (classify.ts), the
// task timeline and its Chrome trace-event export (timeline.ts), and the session that observes a core (session.ts).
// The panel is ui/TraceDialog.tsx. Its dictionaries here.
import { registerNamespace } from '../i18n';
import en from './locales/en.json';
import tr from './locales/tr.json';

export const TRACE_NAMESPACE = 'trace';

registerNamespace(TRACE_NAMESPACE, { en, tr });

export * from './classify';
export * from './symbols';
export * from './profile';
export * from './ring';
export * from './timeline';
export * from './session';
