/**
 * Line icons of the desktop toolbox groups (left panel), designed by the Neon design pass (Gemini) at the user's
 * request. One set: 24x24 viewBox, 1.75 px stroke, round caps and joins, drawn in currentColor so they follow the
 * theme and the hover/selection text colours.
 */
import type { ReactNode } from 'react';

/** Inner SVG of each icon, keyed by toolbox group id */
const ICONS: Record<string, ReactNode> = {
  // Inputs and wiring: two terminals and an open switch lever
  wiring: (
    <>
      <line x1="2" y1="14" x2="5" y2="14" />
      <circle cx="7" cy="14" r="2" />
      <line x1="8.7" y1="12.8" x2="16.5" y2="7.5" />
      <circle cx="17" cy="14" r="2" />
      <line x1="19" y1="14" x2="22" y2="14" />
    </>
  ),
  // Logic gates: a two-input IEEE AND gate
  gates: (
    <>
      <line x1="2" y1="9" x2="6" y2="9" />
      <line x1="2" y1="15" x2="6" y2="15" />
      <path d="M6 6h6a6 6 0 0 1 0 12H6Z" />
      <line x1="18" y1="12" x2="22" y2="12" />
    </>
  ),
  // Plexers: a multiplexer trapezoid with two inputs, an output and a select leg
  plexers: (
    <>
      <path d="M7 4l10 3v10l-10 3Z" />
      <line x1="3" y1="9" x2="7" y2="9" />
      <line x1="3" y1="15" x2="7" y2="15" />
      <line x1="17" y1="12" x2="21" y2="12" />
      <line x1="12" y1="18.5" x2="12" y2="22" />
    </>
  ),
  // Arithmetic: plus, minus, times, equals
  arithmetic: (
    <>
      <line x1="6" y1="4" x2="6" y2="10" />
      <line x1="3" y1="7" x2="9" y2="7" />
      <line x1="15" y1="7" x2="21" y2="7" />
      <line x1="4" y1="15" x2="8" y2="19" />
      <line x1="8" y1="15" x2="4" y2="19" />
      <line x1="15" y1="15.5" x2="21" y2="15.5" />
      <line x1="15" y1="18.5" x2="21" y2="18.5" />
    </>
  ),
  // Memory: a flip-flop block with the clock wedge
  memory: (
    <>
      <rect x="6" y="4" width="12" height="16" rx="1.5" />
      <polyline points="6,13.5 9.5,15.5 6,17.5" />
      <line x1="2" y1="8.5" x2="6" y2="8.5" />
      <line x1="2" y1="15.5" x2="6" y2="15.5" />
      <line x1="18" y1="8.5" x2="22" y2="8.5" />
      <line x1="18" y1="15.5" x2="22" y2="15.5" />
    </>
  ),
  // Displays: a seven-segment digit with its decimal point
  displays: (
    <>
      <line x1="8" y1="4" x2="16" y2="4" />
      <line x1="18" y1="6" x2="18" y2="10.5" />
      <line x1="18" y1="13.5" x2="18" y2="18" />
      <line x1="8" y1="20" x2="16" y2="20" />
      <line x1="6" y1="13.5" x2="6" y2="18" />
      <line x1="6" y1="6" x2="6" y2="10.5" />
      <line x1="8" y1="12" x2="16" y2="12" />
      <circle cx="21" cy="20" r="0.8" />
    </>
  ),
  // Audio: a speaker cone with two sound waves
  audio: (
    <>
      <path d="M3 9h4l5-4v14l-5-4H3Z" />
      <path d="M16 9.5a3.5 3.5 0 0 1 0 5" />
      <path d="M19 7a7 7 0 0 1 0 10" />
    </>
  ),
  // HDL parts: code brackets
  hdl: (
    <>
      <polyline points="8,7 3,12 8,17" />
      <polyline points="16,7 21,12 16,17" />
      <line x1="14" y1="5" x2="10" y2="19" />
    </>
  ),
  // System-on-chip parts: a chip with pins on four sides and a core
  soc: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <rect x="10" y="10" width="4" height="4" rx="0.5" />
      <line x1="9.5" y1="2" x2="9.5" y2="6" />
      <line x1="14.5" y1="2" x2="14.5" y2="6" />
      <line x1="9.5" y1="18" x2="9.5" y2="22" />
      <line x1="14.5" y1="18" x2="14.5" y2="22" />
      <line x1="2" y1="9.5" x2="6" y2="9.5" />
      <line x1="2" y1="14.5" x2="6" y2="14.5" />
      <line x1="18" y1="9.5" x2="22" y2="9.5" />
      <line x1="18" y1="14.5" x2="22" y2="14.5" />
    </>
  ),
  // TTL chips: a DIP package with its notch
  ttl: (
    <>
      <path d="M7 3h2.5a2.5 2.5 0 0 0 5 0H17a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
      <line x1="2.5" y1="7" x2="6" y2="7" />
      <line x1="2.5" y1="12" x2="6" y2="12" />
      <line x1="2.5" y1="17" x2="6" y2="17" />
      <line x1="18" y1="7" x2="21.5" y2="7" />
      <line x1="18" y1="12" x2="21.5" y2="12" />
      <line x1="18" y1="17" x2="21.5" y2="17" />
    </>
  ),
  // The user's own ICs: an isometric block (a module)
  subcircuits: (
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9Z" />
      <polyline points="4,7.5 12,12 20,7.5" />
      <line x1="12" y1="12" x2="12" y2="21" />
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
