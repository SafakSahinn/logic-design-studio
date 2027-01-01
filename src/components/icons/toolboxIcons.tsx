/**
 * Icons of the desktop toolbox groups (left panel), designed by the Neon design pass (Gemini) at the user's request.
 * Two sets with the same shapes:
 * - line: 24x24 viewBox, 1.75 px stroke, round caps and joins, drawn in currentColor so they follow the theme and
 *   the hover/selection text colours;
 * - glossy: fixed colours in the emoji style (gradient body, top highlight, dark outline), readable on both themes.
 * The user picks the set in Settings > Preferences > Display (the toolboxIconStyle preference, glossy by default).
 * The example circuits gallery uses the same sets for its category filters (examples, bus, terminal, games, osmachine and
 * gatelevel are its own),
 * and so does the About window's feature list (simulation, fpga and lessons are its own).
 */
import { useId, type ReactNode } from 'react';
import { usePreference, type ToolboxIconStyle } from '../../preferences/store';

export type { ToolboxIconStyle } from '../../preferences/store';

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
  // About window, simulation: a clock waveform (a square pulse train)
  simulation: (
    <>
      <polyline points="2,17 5,17 5,7 10,7 10,17 14,17 14,7 19,7 19,17 22,17" />
    </>
  ),
  // About window, FPGA boards: a circuit board with a chip in the middle and its four mounting holes
  fpga: (
    <>
      <rect x="2.5" y="4.5" width="19" height="15" rx="2" />
      <rect x="8.5" y="8.5" width="7" height="7" rx="1" />
      <circle cx="5.5" cy="7.5" r="0.9" />
      <circle cx="18.5" cy="7.5" r="0.9" />
      <circle cx="5.5" cy="16.5" r="0.9" />
      <circle cx="18.5" cy="16.5" r="0.9" />
    </>
  ),
  // About window, lesson mode: a graduation cap with its tassel
  lessons: (
    <>
      <path d="M2 9.5l10-4.5 10 4.5-10 4.5Z" />
      <path d="M6 11.3v4.2c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.2" />
      <polyline points="22,9.5 22,15" />
    </>
  ),
  // Example circuits gallery, "all" filter: a grid of four tiles
  examples: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  // Example circuits gallery, bus filter: three parallel wires crossed by the bus-width slash
  bus: (
    <>
      <line x1="2" y1="7" x2="22" y2="7" />
      <line x1="2" y1="12" x2="22" y2="12" />
      <line x1="2" y1="17" x2="22" y2="17" />
      <line x1="9.5" y1="20.5" x2="14.5" y2="3.5" />
    </>
  ),
  // Example circuits gallery, gate-level filter: a magnifier over an AND gate
  gatelevel: (
    <>
      <circle cx="10" cy="10" r="7" />
      <line x1="15" y1="15" x2="21" y2="21" />
      <path d="M7 7.5h2.5a2.5 2.5 0 0 1 0 5H7Z" />
    </>
  ),
  // Example circuits gallery, keyboard / UART / terminal filter: a terminal window with its prompt
  terminal: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <polyline points="7,10 10,12.5 7,15" />
      <line x1="12" y1="15.5" x2="17" y2="15.5" />
    </>
  ),
  // Example circuits gallery, games filter: a gamepad with its cross and two buttons
  games: (
    <>
      <path d="M7 7h10a5 5 0 0 1 4.8 6.4l-1.2 4.2a2.5 2.5 0 0 1-4.3 1L14.5 16h-5l-1.8 2.6a2.5 2.5 0 0 1-4.3-1l-1.2-4.2A5 5 0 0 1 7 7Z" />
      <line x1="7.5" y1="10.2" x2="7.5" y2="13.8" />
      <line x1="5.7" y1="12" x2="9.3" y2="12" />
      <circle cx="16" cy="10.8" r="0.9" />
      <circle cx="18" cy="13" r="0.9" />
    </>
  ),
  // Example circuits gallery, OS machine filter: a monitor showing a window, on its stand
  osmachine: (
    <>
      <rect x="3" y="4" width="18" height="12" rx="1.5" />
      <rect x="6.5" y="7" width="11" height="6" rx="0.8" />
      <line x1="6.5" y1="9" x2="17.5" y2="9" />
      <line x1="12" y1="16" x2="12" y2="19.5" />
      <line x1="8" y1="20" x2="16" y2="20" />
    </>
  ),
};

