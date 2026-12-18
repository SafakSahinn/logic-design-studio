// NOT gate and buffer: what the two one-input gates share. Moved out of
// circuitEngine, circuitAnalyzer, hdlGenerator and CircuitSimulator in Aşama 7e-5b. Input 'in' on the left, output
// 'out' on the right; both take the gate width, and the output mode of the logic gates applies (see ./gate.ts).
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartId } from '../ids';
import type { DrawContext, PartDefinition } from '../registry';
import { readInput, widthMask } from '../../kernel/types';
import { gateHdlAssign, gateOutKernel, gateOutput, gateText, gateWidth, notBit, outputModeRow, powerUpX } from './gate';
import { outputModeMark } from './outputModeMark';

/** Everything of the NOT gate (inverted) / the buffer but its output pin */
export function singleGatePart(id: PartId, inverted: boolean): Omit<PartDefinition, 'outputs'> {
  return {
    id,
    category: 'gates',
    group: 'gates',
    width: 70,
    height: 60,
    inputs: [{ id: 'in', name: 'A', type: 'input', relX: 0, relY: 30 }],
    create: powerUpX,
    // (the bit width row is the engine's, shared with the other gates)
    attributes: [outputModeRow],
    // NOT: each bit inverted, an undefined bit (or an open input) gives E. Buffer: passes 0 / 1 / E
    // unchanged, an undriven or open input comes out as x.
    pure: true,
    // On the compiled kernel: the same rules on bit planes
    kernel: {
      compile: (comp, k, io) => {
        const w = gateWidth(comp);
        const mask = widthMask(w);
        const net = io.readAt(0, w);
        if (net === undefined) return undefined;
        const slot = io.outSlot[0];
        const buf = new Int32Array(3);
        return {
          eval() {
            readInput(k, net, mask, buf);
            const d = buf[0];
            if (inverted) gateOutKernel(comp, k, slot, d, ~buf[1] & d, mask & ~d);
            else gateOutKernel(comp, k, slot, d, buf[1], buf[2]);
            return false;
          },
        };
      },
    },
    simulate: (comp, ctx) => {
      const bits = ctx.readBits(0, gateWidth(comp));
      ctx.setBitsOut(0, bits.map((v: SignalValue) => gateOutput(comp, inverted ? notBit(v) : v)));
    },
    hdl: (comp, ctx) => {
      const a = ctx.input(0);
      gateHdlAssign(comp, ctx, inverted ? ctx.not(a) : a);
    },
    // No formula while the input is open
    boolean: {
      openInputs: 'single',
      expr: (_comp, _pin, inputs) => (!inverted ? inputs[0] : inputs[0].length === 1 ? `${inputs[0]}'` : `(${inputs[0]})'`),
    },
    // Open collector / emitter: the output net can float (tri-state net, pull resistors)
    hdlIo: { canFloat: (c) => !!c.state.outputMode && c.state.outputMode !== '01' },
    analysis: { role: 'gate', transistors: () => (inverted ? 2 : 4) },
    chrono: { rows: (c, name) => [{ key: c.id, name: `${name} (${gateText(id, 'chrono.gate')})`, kind: 'gate', width: 1, value: c.outputs[0]?.value ?? 0 }] },
    draw: (comp, ctx) => (
      <>
        {drawSingleGate(comp, ctx, inverted)}
        {outputModeMark(comp, 70, 60)}
      </>
    ),
  };
}

/** The triangle (with the output bubble on the NOT gate) in the unrotated 70 x 60 box; a wide gate has thick leads */
function drawSingleGate(comp: CircuitComponentInstance, ctx: DrawContext, inverted: boolean): ReactNode {
  const lead = gateWidth(comp) > 1 ? 4 : 2;
  return (
    <g filter="url(#gateShadow)">
      <line x1={0} y1={30} x2={12} y2={30} stroke="#64748b" strokeWidth={lead} />
      <polygon points={inverted ? '12,14 54,30 12,46' : '12,14 58,30 12,46'} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      {inverted && <circle cx={60} cy={30} r={5.5} fill="#ffffff" stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />}
      <line x1={inverted ? 65.5 : 58} y1={30} x2={70} y2={30} stroke="#64748b" strokeWidth={lead} />
      <text x={inverted ? 28 : 29} y={33} textAnchor="middle" className={`${inverted ? 'text-[11px]' : 'text-[10px]'} font-bold ${ctx.gateTextClass} select-none`}>
        {inverted ? 'NOT' : 'BUF'}
      </text>
    </g>
  );
}
