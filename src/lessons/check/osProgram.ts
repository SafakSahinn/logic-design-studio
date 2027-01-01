// The `program` check on the OS machine (machine: 'os'; the "What is a port?" series): the student writes the program,
// so the program is theirs and the machine is fixed. The check takes the program loaded into the canvas's OS machine
// (the part's run-time machine, else the part's built-in ELF), runs it on a fresh machine of the same profile V in
// bare M-mode, and compares what it left: the exit code, the console (the 16550's output), the display, the clock.
//
// Time is the check's own, so a run is the same every time and on every computer: the goldfish RTC reads
// instructions / OS_CHECK_INSTRUCTIONS_PER_MS milliseconds (MTIME stays on the instruction timebase). Key events are
// pressed when that clock reaches their time, between run batches of BATCH instructions (a tenth of a millisecond).
import { EM_RISCV, readElf } from '../../soc/elf/reader';
import { programFromElf, type ProgramImage } from '../../soc/program';
import { OsMachine } from '../../soc/osMachine/machine';
import { PROFILE_V } from '../../soc/osMachine/profileV';
import { GoldfishRtc } from '../../soc/profileV/goldfishRtc';
import { PART_ID as OS_MACHINE } from '../../parts/osMachine/id';
import { peekMachine } from '../../parts/osMachine/runtime';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { Check, ProgramExpect } from '../types';
import type { CheckResult, Finding } from './report';
import type { LessonWorkspace } from './workspace';

type OsProgramCheck = Extract<Check, { kind: 'program'; machine: 'os' }>;

/** The check's clock: 20 million instructions a second */
export const OS_CHECK_INSTRUCTIONS_PER_MS = 20_000;
const BATCH = 2_000;
/** The RAM of the check's machine (profile V's default) */
const RAM_BYTES = 16 * 1024 * 1024;

const fail = (check: Check, kind: CheckResult['kind'], findings: Finding[]): CheckResult => ({ check, status: 'fail', kind, findings });
const rgbText = (v: number): string => `#${(v >>> 0).toString(16).toUpperCase().padStart(6, '0')}`;
const show = (s: string | undefined) => (s === undefined || s === '' ? '∅' : s === '\n' ? '⏎' : s);

const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** The program of the machine part: what its run-time machine has loaded, else its built-in ELF; a finding key when none */
function programOf(c: CircuitComponentInstance): ProgramImage | 'notLoaded' | 'badElf' {
  const loaded = peekMachine(c.id)?.image;
  if (loaded) return loaded;
  const elf = (c.state.part as { elf?: unknown } | undefined)?.elf;
  if (typeof elf !== 'string' || !elf) return 'notLoaded';
  try {
    return programFromElf(readElf(fromBase64(elf), { machine: EM_RISCV, littleEndian: true }));
  } catch {
    return 'badElf';
  }
}

/** The console text as the TTY expectation reads it: rows joined by newlines, CRs dropped, trailing newlines trimmed */
const consoleText = (bytes: readonly number[]): string =>
  String.fromCharCode(...bytes)
    .replace(/\r/g, '')
    .replace(/\n+$/, '');

