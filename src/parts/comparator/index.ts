// Comparator: A > B, A = B, A < B (Logisim Arithmetic).
// Moved into the registry in Aşama 7e-7; shared with the other arithmetic parts: src/parts/shared/arithPart.tsx.
import { registerPart } from '../registry';
import { arithPart, registerArithTexts } from '../shared/arithPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { comparatorSpec } from './model';

registerArithTexts(PART_ID, { en, tr });

registerPart(arithPart(PART_ID, comparatorSpec));
