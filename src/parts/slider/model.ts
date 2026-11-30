// Slider model (Logisim-evolution std/io/extra Slider, SliderValue): the knob's place on the 255-pixel track gives an
// 8-bit number, of which the slider outputs the top `width` bits. Moved out of circuitEngine in Aşama 7e-3c.
import type { CircuitComponentInstance, CircuitPin } from '../../types/circuit';

export const SLIDER_MAX_BITS = 8;
/** Last knob position: the track is 255 pixels long, one pixel a step of the full 8-bit value */
export const SLIDER_MAX_POS = (1 << SLIDER_MAX_BITS) - 1;

export interface SliderConfig {
  width: number;
  rtl: boolean;
}

export function getSliderConfig(comp: CircuitComponentInstance): SliderConfig {
  return { width: comp.outputs[0]?.width ?? 1, rtl: comp.state.sliderRtl === true };
}

/** Knob position in pixels from the left end of the track (evolution draws a new slider at the value-0 end) */
export function sliderPosition(comp: CircuitComponentInstance): number {
  return comp.state.sliderPos ?? (comp.state.sliderRtl ? SLIDER_MAX_POS : 0);
}

/**
 * SliderValue.getCurrentValue: the position read from the direction's start, as an 8-bit number cut to the width
 * by dropping its low bits. A slider never moved gives 0 whatever its direction (evolution has no data yet)
 */
export function sliderValue(comp: CircuitComponentInstance): number {
  if (comp.state.sliderPos === undefined) return 0;
  const { width, rtl } = getSliderConfig(comp);
  const pos = sliderPosition(comp);
  return (rtl ? SLIDER_MAX_POS - pos : pos) >> (SLIDER_MAX_BITS - width);
}

/** A slider turned by 90 / 180 degrees is drawn turned once more by 180, so its value grows to the right / upwards */
export const sliderFlipped = (comp: CircuitComponentInstance): boolean => {
  const rot = comp.rotation || 0;
  return rot === 90 || rot === 180;
};

/**
 * Knob position under a canvas point: the point taken back into the unturned drawing (the body 5 from the box's
 * left, the track starting 10 further), as evolution's Poker.mouseDragged measures it from the body's left edge
 */
export function sliderPositionAt(comp: CircuitComponentInstance, x: number, y: number): { pos: number; along: number; across: number } {
  const turn = ((comp.rotation || 0) + (sliderFlipped(comp) ? 180 : 0)) % 360;
  const cx = comp.x + 140;
  const cy = comp.y + 20;
  const dx = x - cx;
  const dy = y - cy;
  // undo a clockwise turn by `turn` degrees
  const [ux, uy] = turn === 90 ? [dy, -dx] : turn === 180 ? [-dx, -dy] : turn === 270 ? [-dy, dx] : [dx, dy];
  const along = ux + 140;
  const across = uy + 20;
  return { pos: along - 15, along, across };
}

/** The knob moved to a position (SliderValue.setSliderPosition: clamped to the track) */
export function setSliderPosition(comp: CircuitComponentInstance, pos: number): CircuitComponentInstance {
  const p = Math.max(0, Math.min(SLIDER_MAX_POS, Math.round(pos)));
  return comp.state.sliderPos === p ? comp : { ...comp, state: { ...comp.state, sliderPos: p } };
}

// A pin with a new width (no stale bits); width 1 is stored as no width
const pinWithWidth = (p: CircuitPin, w: number): CircuitPin => {
  const { bits: _bits, width: _width, ...rest } = p;
  return w > 1 ? { ...rest, width: w } : rest;
};

/**
 * New width (1-8) / direction of a slider. A new direction mirrors a moved knob, so the value stays
 * (SliderValue.setDirection); a knob never moved stays at the new direction's start. The output pin keeps its place
 * (a missing one is made at the part's origin: place the pins again then).
 */
export function configureSlider(comp: CircuitComponentInstance, patch: { width?: number; rtl?: boolean }): CircuitComponentInstance {
  const cur = getSliderConfig(comp);
  const w = Math.max(1, Math.min(SLIDER_MAX_BITS, Math.round(patch.width ?? cur.width)));
  const rtl = patch.rtl ?? cur.rtl;
  const state = { ...comp.state };
  if (rtl !== cur.rtl && state.sliderPos !== undefined) state.sliderPos = SLIDER_MAX_POS - state.sliderPos;
  if (rtl) state.sliderRtl = true;
  else delete state.sliderRtl;
  const out: CircuitPin = comp.outputs[0] ?? { id: `${comp.id}_out`, name: 'out', type: 'output', value: 'X', x: comp.x, y: comp.y };
  return { ...comp, outputs: [pinWithWidth(out, w)], state };
}
