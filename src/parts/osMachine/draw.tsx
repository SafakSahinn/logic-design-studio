// The OS machine's draw hook: the body is a component of its own (body.tsx) that follows the machine.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { OsMachineBody } from './body';

export function drawOsMachine(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  return <OsMachineBody comp={comp} ctx={ctx} />;
}
