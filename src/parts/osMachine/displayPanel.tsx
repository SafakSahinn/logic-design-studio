// The OS machine window's display panel (profile V, Doom step 1; docs/design/os-display-keyboard.md): the machine's
// 320 × 200 display on a canvas, and its keyboard. The canvas keeps the display's own resolution as its backing store
// and is scaled by CSS at an integer factor (pixelated, so every machine pixel stays a sharp square): the largest that
// fits the column above a short terminal, 2× until the column is measured. A requestAnimationFrame loop redraws only
// when the display's version changed (one putImageData from display.render into a buffer kept for the panel's life),
// so a machine that draws nothing costs one comparison a frame. The display is read from the runtime each frame: a
// change of the part's attributes builds a new machine with a new display.
//
// The keyboard: while the canvas has the focus, key-down and key-up go to the machine's keyboard as USB HID usages
// (keyInto; keys without a usage and the browser's auto-repeat key-downs are left out, as a real keyboard sends one
// down and one up). They do not scroll the window or reach the canvas editor. Every key still held when the canvas
// loses the focus (or the panel closes) gets its key-up, so the program never sees a key stuck down.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { OS_DISPLAY_HEIGHT, OS_DISPLAY_WIDTH, hidUsageOf } from '../../soc/osMachine';
import { keyInto, type MachineRuntime } from './runtime';
import { t } from './text';

/** The column height kept for the terminal and the hint line below the display when choosing the scale */
const RESERVE_PX = 120;
const MAX_SCALE = 4;
const DEFAULT_SCALE = 2;

export function DisplayPanel({ rt, dark }: { rt: MachineRuntime; dark: boolean }): ReactNode {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const rtRef = useRef(rt);
  useLayoutEffect(() => {
    rtRef.current = rt;
  }, [rt]);
  const held = useRef(new Set<number>());
  const [scale, setScale] = useState(DEFAULT_SCALE);
  const [focused, setFocused] = useState(false);

  // the redraw loop
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const buf = new Uint8ClampedArray(OS_DISPLAY_WIDTH * OS_DISPLAY_HEIGHT * 4);
    const image = new ImageData(buf, OS_DISPLAY_WIDTH, OS_DISPLAY_HEIGHT);
    let shown: unknown = null;
    let shownVersion = -1;
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const d = rtRef.current.machine.display;
      if (!d || (d === shown && d.version === shownVersion)) return;
      shown = d;
      shownVersion = d.version;
      d.render(buf);
      ctx.putImageData(image, 0, 0);
      // (the PRESENT count the canvas shows: a test reads the frame rate from it)
      canvas.dataset.presents = String(d.presents);
    };
    draw();
    return () => cancelAnimationFrame(frame);
  }, []);

  // the integer scale that fits the column (its width, and its height less the terminal's share)
  useLayoutEffect(() => {
    const column = rootRef.current?.parentElement;
    if (!column || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      const w = column.clientWidth;
      const h = column.clientHeight - RESERVE_PX;
      if (w <= 0) return;
      setScale(Math.max(1, Math.min(MAX_SCALE, Math.floor(w / OS_DISPLAY_WIDTH), Math.floor(h / OS_DISPLAY_HEIGHT))));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(column);
    return () => ro.disconnect();
  }, []);

  const releaseAll = () => {
    for (const usage of held.current) keyInto(rtRef.current, usage, false);
    held.current.clear();
  };
  // (the panel closed while a key is held)
  useEffect(() => releaseAll, []);

  const key = (e: React.KeyboardEvent, down: boolean) => {
    e.stopPropagation();
    const usage = hidUsageOf(e.code);
    if (usage === 0) return;
    e.preventDefault();
    if (down) {
      if (e.repeat || held.current.has(usage)) return;
      held.current.add(usage);
    } else if (!held.current.delete(usage)) return;
    keyInto(rtRef.current, usage, down);
  };

  const sub = dark ? 'text-slate-400' : 'text-slate-500';
  const ring = focused ? 'ring-2 ring-blue-500' : dark ? 'ring-1 ring-slate-700' : 'ring-1 ring-slate-300';
  return (
    <div ref={rootRef} data-os-machine="display" className="shrink-0 flex flex-col items-start gap-1">
      <canvas
        ref={canvasRef}
        data-os-machine="display-canvas"
        width={OS_DISPLAY_WIDTH}
        height={OS_DISPLAY_HEIGHT}
        tabIndex={0}
        title={t('display.tip')}
        className={`rounded-md bg-black outline-none cursor-pointer ring-offset-1 ${ring} ${dark ? 'ring-offset-slate-900' : 'ring-offset-white'}`}
        style={{ width: OS_DISPLAY_WIDTH * scale, height: OS_DISPLAY_HEIGHT * scale, imageRendering: 'pixelated' }}
        onPointerDown={(e) => e.currentTarget.focus()}
        onKeyDown={(e) => key(e, true)}
        onKeyUp={(e) => key(e, false)}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          releaseAll();
        }}
      />
      <span data-os-machine="display-hint" className={`text-[11px] ${focused ? 'text-blue-500' : sub}`}>
        {t(focused ? 'display.hintFocused' : 'display.hint')} · {scale}×
      </span>
    </div>
  );
}
