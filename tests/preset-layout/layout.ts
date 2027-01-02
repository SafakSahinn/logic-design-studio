// Preset layout guard: no two parts of a built-in example circuit (CIRCUIT_PRESETS, and the ICs a preset brings)
// overlap, neither their bodies with their pins nor the label drawn under (or over) them, in either UI language.
// The label box is an estimate of the canvas text (10 px semibold sans, centred on the body): LABEL_CHAR px a
// character, LABEL_H px high, below the body (labelPos bottom, the default) or above it (top).
//
// Bundled and run by run.mjs (npm run test:preset-layout). Not part of the app build.
// usage: npm run test:preset-layout [-- --nets]   (--nets prints every preset's nets as JSON, for before/after diffs)
import '../fast-diff/det';
import { setLanguage } from '../../src/i18n';
import { getComponentSize } from '../../src/utils/componentModel';
import { CIRCUIT_PRESETS } from '../../src/presets';
import { getLogicalConnections } from '../../src/utils/wiringEngine';
import type { CircuitComponentInstance as C, CircuitWire as W } from '../../src/types/circuit';

const LABEL_CHAR = 6;
const LABEL_H = 12;

// Overlaps that are part of a preset's design, not a layout mistake: "preset: idA ~ idB" (ids sorted). Empty now.
const ALLOWED = new Set<string>([]);

interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
const hit = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

// Body (rotated about its centre, as the canvas draws it) with its pins
function bodyBox(c: C): Box {
  const s = getComponentSize(c);
  const quarter = ((((c.rotation ?? 0) % 360) + 360) % 360) % 180 === 90;
  const [w, h] = quarter ? [s.height, s.width] : [s.width, s.height];
  const cx = c.x + s.width / 2;
  const cy = c.y + s.height / 2;
  const pins = [...c.inputs, ...c.outputs];
  return {
    x0: Math.min(cx - w / 2, ...pins.map((p) => p.x)),
    x1: Math.max(cx + w / 2, ...pins.map((p) => p.x)),
    y0: Math.min(cy - h / 2, ...pins.map((p) => p.y)),
    y1: Math.max(cy + h / 2, ...pins.map((p) => p.y)),
  };
}

// The label text as the canvas draws it (CircuitSimulator: x = width / 2, y = height + 16 or -10, baseline)
function labelBox(c: C): Box | null {
  const pos = c.state?.labelPos as string | undefined;
  if (!c.label || pos === 'hidden' || pos === 'center') return null;
  const s = getComponentSize(c);
  const half = (c.label.length * LABEL_CHAR) / 2;
  const base = pos === 'top' ? c.y - 10 : c.y + s.height + 16;
  return { x0: c.x + s.width / 2 - half, x1: c.x + s.width / 2 + half, y0: base - LABEL_H + 3, y1: base + 3 };
}

function overlaps(name: string, comps: C[]): string[] {
  const out: string[] = [];
  const boxes = comps.map((c) => ({ body: bodyBox(c), label: labelBox(c) }));
  for (let i = 0; i < comps.length; i++)
    for (let j = i + 1; j < comps.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      const what: string[] = [];
      if (hit(a.body, b.body)) what.push('bodies');
      if (a.label && hit(a.label, b.body)) what.push(`${comps[i].id}'s label on ${comps[j].id}`);
      if (b.label && hit(b.label, a.body)) what.push(`${comps[j].id}'s label on ${comps[i].id}`);
      if (a.label && b.label && hit(a.label, b.label)) what.push('labels');
      if (!what.length) continue;
      const key = `${name}: ${[comps[i].id, comps[j].id].sort().join(' ~ ')}`;
      if (!ALLOWED.has(key)) out.push(`${key} (${what.join(', ')})`);
    }
  return out;
}

// Each net as the sorted pin ids on it; the nets sorted
function netsOf(comps: C[], wires: W[]): string[][] {
  const groups = new Map<string, Set<string>>();
  for (const w of getLogicalConnections(comps, wires)) {
    const g = groups.get(w.fromPinId) ?? new Set([w.fromPinId]);
    g.add(w.toPinId);
    groups.set(w.fromPinId, g);
  }
  return [...groups.values()].map((g) => [...g].sort()).sort((a, b) => a[0].localeCompare(b[0]));
}

const errors = new Set<string>();
let checked = 0;
for (const language of ['en', 'tr'] as const) {
  setLanguage(language);
  for (const p of CIRCUIT_PRESETS) {
    for (const e of overlaps(p.id, p.components)) errors.add(`${language} ${e}`);
    for (const d of p.subcircuits ?? []) for (const e of overlaps(`${p.id} / ${d.name}`, d.components)) errors.add(`${language} ${e}`);
    checked++;
  }
}

if (process.argv.includes('--nets')) {
  const nets = Object.fromEntries(CIRCUIT_PRESETS.map((p) => [p.id, netsOf(p.components, p.wires)]));
  console.log(JSON.stringify(nets));
} else {
  for (const e of errors) console.log(`FAIL ${e}`);
  console.log(errors.size ? `${errors.size} overlaps in ${checked / 2} presets` : `preset layout: ${checked / 2} presets, en + tr, no overlaps`);
  process.exitCode = errors.size ? 1 : 0;
}
