// UART body: pin names, the setting, the frame on each line (start bit, 8 data bits, stop bit, the bit on the line
// now marked) and how full each FIFO is.
import type { ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import type { DrawContext } from '../registry';
import { uartFrameBits, uartOutputs } from './core';
import { UART_HEIGHT, UART_PINS, UART_PIN_LABELS, UART_WIDTH, getUartConfig, uartRunOf } from './model';
import { t } from './text';

const BOX = 9;
const FRAME_X = 45;

/** 10 boxes of a frame: the bits, the box `now` filled; bits after `known` are left blank */
function frame(y: number, bits: (0 | 1)[], now: number, known: number, stroke: string, fill: string): ReactNode {
  return bits.map((b, i) => {
    const x = FRAME_X + i * BOX;
    const on = i === now;
    return (
      <g key={i}>
        <rect x={x} y={y} width={BOX} height={BOX + 2} fill={on ? fill : 'none'} stroke={stroke} strokeWidth={0.8} />
        {i < known && (
          <text x={x + BOX / 2} y={y + 8.5} textAnchor="middle" fill={on ? '#ffffff' : stroke} style={{ fontSize: 8, fontFamily: 'monospace' }} className="select-none">
            {b}
          </text>
        )}
      </g>
    );
  });
}

export function drawUart(comp: CircuitComponentInstance, { cadTheme, isSelected }: DrawContext): ReactNode {
  const stroke = cadTheme === 'dark' ? '#94a3b8' : '#1e293b';
  const muted = cadTheme === 'dark' ? '#64748b' : '#64748b';
  const cfg = getUartConfig(comp);
  const run = uartRunOf(comp);
  const out = uartOutputs(run, cfg);
  const W = UART_WIDTH;
  const H = UART_HEIGHT;
  const label = (key: string, anchor: 'start' | 'end' | 'middle') => {
    const p = UART_PINS[key];
    const x = anchor === 'start' ? p.x + 5 : anchor === 'end' ? p.x - 5 : p.x;
    const y = anchor === 'middle' ? p.y - 11 : p.y + 3;
    return (
      <text key={key} x={x} y={y} textAnchor={anchor} fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        {UART_PIN_LABELS[key]}
      </text>
    );
  };
  // TX: the frame of the byte on the line; RX: the bits read so far
  const txBits = uartFrameBits(run.txByte);
  const rxKnown = run.rxSt === 0 ? 0 : run.rxSt === 1 ? 0 : run.rxSt === 2 ? 1 + run.rxBit : 9;
  const rxBits = uartFrameBits(run.rxByte);
  const bar = (y: number, used: number, name: string) => (
    <g>
      <text x={FRAME_X} y={y} fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        {name} {used}/{cfg.depth}
      </text>
      <rect x={FRAME_X} y={y + 3} width={BOX * 10} height={5} fill="none" stroke={muted} strokeWidth={0.8} />
      <rect x={FRAME_X} y={y + 3} width={(BOX * 10 * Math.min(used, cfg.depth)) / cfg.depth} height={5} fill="#3b82f6" />
    </g>
  );
  const flag = (x: number, on: boolean, text: string, color: string) => (
    <g>
      <circle cx={x} cy={196} r={3.5} fill={on ? color : 'none'} stroke={on ? color : muted} strokeWidth={1} />
      <text x={x + 6} y={199} fill={stroke} style={{ fontSize: 7.5, fontFamily: 'sans-serif' }} className="select-none">
        {text}
      </text>
    </g>
  );
  return (
    <g>
      <rect x={0} y={0} width={W} height={H} rx={8} fill={cadTheme === 'dark' ? '#0f172a' : '#ffffff'} stroke={isSelected ? '#3b82f6' : stroke} strokeWidth={isSelected ? 3 : 2.5} />
      <text x={W / 2 + 10} y={20} textAnchor="middle" fill={stroke} style={{ fontSize: 13, fontFamily: 'sans-serif', fontWeight: 'bold' }} className="select-none">
        UART
      </text>
      <text x={W / 2 + 10} y={32} textAnchor="middle" fill={muted} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        {t('body.setting', { div: cfg.div })}
      </text>
      <text x={FRAME_X} y={50} fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        TX {run.txBit >= 0 ? `0x${run.txByte.toString(16).padStart(2, '0')}` : ''}
      </text>
      {frame(53, txBits, run.txBit, run.txBit >= 0 ? 10 : 0, stroke, '#16a34a')}
      <text x={FRAME_X} y={80} fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        RX
      </text>
      {frame(83, rxBits, run.rxSt === 0 ? -1 : rxKnown, rxKnown, stroke, '#d97706')}
      {bar(112, run.txq.length, 'TX FIFO')}
      {bar(136, run.rxq.length, 'RX FIFO')}
      <text x={FRAME_X} y={168} fill={stroke} style={{ fontSize: 8, fontFamily: 'monospace' }} className="select-none">
        {t('body.totals', { tx: run.txTotal, rx: run.rxTotal })}
      </text>
      {flag(FRAME_X + 2, out.ovr, 'OVR', '#dc2626')}
      {flag(FRAME_X + 44, out.ferr, 'FERR', '#dc2626')}
      {['din', 'wr', 'rd', 'dout', 'rxav', 'txrdy', 'txbusy', 'ovr', 'ferr'].map((k) => label(k, 'start'))}
      {['tx', 'rx', 'smp'].map((k) => label(k, 'end'))}
      {['clk', 'rst'].map((k) => label(k, 'middle'))}
      <path d={`M${UART_PINS.clk.x - 6} ${H}L${UART_PINS.clk.x} ${H - 8}L${UART_PINS.clk.x + 6} ${H}`} fill="none" stroke={stroke} strokeWidth={1.5} />
      <title>{`${t('body.title', { div: cfg.div, depth: cfg.depth, tx: run.txTotal, rx: run.rxTotal })}\n${t('body.pins')}`}</title>
    </g>
  );
}
