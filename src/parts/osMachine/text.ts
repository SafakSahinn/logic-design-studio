// Texts of the OS machine part in the current UI language, and its status line.
import i18n from '../../i18n';
import { RV32IM_NAMESPACE, type HaltInfo } from '../../soc';
import { partNamespace } from '../registry';
import { coreHaltText } from '../shared/cpu/program';
import { socHex } from '../shared/socRuntime';
import { PART_ID } from './id';
import type { MachineRuntime } from './runtime';

export const NS = partNamespace(PART_ID);

export const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${NS}:${key}`, params);

export const hex = socHex;

/** The core's halt message (the RV32IM core's texts) */
export const haltText = (halt: HaltInfo): string => coreHaltText(RV32IM_NAMESPACE, halt);

/** "21.4" */
export const mipsText = (mips: number): string => (mips >= 100 ? mips.toFixed(0) : mips >= 10 ? mips.toFixed(1) : mips.toFixed(2));

/** "10 kHz", "1 MHz", or the instruction timebase's name */
export const timebaseText = (hz: number): string =>
  hz === 0 ? t('timebase.instructions') : hz >= 1_000_000 ? t('timebase.mhz', { n: hz / 1_000_000 }) : t('timebase.khz', { n: hz / 1000 });

/** The machine's state in one line: running (speed), asleep, paused, the end of the program, or why it stopped */
export function statusLine(rt: MachineRuntime | undefined): { text: string; error: boolean } {
  if (!rt) return { text: t('status.off'), error: false };
  const { machine: m, runner } = rt;
  const pc = hex(m.core.pc);
  // a built-in program the desktop app ships, not (yet) loaded
  const b = rt.builtIn;
  if (b && b.state !== 'ready' && !rt.image) return { text: t(`builtIn.${b.state}`, { message: b.message ?? '' }), error: b.state !== 'loading' };
  if (!rt.image && runner.status === 'paused') return { text: t('status.noProgram'), error: false };
  switch (runner.status) {
    case 'running':
      return { text: t('status.running', { mips: mipsText(runner.mips), pc }), error: false };
    case 'waiting':
      return { text: t('status.waiting', { pc }), error: false };
    case 'paused':
      return { text: t('status.paused', { pc }), error: false };
    default:
      if (m.exitCode !== null) return { text: t('status.exited', { code: m.exitCode }), error: false };
      return m.core.halt ? { text: haltText(m.core.halt), error: m.core.runState === 'error' } : { text: t('status.paused', { pc }), error: false };
  }
}
