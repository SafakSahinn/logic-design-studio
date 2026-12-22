// Compact gate bodies (Neon concept 1): the distinctive (IEEE) shapes drawn small in the canvas's part colours with a
// dot in the body showing a 1-bit output (grey 0, green 1, indigo x / Z, red E); no name text. A wide gate has thick
// leads and no dot, a negated input a small bubble where its lead meets the body, XOR / XNOR in "exactly one 1" mode a
// "=1" mark, an open collector / emitter output the full gate's mark.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { SignalValue } from '../../types/logic';
import type { PartId } from '../ids';
import type { DrawContext } from '../registry';
import { gateText, gateWidth } from '../shared/gate';
import type { MultiGateKind } from '../shared/multiGate';
import { outputModeMark } from '../shared/outputModeMark';
import { SMALL_GATE_WIDTH, SMALL_NOT_HEIGHT, smallGateHeight, smallGatePinY } from './model';

const LEAD = '#64748b';

export type SmallGateKind = Exclude<MultiGateKind, 'oddParity' | 'evenParity'>;

/** Colour of the state dot for an output level */
export const levelColor = (v: SignalValue | undefined): string =>
  v === 1 ? '#10b981' : v === 'E' ? '#ef4444' : v === 'X' || v === 'Z' ? '#4f46e5' : '#94a3b8';

// Per shape: back of the body, its front tip (left of the output bubble when there is one) and the bubble's centre
const SHAPE: Record<SmallGateKind, { back: number; tip: number; bubble?: number }> = {
  and: { back: 7, tip: 32 },
  nand: { back: 6, tip: 28, bubble: 31.5 },
  or: { back: 6, tip: 33 },
  nor: { back: 5, tip: 28.5, bubble: 31.5 },
  xor: { back: 8.5, tip: 34 },
  xnor: { back: 8, tip: 29.5, bubble: 32.5 },
};

export function drawSmallGate(comp: CircuitComponentInstance, ctx: DrawContext, kind: SmallGateKind, textId: PartId): ReactNode {
  const { strokeColor, strokeWidth, fillColor } = ctx;
  const n = comp.inputs.length;
  const H = smallGateHeight(n);
  const top = 6;
  const bot = H - 6;
  const mid = H / 2;
  const curved = kind !== 'and' && kind !== 'nand';
  const xorShape = kind === 'xor' || kind === 'xnor';
  const { back, tip, bubble } = SHAPE[kind];
  const wide = gateWidth(comp) > 1;
  const leadW = wide ? 3.5 : 2;
  // AND: flat back, straight top and bottom, a half ellipse front; OR: the curved back (control 6 px in) and two
  // quadratic flanks meeting at the tip; XOR: the OR body with a second back arc 4 px behind it
  const r = Math.min(14, tip - back);
  const body = curved
    ? `M ${back},${top} Q ${(back + tip) / 2 + 3},${top} ${tip},${mid} Q ${(back + tip) / 2 + 3},${bot} ${back},${bot} Q ${back + 6},${mid} ${back},${top} Z`
    : `M ${back},${top} H ${tip - r} A ${r},${(bot - top) / 2} 0 0 1 ${tip - r},${bot} H ${back} Z`;
  const arcX = back - 4;
  // Where an input lead meets the body: the curved back of OR, the extra arc of XOR, the flat back of AND
  const leadEnd = (y: number) => {
    const u = Math.min(1, Math.max(0, (y - top) / (bot - top)));
    const curve = 12 * u * (1 - u);
    return xorShape ? arcX + curve : curved ? back + curve : back;
  };
  const negated = comp.state.negated ?? [];
  const one = xorShape && comp.state.xorMode === 'one';
  const dotX = curved ? (back + tip) / 2 + 1 : (back + tip) / 2 - 1;
  return (
    <g filter="url(#gateShadow)">
      {comp.inputs.map((pin, i) => {
        const y = smallGatePinY(n, i);
        return <line key={pin.id} x1={0} y1={y} x2={leadEnd(y) + 0.5} y2={y} stroke={LEAD} strokeWidth={leadW} />;
      })}
      <line x1={bubble ? bubble + 2.9 : tip} y1={mid} x2={SMALL_GATE_WIDTH} y2={mid} stroke={LEAD} strokeWidth={leadW} />
      {xorShape && <path d={`M ${arcX},${top} Q ${arcX + 6},${mid} ${arcX},${bot}`} fill="none" stroke={strokeColor} strokeWidth={strokeWidth} strokeLinecap="round" />}
      <path d={body} fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} strokeLinejoin="round" />
      {bubble && <circle cx={bubble} cy={mid} r={2.9} fill={fillColor} stroke={strokeColor} strokeWidth={strokeWidth} />}
      {comp.inputs.map((pin, i) => {
        if (!negated.includes(i)) return null;
        const y = smallGatePinY(n, i);
        return (
          <circle key={`neg_${pin.id}`} cx={leadEnd(y) - 2.2} cy={y} r={2.2} fill={fillColor} stroke={strokeColor} strokeWidth={1.2}>
            <title>{gateText(textId, 'draw.negated', { name: pin.name })}</title>
          </circle>
        );
      })}
      {!wide && <circle cx={dotX} cy={one ? mid - 4 : mid} r={2.3} fill={levelColor(comp.outputs[0]?.value)} />}
      {one && (
        <text x={dotX} y={mid + 7} textAnchor="middle" className={`text-[7px] font-mono font-bold ${ctx.gateTextClass} select-none`}>
          =1
          <title>{gateText(textId, 'draw.exactlyOne')}</title>
        </text>
      )}
      {outputModeMark(comp, SMALL_GATE_WIDTH, H)}
    </g>
  );
}

/** Compact NOT (Neon concept 1): a triangle with its output bubble in the 40 x 20 box, the state dot inside */
export function drawSmallNot(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const wide = gateWidth(comp) > 1;
  const leadW = wide ? 3.5 : 2;
  const cy = SMALL_NOT_HEIGHT / 2;
  return (
    <g filter="url(#gateShadow)">
      <line x1={0} y1={cy} x2={8} y2={cy} stroke={LEAD} strokeWidth={leadW} />
      <line x1={32.3} y1={cy} x2={SMALL_GATE_WIDTH} y2={cy} stroke={LEAD} strokeWidth={leadW} />
      <path d={`M 8,2 L 26.5,${cy} L 8,18 Z`} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} strokeLinejoin="round" />
      <circle cx={29.5} cy={cy} r={2.8} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      {!wide && <circle cx={14} cy={cy} r={2} fill={levelColor(comp.outputs[0]?.value)} />}
      {outputModeMark(comp, SMALL_GATE_WIDTH, SMALL_NOT_HEIGHT + 4)}
    </g>
  );
}
