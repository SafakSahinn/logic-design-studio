// Hex digit display (Logisim Hex Digit Display): shows its 4-bit input as 0-F, lights nothing on an undefined bit;
// the DP input lights the decimal point and can be left out (Aşama 3g part, moved into the registry in Aşama 7e-9b;
// shared with the other displays: shared/ioDisplay.ts, shared/ioDisplayPart.tsx).
import type { SignalValue } from '../../types/logic';
import { registerPart } from '../registry';
import { configureDisplayPins, defaultDisplayPins, displayPinKey, displayPinPoints, displaySize, placeDisplayPins } from '../shared/ioDisplay';
import { SEGMENT_ON_COLOR, colorRow, displayPorts, dpRow, drawSegments, registerDisplayTexts } from '../shared/ioDisplayPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerDisplayTexts(PART_ID, { en, tr });

registerPart({
  id: PART_ID,
  category: 'outputs',
  group: 'displays',
  width: 60,
  height: 100,
  inputs: defaultDisplayPins(PART_ID),
  outputs: [],
  create: (comp) => placeDisplayPins(configureDisplayPins(comp, {})),
  size: displaySize,
  pinPoints: displayPinPoints,
  draw: drawSegments,
  attributes: [dpRow, colorRow(SEGMENT_ON_COLOR)],
  hdlIo: {
    role: 'output',
    // One port for the 4-bit value, one for the DP
    ports: (comp, ctx) =>
      displayPorts(
        comp,
        ctx,
        'out_hex',
        comp.inputs.map((p) => ({ suffix: displayPinKey(comp, p) === 'dp' ? 'dp' : '', pins: [p] }))
      ),
  },
  analysis: { role: 'output', noDelay: true },
  // One bus row: the 4-bit value
  chrono: {
    rows(comp, name) {
      const p = comp.inputs[0];
      const bits: SignalValue[] = p?.bits ? [...p.bits] : Array<SignalValue>(p?.width ?? 1).fill('X');
      return [{ key: `${comp.id}_io`, name: `${name} D[4]`, kind: 'output', width: 4, value: bits.length > 1 ? bits : bits[0] ?? 0 }];
    },
  },
  fpga: { kinds: ['led', 'ledArray', 'pin', 'portIo'] },
});
