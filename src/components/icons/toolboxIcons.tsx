/**
 * Line icons of the desktop toolbox groups (left panel). One set: 24x24 viewBox, 1.75 px stroke, round caps and
 * joins, drawn in currentColor so they follow the theme and the hover/selection text colours.
 */
import type { ReactNode } from 'react';

/** Inner SVG of each icon, keyed by toolbox group id */
const ICONS: Record<string, ReactNode> = {
  // Inputs and wiring: an open toggle switch between two terminals
  wiring: (
    <>
      <circle cx="6" cy="16" r="2" />
      <circle cx="18" cy="16" r="2" />
      <path d="M7.6 14.8 17 8.5M2 16h2M20 16h2" />
    </>
  ),
  // Logic gates: an AND gate with two inputs and an output
  gates: <path d="M5 5.5h6a6.5 6.5 0 0 1 0 13H5zM2 9h3M2 15h3M17.5 12H22" />,
  // Plexers: a multiplexer trapezoid with three inputs, an output and a select line
  plexers: <path d="M8 4l8 4v8l-8 4zM3 8h5M3 12h5M3 16h5M16 12h5M12 18v3.5" />,
  // Arithmetic: plus, minus, times, equals
  arithmetic: <path d="M7 4v6M4 7h6M14 7h6M4.8 14.8l4.4 4.4M9.2 14.8l-4.4 4.4M14 15h6M14 19h6" />,
  // Memory: a flip-flop box with the clock wedge and its pins
  memory: (
    <>
      <rect x="6" y="3" width="12" height="18" rx="1.5" />
      <path d="M2 7h4M18 7h4M18 17h4M2 17h4M6 14l3 3-3 3" />
    </>
  ),
  // Displays: a seven-segment digit
  displays: (
    <>
      <rect x="4" y="2.5" width="16" height="19" rx="2.5" />
      <path d="M9.5 6.5h5M8 8.5v2M16 8.5v2M9.5 12h5M8 13.5v2M16 13.5v2M9.5 17.5h5" />
    </>
  ),
  // Audio: a speaker with two sound waves
  audio: <path d="M4 9h3l5-4v14l-5-4H4zM15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" />,
  // HDL parts: code brackets
  hdl: <path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14" />,
  // System-on-chip parts: a processor with pins on four sides
  soc: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="1.5" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="0.5" />
      <path d="M9.5 2.5V6M14.5 2.5V6M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5" />
    </>
  ),
  // TTL chips: a DIP package with its notch
  ttl: (
    <>
      <rect x="6" y="3" width="12" height="18" rx="1.5" />
      <path d="M10.5 3a1.5 1.5 0 0 0 3 0M2.5 7.5H6M2.5 12H6M2.5 16.5H6M18 7.5h3.5M18 12h3.5M18 16.5h3.5" />
    </>
  ),
  // The user's own ICs: a block holding two wired sub-blocks (a subcircuit)
  subcircuits: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <rect x="6.5" y="6.5" width="5" height="5" rx="1" />
      <rect x="12.5" y="12.5" width="5" height="5" rx="1" />
      <path d="M11.5 9h3.5v3.5" />
    </>
  ),
};

/** Icon of a toolbox group: every TTL group (ttl_*) shares the chip icon, an unknown group gets the TTL chip too */
export function ToolboxIcon({ id, className }: { id: string; className?: string }) {
  const key = id.startsWith('ttl_') ? 'ttl' : id in ICONS ? id : 'ttl';
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      data-toolbox-icon={key}
      className={className}
    >
      {ICONS[key]}
    </svg>
  );
}
