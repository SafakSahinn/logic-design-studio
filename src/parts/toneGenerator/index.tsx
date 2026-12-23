// Tone generator: plays the frequency at its F input while EN is 1, with a volume, duty cycle, waveform and channel
// (Aşama 5h-d part, moved into the registry in Aşama 7e-9d). Settings, layout and sound: model.ts; the canvas plays
// the sound of every sounding one.
import i18n, { registerNamespace } from '../../i18n';
import type { CircuitComponentInstance } from '../../types/circuit';
import { bitsToNumber } from '../../types/logic';
import { partNamespace, registerPart, type PartAttrEdit, type PartAttrOption } from '../registry';
import { displayPorts } from '../shared/ioDisplayPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  configureToneGeneratorPins,
  TONE_GENERATOR_FREQ_BITS,
  TONE_GENERATOR_PW_BITS,
  toneGeneratorPinPoints,
  toneGeneratorSounding,
  getToneGeneratorConfig,
  type ToneGeneratorChannel,
  type ToneGeneratorWave,
} from './model';
import { EDGE_ALL_LEVEL } from '../shared/edgeRoles';

registerNamespace(partNamespace(PART_ID), { en, tr });

const t = (key: string, params: Record<string, unknown> = {}): string => i18n.t(`${partNamespace(PART_ID)}:${key}`, params);

const numberOptions = (from: number, to: number): PartAttrOption[] =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ value: from + i, label: String(from + i) }));

/** A state-only edit: the pins stay where they are */
const withState = (c: CircuitComponentInstance, patch: Partial<CircuitComponentInstance['state']>): PartAttrEdit => ({
  comp: { ...c, state: { ...c.state, ...patch } },
  stateOnly: true,
});

