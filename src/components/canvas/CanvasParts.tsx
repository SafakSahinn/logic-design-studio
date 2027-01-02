import type { ReactNode, RefObject } from 'react';
import type { CircuitComponentInstance } from '../../types/circuit';
import { hideDrawing, partOffView, type CanvasView } from '../partCulling';
import type { PartDrawCache, PinDrawCache } from './canvasTypes';

// The parts: each part's kept drawing while the part and what else it shows stay the same (hidden off view), then
// the kept drawings of parts and pins that are gone are dropped
export function PartLayer({ components, selectedCompIds, wiresAsSvg, partView, partDrawKeyOf, partDrawCacheRef, pinDrawCacheRef, renderPart }: {
  components: CircuitComponentInstance[];
  selectedCompIds: string[];
  wiresAsSvg: boolean;
  partView: CanvasView;
  partDrawKeyOf: (comp: CircuitComponentInstance, isSelected: boolean) => string | null;
  partDrawCacheRef: RefObject<PartDrawCache>;
  pinDrawCacheRef: RefObject<PinDrawCache>;
  renderPart: (comp: CircuitComponentInstance, isSelected: boolean) => ReactNode;
}) {
  return (
    <>
      {components.map((comp) => {
        const isSelected = selectedCompIds.includes(comp.id);
        // A part's drawing is kept while the part object and what else it shows stay the same: a running clock
        // hands React the unchanged parts as they were, and drawing every part each frame cost most of the frame
        const drawKey = partDrawKeyOf(comp, isSelected);
        const kept = drawKey === null ? undefined : partDrawCacheRef.current.get(comp.id);
        if (kept && kept.key === drawKey) {
          // Off view the part keeps its last drawing, hidden (partCulling.ts): where the part is and where that
          // drawing sits (a part moved, or one of another sheet with the same id) are both off view; the
          // picture export draws everything
          if (!wiresAsSvg && partOffView(comp, partView) && partOffView(kept.comp, partView))
            return (kept.hidden ??= hideDrawing(kept.el));
          if (kept.comp === comp) return kept.el;
        }
        const el = renderPart(comp, isSelected);
        if (drawKey !== null) partDrawCacheRef.current.set(comp.id, { comp, key: drawKey, el });
        return el;
      })}
      {(() => {
        const cache = partDrawCacheRef.current;
        if (cache.size > components.length) {
          const ids = new Set(components.map((c) => c.id));
          for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
        }
        const pins = pinDrawCacheRef.current;
        if (pins.size > 64) {
          let count = 0;
          for (const c of components) count += c.inputs.length + c.outputs.length;
          if (pins.size > 2 * count + 64) {
            const ids = new Set<string>();
            for (const c of components) for (const p of [...c.inputs, ...c.outputs]) ids.add(`${c.id}\u0000${p.id}`);
            for (const id of pins.keys()) if (!ids.has(id)) pins.delete(id);
          }
        }
        return null;
      })()}
    </>
  );
}
