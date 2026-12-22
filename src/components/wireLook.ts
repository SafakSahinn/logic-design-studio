// How a wire and a junction dot look (colours, widths, glow), shared by the wire layer (wireCanvas.tsx) and the SVG
// paths of the picture export
import type { SignalValue } from '../types/logic';

/** One stroke of a wire: colour, width, opacity and dash */
export interface WireStroke {
  color: string;
  width: number;
  opacity?: number;
  dash?: [number, number];
}

/** What a wire looks like: the oscillation halo, the glow under it and the visible stroke */
export interface WireLook {
  halo?: WireStroke;
  glow?: WireStroke;
  stroke: WireStroke;
}

export interface WireLookInput {
  width?: number;
  widthError?: boolean;
  value?: SignalValue;
  bits?: SignalValue[];
  hasConflict?: boolean;
  oscillating?: boolean;
}

/** A wire's look: multi-bit wires are one colour (the theme's ink), unknown bundles gray, width errors orange; only
 * 1-bit wires show 0 / 1 / X levels */
export function wireLook(wire: WireLookInput, isSelected: boolean, dark: boolean): WireLook {
  const isMulti = (wire.width ?? 1) > 1;
  const isWidthErr = !!wire.widthError;
  const isHigh = !isMulti && !isWidthErr && wire.value === 1;
  const isError = !isWidthErr && (!!wire.hasConflict || wire.value === 'E');
  const isFloating = !isMulti && !isWidthErr && (wire.value === 'Z' || wire.value === 'X');
  const isMultiUnknown = isMulti && !!wire.bits && wire.bits.every((b) => b === 'X' || b === 'Z');
  const isThick = isMulti || isWidthErr;
  const look: WireLook = {
    stroke: {
      color: isWidthErr
        ? '#ff7b00'
        : isError
          ? '#ef4444'
          : isSelected
            ? dark ? '#38bdf8' : '#2563eb'
            : isHigh
              ? dark ? '#22c55e' : '#16a34a'
              : isFloating
                ? dark ? '#818cf8' : '#4f46e5'
                : isMultiUnknown
                  ? dark ? '#64748b' : '#94a3b8'
                  : isMulti
                    ? dark ? '#e2e8f0' : '#1e293b'
                    : dark ? '#334155' : '#64748b',
      width: isThick ? (isSelected ? 5.5 : 4.5) : isError ? 3.5 : isSelected ? 3.5 : isHigh ? 3 : 2.5,
      dash: isError ? [6, 4] : isSelected ? [6, 3] : undefined,
    },
  };
  // Oscillating wire: a wide red halo that circles its oscillation points
  if (wire.oscillating) look.halo = { color: '#ef4444', width: isThick ? 16 : 14, opacity: 0.35 };
  // The glow of a high, selected or conflicting wire
  if (isError || isSelected || isHigh)
    look.glow = {
      color: isError ? (dark ? '#fb7185' : '#fca5a5') : isSelected ? (dark ? '#38bdf8' : '#93c5fd') : dark ? '#4ade80' : '#86efac',
      width: isError || isSelected ? (isThick ? 11 : 8) : 7,
      opacity: isError || isSelected ? (dark ? 0.85 : 0.8) : dark ? 0.75 : 0.6,
    };
  return look;
}

/** A junction dot: where three or more wire ends meet */
export interface JunctionDot {
  x: number;
  y: number;
  width: number;
  widthError?: boolean;
  hasConflict?: boolean;
  value?: SignalValue;
  unknown?: boolean;
}

/** A junction dot's radius, fill and ring */
export function junctionLook(j: JunctionDot, dark: boolean): { r: number; fill: string; ring: string } {
  return {
    r: j.width > 1 || j.widthError ? 6 : 4.5,
    fill: j.widthError
      ? '#ff7b00'
      : j.hasConflict || j.value === 'E'
        ? '#ef4444'
        : j.width > 1
          ? j.unknown
            ? dark ? '#64748b' : '#94a3b8'
            : dark ? '#e2e8f0' : '#1e293b'
          : j.value === 1
            ? dark ? '#22c55e' : '#16a34a'
            : j.value === 'Z' || j.value === 'X'
              ? dark ? '#818cf8' : '#4f46e5'
              : dark ? '#94a3b8' : '#1e293b',
    ring: dark ? '#0f172a' : '#ffffff',
  };
}
