// The mark of an open collector / open emitter gate output (Logisim draws none; shown so the mode is not hidden): drawn
// after the gate's body, at the top right of its `width` x `height` box (moved out of the canvas in Aşama 7e-5c)
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';

export function outputModeMark(comp: CircuitComponentInstance, width: number, height: number): ReactNode {
  const mode = comp.state.outputMode;
  if (!mode || mode === '01') return false;
  return (
    <text x={width - 2} y={height / 2 - 7} textAnchor="end" className="text-[8px] font-mono font-black fill-amber-600 select-none pointer-events-none">
      {mode === '0Z' ? '0/Z' : 'Z/1'}
    </text>
  );
}
