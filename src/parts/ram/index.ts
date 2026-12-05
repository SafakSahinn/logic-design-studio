// RAM (Logisim std/memory Ram, with evolution's settings).
// Moved into the registry in Aşama 7e-8; shared with the RAM group: src/parts/shared/ramPart.tsx.
import { registerPart } from '../registry';
import { registerMemoryTexts } from '../shared/flipFlop';
import { ramPartOf } from '../shared/ramPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerMemoryTexts(PART_ID, { en, tr });

registerPart(ramPartOf(PART_ID));
