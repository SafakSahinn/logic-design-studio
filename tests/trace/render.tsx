// The Profile window (src/trace/ui/TraceDialog.tsx) rendered to markup in English and Turkish over a recorded
// session: every tab renders, shows the recorded function, trap and instruction, and no text is a raw i18n key;
// the two dictionaries have the same keys.
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nextProvider } from 'react-i18next';
import i18n from '../../src/i18n';
import { TRACE_NAMESPACE } from '../../src/trace';
import en from '../../src/trace/locales/en.json';
import tr from '../../src/trace/locales/tr.json';
import { TraceSession, type TraceSource } from '../../src/trace/session';
import { ProfileTable, TraceDialog, TraceLines, TrapTable } from '../../src/trace/ui/TraceDialog';
import type { Rv32imObserver } from '../../src/soc/rv32im/cpu';

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string, detail = ''): void {
  if (ok) passed++;
  else failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${!ok && detail ? `\n     ${detail}` : ''}`);
}

const keys = (o: unknown, p = ''): string[] =>
  typeof o === 'object' && o !== null ? Object.entries(o).flatMap(([k, v]) => keys(v, p ? `${p}.${k}` : k)) : [p];
const enKeys = keys(en).sort();
const trKeys = keys(tr).sort();
check(JSON.stringify(enKeys) === JSON.stringify(trKeys), 'en and tr have the same keys', enKeys.filter((k) => !trKeys.includes(k)).concat(trKeys.filter((k) => !enKeys.includes(k))).join(', '));

// a session on a fake core: two instructions in "work", a timer interrupt
let observer: Rv32imObserver | null = null;
const source: TraceSource = { target: {}, setObserver: (o) => (observer = o), observer: () => observer, reg: () => 7, pc: () => 0x104, cycle: () => 42 };
const session = new TraceSession(source);
session.setProgram({ entry: 0, chunks: [], sections: [{ name: '.text', start: 0, size: 0x200, executable: true }], symbols: [{ name: 'work', address: 0x100 }] });
session.start();
observer!.instruction(0x100, 0x00a00513, 10);
observer!.instruction(0x104, 0x02b50533, 10);
observer!.trap(0x80000007, 0x108, 0);

const program = session.program;
for (const lng of ['en', 'tr'] as const) {
  await i18n.changeLanguage(lng);
  const wrap = (node: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
  const html = [
    wrap(<TraceDialog session={session} program={program} name="CPU" dark={false} onClose={() => {}} />),
    wrap(<ProfileTable session={session} dark />),
    wrap(<TrapTable session={session} dark={false} />),
    wrap(<TraceLines session={session} dark={false} />),
  ];
  const all = html.join('\n');
  const raw = /(?:>|")((?:profile|traps|trace|timeline|export|cause|class|tabs)\.[a-zA-Z]+)(?:<|")/.exec(all);
  check(!raw, `${lng}: no raw i18n key`, raw?.[1]);
  check(html[1].includes('work') && html[1].includes('100.0%'), `${lng}: profile tab shows the function`);
  const cause = i18n.getFixedT(lng, TRACE_NAMESPACE)('cause.machineTimerInterrupt');
  check(html[2].includes(cause) && html[2].includes('0x80000007'), `${lng}: trap tab shows the cause`, cause);
  check(html[3].includes('&lt;work&gt;:') && /li\s+a0, 10/.test(html[3]), `${lng}: trace tab shows the instructions`);
  check(html[0].includes('data-trace="stop"') && html[0].includes(i18n.getFixedT(lng, TRACE_NAMESPACE)('stop')), `${lng}: dialog shows the recording state`);
  // a processor without a trap unit (the plain RV32I template): the window says it cannot trap, it counts no "0 traps"
  const tt = i18n.getFixedT(lng, TRACE_NAMESPACE);
  const none = [wrap(<TraceDialog session={session} program={program} name="CPU" dark={false} trapUnit={false} onClose={() => {}} />), wrap(<TrapTable session={session} dark={false} trapUnit={false} />)];
  const noUnitSummary = tt('summaryNoTraps', { instructions: '2', events: 1 });
  check(none[0].includes(noUnitSummary) && !none[0].includes(tt('summary', { instructions: '2', traps: 1, events: 1 })), `${lng}: no trap unit: the summary says traps are not available`, noUnitSummary);
  check(none[1].includes('data-trace="no-trap-unit"') && none[1].includes(tt('traps.noUnit').slice(0, 30)) && !none[1].includes('data-trace="traps"'), `${lng}: no trap unit: the trap tab explains why`);
  check(html[0].includes(tt('summary', { instructions: '2', traps: 1, events: 1 })), `${lng}: with a trap unit the summary counts the traps`);
}
session.stop();
check(observer === null && !session.running, 'stop clears the observer');

console.log(failed ? `${failed} failed, ${passed} passed` : `all ${passed} passed`);
process.exitCode = failed ? 1 : 0;
