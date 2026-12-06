// LED bar (Logisim-evolution LedBar): 1-32 segments, one 1-bit input each or one wide input for all of them (bit 0 the
// rightmost segment) (Aşama 3g part, moved into the registry in Aşama 7e-9b; shared with the other displays:
// shared/ioDisplay.ts, shared/ioDisplayPart.tsx).
import type { SignalValue } from '../../types/logic';
import { registerPart } from '../registry';
import { configureDisplayPins, defaultDisplayPins, displayPinPoints, displaySize, getIoConfig, placeDisplayPins } from '../shared/ioDisplay';
import { DOT_ON_COLOR, colorRow, displayPorts, drawDots, ledBarModeRow, ledBarSizeRow, registerDisplayTexts, selectLocRow } from '../shared/ioDisplayPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerDisplayTexts(PART_ID, { en, tr });

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: 160,
  height: 60,
  inputs: defaultDisplayPins(PART_ID),
  outputs: [],
  create: (comp) => placeDisplayPins(configureDisplayPins(comp, {})),
  size: displaySize,
  pinPoints: displayPinPoints,
  draw: drawDots,
  attributes: [ledBarSizeRow, ledBarModeRow, selectLocRow, colorRow(DOT_ON_COLOR)],
  hdlIo: {
    role: 'output',
    // One port: the wide input, or the separate inputs as one vector (bit i = input i)
    ports: (comp, ctx) => displayPorts(comp, ctx, 'out', [{ suffix: '', pins: comp.inputs }]),
  },
  analysis: { role: 'output', noDelay: true },
  // One bus row: the separate inputs (D0..) or the wide one (D)
  chrono: {
    rows(comp, name) {
      const cfg = getIoConfig(comp);
      const w = cfg.size;
      const bits: SignalValue[] =
        cfg.ledBarMode === 'separated'
          ? comp.inputs.map((p) => p.value)
          : comp.inputs[0]?.bits
            ? [...comp.inputs[0].bits]
            : Array<SignalValue>(comp.inputs[0]?.width ?? 1).fill('X');
      return [{ key: `${comp.id}_io`, name: `${name} D${w > 1 ? `[${w}]` : ''}`, kind: 'output', width: w, value: bits.length > 1 ? bits : bits[0] ?? 0 }];
    },
  },
  fpga: { kinds: ['led', 'ledArray', 'pin', 'portIo'] },
});
