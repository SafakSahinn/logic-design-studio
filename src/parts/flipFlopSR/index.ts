// S-R flip-flop (Logisim std/memory).
// Moved into the registry in Aşama 7e-8; shared with the other flip-flops: src/parts/shared/flipFlop.tsx.
import { registerPart } from '../registry';
import { flipFlopPart, registerMemoryTexts } from '../shared/flipFlop';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerMemoryTexts(PART_ID, { en, tr });

registerPart(flipFlopPart(PART_ID));
