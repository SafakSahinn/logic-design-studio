// Body of a TTL chip (Aşama 4, moved from the canvas in Aşama 7e-11c): a DIP package with a dark body, pin legs on the
// top and bottom edges and the notch on the left (pin 1 bottom-left); pin numbers inside, or the pin functions with
// "internal structure" on. The pin tooltips come from text.ts (Aşama 7f-1a).
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { formatMonoWidth, monoWidthNanos, ttlHeight, ttlPinPoint, ttlPorts, ttlRcOf, type TtlChip } from './chips';
import { t } from './text';

export function drawTtlBody(
  ttlChip: TtlChip,
  comp: CircuitComponentInstance,
  { cadTheme, isSelected, strokeColor }: { cadTheme: 'light' | 'dark'; isSelected: boolean; strokeColor: string },
): ReactNode {
  const W = ttlChip.pins * 10;
  const H = ttlHeight(ttlChip);
  const LEG = 7;
  const internal = !!comp.state.ttlInternal;
  const ttlPortList = ttlPorts(ttlChip, false);
  const names = new Map(ttlPortList.map((pt) => [pt.pin, pt.name]));
  const labels = new Map(ttlPortList.map((pt, i) => [pt.pin, ttlChip.labels?.[i] ?? pt.name]));
  const bodyFill = internal ? (cadTheme === 'dark' ? '#e2e8f0' : '#f8fafc') : '#3f3f46';
  const textFill = internal ? '#0f172a' : '#e4e4e7';
  const legs: ReactNode[] = [];
  for (let n = 1; n <= ttlChip.pins; n++) {
    const at = ttlPinPoint(ttlChip, n);
    const top = at.y === 0;
    const nc = ttlChip.unused?.includes(n);
    const power = n === ttlChip.vcc ? 'Vcc' : n === ttlChip.gnd ? 'GND' : undefined;
    const text = power ?? (internal ? (nc ? ttlChip.ncLabels?.[n] ?? 'NC' : labels.get(n) ?? String(n)) : String(n));
    legs.push(
      <g key={n}>
        <rect x={at.x - 5} y={top ? 0 : H - LEG} width={10} height={LEG} fill={nc ? '#a1a1aa' : '#d4d4d8'} stroke="#18181b" strokeWidth={0.8} />
        <text
          x={at.x}
          y={top ? LEG + 9 : H - LEG - 4}
          textAnchor="middle"
          fill={power ? (internal ? '#b91c1c' : '#fca5a5') : textFill}
          className="text-[7px] font-mono font-bold select-none"
        >
          {text}
        </text>
        <title>
          {power
            ? t('pin.power', { n, power })
            : nc
              ? ttlChip.ncLabels?.[n]
                ? t('pin.timing', { n, label: ttlChip.ncLabels[n] })
                : t('pin.unused', { n })
              : t('pin.signal', { n, name: names.get(n) ?? '' })}
        </title>
      </g>
    );
  }
  return (
    <g filter="url(#gateShadow)">
      <rect x={0} y={LEG} width={W} height={H - 2 * LEG} rx={5} fill={bodyFill} stroke={isSelected ? strokeColor : '#18181b'} strokeWidth={isSelected ? 2 : 1.2} />
      <path d={`M 0 ${H / 2 - 7} A 7 7 0 0 1 0 ${H / 2 + 7}`} fill={internal ? '#94a3b8' : '#18181b'} />
      {legs}
      <text x={W / 2} y={H / 2 + (ttlChip.expire ? 1 : 5)} textAnchor="middle" fill={textFill} className={`${internal ? 'text-[11px]' : 'text-[14px]'} font-mono font-black select-none`}>
        {ttlChip.id}
      </text>
      {ttlChip.expire && (() => {
        // 74123: each half's pulse width under the number (evolution drawTiming), green while the pulse runs
        const rc = ttlRcOf(comp.state);
        return [0, 1].map((h) => (
          <text
            key={`tw${h}`}
            x={W * (h ? 0.7 : 0.3)}
            y={H / 2 + 10}
            textAnchor="middle"
            fill={comp.state.ttlSeq?.v[h] === 1 ? '#16a34a' : textFill}
            className="text-[7px] font-mono font-bold select-none"
          >
            {formatMonoWidth(monoWidthNanos(rc.rext[h], rc.cext[h]))}
          </text>
        ));
      })()}
      {ttlChip.openCollector && (
        <text x={W - 6} y={H / 2 + 4} textAnchor="end" className="text-[7px] font-mono font-black fill-amber-500 select-none">
          OC
        </text>
      )}
    </g>
  );
}
