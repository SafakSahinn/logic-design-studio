// Range check: A compared with two constants, lo <= A <= hi (A == c when lo = hi) (Arithmetic). Shared with the other
// arithmetic parts: src/parts/shared/arithPart.tsx.
import { registerPart } from '../registry';
import { arithPart, registerArithTexts } from '../shared/arithPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';
import { rangeCheckSpec } from './model';

registerArithTexts(PART_ID, { en, tr });

registerPart(arithPart(PART_ID, rangeCheckSpec));
