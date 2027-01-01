// The OS machine's body (drawn by draw.tsx): a title bar (the part's name, its profile and memories), the status line (running at how
// many MIPS, asleep, paused, ended, or why it stopped) and a small copy of the console's screen. The body is a
// component of its own that follows the machine (subscribeMachines), so the canvas does not draw the circuit again
// while the machine runs. Below the screen, the names of the pins on the bottom edge. A part with a built-in program
// (a preset's) makes its machine as soon as it is shown, so the program loads (and starts, if the part says so).
import { useEffect, useReducer, useSyncExternalStore, type ReactNode } from 'react';
import { ScreenSvg } from '../../terminal/ScreenSvg';
import type { CircuitComponentInstance } from '../../types/circuit';
import { requestSimulation, type DrawContext } from '../registry';
import { fit } from '../shared/cpu/palette';
import { BODY_HEIGHT, BODY_WIDTH, CELL_H, CELL_W, GPIO_IN_X, GPIO_OUT_X, IRQ_DX, IRQ_PINS, IRQ_X0, SCREEN_X, SCREEN_Y, machineName, machineState, sizeText } from './model';
import { machineRuntime, machinesVersion, peekMachine, subscribeMachines } from './runtime';
import { statusLine, t } from './text';

const REFRESH_MS = 500;

export function OsMachineBody({ comp, ctx }: { comp: CircuitComponentInstance; ctx: DrawContext }): ReactNode {
  useSyncExternalStore(subscribeMachines, machinesVersion, machinesVersion);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const rt = peekMachine(comp.id);
  const running = rt?.runner.status === 'running';
  const builtIn = !rt && (machineState(comp).elf !== undefined || machineState(comp).builtIn !== undefined);
  useEffect(() => {
    if (!builtIn) return;
    machineRuntime(comp);
    requestSimulation();
  }, [builtIn, comp]);
  // the speed in the status line while it runs
  useEffect(() => {
    if (!running) return;
    const id = setInterval(tick, REFRESH_MS);
    return () => clearInterval(id);
  }, [running]);
  const dark = ctx.cadTheme === 'dark';
  const s = machineState(comp);
  const status = statusLine(rt);
  const ink = dark ? '#e2e8f0' : '#0f172a';
  const head = dark ? '#1e3a8a' : '#1d4ed8';
  const statusInk = status.error ? '#dc2626' : running ? (dark ? '#4ade80' : '#15803d') : ink;
  return (
    <g filter="url(#gateShadow)">
      <rect x={0} y={0} width={BODY_WIDTH} height={BODY_HEIGHT} rx={4} fill={ctx.fillColor} stroke={ctx.strokeColor} strokeWidth={ctx.strokeWidth} />
      <rect x={1} y={1} width={BODY_WIDTH - 2} height={20} rx={3} fill={head} />
      <text x={8} y={15} fill="#fde047" className="text-[11px] font-mono font-bold select-none">
        {fit(machineName(comp), 34)}
      </text>
      <text x={BODY_WIDTH - 8} y={15} textAnchor="end" fill="#e0e7ff" className="text-[9px] font-mono select-none">
        {t(s.profile === 'V' ? 'body.mapNoRom' : 'body.map', { profile: s.profile, rom: sizeText(s.romBytes), ram: sizeText(s.ramBytes) })}
      </text>
      <text x={SCREEN_X} y={40} fill={statusInk} className="text-[10px] font-mono select-none" data-os-machine-body="status">
        {fit(status.text, 80)}
      </text>
      {rt ? (
        <ScreenSvg screen={rt.screen} x={SCREEN_X} y={SCREEN_Y} cellW={CELL_W} cellH={CELL_H} fg="#d1fae5" bg="#0b1220" blink={false} />
      ) : (
        <g>
          <rect x={SCREEN_X} y={SCREEN_Y} width={80 * CELL_W} height={24 * CELL_H} fill="#0b1220" />
          <text x={BODY_WIDTH / 2} y={SCREEN_Y + 12 * CELL_H} textAnchor="middle" fill="#94a3b8" className="text-[10px] font-mono select-none">
            {t('body.hint')}
          </text>
        </g>
      )}
      <PinNames ink={ink} />
    </g>
  );
}

/** The pins' names, above them on the bottom edge */
function PinNames({ ink }: { ink: string }): ReactNode {
  const y = BODY_HEIGHT - 6;
  const cls = 'text-[8px] font-mono select-none';
  return (
    <g fill={ink} opacity={0.8}>
      <text x={IRQ_X0 + (IRQ_DX * (IRQ_PINS - 1)) / 2} y={BODY_HEIGHT - 20} textAnchor="middle" className={cls}>
        {t('body.pinIrq')}
      </text>
      {Array.from({ length: IRQ_PINS }, (_, i) => (
        <text key={i} x={IRQ_X0 + IRQ_DX * i} y={y} textAnchor="middle" className={cls}>
          {i}
        </text>
      ))}
      <text x={GPIO_IN_X} y={y} textAnchor="middle" className={cls}>
        {t('body.pinGpioIn')}
      </text>
      <text x={GPIO_OUT_X} y={y} textAnchor="middle" className={cls}>
        {t('body.pinGpioOut')}
      </text>
    </g>
  );
}
