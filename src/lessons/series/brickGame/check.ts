// Shared pieces of the "Brick game" lessons: a `program` check with the series' cycle budget, the next-step preset
// starters and the lessons' doc link.
import type { Check, DocLink, ProgramExpect, Starter } from '../../types';
import { brickPresetId } from '../../../presets/rv32i/brickMap';

/** Cycles a test program may take (they take tens) */
export const TEST_CYCLES = 400;

export const program = (asm: string, expect: ProgramExpect[], hold?: string[]): Check => ({ kind: 'program', program: { asm }, cycles: TEST_CYCLES, expect, ...(hold ? { hold } : {}) });

/** The guide of the build */
export const BRICK_DOCS: DocLink[] = [{ doc: 'brick-game' }];

/** Lesson n starts from the preset of step n - 1 (the step the student built in the lesson before, as a preset) */
export const presetStarter = (step: number): Starter => ({ kind: 'preset', presetId: brickPresetId(step) });

export const reg = (label: string, value: number): ProgramExpect => ({ kind: 'register', label, value });
