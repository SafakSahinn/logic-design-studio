// Terminal body: a monitor frame around the screen (ScreenSvg), the pin names, and a ring while it takes the keys.
// A press on the screen focuses it (src/terminal/focus.ts): typing then goes to the part until Esc or a click
// elsewhere. The body is a component of its own so focus and the cursor's blinking redraw only it.
import { useSyncExternalStore, type ReactNode } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { TERMINAL_SCREEN_ATTR, focusTerminal, focusedTerminal, onTerminalFocus } from '../../terminal/focus';
import { ScreenSvg } from '../../terminal/ScreenSvg';
import {
  TERM_CELL_H,
  TERM_CELL_W,
  TERM_PIN_LABELS,
  TERM_SCREEN_X,
  TERM_SCREEN_Y,
  TERM_THEMES,
  getTermConfig,
  termGeometry,
  termPinKey,
  termScreenOf,
} from './model';
import { t } from './text';

const serverFocus = () => null;

export function TermBody({ comp, dark, selected }: { comp: CircuitComponentInstance; dark: boolean; selected: boolean }) {
  const focused = useSyncExternalStore(onTerminalFocus, focusedTerminal, serverFocus) === comp.id;
  const stroke = dark ? '#94a3b8' : '#1e293b';
  const cfg = getTermConfig(comp);
  const { width: W, height: H, pins } = termGeometry(cfg);
  const theme = TERM_THEMES[cfg.theme];
  const screen = termScreenOf(comp);
  const SW = screen.cols * TERM_CELL_W;
  const SH = screen.rows * TERM_CELL_H;
  const label = (key: string): ReactNode => {
    const p = pins[key];
    const bottom = p.y === H;
    return (
      <text
        key={key}
        x={bottom ? p.x : p.x + 5}
        y={bottom ? p.y - 11 : p.y + 3}
        textAnchor={bottom ? 'middle' : 'start'}
        fill={stroke}
        style={{ fontSize: 8, fontFamily: 'sans-serif' }}
        className="select-none"
      >
        {TERM_PIN_LABELS[key]}
      </text>
    );
  };
  const keys = [...comp.inputs, ...comp.outputs].map((p) => termPinKey(comp, p)).filter((k) => pins[k]);
  const hint = focused ? t('body.typing') : t('body.clickToType');
  return (
    <g>
      <rect x={0} y={0} width={W} height={H} rx={10} fill={dark ? '#1e293b' : '#e2e8f0'} stroke={selected ? '#3b82f6' : stroke} strokeWidth={selected ? 3 : 2.5} />
      <g
        {...{ [TERMINAL_SCREEN_ATTR]: comp.id }}
        onMouseDown={(e) => {
          if (e.button === 0) focusTerminal(comp.id, cfg.enter);
        }}
        style={{ cursor: 'text' }}
      >
        <rect x={TERM_SCREEN_X - 4} y={TERM_SCREEN_Y - 4} width={SW + 8} height={SH + 8} rx={4} fill={theme.bg} stroke={focused ? '#3b82f6' : stroke} strokeWidth={focused ? 2.5 : 1.5} />
        <ScreenSvg screen={screen} x={TERM_SCREEN_X} y={TERM_SCREEN_Y} cellW={TERM_CELL_W} cellH={TERM_CELL_H} fg={theme.fg} bg={theme.bg} blink={focused} />
      </g>
      <text x={TERM_SCREEN_X + SW} y={TERM_SCREEN_Y + SH + 16} textAnchor="end" fill={focused ? '#3b82f6' : stroke} style={{ fontSize: 8, fontFamily: 'sans-serif' }} className="select-none">
        {hint}
      </text>
      <text x={TERM_SCREEN_X} y={TERM_SCREEN_Y + SH + 16} fill={stroke} style={{ fontSize: 8, fontFamily: 'sans-serif', fontWeight: 'bold' }} className="select-none">
        {cfg.mode === 'serial' ? t('body.serial', { div: cfg.div }) : t('body.parallel')}
      </text>
      {keys.map(label)}
      <path d={`M${pins.clk.x - 6} ${H}L${pins.clk.x} ${H - 8}L${pins.clk.x + 6} ${H}`} fill="none" stroke={stroke} strokeWidth={1.5} />
      <title>{`${t('body.title', { cols: cfg.cols, rows: cfg.rows, row: screen.cy + 1, col: screen.cx + 1 })}\n${t(cfg.mode === 'serial' ? 'body.pinsSerial' : 'body.pinsParallel')}`}</title>
    </g>
  );
}