const pinKey = (comp: CircuitComponentInstance, id: string) => (id.startsWith(`${comp.id}_`) ? id.slice(comp.id.length + 1) : id);

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'audio',
  width: 40,
  height: 40,
  inputs: [
    { id: 'freq', name: 'F', type: 'input', relX: 0, relY: 10, width: 14 },
    { id: 'en', name: 'EN', type: 'input', relX: 0, relY: 20 },
    { id: 'vol', name: 'V', type: 'input', relX: 0, relY: 30, width: 7 },
    { id: 'pw', name: 'PW', type: 'input', relX: 20, relY: 40, width: 8 },
  ],
  outputs: [],
  // A new tone generator is the reference's: a 7-bit volume, the duty cycle input on the bottom, the label above the body
  create: (comp) => configureToneGeneratorPins({ ...comp, state: { ...comp.state, labelPos: 'top' } }, {}),
  // The layout turns with the part (see toneGeneratorLayout)
  pinPoints: toneGeneratorPinPoints,
  /**
   * The reference's Buzzer.propagate: plays while enable is 1. A fully known frequency is taken in Hz (tenths of a Hz
   * cut to whole Hz); one with an x / E bit is 440 Hz; an open frequency input reads 0 (the reference finds no bus
   * there: Value.NIL, whose long value is 0), out of the playable range. The volume scales its input to 0-32767 and
   * is 0.5 (in effect silent) when not fully known or open; the duty cycle is 128 then
   */
  edge: EDGE_ALL_LEVEL,
  simulate: (comp, { isConnected, readBits }) => {
    const cfg = getToneGeneratorConfig(comp);
    const on = readBits(1, 1)[0] === 1;
    let hz: number;
    if (!isConnected(comp.inputs[0]?.id)) hz = 0;
    else {
      const f = bitsToNumber(readBits(0, TONE_GENERATOR_FREQ_BITS));
      hz = f === undefined ? 440 : cfg.dHz ? Math.trunc(f / 10) : f;
    }
    const pwv = isConnected(comp.inputs[3]?.id) ? bitsToNumber(readBits(3, TONE_GENERATOR_PW_BITS)) : undefined;
    const pw = pwv ?? 128;
    const vv = isConnected(comp.inputs[2]?.id) ? bitsToNumber(readBits(2, cfg.volWidth)) : undefined;
    const vol = vv === undefined ? 0.5 : (vv * 32767) / (2 ** cfg.volWidth - 1);
    if (comp.state.buzzerOn !== on || comp.state.buzzerHz !== hz || comp.state.buzzerVol !== vol || comp.state.buzzerPw !== pw) {
      comp.state.buzzerOn = on;
      comp.state.buzzerHz = hz;
      comp.state.buzzerVol = vol;
      comp.state.buzzerPw = pw;
    }
  },
  // The reference's Buzzer.paintInstance: a dark round body with three grey rings, a cross and a black middle
  draw: (comp, { isSelected }) => {
    const line = isSelected ? '#2563eb' : '#000000';
    const g = getToneGeneratorConfig(comp);
    const hz = comp.state.buzzerHz;
    const status = toneGeneratorSounding(comp) ? t('draw.playing', { hz }) : !comp.state.buzzerOn ? t('draw.notEnabled') : t('draw.outOfRange', { hz });
    return (
      <g>
        <title>{t('draw.title', { wave: t(`draw.waves.${g.wave}`), status })}</title>
        <circle cx={20} cy={20} r={20} fill="#404040" />
        <g stroke="#808080" strokeWidth={2} fill="none">
          <circle cx={20} cy={20} r={8} />
          <circle cx={20} cy={20} r={12} />
          <circle cx={20} cy={20} r={16} />
        </g>
        <g stroke="#404040" strokeWidth={2}>
          <line x1={4} y1={20} x2={36} y2={20} />
          <line x1={20} y1={4} x2={20} y2={36} />
        </g>
        <circle cx={20} cy={20} r={5} fill="#000000" />
        <circle cx={20} cy={20} r={20} fill="none" stroke={line} strokeWidth={2} />
      </g>
    );
  },
  attributes: [
    {
      key: 'buzzerDHz',
      kind: 'buttons',
      options: [
        { value: 'hz', label: 'Hz' },
        { value: 'dhz', labelKey: 'attributes.buzzerDHz.options.dhz' },
      ],
      get: (c) => (getToneGeneratorConfig(c).dHz ? 'dhz' : 'hz'),
      set: (c, v) => ((getToneGeneratorConfig(c).dHz ? 'dhz' : 'hz') === v ? null : withState(c, { buzzerDHz: v === 'dhz' ? true : undefined })),
    },
    {
      // Only the width changes: the pins stay where they are
      key: 'buzzerVolWidth',
      kind: 'select',
      options: numberOptions(1, 32),
      get: (c) => getToneGeneratorConfig(c).volWidth,
      set: (c, v) => (getToneGeneratorConfig(c).volWidth === Number(v) ? null : { comp: configureToneGeneratorPins(c, { volWidth: Number(v) }), stateOnly: true }),
    },
    {
      key: 'buzzerWave',
      kind: 'select',
      options: (['sine', 'square', 'triangle', 'sawtooth', 'noise'] as const).map((v) => ({ value: v, labelKey: `attributes.buzzerWave.options.${v}` })),
      get: (c) => getToneGeneratorConfig(c).wave,
      set: (c, v) => (getToneGeneratorConfig(c).wave === v ? null : withState(c, { buzzerWave: v === 'sine' ? undefined : (v as Exclude<ToneGeneratorWave, 'sine'>) })),
    },
    {
      key: 'buzzerChannel',
      kind: 'buttons',
      options: (['both', 'left', 'right'] as const).map((v) => ({ value: v, labelKey: `attributes.buzzerChannel.options.${v}` })),
      get: (c) => getToneGeneratorConfig(c).channel,
      set: (c, v) => (getToneGeneratorConfig(c).channel === v ? null : withState(c, { buzzerChannel: v === 'both' ? undefined : (v as Exclude<ToneGeneratorChannel, 'both'>) })),
    },
    {
      key: 'buzzerSmoothLevel',
      kind: 'select',
      options: numberOptions(0, 10),
      get: (c) => getToneGeneratorConfig(c).smoothLevel,
      set: (c, v) => (getToneGeneratorConfig(c).smoothLevel === Number(v) ? null : withState(c, { buzzerSmoothLevel: Number(v) === 2 ? undefined : Number(v) })),
    },
    {
      key: 'buzzerSmoothWidth',
      kind: 'select',
      options: numberOptions(1, 10),
      get: (c) => getToneGeneratorConfig(c).smoothWidth,
      set: (c, v) => (getToneGeneratorConfig(c).smoothWidth === Number(v) ? null : withState(c, { buzzerSmoothWidth: Number(v) === 2 ? undefined : Number(v) })),
    },
    {
      // The other pins stay; wires on the duty cycle input follow it to the other side
      key: 'selectLoc',
      kind: 'buttons',
      options: [
        { value: 'bl', labelKey: 'attributes.selectLoc.options.bl' },
        { value: 'tr', labelKey: 'attributes.selectLoc.options.tr' },
      ],
      get: (c) => getToneGeneratorConfig(c).selectLoc,
      set: (c, v) => {
        if (getToneGeneratorConfig(c).selectLoc === v) return null;
        const next = configureToneGeneratorPins(c, { selectLoc: v as 'bl' | 'tr' });
        const remap = new Map<string, string | null>();
        for (const p of c.inputs) remap.set(`${Math.round(p.x / 10) * 10},${Math.round(p.y / 10) * 10}`, p.id);
        return { comp: next, remap };
      },
    },
  ],
  hdlIo: {
    role: 'output',
    // One port per input (frequency, enable, volume, duty cycle) for a tone generator outside (the reference has no
    // HDL for its Buzzer)
    ports: (comp, ctx) =>
      displayPorts(
        comp,
        ctx,
        'out',
        comp.inputs.map((p) => ({ suffix: pinKey(comp, p.id), pins: [p] })),
      ),
  },
  analysis: { role: 'output', noDelay: true },
  fpga: { noResource: true },
});
