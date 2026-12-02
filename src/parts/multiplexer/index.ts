// Multiplexer: passes the data input the select input numbers to the output (Logisim Plexers).
// Moved into the registry in Aşama 7e-6; shared with the other plexers: src/parts/shared/plexerPart.tsx.
import { registerPart } from '../registry';
import { plexerPart, registerPlexerTexts } from '../shared/plexerPart';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerPlexerTexts(PART_ID, { en, tr });

registerPart(plexerPart(PART_ID));
