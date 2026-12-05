// Shift register (Logisim std/memory).
// Moved into the registry in Aşama 7e-8; shared with the counter group: src/parts/shared/memoryRegister.tsx.
import { registerPart } from '../registry';
import { registerMemoryTexts } from '../shared/flipFlop';
import { registerPartOf } from '../shared/memoryRegister';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerMemoryTexts(PART_ID, { en, tr });

registerPart(registerPartOf(PART_ID));
