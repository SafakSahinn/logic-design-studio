// Music buzzer: sounds while EN is 1, playing one of 16 notes chosen by its N0-N3 inputs (Aşama 0 part, moved into
// the registry in Aşama 7e-9d). The canvas plays the note of a sounding buzzer (model.ts holds the note table).
import i18n, { registerNamespace } from '../../i18n';
import type { SignalValue } from '../../types/logic';
import type { CircuitComponentInstance } from '../../types/circuit';
import { partNamespace, registerPart, type SimContext } from '../registry';
import { compileSimulate } from '../shared/simKernel';
import { displayPorts } from '../shared/ioDisplayPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { CHIPTUNE_NOTE_NAMES } from './model';
import { EDGE_ALL_LEVEL } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const t = (key: string): string => i18n.t(`${partNamespace(PART_ID)}:${key}`);

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'audio',
  width: 68,
  height: 72,
  inputs: [
    { id: 'in', name: 'EN', type: 'input', relX: 0, relY: 20 },
    { id: 'pitch0', name: 'N0', type: 'input', relX: 0, relY: 30 },
    { id: 'pitch1', name: 'N1', type: 'input', relX: 0, relY: 40 },
    { id: 'pitch2', name: 'N2', type: 'input', relX: 0, relY: 50 },
    { id: 'pitch3', name: 'N3', type: 'input', relX: 0, relY: 60 },
  ],
  outputs: [],
  edge: EDGE_ALL_LEVEL,
  // Sounds while EN is 1; N0-N3 (LSB first) choose the note, a buzzer without note inputs plays note 9 (E5)
  simulate: simulateBuzzer,
  kernel: { compile: compileSimulate(simulateBuzzer, true) },
  // A piezo enclosure; while it sounds, sound waves and the note's name
  draw: (comp, { strokeColor, strokeWidth }) => {
    const isOn = comp.inputs[0]?.value === 1 || comp.state.on;
    const noteIdx = comp.state.buzzerNote ?? 9;
    const noteName = noteIdx === 15 ? t('draw.rest') : CHIPTUNE_NOTE_NAMES[noteIdx] || 'E5';
    return (
      <g filter="url(#gateShadow)">
        {/* Cylindrical piezo enclosure */}
        <circle cx={34} cy={36} r={32} fill="#0f172a" stroke={strokeColor} strokeWidth={strokeWidth} />
        <circle cx={34} cy={36} r={26} fill="#1e293b" stroke="#334155" strokeWidth={1} />
        {/* Sound aperture */}
        <circle cx={34} cy={36} r={9} fill="#020617" stroke="#475569" strokeWidth={1.2} />
        {/* Sound waves while it sounds */}
        {isOn && (
          <g className="animate-pulse">
            <path d="M 48,26 A 16,16 0 0,1 48,46" stroke="#f59e0b" strokeWidth={2.5} strokeLinecap="round" fill="none" />
            <path d="M 55,20 A 24,24 0 0,1 55,52" stroke="#fbbf24" strokeWidth={2} strokeLinecap="round" fill="none" />
          </g>
        )}
        <text x={34} y={59} textAnchor="middle" className={`text-[8px] font-mono font-bold select-none ${isOn ? 'fill-amber-400 font-extrabold' : 'fill-slate-500'}`}>
          {isOn ? noteName : 'BUZZER'}
        </text>
      </g>
    );
  },
  // An output port of an IC made from its circuit (its enable input)
  icOutput: true,
  hdlIo: {
    role: 'output',
    // The enable and the four note inputs as two ports
    ports: (comp, ctx) =>
      displayPorts(comp, ctx, 'out', [
        { suffix: 'en', pins: comp.inputs.slice(0, 1) },
        { suffix: 'note', pins: comp.inputs.slice(1, 5) },
      ]),
  },
  analysis: { role: 'output', noDelay: true },
  // An observable output: the formula of what drives its enable
  boolean: { kind: 'sink', sinkName: 'Buzzer' },
  // One output row: the enable
  chrono: {
    rows(comp, name) {
      const p = comp.inputs[0];
      const w = p?.width ?? 1;
      const value: SignalValue | SignalValue[] = w > 1 ? (p?.bits ? [...p.bits] : Array<SignalValue>(w).fill('X')) : p?.value ?? 0;
      return [{ key: comp.id, name: `${name}${w > 1 ? `[${w}]` : ''} (OUT)`, kind: 'output', width: w, value }];
    },
  },
  fpga: { noResource: true },
});

function simulateBuzzer(comp: CircuitComponentInstance, { raw }: SimContext): void {
  const en = raw[0] === 1;
  const n0 = raw[1] === 1 ? 1 : 0;
  const n1 = raw[2] === 1 ? 2 : 0;
  const n2 = raw[3] === 1 ? 4 : 0;
  const n3 = raw[4] === 1 ? 8 : 0;
  const note = raw.length > 1 ? n0 + n1 + n2 + n3 : 9;
  if (comp.state.on !== en || comp.state.buzzerNote !== note) {
    comp.state.on = en;
    comp.state.buzzerNote = note;
  }
}
