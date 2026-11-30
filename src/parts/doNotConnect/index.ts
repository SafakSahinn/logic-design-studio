// Do Not Connect: marks a pin left open on purpose; it never drives the net and only carries a bit width
// (Aşama 0 part, moved into the registry in Aşama 7e-2).
import { registerNamespace } from '../../i18n';
import { partNamespace, registerPart } from '../registry';
import { widePinWidthAttribute } from '../shared/widePin';
import { drawDoNotConnect } from './draw';
import { PART_ID } from './id';
import en from './locales/en.json';
import tr from './locales/tr.json';

registerNamespace(partNamespace(PART_ID), { en, tr });

registerPart({
  id: PART_ID,
  category: 'inputs',
  group: 'wiring',
  width: 20,
  height: 20,
  inputs: [{ id: 'in', name: 'NC', type: 'input', relX: 10, relY: 10 }],
  outputs: [],
  // The width is on its only pin; the body keeps its size
  widePin: 'input',
  draw: drawDoNotConnect,
  attributes: [widePinWidthAttribute('input')],
  // Not part of the HDL, not counted in the circuit report and adds no delay
  hdlIo: { role: 'passive' },
  analysis: { role: 'none', noDelay: true },
});