/**
 * Inner SVG of each glossy icon, keyed by toolbox group id. `p` is a per-instance id prefix: the same icon is shown
 * several times (every TTL group uses the chip), and gradient ids must be unique in the document.
 */
const GLOSSY_ICONS: Record<string, (p: string) => ReactNode> = {
  wiring: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}main`} x1="4" y1="6" x2="20" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFE066" />
          <stop offset="50%" stopColor="#FF9F1C" />
          <stop offset="100%" stopColor="#EA580C" />
        </linearGradient>
        <radialGradient id={`${p}node`} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FFF3B0" />
          <stop offset="45%" stopColor="#FB923C" />
          <stop offset="100%" stopColor="#C2410C" />
        </radialGradient>
      </defs>
      <g stroke="#7C2D12" strokeWidth="4.3" strokeLinecap="round">
        <line x1="2" y1="14" x2="5" y2="14" />
        <line x1="8.7" y1="12.8" x2="16.5" y2="7.5" />
        <line x1="19" y1="14" x2="22" y2="14" />
      </g>
      <g stroke={`url(#${p}main)`} strokeWidth="2.6" strokeLinecap="round">
        <line x1="2" y1="14" x2="5" y2="14" />
        <line x1="8.7" y1="12.8" x2="16.5" y2="7.5" />
        <line x1="19" y1="14" x2="22" y2="14" />
      </g>
      <line x1="9.2" y1="12" x2="15.8" y2="7.5" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="0.8" strokeLinecap="round" />
      <circle cx="7" cy="14" r="2.8" fill={`url(#${p}node)`} stroke="#7C2D12" strokeWidth="1.2" />
      <circle cx="6.2" cy="13.2" r="0.7" fill="#FFFFFF" fillOpacity="0.75" />
      <circle cx="17" cy="14" r="2.8" fill={`url(#${p}node)`} stroke="#7C2D12" strokeWidth="1.2" />
      <circle cx="16.2" cy="13.2" r="0.7" fill="#FFFFFF" fillOpacity="0.75" />
    </>
  ),
  gates: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}body`} x1="6" y1="6" x2="18" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="48%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
        <linearGradient id={`${p}pin`} x1="0" y1="3" x2="0" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E0F2FE" />
          <stop offset="100%" stopColor="#60A5FA" />
        </linearGradient>
      </defs>
      <g stroke="#1E3A8A" strokeWidth="3.4" strokeLinecap="round">
        <line x1="2" y1="9" x2="6" y2="9" />
        <line x1="2" y1="15" x2="6" y2="15" />
        <line x1="18" y1="12" x2="22" y2="12" />
      </g>
      <g stroke={`url(#${p}pin)`} strokeWidth="1.8" strokeLinecap="round">
        <line x1="2" y1="9" x2="6" y2="9" />
        <line x1="2" y1="15" x2="6" y2="15" />
        <line x1="18" y1="12" x2="22" y2="12" />
      </g>
      <path d="M6 6h6a6 6 0 0 1 0 12H6Z" fill={`url(#${p}body)`} stroke="#1E3A8A" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M6.8 15.6h5.2a4.6 4.6 0 0 0 4.4-3.1A5.2 5.2 0 0 1 12 17.2H6.8Z" fill="#1E3A8A" fillOpacity="0.32" />
      <path d="M7.3 7.3h4.5a4.6 4.6 0 0 1 3.9 2.2" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="1.1" strokeLinecap="round" />
    </>
  ),
  plexers: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}body`} x1="7" y1="4" x2="17" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F0ABFC" />
          <stop offset="50%" stopColor="#C026D3" />
          <stop offset="100%" stopColor="#7E22CE" />
        </linearGradient>
        <linearGradient id={`${p}pin`} x1="0" y1="3" x2="0" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FAE8FF" />
          <stop offset="100%" stopColor="#D946EF" />
        </linearGradient>
      </defs>
      <g stroke="#4A044E" strokeWidth="3.4" strokeLinecap="round">
        <line x1="3" y1="9" x2="7" y2="9" />
        <line x1="3" y1="15" x2="7" y2="15" />
        <line x1="17" y1="12" x2="21" y2="12" />
        <line x1="12" y1="18.5" x2="12" y2="22" />
      </g>
      <g stroke={`url(#${p}pin)`} strokeWidth="1.8" strokeLinecap="round">
        <line x1="3" y1="9" x2="7" y2="9" />
        <line x1="3" y1="15" x2="7" y2="15" />
        <line x1="17" y1="12" x2="21" y2="12" />
        <line x1="12" y1="18.5" x2="12" y2="22" />
      </g>
      <path d="M7 4l10 3v10l-10 3Z" fill={`url(#${p}body)`} stroke="#4A044E" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M7.6 17.8l8.8-2.6v1.3l-8.8 2.6Z" fill="#4A044E" fillOpacity="0.32" />
      <path d="M8.2 5.6l7.6 2.3" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="1.1" strokeLinecap="round" />
    </>
  ),
  arithmetic: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}main`} x1="3" y1="4" x2="21" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#86EFAC" />
          <stop offset="50%" stopColor="#22C55E" />
          <stop offset="100%" stopColor="#15803D" />
        </linearGradient>
      </defs>
      <g stroke="#14532D" strokeWidth="3.7" strokeLinecap="round">
        <line x1="6" y1="4" x2="6" y2="10" />
        <line x1="3" y1="7" x2="9" y2="7" />
        <line x1="15" y1="7" x2="21" y2="7" />
        <line x1="4" y1="15" x2="8" y2="19" />
        <line x1="8" y1="15" x2="4" y2="19" />
        <line x1="15" y1="15.2" x2="21" y2="15.2" />
        <line x1="15" y1="19" x2="21" y2="19" />
      </g>
      <g stroke={`url(#${p}main)`} strokeWidth="2" strokeLinecap="round">
        <line x1="6" y1="4" x2="6" y2="10" />
        <line x1="3" y1="7" x2="9" y2="7" />
        <line x1="15" y1="7" x2="21" y2="7" />
        <line x1="4" y1="15" x2="8" y2="19" />
        <line x1="8" y1="15" x2="4" y2="19" />
        <line x1="15" y1="15.2" x2="21" y2="15.2" />
        <line x1="15" y1="19" x2="21" y2="19" />
      </g>
      <g stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="0.65" strokeLinecap="round">
        <line x1="3.4" y1="6.3" x2="8.6" y2="6.3" />
        <line x1="15.4" y1="6.3" x2="20.6" y2="6.3" />
        <line x1="15.4" y1="14.5" x2="20.6" y2="14.5" />
        <line x1="15.4" y1="18.3" x2="20.6" y2="18.3" />
      </g>
    </>
  ),
  memory: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}body`} x1="6" y1="4" x2="18" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#67E8F9" />
          <stop offset="50%" stopColor="#06B6D4" />
          <stop offset="100%" stopColor="#0E7490" />
        </linearGradient>
        <linearGradient id={`${p}pin`} x1="0" y1="3" x2="0" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#CFFAFE" />
          <stop offset="100%" stopColor="#22D3EE" />
        </linearGradient>
        <linearGradient id={`${p}clk`} x1="6" y1="13" x2="10" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
      </defs>
      <g stroke="#164E63" strokeWidth="3.4" strokeLinecap="round">
        <line x1="2" y1="8.5" x2="6" y2="8.5" />
        <line x1="2" y1="15.5" x2="6" y2="15.5" />
        <line x1="18" y1="8.5" x2="22" y2="8.5" />
        <line x1="18" y1="15.5" x2="22" y2="15.5" />
      </g>
      <g stroke={`url(#${p}pin)`} strokeWidth="1.8" strokeLinecap="round">
        <line x1="2" y1="8.5" x2="6" y2="8.5" />
        <line x1="2" y1="15.5" x2="6" y2="15.5" />
        <line x1="18" y1="8.5" x2="22" y2="8.5" />
        <line x1="18" y1="15.5" x2="22" y2="15.5" />
      </g>
      <rect x="6" y="4" width="12" height="16" rx="1.8" fill={`url(#${p}body)`} stroke="#164E63" strokeWidth="1.2" />
      <rect x="6.7" y="17.5" width="10.6" height="1.8" rx="0.8" fill="#164E63" fillOpacity="0.32" />
      <rect x="7.5" y="5.2" width="9" height="1.8" rx="0.9" fill="#FFFFFF" fillOpacity="0.5" />
      <polygon points="6.2,13.2 10.2,15.5 6.2,17.8" fill={`url(#${p}clk)`} stroke="#164E63" strokeWidth="1" strokeLinejoin="round" />
    </>
  ),
  displays: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}led`} x1="4" y1="3" x2="18" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF8A80" />
          <stop offset="48%" stopColor="#EF4444" />
          <stop offset="100%" stopColor="#B91C1C" />
        </linearGradient>
        <radialGradient id={`${p}dot`} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#FECACA" />
          <stop offset="50%" stopColor="#EF4444" />
          <stop offset="100%" stopColor="#991B1B" />
        </radialGradient>
      </defs>
      <g fill={`url(#${p}led)`} stroke="#7F1D1D" strokeWidth="0.95" strokeLinejoin="round">
        <path d="M6.6 3.2h6.8l.9 1.2-.9 1.2H6.6l-.9-1.2Z" />
        <path d="M6.6 10.8h6.8l.9 1.2-.9 1.2H6.6l-.9-1.2Z" />
        <path d="M6.6 18.4h6.8l.9 1.2-.9 1.2H6.6l-.9-1.2Z" />
        <path d="M5.2 4.9l1.2.9v4.6l-1.2.9-1.2-.9V5.8Z" />
        <path d="M14.8 4.9l1.2.9v4.6l-1.2.9-1.2-.9V5.8Z" />
        <path d="M5.2 12.7l1.2.9v4.6l-1.2.9-1.2-.9v-4.6Z" />
        <path d="M14.8 12.7l1.2.9v4.6l-1.2.9-1.2-.9v-4.6Z" />
      </g>
      <g stroke="#FFFFFF" strokeOpacity="0.55" strokeWidth="0.65" strokeLinecap="round">
        <line x1="7.2" y1="4" x2="12.8" y2="4" />
        <line x1="7.2" y1="11.6" x2="12.8" y2="11.6" />
      </g>
      <circle cx="19.8" cy="19.3" r="2.2" fill={`url(#${p}dot)`} stroke="#7F1D1D" strokeWidth="1" />
      <circle cx="19.1" cy="18.6" r="0.65" fill="#FFFFFF" fillOpacity="0.75" />
    </>
  ),
  audio: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}body`} x1="3" y1="5" x2="13" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBCFE8" />
          <stop offset="45%" stopColor="#EC4899" />
          <stop offset="100%" stopColor="#BE185D" />
        </linearGradient>
        <linearGradient id={`${p}wave`} x1="16" y1="7" x2="21" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F9A8D4" />
          <stop offset="100%" stopColor="#DB2777" />
        </linearGradient>
      </defs>
      <path d="M3 9h4l5-4v14l-5-4H3Z" fill={`url(#${p}body)`} stroke="#831843" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M3.7 13.8h3.5l4.1 3.3v1.1l-4.5-3.6H3.7Z" fill="#831843" fillOpacity="0.32" />
      <path d="M4.2 10h2.8l3.7-3" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
      <g stroke="#831843" strokeWidth="3.4" strokeLinecap="round">
        <path d="M16 9.5a3.5 3.5 0 0 1 0 5" />
        <path d="M19 7a7 7 0 0 1 0 10" />
      </g>
      <g stroke={`url(#${p}wave)`} strokeWidth="1.8" strokeLinecap="round">
        <path d="M16 9.5a3.5 3.5 0 0 1 0 5" />
        <path d="M19 7a7 7 0 0 1 0 10" />
      </g>
    </>
  ),
  hdl: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}bracket`} x1="3" y1="6" x2="21" y2="18" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="50%" stopColor="#94A3B8" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
        <linearGradient id={`${p}slash`} x1="14" y1="5" x2="10" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#BAE6FD" />
          <stop offset="55%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
      </defs>
      <g stroke="#0F172A" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="7.5,7 2.8,12 7.5,17" />
        <polyline points="16.5,7 21.2,12 16.5,17" />
        <line x1="13.8" y1="5.5" x2="10.2" y2="18.5" />
      </g>
      <g stroke={`url(#${p}bracket)`} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="7.5,7 2.8,12 7.5,17" />
        <polyline points="16.5,7 21.2,12 16.5,17" />
      </g>
      <line x1="13.8" y1="5.5" x2="10.2" y2="18.5" stroke={`url(#${p}slash)`} strokeWidth="2.1" strokeLinecap="round" />
      <g stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="0.65" strokeLinecap="round">
        <line x1="7" y1="7.2" x2="3.8" y2="10.6" />
        <line x1="17" y1="7.2" x2="20.2" y2="10.6" />
        <line x1="13.4" y1="6.2" x2="12.1" y2="10.8" />
      </g>
    </>
  ),
  soc: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}body`} x1="5" y1="5" x2="19" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A5B4FC" />
          <stop offset="50%" stopColor="#6366F1" />
          <stop offset="100%" stopColor="#4338CA" />
        </linearGradient>
        <linearGradient id={`${p}core`} x1="9" y1="9" x2="15" y2="15" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#E0F2FE" />
          <stop offset="55%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0284C7" />
        </linearGradient>
        <linearGradient id={`${p}pin`} x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
      </defs>
      <g stroke="#0F172A" strokeWidth="3.3" strokeLinecap="round">
        <line x1="8" y1="2.2" x2="8" y2="5" />
        <line x1="12" y1="2.2" x2="12" y2="5" />
        <line x1="16" y1="2.2" x2="16" y2="5" />
        <line x1="8" y1="19" x2="8" y2="21.8" />
        <line x1="12" y1="19" x2="12" y2="21.8" />
        <line x1="16" y1="19" x2="16" y2="21.8" />
        <line x1="2.2" y1="8" x2="5" y2="8" />
        <line x1="2.2" y1="12" x2="5" y2="12" />
        <line x1="2.2" y1="16" x2="5" y2="16" />
        <line x1="19" y1="8" x2="21.8" y2="8" />
        <line x1="19" y1="12" x2="21.8" y2="12" />
        <line x1="19" y1="16" x2="21.8" y2="16" />
      </g>
      <g stroke={`url(#${p}pin)`} strokeWidth="1.9" strokeLinecap="round">
        <line x1="8" y1="2.2" x2="8" y2="5" />
        <line x1="12" y1="2.2" x2="12" y2="5" />
        <line x1="16" y1="2.2" x2="16" y2="5" />
        <line x1="8" y1="19" x2="8" y2="21.8" />
        <line x1="12" y1="19" x2="12" y2="21.8" />
        <line x1="16" y1="19" x2="16" y2="21.8" />
        <line x1="2.2" y1="8" x2="5" y2="8" />
        <line x1="2.2" y1="12" x2="5" y2="12" />
        <line x1="2.2" y1="16" x2="5" y2="16" />
        <line x1="19" y1="8" x2="21.8" y2="8" />
        <line x1="19" y1="12" x2="21.8" y2="12" />
        <line x1="19" y1="16" x2="21.8" y2="16" />
      </g>
      <rect x="5" y="5" width="14" height="14" rx="2" fill={`url(#${p}body)`} stroke="#0F172A" strokeWidth="1.2" />
      <rect x="6.4" y="6" width="11.2" height="1.4" rx="0.7" fill="#FFFFFF" fillOpacity="0.35" />
      <rect x="8.8" y="8.8" width="6.4" height="6.4" rx="1.2" fill={`url(#${p}core)`} stroke="#0F172A" strokeWidth="1" />
      <rect x="9.8" y="9.7" width="4.4" height="1.2" rx="0.6" fill="#FFFFFF" fillOpacity="0.65" />
    </>
  ),
  ttl: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}body`} x1="6" y1="3" x2="18" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FCD34D" />
          <stop offset="48%" stopColor="#D97706" />
          <stop offset="100%" stopColor="#78350F" />
        </linearGradient>
        <linearGradient id={`${p}pin`} x1="0" y1="3" x2="0" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="100%" stopColor="#94A3B8" />
        </linearGradient>
      </defs>
      <g stroke="#451A03" strokeWidth="3.3" strokeLinecap="round">
        <line x1="2.4" y1="7.5" x2="6" y2="7.5" />
        <line x1="2.4" y1="12" x2="6" y2="12" />
        <line x1="2.4" y1="16.5" x2="6" y2="16.5" />
        <line x1="18" y1="7.5" x2="21.6" y2="7.5" />
        <line x1="18" y1="12" x2="21.6" y2="12" />
        <line x1="18" y1="16.5" x2="21.6" y2="16.5" />
      </g>
      <g stroke={`url(#${p}pin)`} strokeWidth="2" strokeLinecap="round">
        <line x1="2.4" y1="7.5" x2="6" y2="7.5" />
        <line x1="2.4" y1="12" x2="6" y2="12" />
        <line x1="2.4" y1="16.5" x2="6" y2="16.5" />
        <line x1="18" y1="7.5" x2="21.6" y2="7.5" />
        <line x1="18" y1="12" x2="21.6" y2="12" />
        <line x1="18" y1="16.5" x2="21.6" y2="16.5" />
      </g>
      <path d="M7.5 3h2.3a2.2 2.2 0 0 0 4.4 0h2.3A1.5 1.5 0 0 1 18 4.5v15a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 19.5v-15A1.5 1.5 0 0 1 7.5 3Z" fill={`url(#${p}body)`} stroke="#451A03" strokeWidth="1.2" strokeLinejoin="round" />
      <rect x="6.7" y="18.3" width="10.6" height="1.9" rx="0.8" fill="#451A03" fillOpacity="0.35" />
      <rect x="7.4" y="6.8" width="2" height="9.4" rx="1" fill="#FFFFFF" fillOpacity="0.38" />
    </>
  ),
  subcircuits: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}top`} x1="4" y1="3" x2="20" y2="12" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#EDE9FE" />
          <stop offset="55%" stopColor="#C4B5FD" />
          <stop offset="100%" stopColor="#A78BFA" />
        </linearGradient>
        <linearGradient id={`${p}left`} x1="4" y1="7" x2="12" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A78BFA" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
        <linearGradient id={`${p}right`} x1="12" y1="7" x2="20" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6D28D9" />
          <stop offset="100%" stopColor="#4C1D95" />
        </linearGradient>
      </defs>
      <path d="M12 2.5L20.2 7.25 12 12 3.8 7.25Z" fill={`url(#${p}top)`} />
      <path d="M3.8 7.25L12 12v9.5L3.8 16.75Z" fill={`url(#${p}left)`} />
      <path d="M20.2 7.25L12 12v9.5l8.2-4.75Z" fill={`url(#${p}right)`} />
      <path d="M4.8 7.8L12 12l7.2-4.2M12 12v8.5" stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M12 2.5L20.2 7.25v9.5L12 21.5l-8.2-4.75v-9.5Z" stroke="#2E1065" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M3.8 7.25L12 12l8.2-4.75M12 12v9.5" stroke="#2E1065" strokeOpacity="0.55" strokeWidth="0.9" strokeLinejoin="round" />
    </>
  ),
  simulation: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}wave`} x1="2" y1="7" x2="22" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#BBF7D0" />
          <stop offset="50%" stopColor="#22C55E" />
          <stop offset="100%" stopColor="#15803D" />
        </linearGradient>
      </defs>
      <polyline points="2.5,17 5,17 5,7 10,7 10,17 14,17 14,7 19,7 19,17 21.5,17" stroke="#0F172A" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <polyline points="2.5,17 5,17 5,7 10,7 10,17 14,17 14,7 19,7 19,17 21.5,17" stroke={`url(#${p}wave)`} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      <g stroke="#FFFFFF" strokeOpacity="0.65" strokeWidth="0.65" strokeLinecap="round">
        <line x1="5.8" y1="6.6" x2="9.2" y2="6.6" />
        <line x1="14.8" y1="6.6" x2="18.2" y2="6.6" />
      </g>
    </>
  ),
  fpga: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}board`} x1="2" y1="4" x2="22" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6EE7B7" />
          <stop offset="50%" stopColor="#059669" />
          <stop offset="100%" stopColor="#065F46" />
        </linearGradient>
        <linearGradient id={`${p}chip`} x1="8" y1="8" x2="16" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>
        <linearGradient id={`${p}pad`} x1="2" y1="4" x2="22" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
      </defs>
      <rect x="2.2" y="4.2" width="19.6" height="15.6" rx="2" fill={`url(#${p}board)`} stroke="#0F172A" strokeWidth="1.2" />
      <rect x="3.6" y="5.4" width="16.8" height="1.3" rx="0.65" fill="#FFFFFF" fillOpacity="0.35" />
      <g fill={`url(#${p}pad)`} stroke="#0F172A" strokeWidth="0.6">
        <circle cx="5.3" cy="8" r="1.1" />
        <circle cx="18.7" cy="8" r="1.1" />
        <circle cx="5.3" cy="16.4" r="1.1" />
        <circle cx="18.7" cy="16.4" r="1.1" />
      </g>
      <rect x="8.4" y="8.4" width="7.2" height="7.2" rx="1" fill={`url(#${p}chip)`} stroke="#0F172A" strokeWidth="1" />
      <rect x="9.4" y="9.3" width="5.2" height="1.1" rx="0.55" fill="#FFFFFF" fillOpacity="0.45" />
    </>
  ),
  lessons: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}cap`} x1="2" y1="5" x2="22" y2="14" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#93C5FD" />
          <stop offset="50%" stopColor="#3B82F6" />
          <stop offset="100%" stopColor="#1E3A8A" />
        </linearGradient>
        <linearGradient id={`${p}band`} x1="6" y1="11" x2="18" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="100%" stopColor="#1E40AF" />
        </linearGradient>
        <linearGradient id={`${p}tassel`} x1="21" y1="9" x2="23" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
      </defs>
      <path d="M6 11.3v4.2c0 1.7 2.7 3 6 3s6-1.3 6-3v-4.2" fill={`url(#${p}band)`} stroke="#0F172A" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M2 9.5l10-4.5 10 4.5-10 4.5Z" fill={`url(#${p}cap)`} stroke="#0F172A" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M5.5 9.2l6.5-2.9" stroke="#FFFFFF" strokeOpacity="0.7" strokeWidth="0.9" strokeLinecap="round" />
      <line x1="21.6" y1="9.8" x2="21.6" y2="15" stroke="#0F172A" strokeWidth="2.6" strokeLinecap="round" />
      <line x1="21.6" y1="9.8" x2="21.6" y2="15" stroke={`url(#${p}tassel)`} strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="21.6" cy="15.6" r="1.2" fill={`url(#${p}tassel)`} stroke="#0F172A" strokeWidth="0.7" />
    </>
  ),
  examples: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}tile`} x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="50%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#B45309" />
        </linearGradient>
      </defs>
      <g fill={`url(#${p}tile)`} stroke="#78350F" strokeWidth="1.2">
        <rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1.8" />
        <rect x="13" y="3.5" width="7.5" height="7.5" rx="1.8" />
        <rect x="3.5" y="13" width="7.5" height="7.5" rx="1.8" />
        <rect x="13" y="13" width="7.5" height="7.5" rx="1.8" />
      </g>
      <g fill="#FFFFFF" fillOpacity="0.5">
        <rect x="4.6" y="4.5" width="5.3" height="1.4" rx="0.7" />
        <rect x="14.1" y="4.5" width="5.3" height="1.4" rx="0.7" />
        <rect x="4.6" y="14" width="5.3" height="1.4" rx="0.7" />
        <rect x="14.1" y="14" width="5.3" height="1.4" rx="0.7" />
      </g>
    </>
  ),
  bus: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}wire`} x1="0" y1="5" x2="0" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A5B4FC" />
          <stop offset="50%" stopColor="#6366F1" />
          <stop offset="100%" stopColor="#4338CA" />
        </linearGradient>
        <linearGradient id={`${p}slash`} x1="14.5" y1="3.5" x2="9.5" y2="20.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
      </defs>
      <g stroke="#1E1B4B" strokeWidth="3.6" strokeLinecap="round">
        <line x1="2.5" y1="7" x2="21.5" y2="7" />
        <line x1="2.5" y1="12" x2="21.5" y2="12" />
        <line x1="2.5" y1="17" x2="21.5" y2="17" />
      </g>
      <g stroke={`url(#${p}wire)`} strokeWidth="2" strokeLinecap="round">
        <line x1="2.5" y1="7" x2="21.5" y2="7" />
        <line x1="2.5" y1="12" x2="21.5" y2="12" />
        <line x1="2.5" y1="17" x2="21.5" y2="17" />
      </g>
      <line x1="9.5" y1="20.5" x2="14.5" y2="3.5" stroke="#451A03" strokeWidth="3.8" strokeLinecap="round" />
      <line x1="9.5" y1="20.5" x2="14.5" y2="3.5" stroke={`url(#${p}slash)`} strokeWidth="2.1" strokeLinecap="round" />
    </>
  ),
  gatelevel: (p) => (
    <>
      <defs>
        <radialGradient id={`${p}lens`} cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#F0FDFA" />
          <stop offset="60%" stopColor="#99F6E4" />
          <stop offset="100%" stopColor="#5EEAD4" />
        </radialGradient>
        <linearGradient id={`${p}rim`} x1="3" y1="3" x2="17" y2="17" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#5EEAD4" />
          <stop offset="100%" stopColor="#0F766E" />
        </linearGradient>
        <linearGradient id={`${p}gate`} x1="7" y1="7.5" x2="12" y2="12.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#7DD3FC" />
          <stop offset="100%" stopColor="#1D4ED8" />
        </linearGradient>
      </defs>
      <line x1="15" y1="15" x2="21" y2="21" stroke="#134E4A" strokeWidth="4.6" strokeLinecap="round" />
      <line x1="15" y1="15" x2="21" y2="21" stroke="#0D9488" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="10" cy="10" r="7" fill={`url(#${p}lens)`} stroke="#134E4A" strokeWidth="3.4" />
      <circle cx="10" cy="10" r="7" stroke={`url(#${p}rim)`} strokeWidth="1.8" />
      <path d="M7 7.5h2.5a2.5 2.5 0 0 1 0 5H7Z" fill={`url(#${p}gate)`} stroke="#1E3A8A" strokeWidth="1" strokeLinejoin="round" />
      <path d="M5.6 7.4a5 5 0 0 1 3-2.6" stroke="#FFFFFF" strokeOpacity="0.8" strokeWidth="1" strokeLinecap="round" />
    </>
  ),
  terminal: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}body`} x1="3" y1="5" x2="21" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#64748B" />
          <stop offset="55%" stopColor="#334155" />
          <stop offset="100%" stopColor="#0F172A" />
        </linearGradient>
      </defs>
      <rect x="2.5" y="4.5" width="19" height="15" rx="2.4" fill={`url(#${p}body)`} stroke="#020617" strokeWidth="1.2" />
      <rect x="3.9" y="5.6" width="16.2" height="1.4" rx="0.7" fill="#FFFFFF" fillOpacity="0.3" />
      <polyline points="6.8,10 9.8,12.5 6.8,15" stroke="#4ADE80" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      <line x1="12" y1="15.5" x2="17.2" y2="15.5" stroke="#4ADE80" strokeWidth="1.9" strokeLinecap="round" />
    </>
  ),
  games: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}body`} x1="2" y1="7" x2="22" y2="19" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FDE68A" />
          <stop offset="50%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#B45309" />
        </linearGradient>
      </defs>
      <path d="M7 7h10a5 5 0 0 1 4.8 6.4l-1.2 4.2a2.5 2.5 0 0 1-4.3 1L14.5 16h-5l-1.8 2.6a2.5 2.5 0 0 1-4.3-1l-1.2-4.2A5 5 0 0 1 7 7Z" fill={`url(#${p}body)`} stroke="#78350F" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M7.5 8.2h9" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="0.9" strokeLinecap="round" />
      <g stroke="#1F2937" strokeWidth="1.9" strokeLinecap="round">
        <line x1="7.5" y1="10.2" x2="7.5" y2="13.8" />
        <line x1="5.7" y1="12" x2="9.3" y2="12" />
      </g>
      <circle cx="16" cy="10.8" r="1.2" fill="#EF4444" stroke="#7F1D1D" strokeWidth="0.7" />
      <circle cx="18" cy="13" r="1.2" fill="#3B82F6" stroke="#1E3A8A" strokeWidth="0.7" />
    </>
  ),
  osmachine: (p) => (
    <>
      <defs>
        <linearGradient id={`${p}frame`} x1="3" y1="4" x2="21" y2="16" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#CBD5E1" />
          <stop offset="55%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#334155" />
        </linearGradient>
        <linearGradient id={`${p}screen`} x1="5" y1="5.5" x2="19" y2="14.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FCA5A5" />
          <stop offset="50%" stopColor="#DC2626" />
          <stop offset="100%" stopColor="#7F1D1D" />
        </linearGradient>
      </defs>
      <path d="M12 16v3.5M8 20h8" stroke="#1E293B" strokeWidth="2.2" strokeLinecap="round" />
      <rect x="2.5" y="3.5" width="19" height="13" rx="1.8" fill={`url(#${p}frame)`} stroke="#0F172A" strokeWidth="1.2" />
      <rect x="4.6" y="5.6" width="14.8" height="8.8" rx="0.8" fill={`url(#${p}screen)`} stroke="#0F172A" strokeWidth="0.8" />
      <rect x="4.6" y="5.6" width="14.8" height="2" rx="0.8" fill="#FFFFFF" fillOpacity="0.45" />
      <rect x="3.8" y="4.3" width="16.4" height="0.9" rx="0.45" fill="#FFFFFF" fillOpacity="0.4" />
    </>
  ),
};

/** Icon of a toolbox group in the set the user picked (re-renders when the preference changes) */
export function ToolboxIcon({ id, className }: { id: string; className?: string }) {
  return <ToolboxIconInStyle id={id} style={usePreference('toolboxIconStyle')} className={className} />;
}

/**
 * Icon of a toolbox group in the given set (the Preferences window previews both): every TTL group (ttl_*) shares
 * the chip icon, an unknown group gets the TTL chip too
 */
export function ToolboxIconInStyle({ id, style, className }: { id: string; style: ToolboxIconStyle; className?: string }) {
  const key = id.startsWith('ttl_') ? 'ttl' : id in ICONS ? id : 'ttl';
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '');
  if (style === 'glossy') {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" data-toolbox-icon={key} className={className}>
        {GLOSSY_ICONS[key](`ic-${key}-${uid}-`)}
      </svg>
    );
  }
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
