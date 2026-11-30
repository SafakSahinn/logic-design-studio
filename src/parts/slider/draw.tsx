// Slider body (Logisim-evolution Slider.paintInstance) in the 275 x 30 body 5 below the box top: a rounded outline in
// the body colour, the track 10 above the bottom, the dark grey knob and the output value above it in the chosen base.
// Turned by 90 / 180 degrees the drawing is turned once more by 180, so the value always grows to the right / up.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { formatBits, type SignalValue } from '../../types/logic';
import type { DrawContext } from '../registry';
import { radixOf } from '../shared/radix';
import { getSliderConfig, sliderFlipped, sliderPosition } from './model';
import { t } from './text';

export function drawSlider(comp: CircuitComponentInstance, ctx: DrawContext): ReactNode {
  const flip = sliderFlipped(comp);
  const pos = sliderPosition(comp);
  const line = ctx.isSelected ? '#2563eb' : '#000000';
  const out = comp.outputs[0];
  const { width: w, rtl } = getSliderConfig(comp);
  const bits = w > 1 ? (out?.bits && out.bits.length === w ? out.bits : new Array<SignalValue>(w).fill('X')) : [out?.value ?? 'X'];
  return (
    <g onMouseDown={(e) => ctx.actions.sliderDown(e, comp)} className="cursor-pointer">
      <title>{t('body.tip', { width: w, direction: t(rtl ? 'body.rtl' : 'body.ltr') })}</title>
      <rect x={0} y={0} width={280} height={40} fill="transparent" stroke="none" />
      <g transform={flip ? 'rotate(180, 140, 20)' : undefined}>
        <rect x={5} y={5} width={275} height={30} rx={5} fill={comp.state.switchColor ?? '#ffffff'} stroke={line} strokeWidth={2} />
        <line x1={15} y1={25} x2={270} y2={25} stroke={line} strokeWidth={2} />
        <rect x={pos + 10} y={20} width={10} height={10} rx={2} fill="#404040" stroke={line} strokeWidth={2} />
        <text x={142} y={11} textAnchor="middle" dominantBaseline="central" fontSize={10} fontWeight="bold" fontFamily="sans-serif" fill="#000000" className="select-none">
          {formatBits(bits, radixOf(comp))}
        </text>
      </g>
    </g>
  );
}
