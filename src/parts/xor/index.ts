// XOR gate (Logisim Gates "XOR Gate"): odd parity, or "exactly one 1" with more than two inputs (moved into the registry in Aşama
// 7e-5c). Shared with the other multi-input gates: src/parts/shared/multiGate.tsx.
import { registerPart } from '../registry';
import { registerGateTexts } from '../shared/gate';
import { multiGatePart } from '../shared/multiGate';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerGateTexts(PART_ID, { en, tr });

registerPart(multiGatePart(PART_ID));
