// Parts out of view keep their last drawing (the canvas part list in CircuitSimulator.tsx).
//
// A running clock changes many parts each batch; most of a large circuit (a processor next to the game screen it
// drives) is outside the visible canvas, and re-drawing those parts cost React's render and commit plus the browser's
// style and paint work for nothing. A part off view therefore keeps the drawing it had, hidden (display="none": the
// browser paints the whole canvas SVG on each change, off-view parts included, and a hidden part costs it nothing);
// it is drawn anew as soon as a render finds it in view (a pan, a zoom or a larger canvas: the canvas size is state,
// so a resize renders).

import { cloneElement, isValidElement, useCallback, useRef, useState, type ReactNode } from 'react';
import { getComponentSize } from '../utils/componentModel';
import type { CircuitComponentInstance } from '../types/circuit';

/** Room around the visible canvas, in screen pixels and in canvas units (labels, pin stubs, badges past a part's box) */
const MARGIN_PX = 64;
const MARGIN_UNITS = 80;

export interface CanvasView {
  panX: number;
  panY: number;
  zoom: number;
  /** The canvas element's size in screen pixels; 0 while unknown (then every part counts as in view) */
  width: number;
  height: number;
}

/** True when the box (canvas units) lies entirely outside the visible canvas and its margin */
export function boxOffView(x: number, y: number, w: number, h: number, v: CanvasView): boolean {
  if (v.width <= 0 || v.height <= 0 || !(v.zoom > 0)) return false;
  const m = MARGIN_PX + MARGIN_UNITS * v.zoom;
  const left = x * v.zoom + v.panX;
  const top = y * v.zoom + v.panY;
  return left + w * v.zoom < -m || top + h * v.zoom < -m || left > v.width + m || top > v.height + m;
}

/** True when the part (its body; turned about its middle, so a turned part counts as the square around it) is off view */
export function partOffView(comp: CircuitComponentInstance, v: CanvasView): boolean {
  const { width, height } = getComponentSize(comp);
  if (!comp.rotation) return boxOffView(comp.x, comp.y, width, height, v);
  const side = Math.max(width, height);
  return boxOffView(comp.x + (width - side) / 2, comp.y + (height - side) / 2, side, side, v);
}

/** A part's drawing (its outer <g>) hidden; its inner elements are the same, so React leaves them alone */
export function hideDrawing(el: ReactNode): ReactNode {
  return isValidElement<{ display?: string }>(el) ? cloneElement(el, { display: 'none' }) : el;
}

/**
 * An element's client size, kept up to date by a ResizeObserver: hand `observe` the element (a callback ref, or a
 * call from one) and read `size`
 */
export function useElementSize(): { size: { width: number; height: number }; observe: (el: HTMLElement | null) => void } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const watched = useRef<{ el: HTMLElement | null; ro: ResizeObserver | null }>({ el: null, ro: null });
  const observe = useCallback((el: HTMLElement | null) => {
    const w = watched.current;
    if (el === w.el) return;
    w.ro?.disconnect();
    w.el = el;
    w.ro = null;
    if (!el) return;
    const update = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
    };
    update();
    w.ro = new ResizeObserver(update);
    w.ro.observe(el);
  }, []);
  return { size, observe };
}
