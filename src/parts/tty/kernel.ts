// The text terminal on the compiled kernel: its simulate (model.ts ttyStep) through the kernel's SimContext, with the
// pins found once and the state change told by the step itself instead of a copy of the state compared after it.
import type { CircuitComponentInstance } from '../../types/circuit';
import type { KernelIo, KernelPart, KernelValues } from '../../kernel/types';
import { kernelSimContext } from '../shared/simKernel';
import { ttyPins, ttyStep } from './model';

export function compileTty(comp: CircuitComponentInstance, k: KernelValues, io: KernelIo): KernelPart | undefined {
  const ctx = kernelSimContext(comp, k, io);
  if (!ctx) return undefined;
  const pins = ttyPins(comp);
  return { eval: () => ttyStep(comp, ctx, pins) };
}
