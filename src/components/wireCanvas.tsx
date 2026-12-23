// Wire strokes on a <canvas> (the wire layer): the oscillation halo, the glow and the visible stroke of every wire and
// the junction dots are drawn into one canvas under the parts, so a running clock that flips wires between 0 and 1
// no longer restyles, re-records and repaints hundreds of SVG paths a frame. Hit testing, hover, selection handles,
// labels and tooltips stay SVG (CircuitSimulator.tsx keeps an invisible hit path per wire). The picture export draws
// the same looks as SVG paths (wireLook is shared by both).
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { junctionLook, type JunctionDot, type WireLook, type WireStroke } from './wireLook';

/** The SVG paths of a wire's look (the picture export, where the wire layer is not drawn) */
export function WireLookPaths({ d, look }: { d: string; look: WireLook }): ReactNode {
  const path = (s: WireStroke) => (
    <path
      d={d}
      fill="none"
      pointerEvents="none"
      stroke={s.color}
      strokeWidth={s.width}
      opacity={s.opacity}
      strokeDasharray={s.dash ? s.dash.join(',') : undefined}
      strokeLinecap="round"
    />
  );
  return (
    <>
      {look.halo && path(look.halo)}
      {look.glow && path(look.glow)}
      {path(look.stroke)}
    </>
  );
}

/** One wire to draw: its SVG path data and look */
export interface WireToDraw {
  d: string;
  look: WireLook;
}

export interface WireCanvasProps {
  wires: readonly WireToDraw[];
  junctions: readonly JunctionDot[];
  dark: boolean;
  pan: { x: number; y: number };
  zoom: number;
}

/** Size of the <svg> the layer sits in, in CSS pixels */
const svgSize = (el: Element | null): { w: number; h: number } => {
  const svg = el?.closest('svg');
  return { w: svg?.clientWidth ?? 0, h: svg?.clientHeight ?? 0 };
};

/**
 * The wire layer: a <foreignObject> over the visible part of the canvas (it sits in the pan / zoom group, so it is
 * placed at the view's corner in canvas units) holding a <canvas> of the view's device pixels, drawn with the same
 * pan / zoom transform. It takes no pointer events: the SVG hit paths and parts under the pointer get them.
 */
export function WireCanvas({ wires, junctions, dark, pan, zoom }: WireCanvasProps): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  // Path2D of each path string, parsed once (wire paths change only when a wire moves)
  const paths = useRef(new Map<string, Path2D>());
  const frames = useRef(0);
  useLayoutEffect(() => {
    const svg = ref.current?.closest('svg');
    if (!svg) return;
    const update = () => {
      const s = svgSize(ref.current);
      setSize((old) => (old.w === s.w && old.h === s.h ? old : s));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(svg);
    return () => ro.disconnect();
  }, []);
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const pw = Math.max(1, Math.round(size.w * dpr));
  const ph = Math.max(1, Math.round(size.h * dpr));
  useLayoutEffect(() => {
    const cv = ref.current;
    const g = cv?.getContext('2d', { willReadFrequently: true });
    if (!cv || !g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, cv.width, cv.height);
    g.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * pan.x, dpr * pan.y);
    g.lineCap = 'round';
    g.lineJoin = 'miter';
    const cache = paths.current;
    const used = new Set<string>();
    const stroke = (p: Path2D, s: WireStroke) => {
      g.strokeStyle = s.color;
      g.lineWidth = s.width;
      g.globalAlpha = s.opacity ?? 1;
      g.setLineDash(s.dash ?? []);
      g.stroke(p);
    };
    for (const w of wires) {
      let p = cache.get(w.d);
      if (!p) {
        p = new Path2D(w.d);
        cache.set(w.d, p);
      }
      used.add(w.d);
      if (w.look.halo) stroke(p, w.look.halo);
      if (w.look.glow) stroke(p, w.look.glow);
      stroke(p, w.look.stroke);
    }
    g.globalAlpha = 1;
    g.setLineDash([]);
    g.lineWidth = 1.5;
    for (const j of junctions) {
      const look = junctionLook(j, dark);
      g.beginPath();
      g.arc(j.x, j.y, look.r, 0, 2 * Math.PI);
      g.fillStyle = look.fill;
      g.fill();
      g.strokeStyle = look.ring;
      g.stroke();
    }
    if (cache.size > 2 * used.size + 64) for (const d of cache.keys()) if (!used.has(d)) cache.delete(d);
    // Pictures drawn (data-drawn): tests count the screen's updates a second by DOM changes
    cv.dataset.drawn = String(++frames.current);
  });
  return (
    <foreignObject
      x={-pan.x / zoom}
      y={-pan.y / zoom}
      width={size.w / zoom}
      height={size.h / zoom}
      pointerEvents="none"
      data-export-skip=""
      data-wire-canvas=""
    >
      <canvas ref={ref} width={pw} height={ph} style={{ display: 'block', width: '100%', height: '100%', pointerEvents: 'none' }} />
    </foreignObject>
  );
}