/** Runs a `program` check on the OS machine of the workspace */
export function runOsProgram(check: OsProgramCheck, ws: LessonWorkspace): CheckResult {
  const parts = ws.components.filter((c) => c.type === OS_MACHINE);
  if (parts.length === 0) return fail(check, 'programSetup', [{ key: 'program.noOsMachine' }]);
  if (parts.length > 1) return fail(check, 'programSetup', [{ key: 'program.manyOsMachines' }]);
  const part = parts[0];
  const s = part.state.part as { profile?: unknown; mode?: unknown } | undefined;
  if (s?.profile !== 'V' || s?.mode === 'linux') return fail(check, 'programSetup', [{ key: 'program.osProfile', targets: [part.id] }]);
  const image = programOf(part);
  if (typeof image === 'string') return fail(check, 'programSetup', [{ key: image === 'badElf' ? 'program.osBadElf' : 'program.osNotLoaded', targets: [part.id] }]);

  const m = new OsMachine({ profile: PROFILE_V, ramBytes: RAM_BYTES, timebaseHz: 0 });
  const rtc = (m.devices as readonly unknown[]).find((d): d is GoldfishRtc => d instanceof GoldfishRtc);
  const clock = () => Number(m.core.csr.instret) / OS_CHECK_INSTRUCTIONS_PER_MS;
  if (rtc) rtc.now = clock;
  const out: number[] = [];
  m.onOutput = (b) => {
    if (out.length < 64 * 1024) out.push(b);
  };
  const r = m.load(image);
  if (!r.ok) return fail(check, 'programSetup', [{ key: 'program.osLoad', params: { address: `0x${r.address.toString(16)}` }, targets: [part.id] }]);
  if (m.core.runState !== 'running') m.core.toggleRun();
  const keys = [...(check.keys ?? [])].sort((a, b) => a.atMs - b.atMs);
  let nextKey = 0;
  let executed = 0;
  while (m.exitCode === null && executed < check.cycles) {
    const now = clock();
    while (nextKey < keys.length && keys[nextKey].atMs <= now) {
      m.keyEvent(keys[nextKey].usage, keys[nextKey].down);
      nextKey++;
    }
    const res = m.run(Math.min(BATCH, check.cycles - executed));
    executed += res.executed;
    if (m.exitCode !== null) break;
    // a WFI with nothing to wake it, or a stopped core: nothing more will happen
    if (res.executed === 0 && nextKey >= keys.length) break;
  }
  if (m.exitCode === null) {
    return fail(check, 'programTimeout', [{ key: 'program.osTimeout', params: { cycles: check.cycles, ms: Math.round(clock()), pc: `0x${(m.core.pc >>> 0).toString(16).padStart(8, '0')}`, text: consoleText(out).replace(/\n/g, '⏎') } }]);
  }
  const ctx: OsRunEnd = { exitCode: m.exitCode, text: consoleText(out), ms: clock(), machine: m };
  for (const e of check.expect) {
    const f = osExpectation(e, ctx);
    if (f) return fail(check, 'programResult', [{ ...f, targets: [part.id] }]);
  }
  return { check, status: 'pass', findings: [], note: { key: 'program.osPassed', params: { instructions: executed.toLocaleString('en-US'), ms: Math.round(ctx.ms) } } };
}

interface OsRunEnd {
  exitCode: number;
  text: string;
  ms: number;
  machine: OsMachine;
}

function osExpectation(e: ProgramExpect, r: OsRunEnd): Finding | undefined {
  switch (e.kind) {
    case 'exit':
      if (r.exitCode === e.code) return undefined;
      return r.exitCode >= 100 && r.exitCode < 200 && e.code < 100
        ? { key: 'program.osTrap', params: { got: r.exitCode, cause: r.exitCode - 100 } }
        : { key: 'program.exit', params: { got: r.exitCode, want: e.code } };
    case 'tty': {
      if (r.text === e.text) return undefined;
      let i = 0;
      while (i < r.text.length && i < e.text.length && r.text[i] === e.text[i]) i++;
      return { key: 'program.console', params: { at: i + 1, got: show(r.text[i]), want: show(e.text[i]), text: r.text.replace(/\n/g, '⏎') } };
    }
    case 'ttyValue': {
      const m = new RegExp(`(?:^|[^A-Za-z0-9_])${e.name}=(-?\\d+)`).exec(r.text);
      if (!m) return { key: 'program.noValue', params: { name: e.name, text: r.text.replace(/\n/g, '⏎') } };
      const v = Number(m[1]);
      if (v < e.min || v > e.max) return { key: e.min === e.max ? 'program.valueIs' : 'program.value', params: { name: e.name, got: v, min: e.min, max: e.max } };
      return undefined;
    }
    case 'time': {
      const ms = Math.round(r.ms);
      if (ms < e.minMs || ms > e.maxMs) return { key: 'program.time', params: { got: ms, min: e.minMs, max: e.maxMs } };
      return undefined;
    }
    case 'display': {
      const d = r.machine.display;
      if (!d) return { key: 'program.osProfile' };
      const min = e.presents?.min;
      const max = e.presents?.max;
      if ((min !== undefined && d.presents < min) || (max !== undefined && d.presents > max)) {
        return { key: min === max ? 'program.presentsIs' : d.presents < (min ?? 0) ? 'program.presentsMin' : 'program.presentsMax', params: { got: d.presents, min: min ?? 0, max: max ?? 0 } };
      }
      if (e.pixels?.length) {
        const frame = d.render();
        for (const p of e.pixels) {
          const i = 4 * (p.y * 320 + p.x);
          const got = (frame[i] << 16) | (frame[i + 1] << 8) | frame[i + 2];
          if (got !== (p.rgb & 0xffffff)) return { key: 'program.pixel', params: { x: p.x, y: p.y, got: rgbText(got), want: rgbText(p.rgb), index: d.pixels[p.y * 320 + p.x] } };
        }
      }
      return undefined;
    }
    default:
      // the CPU circuit's expectations (register, matrix, lockstep) mean nothing here
      return { key: 'program.osExpect', params: { kind: e.kind } };
  }
}
