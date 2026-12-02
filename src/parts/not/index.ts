// NOT gate (Logisim Gates "NOT Gate"): inverts every bit (moved into the registry in Aşama 7e-5b). Shared with the
// buffer: src/parts/shared/singleGate.tsx.
import { registerPart } from '../registry';
import { registerGateTexts } from '../shared/gate';
import { singleGatePart } from '../shared/singleGate';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerGateTexts(PART_ID, { en, tr });

registerPart({
  ...singleGatePart(PART_ID, true),
  outputs: [{ id: 'out', name: "A'", type: 'output', relX: 70, relY: 30 }],
});
