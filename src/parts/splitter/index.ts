// Splitter (Logisim wiring/Splitter): splits a bus into ends or joins ends into a bus, both ways at once. It drives
// nothing itself: it only unites the bit threads of its combined end with those of its ends, so the simulator and
// the HDL netlist resolve them as one (Aşama 2 part, moved into the registry in Aşama 7e-4c). Facing east: the
// combined end on the left, the ends on the right.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { WIDTH_OPTIONS } from '../shared/widePin';
import { SplitterBitMapRow } from './BitMapRow';
import { drawSplitter } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import {
  SPLITTER_MAX_FANOUT,
  configureSplitter,
  getSplitterConfig,
  splitterBitLinks,
  splitterPinPoints,
  splitterSize,
  type SplitterAppear,
} from './model';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'combinational',
  group: 'wiring',
  width: 20,
  height: 20,
  // Pins are rebuilt by configureSplitter: in0 = combined end, out<i> = end i+1
  inputs: [{ id: 'in0', name: 'Σ', type: 'input', relX: 0, relY: 20, width: 2 }],
  outputs: [
    { id: 'out0', name: '1', type: 'output', relX: 20, relY: 0 },
    { id: 'out1', name: '2', type: 'output', relX: 20, relY: 10 },
  ],
  size: splitterSize,
  pinPoints: splitterPinPoints,
  draw: drawSplitter,
  // Its ends are 10px apart and carry no value of their own (the wire shows it)
  smallPinDots: true,
  attributes: [
    {
      key: 'incoming',
      kind: 'select',
      options: WIDTH_OPTIONS,
      get: (c) => getSplitterConfig(c).bitEnd.length,
      set: (c, v) => (getSplitterConfig(c).bitEnd.length === Number(v) ? null : { comp: configureSplitter(c, { incoming: Number(v) }) }),
    },
    {
      key: 'fanout',
      kind: 'select',
      options: Array.from({ length: SPLITTER_MAX_FANOUT }, (_, i) => ({ value: i + 1, label: String(i + 1) })),
      get: (c) => getSplitterConfig(c).fanout,
      set: (c, v) => (getSplitterConfig(c).fanout === Number(v) ? null : { comp: configureSplitter(c, { fanout: Number(v) }) }),
    },
    {
      key: 'appear',
      kind: 'buttons',
      options: (['left', 'center', 'right'] as const).map((value) => ({
        value,
        labelKey: `attributes.appear.options.${value}`,
        titleKey: `attributes.appear.titles.${value}`,
      })),
      get: (c) => getSplitterConfig(c).appear,
      set: (c, v) => (getSplitterConfig(c).appear === v ? null : { comp: configureSplitter(c, { appear: v as SplitterAppear }) }),
    },
    // The bit ends joined by ',' (0 = no end), edited in the part's own row
    {
      key: 'bitEnd',
      kind: 'editor',
      editor: SplitterBitMapRow,
      singleOnly: true,
      stacked: true,
      get: (c) => getSplitterConfig(c).bitEnd.join(','),
      set: (c, v) => {
        const bitEnd = String(v).split(',').map(Number);
        return getSplitterConfig(c).bitEnd.join(',') === bitEnd.join(',') ? null : { comp: configureSplitter(c, { bitEnd }) };
      },
    },
  ],
  net: { passive: true, bitLinks: splitterBitLinks },
  // A net is traced through splitters to its driver: a splitter writes no code of its own
  hdlIo: { role: 'passive' },
  // Its bits are no Boolean formula; it is wiring, adding no logic level to the critical path
  boolean: { kind: 'bus' },
  analysis: { noDelay: true },
});
