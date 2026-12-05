// Half subtractor: a fixed 1-bit subtractor (Aşama 0 part).
// Moved into the registry in Aşama 7e-7; shared with the other 1-bit adders / subtractors: src/parts/shared/oneBitArith.tsx.
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { oneBitArithPart } from '../shared/oneBitArith';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart(oneBitArithPart(PART_ID, { sub: true, full: false }));
