// Terminal body on the canvas: drawn by its own component (TermBody.tsx), so focus and the cursor's blinking redraw
// only the body.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { TermBody } from './TermBody';

export function drawTerminal(comp: CircuitComponentInstance, { cadTheme, isSelected }: DrawContext): ReactNode {
  return <TermBody comp={comp} dark={cadTheme === 'dark'} selected={isSelected} />;
}
